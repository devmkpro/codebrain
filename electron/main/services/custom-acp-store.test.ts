import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listCustomAcpAgents, listEffectiveCustomAcpAgents, saveCustomAcpAgent, getCustomAcpAgent, deleteCustomAcpAgent } from './custom-acp-store';
import { checkCustomAcp } from './custom-acp-check';

describe('custom ACP agents', () => {
  it('detects one Kiro ACP without changing saved agents and prioritizes manual entries', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-acp-'));
    const command = 'C:\\Test\\kiro-cli.exe';
    try {
      const [detected] = listEffectiveCustomAcpAgents(dir, command);
      expect(detected).toMatchObject({ kind: 'kiro', detected: true, command, args: ['acp'] });
      expect(listCustomAcpAgents(dir)).toEqual([]);
      expect(getCustomAcpAgent(dir, detected.id, command)?.command).toBe(command);
      const manual = saveCustomAcpAgent(dir, { name: 'Kiro configurado', command, args: ['acp', '--custom-flag'] });
      expect(listEffectiveCustomAcpAgents(dir, command)).toMatchObject([{ id: manual.id, kind: 'kiro', detected: false }]);
      expect(getCustomAcpAgent(dir, detected.id, command)?.id).toBe(detected.id);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('persists separated arguments, updates and removes by stable ID', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-acp-'));
    try {
      const item = saveCustomAcpAgent(dir, { name: 'Example', command: 'example', args: ['--path', 'a b'] });
      expect(item.id).toMatch(/^custom-acp:/); expect(getCustomAcpAgent(dir, item.id)).toEqual(item);
      saveCustomAcpAgent(dir, { ...item, name: 'Updated' }); expect(listCustomAcpAgents(dir)).toHaveLength(1);
      expect(deleteCustomAcpAgent(dir, item.id)).toBe(true); expect(listCustomAcpAgents(dir)).toEqual([]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('rejects invalid persisted data without overwriting it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-acp-'));
    try { const file = path.join(dir, 'custom-acp-agents.json'); fs.writeFileSync(file, '{'); expect(() => saveCustomAcpAgent(dir, { name: 'A', command: 'a', args: [] })).toThrow(); expect(fs.readFileSync(file, 'utf8')).toBe('{'); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('checks an ACP initialize response and times out on silence', async () => {
    const script = `process.stdin.once('data', () => console.log(JSON.stringify({jsonrpc:'2.0',id:1,result:{protocolVersion:1}})))`;
    expect(await checkCustomAcp(process.execPath, ['-e', script], 5000)).toBe(true);
    expect(await checkCustomAcp(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], 300)).toBe(false);
  });
});
