// UI text for the error codes the server reports from the model provider.
import { t, type MessageKey } from "./i18n";

const KEYS: Record<string, MessageKey> = {
  unreachable: "provider.unreachable",
  timeout: "provider.timeout",
  authentication_failed: "provider.authentication_failed",
  oauth_org_not_allowed: "provider.oauth_org_not_allowed",
  account_on_hold: "provider.account_on_hold",
  verification_required: "provider.verification_required",
  billing_error: "provider.billing_error",
  model_not_found: "provider.model_not_found",
  invalid_request: "provider.invalid_request",
  cloud_credential_error: "provider.cloud_credential_error",
  rate_limit: "provider.rate_limit",
  overloaded: "provider.overloaded",
  server_error: "provider.server_error",
  error_max_turns: "provider.error_max_turns",
  error_during_execution: "provider.error_during_execution",
};

export function providerErrorText(code: string | undefined): string {
  if (!code) return t("provider.unknown");
  const key = KEYS[code];
  return key ? t(key) : code;
}
