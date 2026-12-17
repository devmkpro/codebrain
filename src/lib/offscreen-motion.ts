import React from "react";

/*
 * Marca com `data-onscreen` os elementos na área visível; o CSS só anima esses.
 * Um único IntersectionObserver para a página toda.
 *
 * Com dezenas de agentes, a maior parte das linhas da sidebar fica fora da
 * tela, mas as animações delas continuavam recalculando estilo e layout a
 * cada frame. As linhas visíveis continuam animadas.
 *
 * O padrão é parado: uma linha que nasce fora da tela não chega a animar.
 * Marcar só depois (data-offscreen) não bastava, porque o content-visibility
 * já pulava a linha e as animações dela seguiam rodando sem receber o estilo novo.
 */
let observer: IntersectionObserver | null = null;

function sharedObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  return observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) entry.target.toggleAttribute("data-onscreen", entry.isIntersecting);
  }, { rootMargin: "32px 0px" });
}

/** Ref callback: observa o elemento enquanto ele estiver montado. */
// Sem IntersectionObserver (testes), tudo conta como visível.
export function useOffscreenMotion<T extends Element>(): React.RefCallback<T> {
  return React.useCallback((element: T | null) => {
    const io = sharedObserver();
    if (!element) return;
    if (!io) { element.setAttribute("data-onscreen", ""); return; }
    io.observe(element);
    return () => {
      io.unobserve(element);
      element.removeAttribute("data-onscreen");
    };
  }, []);
}
