import React from "react";
import { useT } from "../../i18n";
import { DENSITIES, useShellStore } from "../../stores/shell-store";
import "./density-picker.css";

/** Escolha da densidade com uma miniatura de como a tela fica. */
export function DensityPicker({ className }: { className?: string }): React.ReactElement {
  const t = useT();
  const density = useShellStore((state) => state.density);
  const setDensity = useShellStore((state) => state.setDensity);
  return (
    <div className={className ? `cb-density ${className}` : "cb-density"} role="group" aria-label={t("shell.density.label")}>
      {DENSITIES.map((value) => (
        <button key={value} type="button" data-value={value} aria-pressed={density === value} onClick={() => setDensity(value)}>
          <span className="cb-density-mini" aria-hidden>{Array.from({ length: value === "compact" ? 5 : value === "normal" ? 3 : 2 }, (_, row) => <i key={row} />)}</span>
          <span className="cb-density-name">{t(`shell.density.${value}`)}</span>
        </button>
      ))}
    </div>
  );
}
