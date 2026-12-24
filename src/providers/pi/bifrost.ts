import { createAssistantMessageEventStream, type Api, type Model } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { nodFetch } from '../attribution.ts';

type Stream = ModelRuntime['streamSimple'];

const rerouteMs = 60 * 60_000;
const rerouted = new Map<string, number>();

export function chatFormat(baseUrl: string) {
  return {
    api: 'openai-completions',
    baseUrl,
    compat: { supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens' },
  } as const;
}

export function nativeFormats(version: unknown, root: string, catalog: ModelRuntime) {
  const [, major, minor] = (/^v?(\d+)\.(\d+)\./.exec(String(version)) ?? []).map(Number);
  const forwardsTools = major! > 2 || (major === 2 && minor! >= 6);
  return (id: string) => {
    const [vendor, name] = [id.slice(0, id.indexOf('/')), id.slice(id.indexOf('/') + 1)];
    if (!forwardsTools || (vendor !== 'openai' && vendor !== 'anthropic')) return;
    const model = catalog.getModel(vendor, name);
    const { allowedFallbackModels: _, ...compat } = (model?.compat ?? {}) as Record<
      string,
      unknown
    >;
    if (
      !model ||
      !compat.supportsMidConvoSystemMessages ||
      !(compat.supportsAdditionalTools || compat.supportsMidConvoToolChanges)
    )
      return;
    return { api: model.api, baseUrl: `${root}/${vendor === 'openai' ? 'v1' : vendor}`, compat };
  };
}

export function resendRerouted(send: Stream): Stream {
  return (model, context, options) => {
    if (model.api === 'openai-completions') return send(model, context, options);
    const key = `${model.baseUrl} ${model.id}`;
    const format = chatFormat(model.baseUrl.replace(/\/anthropic$/, '/v1'));
    const chat = {
      ...model,
      ...format,
      compat: { ...format.compat, supportsLongCacheRetention: false },
    } as Model<Api>;
    if ((rerouted.get(key) ?? 0) > Date.now()) return send(chat, context, options);
    let moved = false;
    const native = send(model, context, {
      ...options,
      fetch: async (input, init) => {
        const response = await (options?.fetch ?? nodFetch)(input, init);
        const provider = response.headers.get('x-bifrost-provider');
        if (
          ![404, 405].includes(response.status) &&
          (!response.ok || provider === model.id.split('/')[0])
        )
          return response;
        moved = true;
        rerouted.set(key, Date.now() + rerouteMs);
        await response.body?.cancel();
        throw new Error(`Bifrost answered through ${provider ?? 'an unnamed provider'}.`);
      },
    });
    const events = createAssistantMessageEventStream();
    void (async () => {
      for await (const event of native) {
        if (moved && event.type === 'error' && !options?.signal?.aborted) {
          const resent = send(chat, context, options);
          for await (const next of resent) events.push(next);
          return events.end(await resent.result());
        }
        events.push(event);
      }
      events.end(await native.result());
    })();
    return events;
  };
}
