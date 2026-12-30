import {
  getSystemMessageText,
  hasApi,
  type Api,
  type Context,
  type Model,
} from '@earendil-works/pi-ai';

const sessionTools = new Set(['send_message', 'bot', 'files', 'computer']);

export function cachePrefixes(
  context: Context,
  target: Model<Api>,
  shared?: string,
  sharedDelivery = false,
) {
  const initial = context.messages[0];
  const prefix =
    initial?.role === 'system'
      ? (initial.sections?.preamble ?? getSystemMessageText(initial))
      : context.systemPrompt;
  const original = { context, prefixes: prefix ? [prefix] : [] };
  if (
    initial?.role !== 'system' ||
    !shared ||
    !prefix?.startsWith(shared) ||
    !initial.toolsAdded ||
    !hasApi(target, 'openai-responses') ||
    !target.compat?.supportsExplicitPromptCacheMode ||
    !target.compat.supportsAdditionalTools ||
    !target.compat.supportsMidConvoSystemMessages
  )
    return original;
  const variable = (name: string) =>
    sessionTools.has(name) && !(sharedDelivery && name === 'send_message');
  const common = initial.toolsAdded.filter((tool) => !variable(tool.name));
  const toolsAdded = initial.toolsAdded.filter((tool) => variable(tool.name));
  const text = getSystemMessageText(initial);
  if (!common.length || !text.startsWith(prefix) || (!toolsAdded.length && !sharedDelivery))
    return original;
  const messages: Context['messages'] = [
    {
      ...initial,
      sections: undefined,
      content: shared,
      toolsAdded: common,
    },
    {
      role: 'system',
      content: text.slice(shared.length),
      ...(toolsAdded.length ? { toolsAdded } : {}),
      timestamp: initial.timestamp,
    },
    ...context.messages.slice(1),
  ];
  return { context: { ...context, messages }, prefixes: [shared, prefix.slice(shared.length)] };
}

type InputMessage = { role?: string; content?: unknown };

function markHelperContext(input: InputMessage[], owner: string, marker: object) {
  const at = input.findIndex(({ role }) => role === 'user');
  const message = input[at];
  const blocks = message?.content;
  if (!message || !Array.isArray(blocks) || blocks.length !== 1 || blocks[0]?.text !== owner)
    return false;
  input[at] = { ...message, content: [{ ...blocks[0], ...marker }] };
  return true;
}

export function openAiCache(input: InputMessage[], prefixes: string[], owner?: string) {
  const marked = (text: string) => ({
    type: 'input_text',
    text,
    prompt_cache_breakpoint: { mode: 'explicit' },
  });
  const messages = [...input];
  for (const prefix of prefixes) {
    if (!prefix) continue;
    const index = messages.findIndex(
      (message) =>
        ['system', 'developer'].includes(message.role ?? '') &&
        typeof message.content === 'string' &&
        message.content.startsWith(prefix),
    );
    if (index !== -1) {
      const text = messages[index]!.content as string;
      messages[index] = {
        ...messages[index],
        content: [
          marked(prefix),
          ...(text.length > prefix.length
            ? [{ type: 'input_text', text: text.slice(prefix.length) }]
            : []),
        ],
      };
    }
  }
  if (owner) markHelperContext(messages, owner, { prompt_cache_breakpoint: { mode: 'explicit' } });
  return messages;
}

export function cacheInput(
  payload: unknown,
  shared: readonly string[] | undefined,
  instructions: string | undefined,
) {
  const body = payload as {
    input?: InputMessage[];
    prompt_cache_options?: Record<string, unknown>;
  };
  const next = {
    ...body,
    prompt_cache_options: { ...body.prompt_cache_options, mode: 'explicit' },
  };
  if (!shared || !Array.isArray(body.input)) return next;
  const input = instructions ? openAiCache(body.input, [instructions]) : [...body.input];
  const at = input.findIndex(
    ({ role, content }) =>
      role === 'user' && Array.isArray(content) && content.length === shared.length,
  );
  const message = input[at];
  if (!message || !Array.isArray(message.content)) return next;
  const [first, ...rest] = message.content;
  input[at] = {
    ...message,
    content: [{ ...first, prompt_cache_breakpoint: { mode: 'explicit' } }, ...rest],
  };
  return { ...next, input };
}

type CachedTool = { name: string; defer_loading?: boolean; cache_control?: unknown };

function cacheSharedTools(tools: CachedTool[]) {
  const marked = tools.filter((tool) => tool.cache_control);
  if (marked.length > 1) return tools;
  const common = tools.filter((tool) => !tool.defer_loading && !sessionTools.has(tool.name));
  const rest = tools.filter((tool) => tool.defer_loading || sessionTools.has(tool.name));
  const end = common.at(-1);
  if (!end || !rest.length) return tools;
  return [...common, ...rest].map((tool) => ({
    ...tool,
    cache_control: tool === end ? marked[0]?.cache_control : undefined,
  }));
}

export function anthropicCache(
  body: Record<string, unknown>,
  instructions: string | undefined,
  shared: string | undefined,
  owner?: string,
) {
  if (!Array.isArray(body.system)) return;
  if (Array.isArray(body.tools)) body.tools = cacheSharedTools(body.tools);
  if (owner && Array.isArray(body.messages) && body.system.length === 1) {
    const { cache_control, ...system } = body.system[0];
    if (cache_control && markHelperContext(body.messages, owner, { cache_control })) {
      body.system = [system];
      return;
    }
  }
  if (!instructions) return;
  const common = shared && instructions.startsWith(shared + '\n') ? shared : undefined;
  const prefix = instructions;
  const split =
    common &&
    body.system.length === 1 &&
    Array.isArray(body.tools) &&
    body.tools.some((tool) => tool.cache_control);
  const sections = split ? [common, prefix.slice(common.length)] : [prefix];
  body.system = body.system.flatMap((part: Record<string, unknown>) =>
    part.type === 'text' &&
    typeof part.text === 'string' &&
    part.cache_control &&
    part.text.startsWith(prefix) &&
    part.text.length > prefix.length
      ? [
          ...sections.map((text) => ({ ...part, text })),
          { ...part, text: part.text.slice(prefix.length), cache_control: undefined },
        ]
      : [part],
  );
}
