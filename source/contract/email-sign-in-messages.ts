import { cliApiMessages } from "./cli-api-messages.js";
import { countForm } from "@counterfact-labs/analysis-core/wording";

const rateLimited = "Too many sign-in requests. Try again later.";

// Holds the sentences both sign-in flows share, so browser expiry lives here too.
export const emailSignInMessages = Object.freeze({
  invalid_email: "Enter a valid email address.",
  invalid_code: "Enter the code from your email.",
  wrong_code: "That code didn't work. Try the code from your email again.",
  expired: "That code expired. Request a new sign-in code.",
  too_many_attempts: "Too many incorrect codes. Request a new sign-in code.",
  rate_limited: rateLimited,
  rate_limited_with_cooldown: (seconds: number): string => seconds === 0 ? rateLimited
    : `Too many sign-in requests. Try again in ${seconds} ${countForm(seconds, "second")}.`,
  email_unavailable: "Email sign-in isn't available. Use browser sign-in instead.",
  browser_sign_in_pending: "A browser sign-in is still in progress. Finish it before starting email sign-in.",
  browser_expired: "The sign-in code expired. Run counterfact-labs login to try again.",
  unreachable: cliApiMessages.unreachable,
  invalid_response: cliApiMessages.invalid_response,
  request_failed: cliApiMessages.request_failed,
  cancelled: "Sign-in was cancelled. Run counterfact-labs login to try again.",
  mcp_expired: "The sign-in code expired. Call sign_in to try again.",
  mcp_cancelled: "Sign-in was cancelled. Call sign_in to try again.",
} as const);
