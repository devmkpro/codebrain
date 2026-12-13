/**
 * Ponto de entrada do i18n (contrato C3). As primitivas de src/components/ui/ob
 * importam de "./runtime" direto, para o LanguageSelect (que usa o Select delas)
 * não fechar um ciclo de importação.
 */
export * from "./runtime";
export { LanguageSelect, type LanguageSelectProps } from "./LanguageSelect";