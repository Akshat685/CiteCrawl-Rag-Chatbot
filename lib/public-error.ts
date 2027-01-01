import { APIConnectionError, APIError } from "openai";

/** A safe message for visitors. Provider errors can contain account details, so those only go to the logs. */
export function publicErrorMessage(error: unknown): string {
  const status = error instanceof APIError ? error.status : undefined;
  if (status === 429) return "The AI service is busy. Please wait a few seconds and try again.";
  if (status === 401 || status === 403) return "The AI service refused the request. The site owner needs to check its settings.";
  if (error instanceof APIConnectionError || (status && status >= 500)) {
    return "The AI service is temporarily unavailable. Please try again in a moment.";
  }
  return "Something went wrong. Please try again in a moment.";
}
