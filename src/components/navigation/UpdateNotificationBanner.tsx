import React from "react";
import { useT } from "@/i18n";
import { ArrowDown, RefreshCw, Sparkles } from "lucide-react";
import "./update-card.css";

// UpdateNotificationBanner
export function UpdateNotificationBanner() {
  const t = useT();
  const [state, setState] = React.useState<{
    kind: "idle" | "checking" | "up_to_date" | "downloading" | "downloaded" | "installing" | "error";
    version?: string;
    percent?: number;
    message?: string;
  }>({
    kind: "idle"
  });
  const [version, setVersion] = React.useState("");
  React.useEffect(() => {
    // Fora do Electron (página aberta direto no navegador, ou preload ainda
    // carregando) não existe ponte: o banner só não escuta atualizações.
    const bridge = window.codeBrainApp;
    if (!bridge?.app || !bridge?.update) return;
    window.codeBrainApp.app.version().then(setVersion).catch(() => { });
    const off1 = window.codeBrainApp.update.onChecking(() => setState({
      kind: "checking"
    }));
    const off2 = window.codeBrainApp.update.onAvailable(({
      version: v2
    }) => setState({
      kind: "downloading",
      version: v2,
      percent: 0
    }));
    const off3 = window.codeBrainApp.update.onProgress(({
      percent
    }) => setState(prev => prev.kind === "downloading" ? {
      ...prev,
      percent: Math.min(100, Math.max(0, percent))
    } : prev));
    const off4 = window.codeBrainApp.update.onDownloaded(({
      version: v2
    }) => setState({
      kind: "downloaded",
      version: v2
    }));
    const off5 = window.codeBrainApp.update.onError(({
      message
    }) => setState({
      kind: "error",
      message
    }));
    const off6 = window.codeBrainApp.update.onNone(() => setState({
      kind: "up_to_date"
    }));
    // onInstalling may not exist if preload hasn't been rebuilt yet
    const off7 = typeof window.codeBrainApp.update.onInstalling === "function"
      ? window.codeBrainApp.update.onInstalling(() =>
        setState(prev =>
          "version" in prev
            ? { kind: "installing", version: prev.version }
            : { kind: "installing", version: "" }
        )
      )
      : () => { };
    return () => {
      off1();
      off2();
      off3();
      off4();
      off5();
      off6();
      off7();
    };
  }, []);
  const versionLabel = version ? `v${version}` : "";
  // Avisa o CSS (padding da barra lateral) sem :has() na página inteira.
  const cardMode = state.kind === "idle" || state.kind === "checking" || state.kind === "up_to_date" ? null
    : state.kind === "downloaded" || state.kind === "error" ? "action" : "plain";
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    if (cardMode) root.setAttribute("data-update-card", cardMode);
    else root.removeAttribute("data-update-card");
    return () => root.removeAttribute("data-update-card");
  }, [cardMode]);
  // O OpenBot não tem faixa de título: o aviso só aparece quando há uma
  // atualização em andamento, como um card no pé da barra lateral.
  if (state.kind === "idle" || state.kind === "checking" || state.kind === "up_to_date") return null;
  const next = "version" in state && state.version ? state.version : "";
  const percent = state.kind === "downloading" ? Math.round(state.percent ?? 0) : state.kind === "error" ? 0 : 100;
  const install = () => {
    setState({ kind: "installing", version: next });
    void window.codeBrainApp.update.install().then((result) => {
      if (!result.ok) setState({ kind: "error", message: result.error ?? t("update.startFailed") });
    });
  };
  const title = state.kind === "error" ? t("update.failedTitle") : t("update.title", { version: next });
  const detail = state.kind === "downloading" ? t("update.progress", { percent })
    : state.kind === "downloaded" ? t("update.readyHint")
    : state.kind === "installing" ? t("update.installingHint")
    : (state.message ?? "").slice(0, 80);
  return (
    <div className="cb-update-card" data-state={state.kind} role="status" aria-live="polite" title={versionLabel ? t("update.current", { version: versionLabel }) : undefined}>
      <span className="cb-update-mark" aria-hidden style={{ "--cb-update-progress": `${percent}%` } as React.CSSProperties}>
        {state.kind === "error" ? <RefreshCw /> : state.kind === "downloaded" ? <Sparkles /> : <ArrowDown />}
      </span>
      <span className="cb-update-copy">
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      {state.kind === "downloaded" && <button type="button" className="cb-update-action" onClick={install}>{t("update.restartShort")}</button>}
      {state.kind === "error" && <button type="button" className="cb-update-action" data-quiet="" onClick={() => void window.codeBrainApp.update.check()}>{t("update.retry")}</button>}
      {state.kind === "downloading" && <span className="cb-update-bar" aria-hidden><i style={{ width: `${Math.max(3, percent)}%` }} /></span>}
    </div>
  );
}
