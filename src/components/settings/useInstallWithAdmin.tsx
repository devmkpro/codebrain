/* Instala um CLI ou ferramenta e, quando o Windows exige administrador, pede a
   confirmação antes de tentar com o UAC. O main nunca eleva sem esse "sim". */
import React from "react";
import { ShieldAlert } from "lucide-react";
import { useT } from "../../i18n";
import { ConfirmDialog } from "../ui/ob";
import type { CliInstallResult } from "../../types/electron";

export type InstallRunner = (options: { elevated?: boolean }) => Promise<CliInstallResult | undefined>;

export interface InstallWithAdmin {
  /** Roda a instalação por usuário; devolve true quando instalou. */
  install: (name: string, run: InstallRunner) => Promise<boolean>;
  busy: boolean;
  error: string | null;
  notice: string | null;
  /** Coloque na árvore uma vez: é o diálogo de confirmação. */
  dialog: React.ReactNode;
}

export function useInstallWithAdmin(onInstalled?: () => void): InstallWithAdmin {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<{ name: string; run: InstallRunner; resolve: (ok: boolean) => void } | null>(null);
  const [elevating, setElevating] = React.useState(false);

  const install = React.useCallback(async (name: string, run: InstallRunner) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await run({});
      if (result?.ok) { onInstalled?.(); return true; }
      if (result?.needsAdmin) {
        // A promessa só termina quando o usuário responde ao diálogo.
        return await new Promise<boolean>((resolve) => setPending({ name, run, resolve }));
      }
      setError(result?.error || t("settings.cli.installFailed"));
      return false;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("settings.cli.installFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }, [onInstalled, t]);

  const cancel = () => {
    if (!pending) return;
    setError(t("installer.error.elevationDeclined", { name: pending.name }));
    pending.resolve(false);
    setPending(null);
  };

  const confirm = async () => {
    if (!pending) return;
    setElevating(true);
    try {
      const result = await pending.run({ elevated: true });
      if (result?.ok) {
        setNotice(t("installer.admin.installedElevated", { name: pending.name }));
        onInstalled?.();
        pending.resolve(true);
      } else {
        setError(result?.error || t("settings.cli.installFailed"));
        pending.resolve(false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("settings.cli.installFailed"));
      pending.resolve(false);
    } finally {
      setElevating(false);
      setPending(null);
    }
  };

  const dialog = (
    <ConfirmDialog
      open={pending !== null}
      title={t("installer.admin.title")}
      description={pending ? t("installer.admin.body", { name: pending.name }) : undefined}
      icon={<ShieldAlert aria-hidden="true" />}
      confirmLabel={t("installer.admin.confirm")}
      pending={elevating}
      pendingLabel={t("settings.cli.installing")}
      onCancel={cancel}
      onConfirm={confirm}
    />
  );

  return { install, busy: busy || elevating, error, notice, dialog };
}
