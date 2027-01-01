import OpenAI from "openai";

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required. Add it to .env.local before running the app.`);
  }
  return value;
}

export function getOpenAIClient(): OpenAI {
  return new OpenAI({
    // apiKey: requireEnv("OPENAI_API_KEY"),
    apiKey: requireEnv("GEMINI_API_KEY"),
    // Without a default, the library would send the Gemini key to OpenAI.
    baseURL: process.env.OPENAI_BASE_URL || GEMINI_BASE_URL,
    // The library retries 429, 5xx and connection errors with growing pauses. Do not add another retry
    // layer around it, because the two multiply.
    maxRetries: 3,
    timeout: 60_000
  });
}

export function getChatModel(): string {
  // return requireEnv("OPENAI_MODEL");
  return requireEnv("GEMINI_API_KEY_MODEL");
}

export function getEmbeddingModel(): string {
  // return requireEnv("OPENAI_EMBEDDING_MODEL");
  return requireEnv("GEMINI_EMBEDDING_MODEL");
}
