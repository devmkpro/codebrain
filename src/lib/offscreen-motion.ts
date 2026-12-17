import React from "react";

/*
 * Marca com `data-offscreen` os elementos fora da área visível, para o CSS
 * parar as animações deles. Um único IntersectionObserver para a página toda.
 *
 * Com dezenas de agentes, a maior parte das linhas da sidebar fica fora da
 * tela, mas as animações delas continuavam recalculando estilo e layout a
 * cada frame. As linhas visíveis continuam animadas.
 */
let observer: IntersectionObserver | null = null;

function sharedObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  return observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) entry.target.toggleAttribute("data-offscreen", !entry.isIntersecting);
  }, { rootMargin: "120px 0px" });
}

/** Ref callback: observa o elemento enquanto ele estiver montado. */
export function useOffscreenMotion<T extends Element>(): React.RefCallback<T> {
  return React.useCallback((element: T | null) => {
    const io = sharedObserver();
    if (!io || !element) return;
    io.observe(element);
    return () => {
      io.unobserve(element);
      element.removeAttribute("data-offscreen");
    };
  }, []);
}
