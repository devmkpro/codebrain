import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const KB_PER_MIB = 1024;

export interface ProcessMemoryRow { pid: number; parentPid: number; rssKb: number }
interface PaneProcess { paneId: string; agent: string; model?: string | null; pid: number | null }

export function parseProcessMemory(output: string): ProcessMemoryRow[] {
  return output.trim().split(/\r?\n/).flatMap(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
    return match ? [{ pid: Number(match[1]), parentPid: Number(match[2]), rssKb: Number(match[3]) }] : [];
  });
}

export function summarizeProcessMemory(
  appPid: number, electron: ReadonlyMap<number, number>, rows: ProcessMemoryRow[] | null, panes: PaneProcess[],
) {
  const owners = new Map<number, string>();
  for (const pane of panes) if (pane.pid && !owners.has(pane.pid)) owners.set(pane.pid, pane.paneId);
  const children = new Map<number, ProcessMemoryRow[]>();
  for (const row of rows ?? []) {
    const siblings = children.get(row.parentPid);
    if (siblings) siblings.push(row);
    else children.set(row.parentPid, [row]);
  }
  const visited = new Set<number>();
  const paneMemory = new Map<string, number>();
  let otherKb = 0;
  for (const pid of electron.keys()) {
    if (pid !== appPid && !children.has(pid)) continue;
    const pending = (children.get(pid) ?? []).map(row => ({ row, owner: undefined as string | undefined }));
    for (let entry = pending.pop(); entry; entry = pending.pop()) {
      const { row } = entry;
      if (visited.has(row.pid)) continue;
      visited.add(row.pid);
      const owner = owners.get(row.pid) ?? entry.owner;
      if (!electron.has(row.pid)) {
        if (owner) paneMemory.set(owner, (paneMemory.get(owner) ?? 0) + row.rssKb);
        else otherKb += row.rssKb;
      }
      for (const child of children.get(row.pid) ?? []) pending.push({ row: child, owner });
    }
  }
  const electronKb = [...electron.values()].reduce((sum, kb) => sum + kb, 0);
  const panesKb = [...paneMemory.values()].reduce((sum, kb) => sum + kb, 0);
  const mb = (kb: number) => Math.round(kb / KB_PER_MIB);
  return {
    totalRssMB: mb(electronKb + panesKb + otherKb),
    electronRssMB: mb(electronKb),
    panesRssMB: mb(panesKb),
    otherRssMB: mb(otherKb),
    processTreeAvailable: rows !== null,
    paneCount: panes.length,
    panes: panes.map(pane => ({ ...pane, rssMB: paneMemory.has(pane.paneId) ? mb(paneMemory.get(pane.paneId)!) : null })),
  };
}

export function createProcessMemorySampler() {
  const windows = process.platform === "win32";
  const sampleIntervalMs = windows ? 15_000 : 5_000;
  let last: { at: number; result: ProcessMemoryRow[] | null } | undefined;
  let pending: Promise<ProcessMemoryRow[] | null> | undefined;
  return async (): Promise<ProcessMemoryRow[] | null> => {
    if (pending) return pending;
    if (last && Date.now() - last.at < sampleIntervalMs) return last.result;
    const command = run(windows ? "powershell.exe" : "ps", windows
      ? ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId,$_.ParentProcessId,([math]::Floor($_.WorkingSetSize / 1KB)) }"]
      : ["-axo", "pid=,ppid=,rss="], { timeout: windows ? 15_000 : 4_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
    const samplerPid = command.child.pid;
    pending = command.then(({ stdout }) => parseProcessMemory(stdout).filter(row => row.pid !== samplerPid))
      .catch(() => null)
      .then(result => { last = { at: Date.now(), result: result?.length ? result : null }; return last.result; })
      .finally(() => { pending = undefined; });
    return pending;
  };
}
