/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { cx } from "./utils";

/**
 * Abas deslizantes do OpenBot (packages/ui/src/sliding-tabs.tsx), reescritas
 * em React sem Kobalte.
 *
 * O que faz a aparência: a pílula (`ui-sliding-tabs-pill`) é um elemento
 * absoluto que recebe `width` e `transform` medidos do gatilho selecionado —
 * igual ao `Tabs.Indicator` do original, inclusive o `data-initializing` que
 * suprime a transição na primeira pintura.
 *
 * Os painéis ficam montados e escondidos por CSS (`ui-sliding-tabs-content`),
 * como no OpenBot: trocar de aba não desmonta nada.
 */

export interface SlidingTabItem {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface SlidingTabsProps {
  items: ReadonlyArray<SlidingTabItem>;
  value: string;
  onChange: (value: string) => void;
  /** Nome acessível da barra de abas. */
  label?: string;
  className?: string;
  children?: React.ReactNode;
}

export function SlidingTabs({ items, value, onChange, label, className, children }: SlidingTabsProps): React.ReactElement {
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const pillRef = React.useRef<HTMLDivElement | null>(null);
  const idBase = React.useId();
  const triggerId = (tab: string) => `${idBase}-trigger-${tab}`;
  const panelId = (tab: string) => `${idBase}-panel-${tab}`;

  React.useLayoutEffect(() => {
    const list = listRef.current;
    const pill = pillRef.current;
    if (!list || !pill) return;
    // Procura pelo `data-tab-value` em vez de montar seletor: `CSS.escape`
    // não existe no jsdom, e o valor da aba vem de fora.
    const active = Array.from(list.querySelectorAll<HTMLElement>("[data-tab-value]")).find(
      (element) => element.dataset.tabValue === value,
    );
    if (!active) return;
    pill.style.width = `${active.offsetWidth}px`;
    pill.style.transform = `translateX(${active.offsetLeft}px)`;
    const frame = window.requestAnimationFrame(() => pill.removeAttribute("data-initializing"));
    return () => window.cancelAnimationFrame(frame);
  }, [items, value]);

  const move = (delta: number) => {
    const enabled = items.filter((item) => !item.disabled);
    if (enabled.length === 0) return;
    const current = enabled.findIndex((item) => item.value === value);
    const next = enabled[(current + delta + enabled.length) % enabled.length];
    if (next) onChange(next.value);
  };

  return (
    <>
      <div ref={listRef} role="tablist" aria-label={label} className={cx("ui-sliding-tabs", className)}>
        <div ref={pillRef} className="ui-sliding-tabs-pill" data-initializing="" aria-hidden="true" />
        {items.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={triggerId(item.value)}
            data-tab-value={item.value}
            className="ui-sliding-tabs-trigger"
            aria-selected={item.value === value}
            aria-controls={panelId(item.value)}
            tabIndex={item.value === value ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange(item.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                move(1);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                move(-1);
              }
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      {children}
    </>
  );
}

export interface SlidingTabsContentSlotProps extends React.HTMLAttributes<HTMLDivElement> {
  children?: React.ReactNode;
}

export function SlidingTabsContentSlot({ className, children, ...props }: SlidingTabsContentSlotProps): React.ReactElement {
  return (
    <div {...props} className={cx("ui-sliding-tabs-content-slot", className)}>
      {children}
    </div>
  );
}

export interface SlidingTabsContentProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Aba desta área. */
  value: string;
  /** Aba selecionada agora. */
  active: string;
  children?: React.ReactNode;
}

export function SlidingTabsContent({ value, active, className, children, ...props }: SlidingTabsContentProps): React.ReactElement {
  const selected = value === active;
  return (
    <div
      {...props}
      role="tabpanel"
      className={cx("ui-sliding-tabs-content", className)}
      data-selected={selected ? "" : undefined}
      aria-hidden={selected ? undefined : "true"}
      inert={selected ? undefined : true}
    >
      {children}
    </div>
  );
}
