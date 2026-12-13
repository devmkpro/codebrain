import { spawn } from 'node:child_process';
import { resolveSpawnTarget } from './chat/transports/shared/spawn-target';

/** Initialize only; never create a session or send a prompt. */
export async function checkCustomAcp(command: string, args: string[], timeoutMs = 10000): Promise<boolean> {
  if (typeof command !== 'string' || !command.trim() || command.includes('\0') || !Array.isArray(args) || args.length > 100 || args.some(a => typeof a !== 'string' || a.includes('\0'))) return false;
  const target = resolveSpawnTarget(command.trim(), args);
  if (!target) return false;
  return new Promise(resolve => {
    let done = false; let buffer = '';
    const child = spawn(target.command, target.args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], ...(target.verbatim ? { windowsVerbatimArguments: true } : {}) });
    const finish = (ok: boolean) => { if (done) return; done = true; clearTimeout(timer); child.kill(); resolve(ok); };
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.on('error', () => finish(false)); child.on('exit', () => finish(false)); child.stdin.on('error', () => finish(false));
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8'); if (buffer.length > 1024 * 1024) return finish(false);
      let end: number; while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        try { const msg = JSON.parse(line); if (msg.jsonrpc === '2.0' && msg.id === 1) return finish(!!msg.result && typeof msg.result === 'object' && msg.result.protocolVersion === 1); } catch { /* ignore logging */ }
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'Codebrain', version: '1' } } }) + '\n');
  });
}
