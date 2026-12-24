import type { Api, Model } from '@earendil-works/pi-ai';
import { z } from 'zod';
import { logFailure } from '../../ports/failure-log.ts';
import { ModelAuthError, type ModelCredential } from '../../ports/models.ts';
import { ModelServiceError, modelErrorText, modelServiceError } from '../model-error.ts';
import {
  cloudflareAccountPattern,
  cloudflareGatewayPattern,
  modelProviderInfo,
  modelProviderNames,
  type OpenAIRegion,
  type ModelProvider,
} from '../../shared/models.ts';
import { agentModels } from '../../shared/model-defaults.ts';
import { openAIBaseUrl } from '../openai/api.ts';

const modelId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9@][a-zA-Z0-9_./:@+-]*$/)
  .refine((id) => id.split('/').every((part) => part !== '.' && part !== '..'));

export const levels = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

const reasoningDetails = z.object({
  supported_efforts: z.array(z.string()).optional().catch(undefined),
  mandatory: z.boolean().optional().catch(undefined),
});
export const gatewayModel = z.object({
  id: z.string().min(1).max(200),
  supported_parameters: z.array(z.string()).optional().catch(undefined),
  reasoning: z.union([reasoningDetails, z.boolean()]).optional().catch(undefined),
  supports_reasoning: z.boolean().optional().catch(undefined),
  supports_reasoning_effort: z.boolean().optional().catch(undefined),
  reasoning_effort_levels: z.array(z.string()).optional().catch(undefined),
});

export function listedEfforts(entry: z.infer<typeof gatewayModel>) {
  if (
    entry.reasoning === false ||
    entry.supports_reasoning === false ||
    entry.supports_reasoning_effort === false
  )
    return [];
  return (
    (typeof entry.reasoning === 'object' ? entry.reasoning.supported_efforts : undefined) ??
    entry.reasoning_effort_levels
  );
}

export function effortMap(values: (string | boolean)[] = [], mandatory = false) {
  const offered = values.map((value) => (value === false ? 'none' : value));
  if (!levels.some((level) => offered.includes(level))) {
    if (!offered.includes(true) && !offered.includes('on')) return;
    offered.push('high');
  }
  const off = mandatory ? undefined : ['none', 'off'].find((value) => offered.includes(value));
  return Object.fromEntries(
    ['off', ...levels].map((level) => [
      level,
      (level === 'off' ? off : offered.includes(level) ? level : undefined) ?? null,
    ]),
  );
}

const specialist =
  /(?:^|[-_/.:])(?:image|audio|tts|live|embed(?:ding)?s?|rerank|moderation|safeguard|guard|search|research|computer-use|voxtral)(?:[-_/.:]|$)/i;
const catalogEndpoints = {
  xai: 'https://api.x.ai/v1/models',
  groq: 'https://api.groq.com/openai/v1/models',
  cerebras: 'https://api.cerebras.ai/v1/models',
  deepseek: 'https://api.deepseek.com/models',
  moonshotai: 'https://api.moonshot.ai/v1/models',
  'moonshotai-cn': 'https://api.moonshot.cn/v1/models',
  together: 'https://api.together.xyz/v1/models',
  nvidia: 'https://integrate.api.nvidia.com/v1/models',
} as const;

const rate = z.number().nonnegative().finite();
const rates = { input: rate, output: rate, cacheRead: rate, cacheWrite: rate };
const catalogModel = z.object({
  id: modelId,
  name: z.string().min(1).max(200),
  reasoning: z.boolean(),
  input: z
    .array(z.enum(['text', 'image']))
    .min(1)
    .max(2),
  cost: z.object(rates),
  contextWindow: z.number().int().positive().max(100000000),
  maxTokens: z.number().int().positive().max(100000000),
  thinkingLevelMap: z
    .partialRecord(z.enum(['off', ...levels]), z.string().max(50).nullable())
    .optional(),
});
const flag = z.boolean().optional();
const newModel = catalogModel.extend({
  cost: z.object({
    ...rates,
    tiers: z
      .array(z.object({ ...rates, inputTokensAbove: z.number().int().positive() }))
      .max(10)
      .optional(),
  }),
  compat: z
    .object({
      allowEmptySignature: flag,
      forceAdaptiveThinking: flag,
      maxTokensField: z.enum(['max_completion_tokens', 'max_tokens']).optional(),
      requiresAssistantAfterToolResult: flag,
      requiresNonNullAssistantContent: flag,
      requiresReasoningContentOnAssistantMessages: flag,
      requiresThinkingAsText: flag,
      requiresToolCallId: flag,
      requiresToolResultName: flag,
      requiresToolsWithToolHistory: flag,
      sendSessionAffinityHeaders: flag,
      sessionAffinityFormat: z.enum(['openai', 'openai-nosession', 'openrouter']).optional(),
      supportsAdditionalTools: flag,
      supportsCacheControlOnTools: flag,
      supportsDeveloperRole: flag,
      supportsEagerToolInputStreaming: flag,
      supportsExplicitPromptCacheMode: flag,
      supportsFinishReason: flag,
      supportsLongCacheRetention: flag,
      supportsMaxOutputTokens: flag,
      supportsMidConvoEffort: flag,
      supportsMidConvoSystemMessages: flag,
      supportsMidConvoToolAdditions: flag,
      supportsMidConvoToolChanges: flag,
      supportsOpenAIGrammarTools: flag,
      supportsReasoningEffort: flag,
      supportsReasoningReplay: flag,
      supportsStore: flag,
      supportsStrictMode: flag,
      supportsTemperature: flag,
      supportsThinkingTokenBudget: flag,
      supportsToolSearch: flag,
      supportsUsageInStreaming: flag,
      thinkingConfig: z.enum(['budget', 'level']).optional(),
      thinkingFormat: z
        .enum([
          'ant-ling',
          'baseten',
          'chat-template',
          'deepseek',
          'openai',
          'openrouter',
          'qwen',
          'qwen-chat-template',
          'string-thinking',
          'together',
          'zai',
        ])
        .optional(),
      thinkingTokenBudgetField: z
        .enum(['thinking_budget', 'thinking_budget_tokens', 'thinking_token_budget'])
        .optional(),
      zaiToolStream: flag,
    })
    .optional(),
});

function regionalCost(cost: Model<Api>['cost'], region: OpenAIRegion = 'global') {
  if (region === 'global') return cost;
  const scale = <T extends Omit<Model<Api>['cost'], 'tiers'>>(value: T): T => ({
    ...value,
    input: value.input * 1.1,
    output: value.output * 1.1,
    cacheRead: value.cacheRead * 1.1,
    cacheWrite: value.cacheWrite * 1.1,
  });
  return { ...scale(cost), ...(cost.tiers ? { tiers: cost.tiers.map(scale) } : {}) };
}

export type SelectModels = (ids?: Iterable<string | undefined>) => Promise<Model<Api>[]>;

export async function selectModels(
  provider: ModelProvider,
  local: Model<Api>[],
  saved: Model<Api>[],
  request: typeof fetch,
  region?: OpenAIRegion,
  offered?: Iterable<string | undefined>,
): Promise<Model<Api>[]> {
  const wanted = offered && new Set(offered);
  const matched = wanted ? local.filter((model) => wanted.has(model.id)) : local;
  const known = new Set(local.map((model) => model.id));
  if (
    provider === 'ant-ling' ||
    (wanted && ![...wanted].some((id) => id && !known.has(id) && assistantModelId(id)))
  )
    return matched;
  const added: Model<Api>[] = [];
  let current = new Set<unknown>();
  try {
    const response = await request(`https://pi.dev/api/models/providers/${provider}?types=chat`, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw await modelServiceError(response, 'pi.dev model catalog');
    const listed = z
      .array(z.unknown())
      .max(10000)
      .parse(await response.json());
    current = new Set(listed.map((entry) => Object(entry).id).filter(Boolean));
    for (const entry of listed) {
      const { id, api, baseUrl } = Object(entry);
      if (known.has(id) || (wanted && !wanted.has(id))) continue;
      const peers = local.filter((model) => model.api === api);
      const exact = peers.filter((model) => model.baseUrl === baseUrl);
      const hosts = exact.length ? exact : peers;
      if (!hosts.length || hosts.some((model) => model.baseUrl !== hosts[0].baseUrl)) continue;
      const parsed = newModel.safeParse(entry);
      if (!parsed.success) {
        logFailure('model_catalog_entry_refused', parsed.error, { provider });
        continue;
      }
      const images = parsed.data.input.includes('image');
      const similar = hosts.filter((model) => model.input.includes('image') === images);
      const base =
        similar.find((model) => model.id === agentModels[provider]) ?? similar[0] ?? hosts[0];
      known.add(parsed.data.id);
      added.push({
        ...parsed.data,
        cost: regionalCost(parsed.data.cost, region),
        provider,
        api: base.api,
        baseUrl: base.baseUrl,
        headers: base.headers,
        inputLimits: base.inputLimits,
        promptCache: base.promptCache,
      });
    }
  } catch (error) {
    logFailure('model_catalog_failed', error, { provider });
  }
  for (const model of saved)
    if (
      !known.has(model.id) &&
      (wanted ? wanted.has(model.id) : !current.size || current.has(model.id)) &&
      local.some(({ api, baseUrl }) => api === model.api && baseUrl === model.baseUrl)
    ) {
      known.add(model.id);
      added.push(model);
    }
  return [...matched, ...assistantModels(added)];
}

export function openAIModels(region: OpenAIRegion = 'global'): Model<'openai-responses'>[] {
  return [
    {
      id: 'gpt-6.2-sol',
      name: 'GPT-6.2 Sol',
      cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    },
    {
      id: 'gpt-6.2-astra',
      name: 'GPT-6.2 Astra',
      cost: { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
    },
    {
      id: 'gpt-6.3-astra',
      name: 'GPT-6.3 Astra',
      cost: { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
    },
  ].map((model) => ({
    ...model,
    provider: 'openai',
    api: 'openai-responses',
    baseUrl: openAIBaseUrl(region),
    reasoning: true,
    input: ['text', 'image'],
    contextWindow: 1_050_000,
    maxTokens: 128_000,
    cost: regionalCost(
      {
        ...model.cost,
        tiers: [
          {
            inputTokensAbove: 272_000,
            input: model.cost.input * 2,
            output: model.cost.output * 1.5,
            cacheRead: model.cost.cacheRead * 2,
            cacheWrite: model.cost.cacheWrite * 2,
          },
        ],
      },
      region,
    ),
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: 'low',
      medium: 'medium',
      high: 'high',
      xhigh: 'xhigh',
      max: 'max',
    },
    compat: {
      supportsStrictMode: true,
      supportsOpenAIGrammarTools: true,
      supportsAdditionalTools: true,
      supportsToolSearch: true,
      supportsMidConvoSystemMessages: true,
      supportsExplicitPromptCacheMode: true,
      supportsMidConvoEffort: true,
    },
    inputLimits: {
      maxRequestBytes: 536_870_912,
      images: {
        maxPerRequest: 1500,
        resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4_718_592, jpegQuality: 80 },
      },
    },
  }));
}

export const nativeAudioModel: Model<'openai-completions'> = {
  id: 'gpt-audio-1.5',
  name: 'GPT Audio 1.5',
  provider: 'openai',
  api: 'openai-completions',
  baseUrl: 'https://api.openai.com/v1',
  reasoning: false,
  input: ['text'],
  contextWindow: 128000,
  maxTokens: 16384,
  cost: { input: 2.5, output: 10, cacheRead: 0, cacheWrite: 0 },
  compat: { supportsStrictMode: false },
};

export const antLingModel: Model<'openai-completions'> = {
  id: 'Ling-3.1-flash',
  name: 'Ling 3.1 Flash',
  provider: 'ant-ling',
  api: 'openai-completions',
  baseUrl: 'https://api.ant-ling.com/v1',
  reasoning: true,
  input: ['text'],
  contextWindow: 262144,
  maxTokens: 32768,
  cost: { input: 0.075, output: 0.225, cacheRead: 0.015, cacheWrite: 0 },
  thinkingLevelMap: {
    off: 'disabled',
    minimal: null,
    low: null,
    medium: 'enabled',
    high: null,
    xhigh: null,
    max: null,
  },
  compat: {
    supportsStore: false,
    supportsDeveloperRole: false,
    supportsReasoningEffort: false,
    supportsStrictMode: false,
    maxTokensField: 'max_tokens',
    thinkingFormat: 'deepseek',
  },
};

export function assistantModelId(id: string) {
  return !specialist.test(id);
}

export function assistantModels(models: readonly Model<Api>[]) {
  return models.filter((model) => model.input.includes('text') && assistantModelId(model.id));
}

export function cloudflareCredential(provider: ModelProvider, credential: ModelCredential) {
  if (
    credential.type !== 'cloudflare' ||
    !credential.key ||
    !cloudflareAccountPattern.test(credential.accountId) ||
    (provider === 'cloudflare-ai-gateway' &&
      (!credential.gatewayId || !cloudflareGatewayPattern.test(credential.gatewayId)))
  )
    throw new Error('The selected Cloudflare connection is unavailable.');
  return credential;
}

export function discoveryCause(error: unknown, secrets: string[] = []) {
  if (Object(error).name === 'TimeoutError') return 'the request timed out';
  let cause = error;
  let detail = '';
  for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
    const code = (cause as Error & { code?: unknown }).code;
    if (
      typeof code === 'string' &&
      code.length <= 64 &&
      /^(?:E[A-Z_]+|UND_ERR_[A-Z_]+)$/.test(code)
    )
      return `the connection failed (${code})`;
    if (cause.message && cause.message !== 'fetch failed') detail = cause.message;
    cause = cause.cause;
  }
  const reason = modelErrorText(detail, secrets).trim();
  return error instanceof SyntaxError || Object(error).name === 'ZodError'
    ? 'it returned an invalid model list'
    : reason && reason !== '[redacted]'
      ? reason.slice(0, 2000)
      : 'the connection failed';
}

export async function nativeCatalog(
  provider: ModelProvider,
  local: Model<Api>[],
  credential: ModelCredential,
  request: typeof fetch,
  select: SelectModels,
): Promise<Model<Api>[]> {
  const failed = (cause = 'it returned an invalid model list') =>
    new Error(`${modelProviderNames[provider]} couldn’t load its models: ${cause}. Try again.`);
  const read = async (url: string | URL, headers: Record<string, string>) => {
    const secrets = [
      String(url),
      ...Object.values(headers).map((value) => value.replace(/^Bearer /, '')),
    ];
    const response = await request(url, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    }).catch((error: unknown) => {
      throw failed(discoveryCause(error, secrets));
    });
    if (!response.ok) {
      const error = await modelServiceError(
        response,
        `${modelProviderNames[provider]} model discovery`,
        secrets,
      );
      if (
        response.status === 401 ||
        response.status === 403 ||
        (provider === 'google' && response.status === 400) ||
        (provider === 'cloudflare-ai-gateway' && response.status === 404)
      )
        throw new ModelAuthError(error.message);
      throw error;
    }
    return (await response.json().catch((error: unknown) => {
      throw failed(discoveryCause(error, secrets));
    })) as unknown;
  };
  const parse = <T>(schema: z.ZodType<T>, value: unknown) => {
    const result = schema.safeParse(value);
    if (!result.success) throw failed();
    return result.data;
  };
  const list = <T>(value: unknown, schema: z.ZodType<T>) =>
    parse(z.array(z.unknown()).max(10000), value).flatMap((entry) => {
      const result = schema.safeParse(entry);
      return result.success ? [result.data] : [];
    });

  if (provider === 'cloudflare-workers-ai' || provider === 'cloudflare-ai-gateway') {
    const value = cloudflareCredential(provider, credential);
    const headers = { Authorization: `Bearer ${value.key}` };
    const base = `https://api.cloudflare.com/client/v4/accounts/${value.accountId}`;
    if (provider === 'cloudflare-ai-gateway') {
      const gateway = parse(
        z.object({ success: z.literal(true), result: z.object({ id: z.string() }) }),
        await read(`${base}/ai-gateway/gateways/${value.gatewayId}`, headers),
      );
      if (gateway.result.id !== value.gatewayId) throw failed();
      return select();
    }
    const ids = new Set<string>();
    for (let page = 1; page <= 100; page++) {
      const data = parse(
        z.object({
          success: z.literal(true),
          result: z.array(z.unknown()).max(1000),
          result_info: z
            .object({ total_pages: z.number().int().nonnegative().max(100).optional() })
            .optional(),
        }),
        await read(`${base}/ai/models/search?per_page=100&page=${page}`, headers),
      );
      for (const model of list(data.result, z.object({ name: modelId }))) ids.add(model.name);
      if (
        data.result_info?.total_pages !== undefined
          ? page >= data.result_info.total_pages
          : data.result.length < 100
      )
        return select(ids);
    }
    throw failed();
  }

  if (credential.type !== 'api_key' || !credential.key)
    throw new Error('The selected model connection is unavailable.');
  const headers = { Authorization: `Bearer ${credential.key}` };
  if (modelProviderInfo[provider].catalog === 'bundled') return select();

  if (provider === 'google') {
    const tokens = new Set<string>();
    const ids = new Set<string>();
    let token: string | undefined;
    for (let page = 0; page < 100; page++) {
      const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
      url.searchParams.set('pageSize', '1000');
      if (token) url.searchParams.set('pageToken', token);
      const data = parse(
        z.object({
          models: z.array(z.unknown()).max(1000).default([]),
          nextPageToken: z.string().max(10000).optional(),
        }),
        await read(url, { 'x-goog-api-key': credential.key }),
      );
      for (const model of list(
        data.models,
        z.object({ name: z.string().max(210), supportedGenerationMethods: z.array(z.string()) }),
      )) {
        if (
          model.name.startsWith('models/') &&
          model.supportedGenerationMethods.includes('generateContent')
        )
          ids.add(model.name.slice('models/'.length));
      }
      token = data.nextPageToken;
      if (!token) return select(ids);
      if (tokens.has(token)) throw failed();
      tokens.add(token);
    }
    throw failed();
  }

  if (provider === 'mistral') {
    const data = parse(
      z.object({ data: z.array(z.unknown()).max(10000) }),
      await read('https://api.mistral.ai/v1/models', headers),
    );
    const models = list(
      data.data,
      z.object({
        id: modelId,
        archived: z.boolean().optional(),
        capabilities: z.object({
          completion_chat: z.boolean(),
          function_calling: z.boolean(),
          vision: z.boolean().optional(),
        }),
      }),
    ).filter(
      (model) =>
        !model.archived &&
        model.capabilities.completion_chat &&
        model.capabilities.function_calling,
    );
    const vision = new Map(models.map((model) => [model.id, model.capabilities.vision]));
    return (await select(models.map((model) => model.id))).map((model) => {
      const supportsImages = vision.get(model.id);
      if (supportsImages === undefined) return model;
      return {
        ...model,
        input: supportsImages
          ? [...new Set([...model.input, 'image' as const])]
          : model.input.filter((input) => input !== 'image'),
      };
    });
  }

  if (provider === 'radius') {
    const data = parse(
      z.object({
        baseUrl: z.literal('https://radius.pi.dev/v1'),
        models: z.array(z.unknown()).max(1000),
      }),
      await read('https://radius.pi.dev/v1/config', headers),
    );
    const models = list(data.models, catalogModel).map((model) => ({
      ...local.find((known) => known.id === model.id),
      ...model,
      api: 'pi-messages' as const,
      provider,
      baseUrl: data.baseUrl,
    }));
    return assistantModels([...new Map(models.map((model) => [model.id, model])).values()]);
  }

  if (Object.hasOwn(catalogEndpoints, provider)) {
    const data = await read(catalogEndpoints[provider as keyof typeof catalogEndpoints], headers);
    const models =
      provider === 'together' ? data : parse(z.object({ data: z.array(z.unknown()) }), data).data;
    const listed = list(
      models,
      gatewayModel.extend({ id: modelId, active: z.boolean().optional() }),
    );
    const available = new Map(
      listed.filter((model) => model.active !== false).map((model) => [model.id, model]),
    );
    return (await select(available.keys())).map((model) => {
      const entry = available.get(model.id)!;
      if (model.api !== 'openai-completions') return model;
      const offered = listedEfforts(entry);
      if (
        !offered &&
        !entry.supports_reasoning_effort &&
        !entry.supported_parameters?.includes('reasoning_effort')
      )
        return model;
      const mandatory = typeof entry.reasoning === 'object' && entry.reasoning.mandatory;
      const thinkingLevelMap = offered ? effortMap(offered, mandatory) : model.thinkingLevelMap;
      if (offered && !thinkingLevelMap) return { ...model, reasoning: false, thinkingLevelMap };
      return {
        ...model,
        reasoning: true,
        thinkingLevelMap,
        compat: { ...model.compat, supportsReasoningEffort: true },
      };
    });
  }
  throw new Error('This model provider is unavailable.');
}
