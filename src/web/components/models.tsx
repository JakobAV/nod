import { Fragment, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { Autocomplete } from '@base-ui/react/autocomplete';
import {
  Brain,
  Check,
  ChevronDown,
  CircleAlert,
  ExternalLink,
  FileAudio,
  FileImage,
  KeyRound,
  Plus,
  Server,
  SlidersHorizontal,
  UserRound,
  Trash2,
} from './icons';
import type { Schedule, Task } from '../../shared/contracts';
import type {
  ModelChoice,
  ModelConnection,
  ModelLane,
  ModelProvider,
  ModelRoute,
  ModelSelection,
  ModelWorkspace,
  SignInModelProvider,
  WorkKind,
  WorkUsage,
  WorkUsageResponse,
} from '../../shared/models';
import { describeModelFailure } from '../../shared/model-quota';
import { modelKeyError } from '../../shared/model-keys';
import { ModelFailureInline } from './model-failure';
import { appPages } from '../../shared/app-links';
import {
  connectionNeedsAttention,
  modelProviderInfo,
  modelProviderNames,
  modelProviders,
  modelSource,
  openAIRegions,
  usesServerAddress,
  canReuseWorkCost,
  sumWorkUsage,
  repriceUsd,
  routeModel,
} from '../../shared/models';
import { analyticsForCurrentSession } from '../lib/analytics';
import { money } from '../lib/money';
import { schedulesPath } from '../lib/schedule-reconciliation';
import {
  backupTarget,
  estimateModelChoices,
  kept,
  laneTarget,
  modelOf,
  sameModelSelection,
  scheduleTarget,
  taskTarget,
  unavailableLabel,
  workUsagePath,
} from './model-targets';
import {
  keyConnection,
  keySettingsReady,
  localServerAddress,
  modelSelection,
  noKeySettings,
  recommendedModel,
  useModelSignIn,
  useModels,
  type KeySettings,
} from '../hooks/use-models';
import { usePageData } from '../hooks/use-page-data';
import { SearchPicker } from './search-picker';
import { Tooltip } from './tooltip';
import { useSettingsDraft } from './settings-drafts';
import { desktopRuntimeAvailable } from '../lib/desktop';
import {
  AlertDialog,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Field,
  Input,
  Loading,
  Notice,
  SearchField,
} from './ui';
import Select from './select';

const listsPrices = (provider: ModelProvider) =>
  provider === 'openrouter' || provider === 'hostinger' || provider === 'bifrost';

const modelProviderLogos: Partial<Record<ModelProvider, string>> = {
  openai: 'models/openai',
  anthropic: 'models/anthropic',
  google: 'models/google',
  openrouter: 'models/openrouter',
  hostinger: 'models/hostinger',
  'amazon-bedrock': 'models/amazon-bedrock',
  'google-vertex': 'models/google-vertex',
  azure: 'models/azure',
  'ant-ling': 'models/ant-ling',
  baseten: 'models/baseten',
  cerebras: 'models/cerebras',
  'cloudflare-workers-ai': 'models/cloudflare',
  'cloudflare-ai-gateway': 'models/cloudflare',
  deepseek: 'models/deepseek',
  fireworks: 'models/fireworks',
  groq: 'models/groq',
  huggingface: 'models/huggingface',
  'kimi-coding': 'models/kimi',
  meta: 'models/meta',
  minimax: 'models/minimax',
  'minimax-cn': 'models/minimax',
  mistral: 'models/mistral',
  moonshotai: 'models/moonshot',
  'moonshotai-cn': 'models/moonshot',
  nvidia: 'models/nvidia',
  opencode: 'models/opencode',
  'opencode-go': 'models/opencode-go',
  'qwen-token-plan': 'models/qwen',
  'qwen-token-plan-cn': 'models/qwen',
  'qwen-token-plan-individual': 'models/qwen',
  radius: 'models/radius',
  together: 'models/together',
  'vercel-ai-gateway': 'models/vercel',
  xai: 'models/xai',
  xiaomi: 'models/xiaomi',
  'xiaomi-token-plan-ams': 'models/xiaomi',
  'xiaomi-token-plan-cn': 'models/xiaomi',
  'xiaomi-token-plan-sgp': 'models/xiaomi',
  zai: 'models/zai',
  'zai-coding-cn': 'models/zai',
  bifrost: 'models/bifrost',
  compatible: 'server',
};

const modelPrice = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumSignificantDigits: 4,
});

function serverSetting(provider: ModelProvider) {
  if (provider === 'compatible') return 'OPENAI_COMPATIBLE_BASE_URL';
  if (provider === 'bifrost') return 'BIFROST_BASE_URL';
  return modelProviderInfo[provider].env;
}

function offersSignIn(provider: ModelProvider) {
  return (
    provider === 'openai' ||
    provider === 'openrouter' ||
    (provider === 'anthropic' && desktopRuntimeAvailable())
  );
}

export function ModelProviderLogo({
  provider,
  size = 16,
}: {
  provider: ModelProvider;
  size?: number;
}) {
  return (
    <span
      className="model-provider-logo"
      style={{
        width: size,
        height: size,
        maskImage: `url('/logos/${modelProviderLogos[provider] ?? 'server'}.svg')`,
      }}
      aria-hidden="true"
    />
  );
}

export function ModelKeyHelp({
  provider,
  className = 'model-key-note',
}: {
  provider: ModelProvider;
  className?: string;
}) {
  const info = modelProviderInfo[provider];
  return (
    <>
      <p className={className}>
        <a href={`https://${info.keyUrl}`} target="_blank" rel="noreferrer">
          Get API key
        </a>
        {info.catalog === 'bundled' && ' Access is checked after you select a model.'}
      </p>
      {provider === 'google' && (
        <p className={className}>
          Gemini 4 Hydrogen and Gemini 3.8 Flash include{' '}
          <a href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noreferrer">
            limited free access
          </a>{' '}
          (with{' '}
          <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">
            different data-use terms
          </a>
          ). Gemini 4 Carbon and Neon require paid API access. Google sign-in and AI app plans are
          separate from API access.
        </p>
      )}
      {provider === 'cloudflare-workers-ai' && (
        <p className={className}>
          Use a token with Workers AI Read and Edit permissions.{' '}
          <a
            href="https://developers.cloudflare.com/workers-ai/get-started/rest-api/"
            target="_blank"
            rel="noreferrer"
          >
            Token setup
          </a>
        </p>
      )}
      {provider === 'cloudflare-ai-gateway' && (
        <p className={className}>
          Use a token with AI Gateway Read and Run permissions. Add Read to tokens created from the
          gateway.{' '}
          <a
            href="https://developers.cloudflare.com/ai-gateway/configuration/authentication/"
            target="_blank"
            rel="noreferrer"
          >
            Token setup
          </a>
        </p>
      )}
    </>
  );
}

function providerDescription(provider: ModelProvider) {
  switch (provider) {
    case 'openai':
      return 'ChatGPT Plus or Pro plan, or an API key';
    case 'anthropic':
      return offersSignIn('anthropic')
        ? 'Claude Pro or Max plan through Claude Code, or an API key'
        : 'Claude with an Anthropic API key';
    case 'google':
      return 'Gemini with an AI Studio key · Free tier available';
    case 'openrouter':
      return 'Many models with one API key';
    case 'amazon-bedrock':
      return 'Models in your AWS account';
    case 'google-vertex':
      return 'Gemini with a Google Cloud API key';
    case 'azure':
      return 'A deployment in your Azure resource';
    case 'cloudflare-workers-ai':
      return 'Models in your Cloudflare account';
    case 'cloudflare-ai-gateway':
      return 'Models through your Cloudflare gateway';
    case 'compatible':
      return 'Ollama, LM Studio, vLLM or any other server';
    case 'bifrost':
      return 'Models through your Bifrost gateway, with prices';
    default:
      return `Models with a ${modelProviderNames[provider]} API key`;
  }
}

function connectionName(connection: ModelConnection, short = false) {
  if (!connection.keyEnding) return connection.label;
  const key = `Key …${connection.keyEnding}`;
  return short && connection.label === modelSource(connection)
    ? key
    : `${connection.label} · ${key}`;
}

function ModelConnectionAvatar({ connection }: { connection: ModelConnection }) {
  return (
    <span className="model-connection-avatar" aria-hidden="true">
      {usesServerAddress(connection.provider) ? (
        <Server size={18} />
      ) : connection.method === 'api_key' ? (
        <KeyRound size={18} />
      ) : (
        <UserRound size={18} />
      )}
    </span>
  );
}

export function CloudKeyFields({
  provider,
  value,
  onChange,
  disabled,
  workspaces = [],
  showWorkspace = false,
}: {
  provider: ModelProvider;
  value: KeySettings;
  onChange(value: KeySettings): void;
  disabled?: boolean;
  workspaces?: ModelWorkspace[];
  showWorkspace?: boolean;
}) {
  const [workspaceFallback, setWorkspaceFallback] = useState(false);
  useEffect(() => setWorkspaceFallback(false), [provider]);
  useEffect(() => {
    if (showWorkspace) setWorkspaceFallback(true);
  }, [showWorkspace, provider]);
  if (provider === 'openai')
    return (
      <Field label="API region" hint="Match the region of your OpenAI API project.">
        <Select
          className="input"
          options={Object.entries(openAIRegions).map(([region, label]) => ({
            value: region,
            label,
          }))}
          value={value.region || 'global'}
          disabled={disabled}
          onValueChange={(region) => onChange({ ...value, region })}
        />
      </Field>
    );
  if (provider === 'anthropic')
    return showWorkspace || workspaceFallback || workspaces.length > 0 ? (
      <>
        {workspaces.length > 0 && (
          <Field label="Workspace" hint="Choose the workspace Nod should use.">
            <Select
              className="input"
              options={workspaces.map((workspace) => ({
                value: workspace.id,
                label: workspace.name,
              }))}
              value={
                workspaces.some((item) => item.id === value.workspaceId) ? value.workspaceId : ''
              }
              placeholder="Choose a workspace"
              disabled={disabled}
              onValueChange={(workspaceId) => onChange({ ...value, workspaceId })}
            />
          </Field>
        )}
        <details className="model-details">
          <summary>Enter workspace ID manually</summary>
          <Field
            label="Workspace ID (optional)"
            hint="Leave empty to find the workspace automatically."
          >
            <Input
              value={value.workspaceId}
              maxLength={100}
              placeholder="wrkspc_…"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, workspaceId: event.target.value })}
            />
          </Field>
        </details>
      </>
    ) : null;
  if (provider === 'amazon-bedrock')
    return (
      <Field label="Region">
        <Input
          value={value.region}
          required
          maxLength={100}
          placeholder="us-east-1"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          disabled={disabled}
          onChange={(event) => onChange({ ...value, region: event.target.value })}
        />
      </Field>
    );
  if (provider === 'azure') return <AzureKeyFields {...{ value, onChange, disabled }} />;
  if (provider === 'cloudflare-workers-ai' || provider === 'cloudflare-ai-gateway')
    return (
      <>
        <Field label="Account ID">
          <Input
            value={value.accountId}
            required
            maxLength={32}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            disabled={disabled}
            onChange={(event) => onChange({ ...value, accountId: event.target.value })}
          />
        </Field>
        {provider === 'cloudflare-ai-gateway' && (
          <Field label="Gateway ID">
            <Input
              value={value.gatewayId}
              required
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, gatewayId: event.target.value })}
            />
          </Field>
        )}
      </>
    );
  return null;
}

function AzureKeyFields({
  value,
  onChange,
  disabled,
}: {
  value: KeySettings;
  onChange(value: KeySettings): void;
  disabled?: boolean;
}) {
  const catalog = usePageData<{ models: { id: string; name: string }[] }>('/api/models/azure');
  const models = catalog.data?.models ?? [];
  return (
    <>
      <Field label="Endpoint">
        <Input
          inputMode="url"
          value={value.url}
          required
          maxLength={2000}
          placeholder="https://your-resource.openai.azure.com"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          disabled={disabled}
          onChange={(event) => onChange({ ...value, url: event.target.value })}
        />
      </Field>
      <Field label="Deployment name">
        <Input
          value={value.deployment}
          required
          maxLength={64}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          onChange={(event) => {
            const deployment = event.target.value;
            const named = models.find((model) => model.id === deployment.trim());
            onChange({ ...value, deployment, model: named?.id ?? value.model });
          }}
        />
      </Field>
      <Field label="Model">
        <Select
          className="input"
          options={models.map((model) => ({ value: model.id, label: model.name }))}
          value={value.model}
          placeholder={catalog.error ? 'Models couldn’t load' : 'Choose the model it runs'}
          required
          disabled={disabled || !models.length}
          onValueChange={(model) => onChange({ ...value, model })}
        />
      </Field>
    </>
  );
}

type ModelPanel =
  | { type: 'providers' }
  | { type: 'manage'; provider: ModelProvider }
  | {
      type: 'pricing';
      provider: 'compatible';
      connection: ModelConnection;
      model: ModelChoice;
      dirty: boolean;
    }
  | { type: 'connect'; provider: ModelProvider; connectionId?: string };

const priceFields = [
  ['input', 'Input'],
  ['output', 'Output'],
  ['cacheRead', 'Cache read'],
  ['cacheWrite', 'Cache write'],
] as const;

function ModelPricingForm({
  panel,
  setPanel,
  models,
}: {
  panel: Extract<ModelPanel, { type: 'pricing' }>;
  setPanel(panel: ModelPanel): void;
  models: ReturnType<typeof useModels>;
}) {
  const { connection, model } = panel;
  const saved = model.ownerPricing;
  const rates = typeof saved === 'object' ? saved : undefined;
  const [mode, setMode] = useState<'automatic' | 'free' | 'custom'>(
    rates ? 'custom' : saved === 'free' ? 'free' : 'automatic',
  );
  function back() {
    models.setError('');
    setPanel({ type: 'manage', provider: 'compatible' });
  }
  return (
    <form
      className="model-key-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const input = Number(fields.get('input'));
        const pricing =
          mode === 'custom'
            ? {
                input,
                output: Number(fields.get('output')),
                cacheRead: Number(fields.get('cacheRead') || input),
                cacheWrite: Number(fields.get('cacheWrite') || input),
              }
            : mode === 'free'
              ? 'free'
              : null;
        if (
          await models.change(`/api/models/connections/${connection.id}/pricing`, 'PUT', {
            modelId: model.id,
            pricing,
          })
        )
          back();
      }}
    >
      <Field label="Model" hint={connectionName(connection)}>
        <Select
          className="input"
          options={connection.models.map(({ id, name }) => ({ value: id, label: name }))}
          value={model.id}
          disabled={models.busy || panel.dirty}
          onValueChange={(id) => {
            const next = connection.models.find((item) => item.id === id);
            if (next) setPanel({ ...panel, model: next });
          }}
        />
      </Field>
      <Field label="Pricing">
        <Select
          className="input"
          options={[
            { value: 'automatic', label: 'Automatic' },
            { value: 'free', label: 'Free / included' },
            { value: 'custom', label: 'Custom' },
          ]}
          value={mode}
          disabled={models.busy}
          onValueChange={(value) => {
            setMode(value);
            setPanel({ ...panel, dirty: true });
          }}
        />
      </Field>
      {mode === 'automatic' ? (
        <p className="model-key-note">
          {saved
            ? 'Remove your override and use the price Nod finds, if available.'
            : tokenPrice(model.pricing)}
        </p>
      ) : mode === 'free' ? (
        <Notice kind="info">
          Only choose this if requests cost you nothing extra. Nod records $0, so requests won’t
          count toward spending limits or the automatic preparation allowance. Automatic preparation
          still stops while it is paused or after its allowance is reached.
        </Notice>
      ) : (
        <>
          <p className="model-key-note">
            USD per million tokens. Blank cache rates use the input rate.
          </p>
          <div className="model-price-fields">
            {priceFields.map(([name, label]) => {
              const required = name === 'input' || name === 'output';
              return (
                <Field key={name} label={label}>
                  <Input
                    type="number"
                    name={name}
                    min="0"
                    step="any"
                    required={required}
                    defaultValue={rates?.[name]}
                    disabled={models.busy}
                    onChange={() => setPanel({ ...panel, dirty: true })}
                  />
                </Field>
              );
            })}
          </div>
        </>
      )}
      <div className="model-dialog-actions">
        <Button type="button" variant="secondary" disabled={models.busy} onClick={back}>
          Cancel
        </Button>
        <Button type="submit" disabled={models.busy || !panel.dirty}>
          Save pricing
        </Button>
      </div>
    </form>
  );
}

function ModelSentences() {
  const models = useModels();
  const usage = usePageData<WorkUsageResponse>(workUsagePath);
  const schedules = usePageData<Schedule[]>(schedulesPath);
  const tasks = usePageData<Task[]>('/api/tasks');
  const data = models.data;
  if (!data) return null;
  const chat = modelOf(data, data.selection);
  const backups = data.backups ?? [];
  const lane = (kind: ModelLane) => {
    const value = data.routes?.[kind];
    const light = value === 'light' && data.light && modelOf(data, data.light);
    const own = value === 'light' ? null : kept(data, value);
    return (
      <>
        <ModelPicker
          appearance="statement"
          manageConnections={false}
          target={laneTarget(
            data,
            kind,
            usage.data
              ? sumWorkUsage(usage.data.lanes.schedule, usage.data.lanes.background)
              : undefined,
          )}
          label={
            light
              ? 'the light model'
              : own
                ? (modelOf(data, own)?.name ?? unavailableLabel)
                : 'the same model'
          }
        />
        {light ? `, ${light.name}` : ''}
      </>
    );
  };
  const ownSchedules = (schedules.data ?? []).filter(
    (schedule) =>
      kept(data, schedule.model) &&
      !sameModelSelection(
        routeModel(data, 'schedule', { schedule: schedule.model })?.selection,
        routeModel(data, 'schedule')?.selection,
      ),
  );
  const ownTasks = (tasks.data ?? []).filter(
    (task): task is Task & { work: WorkKind } =>
      Boolean(task.work && kept(data, task.model)) &&
      !task.closedAt &&
      !sameModelSelection(
        task.model,
        routeModel(data, task.work!, { schedule: task.scheduleModel })?.selection,
      ),
  );
  const work = usage.data;
  const price =
    work &&
    estimateModelChoices(data, [
      { usage: work.lanes.chat, model: data.selection },
      { usage: work.lanes.schedule, model: routeModel(data, 'schedule')?.selection },
      { usage: work.lanes.background, model: routeModel(data, 'background')?.selection },
      ...(work.own ?? []).map(({ kind, task, schedule, ...ownUsage }) => ({
        usage: ownUsage,
        model: routeModel(data, kind, { task, schedule })?.selection,
      })),
    ]);
  return (
    <section className="model-current-section" aria-label="Your models">
      <div className="statement-summary model-sentences">
        <p>
          When you talk to Nod, it uses{' '}
          <ModelPicker
            appearance="statement"
            manageConnections={false}
            usage={work?.lanes.chat}
            label={chat?.name ?? 'no model yet'}
          />
          .
        </p>
        {chat && (
          <p>
            If it’s busy or unavailable, Nod tries{' '}
            {backups.length
              ? backups.map((choice, index) => (
                  <Fragment key={index}>
                    {index ? ', then ' : ''}
                    <ModelPicker
                      appearance="statement"
                      manageConnections={false}
                      target={backupTarget(data, index)}
                      label={`${modelOf(data, choice)?.name ?? unavailableLabel}${
                        choice.connectionId === data.selection?.connectionId &&
                        choice.modelId === data.selection?.modelId
                          ? ' (already your chat model)'
                          : ''
                      }`}
                    />
                  </Fragment>
                ))
              : 'no other model'}
            .
          </p>
        )}
        <p>Schedules and work Nod starts on its own use {lane('schedule')}.</p>
        {ownSchedules.map((schedule) => (
          <p key={schedule.id}>
            {schedule.title} uses{' '}
            <ModelPicker
              appearance="statement"
              manageConnections={false}
              target={scheduleTarget(data, schedule, work?.schedules[schedule.id])}
              label={modelOf(data, schedule.model)?.name ?? unavailableLabel}
            />
            .
          </p>
        ))}
        {ownTasks.map((task) => (
          <p key={task.id}>
            {task.title} uses{' '}
            <ModelPicker
              appearance="statement"
              manageConnections={false}
              target={taskTarget(data, task, work?.tasks[task.id])}
              label={modelOf(data, task.model)?.name ?? unavailableLabel}
            />
            .
          </p>
        ))}
      </div>
      {chat && backups.length < 3 && (
        <p className="model-sentences-note">
          <ModelPicker
            appearance="statement"
            manageConnections={false}
            target={backupTarget(data, backups.length)}
            label="Add a backup model"
          />
        </p>
      )}
      {chat?.audio && (
        <p className="model-sentences-note">
          {chat.textModelName ? `Text support: ${chat.textModelName}` : 'Text model unavailable'}
        </p>
      )}
      {price && price.recorded > 0 && (
        <p className="model-sentences-note" role="status">
          {price.unpriced.length
            ? `Work on ${price.unpriced.join(' and ')} has no price in Nod.`
            : Math.abs(price.projected - price.recorded) >= 0.01
              ? `With these choices, the last 30 days would have cost about ${money(price.projected)} instead of ${money(price.recorded)}.`
              : `Last 30 days: ${money(price.recorded)}.`}
        </p>
      )}
    </section>
  );
}

export function ModelSettings({ onDirtyChange }: { onDirtyChange?(dirty: boolean): void } = {}) {
  const models = useModels();
  const keyErrorId = useId();
  const [panel, setPanel] = useState<ModelPanel | null>(null);
  const [key, setKey] = useState('');
  const [url, setUrl] = useState('');
  const [settings, setSettings] = useState<KeySettings>(noKeySettings);
  const [providerSearch, setProviderSearch] = useState('');
  const [keyForm, setKeyForm] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [callback, setCallback] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const manageAdd = useRef<HTMLButtonElement>(null);
  const flow = useModelSignIn(models, () => {
    resetForm(false);
    setPanel(null);
  });
  const keyProvider = panel?.type === 'connect' ? panel.provider : null;
  const busy = models.busy || flow.pending || !!flow.signIn;
  const formDirty = Boolean(
    (panel?.type === 'pricing' && panel.dirty) ||
    key.trim() ||
    (url.trim() && url.trim() !== localServerAddress) ||
    Object.values(settings).some((value) => value.trim()),
  );
  const dirty = busy || formDirty;
  const keyFormatError = keyProvider && key ? modelKeyError(keyProvider, key) : undefined;
  const keySubmissionError = ['/api/models/keys', '/api/models/endpoints'].includes(
    models.errorPath ?? '',
  )
    ? models.error
    : '';
  const keyError = keySubmissionError || keyFormatError;
  const canSaveKey = Boolean(
    keyProvider &&
    !keyFormatError &&
    (!models.workspaces.length || settings.workspaceId.trim()) &&
    (usesServerAddress(keyProvider)
      ? url.trim()
      : key.trim() && keySettingsReady(keyProvider, settings)),
  );
  function resetForm(clearError = true) {
    setKey('');
    setUrl('');
    setSettings(noKeySettings);
    setCallback('');
    models.setWorkspaces([]);
    if (clearError) models.setError('');
  }
  function closePanel() {
    if (busy) return;
    resetForm();
    setPanel(null);
    setDiscard(false);
  }
  async function saveKey() {
    if (!keyProvider || busy) return false;
    if (!canSaveKey) {
      models.setError(keyFormatError || 'Complete the connection details before saving.');
      return false;
    }
    const saved = await models.change(
      usesServerAddress(keyProvider) ? '/api/models/endpoints' : '/api/models/keys',
      'POST',
      usesServerAddress(keyProvider)
        ? { url: url.trim(), key, provider: keyProvider }
        : keyConnection(keyProvider, key, settings),
    );
    if (saved) {
      resetForm();
      setPanel(null);
    }
    return saved;
  }
  useSettingsDraft('models-connection', {
    changes:
      formDirty && keyProvider
        ? [
            {
              label: `${modelProviderNames[keyProvider]} connection`,
              before: 'Not saved',
              after: 'Connection details entered',
            },
          ]
        : [],
    busy,
    save: saveKey,
    discard: closePanel,
  });
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!panel) return;
    const frame = requestAnimationFrame(() => {
      const dialog = document.getElementById(`${keyErrorId}-dialog`);
      const target =
        dialog?.querySelector<HTMLElement>('input:not([disabled])') ??
        dialog?.querySelector<HTMLElement>('h2');
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [panel?.type, panel && 'provider' in panel ? panel.provider : null, keyForm, !!flow.signIn]);
  if (!models.data) return models.loading ? <Loading /> : <Notice>{models.error}</Notice>;
  const data = models.data;
  const connections = data.connections.filter(
    (connection) => !modelProviderInfo[connection.provider].speechOnly,
  );
  const providers = modelProviders.filter((provider) =>
    connections.some((connection) => connection.provider === provider),
  );
  const available = connections.some(
    (connection) => connection.status === 'connected' && connection.models.length > 0,
  );
  const listedProviders = modelProviders.filter((provider) =>
    `${modelProviderNames[provider]} ${providerDescription(provider)} ${provider}`
      .toLowerCase()
      .includes(providerSearch.trim().toLowerCase()),
  );
  function startConnection(provider: ModelProvider, connectionId?: string) {
    resetForm();
    setUrl(provider === 'compatible' ? localServerAddress : '');
    setKeyForm(!offersSignIn(provider));
    setPanel({ type: 'connect', provider, connectionId });
  }
  const manageRefreshShown =
    panel?.type === 'manage' &&
    Boolean(models.error) &&
    connections.some(
      (connection) =>
        connection.provider === panel.provider &&
        models.errorPath === `/api/models/connections/${connection.id}/refresh` &&
        connection.issue?.reason === models.error,
    );
  const panelProvider = panel && 'provider' in panel ? panel.provider : null;
  return (
    <div className="model-settings">
      {available && <ModelSentences />}
      <div className="model-section-heading">
        <h3>{connections.length ? 'Connections' : 'Connect a model'}</h3>
        {!!connections.length && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={(event) => {
              trigger.current = event.currentTarget;
              setProviderSearch('');
              setPanel({ type: 'providers' });
              models.setError('');
            }}
          >
            <Plus size={16} />
            Add
          </Button>
        )}
      </div>
      <div className="model-services">
        {providers.map((provider) => {
          const accounts = connections.filter((connection) => connection.provider === provider);
          const attention = accounts.some(connectionNeedsAttention);
          return (
            <div className="model-service" key={provider}>
              <ModelProviderLogo provider={provider} size={24} />
              <div className="model-service-identity">
                <strong>{modelProviderNames[provider]}</strong>
                <span>
                  {accounts.length === 1
                    ? connectionName(accounts[0]!, true)
                    : `${accounts.length} connections`}
                </span>
                {attention && (
                  <span className="model-service-attention">
                    <CircleAlert size={12} aria-hidden="true" />
                    Needs attention
                  </span>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Manage ${modelProviderNames[provider]}`}
                onClick={(event) => {
                  trigger.current = event.currentTarget;
                  models.setError('');
                  setPanel({ type: 'manage', provider });
                }}
              >
                Manage
              </Button>
            </div>
          );
        })}
      </div>
      {!connections.length && (
        <div className="model-empty-state">
          <p>Use your plan, an API key or your own model server.</p>
          <Button
            type="button"
            variant="secondary"
            onClick={(event) => {
              trigger.current = event.currentTarget;
              setProviderSearch('');
              setPanel({ type: 'providers' });
            }}
          >
            <Plus size={16} />
            Add connection
          </Button>
        </div>
      )}
      {!panel && models.error && <Notice>{models.error}</Notice>}
      <Dialog
        open={!!panel}
        onOpenChange={(open) => {
          if (open || busy) return;
          if (formDirty) setDiscard(true);
          else closePanel();
        }}
      >
        <DialogContent
          id={`${keyErrorId}-dialog`}
          className={`model-connection-dialog${panel?.type === 'providers' ? ' model-provider-dialog' : ''}`}
          finalFocus={() => (trigger.current?.isConnected ? trigger.current : false)}
        >
          <DialogTitle tabIndex={-1} className="model-dialog-title">
            {panelProvider && <ModelProviderLogo provider={panelProvider} size={24} />}
            {panel?.type === 'providers'
              ? 'Add connection'
              : panel?.type === 'connect'
                ? `Connect ${modelProviderNames[panel.provider]}`
                : panel?.type === 'pricing'
                  ? 'Model pricing'
                  : panelProvider
                    ? modelProviderNames[panelProvider]
                    : 'Connections'}
          </DialogTitle>
          {panel?.type === 'providers' && (
            <>
              <SearchField
                placeholder="Search providers"
                aria-label="Search providers"
                value={providerSearch}
                onChange={(event) => setProviderSearch(event.target.value)}
                onClear={() => setProviderSearch('')}
              />
              <div className="model-provider-options" aria-label="Model providers">
                {listedProviders.map((provider) => (
                  <button
                    type="button"
                    className="model-provider-option"
                    key={provider}
                    onClick={() => startConnection(provider)}
                  >
                    <ModelProviderLogo provider={provider} size={22} />
                    <span>
                      <strong>{modelProviderNames[provider]}</strong>
                      <span>{providerDescription(provider)}</span>
                    </span>
                    <Plus size={16} />
                  </button>
                ))}
                {!listedProviders.length && (
                  <p className="model-empty" role="status">
                    No matching providers.
                  </p>
                )}
              </div>
            </>
          )}
          {panel?.type === 'pricing' && (
            <ModelPricingForm
              key={panel.model.id}
              panel={panel}
              setPanel={setPanel}
              models={models}
            />
          )}
          {panel?.type === 'manage' && (
            <>
              <div className="model-accounts">
                {connections
                  .filter((connection) => connection.provider === panel.provider)
                  .map((connection) => (
                    <div className="model-connection" key={connection.id}>
                      <div className="model-connection-label">
                        <ModelConnectionAvatar connection={connection} />
                        <div className="model-connection-identity">
                          <strong>{connectionName(connection, true)}</strong>
                          <span
                            className={`model-connection-meta ${connection.issue ? 'reconnect' : connection.status}`}
                          >
                            {connection.managed
                              ? 'Server settings'
                              : connection.method === 'subscription'
                                ? modelSource(connection)
                                : connection.method === 'oauth'
                                  ? 'Connected with sign-in'
                                  : usesServerAddress(connection.provider)
                                    ? 'Model server'
                                    : 'API key'}
                            {connection.status === 'reconnect'
                              ? ' · Needs attention'
                              : connection.issue
                                ? ' · Last request failed'
                                : connection.status === 'loading'
                                  ? ' · Models not loaded'
                                  : ''}
                          </span>
                          {connection.issue?.reason &&
                            (() => {
                              const failure = describeModelFailure(connection.issue.reason);
                              return failure ? (
                                <div className="model-connection-meta reconnect">
                                  <ModelFailureInline failure={failure} />
                                </div>
                              ) : (
                                <span className="model-connection-meta reconnect">
                                  {connection.issue.reason}
                                </span>
                              );
                            })()}
                          {connection.managed && (
                            <span className="model-connection-meta">
                              To remove it, delete <code>{serverSetting(connection.provider)}</code>{' '}
                              from the server settings, then apply the change.
                            </span>
                          )}
                          {data.selection?.connectionId === connection.id && (
                            <span className="model-connection-meta model-connection-selected">
                              Current model:{' '}
                              {connection.models.find(
                                (model) => model.id === data.selection?.modelId,
                              )?.name ?? data.selection.modelId}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="model-service-actions">
                        {data.selection?.connectionId === connection.id && available && (
                          <ModelPicker
                            appearance="quiet"
                            label="Change model"
                            manageConnections={false}
                          />
                        )}
                        {connection.provider === 'compatible' &&
                          connection.status === 'connected' &&
                          connection.models.length > 0 && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              onClick={() => {
                                models.setError('');
                                const selected =
                                  data.selection?.connectionId === connection.id
                                    ? connection.models.find(
                                        (item) => item.id === data.selection?.modelId,
                                      )
                                    : undefined;
                                setPanel({
                                  type: 'pricing',
                                  provider: 'compatible',
                                  connection,
                                  model: selected ?? connection.models[0]!,
                                  dirty: false,
                                });
                              }}
                            >
                              Pricing
                            </Button>
                          )}
                        {connection.status === 'reconnect' && !connection.managed && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              startConnection(
                                connection.provider,
                                connection.method !== 'api_key' ? connection.id : undefined,
                              )
                            }
                          >
                            {connection.method !== 'api_key'
                              ? 'Reconnect'
                              : usesServerAddress(connection.provider)
                                ? 'Add server'
                                : 'Add key'}
                          </Button>
                        )}
                        {(connection.status === 'connected' ||
                          connection.status === 'loading' ||
                          (connection.managed && connection.status === 'reconnect')) && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void models.change(
                                `/api/models/connections/${connection.id}/refresh`,
                                'POST',
                              )
                            }
                          >
                            {connection.status === 'connected'
                              ? 'Reload models'
                              : connection.status === 'loading'
                                ? 'Load models'
                                : 'Try again'}
                          </Button>
                        )}
                        {!connection.managed && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Remove connection"
                            aria-label={`Remove ${connectionName(connection)}`}
                            disabled={busy}
                            onClick={() =>
                              void models
                                .change(`/api/models/connections/${connection.id}`, 'DELETE')
                                .then((saved) => {
                                  if (saved) manageAdd.current?.focus();
                                })
                            }
                          >
                            <Trash2 size={16} />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
              <div className="model-dialog-actions">
                <Button
                  ref={manageAdd}
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => startConnection(panel.provider)}
                >
                  <Plus size={16} />
                  Add connection
                </Button>
              </div>
            </>
          )}
          {panel?.type === 'connect' && !flow.signIn && (
            <>
              {!keyForm && offersSignIn(panel.provider) ? (
                <div className="model-connect-methods">
                  <p>{providerDescription(panel.provider)}</p>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void flow.connect(panel.provider as SignInModelProvider, panel.connectionId)
                    }
                  >
                    {panel.connectionId
                      ? 'Reconnect'
                      : panel.provider === 'openai'
                        ? 'Sign in with ChatGPT'
                        : panel.provider === 'anthropic'
                          ? 'Sign in with Claude'
                          : 'Sign in with OpenRouter'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setKeyForm(true)}
                  >
                    <KeyRound size={16} />
                    Use an API key
                  </Button>
                </div>
              ) : (
                <form
                  className="model-key-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveKey();
                  }}
                >
                  {usesServerAddress(panel.provider) && (
                    <Field label="Server address">
                      <Input
                        inputMode="url"
                        value={url}
                        required
                        maxLength={2000}
                        placeholder={
                          panel.provider === 'bifrost'
                            ? 'http://localhost:8080'
                            : localServerAddress
                        }
                        autoComplete="off"
                        spellCheck={false}
                        autoFocus
                        disabled={busy}
                        onChange={(event) => setUrl(event.target.value)}
                      />
                    </Field>
                  )}
                  <CloudKeyFields
                    provider={panel.provider}
                    value={settings}
                    workspaces={models.workspaces}
                    showWorkspace={Boolean(keySubmissionError)}
                    onChange={(next) => {
                      setSettings(next);
                      models.setError('');
                    }}
                    disabled={busy}
                  />
                  <Field
                    label={usesServerAddress(panel.provider) ? 'API key (optional)' : 'API key'}
                  >
                    <Input
                      type="password"
                      value={key}
                      required={!usesServerAddress(panel.provider)}
                      minLength={usesServerAddress(panel.provider) ? undefined : 8}
                      maxLength={32000}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={busy}
                      aria-invalid={!!keyError}
                      aria-describedby={keyError ? keyErrorId : undefined}
                      onChange={(event) => {
                        setKey(event.target.value);
                        setSettings((current) => ({ ...current, workspaceId: '' }));
                        models.setWorkspaces([]);
                        models.setError('');
                      }}
                    />
                  </Field>
                  {keyError && (
                    <div id={keyErrorId}>
                      <Notice>{keyError}</Notice>
                    </div>
                  )}
                  {!usesServerAddress(panel.provider) && <ModelKeyHelp provider={panel.provider} />}
                  {usesServerAddress(panel.provider) && (
                    <p className="model-key-note">
                      Nod also uses this model to check actions. Smaller models decide less
                      reliably.
                    </p>
                  )}
                  <div className="model-dialog-actions">
                    <Button type="button" variant="ghost" disabled={busy} onClick={closePanel}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={busy || !canSaveKey}>
                      {models.busy
                        ? 'Saving…'
                        : modelProviderInfo[panel.provider].catalog === 'bundled'
                          ? 'Save key'
                          : 'Connect'}
                    </Button>
                  </div>
                </form>
              )}
            </>
          )}
          {flow.signIn && (
            <div className="model-sign-in">
              <p>
                {flow.signIn.url
                  ? 'Finish sign-in in your browser.'
                  : 'Connecting through Claude Code. If it opens a sign-in page in your browser, finish there, then return here.'}
              </p>
              <div className="model-service-actions">
                {flow.signIn.url && (
                  <Button type="button" variant="secondary" size="sm" onClick={flow.reopen}>
                    Open sign-in
                    <ExternalLink size={16} />
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={flow.pending || models.busy}
                  onClick={() =>
                    void flow.cancel().then((done) => {
                      if (done) setCallback('');
                    })
                  }
                >
                  Cancel sign-in
                </Button>
              </div>
              {flow.signIn.url && flow.signIn.provider !== 'anthropic' && (
                <details className="model-details">
                  <summary>Browser didn’t return to Nod?</summary>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void flow.complete(callback);
                    }}
                  >
                    <Field label="Callback URL">
                      <Input
                        value={callback}
                        autoComplete="off"
                        disabled={models.busy}
                        onChange={(event) => setCallback(event.target.value)}
                        required
                        type="url"
                      />
                    </Field>
                    <Button type="submit" size="sm" disabled={models.busy || !callback.trim()}>
                      Complete sign-in
                    </Button>
                  </form>
                </details>
              )}
            </div>
          )}
          {models.error &&
            !(panel?.type === 'connect' && keyForm && !flow.signIn && keyError) &&
            !manageRefreshShown && <Notice>{models.error}</Notice>}
        </DialogContent>
      </Dialog>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <DialogContent aria-describedby={`${keyErrorId}-discard`} className="model-discard-dialog">
          <DialogTitle>
            {panel?.type === 'pricing' ? 'Discard pricing changes?' : 'Discard connection details?'}
          </DialogTitle>
          <p id={`${keyErrorId}-discard`} className="model-intro">
            These details haven’t been saved.
          </p>
          <div className="model-dialog-actions">
            <Button type="button" variant="secondary" onClick={() => setDiscard(false)}>
              Keep editing
            </Button>
            <Button type="button" onClick={closePanel}>
              Discard
            </Button>
          </div>
        </DialogContent>
      </AlertDialog>
    </div>
  );
}

export interface ModelTarget {
  title: string;
  value: ModelRoute | null;
  defaults: Array<{ value: 'light' | null; label: string; model: ModelSelection | null }>;
  usage?: WorkUsage;
  save(value: ModelRoute | null): Promise<true | string>;
}

function tokenPrice(pricing: ModelChoice['pricing']) {
  return pricing === 'variable'
    ? 'Price varies'
    : !pricing
      ? 'Price unavailable'
      : pricing.input === 0 && pricing.output === 0 && !pricing.cacheRead && !pricing.cacheWrite
        ? 'Free tokens'
        : `${modelPrice.format(pricing.input)} in · ${modelPrice.format(pricing.output)} out / 1M`;
}

export function workPrice(usage: WorkUsage | undefined, model: ModelChoice | undefined) {
  const spent = usage ? usage.agentUsd + usage.otherUsd : 0;
  if (!usage || spent <= 0 || !model) return null;
  if (canReuseWorkCost(usage, model.id, model.pricing)) return money(spent);
  const value = repriceUsd(usage, model.pricing, model.audio);
  return value === null ? 'No price' : `≈ ${money(value)}`;
}

export function ModelPicker({
  manageConnections = true,
  surface = 'settings',
  label,
  target,
  usage: chatUsage,
  appearance = 'button',
}: {
  manageConnections?: boolean;
  surface?: 'settings' | 'onboarding';
  label?: string;
  target?: ModelTarget;
  usage?: WorkUsage;
  appearance?: 'button' | 'statement' | 'quiet';
}) {
  const models = useModels();
  const [saving, setSaving] = useState(false);
  const [targetError, setTargetError] = useState('');
  const busy = models.busy || saving;
  const usage = target ? target.usage : chatUsage;
  const pricedUsage = Boolean(usage && usage.agentUsd + usage.otherUsd > 0);
  const [open, setOpen] = useState(false);
  const [manage, setManage] = useState(false);
  const [search, setSearch] = useState('');
  const [provider, setProvider] = useState('all');
  const [height, setHeight] = useState(300);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const selected = target
    ? target.value && target.value !== 'light'
      ? target.value
      : (target.defaults.find((item) => item.value === target.value)?.model ?? undefined)
    : models.data?.selection;
  const connection = models.data?.connections.find((item) => item.id === selected?.connectionId);
  const model = connection?.models.find((item) => item.id === selected?.modelId);
  const sourceDescription = connection
    ? [...new Set([modelProviderNames[connection.provider], connectionName(connection)])].join(
        ' · ',
      )
    : '';
  const connections = (models.data?.connections ?? []).filter(
    (source) => source.status === 'connected',
  );
  const available = connections.flatMap((source) =>
    source.models
      .filter((item) => !target || !item.audio)
      .map((item) => ({
        source,
        item,
        recommended: item.id === recommendedModel(source)?.id,
        key: `${source.id}:${item.id}`,
      })),
  );
  const current = useRef(available);
  current.current = available;
  const canChoose = available.length > 0;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const choices = available
    .filter(
      ({ source, item }) =>
        (provider === 'all' || source.provider === provider) &&
        words.every((word) =>
          `${item.name} ${item.id} ${source.label} ${source.keyEnding ?? ''} ${modelProviderNames[source.provider]} ${modelSource(source)}`
            .toLowerCase()
            .includes(word),
        ),
    )
    .sort(
      (a, b) =>
        Number(b.recommended) - Number(a.recommended) || a.item.name.localeCompare(b.item.name),
    );
  const groups = connections
    .map((source) => ({
      source,
      choices: choices.filter((choice) => choice.source.id === source.id),
    }))
    .filter((group) => group.choices.length);
  const enabled = groups
    .flatMap((group) => group.choices)
    .filter(({ item }) => !item.audio || item.textModelName);
  const leading =
    target && !words.length && provider === 'all'
      ? target.defaults.map((item) => ({ ...item, key: item.value ?? 'same' }))
      : [];
  const enabledKeys = [...leading.map(({ key }) => key), ...enabled.map(({ key }) => key)];
  const selectedKey = target
    ? target.value === 'light'
      ? 'light'
      : target.value
        ? `${target.value.connectionId}:${target.value.modelId}`
        : 'same'
    : selected
      ? `${selected.connectionId}:${selected.modelId}`
      : '';
  const describe = (choice: ModelSelection | null) => {
    const source = models.data?.connections.find((item) => item.id === choice?.connectionId);
    return {
      source,
      model: source?.models.find((item) => item.id === choice?.modelId),
    };
  };
  useEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [search, provider, open]);
  async function choose(key: string) {
    if (busy) return;
    if (target) {
      const fixed = target.defaults.find((item) => (item.value ?? 'same') === key);
      const choice = current.current.find((value) => value.key === key);
      if (!fixed && !choice) return;
      setSaving(true);
      setTargetError('');
      const saved = await target
        .save(fixed ? fixed.value : modelSelection(choice!.source, choice!.item.id))
        .finally(() => setSaving(false));
      if (saved === true) setOpen(false);
      else setTargetError(saved);
      return;
    }
    const choice = current.current.find((value) => value.key === key);
    if (!choice || (choice.item.audio && !choice.item.textModelName)) return;
    const capture = analyticsForCurrentSession();
    if (
      await models.change(
        '/api/models/selection',
        'PUT',
        modelSelection(choice.source, choice.item.id),
      )
    ) {
      capture('model_selected', {
        provider: choice.source.provider in modelProviderNames ? choice.source.provider : 'other',
        entry: surface,
        recommended: choice.recommended,
        source: 'picker',
      });
      setOpen(false);
    } else capture('ui_error', { area: 'models', action: 'save' });
  }
  let optionIndex = 0;
  const openPicker = () => {
    setTargetError('');
    setSearch('');
    setProvider('all');
    models.setError('');
    setHeight(
      Math.min(
        420,
        Math.max(
          156,
          (available.length + (target?.defaults.length ?? 0)) * 38 + connections.length * 38 + 12,
        ),
      ),
    );
    canChoose ? setOpen(true) : setManage(true);
  };
  const modelLabel = model ? `${model.name}, ${sourceDescription}` : 'not available';
  const triggerLabel = [
    label && label !== model?.name ? label : undefined,
    target || model
      ? `${target?.title ?? 'Choose model'}: ${modelLabel}`
      : canChoose
        ? 'Choose a model'
        : 'Connect a model',
  ]
    .filter(Boolean)
    .join(', ');
  const triggerTitle = model
    ? `${model.name} · ${sourceDescription}${model.audio ? ` · ${model.textModelName ? `Text support: ${model.textModelName}` : 'Text model unavailable'}` : ''}`
    : undefined;
  const Wrapper = appearance === 'statement' ? 'span' : 'div';
  return (
    <Wrapper
      className={appearance === 'statement' ? 'model-picker model-picker-inline' : 'model-picker'}
    >
      {appearance === 'statement' ? (
        <button
          ref={trigger}
          type="button"
          className="statement-value"
          disabled={models.loading}
          onClick={openPicker}
          aria-label={triggerLabel}
          title={triggerTitle}
        >
          {label ?? model?.name ?? 'Choose a model'}
        </button>
      ) : (
        <Button
          ref={trigger}
          type="button"
          variant={label && appearance !== 'quiet' ? 'secondary' : 'ghost'}
          size="sm"
          className="model-picker-trigger"
          disabled={models.loading}
          onClick={openPicker}
          aria-label={triggerLabel}
          title={triggerTitle}
        >
          {label ?? (
            <>
              <span className="model-picker-name">
                {model?.name ?? (canChoose ? 'Choose a model' : 'Connect a model')}
              </span>
              {model ? <ChevronDown size={12} /> : <Plus size={16} />}
            </>
          )}
        </Button>
      )}
      {(!target || appearance !== 'statement') &&
        surface === 'settings' &&
        model &&
        connection?.status === 'reconnect' && (
          <a className="model-needs-reconnect" href="/settings/models">
            Reconnect in {appPages['/settings/models']}
          </a>
        )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <DialogContent
          className="model-picker-dialog"
          initialFocus={searchInput}
          finalFocus={() => (manage ? false : (trigger.current ?? false))}
        >
          <DialogTitle>{target?.title ?? 'Choose a model'}</DialogTitle>
          <p className="field-hint">
            {target ? 'Applies from the next run.' : 'Applies to your next message.'}
          </p>
          <Autocomplete.Root
            inline
            open={open}
            filter={null}
            value={search}
            onValueChange={setSearch}
          >
            <div className="model-picker-toolbar">
              <Autocomplete.Input
                ref={searchInput}
                render={
                  <SearchField
                    onClear={() => {
                      setSearch('');
                      searchInput.current?.focus();
                    }}
                  />
                }
                placeholder="Search models or accounts"
                aria-label="Search models or accounts"
                onKeyDown={(event) => {
                  if (
                    event.key !== 'Enter' ||
                    event.nativeEvent.isComposing ||
                    event.currentTarget.hasAttribute('aria-activedescendant')
                  )
                    return;
                  event.preventDefault();
                  event.preventBaseUIHandler();
                  const key = enabledKeys.includes(selectedKey) ? selectedKey : enabledKeys[0];
                  if (key) void choose(key);
                }}
              />
              <SearchPicker
                className="model-provider-filter"
                value={provider}
                onChange={setProvider}
                disabled={busy}
                options={[
                  { value: 'all', label: 'All providers' },
                  ...Array.from(new Set(connections.map((source) => source.provider))).map(
                    (value) => ({ value, label: modelProviderNames[value] }),
                  ),
                ]}
                labels={{
                  choose: 'Filter model providers',
                  search: 'Search model providers',
                  placeholder: 'Search providers',
                  clear: 'Clear provider search',
                  list: 'Model providers',
                  empty: 'No matching providers',
                }}
              />
            </div>
            <div
              ref={results}
              className="model-options"
              aria-busy={busy}
              style={{ '--model-results-height': `${height}px` } as CSSProperties}
            >
              {(!!leading.length || !!groups.length) && (
                <Autocomplete.List aria-label="Available models">
                  {!!leading.length && (
                    <Autocomplete.Group className="model-option-group" aria-label="Defaults">
                      {leading.map((item) => {
                        const { source, model: chosen } = describe(item.model);
                        const price = workPrice(usage, chosen);
                        return (
                          <Autocomplete.Item
                            key={item.key}
                            value={item.key}
                            index={optionIndex++}
                            nativeButton
                            render={<button type="button" />}
                            aria-selected={selectedKey === item.key}
                            className="model-option model-option-default"
                            disabled={busy}
                            onClick={() => void choose(item.key)}
                          >
                            <span className="model-option-copy">
                              <span className="model-option-heading">
                                <strong>{item.label}</strong>
                              </span>
                              <span className="model-option-detail">
                                {chosen && source
                                  ? `${chosen.name} · ${modelProviderNames[source.provider]}`
                                  : 'No model available'}
                              </span>
                            </span>
                            <span className="model-option-capabilities" />
                            {price && (
                              <span
                                className="model-option-price"
                                aria-label={`${price} over 30 days`}
                              >
                                {price}
                              </span>
                            )}
                            <span className="model-option-status" aria-hidden="true">
                              {selectedKey === item.key && <Check size={15} />}
                            </span>
                          </Autocomplete.Item>
                        );
                      })}
                    </Autocomplete.Group>
                  )}
                  {groups.map(({ source, choices: group }) => (
                    <Autocomplete.Group key={source.id} className="model-option-group">
                      <Autocomplete.GroupLabel className="model-option-group-heading">
                        <ModelProviderLogo provider={source.provider} />
                        <strong>{modelProviderNames[source.provider]}</strong>
                        <span>{connectionName(source, true)}</span>
                      </Autocomplete.GroupLabel>
                      {group.map(({ item, key, recommended }) => {
                        const price = pricedUsage
                          ? workPrice(usage, item)
                          : target || item.ownerPricing || listsPrices(source.provider)
                            ? tokenPrice(item.pricing)
                            : null;
                        return (
                          <Autocomplete.Item
                            key={key}
                            value={key}
                            index={optionIndex++}
                            nativeButton
                            render={<button type="button" />}
                            aria-selected={selectedKey === key}
                            className="model-option"
                            disabled={busy || (item.audio && !item.textModelName)}
                            onClick={() => void choose(key)}
                          >
                            <span className="model-option-copy">
                              <span className="model-option-heading">
                                <strong>{item.name}</strong>
                                {recommended && (
                                  <span className="model-option-recommended">Recommended</span>
                                )}
                              </span>
                              {source.provider === 'google' &&
                                (item.id === 'gemini-4-carbon' || item.id === 'gemini-4-neon') && (
                                  <span className="model-option-detail">
                                    Requires paid API access
                                  </span>
                                )}
                              {source.provider === 'google' && item.id === 'gemini-4-hydrogen' && (
                                <span className="model-option-detail">
                                  Limited free access available
                                </span>
                              )}
                              {source.provider === 'google' && item.id === 'gemini-3.8-flash' && (
                                <span className="model-option-detail">
                                  Lower cost · Limited free access
                                </span>
                              )}
                              {item.audio && (
                                <span className="model-option-detail">
                                  {item.textModelName
                                    ? `Text support: ${item.textModelName}`
                                    : 'Text model unavailable'}
                                </span>
                              )}
                            </span>
                            <span className="model-option-capabilities">
                              {item.images && (
                                <Tooltip content="Reads images">
                                  <span role="img" aria-label="Reads images">
                                    <FileImage size={14} />
                                  </span>
                                </Tooltip>
                              )}
                              {item.audio && (
                                <Tooltip content="Audio input">
                                  <span role="img" aria-label="Audio input">
                                    <FileAudio size={14} />
                                  </span>
                                </Tooltip>
                              )}
                              {item.efforts.some((effort) => effort !== 'off') && (
                                <Tooltip content="Extra thinking">
                                  <span role="img" aria-label="Extra thinking">
                                    <Brain size={14} />
                                  </span>
                                </Tooltip>
                              )}
                            </span>
                            {price && (
                              <span
                                className="model-option-price"
                                aria-label={
                                  pricedUsage
                                    ? `${price} over 30 days`
                                    : `${price} tokens in US dollars`
                                }
                              >
                                {price}
                              </span>
                            )}
                            <span className="model-option-status" aria-hidden="true">
                              {selectedKey === key && <Check size={15} />}
                            </span>
                          </Autocomplete.Item>
                        );
                      })}
                    </Autocomplete.Group>
                  ))}
                </Autocomplete.List>
              )}
              {!choices.length && (
                <div className="model-picker-empty" role="status">
                  <span>No matching models.</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setProvider('all');
                      searchInput.current?.focus();
                    }}
                  >
                    Clear filters
                  </Button>
                </div>
              )}
            </div>
          </Autocomplete.Root>
          <div className="model-picker-footer">
            <span role="status">
              {choices.length} {choices.length === 1 ? 'model' : 'models'}
              {pricedUsage
                ? ' · Prices show the last 30 days of this work on each model.'
                : target
                  ? ' · Prices in USD per million tokens.'
                  : connections.some((source) => listsPrices(source.provider))
                    ? ' · Router prices in USD; rates can vary.'
                    : ''}
            </span>
            {manageConnections && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  setManage(true);
                }}
              >
                <SlidersHorizontal size={15} />
                Manage connections
              </Button>
            )}
          </div>
          {(targetError || models.error) && <Notice>{targetError || models.error}</Notice>}
        </DialogContent>
      </Dialog>
      <Dialog open={manage} onOpenChange={setManage}>
        <DialogContent
          className="model-settings-dialog"
          finalFocus={() => trigger.current ?? false}
        >
          <DialogTitle>Models</DialogTitle>
          <ModelSettings />
        </DialogContent>
      </Dialog>
    </Wrapper>
  );
}
