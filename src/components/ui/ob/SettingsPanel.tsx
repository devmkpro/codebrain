/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { cx } from "./utils";
import { useT } from "../../../i18n/runtime";

/**
 * Painel de configurações do OpenBot
 * (packages/ui/src/components/SettingsPanel.tsx + styles/settings-panel.css),
 * reescrito em React.
 *
 * Estrutura do original: `settings-panel` com um `settings-panel-header` de
 * três colunas (voltar · título · fechar) e um `settings-panel-content` que
 * rola. As linhas de configuração são `settings-link` dentro de
 * `settings-link-group`, e os campos são `settings-field`.
 */

export interface SettingsPanelProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title: React.ReactNode;
  /** Mostra a seta de voltar quando há para onde voltar. */
  onBack?: () => void;
  onClose?: () => void;
  backLabel?: string;
  closeLabel?: string;
  /** Largura do painel; o CSS usa 360px por padrão. */
  width?: number;
  contentClassName?: string;
  children?: React.ReactNode;
}

export function SettingsPanel({
  title,
  onBack,
  onClose,
  backLabel,
  closeLabel,
  width,
  className,
  contentClassName,
  children,
  style,
  ...props
}: SettingsPanelProps): React.ReactElement {
  const t = useT();
  const titleId = React.useId();
  return (
    <aside
      {...props}
      className={cx("settings-panel", className)}
      aria-labelledby={titleId}
      style={width === undefined ? style : { ...style, ["--settings-panel-width" as string]: `${width}px` }}
    >
      <header className="settings-panel-header">
        {onBack ? (
          <button type="button" className="settings-panel-nav-button" aria-label={backLabel ?? t("common.back")} onClick={onBack}>
            <ChevronLeft className="settings-back-icon" aria-hidden="true" />
          </button>
        ) : (
          <span />
        )}
        <h2 id={titleId}>{title}</h2>
        {onClose ? (
          <button type="button" className="settings-panel-nav-button" aria-label={closeLabel ?? t("common.close")} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        ) : (
          <span />
        )}
      </header>
      <div className={cx("settings-panel-content", contentClassName)}>{children}</div>
    </aside>
  );
}

export interface SettingsGroupProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  /** Título da seção acima do grupo. */
  title?: React.ReactNode;
  /** Grupo recuado, como as sublistas do OpenBot. */
  inset?: boolean;
}

export function SettingsGroup({ title, inset = false, className, children, ...props }: SettingsGroupProps): React.ReactElement {
  const group = (
    <div {...props} className={cx("settings-link-group", inset && "settings-link-group-inset", className)}>
      {children}
    </div>
  );
  if (!title) return group;
  return (
    <section className="settings-link-section">
      <h3 className="settings-link-section-title">{title}</h3>
      {group}
    </section>
  );
}

export interface SettingsRowProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children" | "value"> {
  label: React.ReactNode;
  /** Ícone à esquerda do rótulo. */
  icon?: React.ReactNode;
  /** Valor atual, à direita. */
  value?: React.ReactNode;
  /** Controle à direita (switch, select) em vez de valor navegável. */
  control?: React.ReactNode;
  /** Mostra a seta de avançar. Padrão: quando há `onClick` e não há `control`. */
  chevron?: boolean;
}

/**
 * Uma linha de configuração. Com `control`, vira um `div` (o controle é quem
 * recebe o clique); sem ele, é um botão navegável com seta, como no OpenBot.
 */
export function SettingsRow({
  label,
  icon,
  value,
  control,
  chevron,
  className,
  onClick,
  ...props
}: SettingsRowProps): React.ReactElement {
  const content = (
    <>
      <span className="settings-link-label">
        {icon ? (
          <span className="settings-link-icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <span className="settings-link-text">{label}</span>
      </span>
      <span className="settings-link-value">
        {value}
        {(chevron ?? (Boolean(onClick) && !control)) ? <ChevronRight className="settings-forward-icon" aria-hidden="true" /> : null}
        {control}
      </span>
    </>
  );

  if (control) {
    return <div className={cx("settings-link", className)}>{content}</div>;
  }

  return (
    <button {...props} type="button" className={cx("settings-link", className)} onClick={onClick}>
      {content}
    </button>
  );
}

export interface SettingsFieldProps extends React.HTMLAttributes<HTMLLabelElement> {
  label: React.ReactNode;
  children?: React.ReactNode;
}

/** Campo de configuração: rótulo acima do controle, como `settings-field`. */
export function SettingsField({ label, className, children, ...props }: SettingsFieldProps): React.ReactElement {
  return (
    <label {...props} className={cx("settings-field", className)}>
      <span>{label}</span>
      {children}
    </label>
  );
}
