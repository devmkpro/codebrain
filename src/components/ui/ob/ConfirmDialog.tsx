/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { cx } from "./utils";
import { useT } from "../../../i18n/runtime";

/**
 * Diálogo de confirmação do OpenBot (packages/ui/src/confirm-dialog.tsx),
 * reescrito em React. Mesma marcação, mesmas classes, mesmo tom padrão
 * (`destructive`), e o foco inicial continua no botão de confirmar.
 *
 * Os ícones vêm do lucide-react, equivalentes aos `lucide-solid` do original.
 */

export type ConfirmDialogTone = "destructive" | "default";

export interface ConfirmDialogProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  media?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: ConfirmDialogTone;
  confirmLabel: React.ReactNode;
  /** Falta algo para confirmar, como um nome em branco. */
  confirmDisabled?: boolean;
  cancelLabel?: React.ReactNode;
  secondaryLabel?: React.ReactNode;
  onSecondary?: () => void;
  pendingLabel?: string;
  pending?: boolean;
  /** Deixa cancelar enquanto a confirmação está em curso. */
  dismissWhilePending?: boolean;
  hideCancel?: boolean;
  error?: React.ReactNode;
  className?: string;
}

export function ConfirmDialog({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  children,
  media,
  icon,
  tone = "destructive",
  confirmLabel,
  confirmDisabled = false,
  cancelLabel,
  secondaryLabel,
  onSecondary,
  pendingLabel,
  pending = false,
  dismissWhilePending = false,
  hideCancel = false,
  error,
  className,
}: ConfirmDialogProps): React.ReactElement | null {
  const t = useT();
  const [running, setRunning] = React.useState(false);
  const titleId = React.useId();
  const descriptionId = React.useId();
  const busy = pending || running;
  const cancelDisabled = busy && !dismissWhilePending;

  async function confirm(): Promise<void> {
    if (busy || confirmDisabled) return;
    const result = onConfirm();
    if (!result) return;
    setRunning(true);
    try {
      await result;
    } finally {
      setRunning(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!cancelDisabled) onCancel();
      }}
      role="alertdialog"
      labelledBy={titleId}
      describedBy={description ? descriptionId : undefined}
      overlayClassName="ui-confirm-dialog-overlay"
      className={cx("ui-confirm-dialog", className)}
      contentProps={{ "data-tone": tone }}
    >
      <div className="ui-confirm-dialog-main">
        {media ? (
          <div className="ui-confirm-dialog-media">{media}</div>
        ) : (
          <span className="ui-confirm-dialog-icon" aria-hidden="true">
            {icon ?? (tone === "destructive" ? <Trash2 /> : <ShieldCheck />)}
          </span>
        )}
        <div className="ui-confirm-dialog-content">
          <h2 id={titleId} className="ui-confirm-dialog-title">
            {title}
          </h2>
          {description ? (
            <p id={descriptionId} className="ui-confirm-dialog-description">
              {description}
            </p>
          ) : null}
          {children ? <div className="ui-confirm-dialog-body">{children}</div> : null}
          {error ? (
            <div className="ui-alert ui-confirm-dialog-error" role="alert" data-tone="danger">
              <span className="ui-alert-icon" aria-hidden="true">
                <TriangleAlert />
              </span>
              <div className="ui-alert-content">
                <p className="ui-alert-description">{error}</p>
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <footer className="ui-confirm-dialog-actions">
        {hideCancel ? null : (
          <Button variant="ghost" disabled={cancelDisabled} onClick={() => onCancel()}>
            {cancelLabel ?? t("common.cancel")}
          </Button>
        )}
        {onSecondary ? (
          <Button variant="outline" disabled={busy} onClick={() => onSecondary()}>
            {secondaryLabel}
          </Button>
        ) : null}
        <Button
          variant={tone === "destructive" ? "destructive" : "default"}
          className="ui-confirm-dialog-confirm"
          disabled={confirmDisabled}
          loading={busy}
          loadingLabel={pendingLabel}
          onClick={() => void confirm()}
        >
          {tone === "destructive" && !busy ? <Trash2 aria-hidden="true" /> : null}
          {confirmLabel}
        </Button>
      </footer>
    </Dialog>
  );
}
