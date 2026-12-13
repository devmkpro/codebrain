/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { Select, type SelectOption } from "../components/ui/ob/Select";
import { SYSTEM_LOCALE, useLocale, useT } from "./runtime";

/**
 * Seletor de idioma de Configurações › Geral › Idioma, no padrão do
 * LanguageSelect do OpenBot (packages/ui/src/features/settings/LanguageSelect.tsx):
 * a primeira opção segue o idioma do sistema, e cada idioma aparece escrito
 * nele mesmo, com o `lang` certo para o leitor de tela pronunciar.
 *
 * As opções vêm dos catálogos carregados: um `es.json` novo aparece aqui
 * sem mudar este arquivo. A troca vale na hora, sem recarregar.
 */
export interface LanguageSelectProps {
  className?: string;
  disabled?: boolean;
  /** Chamado depois da troca, para quem quiser registrar ou fechar algo. */
  onChange?: (preference: string) => void;
}

export function LanguageSelect({ className, disabled = false, onChange }: LanguageSelectProps): React.ReactElement {
  const t = useT();
  const { preference, locales, setLocale } = useLocale();
  const value = preference && (preference === SYSTEM_LOCALE || locales.some((item) => item.code === preference))
    ? preference
    : SYSTEM_LOCALE;

  const options: SelectOption<string>[] = [
    { value: SYSTEM_LOCALE, label: t("language.system"), textValue: SYSTEM_LOCALE },
    ...locales.map((item) => ({
      value: item.code,
      textValue: item.code,
      label: <span lang={item.code}>{item.name}</span>,
    })),
  ];

  return (
    <Select
      className={className}
      size="sm"
      aria-label={t("language.label")}
      value={value}
      disabled={disabled}
      options={options}
      onChange={(next) => {
        setLocale(next);
        onChange?.(next);
      }}
    />
  );
}
