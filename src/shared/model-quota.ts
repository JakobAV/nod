import { modelProviderNames } from './models.ts';

export interface ModelFailureSummary {
  kind:
    | 'credits_depleted'
    | 'sign_in'
    | 'zero_quota'
    | 'daily_quota'
    | 'minute_quota'
    | 'tpm_limit'
    | 'rate_limit';
  title: string;
  sentence: string;
  guidance: string;
  model?: string;
  provider?: string;
  billingUrl?: string;
  status?: string;
  details: string;
}

const billingUrls: Record<string, string> = {
  openrouter: 'https://openrouter.ai/settings/credits',
  openai: 'https://platform.openai.com/settings/organization/billing/overview',
  anthropic: 'https://console.anthropic.com/settings/billing',
};

function formatRetryDelay(retryAfterMs?: number) {
  const seconds = (retryAfterMs ?? 0) / 1000;
  if (!seconds) return '';
  const amount =
    seconds < 60
      ? Math.ceil(seconds)
      : seconds < 3600
        ? Math.ceil(seconds / 60)
        : seconds < 172800
          ? Math.ceil(seconds / 3600)
          : Math.ceil(seconds / 86400);
  const unit =
    seconds < 60 ? 'second' : seconds < 3600 ? 'minute' : seconds < 172800 ? 'hour' : 'day';
  return `about ${amount} ${unit}${amount === 1 ? '' : 's'}`;
}

export function modelFailureAdvice(text: string) {
  const quota = modelQuotaFailure(text);
  if (quota?.kind === 'credits_depleted')
    return 'This account is out of credits. Add credits with the provider or choose another connection.';
  if (quota?.kind === 'zero_quota')
    return 'This account has no quota for this model. Check its access or choose another model.';
  const oversized = text.match(
    /\brequest too large\b.{0,250}?\btokens per minute\s*\(TPM\):\s*Limit\s+(\d{1,9}),\s*Requested\s+(\d{1,9})/is,
  );
  if (oversized && Number(oversized[1]) > 0 && Number(oversized[2]) > Number(oversized[1]))
    return 'Shorten the conversation or choose a model with a higher tokens-per-minute limit.';
  if (quota?.kind === 'minute_quota') return minuteQuotaAdvice(quota);
  if (quota?.kind !== 'daily_quota') return '';
  const wait = formatRetryDelay(quota.retryAfterMs);
  if (!wait) return 'Check this connection’s daily limit or choose another model.';
  return `The provider's retry delay is ${wait}. Check its daily limit or choose another model.`;
}

function minuteQuotaAdvice(quota: { limit: string; retryAfterMs?: number }) {
  const wait = formatRetryDelay(quota.retryAfterMs);
  return `This connection reached its limit of ${quota.limit} per minute.${wait ? ` The provider's retry delay is ${wait}.` : ''} Wait and try again, shorten the conversation, or choose another model.`;
}

function cleanFailureDetails(text: string) {
  let details = modelFailureReason(text).trim();
  details = details
    .replace(/\n*\[Change the model or check its connection in [^\]]+\]\([^)]+\)\.?$/i, '')
    .trim();
  details = details
    .replace(/\s*Your [^.\n]+ connection is also set up: you can switch to it in [^.\n]+\.$/, '')
    .trim();
  details = details.replace(/^I couldn['’]t finish (?:this|“[^”]+”|"[^"]+")\.\s*/i, '').trim();
  const advice = modelFailureAdvice(details);
  if (advice && details.endsWith(advice)) details = details.slice(0, -advice.length).trim();
  return details;
}

export function describeModelFailure(text: string): ModelFailureSummary | undefined {
  if (!text.trim()) return undefined;
  const details = cleanFailureDetails(text);
  const normalized = details.replace(/["']/g, '').replace(/\\n/g, ' ');
  const lastStatus = [...details.matchAll(/\bHTTP\s+([1-5]\d{2})\b/gi)].at(-1)?.[1];
  const quota =
    modelQuotaFailure(details) ??
    (lastStatus === '402'
      ? { kind: 'credits_depleted' as const, retryAfterMs: undefined }
      : undefined);
  const oversized = details.match(
    /\brequest too large\b.{0,250}?\btokens per minute\s*\(TPM\):\s*Limit\s+(\d{1,9}),\s*Requested\s+(\d{1,9})/is,
  );
  const isTpm = Boolean(
    oversized && Number(oversized[1]) > 0 && Number(oversized[2]) > Number(oversized[1]),
  );
  const isSignIn =
    !quota &&
    (lastStatus === '401' ||
      /authentication_error|invalid_api_key|\bunauthori[sz]ed\b|(?:api[_ -]?key|(?:authentication|access|refresh)[_ -]token).{0,40}(?:invalid|not valid|expired)|(?:invalid|incorrect|expired).{0,40}(?:api[_ -]?key|(?:authentication|access|refresh)[_ -]token)/i.test(
        normalized,
      ));
  const isRateLimit =
    !quota &&
    !isSignIn &&
    !isTpm &&
    /\b(?:HTTP\s*429|RESOURCE_EXHAUSTED|rate[_\s-]?limit|too many requests|insufficient_quota|quota\s+(?:exceeded|exhausted)|(?:exceeded|exhausted)\s+(?:your\s+)?(?:current\s+)?quota)\b/i.test(
      normalized,
    );
  if (!quota && !isTpm && !isSignIn && !isRateLimit) return undefined;

  const modelMatch = details.match(
    /(?:The model request failed:\s*)?([a-z0-9._-]+\s*\/\s*[a-z0-9._:@/-]+)\s*:/i,
  );
  const model = modelMatch?.[1]?.replace(/\s+/g, ' ').trim();
  const providerId = model?.split('/')[0]?.trim().toLowerCase();
  const provider =
    providerId && Object.hasOwn(modelProviderNames, providerId)
      ? (modelProviderNames as Record<string, string>)[providerId]
      : undefined;
  const statusMatch =
    details.match(/\bHTTP\s+(?:40[12]|429)\b/i) ?? details.match(/\bRESOURCE_EXHAUSTED\b/i);
  const status = statusMatch?.[0]?.toUpperCase();
  const billingUrl = providerId ? billingUrls[providerId] : undefined;
  const base = {
    model,
    ...(provider ? { provider } : {}),
    ...(billingUrl ? { billingUrl } : {}),
    status,
    details,
  };
  const who = provider ?? 'The model provider';
  const whose = provider ? `${provider}'s` : "The model provider's";

  if (quota?.kind === 'credits_depleted') {
    return {
      kind: 'credits_depleted',
      title: 'Out of credits',
      sentence: `${who} is out of credits.`,
      guidance: 'Add credits with the provider, or choose another connection.',
      ...base,
    };
  }
  if (isSignIn) {
    return {
      kind: 'sign_in',
      title: 'Sign-in or key rejected',
      sentence: `${who} rejected the sign-in or key.`,
      guidance: 'Reconnect it or update its key.',
      ...base,
    };
  }
  if (quota?.kind === 'zero_quota') {
    return {
      kind: 'zero_quota',
      title: 'No quota for this model',
      sentence: `${who} has no quota for this model.`,
      guidance: 'Check its access with the provider, or choose another model.',
      ...base,
    };
  }
  if (quota?.kind === 'daily_quota') {
    const wait = formatRetryDelay(quota.retryAfterMs);
    return {
      kind: 'daily_quota',
      title: 'Daily quota reached',
      sentence: `${whose} daily limit was reached.`,
      guidance: wait
        ? `Try again in ${wait}, or choose another model.`
        : 'Try again later, or choose another model.',
      ...base,
    };
  }
  if (quota?.kind === 'minute_quota') {
    const wait = formatRetryDelay(quota.retryAfterMs);
    return {
      kind: 'minute_quota',
      title: 'Per-minute quota reached',
      sentence: `${whose} limit of ${quota.limit} per minute was reached.`,
      guidance: wait
        ? `Try again in ${wait}, shorten the conversation, or choose another model.`
        : 'Wait a minute and try again, shorten the conversation, or choose another model.',
      ...base,
    };
  }
  if (isTpm) {
    return {
      kind: 'tpm_limit',
      title: 'Tokens-per-minute limit exceeded',
      sentence: `The request was over ${whose.replace(/^The/, 'the')} tokens-per-minute limit.`,
      guidance: 'Shorten the conversation, or choose a model with a higher limit.',
      ...base,
    };
  }
  return {
    kind: 'rate_limit',
    title: 'Rate limit reached',
    sentence: `${whose} rate limit was hit.`,
    guidance: 'Wait a moment and try again, or choose another model.',
    ...base,
  };
}

export function modelFailureAlternative(text: string) {
  return /Your [^.\n]+ connection is also set up: you can switch to it in [^.\n]+\./.exec(
    text,
  )?.[0];
}

const minuteLimits: Record<string, string> = {
  inputtokens: 'input tokens',
  outputtokens: 'output tokens',
  tokens: 'tokens',
  requests: 'requests',
};

export function modelQuotaFailure(text: string) {
  const normalized = text.replace(/["']/g, '').replace(/\\n/g, ' ');
  if (
    /\bprepayment credits are depleted\b|insufficient[_ -](?:credits?|funds|balance)|requires more credits|payment required/i.test(
      normalized,
    )
  )
    return { kind: 'credits_depleted' as const };
  if (!/\b(?:429|quota|quotaValue|RESOURCE_EXHAUSTED)\b/i.test(normalized)) return;
  const kind = /\b(?:quotaValue|limit):\s*0(?!\d|\.\d)/i.test(normalized)
    ? ('zero_quota' as const)
    : /\b(?:GenerateRequestsPerDay\w*|requests?\s*(?:\/|per\s+)day|daily (?:request )?(?:quota|limit))\b/i.test(
          normalized,
        )
      ? ('daily_quota' as const)
      : undefined;
  const minute = kind
    ? undefined
    : /\b(?:quotaId|quotaMetric):\s*[\w/.-]*?(InputTokens|OutputTokens|Tokens|Requests)\w*PerMinute/i.exec(
        normalized,
      )?.[1];
  const retry = /\bretryDelay:\s*(\d+(?:\.\d+)?)s\b/i.exec(normalized);
  const delay = retry ? Number(retry[1]) * 1000 : 0;
  const retryAfterMs = delay > 0 && delay <= 7 * 86400_000 ? Math.ceil(delay) : undefined;
  if (minute)
    return {
      kind: 'minute_quota' as const,
      limit: minuteLimits[minute.toLowerCase()] ?? 'requests',
      retryAfterMs,
    };
  if (!kind) return;
  return { kind, retryAfterMs };
}

function readFailure(text: string) {
  const start = text.indexOf('{');
  const reasons: string[] = [];
  const read = (value: unknown, depth = 0): void => {
    if (depth > 8) return;
    if (typeof value === 'string') {
      if (!value.trim()) return;
      try {
        read(JSON.parse(value), depth + 1);
      } catch {
        reasons.push(value);
      }
    } else if (Array.isArray(value)) {
      for (const item of value.slice(0, 20)) read(item, depth + 1);
    } else if (value && typeof value === 'object') {
      const data = value as Record<string, unknown>;
      for (const key of [
        'code',
        'type',
        'status',
        'quotaMetric',
        'quotaId',
        'quotaValue',
        'retryDelay',
      ]) {
        const field = data[key];
        if (typeof field !== 'string' && typeof field !== 'number') continue;
        reasons.push(
          key === 'code' && /^[45]\d{2}$/.test(String(field))
            ? `HTTP ${field}`
            : `${key}: ${field}`,
        );
      }
      read(data.message, depth + 1);
      read(data.error, depth + 1);
      read(data.details, depth + 1);
      read(data.violations, depth + 1);
      const metadata = data.metadata as Record<string, unknown> | undefined;
      if (metadata && typeof metadata === 'object') {
        for (const key of [
          'provider_name',
          'error_type',
          'provider_code',
          'limit_source',
          'reason',
          'remedy_hint',
        ])
          if (typeof metadata[key] === 'string') reasons.push(`${key}: ${metadata[key]}`);
        read(metadata.raw, depth + 1);
      }
    }
  };
  let end = start === -1 ? -1 : text.lastIndexOf('}');
  for (let tries = 0; end > start && tries < 50; tries++) {
    try {
      read(JSON.parse(text.slice(start, end + 1)));
      break;
    } catch {
      end = text.lastIndexOf('}', end - 1);
    }
  }
  return { start, end, reasons };
}

export function modelFailureReason(text: string): string {
  const { start, end, reasons } = readFailure(text);
  if (start === -1 || end <= start) return text;
  const rest = reasons.reduce(
    (value, reason) => value.replace(` (${reason})`, ''),
    text.slice(end + 1),
  );
  const head = reasons.length
    ? `${text.slice(0, start)}${[...new Set(reasons)].join('; ')}`
    : text.slice(0, end + 1);
  return `${head}${modelFailureReason(rest)}`;
}
