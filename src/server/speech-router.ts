import type { LocalSpeechControls, SpeechProvider } from '../ports/speech.ts';
import type { ProviderUsageEvent } from '../ports/provider-usage.ts';

export interface SpeechRouterInput {
  openAISpeech: SpeechProvider;
  openRouterSpeech: SpeechProvider;
  openRouterTranscription: {
    configured: boolean;
    transcribe(
      audio: { bytes: Uint8Array; mimeType: string; name: string },
      signal?: AbortSignal,
      report?: (usage: ProviderUsageEvent) => void,
    ): Promise<string>;
  };
  elevenLabsSpeech: SpeechProvider;
  localSpeech: SpeechProvider & LocalSpeechControls;
  selectedVoice(): Promise<string | null>;
}

export function createSpeechRouter({
  openAISpeech,
  openRouterSpeech,
  openRouterTranscription,
  elevenLabsSpeech,
  localSpeech,
  selectedVoice,
}: SpeechRouterInput): SpeechProvider {
  return {
    ...openAISpeech,
    get defaultVoice() {
      return openRouterSpeech.configured
        ? openRouterSpeech.defaultVoice
        : openAISpeech.configured
          ? openAISpeech.defaultVoice
          : elevenLabsSpeech.configured
            ? elevenLabsSpeech.defaultVoice
            : localSpeech.defaultVoice;
    },
    get configured() {
      return (
        openRouterSpeech.configured ||
        openAISpeech.configured ||
        elevenLabsSpeech.configured ||
        localSpeech.configured
      );
    },
    get transcriptionConfigured() {
      return (
        openAISpeech.configured ||
        openRouterTranscription.configured ||
        elevenLabsSpeech.configured ||
        localSpeech.transcriptionConfigured === true
      );
    },
    get voices() {
      return [
        ...(elevenLabsSpeech.configured ? (elevenLabsSpeech.voices ?? []) : []),
        ...(openRouterSpeech.configured ? (openRouterSpeech.voices ?? []) : []),
        ...(openAISpeech.configured ? (openAISpeech.voices ?? []) : []),
        ...(localSpeech.configured ? (localSpeech.voices ?? []) : []),
      ];
    },
    refreshVoices: (signal, force) => elevenLabsSpeech.refreshVoices!(signal, force),
    synthesize: (text, signal, report, options) => {
      const selected = options?.voice?.startsWith('local:')
        ? localSpeech
        : options?.voice?.startsWith('elevenlabs-direct:')
          ? elevenLabsSpeech
          : options?.voice?.startsWith('openai:')
            ? openAISpeech
            : options?.voice
              ? openRouterSpeech
              : openRouterSpeech.configured
                ? openRouterSpeech
                : openAISpeech.configured
                  ? openAISpeech
                  : elevenLabsSpeech.configured
                    ? elevenLabsSpeech
                    : localSpeech;
      return selected.synthesize(text, signal, report, options);
    },
    transcribe: async (audio, signal, report) => {
      const voice = await selectedVoice();
      const local = voice?.startsWith('local:');
      signal?.throwIfAborted();
      return local
        ? localSpeech.transcribe!(audio, signal, report)
        : voice?.startsWith('elevenlabs-direct:')
          ? elevenLabsSpeech.transcribe!(audio, signal, report)
          : openAISpeech.configured
            ? openAISpeech.transcribe!(audio, signal, report)
            : openRouterTranscription.configured
              ? openRouterTranscription.transcribe(audio, signal, report)
              : elevenLabsSpeech.configured
                ? elevenLabsSpeech.transcribe!(audio, signal, report)
                : localSpeech.transcribe!(audio, signal, report);
    },
  };
}
