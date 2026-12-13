/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Origem: packages/ui/src/components/SettingsPanel.tsx (SettingsPanel,
   SettingsPanelHeader, SettingsPanelContent), reescrito em React. O CSS é
   src/styles/openbot/settings-panel.css. */
import React from "react";
import "./area-c.css";

export function SettingsBackIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" className="settings-back-icon" fill="none" stroke="currentColor">
      <path d="m12.5 4-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SettingsForwardIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" className="settings-forward-icon" fill="none" stroke="currentColor">
      <path d="m5.5 4 6 6-6 6m5-12 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface SidePanelProps {
  /** Título visível no centro do cabeçalho. */
  title: React.ReactNode;
  /** Nome acessível do painel; por padrão, o título quando for texto. */
  label?: string;
  onClose: () => void;
  closeLabel?: string;
  onBack?: () => void;
  backLabel?: string;
  /** Um botão de ícone no canto esquerdo do cabeçalho, quando não há voltar. */
  leading?: React.ReactNode;
  /** Linha abaixo do cabeçalho: contadores, ações e filtros. */
  toolbar?: React.ReactNode;
  footer?: React.ReactNode;
  /** Largura em px ou CSS. Padrão do OpenBot: 360px. */
  width?: number | string;
  className?: string;
  contentClassName?: string;
  children: React.ReactNode;
}

export function SidePanel({
  title,
  label,
  onClose,
  closeLabel = "Fechar painel",
  onBack,
  backLabel = "Voltar",
  leading,
  toolbar,
  footer,
  width,
  className,
  contentClassName,
  children,
}: SidePanelProps) {
  const style = {
    zIndex: "var(--cb-z-panel)",
    WebkitAppRegion: "no-drag",
    ...(width !== undefined ? { "--settings-panel-width": typeof width === "number" ? `${width}px` : width } : {}),
  } as React.CSSProperties;
  return (
    <aside
      className={className ? `settings-panel cb-side-panel ${className}` : "settings-panel cb-side-panel"}
      aria-label={label ?? (typeof title === "string" ? title : undefined)}
      style={style}
    >
      <header className="settings-panel-header">
        {onBack ? (
          <button type="button" className="settings-panel-nav-button" aria-label={backLabel} onClick={onBack}>
            <SettingsBackIcon />
          </button>
        ) : (
          leading ?? <span />
        )}
        <h2>{title}</h2>
        <button type="button" className="settings-panel-nav-button" aria-label={closeLabel} onClick={onClose}>
          <SettingsForwardIcon />
        </button>
      </header>
      {toolbar && <div className="cb-side-panel-toolbar">{toolbar}</div>}
      <div className={contentClassName ? `settings-panel-content ${contentClassName}` : "settings-panel-content"}>{children}</div>
      {footer && <footer className="cb-side-panel-footer">{footer}</footer>}
    </aside>
  );
}

/** Título de grupo dentro de um painel, como `settings-link-section-title`. */
export function SidePanelSection({ title, aside, children }: { title: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="cb-side-panel-section">
      <div className="cb-side-panel-section-head">
        <h3 className="settings-link-section-title">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}
