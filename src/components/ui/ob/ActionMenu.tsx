/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { cx, flag } from "./utils";

/**
 * Menu de ações do OpenBot (`ui-action-menu`, em
 * src/styles/openbot/action-menu.css), reescrito em React sem Kobalte.
 *
 * O CSS do OpenBot estiliza pelo papel ARIA — `[role="menuitem"]`,
 * `[role="menuitemcheckbox"]` — e por `ui-menu-label`/`ui-menu-trailing`/
 * `ui-menu-check`, então é essa a marcação aqui. O painel abre em portal,
 * ancorado no gatilho, e fecha no Escape, no clique fora e ao escolher.
 */

export interface ActionMenuItem {
  id: string;
  label: React.ReactNode;
  /** Ícone à esquerda. */
  icon?: React.ReactNode;
  /** Atalho ou contador à direita. */
  trailing?: React.ReactNode;
  /** Pinta o item como destrutivo (`ui-action-menu-danger`). */
  danger?: boolean;
  disabled?: boolean;
  /** Vira `menuitemcheckbox` e mostra o visto. */
  checked?: boolean;
  onSelect?: () => void;
}

export interface ActionMenuProps {
  /** Gatilho; recebe os handlers e o `aria-expanded`. Precisa aceitar `ref`. */
  trigger: React.ReactElement;
  items: ReadonlyArray<ActionMenuItem>;
  label?: string;
  className?: string;
  /** Alinhamento do painel em relação ao gatilho. */
  align?: "start" | "end";
  /** "right-end": ao lado do gatilho, alinhado pela base e abrindo para cima (pé do trilho). */
  placement?: "bottom" | "top" | "right-end";
}

export function ActionMenu({ trigger, items, label, className, align = "start", placement = "bottom" }: ActionMenuProps): React.ReactElement {
  const [rect, setRect] = React.useState<DOMRect | null>(null);
  const [highlighted, setHighlighted] = React.useState(0);
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const menuId = React.useId();
  const open = rect !== null;

  const close = React.useCallback((focusTrigger: boolean) => {
    setRect(null);
    if (focusTrigger) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [close, open]);

  React.useEffect(() => {
    if (open) menuRef.current?.focus({ preventScroll: true });
  }, [open]);

  const toggle = () => {
    if (open) {
      close(true);
      return;
    }
    const element = triggerRef.current;
    if (!element) return;
    setHighlighted(items.findIndex((item) => !item.disabled));
    setRect(element.getBoundingClientRect());
  };

  const move = (delta: number) => {
    if (items.length === 0) return;
    let next = highlighted;
    for (let step = 0; step < items.length; step += 1) {
      next = (next + delta + items.length) % items.length;
      if (!items[next]?.disabled) break;
    }
    setHighlighted(next);
  };

  const choose = (index: number) => {
    const item = items[index];
    if (!item || item.disabled) return;
    close(true);
    item.onSelect?.();
  };

  const triggerProps = trigger.props as Record<string, unknown>;
  const node = React.cloneElement(trigger as React.ReactElement<Record<string, unknown>>, {
    ref: (element: HTMLElement | null) => {
      triggerRef.current = element;
    },
    "aria-haspopup": "menu",
    "aria-expanded": open,
    "aria-controls": open ? menuId : undefined,
    onClick: (event: React.MouseEvent) => {
      (triggerProps.onClick as ((event: React.MouseEvent) => void) | undefined)?.(event);
      toggle();
    },
  } as Record<string, unknown>);

  return (
    <>
      {node}
      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              className="ob-floating-anchor"
              data-interactive=""
              style={
                placement === "right-end"
                  ? { left: `${rect.right + 8}px`, top: `${rect.bottom}px`, transform: "translateY(-100%)" }
                  : placement === "top"
                  ? { left: `${rect.left}px`, top: `${rect.top - 4}px`, transform: "translateY(-100%)" }
                  : align === "end"
                  ? { left: `${rect.right}px`, top: `${rect.bottom + 4}px`, transform: "translateX(-100%)" }
                  : { left: `${rect.left}px`, top: `${rect.bottom + 4}px` }
              }
            >
              <div
                ref={menuRef}
                id={menuId}
                role="menu"
                tabIndex={-1}
                aria-label={label}
                className={cx("ui-action-menu", className)}
                data-expanded=""
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    move(1);
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    move(-1);
                  } else if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    choose(highlighted);
                  } else if (event.key === "Escape" || event.key === "Tab") {
                    event.preventDefault();
                    close(true);
                  }
                }}
              >
                {items.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                    className={cx(item.danger && "ui-action-menu-danger")}
                    data-highlighted={flag(index === highlighted)}
                    data-disabled={flag(item.disabled)}
                    aria-checked={item.checked}
                    aria-disabled={item.disabled ? "true" : undefined}
                    disabled={item.disabled}
                    onMouseEnter={() => {
                      if (!item.disabled) setHighlighted(index);
                    }}
                    onClick={() => choose(index)}
                  >
                    {/* O CSS do OpenBot estiliza o ícone como `svg` filho
                        direto do item, e o texto como `span` simples:
                        `ui-menu-label` é o título de seção, não o do item. */}
                    {item.icon ?? null}
                    {item.checked !== undefined ? (
                      <span className="ui-menu-check" data-checked={flag(item.checked)} aria-hidden="true">
                        {item.checked ? <Check /> : null}
                      </span>
                    ) : null}
                    <span>{item.label}</span>
                    {item.trailing ? <span className="ui-menu-trailing">{item.trailing}</span> : null}
                  </button>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
