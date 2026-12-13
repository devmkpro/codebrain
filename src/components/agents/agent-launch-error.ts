import { t } from "../../i18n";

/** Never display or log raw process errors: they can contain credentials or paths. */
export function agentLaunchError(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (message === "Unable to access protected environment variables.") return t("agents.launch.protectedEnv");
  if (/^Model "[^"\r\n]{1,200}" is not in the [a-z0-9_-]+ catalog\. Refresh its models and select again\.$/i.test(message)) return t("agents.launch.modelUnavailable");
  if (/^Provider "[^"\r\n]{1,200}" belongs to [a-z0-9_-]+, not [a-z0-9_-]+\. Select a provider for [a-z0-9_-]+\.$/i.test(message)) return t("agents.launch.providerMismatch");
  return t("agents.launch.failed");
}
