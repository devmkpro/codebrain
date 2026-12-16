/**
 * Sessão encerrada do Claude Code: quando o login cai, o CLI mantém o
 * `.credentials.json` e só esvazia os tokens. O arquivo existir não basta.
 *
 * Lê a credencial apenas no main process e devolve só um booleano: nenhum token
 * sai daqui.
 */
import * as fs from "node:fs";

/** Só afirma que caiu quando o login da assinatura está lá e não serve mais. */
export function claudeSessionEnded(credentialFile: string, now = Date.now()): boolean {
  let oauth: any;
  try {
    oauth = JSON.parse(fs.readFileSync(credentialFile, "utf8"))?.claudeAiOauth;
  } catch {
    return false; // ausente, ou no meio de uma gravação do CLI
  }
  if (!oauth || typeof oauth !== "object") return false;
  // Com o token de renovação, o CLI se reconecta sozinho.
  if (oauth.refreshToken) return false;
  if (!oauth.accessToken) return true;
  return typeof oauth.expiresAt === "number" && oauth.expiresAt > 0 && oauth.expiresAt <= now;
}
