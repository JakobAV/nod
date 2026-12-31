import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { authorizeOpenRouter } from './authorize.ts';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  getSupportedThinkingLevels,
  hasApi,
  createAssistantMessageEventStream,
  isContextOverflow,
  isRetryableAssistantError,
  type Api,
  type AssistantMessage,
  type Context,
  type Model,
  type CredentialStore,
} from '@earendil-works/pi-ai';
import { ModelRuntime, type ProviderModelConfig } from '@earendil-works/pi-coding-agent';
import { Agent, Dispatcher1Wrapper } from 'undici';
import { z } from 'zod';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { logFailure } from '../../ports/failure-log.ts';
import { nodFetch, nodIdentity } from '../attribution.ts';
import {
  ModelAuthError,
  ModelCatalogError,
  ModelWorkspaceSelectionError,
} from '../../ports/models.ts';
import { appPages } from '../../shared/app-links.ts';
import { ElevenLabsConnectionError, readElevenLabsVoices } from '../elevenlabs/speech.ts';
import { openAIBaseUrl, openAIRequestError } from '../openai/api.ts';
import type {
  ModelAccess,
  ModelBackend,
  ModelCredential,
  ModelDefinition,
  ModelCatalogFailure,
} from '../../ports/models.ts';
import {
  bedrockRegionPattern,
  boundedPrice,
  modelPricingSignature,
  modelProviders,
  modelProviderNames,
  type ModelProvider,
  type ModelMethod,
  usesServerAddress,
} from '../../shared/models.ts';
import { signInPage } from '../../shared/sign-in-page.ts';
import type { PiModelCall, ModelRequestFacts } from './traces.ts';
import {
  ModelRequestError,
  PreparationLimitError,
  type AgentSessionOptions,
  type ModelFailure,
} from '../../ports/agent.ts';
import type { ProviderUsageEvent } from '../../ports/provider-usage.ts';
import { piUsageMetrics } from './usage.ts';
import { audioUsage, nativeAudioRequest, readsNativeAudio } from './audio.ts';
import { createModelMessages, modelContext } from './context.ts';
import { chatFormat, nativeFormats, resendRerouted } from './bifrost.ts';
import { anthropicCache, cachePrefixes, openAiCache } from './prompt-cache.ts';
import { withoutRequiredSchemaLoops } from '../../shared/json-schema.ts';
import { ModelServiceError, modelServiceError } from '../model-error.ts';
import {
  antLingModel,
  nativeAudioModel,
  selectModels,
  type SelectModels,
  openAIModels,
  assistantModelId,
  assistantModels,
  cloudflareCredential,
  discoveryCause,
  effortMap,
  gatewayModel,
  levels,
  listedEfforts,
  nativeCatalog,
} from './model-catalog.ts';
import {
  claudeCliCredential,
  claudeCliCredentialSchema,
  claudeCliRefresh,
  claudePickerModels,
  claudeSignIn,
  createClaudeCodeFetch,
  type ClaudeCliCredential,
} from './claude-cli.ts';

const reconnectChatGpt = `Reconnect your ChatGPT account in ${appPages['/settings/models']}.`;
const reconnectClaude = `Reconnect your Claude plan in ${appPages['/settings/models']}.`;

export const localModelSilenceMs = 30 * 60_000;
export const modelFirstEventMs = 90_000;
export const modelStreamSilenceMs = 10 * 60_000;

function requestedOutput(payload: unknown, maximum: number) {
  const body = (payload ?? {}) as Record<string, any>;
  return (
    [
      body.max_tokens,
      body.max_completion_tokens,
      body.max_output_tokens,
      body.maxTokens,
      body.inferenceConfig?.maxTokens,
      body.config?.maxOutputTokens,
      body.generationConfig?.maxOutputTokens,
    ].find((value) => Number.isSafeInteger(value) && value > 0) ?? maximum
  );
}

function supportedModel(model: Model<Api>): Model<Api> {
  if (model.provider === 'groq' && model.id.startsWith('qwen/'))
    return { ...model, compat: { ...model.compat, supportsDeveloperRole: false } };
  if (model.provider === 'openrouter' && model.id === 'xiaomi/mimo-v2.6-flash')
    return { ...model, compat: { ...model.compat, supportsStrictMode: false } };
  if (model.provider === 'openrouter' && model.id === 'openrouter/free')
    return { ...model, thinkingLevelMap: { ...model.thinkingLevelMap, off: null } };
  if (
    (model.provider === 'compatible' || model.provider === 'bifrost') &&
    model.thinkingLevelMap?.high === 'true'
  )
    return { ...model, thinkingLevelMap: { ...model.thinkingLevelMap, high: 'high' } };
  return model;
}

const resource = 'https://api.openai.com/v1';

const routers = {
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    perMillion: 1_000_000,
    compat: { thinkingFormat: 'openrouter' },
  },
  hostinger: { baseUrl: 'https://router.hostinger.com/v1', perMillion: 10_000, compat: {} },
} as const;
const issuer = 'https://auth.openai.com';
const bifrostPrices = 'https://getbifrost.ai/datasheet';
const bifrostPriceBytes = 20_000_000;
const bifrostTiers = [100_000, 128_000, 200_000, 272_000] as const;
const bifrostChatModes = new Set(['chat', 'responses']);
const bifrostRateFields = {
  input: 'input_cost_per_token',
  output: 'output_cost_per_token',
  cacheRead: 'cache_read_input_token_cost',
  cacheWrite: 'cache_creation_input_token_cost',
} as const;
const bifrostPriceSchema = z
  .object({
    provider: z.string().nullish(),
    mode: z.string().nullish(),
    input_cost_per_token: z.number().nonnegative().nullish(),
    output_cost_per_token: z.number().nonnegative().nullish(),
    supports_vision: z.boolean().nullish(),
    reasoning_effort_levels: z.array(z.string()).optional().catch(undefined),
  })
  .catchall(z.unknown());

type BifrostPrice = z.infer<typeof bifrostPriceSchema>;

const bifrostRate = (value: unknown) => z.number().nonnegative().safeParse(value).data;

function hasBifrostRates(price: BifrostPrice) {
  return price.input_cost_per_token != null && price.output_cost_per_token != null;
}

function bifrostCost(price: BifrostPrice | undefined) {
  if (price && !hasBifrostRates(price)) price = undefined;
  const rates = (suffix: string, base?: Record<string, number>) =>
    Object.fromEntries(
      Object.entries(bifrostRateFields).map(([name, field]) => {
        const value = bifrostRate(price?.[`${field}${suffix}`]);
        return [name, value === undefined ? (base?.[name] ?? 0) : value * 1_000_000];
      }),
    ) as Record<keyof typeof bifrostRateFields, number>;
  const cost = rates('');
  const tiers = bifrostTiers.flatMap((tokens) => {
    const suffix = `_above_${tokens / 1000}k_tokens`;
    return bifrostRate(price?.[`input_cost_per_token${suffix}`]) === undefined
      ? []
      : [{ ...rates(suffix, cost), inputTokensAbove: tokens }];
  });
  return tiers.length ? { ...cost, tiers } : cost;
}

function bifrostProvider(name: string) {
  if (name.includes('together')) return 'together_ai';
  if (name.includes('vertex_ai') || name === 'google-vertex') return 'vertex';
  return (
    (
      [
        ['bedrock', 'bedrock'],
        ['cohere', 'cohere'],
        ['runwayml', 'runway'],
        ['fireworks_ai', 'fireworks'],
        ['github_copilot', 'github-copilot'],
      ] as const
    ).find(([part]) => name.includes(part))?.[1] ?? name
  );
}

function bifrostRank(price: BifrostPrice, source: number) {
  const mode = price.mode?.toLowerCase();
  const chat = !mode || bifrostChatModes.has(mode) ? 0 : 1;
  const kind = mode === 'chat' ? 0 : mode === 'responses' ? 1 : !mode ? 2 : 3;
  return (hasBifrostRates(price) ? 0 : 32) + chat * 16 + source * 4 + kind;
}

function bifrostPriceIndex(sheet: Record<string, unknown>) {
  const index = new Map<string, BifrostPrice>();
  const ranks = new Map<string, number>();
  const set = (key: string, price: BifrostPrice, source: number) => {
    const rank = bifrostRank(price, source);
    if (rank >= (ranks.get(key) ?? Infinity)) return;
    index.set(key, price);
    ranks.set(key, rank);
  };
  for (const [rawKey, value] of Object.entries(sheet)) {
    const price = bifrostPriceSchema.safeParse(value).data;
    if (!price) continue;
    const key = rawKey.toLowerCase();
    set(key, price, 0);
    const provider = price.provider?.toLowerCase();
    if (!provider) continue;
    const normalized = bifrostProvider(provider);
    const name = key.startsWith(`${provider}/`) ? key.slice(provider.length + 1) : key;
    set(`${normalized}/${name}`, price, normalized === provider ? 1 : 2);
  }
  return index;
}

function bifrostPrice(index: Map<string, BifrostPrice>, model: string) {
  const id = model.toLowerCase();
  const slash = id.indexOf('/');
  return (
    index.get(id) ??
    (slash > 0
      ? index.get(`${bifrostProvider(id.slice(0, slash))}/${id.slice(slash + 1)}`)
      : undefined)
  );
}

const registration = 'dynamic_agent_client';
const planScope = 'chatgpt.tokens.use.direct';
const random = () => randomBytes(32).toString('base64url');
const emailSchema = z.string().trim().max(320).email().optional().catch(undefined);
const chatgptCredentialSchema = z.object({
  type: z.literal('oauth'),
  access: z.string().min(1).max(32000),
  refresh: z.string().min(1).max(32000),
  expires: z.number().positive().finite(),
  accountId: z.string().min(1).max(1000),
  clientId: z.string().min(1).max(1000),
  idToken: z.string().min(1).max(32000),
  email: emailSchema,
});
const tokenSchema = z.object({
  access_token: z.string().min(1).max(32000),
  refresh_token: z.string().min(1).max(32000),
  id_token: z.string().min(1).max(32000).optional(),
  expires_in: z.number().positive().max(31536000),
  scope: z.string().max(2000),
});

class TokenRejected extends Error {
  constructor(
    readonly statusCode: number,
    readonly code?: string,
  ) {
    super('The ChatGPT token request was rejected.');
  }
}

class AnthropicBadRequest extends ModelAuthError {}

function chatgptCredential(value: unknown) {
  const parsed = chatgptCredentialSchema.safeParse(value);
  if (!parsed.success) throw new ModelAuthError(reconnectChatGpt, true);
  return parsed.data;
}

function entries<T>(value: unknown, schema: z.ZodType<T>) {
  return z
    .array(z.unknown())
    .parse(value)
    .flatMap((item) => {
      const parsed = schema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    });
}

function modelListRestricted(message = '') {
  const scopes = [...message.matchAll(/\bMissing scopes:\s*([\s\S]*?)(?:\.(?=\s|$)|$)/g)];
  return scopes.length === 1 && scopes[0][1].trim() === 'api.model.read';
}

function catalogEfforts(catalog: ModelRuntime) {
  const names = new Map<string, string[]>();
  const qualified = new Map<string, string[]>();
  for (const model of catalog.getModels()) {
    const id = model.id.toLowerCase();
    const efforts = getSupportedThinkingLevels(model).map((level) =>
      level === 'off' ? 'none' : level,
    );
    qualified.set(`${model.provider}/${id}`, efforts);
    const previous = names.get(id);
    names.set(id, previous ? efforts.filter((level) => previous.includes(level)) : efforts);
  }
  const find = (name: string) => qualified.get(name) ?? names.get(name);
  return (id: string) => {
    let name = id.toLowerCase();
    for (;;) {
      const found = find(name) ?? find(name.replace(/-\d{4}-?\d{2}-?\d{2}$/, ''));
      if (found || !name.includes('/')) return found;
      name = name.slice(name.indexOf('/') + 1);
    }
  };
}

function gatewayThinking(
  entry: z.infer<typeof gatewayModel>,
  known: string[] | undefined,
  price?: BifrostPrice,
) {
  const { reasoning, supported_parameters: parameters } = entry;
  const required = typeof reasoning === 'object' && reasoning.mandatory;
  const listed = listedEfforts(entry);
  if (listed) return effortMap(listed, required);
  const supported =
    reasoning === true ||
    entry.supports_reasoning ||
    entry.supports_reasoning_effort ||
    parameters?.includes('reasoning') ||
    parameters?.includes('reasoning_effort');
  if (parameters && !supported) return;
  if (price?.supports_reasoning === false || price?.supports_reasoning_effort === false) return;
  const mandatory =
    required || price?.thinking_always_on === true || price?.supports_reasoning_disable === false;
  if (price?.reasoning_effort_levels?.length)
    return effortMap(price.reasoning_effort_levels, mandatory);
  const fallback =
    (supported ||
      price?.supports_reasoning === true ||
      price?.supports_reasoning_effort === true) &&
    !known?.some((level) => level !== 'none')
      ? ['none', 'low', 'medium', 'high']
      : (known ?? []);
  const offered = ['none', ...levels].filter((level) => {
    const flag = price?.[`supports_${level}_reasoning_effort`];
    return typeof flag === 'boolean' ? flag : fallback.includes(level);
  });
  return effortMap(offered, mandatory);
}

let endpointConnections: Dispatcher1Wrapper | undefined;
const keyless = 'nod-no-key';
const ollamaShowSchema = z.object({
  capabilities: z.array(z.string()).optional().catch(undefined),
  model_info: z.record(z.string(), z.unknown()).catch({}),
  parameters: z.string().catch(''),
  thinking: z
    .object({ values: z.array(z.union([z.string(), z.boolean()])) })
    .optional()
    .catch(undefined),
});

function ollamaModel(show: z.infer<typeof ollamaShowSchema>) {
  const trained = Object.entries(show.model_info).find(
    ([key, value]) => key.endsWith('.context_length') && typeof value === 'number' && value > 0,
  )?.[1] as number | undefined;
  const configured = Number(/^num_ctx\s+(\d+)$/m.exec(show.parameters)?.[1]) || undefined;
  const contextWindow = Math.min(trained ?? Infinity, configured ?? Infinity);
  return {
    usable: show.capabilities?.includes('tools'),
    images: show.capabilities?.includes('vision'),
    contextWindow: Number.isFinite(contextWindow) ? contextWindow : undefined,
    efforts: show.capabilities?.includes('thinking') === false ? [] : show.thinking?.values,
  };
}

const lmStudioModelSchema = z.object({
  key: z.string(),
  type: z.string(),
  max_context_length: z.number().int().positive().optional().catch(undefined),
  loaded_instances: z
    .array(z.object({ config: z.object({ context_length: z.number().int().positive() }) }))
    .catch([]),
  capabilities: z
    .object({
      vision: z.boolean().catch(false),
      trained_for_tool_use: z.boolean().optional().catch(undefined),
      reasoning: z
        .object({ allowed_options: z.array(z.string()) })
        .optional()
        .catch(undefined),
    })
    .catch({ vision: false }),
});

function lmStudioModel(model: z.infer<typeof lmStudioModelSchema>) {
  return {
    usable:
      ['llm', 'vlm'].includes(model.type) && model.capabilities.trained_for_tool_use !== false,
    images: model.capabilities.vision || model.type === 'vlm',
    contextWindow: model.loaded_instances[0]?.config.context_length ?? model.max_context_length,
    efforts: model.capabilities.reasoning?.allowed_options.map((option) =>
      option === 'off' ? false : option,
    ),
  };
}

export function createPiModelBackend(options: { fetch?: typeof fetch } = {}): ModelBackend {
  const request = options.fetch ?? nodFetch;
  let catalogRuntime: Promise<ModelRuntime> | undefined;
  const runtime = () =>
    (catalogRuntime ??= ModelRuntime.create({
      modelsPath: null,
      refreshOnCreate: false,
      allowModelNetwork: false,
    }));
  let efforts: ReturnType<typeof catalogEfforts> | undefined;
  const lookupEfforts = async () => (efforts ??= catalogEfforts(await runtime()));
  async function jsonResponse(
    response: Response,
    service = 'Model discovery',
    secrets: string[] = [],
  ) {
    if (!response.ok) throw await modelServiceError(response, service, secrets);
    return response.json();
  }
  async function json(url: string, init: RequestInit = {}) {
    return jsonResponse(await request(url, { ...init, signal: AbortSignal.timeout(15000) }));
  }
  const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), {
    [customFetch]: request,
  });
  async function tokens(body: Record<string, string>, signal: AbortSignal) {
    const response = await request(`${issuer}/api/accounts/oauth/token`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ ...body, resource }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      const code = z
        .object({ error: z.string().regex(/^[a-z_]{1,64}$/) })
        .safeParse(await response.json().catch(() => undefined)).data?.error;
      throw new TokenRejected(response.status, code);
    }
    const token = tokenSchema.parse(await response.json());
    if (!token.scope.split(/\s+/).includes(planScope))
      throw new ModelAuthError('Allow Nod to use your ChatGPT plan, then try again.', true);
    return token;
  }
  function definition(model: Model<Api>): ModelDefinition {
    model = supportedModel(model);
    return {
      choice: {
        id: model.id,
        name: model.name,
        efforts: getSupportedThinkingLevels(model),
        images: model.input.includes('image'),
        ...(readsNativeAudio(model) ? { audio: true } : {}),
        contextWindow: model.contextWindow,
      },
      spec: JSON.parse(JSON.stringify(model)),
    };
  }
  async function endpointCatalog(provider: 'compatible' | 'bifrost', credential?: ModelCredential) {
    if (credential?.type !== 'endpoint') throw new Error('Add the server address in Models.');
    const headers: Record<string, string> = credential.key
      ? { Authorization: `Bearer ${credential.key}` }
      : {};
    const secrets = [credential.url, credential.key ?? ''];
    const pendingPrices: Promise<Map<string, BifrostPrice>> =
      provider === 'bifrost'
        ? request(bifrostPrices, { redirect: 'error', signal: AbortSignal.timeout(30000) })
            .then(async (response) => {
              const text = response.ok ? await response.text() : '';
              return bifrostPriceIndex(
                text.length > bifrostPriceBytes
                  ? {}
                  : z.record(z.string(), z.unknown()).parse(JSON.parse(text)),
              );
            })
            .catch(() => new Map())
        : Promise.resolve(new Map());
    const failures: ModelCatalogFailure[] = [];
    let found: { url: string; data: unknown[] } | undefined;
    for (const url of credential.url.endsWith('/v1')
      ? [credential.url]
      : [credential.url, `${credential.url}/v1`]) {
      const response = await request(`${url}/models`, {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      }).catch((error: unknown) => {
        throw new Error(`Model discovery failed: ${discoveryCause(error, secrets)}.`);
      });
      const path = url === credential.url ? '/models' : '/v1/models';
      if (!response.ok) {
        const error = await modelServiceError(response, 'Model discovery', secrets);
        failures.push({ path, status: error.status, detail: error.details ?? '' });
        continue;
      }
      const list = z
        .object({ data: z.array(z.unknown()) })
        .safeParse(await response.json().catch(() => undefined));
      if (list.success) {
        found = { url, data: list.data.data };
        break;
      }
      failures.push({
        path,
        status: response.status,
        detail: 'The server returned an invalid model list.',
      });
    }
    if (!found) throw new ModelCatalogError(failures);
    const size = z.number().int().positive().optional().catch(undefined);
    const listed = entries(
      found.data,
      gatewayModel.extend({
        context_length: size,
        context_window: size,
        max_model_len: size,
      }),
    );
    const root = found.url.replace(/\/v1$/, '');
    const serverJson = (path: string, init: RequestInit = {}) =>
      request(`${root}${path}`, {
        ...init,
        headers: { ...headers, ...init.headers },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
        .then((response) => (response.ok ? response.json() : undefined))
        .catch(() => undefined);
    const [version, studio] = await Promise.all([
      serverJson('/api/version'),
      provider === 'compatible' ? serverJson('/api/v1/models') : undefined,
    ]);
    const native =
      provider === 'bifrost' ? nativeFormats(version, root, await runtime()) : undefined;
    const ollama = z.object({ version: z.string() }).safeParse(version).success;
    const running = ollama ? await serverJson('/api/ps') : undefined;
    const loadedModels = entries(
      z.object({ models: z.array(z.unknown()) }).safeParse(running).data?.models ?? [],
      z.object({
        name: z.string().min(1).max(200).optional(),
        model: z.string().min(1).max(200).optional(),
        context_length: z.number().int().positive(),
      }),
    );
    const studioModels = entries(
      z.object({ models: z.array(z.unknown()) }).safeParse(studio).data?.models ?? [],
      lmStudioModelSchema,
    );
    const prices = await pendingPrices;
    const lookup = await lookupEfforts();
    const models: ModelDefinition[] = [];
    for (let index = 0; index < listed.length; index += 3) {
      const batch = await Promise.all(
        listed.slice(index, index + 3).map(async (entry) => {
          const studioModel = studioModels.find((model) => model.key === entry.id);
          const shown =
            ollama && !studioModel
              ? ollamaShowSchema.safeParse(
                  await serverJson('/api/show', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ model: entry.id }),
                  }),
                )
              : undefined;
          const known = studioModel
            ? lmStudioModel(studioModel)
            : shown?.success
              ? ollamaModel(shown.data)
              : undefined;
          if (known?.usable === false) return [];
          const price = bifrostPrice(prices, entry.id);
          const thinkingLevelMap = known?.efforts
            ? effortMap(known.efforts)
            : gatewayThinking(entry, lookup(entry.id), price);
          const reportedContext =
            known?.contextWindow ??
            entry.context_length ??
            entry.context_window ??
            entry.max_model_len ??
            128_000;
          const contextWindow = Math.min(
            reportedContext,
            ...(studioModel
              ? []
              : loadedModels
                  .filter((model) => model.name === entry.id || model.model === entry.id)
                  .map((model) => model.context_length)),
          );
          return [
            definition({
              id: entry.id,
              name: entry.id,
              provider,
              ...(native?.(entry.id) ?? chatFormat(found.url)),
              reasoning: !!thinkingLevelMap,
              thinkingLevelMap,
              input: known?.images || price?.supports_vision ? ['text', 'image'] : ['text'],
              contextWindow,
              maxTokens: Math.min(32_768, Math.floor(contextWindow / 2)),
              cost: bifrostCost(price),
            } as Model<Api>),
          ];
        }),
      );
      models.push(...batch.flat());
    }
    return models;
  }
  async function cloudResponse(url: string, init: RequestInit, service: string, key: string) {
    const response = await request(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if ([400, 401, 403, 404].includes(response.status)) {
      const error = await modelServiceError(response, `${service} model discovery`, [key]);
      throw new ModelAuthError(error.message);
    }
    return response;
  }
  async function bedrockCatalog(select: SelectModels, credential: ModelCredential) {
    if (credential.type !== 'bedrock' || !bedrockRegionPattern.test(credential.region))
      throw new Error('This model connection is unavailable.');
    const root = `https://bedrock.${credential.region}.amazonaws.com`;
    const list = async (path: string) =>
      jsonResponse(
        await cloudResponse(
          `${root}${path}`,
          { headers: { Authorization: `Bearer ${credential.key}` } },
          'Amazon Bedrock',
          credential.key,
        ),
      );
    const available = new Set(
      entries(
        (await list('/foundation-models?byInferenceType=ON_DEMAND&byOutputModality=TEXT'))
          .modelSummaries,
        z.object({ modelId: z.string() }),
      ).map((model) => model.modelId),
    );
    let page: string | undefined;
    do {
      const profiles = await list(
        `/inference-profiles?type=SYSTEM_DEFINED&maxResults=1000${page ? `&nextToken=${encodeURIComponent(page)}` : ''}`,
      );
      for (const profile of entries(
        profiles.inferenceProfileSummaries,
        z.object({ inferenceProfileId: z.string(), status: z.literal('ACTIVE') }),
      ))
        available.add(profile.inferenceProfileId);
      page =
        typeof profiles.nextToken === 'string' && profiles.nextToken !== page
          ? profiles.nextToken
          : undefined;
    } while (page);
    return (await select(available)).map(definition);
  }
  async function vertexCatalog(
    local: readonly Model<Api>[],
    select: SelectModels,
    credential: ModelCredential,
  ) {
    if (credential.type !== 'api_key' || !local.length)
      throw new Error('This model connection is unavailable.');
    const response = await request(
      `https://aiplatform.googleapis.com/v1/publishers/google/models/${local[0].id}:countTokens`,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': credential.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'nod' }] }] }),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      },
    );
    if ([400, 401, 403].includes(response.status)) {
      const error = await modelServiceError(response, 'Google Vertex AI model discovery', [
        credential.key,
      ]);
      throw new ModelAuthError(error.message);
    }
    if (!response.ok && response.status !== 404)
      throw await modelServiceError(response, 'Google Vertex AI model discovery', [credential.key]);
    await response.body?.cancel();
    return (await select()).map(definition);
  }
  async function azureCatalog(select: SelectModels, credential: ModelCredential) {
    if (credential.type !== 'azure') throw new Error('This model connection is unavailable.');
    const [model] = await select([credential.model]);
    if (!model) throw new Error('This model connection is unavailable.');
    await jsonResponse(
      await cloudResponse(
        `${credential.url}/models`,
        { headers: { 'api-key': credential.key } },
        'Azure OpenAI',
        credential.key,
      ),
    );
    return [definition({ ...model, baseUrl: credential.url })];
  }
  return {
    async signIn({ provider: signInProvider, signal: requestedSignal, hostId, previous }) {
      if (signInProvider === 'anthropic')
        return claudeSignIn({ signal: requestedSignal, previous });
      const controller = new AbortController();
      const signal = AbortSignal.any([requestedSignal, controller.signal]);
      const refused = (message: string, reason: string) =>
        new ModelAuthError(message, false, { cause: { reason } });
      const canceled = (reason = 'aborted') => refused('ChatGPT sign-in was canceled.', reason);
      if (signal.aborted) throw canceled();
      const saved = chatgptCredentialSchema.safeParse(previous).data;
      const state = random();
      const nonce = random();
      const verifier = random();
      let settled = false;
      let claimed = false;
      let grant!: (value: { code: string; clientId: string }) => void;
      let refuse!: (error: Error) => void;
      const granted = new Promise<{ code: string; clientId: string }>((resolve, reject) => {
        grant = resolve;
        refuse = reject;
      });
      granted.catch(() => {});
      const abort = () => refuse(canceled());
      signal.addEventListener('abort', abort, { once: true });
      const expected = new URL('http://127.0.0.1:1455/auth/callback');
      const complete = (callback: URL) => {
        if (settled || claimed || signal.aborted)
          throw refused('This sign-in request has expired. Start a new connection.', 'expired');
        if (
          callback.origin !== expected.origin ||
          callback.pathname !== expected.pathname ||
          callback.username ||
          callback.password ||
          callback.hash ||
          callback.searchParams.getAll('state').length !== 1 ||
          callback.searchParams.get('state') !== state
        )
          throw refused('This sign-in callback is invalid or was declined.', 'callback_mismatch');
        if (callback.searchParams.has('error')) {
          if (
            callback.searchParams.getAll('error').length !== 1 ||
            !callback.searchParams.get('error') ||
            callback.searchParams.has('code')
          )
            throw refused('This sign-in callback is invalid.', 'invalid_callback');
          const declined = canceled('declined');
          claimed = true;
          refuse(declined);
          throw declined;
        }
        const codes = callback.searchParams.getAll('code');
        const issued = callback.searchParams.getAll('client_id');
        const clientId = saved
          ? issued.length === 0 || (issued.length === 1 && issued[0] === saved.clientId)
            ? saved.clientId
            : undefined
          : issued.length === 1 && issued[0] && issued[0] !== registration
            ? issued[0]
            : undefined;
        if (codes.length !== 1 || !codes[0] || !clientId)
          throw refused('This sign-in callback is invalid.', 'invalid_callback');
        claimed = true;
        grant({ code: codes[0], clientId });
      };
      let exchange!: Promise<ModelCredential>;
      const server = createServer((request, response) => {
        const send = (status: number) => {
          const page = signInPage(status === 200, random(), 'ChatGPT');
          response.writeHead(status, { ...page.headers, Connection: 'close' });
          response.end(page.html);
        };
        try {
          const callback = new URL(request.url ?? '/', expected);
          if (request.method !== 'GET' || callback.pathname !== expected.pathname) {
            send(404);
            return;
          }
          complete(callback);
          void exchange.then(
            () => send(200),
            () => send(400),
          );
        } catch (error) {
          if (!claimed)
            logFailure('model_sign_in_failed', Object(error).cause, {
              provider: 'openai',
              reason: Object(Object(error).cause).reason,
              phase: 'callback',
            });
          send(400);
        }
      });
      let closing: Promise<void> | undefined;
      const close = () =>
        (closing ??= new Promise<void>((resolve) => {
          const timeout = setTimeout(() => server.closeAllConnections(), 1000);
          timeout.unref();
          server.close(() => {
            clearTimeout(timeout);
            resolve();
          });
          server.closeIdleConnections();
        }));
      const listen = (port: number) =>
        new Promise<void>((resolve, reject) => {
          server.once('error', reject);
          server.listen(port, expected.hostname, () => {
            server.off('error', reject);
            resolve();
          });
        });
      try {
        await listen(Number(expected.port)).catch(() => listen(0));
        server.on('error', () => controller.abort());
        if (signal.aborted) throw canceled();
      } catch (error) {
        signal.removeEventListener('abort', abort);
        await close();
        if (error instanceof ModelAuthError) throw error;
        throw new ModelAuthError('ChatGPT sign-in couldn’t start. Try again.', false, {
          cause: { reason: 'callback_server_failed', code: Object(error).code },
        });
      }
      expected.port = String((server.address() as AddressInfo).port);
      const url = new URL(`${issuer}/api/accounts/authorize`);
      url.search = new URLSearchParams({
        client_id: saved?.clientId ?? registration,
        ...(saved
          ? { id_token_hint: saved.idToken, ...(saved.email ? { login_hint: saved.email } : {}) }
          : { agent_name_hint: 'Nod' }),
        ext_agent_host_id: `urn:uuid:${hostId}`,
        response_type: 'code',
        redirect_uri: expected.href,
        scope: `openid profile email offline_access resource.invoke ${planScope}`,
        resource,
        state,
        nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }).toString();
      exchange = (async (): Promise<ModelCredential> => {
        try {
          const { code, clientId } = await granted;
          const token = await tokens(
            {
              grant_type: 'authorization_code',
              client_id: clientId,
              code,
              code_verifier: verifier,
              redirect_uri: expected.href,
            },
            signal,
          );
          if (!token.id_token) throw new Error('Missing ID token.');
          const { payload } = await jwtVerify(token.id_token, keys, {
            issuer,
            audience: clientId,
            algorithms: ['RS256'],
            requiredClaims: ['sub', 'exp'],
          });
          if (payload.nonce !== nonce || typeof payload.sub !== 'string' || !payload.sub)
            throw new Error('Invalid ID token.');
          if (saved && payload.sub !== saved.accountId)
            throw new ModelAuthError(
              'That’s a different ChatGPT account. Add it as a new connection instead.',
            );
          return {
            type: 'oauth',
            access: token.access_token,
            refresh: token.refresh_token,
            expires: Date.now() + token.expires_in * 1000,
            accountId: payload.sub,
            clientId,
            idToken: token.id_token,
            email: emailSchema.parse(payload.email),
          };
        } catch (error) {
          if (error instanceof ModelAuthError) throw error;
          throw new ModelAuthError(
            signal.aborted
              ? 'ChatGPT sign-in was canceled.'
              : error instanceof TokenRejected && error.code === 'invalid_grant'
                ? 'OpenAI didn’t approve this connection. Use a ChatGPT Plus or Pro plan, or add an API key.'
                : 'ChatGPT sign-in didn’t finish. Try again.',
            false,
            { cause: error },
          );
        }
      })();
      const result = exchange.finally(async () => {
        settled = true;
        signal.removeEventListener('abort', abort);
        await close();
      });
      exchange.catch(() => {});
      result.catch(() => {});
      return { url: url.toString(), state, result, complete };
    },
    async connectKey(provider, credential, saved) {
      if (
        provider === 'anthropic' &&
        credential.type === 'api_key' &&
        credential.key.trim().startsWith('sk-ant-oat')
      )
        throw new ModelAuthError(
          'Nod does not use Claude setup tokens. Connect your Claude plan through Claude Code, or paste an Anthropic API key.',
        );
      try {
        return { credential, models: await this.catalog(provider, 'api_key', credential, saved) };
      } catch (error) {
        if (
          provider !== 'anthropic' ||
          credential.type !== 'api_key' ||
          credential.workspaceId ||
          !(error instanceof AnthropicBadRequest)
        )
          throw error;
      }
      let workspaces;
      try {
        const response = await request(
          'https://api.anthropic.com/v1/organizations/workspaces?include_default=true&limit=1000',
          {
            headers: { 'x-api-key': credential.key, 'anthropic-version': '2023-06-01' },
            signal: AbortSignal.timeout(15000),
            redirect: 'error',
          },
        );
        if (!response.ok) {
          const error = await modelServiceError(response, 'Anthropic workspace discovery', [
            credential.key,
          ]);
          if ([400, 401, 403, 404].includes(response.status))
            throw new ModelAuthError(
              `${error.message} Enter its Workspace ID from the Claude Console.`,
            );
          throw error;
        }
        workspaces = z
          .object({
            data: z
              .array(
                z.object({
                  id: z
                    .string()
                    .min(1)
                    .max(100)
                    .regex(/^[\x21-\x7e]+$/),
                  name: z.string().min(1).max(200),
                  archived_at: z.null(),
                }),
              )
              .max(1000),
            has_more: z.boolean(),
          })
          .parse(await response.json());
      } catch (cause) {
        if (cause instanceof ModelAuthError || cause instanceof ModelServiceError) throw cause;
        throw new Error(
          `Anthropic workspace discovery failed: ${discoveryCause(cause, [credential.key])}.`,
          {
            cause,
          },
        );
      }
      if (!workspaces.data.length)
        throw new ModelAuthError(
          'Nod couldn’t discover a workspace for this key. Enter its Workspace ID from the Claude Console.',
        );
      if (workspaces.has_more || workspaces.data.length !== 1)
        throw new ModelWorkspaceSelectionError(
          workspaces.data.map(({ id, name }) => ({ id, name })),
        );
      const resolved = { ...credential, workspaceId: workspaces.data[0].id };
      return {
        credential: resolved,
        models: await this.catalog(provider, 'api_key', resolved, saved),
      };
    },
    async catalog(
      provider: ModelProvider,
      method: ModelMethod,
      credential?: ModelCredential,
      saved: ModelDefinition[] = [],
    ) {
      if (provider === 'elevenlabs') {
        if (credential?.type !== 'api_key' || method !== 'api_key')
          throw new ModelAuthError('Connect ElevenLabs with an API key.');
        try {
          await readElevenLabsVoices(credential.key, request);
          return [];
        } catch (error) {
          throw new ModelAuthError(
            error instanceof ElevenLabsConnectionError
              ? error.message
              : 'ElevenLabs voices could not be loaded. Try again.',
          );
        }
      }
      if (!modelProviders.includes(provider))
        throw new Error('This model provider is unavailable.');
      if (provider === 'compatible' || provider === 'bifrost')
        return endpointCatalog(provider, credential);
      let local = assistantModels(
        provider === 'ant-ling' ? [antLingModel] : (await runtime()).getModels(provider),
      );
      if (provider === 'openai') {
        const own = openAIModels(credential?.type === 'api_key' ? credential.region : undefined);
        local = [...local.filter((m) => !own.some(({ id }) => id === m.id)), ...own];
      }
      if (provider === 'openai' && method === 'api_key') {
        const baseUrl = openAIBaseUrl(
          credential?.type === 'api_key' ? credential.region : undefined,
        );
        local = [...local, nativeAudioModel].map((model) => ({ ...model, baseUrl }));
      }
      const previous = saved.map(({ spec }) => ({
        ...(spec as unknown as Model<Api>),
        ...(provider === 'azure' && { baseUrl: '' }),
      }));
      const select = (ids?: Iterable<string | undefined>) =>
        selectModels(
          provider,
          local,
          previous,
          request,
          credential?.type === 'api_key' ? credential.region : undefined,
          ids,
        );
      if (!credential) return (provider === 'azure' ? await select() : local).map(definition);
      if (provider === 'anthropic' && method === 'subscription') {
        const current = claudeCliCredential(credential);
        const offered = (await claudePickerModels(current.configDir)) ?? [];
        const matched = await select([
          ...offered
            .flatMap((model) => [model.value, model.resolvedModel])
            .filter((id) => id?.startsWith('claude-')),
          ...previous.map((model) => model.id),
        ]);
        return (matched.length && (offered.length || previous.length) ? matched : local).map(
          definition,
        );
      }
      if (provider === 'amazon-bedrock') return bedrockCatalog(select, credential);
      if (provider === 'google-vertex') return vertexCatalog(local, select, credential);
      if (provider === 'azure') return azureCatalog(select, credential);
      const router =
        provider === 'openrouter' || provider === 'hostinger' ? routers[provider] : undefined;
      if (provider !== 'openai' && provider !== 'anthropic' && !router)
        return (await nativeCatalog(provider, local, credential, request, select)).map(definition);
      if (credential.type !== 'api_key' && credential.type !== 'oauth')
        throw new Error('This model connection is unavailable.');
      if (method === 'subscription') chatgptCredential(credential);
      const key = credential.type === 'api_key' ? credential.key : credential.access;
      const url = router
        ? `${router.baseUrl}/models`
        : provider === 'anthropic'
          ? 'https://api.anthropic.com/v1/models?limit=1000'
          : `${method === 'api_key' && credential.type === 'api_key' ? openAIBaseUrl(credential.region) : resource}/models`;
      const headers: Record<string, string> =
        provider === 'anthropic'
          ? {
              'x-api-key': key,
              'anthropic-version': '2023-06-01',
              ...(credential.type === 'api_key' && credential.workspaceId
                ? { 'anthropic-workspace-id': credential.workspaceId }
                : {}),
            }
          : { Authorization: `Bearer ${key}` };
      const accepted = async (response: Response) => {
        if (provider === 'openai' && method === 'api_key') return response;
        if (provider === 'anthropic' && response.status === 400) {
          await response.body?.cancel();
          throw new AnthropicBadRequest(
            'Anthropic didn’t accept this connection. Check the API key and Workspace ID in the Claude Console. Keys that aren’t scoped to one workspace need a Workspace ID.',
          );
        }
        if (provider === 'anthropic' && [403, 404].includes(response.status)) {
          await response.body?.cancel();
          throw new ModelAuthError(
            'Anthropic denied access. Check that the key can use this workspace and list its models.',
          );
        }
        if (response.status !== 401) return response;
        await response.body?.cancel();
        throw method === 'subscription'
          ? new ModelAuthError(reconnectChatGpt, true)
          : new ModelAuthError(
              `${modelProviderNames[provider]} didn’t accept this API key. Check it and try again.`,
            );
      };
      if (provider === 'openrouter') {
        const account = z
          .object({
            data: z.object({
              is_management_key: z.boolean().optional(),
              is_provisioning_key: z.boolean().optional(),
            }),
          })
          .parse(
            await jsonResponse(
              await accepted(
                await request('https://openrouter.ai/api/v1/key', {
                  headers,
                  signal: AbortSignal.timeout(15000),
                  redirect: 'error',
                }),
              ),
            ),
          );
        if (account.data.is_management_key || account.data.is_provisioning_key)
          throw new ModelAuthError('Use an inference key for OpenRouter.');
      }
      const response = await accepted(
        await request(url, {
          headers,
          signal: AbortSignal.timeout(15000),
          redirect: 'error',
        }),
      );
      if (provider === 'openai' && method === 'api_key' && !response.ok) {
        const error = await openAIRequestError(response, key);
        if (response.status === 403 && modelListRestricted(error.reason))
          return local.map(definition);
        throw new ModelAuthError(error.message);
      }
      const data = await jsonResponse(response, `${modelProviderNames[provider]} model discovery`, [
        key,
      ]);
      if (!router) {
        const list = entries(
          method === 'subscription' ? data.models : data.data,
          z.object({
            id: z.string().optional(),
            slug: z.string().optional(),
            visibility: z.string().optional(),
          }),
        );
        const ids = new Set(
          list.filter((m) => !m.visibility || m.visibility === 'list').map((m) => m.slug ?? m.id),
        );
        return (await select(ids)).map(definition);
      }
      const lookup = await lookupEfforts();
      const list = entries(
        data.data,
        gatewayModel.extend({
          name: z.string(),
          context_length: z.number().positive(),
          max_output_tokens: z.number().positive().nullable().optional(),
          supported_parameters: z.array(z.string()),
          supported_endpoints: z.array(z.string()).optional(),
          architecture: z.object({
            input_modalities: z.array(z.string()),
            output_modalities: z.array(z.string()),
          }),
          top_provider: z
            .object({ max_completion_tokens: z.number().nullable().optional() })
            .optional(),
          pricing: z.object({
            prompt: z.coerce.number().finite(),
            completion: z.coerce.number().finite(),
            input_cache_read: z.coerce.number().nonnegative().finite().optional(),
            input_cache_write: z.coerce.number().nonnegative().finite().optional(),
          }),
        }),
      );
      return list
        .filter(
          (m) =>
            m.supported_parameters.includes('tools') &&
            m.architecture.input_modalities.includes('text') &&
            m.architecture.output_modalities.includes('text') &&
            m.architecture.output_modalities.every((modality) => modality === 'text') &&
            assistantModelId(m.id) &&
            !m.id.includes(':batch') &&
            (!m.supported_endpoints || m.supported_endpoints.includes('/v1/chat/completions')),
        )
        .map((m) => {
          const known = local.find((model) => model.id === m.id);
          const thinkingLevelMap = gatewayThinking(m, lookup(`${provider}/${m.id}`));
          return definition({
            ...known,
            id: m.id,
            name: m.name,
            api: known?.api ?? 'openai-completions',
            provider,
            baseUrl: known?.baseUrl ?? router.baseUrl,
            compat: known?.compat ?? router.compat,
            reasoning: !!thinkingLevelMap,
            input: m.architecture.input_modalities.includes('image') ? ['text', 'image'] : ['text'],
            contextWindow: m.context_length,
            maxTokens:
              m.top_provider?.max_completion_tokens ??
              m.max_output_tokens ??
              known?.maxTokens ??
              Math.min(32_768, Math.floor(m.context_length / 2)),
            cost: {
              input: m.pricing.prompt * router.perMillion,
              output: m.pricing.completion * router.perMillion,
              cacheRead:
                m.pricing.input_cache_read !== undefined
                  ? m.pricing.input_cache_read * router.perMillion
                  : (known?.cost.cacheRead ?? 0),
              cacheWrite:
                m.pricing.input_cache_write !== undefined
                  ? m.pricing.input_cache_write * router.perMillion
                  : (known?.cost.cacheWrite ?? 0),
            },
            thinkingLevelMap,
          } as Model<Api>);
        });
    },
    authorize: authorizeOpenRouter,
    async exchange(_provider, secret, callback) {
      const s = z
        .object({ state: z.string(), verifier: z.string(), redirectUri: z.string() })
        .parse(secret);
      if (
        callback.searchParams.getAll('state').length !== 1 ||
        callback.searchParams.get('state') !== s.state ||
        callback.searchParams.has('error') ||
        callback.searchParams.getAll('code').length !== 1
      )
        throw new Error('This sign-in request is invalid or was declined.');
      const expected = new URL(s.redirectUri);
      if (callback.origin !== expected.origin || callback.pathname !== expected.pathname)
        throw new Error('Invalid sign-in callback.');
      const result = z.object({ key: z.string().min(1).max(32000) }).parse(
        await json('https://openrouter.ai/api/v1/auth/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: callback.searchParams.get('code')!,
            code_verifier: s.verifier,
            code_challenge_method: 'S256',
          }),
        }),
      );
      return { type: 'api_key', key: result.key };
    },
    async refresh(credential) {
      if (credential.type === 'claude_cli')
        return claudeCliRefresh(claudeCliCredential(credential));
      if (credential.type !== 'oauth') return credential;
      const current = chatgptCredential(credential);
      try {
        const token = await tokens(
          {
            grant_type: 'refresh_token',
            client_id: current.clientId,
            refresh_token: current.refresh,
          },
          AbortSignal.timeout(15000),
        );
        return {
          ...current,
          access: token.access_token,
          refresh: token.refresh_token,
          expires: Date.now() + token.expires_in * 1000,
        };
      } catch (error) {
        if (error instanceof ModelAuthError) throw error;
        const terminal =
          error instanceof TokenRejected && [400, 401, 403].includes(error.statusCode);
        throw new ModelAuthError(
          terminal ? reconnectChatGpt : 'ChatGPT is temporarily unavailable. Try again.',
          terminal,
          { cause: error },
        );
      }
    },
  };
}

function portableToolCallIds(messages: Context['messages'], model: string): Context['messages'] {
  const portable = /^[A-Za-z0-9]{9}$/;
  const used = new Set(
    messages.flatMap((message) =>
      message.role === 'assistant'
        ? message.content.flatMap((part) =>
            part.type === 'toolCall' && portable.test(part.id) ? [part.id] : [],
          )
        : [],
    ),
  );
  const ids = new Map<string, string>();
  return messages.map((message) => {
    if (message.role === 'toolResult') {
      const id = ids.get(message.toolCallId);
      return id ? { ...message, toolCallId: id } : message;
    }
    if (message.role !== 'assistant') return message;
    ids.clear();
    if (message.model === model) return message;
    return {
      ...message,
      content: message.content.map((part) => {
        if (part.type !== 'toolCall' || portable.test(part.id)) return part;
        let id = createHash('sha256').update(part.id).digest('hex').slice(0, 9);
        for (let attempt = 1; used.has(id); attempt++)
          id = createHash('sha256').update(`${attempt}:${part.id}`).digest('hex').slice(0, 9);
        used.add(id);
        ids.set(part.id, id);
        return { ...part, id };
      }),
    };
  });
}

const googleApis = new Set<Api>(['google-generative-ai', 'google-vertex', 'google-interactions']);
const googleSchemas = new WeakMap<object, unknown>();

function googleTools(context: Context): Context {
  const loosen = <T extends { parameters: unknown }>(tools: T[] | undefined) =>
    tools?.map((tool) => {
      const parameters = tool.parameters;
      if (!parameters || typeof parameters !== 'object') return tool;
      if (!googleSchemas.has(parameters))
        googleSchemas.set(parameters, withoutRequiredSchemaLoops(parameters));
      return { ...tool, parameters: googleSchemas.get(parameters) } as T;
    });
  return {
    ...context,
    ...(context.tools ? { tools: loosen(context.tools) } : {}),
    messages: context.messages.map((message) =>
      message.role === 'system' && message.toolsAdded
        ? { ...message, toolsAdded: loosen(message.toolsAdded) }
        : message,
    ),
  };
}

function textContentParts(event: unknown) {
  const choices = (event as { choices?: unknown } | null)?.choices;
  if (!Array.isArray(choices)) return;
  for (const choice of choices as Array<{ delta?: { content?: unknown } } | null>) {
    const delta = choice?.delta;
    if (delta && Array.isArray(delta.content))
      delta.content = delta.content
        .map((part: { type?: unknown; text?: unknown } | string | null) =>
          typeof part === 'string'
            ? part
            : part?.type === 'text' && typeof part.text === 'string'
              ? part.text
              : '',
        )
        .join('');
  }
}

export async function createPiModelRuntime(
  access: ModelAccess,
  {
    trace,
    readAudio,
    reportCacheUsage,
    sharedSystemPrompt,
    sharedDelivery,
    helperContext,
    automatic = false,
  }: {
    trace?: (call: PiModelCall) => void;
    readAudio?: AgentSessionOptions['readAudio'];
    reportCacheUsage?: (usage: ProviderUsageEvent) => void;
    sharedSystemPrompt?: string;
    sharedDelivery?: boolean;
    helperContext?: () => string | undefined;
    automatic?: boolean;
  } = {},
) {
  const subscription = access.method === 'subscription';
  const provider = access.provider;
  const reconnect = async (credential?: ModelCredential) => {
    await access.needsReconnect?.(credential);
    return new ModelAuthError(provider === 'anthropic' ? reconnectClaude : reconnectChatGpt, true);
  };
  let claudeCli: ClaudeCliCredential | undefined;
  if (subscription && provider === 'anthropic') {
    const value = await access.read();
    const parsed = claudeCliCredentialSchema.safeParse(value);
    if (!parsed.success) throw await reconnect(value);
    claudeCli = parsed.data;
  }
  const validSubscription =
    (provider === 'openai' &&
      access.definition.spec.provider === provider &&
      access.definition.spec.api === 'openai-responses' &&
      access.definition.spec.baseUrl === resource) ||
    (provider === 'anthropic' &&
      Boolean(claudeCli) &&
      access.definition.spec.provider === provider &&
      access.definition.spec.api === 'anthropic-messages' &&
      access.definition.spec.baseUrl === 'https://api.anthropic.com');
  if (subscription && !validSubscription) throw await reconnect();
  const secrets = new Set<string>();
  let credentialFailure: { message: string; failure: ModelFailure } | undefined;
  const credentials: CredentialStore = {
    async read(providerId): ReturnType<CredentialStore['read']> {
      if (providerId !== provider) return undefined;
      let credential: ModelCredential | undefined;
      try {
        credential = await access.read();
        credentialFailure = undefined;
      } catch (error) {
        if (error instanceof ModelRequestError && error.failure)
          credentialFailure = { message: error.message, failure: error.failure };
        throw error;
      }
      if (!credential) throw new Error('The selected model connection is unavailable.');
      if (subscription) {
        if (claudeCli) return { type: 'api_key', key: keyless };
        const parsed = chatgptCredentialSchema.safeParse(credential);
        if (!parsed.success) throw await reconnect(credential);
        const value = parsed.data;
        for (const secret of [value.access, value.refresh, value.idToken]) secrets.add(secret);
        return { type: 'oauth', access: value.access, refresh: '', expires: value.expires };
      }
      if (credential.type === 'oauth' || credential.type === 'claude_cli')
        throw new Error('The selected model connection is unavailable.');
      if (credential.key) secrets.add(credential.key);
      if (provider === 'anthropic' && credential.type === 'api_key')
        return {
          type: 'api_key',
          key: credential.key,
          env: { ANTHROPIC_WORKSPACE_ID: credential.workspaceId ?? '' },
        };
      if (provider === 'cloudflare-workers-ai' || provider === 'cloudflare-ai-gateway') {
        const value = cloudflareCredential(provider, credential);
        return {
          type: 'api_key',
          key: value.key,
          env: {
            CLOUDFLARE_ACCOUNT_ID: value.accountId,
            ...(value.gatewayId ? { CLOUDFLARE_GATEWAY_ID: value.gatewayId } : {}),
          },
        };
      }
      if (credential.type === 'bedrock')
        return { type: 'api_key', key: credential.key, env: { AWS_REGION: credential.region } };
      if (credential.type === 'azure')
        return {
          type: 'api_key',
          key: credential.key,
          env: {
            AZURE_OPENAI_BASE_URL: credential.url,
            AZURE_OPENAI_API_VERSION: 'v1',
            AZURE_OPENAI_DEPLOYMENT_NAME_MAP: `${access.definition.choice.id}=${credential.deployment}`,
          },
        };
      return { type: 'api_key', key: credential.key || keyless };
    },
    async list() {
      return [{ providerId: provider, type: subscription ? 'oauth' : 'api_key' }];
    },
    async modify() {
      throw new Error('Model credentials are managed by Nod.');
    },
    async delete() {
      throw new Error('Model credentials are managed by Nod.');
    },
  };
  const runtime = await ModelRuntime.create({
    credentials,
    modelsPath: null,
    refreshOnCreate: false,
    allowModelNetwork: false,
  });
  if (provider === 'anthropic') {
    const getAuth = runtime.getAuth.bind(runtime);
    runtime.getAuth = async (target, overrides) => {
      const result =
        typeof target === 'string'
          ? await getAuth(target, overrides)
          : await getAuth(target, overrides);
      const workspaceId = result?.env?.ANTHROPIC_WORKSPACE_ID;
      if (!result || !workspaceId) return result;
      return {
        ...result,
        auth: {
          ...result.auth,
          headers: { ...result.auth.headers, 'anthropic-workspace-id': workspaceId },
        },
      };
    };
  }
  const limits = modelContext(
    access.definition.spec as unknown as Model<Api>,
    access.textModel?.definition.spec as unknown as Model<Api> | undefined,
  ).model;
  runtime.registerProvider(provider, {
    models: [access.definition, ...(access.textModel ? [access.textModel.definition] : [])].map(
      ({ spec }) => {
        const model = supportedModel(spec as unknown as Model<Api>);
        const shaped = claudeCli
          ? {
              ...model,
              compat: {
                ...model.compat,
                supportsMessageThreads: false,
                supportsMidConvoSystemMessages: false,
                supportsMidConvoToolChanges: false,
                supportsMidConvoEffort: false,
                supportsStrictTools: false,
              },
            }
          : model;
        return modelContext(shaped, limits).model;
      },
    ) as unknown as ProviderModelConfig[],
  });
  await runtime.refresh({ allowNetwork: false });
  const textModel = access.textModel
    ? runtime.getModel(provider, access.textModel.definition.choice.id)
    : undefined;
  if (access.textModel && (!textModel || readsNativeAudio(textModel)))
    throw new Error('The text companion is unavailable. Refresh the model list.');
  const stream = runtime.streamSimple.bind(runtime);
  const requestFacts = new WeakMap<AssistantMessage, ModelRequestFacts>();
  const modelMessages = createModelMessages();
  runtime.streamSimple = (model, context, options) => {
    context = { ...context, messages: modelMessages(context.messages) };
    const audio = readsNativeAudio(model) ? nativeAudioRequest(context, readAudio) : undefined;
    const companion = audio && !audio.active ? textModel : undefined;
    const { model: target } = modelContext(companion ?? model, limits);
    const given = audio?.context ?? context;
    const original = googleApis.has(target.api) ? googleTools(given) : given;
    const sharePrefix = options?.cacheRetention !== 'none';
    const caching = sharePrefix && !subscription;
    const { context: sent, prefixes } = sharePrefix
      ? cachePrefixes(original, target, sharedSystemPrompt, sharedDelivery)
      : { context: original, prefixes: [] };
    const usage = audio?.active ? audioUsage() : undefined;
    const cacheWarm = options?.maxTokens === 1 && options.maxRetries === 0;
    let phase: ModelRequestFacts['requestPhase'] = 'prepare';
    let status: number | undefined;
    let transportCause: string | undefined;
    let requestFailure: ModelFailure | undefined;
    let completeRequest: ((error?: string, status?: number) => Promise<void>) | undefined;
    let settleBudget: ((spentUsd: number | null) => Promise<void>) | undefined;
    let cancelledBeforeDispatch = false;
    let dispatched = false;
    let settled = false;
    const settle = async (spentUsd: number | null) => {
      if (settled || !settleBudget) return;
      settled = true;
      await settleBudget(spentUsd);
    };
    const silence = new AbortController();
    const requestSignal = options?.signal
      ? AbortSignal.any([options.signal, silence.signal])
      : silence.signal;
    const quiet = { ms: 0, streaming: false };
    let silenceTimer: ReturnType<typeof setTimeout> | undefined;
    const heard = () => clearTimeout(silenceTimer);
    const armSilence = (streaming: boolean) => {
      heard();
      quiet.streaming = streaming;
      quiet.ms =
        access.provider === 'compatible'
          ? localModelSilenceMs
          : streaming
            ? modelStreamSilenceMs
            : modelFirstEventMs;
      silenceTimer = setTimeout(() => silence.abort(), quiet.ms);
      silenceTimer.unref?.();
    };
    const claudeTransport = claudeCli
      ? createClaudeCodeFetch({
          configDir: claudeCli.configDir,
          nativeModel: (id) => {
            const known = runtime.getModel(provider, id);
            return known && known.contextWindow >= 1_000_000 ? `${id}[1m]` : id;
          },
          onRequest: () => armSilence(false),
        })
      : undefined;
    const guardedFetch =
      usesServerAddress(access.provider) ||
      access.provider === 'radius' ||
      access.provider === 'cloudflare-workers-ai' ||
      access.provider === 'cloudflare-ai-gateway' ||
      (access.provider === 'openai' && !subscription) ||
      Boolean(usage);
    const replay = usesServerAddress(access.provider)
      ? { ...sent, messages: portableToolCallIds(sent.messages, target.id) }
      : sent;
    const output = Math.min(options?.maxTokens ?? target.maxTokens, target.maxTokens);
    const wrapsFetch =
      guardedFetch ||
      (
        [
          'openai-completions',
          'openai-responses',
          'openai-codex-responses',
          'azure-openai-responses',
          'anthropic-messages',
          'mistral-conversations',
          'pi-messages',
          'openrouter-images',
        ] as const
      ).some((api) => hasApi(target, api));
    const undispatched = () => cancelledBeforeDispatch || (wrapsFetch && !dispatched);
    const upstream = stream(target, replay, {
      ...options,
      ...(claudeCli ? {} : { identity: nodIdentity }),
      signal: requestSignal,
      maxTokens: output,
      maxRetries: 0,
      ...(access.provider === 'compatible' ? { timeoutMs: localModelSilenceMs } : {}),
      onResponse: async (response, model) => {
        phase = 'response';
        status = response.status;
        await options?.onResponse?.(response, model);
      },
      onProviderStreamEvent: async (event, model) => {
        armSilence(true);
        phase = 'stream';
        if (model.api === 'openai-completions') textContentParts(event);
        await options?.onProviderStreamEvent?.(event, model);
      },
      ...(target.provider === 'openrouter' && target.id === 'openrouter/free'
        ? { reasoning: options?.reasoning ?? 'minimal' }
        : {}),
      ...(companion
        ? { reasoning: access.textModel!.effort === 'off' ? undefined : access.textModel!.effort }
        : {}),
      ...(wrapsFetch
        ? {
            fetch: async (input: string | URL | Request, init?: RequestInit) => {
              requestSignal.throwIfAborted();
              init?.signal?.throwIfAborted();
              const headers = new Headers(init?.headers);
              if (headers.get('authorization') === `Bearer ${keyless}`)
                headers.delete('authorization');
              if (headers.get('x-api-key') === keyless) headers.delete('x-api-key');
              dispatched = true;
              phase = 'request';
              const response = await (claudeTransport ?? options?.fetch ?? nodFetch)(input, {
                ...init,
                ...(guardedFetch ? { headers, redirect: 'error' } : {}),
                ...(access.provider === 'compatible'
                  ? {
                      dispatcher: (endpointConnections ??= new Dispatcher1Wrapper(
                        new Agent({
                          headersTimeout: localModelSilenceMs,
                          bodyTimeout: localModelSilenceMs,
                        }),
                      )),
                    }
                  : {}),
              } as RequestInit).catch((error: unknown) => {
                let cause = error;
                for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
                  const code = (cause as Error & { code?: unknown }).code;
                  if (typeof code === 'string' && /^(?:E[A-Z_]+|UND_ERR_[A-Z_]+)$/.test(code))
                    transportCause = code;
                  cause = cause.cause;
                }
                throw error;
              });
              phase = 'response';
              status = response.status;
              return usage ? usage.response(response) : response;
            },
          }
        : {}),
      onPayload: async (payload, target) => {
        try {
          completeRequest = await access.prepareRequest?.(target.id, automatic || cacheWarm);
        } catch (error) {
          if (error instanceof ModelRequestError && error.failure) requestFailure = error.failure;
          throw error;
        }
        const changed = await options?.onPayload?.(payload, target);
        const body = (changed ?? payload) as Record<string, unknown>;
        if (access.provider === 'openrouter')
          body.provider = { require_parameters: true, allow_fallbacks: false };
        if (
          caching &&
          hasApi(target, 'openai-responses') &&
          target.compat?.supportsExplicitPromptCacheMode &&
          Array.isArray(body.input)
        ) {
          body.input = openAiCache(body.input, prefixes, helperContext?.());
        }
        if (caching && hasApi(target, 'anthropic-messages'))
          anthropicCache(body, prefixes[0], sharedSystemPrompt, helperContext?.());

        const prepared = audio?.active
          ? await audio.payload(body, options?.signal ?? AbortSignal.timeout(120000))
          : body;
        try {
          settleBudget = await access.reserve?.(() => {
            const prices = target.cost;
            const free =
              access.definition.choice.ownerPricing === 'free' &&
              target.provider === 'compatible' &&
              target.id === access.definition.choice.id &&
              target.baseUrl === access.definition.spec.baseUrl;
            return boundedPrice(prices, free)
              ? (Buffer.byteLength(JSON.stringify(prepared)) *
                  Math.max(prices.input * 2, prices.cacheWrite, prices.cacheRead) +
                  requestedOutput(prepared, output) * prices.output) /
                  1_000_000
              : null;
          }, requestSignal);
        } catch (error) {
          if (error instanceof PreparationLimitError)
            requestFailure = { kind: 'preparation_limit' };
          throw error;
        }
        if (requestSignal.aborted) {
          cancelledBeforeDispatch = true;
          await settle(0);
          requestSignal.throwIfAborted();
        }
        phase = 'payload';
        if (!claudeTransport) armSilence(false);
        return prepared;
      },
    });
    const events = createAssistantMessageEventStream();
    void (async () => {
      try {
        for await (const event of upstream) {
          if (usage && (event.type === 'done' || event.type === 'error'))
            usage.apply(event.type === 'done' ? event.message.usage : event.error.usage);
          if (event.type === 'error')
            Object.assign(
              event.error,
              JSON.parse(
                JSON.stringify(event.error, (_key, value) => {
                  if (typeof value !== 'string') return value;
                  for (const secret of secrets) value = value.replaceAll(secret, '[redacted]');
                  return value;
                }),
              ),
            );
          if (event.type === 'done' || event.type === 'error') heard();
          if (event.type === 'error' && silence.signal.aborted && !options?.signal?.aborted) {
            event.error.stopReason = 'error';
            event.error.errorMessage = `${modelProviderNames[access.provider]} ${quiet.streaming ? 'stopped responding' : 'sent no response'} for ${quiet.ms / 1000} seconds, so the request timed out.`;
          }
          let failure = requestFailure;
          if (event.type === 'error') {
            const error = event.error;
            if (
              !failure &&
              phase === 'prepare' &&
              credentialFailure &&
              error.errorMessage?.includes(credentialFailure.message)
            ) {
              failure = credentialFailure.failure;
              credentialFailure = undefined;
            }
            error.errorMessage = `${error.errorMessage || 'The provider gave no reason.'}${status ? ` (HTTP ${status})` : ''}${transportCause ? ` (transport cause: ${transportCause})` : ''} [request phase: ${phase}]`;
          }
          if ((event.type === 'done' || event.type === 'error') && phase !== 'prepare') {
            const message = event.type === 'done' ? event.message : event.error;
            if (
              message.stopReason !== 'aborted' &&
              !options?.signal?.aborted &&
              (message.stopReason !== 'error' ||
                !(
                  isRetryableAssistantError(message) ||
                  isContextOverflow(message, target.contextWindow)
                ))
            )
              await completeRequest?.(
                message.stopReason === 'error' ? message.errorMessage : undefined,
                status,
              );
          }
          if (event.type === 'done' || event.type === 'error') {
            const message = event.type === 'done' ? event.message : event.error;
            const metrics = piUsageMetrics(message.usage);
            await settle(metrics.costUsd ?? (undispatched() ? 0 : null));
            requestFacts.set(message, {
              requestPhase: phase,
              requestKind: cacheWarm ? 'cache_warm' : 'regular',
              ...(event.type === 'error' && failure ? { failure } : {}),
            });
          }
          events.push(event);
        }
        events.end(await upstream.result());
      } finally {
        heard();
        if (!settled && undispatched()) await settle(0).catch(() => {});
      }
    })();
    if (reportCacheUsage && options?.maxTokens === 1 && options.maxRetries === 0) {
      const id = randomUUID();
      const started = performance.now();
      let reported = false;
      const report = (message?: AssistantMessage) => {
        if (reported) return;
        reported = true;
        options.signal?.removeEventListener('abort', cancel);
        reportCacheUsage({
          id,
          provider: message?.provider ?? target.provider,
          model: message?.responseModel ?? message?.model ?? target.id,
          category: 'agent',
          operation: 'cache_warm',
          status:
            message?.stopReason === 'aborted' || options.signal?.aborted
              ? 'cancelled'
              : !message || message.stopReason === 'error'
                ? 'failed'
                : 'succeeded',
          durationMs: performance.now() - started,
          costUsd: null,
          pricing: 'unavailable',
          ...piUsageMetrics(message?.usage),
          pricingSignature: modelPricingSignature(target.cost, target.api),
        });
      };
      const cancel = () => report();
      options.signal?.addEventListener('abort', cancel, { once: true });
      if (options.signal?.aborted) cancel();
      void events
        .result()
        .then(report, () => report())
        .catch(() => {});
    }
    if (trace) {
      const startedAt = new Date().toISOString();
      void events
        .result()
        .then((message) =>
          trace({ model: target, context, message, startedAt, request: requestFacts.get(message) }),
        )
        .catch(() => {});
    }
    return events;
  };
  if (provider === 'bifrost') runtime.streamSimple = resendRerouted(runtime.streamSimple);
  const model = runtime.getModel(provider, access.definition.choice.id);
  if (!model) throw new Error('The selected model is unavailable. Refresh the model list.');
  return {
    runtime,
    model,
    textModel,
    requestFacts: (message: AssistantMessage) => requestFacts.get(message),
  };
}
