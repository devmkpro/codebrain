import React from "react";

/** Copia pelo processo principal; no navegador comum (vitrine), pela API da página. */
export async function copyText(text: string): Promise<boolean> {
  try {
    const bridge = (window as any).codeBrainApp?.app?.copyToClipboard;
    if (typeof bridge === "function") {
      const result = await bridge(text);
      return result !== false && result?.ok !== false;
    }
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** "Copiado" por um instante depois de copiar. */
export function useCopied(): [boolean, (text: string) => Promise<boolean>] {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = React.useCallback(async (text: string) => {
    const ok = await copyText(text);
    setCopied(ok);
    window.clearTimeout(timer.current);
    if (ok) timer.current = window.setTimeout(() => setCopied(false), 1_500);
    return ok;
  }, []);
  return [copied, copy];
}
