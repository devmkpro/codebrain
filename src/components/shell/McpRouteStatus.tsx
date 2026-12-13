import React from "react";
import { Plug } from "lucide-react";
import type { McpStatus } from "../../types/electron";
import { Tooltip } from "../ui/ob/Tooltip";
import { t } from "@/i18n";

const REFRESH_INTERVAL_MS = 15_000;

export function compactMcpRoute(route: string | null): string {
  if (!route) return t("shell.mcp.noRoute");
  if (!/^https?:\/\//i.test(route)) return route;
  try {
    const url = new URL(route);
    return `${url.host}${url.pathname}`;
  } catch {
    return route.replace(/^https?:\/\//, "");
  }
}

export function McpRouteStatus({ variant = "default" }: { variant?: "default" | "rail" } = {}) {
  const [status, setStatus] = React.useState<McpStatus | null>(null);
  const [copied, setCopied] = React.useState(false);

  const refresh = React.useCallback(async () => {
    try {
      const next = await window.codeBrainApp?.mcp?.status?.();
      if (next) setStatus(next);
    } catch {
      setStatus({ active: false, port: null, route: null, toolCount: 0 });
    }
  }, []);

  React.useEffect(() => {
    void refresh();
    const interval = window.setInterval(refresh, REFRESH_INTERVAL_MS);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  const active = status?.active === true;
  const route = status?.route ?? null;
  const routeLabel = compactMcpRoute(route);

  const copyRoute = React.useCallback(async () => {
    if (!route) return;
    try {
      await window.codeBrainApp?.app?.copyToClipboard?.(route);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      setCopied(false);
    }
  }, [route]);

  const stateLabel = status ? (active ? "online" : "offline") : "verificando";
  const dotColor = active ? "var(--openbot-success)" : status ? "var(--openbot-danger)" : "var(--openbot-text-dim)";

  if (variant === "rail") {
    // Trilho de páginas: anel de estado, como o servidor no PageRail do
    // OpenBot. A rota fica no tooltip; o clique copia.
    const state = status ? (active ? t("shell.mcp.online") : t("shell.mcp.offline")) : t("shell.mcp.checking");
    const label = copied ? t("shell.mcp.copied") : route ? t("shell.mcp.detail", { state, route: routeLabel, count: status?.toolCount ?? 0 }) : state;
    return (
      <Tooltip content={label} placement="right">
        <button
          type="button"
          className="ui-button ui-button-variant-ghost window-rail-button cb-mcp-rail"
          aria-label={label}
          data-state={status ? (active ? "online" : "offline") : "checking"}
          onClick={copyRoute}
        >
          <svg className="cb-mcp-ring" viewBox="0 0 36 36" aria-hidden>
            <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="2.5" />
            <circle cx="18" cy="18" r="15" fill="none" stroke={dotColor} strokeWidth="2.5" strokeDasharray={active ? "94.2 94.2" : "24 94.2"} transform="rotate(-90 18 18)" />
          </svg>
          <Plug aria-hidden />
        </button>
      </Tooltip>
    );
  }

  return (
    <div className="flex items-center gap-2" aria-label={t("shell.mcp.label")}>
      <span className={active ? "text-cb-success" : status ? "text-cb-danger" : "text-cb-fg-3"}>
        <span
          className="cb-dot mr-1.5 inline-block"
          style={{
            "--cb-dot-color": active
              ? "var(--cb-success)"
              : status
                ? "var(--cb-danger)"
                : "var(--cb-fg-3)",
          } as React.CSSProperties}
          aria-hidden
        />
        {status ? (active ? t("shell.mcp.online") : t("shell.mcp.offline")) : t("shell.mcp.checking")}
      </span>

      <button
        type="button"
        onClick={copyRoute}
        disabled={!route}
        title={route ? t("shell.mcp.routeTitle", { route, count: status?.toolCount ?? 0 }) : t("shell.mcp.routeMissing")}
        className="max-w-56 truncate rounded-cb-1 px-1 text-cb-fg-2 hover:bg-cb-bg-2 hover:text-cb-fg-0 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-cb-fg-2"
      >
        {copied ? t("shell.mcp.routeCopied") : t("shell.mcp.route", { route: routeLabel })}
      </button>
    </div>
  );
}
