import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export interface CustomAcpAgent { id: string; name: string; command: string; args: string[] }
export type CustomAcpDraft = Omit<CustomAcpAgent, 'id'> & { id?: string };
const DETECTED_KIRO_ID = 'custom-acp:752c75ca-7cb4-4daa-9346-d5def682eea4';

export function isCustomAcpId(value: string): boolean {
  return /^custom-acp:[0-9a-f-]{36}$/i.test(value);
}

export function isKiroAcpCommand(command: string, args: readonly string[]): boolean {
  return /^kiro-cli(?:\.exe)?$/i.test(path.win32.basename(command)) && args[0] === 'acp';
}
const file = (dir: string) => path.join(dir, 'custom-acp-agents.json');
const valid = (x: unknown): x is CustomAcpAgent => {
  if (!x || typeof x !== 'object') return false;
  const a = x as CustomAcpAgent;
  return typeof a.id === 'string' && isCustomAcpId(a.id) && typeof a.name === 'string' && !!a.name.trim() && typeof a.command === 'string' && !!a.command.trim() && !a.command.includes('\0') && Array.isArray(a.args) && a.args.length <= 100 && a.args.every(v => typeof v === 'string' && !v.includes('\0'));
};
export function listCustomAcpAgents(dir: string): CustomAcpAgent[] {
  try { const entries: unknown = JSON.parse(fs.readFileSync(file(dir), 'utf8')); if (!Array.isArray(entries) || !entries.every(valid)) throw new Error('Invalid custom ACP data'); return entries; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
}
function detectedKiroAgent(command?: string): CustomAcpAgent | undefined {
  if (!command || !isKiroAcpCommand(command, ['acp'])) return;
  return { id: DETECTED_KIRO_ID, name: 'Kiro CLI', command, args: ['acp'] };
}

export function listEffectiveCustomAcpAgents(dir: string, kiroCommand?: string) {
  const entries = listCustomAcpAgents(dir);
  const configured = entries.map(entry => ({ ...entry, kind: isKiroAcpCommand(entry.command, entry.args) ? 'kiro' as const : undefined, detected: false }));
  const detected = detectedKiroAgent(kiroCommand);
  if (detected && !configured.some(entry => entry.kind === 'kiro')) configured.push({ ...detected, kind: 'kiro', detected: true });
  return configured;
}

export function getCustomAcpAgent(dir: string, id: string, kiroCommand?: string): CustomAcpAgent | undefined {
  return listCustomAcpAgents(dir).find(agent => agent.id === id) ?? (id === DETECTED_KIRO_ID ? detectedKiroAgent(kiroCommand) : undefined);
}
function write(dir: string, entries: CustomAcpAgent[]): void {
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.custom-acp-${randomUUID()}.tmp`);
  try { fs.writeFileSync(temp, JSON.stringify(entries, null, 2), { encoding: 'utf8', flag: 'wx' }); fs.renameSync(temp, file(dir)); }
  finally { try { fs.unlinkSync(temp); } catch {} }
}
export function saveCustomAcpAgent(dir: string, draft: CustomAcpDraft): CustomAcpAgent {
  const entries = listCustomAcpAgents(dir);
  const agent = { id: draft.id || `custom-acp:${randomUUID()}`, name: typeof draft.name === 'string' ? draft.name.trim() : '', command: typeof draft.command === 'string' ? draft.command.trim() : '', args: draft.args };
  if (!valid(agent)) throw new Error('Invalid custom ACP agent');
  const index = entries.findIndex(a => a.id === agent.id);
  if (draft.id && index < 0) throw new Error('Custom ACP agent not found');
  if (index < 0) entries.push(agent); else entries[index] = agent;
  write(dir, entries); return agent;
}
export function deleteCustomAcpAgent(dir: string, id: string): boolean {
  const entries = listCustomAcpAgents(dir); const remaining = entries.filter(a => a.id !== id);
  if (remaining.length === entries.length) return false;
  write(dir, remaining); return true;
}
