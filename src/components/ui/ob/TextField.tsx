/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { cx, flag } from "./utils";

/**
 * Campos de formulário do OpenBot (packages/ui/src/form.tsx), reescritos em
 * React: `Field` embrulha rótulo, descrição e erro, e passa por contexto o id
 * do controle, o `aria-describedby` e o estado inválido para o `Input`, o
 * `Textarea` e o `NativeSelect` de dentro.
 *
 * Classes iguais às do original: `ui-field`, `ui-label`, `ui-input`,
 * `ui-textarea`, `ui-field-description`, `ui-field-error`.
 */

export type ControlSize = "sm" | "md" | "lg";

interface FieldContextValue {
  controlId: string;
  describedBy?: string;
  invalid: boolean;
  required: boolean;
}

const FieldContext = React.createContext<FieldContextValue | null>(null);

export interface FieldProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  label: React.ReactNode;
  description?: React.ReactNode;
  error?: React.ReactNode;
  required?: boolean;
  /** Id do controle, quando ele vem de fora. */
  htmlFor?: string;
}

export function Field({
  label,
  description,
  error,
  required = false,
  htmlFor,
  className,
  children,
  ...props
}: FieldProps): React.ReactElement {
  const generated = React.useId();
  const descriptionId = `${generated}-description`;
  const errorId = `${generated}-error`;
  const value: FieldContextValue = {
    controlId: htmlFor ?? `${generated}-control`,
    describedBy: error ? errorId : description ? descriptionId : undefined,
    invalid: Boolean(error),
    required,
  };

  return (
    <FieldContext.Provider value={value}>
      <div {...props} className={cx("ui-field", className)} data-invalid={flag(Boolean(error))}>
        <Label>
          {label}
          {required ? (
            <span className="ui-field-required" aria-hidden="true">
              *
            </span>
          ) : null}
        </Label>
        {children}
        {description ? (
          <div id={descriptionId} className="ui-field-description">
            {description}
          </div>
        ) : null}
        {error ? (
          <div id={errorId} className="ui-field-error" role="alert">
            {error}
          </div>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}

export function Label({ className, htmlFor, children, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>): React.ReactElement {
  const field = React.useContext(FieldContext);
  return (
    <label {...props} className={cx("ui-label", className)} htmlFor={htmlFor ?? field?.controlId}>
      {children}
    </label>
  );
}

function describedBy(own: string | undefined, field: FieldContextValue | null): string | undefined {
  return [own, field?.describedBy].filter(Boolean).join(" ") || undefined;
}

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> {
  size?: ControlSize;
  invalid?: boolean;
  /** Atalho para `onChange` quando só o texto importa. */
  onValueChange?: (value: string) => void;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { size = "md", invalid, className, id, required, onChange, onValueChange, spellCheck = false, ...props },
  ref,
) {
  const field = React.useContext(FieldContext);
  return (
    <input
      {...props}
      ref={ref}
      // Campos de uma linha no Codebrain são nomes, caminhos, modelos e
      // comandos: o corretor só sublinharia palavras técnicas. Texto longo
      // (Textarea) mantém o corretor do navegador.
      spellCheck={spellCheck}
      className={cx("ui-input", className)}
      data-size={size}
      id={id ?? field?.controlId}
      aria-describedby={describedBy(props["aria-describedby"], field)}
      aria-invalid={invalid || field?.invalid ? "true" : undefined}
      required={required ?? field?.required}
      onChange={(event) => {
        onValueChange?.(event.currentTarget.value);
        onChange?.(event);
      }}
    />
  );
});

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  size?: ControlSize;
  invalid?: boolean;
  onValueChange?: (value: string) => void;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { size = "md", invalid, className, id, required, onChange, onValueChange, ...props },
  ref,
) {
  const field = React.useContext(FieldContext);
  return (
    <textarea
      {...props}
      ref={ref}
      className={cx("ui-textarea", className)}
      data-size={size}
      id={id ?? field?.controlId}
      aria-describedby={describedBy(props["aria-describedby"], field)}
      aria-invalid={invalid || field?.invalid ? "true" : undefined}
      required={required ?? field?.required}
      onChange={(event) => {
        onValueChange?.(event.currentTarget.value);
        onChange?.(event);
      }}
    />
  );
});

export interface NativeSelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size"> {
  size?: ControlSize;
  invalid?: boolean;
}

export const NativeSelect = React.forwardRef<HTMLSelectElement, NativeSelectProps>(function NativeSelect(
  { size = "md", invalid, className, id, required, ...props },
  ref,
) {
  const field = React.useContext(FieldContext);
  return (
    <select
      {...props}
      ref={ref}
      className={cx("ui-native-select", className)}
      data-size={size}
      id={id ?? field?.controlId}
      aria-describedby={describedBy(props["aria-describedby"], field)}
      aria-invalid={invalid || field?.invalid ? "true" : undefined}
      required={required ?? field?.required}
    />
  );
});

export interface TextFieldProps extends Omit<FieldProps, "children"> {
  /** Props do `<input>`; use `Field` + `Textarea` para texto longo. */
  input?: InputProps;
}

/** Atalho para o par rótulo + input, que é o caso mais comum. */
export function TextField({ input, ...field }: TextFieldProps): React.ReactElement {
  return (
    <Field {...field}>
      <Input {...input} />
    </Field>
  );
}
