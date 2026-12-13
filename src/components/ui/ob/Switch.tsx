/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { cx, flag } from "./utils";

/**
 * Switch do OpenBot (packages/ui/src/switch.tsx), reescrito em React.
 *
 * Mantido: a marcação (`ui-switch` > `ui-switch-input` + `ui-switch-control` >
 * `ui-switch-thumb`), os `data-checked`/`data-disabled`/`data-invalid` que o
 * CSS lê, e o `--ui-switch-position` que move o polegar.
 *
 * Fora: a mola em requestAnimationFrame e o arrasto do polegar. O estado aqui
 * é 0 ou 1 e a transição é do CSS (ver src/styles/ob-react.css); o clique é o
 * do próprio checkbox, então teclado e leitor de tela continuam iguais.
 */

export type SwitchSize = "sm" | "default";

export interface SwitchProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size" | "type" | "checked" | "defaultChecked"> {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  size?: SwitchSize;
  invalid?: boolean;
  className?: string;
  /** Classe do elemento externo, quando o `className` já foi gasto no input. */
  rootClassName?: string;
}

export const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(function Switch(
  {
    checked,
    defaultChecked = false,
    onCheckedChange,
    onChange,
    size = "default",
    invalid = false,
    disabled,
    className,
    rootClassName,
    ...props
  },
  ref,
) {
  const [internal, setInternal] = React.useState(defaultChecked);
  const isControlled = checked !== undefined;
  const on = isControlled ? checked : internal;
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  React.useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);

  return (
    <div
      className={cx("ui-switch", rootClassName ?? className)}
      data-slot="switch"
      data-size={size}
      data-checked={flag(on)}
      data-disabled={flag(disabled)}
      data-invalid={flag(invalid)}
    >
      <input
        {...props}
        ref={inputRef}
        type="checkbox"
        role="switch"
        className="ui-switch-input"
        data-slot="switch-input"
        checked={on}
        disabled={disabled}
        aria-invalid={invalid ? "true" : undefined}
        onChange={(event) => {
          if (!isControlled) setInternal(event.currentTarget.checked);
          onCheckedChange?.(event.currentTarget.checked);
          onChange?.(event);
        }}
      />
      {/* O input fica fora de tela (`ui-switch-input`): o trilho é a área
          clicável e repassa o clique, como o Control do Kobalte faz. */}
      <span
        className="ui-switch-control"
        data-slot="switch-control"
        aria-hidden="true"
        onClick={() => {
          if (disabled) return;
          inputRef.current?.click();
        }}
      >
        <span
          className="ui-switch-thumb"
          data-slot="switch-thumb"
          data-checked={flag(on)}
          style={{ ["--ui-switch-position" as string]: on ? "1" : "0" }}
        />
      </span>
    </div>
  );
});

export interface SwitchFieldProps extends Omit<SwitchProps, "id" | "className" | "rootClassName"> {
  id?: string;
  label: React.ReactNode;
  description?: React.ReactNode;
  className?: string;
  switchClassName?: string;
}

export function SwitchField({
  id,
  label,
  description,
  className,
  switchClassName,
  ...props
}: SwitchFieldProps): React.ReactElement {
  const generated = React.useId();
  const switchId = id ?? `switch-field-${generated}`;
  const descriptionId = `${switchId}-description`;

  return (
    <div className={cx("ui-switch-field", className)}>
      <span className="ui-switch-copy">
        <label className="ui-switch-label" htmlFor={switchId}>
          {label}
        </label>
        {description ? (
          <span id={descriptionId} className="ui-switch-description">
            {description}
          </span>
        ) : null}
      </span>
      <Switch
        {...props}
        id={switchId}
        rootClassName={switchClassName}
        aria-describedby={description ? descriptionId : undefined}
      />
    </div>
  );
}
