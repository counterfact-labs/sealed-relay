import { CLI_VERSION } from "./cli-version.js";

export const cliApiMessages = Object.freeze({
  unreachable: "Can't reach Counterfact. Try again shortly.",
  invalid_response: "Counterfact returned an invalid response. Try again shortly.",
  request_failed: "The request could not be completed. Try again shortly.",
  unreadable_sign_in: "Your saved sign-in can't be read. Sign in again.",
  unreadable_sign_in_terminal: `Your saved sign-in can't be read. Sign in again with npx -y @counterfact-labs/cli@${CLI_VERSION} login.`,
  unauthorized: "Not signed in. Run counterfact-labs login.",
  invalid_console_url: "COUNTERFACT_URL must be an HTTP or HTTPS address without credentials or query fields.",
} as const);
