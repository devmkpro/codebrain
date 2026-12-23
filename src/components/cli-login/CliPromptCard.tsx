/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Cartão de escolha do CLI no chat (confiar na pasta, termos, atualização,
   permissão, confirmação), com as classes provider-code-login-* do OpenBot.
   O usuário decide; o Codebrain só leva a resposta ao terminal. Contrato C4. */
import React from "react";
import { TerminalSquare } from "lucide-react";
import { useT } from "../../i18n";
import type { ChatCliPrompt, ChatPromptAction } from "../../types/chat";
import { Button, Spinner } from "../ui/ob";
import { cliDisplayName } from "./LoginCard";
import "./cli-login.css";

/** Tradução das respostas conhecidas; as outras ficam como o CLI escreveu. */
export function promptOptionKey(option: string): string | null {
  if (/^\s*dark mode/i.test(option)) return /colou?r ?blind/i.test(option) ? "cliPrompt.option.themeDarkColorblind" : /ansi/i.test(option) ? "cliPrompt.option.themeDarkAnsi" : "cliPrompt.option.themeDark";
  if (/^\s*light mode/i.test(option)) return /colou?r ?blind/i.test(option) ? "cliPrompt.option.themeLightColorblind" : /ansi/i.test(option) ? "cliPrompt.option.themeLightAnsi" : "cliPrompt.option.themeLight";
  if (/match terminal/i.test(option)) return "cliPrompt.option.themeAuto";
  if (/skip until|skip this version|don'?t ask/i.test(option)) return "cliPrompt.option.skipVersion";
  if (/^\s*(skip|not now|later|remind me)/i.test(option)) return "cliPrompt.option.skip";
  if (/^\s*(update|upgrade|install)/i.test(option)) return "cliPrompt.option.update";
  if (/yes,? (proceed|i trust|trust)|trust (this|the) folder|^\s*proceed/i.test(option)) return "cliPrompt.option.trust";
  if (/no,? (exit|quit|cancel)|^\s*exit/i.test(option)) return "cliPrompt.option.exit";
  if (/(yes,? and )?don'?t ask again|always allow|allow (all|always)/i.test(option)) return "cliPrompt.option.allowAlways";
  if (/^\s*no,? and tell|^\s*(deny|reject)/i.test(option)) return "cliPrompt.option.deny";
  if (/^\s*(yes|allow|approve)\b/i.test(option)) return "cliPrompt.option.yes";
  if (/^\s*no\b/i.test(option)) return "cliPrompt.option.no";
  return null;
}

/** Na atualização, "Agora não" é a resposta padrão (vem primeiro e em destaque). */
function orderedOptions(prompt: ChatCliPrompt): { option: string; index: number; primary: boolean }[] {
  const options = (prompt.options ?? []).map((option, index) => ({ option, index, primary: false }));
  if (prompt.kind === "update") {
    const skip = options.find((entry) => promptOptionKey(entry.option) === "cliPrompt.option.skip");
    if (skip) {
      skip.primary = true;
      return [skip, ...options.filter((entry) => entry !== skip)];
    }
  }
  return options;
}

const genericPromptLines: Partial<Record<ChatCliPrompt["kind"], RegExp>> = {
  terms: /^(?:do you (?:accept|agree to)|please (?:review|accept)) (?:the )?terms(?: of (?:service|use))?[.!?]?$/i,
  update: /^(?:update available|(?:a )?new version (?:is )?available|would you like to update)[.!?]?$/i,
  permission: /^(?:do you want to proceed|this (?:action|command) requires (?:your )?(?:approval|permission))[.!?]?$/i,
  confirm: /^(?:are you sure\?|press y to confirm)(?:\s*(?:\[y\/n\]|\(y\/n\)))?[.!]?$/i,
};

function decisionDetails(prompt: ChatCliPrompt): string[] {
  if (prompt.kind === "trust-folder" || prompt.kind === "theme") return [];
  const lines = (prompt.prompt ?? "").split("\n").map((line) => line.trim());
  return lines.filter((line) => {
    if (!line || genericPromptLines[prompt.kind]?.test(line)) return false;
    const menuEntry = /^(?:[❯>●◉]\s*)?(?:✔\s*)?(\d+)[.)]\s+(.+)$/.exec(line);
    return !menuEntry || prompt.options?.[Number(menuEntry[1]) - 1] !== menuEntry[2];
  });
}

export interface CliPromptCardProps {
  prompt: ChatCliPrompt;
  directory?: string;
  onOpenTerminal?: () => void;
  /** Para testes; por padrão usa window.codeBrainApp.chat.promptAction. */
  runAction?: (action: ChatPromptAction) => Promise<{ ok: boolean; error?: string }>;
}

export function CliPromptCard({ prompt, directory, onOpenTerminal, runAction }: CliPromptCardProps) {
  const t = useT();
  const name = cliDisplayName(prompt.agent);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const titleId = React.useId();

  const act = async (action: ChatPromptAction) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const run = runAction ?? ((value: ChatPromptAction) => window.codeBrainApp.chat.promptAction({ paneId: prompt.paneId, action: value }));
      const result = await run(action);
      if (!result.ok) setError(result.error || t("cliPrompt.failed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("cliPrompt.failed"));
    } finally {
      setBusy(false);
    }
  };

  const options = orderedOptions(prompt);
  const details = decisionDetails(prompt);
  const trustFolder = prompt.kind === "trust-folder";
  // Tema em andamento: só o aviso, por no máximo 10 s (C1.5). Travado: a escolha volta ao usuário.
  const autoTheme = prompt.kind === "theme" && !prompt.stuck;
  return (
    <section className="provider-code-login-dialog cb-login-card" aria-labelledby={titleId} data-kind={prompt.kind}>
      <header className="provider-code-login-header">
        <h3 id={titleId} className="provider-code-login-title">{t(`cliPrompt.title.${prompt.kind}`, { name })}</h3>
        <p className="provider-code-login-description">{t(prompt.kind === "theme" && prompt.stuck ? "cliPrompt.description.themeStuck" : `cliPrompt.description.${prompt.kind}`, { name })}</p>
      </header>
      <div className="provider-code-login-body">
        {autoTheme ? (
          <div className="provider-code-login-pending" role="status">
            <Spinner size="sm" />
          </div>
        ) : (
          <>
            {trustFolder && directory && (
              <div className="cb-prompt-screen">
                <div>{t("cliPrompt.folder")}</div>
                <code>{directory}</code>
              </div>
            )}
            {details.length > 0 && (
              <div className="cb-prompt-screen" aria-label={t("cliPrompt.screen")}>{details.join("\n")}</div>
            )}
            {options.length === 0 && (trustFolder || prompt.kind === "update") && (
              <div className="cb-login-options" role="group" aria-label={t("cliPrompt.options.label")}>
                {trustFolder && <p className="provider-code-login-description">{t("cliPrompt.trustOptionsPending")}</p>}
                <Button variant={trustFolder ? "outline" : "default"} className="cb-login-option" disabled={busy} onClick={() => void act({ kind: "cancel" })}>
                  {t(trustFolder ? "cliPrompt.option.exit" : "cliPrompt.option.skip")}
                </Button>
              </div>
            )}
            {options.length > 0 && (
              <div className="cb-login-options" role="group" aria-label={t("cliPrompt.options.label")}>
                {options.map(({ option, index, primary }) => {
                  const key = promptOptionKey(option);
                  const detail = key === "cliPrompt.option.update" ? /\(runs? (.+)\)$/i.exec(option)?.[1] : undefined;
                  return (
                    <Button key={`${index}-${option}`} variant={primary ? "default" : "outline"} className="cb-login-option" disabled={busy} onClick={() => void act({ kind: "chooseOption", index })}>
                      <span>{key ? t(key) : option}{detail && <code className="cb-prompt-option-detail">{detail}</code>}</span>
                    </Button>
                  );
                })}
              </div>
            )}
          </>
        )}
        {error && <p className="cb-login-error" role="alert">{error}</p>}
        {onOpenTerminal && !autoTheme && (
          <div className="provider-use-app-actions cb-login-actions">
            <Button variant="ghost" size="sm" onClick={onOpenTerminal}>
              <TerminalSquare aria-hidden="true" />
              {t("cliPrompt.openTerminal")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
