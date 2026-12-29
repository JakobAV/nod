import { isDeepStrictEqual } from 'node:util';
import { Compile } from 'typebox/compile';
import { Meta, NextStack, Resolve, Stack } from 'typebox/schema';

const maps = new Set(['properties', '$defs', 'definitions', 'dependentSchemas', 'dependencies']);
const schemas = new Set([
  'additionalProperties',
  'unevaluatedProperties',
  'propertyNames',
  'items',
  'prefixItems',
  'additionalItems',
  'unevaluatedItems',
  'contains',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'if',
  'then',
  'else',
  'contentSchema',
]);

function patternDependencies(root: unknown) {
  const parents = new Map<object, { all: Set<object>; evaluated: Set<object> }>();
  const visited = new Set<object>();
  const affected = new Set<object>();
  const detached = new Set<object>();
  const resources = new Map<object, object>();
  const imports: Array<{ from: object; key: string; target: object | boolean }> = [];
  const references: Array<{
    from: object;
    key: string;
    ref: string;
    stack: ReturnType<typeof Stack>;
  }> = [];
  const rootStack = Stack({}, root as Parameters<typeof Stack>[1]);
  const visit = (
    value: unknown,
    parent?: object,
    moved = false,
    sameInstance = false,
    resource?: object,
    stack = rootStack,
  ) => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, parent, moved, sameInstance, resource, stack);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (value !== root) stack = NextStack(stack, value as Parameters<typeof NextStack>[1]);
    resource = typeof (value as { $id?: unknown }).$id === 'string' ? value : (resource ?? value);
    if (!resources.has(value)) resources.set(value, resource);
    if (moved) detached.add(value);
    if (parent) {
      const linked = parents.get(value) ?? { all: new Set<object>(), evaluated: new Set<object>() };
      linked.all.add(parent);
      if (sameInstance) linked.evaluated.add(parent);
      parents.set(value, linked);
    }
    if (visited.has(value)) return;
    visited.add(value);
    for (const [key, item] of Object.entries(value)) {
      if (key === 'pattern' || key === 'patternProperties') affected.add(value);
      if (['$ref', '$dynamicRef', '$recursiveRef'].includes(key) && typeof item === 'string')
        references.push({ from: value, key, ref: item, stack });
      if ((maps.has(key) || key === 'patternProperties') && item && typeof item === 'object')
        for (const schema of Object.values(item))
          visit(
            schema,
            ['$defs', 'definitions'].includes(key) ? undefined : value,
            moved || key === 'patternProperties',
            ['dependentSchemas', 'dependencies'].includes(key),
            resource,
            stack,
          );
      else if (schemas.has(key))
        visit(
          item,
          value,
          moved || ['oneOf', 'not', 'if'].includes(key),
          ['allOf', 'anyOf', 'oneOf', 'if', 'then', 'else'].includes(key),
          resource,
          stack,
        );
    }
  };
  visit(root);
  const primary = new Set(visited);
  for (const { from, key, ref, stack } of references) {
    try {
      const resolved = Resolve.Ref(stack, { $ref: ref });
      const target = resolved.schema;
      if (target && typeof target === 'object' && !Array.isArray(target)) {
        const moved = !primary.has(target) || detached.has(target);
        visit(target, from, moved, true, resources.get(from), resolved.stack);
        if (moved) imports.push({ from, key, target });
      } else if (
        typeof target === 'boolean' &&
        !(ref.startsWith('#/$defs/') && !ref.slice(8).includes('/'))
      )
        imports.push({ from, key, target });
    } catch {}
  }
  const propagate = (marked: Set<object>, key: 'all' | 'evaluated') => {
    const queue = [...marked];
    for (const value of queue)
      for (const parent of parents.get(value)?.[key] ?? [])
        if (!marked.has(parent)) {
          marked.add(parent);
          queue.push(parent);
        }
  };
  propagate(affected, 'all');
  const evaluationLoss = new Set<object>();
  for (const value of visited) {
    const schema = value as Record<string, unknown>;
    if (
      Object.hasOwn(schema, 'patternProperties') ||
      (schema.if && typeof schema.if === 'object' && affected.has(schema.if))
    )
      evaluationLoss.add(value);
  }
  propagate(evaluationLoss, 'evaluated');
  return { affected, evaluationLoss, imports, resources };
}

function clean(
  value: unknown,
  propertyMap: boolean,
  state: {
    affected: Set<object>;
    evaluationLoss: Set<object>;
    references: Map<object, Map<string, string>>;
    definitions: Map<object, Map<object | boolean, string>>;
    defining: Set<object>;
  },
): unknown {
  if (Array.isArray(value)) return value.map((item) => clean(item, false, state));
  if (!value || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const depends = (item: unknown): boolean =>
    Array.isArray(item)
      ? item.some(depends)
      : !!item && typeof item === 'object' && state.affected.has(item);
  const result = Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      if (!propertyMap && (key === 'pattern' || key === 'patternProperties')) return [];
      if (!propertyMap && ['not', 'if'].includes(key) && depends(item)) return [];
      if (!propertyMap && key === 'maxContains' && depends(source.contains)) return [];
      if (
        !propertyMap &&
        ['$ref', '$dynamicRef', '$recursiveRef'].includes(key) &&
        state.references.get(value)?.has(key)
      )
        return [[key, state.references.get(value)!.get(key)]];
      if (
        !propertyMap &&
        Object.hasOwn(value, 'patternProperties') &&
        ['additionalProperties', 'unevaluatedProperties'].includes(key)
      )
        return [[key, true]];
      return [
        [
          key,
          propertyMap
            ? clean(item, false, state)
            : maps.has(key)
              ? clean(item, true, state)
              : schemas.has(key)
                ? clean(item, false, state)
                : item,
        ],
      ];
    }),
  );
  if (!propertyMap && state.evaluationLoss.has(value)) {
    for (const key of ['unevaluatedProperties', 'unevaluatedItems'])
      if (Object.hasOwn(result, key)) result[key] = true;
  }
  if (!propertyMap && Array.isArray(result.oneOf) && depends(source.oneOf)) {
    if (Object.hasOwn(result, 'anyOf'))
      result.allOf = [
        ...(Array.isArray(result.allOf) ? result.allOf : []),
        { anyOf: result.oneOf },
      ];
    else result.anyOf = result.oneOf;
    delete result.oneOf;
  }
  const definitions =
    propertyMap || state.defining.has(value) ? undefined : state.definitions.get(value);
  if (definitions?.size) {
    state.defining.add(value);
    result.$defs = {
      ...(result.$defs && typeof result.$defs === 'object' ? result.$defs : {}),
      ...Object.fromEntries(
        [...definitions].map(([target, key]) => [key, clean(target, false, state)]),
      ),
    };
    state.defining.delete(value);
  }
  return result;
}

export function withoutSchemaPatterns(value: unknown): unknown {
  const { affected, evaluationLoss, imports, resources } = patternDependencies(value);
  const references = new Map<object, Map<string, string>>();
  const definitions = new Map<object, Map<object | boolean, string>>();
  const state = { affected, evaluationLoss, references, definitions, defining: new Set<object>() };
  if (!affected.size) return clean(value, false, state);
  let next = 0;
  for (const { from, key: keyword, target } of imports) {
    const resource = resources.get(from)!;
    const local = definitions.get(resource) ?? new Map<object | boolean, string>();
    definitions.set(resource, local);
    const existing = (resource as { $defs?: unknown }).$defs;
    let key = local.get(target);
    if (!key) {
      do key = `__nod_ref_${next++}`;
      while (existing && typeof existing === 'object' && Object.hasOwn(existing, key));
      local.set(target, key);
    }
    const replacements = references.get(from) ?? new Map<string, string>();
    replacements.set(keyword, `#/$defs/${key}`);
    references.set(from, replacements);
  }
  return clean(value, false, state);
}

const draft2020 = Compile(
  Meta['https://json-schema.org/draft/2020-12/schema'] as Parameters<typeof Compile>[0],
);

function draft2020Schema(value: unknown): unknown {
  if (draft2020.Check(value)) return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      if (draft2020.Check({ [key]: item })) return [[key, item]];
      const repaired =
        maps.has(key) && item && typeof item === 'object' && !Array.isArray(item)
          ? Object.fromEntries(
              Object.entries(item).map(([name, schema]) => [name, draft2020Schema(schema)]),
            )
          : schemas.has(key)
            ? Array.isArray(item)
              ? item.map(draft2020Schema)
              : draft2020Schema(item)
            : undefined;
      return repaired !== undefined && draft2020.Check({ [key]: repaired })
        ? [[key, repaired]]
        : [];
    }),
  );
}

function jsonType(value: unknown): string | undefined {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  const type = typeof value;
  return type === 'string' || type === 'number' || type === 'boolean' || type === 'object'
    ? type
    : undefined;
}

function enumType(values: unknown[]): string | undefined {
  const first = values.length ? jsonType(values[0]) : undefined;
  return first && values.every((item) => jsonType(item) === first) ? first : undefined;
}

function branchType(branch: Record<string, unknown>): string | undefined {
  if (!Array.isArray(branch.enum) || !branch.enum.length) return undefined;
  const inferred = enumType(branch.enum);
  if (!inferred) return undefined;
  if (!Object.hasOwn(branch, 'type') || branch.type === inferred) return inferred;
  if (branch.type === 'integer' && inferred === 'number' && branch.enum.every(Number.isInteger))
    return 'integer';
  return undefined;
}

function normalizeProviderSchema(value: unknown, inMap = false): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeProviderSchema(item));
  if (!value || typeof value !== 'object') return value;
  const result = Object.fromEntries(
    Object.entries(value).map(([key, item]) =>
      inMap || schemas.has(key)
        ? [key, normalizeProviderSchema(item)]
        : maps.has(key) || key === 'patternProperties'
          ? [key, normalizeProviderSchema(item, true)]
          : [key, item],
    ),
  );
  if (inMap) return result;

  if (Object.hasOwn(result, 'const')) {
    const literal = result.const;
    delete result.const;
    if (literal !== undefined) {
      result.enum = Array.isArray(result.enum)
        ? result.enum.some((item) => isDeepStrictEqual(item, literal))
          ? [literal]
          : []
        : [literal];
    }
  }

  if (
    Array.isArray(result.anyOf) &&
    result.anyOf.length > 0 &&
    !['oneOf', 'allOf', 'not'].some((key) => Object.hasOwn(result, key)) &&
    result.anyOf.every(
      (branch) =>
        branch &&
        typeof branch === 'object' &&
        !Array.isArray(branch) &&
        Object.keys(branch).every((key) => key === 'enum' || key === 'type'),
    )
  ) {
    const types = result.anyOf.map((branch) => branchType(branch as Record<string, unknown>));
    const shared = types[0] && types.every((type) => type === types[0]) ? types[0] : undefined;
    if (shared && (!Object.hasOwn(result, 'type') || result.type === shared)) {
      let merged = [...new Set(result.anyOf.flatMap((branch) => branch.enum))];
      if (Array.isArray(result.enum))
        merged = merged.filter((item) =>
          (result.enum as unknown[]).some((allowed) => isDeepStrictEqual(allowed, item)),
        );
      if (merged.length > 0) {
        delete result.anyOf;
        result.type = shared;
        result.enum = merged;
      }
    }
  }

  if (
    !Object.hasOwn(result, 'type') &&
    !['anyOf', 'oneOf', 'allOf', 'not', '$ref', '$dynamicRef', '$recursiveRef'].some((key) =>
      Object.hasOwn(result, key),
    )
  ) {
    const inferred = Array.isArray(result.enum)
      ? enumType(result.enum)
      : Object.hasOwn(result, 'properties') || Array.isArray(result.required)
        ? 'object'
        : Object.hasOwn(result, 'items') || Array.isArray(result.prefixItems)
          ? 'array'
          : undefined;
    if (inferred) result.type = inferred;
  }

  return result;
}

export function providerToolSchema(value: unknown): unknown {
  return normalizeProviderSchema(draft2020Schema(value));
}

const itemKeys = new Set(['items', 'prefixItems', 'additionalItems', 'unevaluatedItems']);

function pointer(resource: object, ref: string): unknown {
  let value: unknown = resource;
  for (const part of decodeURIComponent(ref.slice(1)).split('/').slice(1)) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
    value =
      value && typeof value === 'object' && Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key]
        : undefined;
  }
  return value;
}

function scoped<T>(next: () => T, fallback: T): T {
  try {
    return next();
  } catch {
    return fallback;
  }
}

function schemaRefs(root: object) {
  const targets = new Map<object, object>();
  const seen = new Set<object>();
  const stack = scoped(
    () => Stack({}, root as Parameters<typeof Stack>[1]),
    Stack({}, {} as Parameters<typeof Stack>[1]),
  );
  const queue: Array<{ node: unknown; stack: ReturnType<typeof Stack>; resource: object }> = [
    { node: root, stack, resource: root },
  ];
  for (let next = queue.pop(); next; next = queue.pop()) {
    const { node } = next;
    if (Array.isArray(node)) {
      for (const item of node) queue.push({ ...next, node: item });
      continue;
    }
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    const stack =
      node === root
        ? next.stack
        : scoped(() => NextStack(next.stack, node as Parameters<typeof NextStack>[1]), next.stack);
    const schema = node as Record<string, unknown>;
    const resource = typeof schema.$id === 'string' ? node : next.resource;
    if (typeof schema.$ref === 'string') {
      const ref = schema.$ref;
      try {
        const target =
          ref === '#' || ref.startsWith('#/')
            ? pointer(resource, ref)
            : Resolve.Ref(stack, { $ref: ref }).schema;
        if (target && typeof target === 'object' && !Array.isArray(target))
          targets.set(node, target);
      } catch {}
    }
    for (const [key, item] of Object.entries(schema)) {
      if ((maps.has(key) || key === 'patternProperties') && item && typeof item === 'object')
        for (const child of Object.values(item)) queue.push({ node: child, stack, resource });
      else if (schemas.has(key)) queue.push({ node: item, stack, resource });
    }
  }
  return { nodes: seen, targets };
}

function requiredEdges(node: object, targets: Map<object, object>, cut: Set<object>) {
  const edges: Array<{ target: object; ref?: object }> = [];
  const add = (item: unknown) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) edges.push({ target: item });
  };
  const schema = node as Record<string, unknown>;
  const required = Array.isArray(schema.required) ? schema.required : [];
  const minItems = typeof schema.minItems === 'number' ? schema.minItems : 0;
  const target = targets.get(node);
  if (target && !cut.has(node)) edges.push({ target, ref: node });
  for (const [key, item] of Object.entries(schema)) {
    if (key === 'properties' && item && typeof item === 'object')
      for (const [name, property] of Object.entries(item))
        if (required.includes(name)) add(property);
    if (key === 'patternProperties' && item && typeof item === 'object')
      Object.values(item).forEach(add);
    if (itemKeys.has(key)) {
      if (Array.isArray(item)) item.slice(0, minItems).forEach(add);
      else if (minItems > 0) add(item);
    } else if (schemas.has(key)) {
      if (Array.isArray(item)) item.forEach(add);
      else add(item);
    }
  }
  return edges;
}

export function withoutRequiredSchemaLoops(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { nodes, targets } = schemaRefs(value);
  const cut = new Set<object>();
  for (let found = true; found;) {
    found = false;
    const done = new Set<object>();
    for (const start of nodes) {
      if (done.has(start)) continue;
      const path: Array<{ node: object; ref?: object; edges: ReturnType<typeof requiredEdges> }> = [
        { node: start, edges: requiredEdges(start, targets, cut) },
      ];
      const onPath = new Map<object, number>([[start, 0]]);
      while (path.length) {
        const step = path[path.length - 1];
        const edge = step.edges.pop();
        if (edge?.ref && cut.has(edge.ref)) continue;
        if (!edge) {
          path.pop();
          onPath.delete(step.node);
          done.add(step.node);
          continue;
        }
        const at = onPath.get(edge.target);
        if (at !== undefined) {
          if (path.slice(at + 1).some((item) => item.ref && cut.has(item.ref))) continue;
          const closing = edge.ref ?? path.slice(at + 1).findLast((item) => item.ref)?.ref;
          if (closing && !cut.has(closing)) {
            cut.add(closing);
            found = true;
          }
          continue;
        }
        if (done.has(edge.target)) continue;
        onPath.set(edge.target, path.length);
        path.push({
          node: edge.target,
          ref: edge.ref,
          edges: requiredEdges(edge.target, targets, cut),
        });
      }
    }
  }
  if (!cut.size) return value;
  const copy = (item: unknown): unknown =>
    Array.isArray(item)
      ? item.map(copy)
      : item && typeof item === 'object'
        ? Object.fromEntries(
            Object.entries(item).flatMap(([key, child]) =>
              key === '$ref' && cut.has(item) ? [] : [[key, copy(child)]],
            ),
          )
        : item;
  return copy(value);
}
