/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { CircleCheck, CircleX, Info, TriangleAlert, X } from "lucide-react";
import { Spinner } from "./Button";
import { cx } from "./utils";
import { useT } from "../../../i18n/runtime";

/**
 * Toasts do OpenBot (packages/ui/src/toast.tsx), reescritos em React.
 *
 * O OpenBot usa o sonner por baixo; o CSS portado estiliza pela marcação dele
 * (`[data-sonner-toast]`, `[data-content]`, `[data-title]`,
 * `[data-description]`, `[data-icon]`, `[data-close-button]`,
 * `[data-type]`). Aqui a fila é própria, mas a marcação é a mesma, então a
 * aparência é a do OpenBot sem trazer o sonner como dependência.
 *
 * O posicionamento da pilha (que no OpenBot vem do sonner) está em
 * src/styles/ob-react.css, sob `.ui-toaster[data-ob-toaster]`.
 */

export type ToastType = "default" | "success" | "info" | "warning" | "error" | "loading";

export interface ToastOptions {
  id?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  type?: ToastType;
  /** Milissegundos até sair. `0` ou `loading` ficam até serem fechados. */
  duration?: number;
  action?: { label: React.ReactNode; onClick: () => void };
}

interface ToastEntry extends ToastOptions {
  id: string;
}

export interface ToastApi {
  toast: (options: ToastOptions) => string;
  dismiss: (id: string) => void;
}

const ToastContext = React.createContext<ToastApi | null>(null);

const ICONS: Record<Exclude<ToastType, "default" | "loading">, React.ReactNode> = {
  success: <CircleCheck />,
  info: <Info />,
  warning: <TriangleAlert />,
  error: <CircleX />,
};

export interface ToastProviderProps {
  children?: React.ReactNode;
  /** Duração padrão. */
  duration?: number;
  closeButton?: boolean;
  closeLabel?: string;
}

export function ToastProvider({
  children,
  duration = 5_000,
  closeButton = true,
  closeLabel,
}: ToastProviderProps): React.ReactElement {
  const [entries, setEntries] = React.useState<ToastEntry[]>([]);
  const timers = React.useRef(new Map<string, number>());
  const sequence = React.useRef(0);

  const dismiss = React.useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(id);
    setEntries((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const toast = React.useCallback(
    (options: ToastOptions) => {
      sequence.current += 1;
      const id = options.id ?? `ob-toast-${sequence.current}`;
      setEntries((current) => [...current.filter((entry) => entry.id !== id), { ...options, id }]);
      const life = options.duration ?? (options.type === "loading" ? 0 : duration);
      if (life > 0) {
        timers.current.set(
          id,
          window.setTimeout(() => dismiss(id), life),
        );
      }
      return id;
    },
    [dismiss, duration],
  );

  React.useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const api = React.useMemo<ToastApi>(() => ({ toast, dismiss }), [dismiss, toast]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <Toaster entries={entries} onDismiss={dismiss} closeButton={closeButton} closeLabel={closeLabel} />
    </ToastContext.Provider>
  );
}

/** Lança toasts de dentro da árvore do `ToastProvider`. */
export function useToast(): ToastApi {
  const api = React.useContext(ToastContext);
  if (!api) throw new Error("useToast precisa de um <ToastProvider> acima na árvore.");
  return api;
}

export interface ToasterProps {
  entries: ReadonlyArray<ToastEntry>;
  onDismiss: (id: string) => void;
  closeButton?: boolean;
  closeLabel?: string;
  className?: string;
}

/** A pilha visível. Exportada para quem já tem a própria fila de avisos. */
export function Toaster({
  entries,
  onDismiss,
  closeButton = true,
  closeLabel,
  className,
}: ToasterProps): React.ReactElement {
  const t = useT();
  const close = closeLabel ?? t("common.close");
  return (
    <section
      className={cx("ui-toaster", closeButton && "ui-toaster-closeable", className)}
      data-ob-toaster=""
      data-sonner-toaster=""
      data-sonner-theme="dark"
      aria-live="polite"
      aria-label={t("ui.toast.region")}
    >
      {entries.map((entry) => {
        const type = entry.type ?? "default";
        return (
          <div
            key={entry.id}
            data-sonner-toast=""
            data-styled="true"
            data-type={type}
            role={type === "error" ? "alert" : "status"}
          >
            {type === "loading" ? (
              <span data-icon="">
                <Spinner size="sm" className="ui-toast-loading-icon" />
              </span>
            ) : type === "default" ? null : (
              <span data-icon="" className="ui-toast-icon" aria-hidden="true">
                {ICONS[type]}
              </span>
            )}
            <div data-content="">
              <div data-title="">{entry.title}</div>
              {entry.description ? <div data-description="">{entry.description}</div> : null}
            </div>
            {entry.action ? (
              <button
                type="button"
                data-button=""
                data-action=""
                onClick={() => {
                  entry.action?.onClick();
                  onDismiss(entry.id);
                }}
              >
                {entry.action.label}
              </button>
            ) : null}
            {closeButton ? (
              <button type="button" data-close-button="" aria-label={close} onClick={() => onDismiss(entry.id)}>
                <X aria-hidden="true" />
              </button>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
