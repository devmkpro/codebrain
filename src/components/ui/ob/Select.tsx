/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { createPortal } from "react-dom";
import { Check, ChevronsUpDown } from "lucide-react";
import { cx, flag } from "./utils";

/**
 * Select do OpenBot (packages/ui/src/select.tsx), reescrito em React sem
 * Kobalte: gatilho + listbox em portal, com as mesmas classes
 * (`ui-select`, `ui-select-trigger`, `ui-select-value`,
 * `ui-select-trigger-icon`, `ui-select-content`, `ui-select-listbox`,
 * `ui-select-item`, `ui-select-item-label`, `ui-select-item-indicator`) e os
 * mesmos `data-highlighted`/`data-selected`/`data-disabled` que o CSS lê.
 *
 * O teclado segue o padrão ARIA de listbox: setas movem, Enter/Espaço
 * escolhem, Escape fecha e devolve o foco ao gatilho.
 */

export interface SelectOption<T> {
  value: T;
  label: React.ReactNode;
  /** Texto usado como chave e rótulo acessível quando `label` não é texto. */
  textValue?: string;
  disabled?: boolean;
  /**
   * Por que a opção está desligada ("Não instalado", "Entre para usar").
   * Regra do produto: opção desligada sempre diz o motivo.
   */
  reason?: string;
}

export interface SelectProps<T> {
  options: ReadonlyArray<SelectOption<T>>;
  value: T | null;
  onChange: (value: T) => void;
  placeholder?: React.ReactNode;
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
  contentClassName?: string;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /** Rodapé fixo do painel, como o `footer` do original. */
  footer?: React.ReactNode;
}

const optionKey = <T,>(option: SelectOption<T>, index: number): string =>
  option.textValue ?? (typeof option.value === "string" || typeof option.value === "number" ? String(option.value) : String(index));

export function Select<T>({
  options,
  value,
  onChange,
  placeholder,
  size = "md",
  disabled = false,
  className,
  contentClassName,
  id,
  footer,
  ...aria
}: SelectProps<T>): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const [rect, setRect] = React.useState<DOMRect | null>(null);
  /** Dentro de um diálogo, a lista precisa ficar acima da camada dele. */
  const [layer, setLayer] = React.useState<number | undefined>(undefined);
  const [above, setAbove] = React.useState(false);
  const anchorRef = React.useRef<HTMLDivElement | null>(null);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const [highlighted, setHighlighted] = React.useState(selectedIndex < 0 ? 0 : selectedIndex);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const listRef = React.useRef<HTMLUListElement | null>(null);
  const listboxId = React.useId();

  const close = React.useCallback((focusTrigger: boolean) => {
    setOpen(false);
    setRect(null);
    if (focusTrigger) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const show = () => {
    if (disabled) return;
    const element = triggerRef.current;
    if (!element) return;
    const overlay = element.closest(".ui-dialog-overlay");
    const overlayLayer = overlay ? Number.parseInt(getComputedStyle(overlay).zIndex, 10) : Number.NaN;
    setLayer(Number.isFinite(overlayLayer) ? overlayLayer + 1 : undefined);
    setAbove(false);
    setRect(element.getBoundingClientRect());
    setHighlighted(selectedIndex < 0 ? 0 : selectedIndex);
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (listRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [close, open]);

  React.useLayoutEffect(() => {
    if (!open || !rect) return;
    // Sem espaço embaixo, abre para cima quando lá cabe mais.
    const height = anchorRef.current?.offsetHeight ?? 0;
    const below = window.innerHeight - rect.bottom - 4;
    setAbove(height > below && rect.top > below);
  }, [open, rect]);

  React.useEffect(() => {
    if (open) listRef.current?.focus({ preventScroll: true });
  }, [open]);

  const move = (delta: number) => {
    if (options.length === 0) return;
    let next = highlighted;
    for (let step = 0; step < options.length; step += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next]?.disabled) break;
    }
    setHighlighted(next);
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange(option.value);
    close(true);
  };

  const selected = selectedIndex < 0 ? null : options[selectedIndex];

  return (
    <>
      <div className="ui-select">
        <button
          ref={triggerRef}
          type="button"
          id={id}
          className={cx("ui-select-trigger", className)}
          data-size={size}
          data-slot="select-trigger"
          data-expanded={flag(open)}
          data-disabled={flag(disabled)}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-label={aria["aria-label"]}
          aria-labelledby={aria["aria-labelledby"]}
          onClick={() => (open ? close(true) : show())}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            show();
          }}
        >
          <span className="ui-select-value" data-slot="select-value">
            {selected ? selected.label : placeholder}
          </span>
          <span className="ui-select-trigger-icon">
            <ChevronsUpDown aria-hidden="true" />
          </span>
        </button>
      </div>
      {open && rect && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={anchorRef}
              className="ob-floating-anchor"
              data-interactive=""
              style={{
                left: `${rect.left}px`,
                ...(above ? { bottom: `${window.innerHeight - rect.top + 4}px` } : { top: `${rect.bottom + 4}px` }),
                minWidth: `${rect.width}px`,
                zIndex: layer,
              }}
            >
              <div className={cx("ui-select-content", contentClassName)} data-slot="select-content">
                <ul
                  ref={listRef}
                  id={listboxId}
                  role="listbox"
                  tabIndex={-1}
                  className="ui-select-listbox"
                  aria-label={aria["aria-label"]}
                  aria-labelledby={aria["aria-labelledby"]}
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
                      // Esc fecha só a lista, não o diálogo em volta.
                      event.stopPropagation();
                      close(true);
                    }
                  }}
                >
                  {options.map((option, index) => (
                    <li
                      key={optionKey(option, index)}
                      role="option"
                      className="ui-select-item"
                      data-slot="select-item"
                      data-highlighted={flag(index === highlighted)}
                      data-selected={flag(index === selectedIndex)}
                      data-disabled={flag(option.disabled)}
                      aria-selected={index === selectedIndex}
                      aria-disabled={option.disabled ? "true" : undefined}
                      onMouseEnter={() => {
                        if (!option.disabled) setHighlighted(index);
                      }}
                      onClick={() => choose(index)}
                    >
                      <span className="ui-select-item-label">
                        {option.label}
                        {option.disabled && option.reason ? (
                          <span className="ob-select-item-reason">{option.reason}</span>
                        ) : null}
                      </span>
                      {index === selectedIndex ? (
                        <span className="ui-select-item-indicator">
                          <Check aria-hidden="true" />
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {footer ? <div className="ui-select-footer">{footer}</div> : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
