import * as deepgram from "@livekit/agents-plugin-deepgram";
import * as openai from "@livekit/agents-plugin-openai";



export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

const DEFAULT_DEEPGRAM_STT_MODEL = "nova-3";
const DEFAULT_DEEPGRAM_TTS_VOICE = "aura-2-andromeda-en";
const LLM_TEMPERATURE = 0.7;

export interface ProviderConfig {
  deepgramApiKey: string;
  deepgramSttModel: string;
  deepgramTtsVoice: string;
  openRouterApiKey: string;
  openRouterModel: string;
}

function requiredEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function optionalEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}


export function readProviderConfig(): ProviderConfig {
  const missing = [
    !requiredEnv("DEEPGRAM_API_KEY") && "DEEPGRAM_API_KEY",
    !requiredEnv("OPENROUTER_API_KEY") && "OPENROUTER_API_KEY",
    !requiredEnv("OPENROUTER_MODEL") && "OPENROUTER_MODEL",
  ].filter((name): name is string => Boolean(name));

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(", ")}. ` +
        `Copy .env.example to apps/agent/.env.local and fill them in (see README).`,
    );
  }

  const openRouterModel = requiredEnv("OPENROUTER_MODEL") as string;
  const isFreeModel =
    openRouterModel === "openrouter/free" || openRouterModel.endsWith(":free");
  if (!isFreeModel) {
    console.warn(
      `[agent] OPENROUTER_MODEL "${openRouterModel}" does not look like a free model ` +
        `(ids ending in ":free", or "openrouter/free"). OpenRouter usage may be billed ` +
        `for this model; no paid fallback is configured beyond this explicit setting.`,
    );
  }

  return {
    deepgramApiKey: requiredEnv("DEEPGRAM_API_KEY") as string,
    deepgramSttModel:
      optionalEnv("DEEPGRAM_STT_MODEL") ?? DEFAULT_DEEPGRAM_STT_MODEL,
    deepgramTtsVoice:
      optionalEnv("DEEPGRAM_TTS_VOICE") ?? DEFAULT_DEEPGRAM_TTS_VOICE,
    openRouterApiKey: requiredEnv("OPENROUTER_API_KEY") as string,
    openRouterModel,
  };
}


export function createProviders(config: ProviderConfig) {
  return {
    stt: new deepgram.STT({
      apiKey: config.deepgramApiKey,
      model: config.deepgramSttModel,
      language: "en",
    }),
    llm: new openai.LLM({
      model: config.openRouterModel,
      apiKey: config.openRouterApiKey,
      baseURL: OPENROUTER_BASE_URL,
      temperature: LLM_TEMPERATURE,
    }),
    tts: new deepgram.TTS({
      apiKey: config.deepgramApiKey,
      model: config.deepgramTtsVoice,
    }),
  };
}
