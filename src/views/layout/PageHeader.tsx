/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Origem: packages/ui/src/features/window/PageHeader.tsx, reescrito em React. */
import React from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { obButton } from "./ob";

export interface PageHeaderParent {
  title: string;
  onSelect: () => void;
}

export interface PageHeaderProps {
  title: React.ReactNode;
  headingId?: string;
  hostName?: string;
  onBack?: () => void;
  path?: readonly PageHeaderParent[];
  pathLabel?: string;
  className?: string;
  /** Nível do título. As páginas usam h1; os painéis internos, h2. */
  level?: 1 | 2;
  children?: React.ReactNode;
}

export function PageHeader({
  title,
  headingId,
  hostName,
  onBack,
  path,
  pathLabel,
  className,
  level = 1,
  children,
}: PageHeaderProps) {
  const Heading = level === 1 ? "h1" : "h2";
  const hasPath = path && path.length > 0 ? "" : undefined;
  const identity = (
    <>
      {onBack && (
        <button type="button" className={obButton("ghost", "icon-sm", "page-header-back")} aria-label="Voltar" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
        </button>
      )}
      {path?.map((parent) => (
        <React.Fragment key={parent.title}>
          <button type="button" className={obButton("ghost", "xs", "page-header-parent")} onClick={parent.onSelect}>
            {parent.title}
          </button>
          <ChevronRight className="page-header-separator" aria-hidden="true" />
        </React.Fragment>
      ))}
      <Heading id={headingId} className="page-header-title" tabIndex={-1}>
        {title}
        {hostName && (
          <span className="page-header-host">
            {" "}
            <span aria-hidden="true">/</span> {hostName}
          </span>
        )}
      </Heading>
    </>
  );
  return (
    <header className={className ? `page-header ${className}` : "page-header"}>
      {pathLabel ? (
        <nav className="page-header-identity" aria-label={pathLabel} data-path={hasPath}>
          {identity}
        </nav>
      ) : (
        <div className="page-header-identity" data-path={hasPath}>
          {identity}
        </div>
      )}
      {children}
    </header>
  );
}
