/** Tracks auxiliary chat windows without owning or stopping their sessions. */
export interface ChatWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  once(event: 'closed', listener: () => void): unknown;
  webContents: { isDestroyed(): boolean; send(channel: string, ...args: unknown[]): void };
}
export class ChatWindows {
  private windows = new Map<string, ChatWindow>();
  constructor(private readonly create: (paneId: string) => ChatWindow) {}
  open(paneId: string): void {
    let win = this.windows.get(paneId);
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show(); win.focus(); return;
    }
    win = this.create(paneId);
    this.windows.set(paneId, win);
    const opened = win;
    win.once('closed', () => { if (this.windows.get(paneId) === opened) this.windows.delete(paneId); });
  }
  send(paneId: string, channel: 'chat:updated' | 'chat:state' | 'pane:added', ...args: unknown[]): void {
    const win = this.windows.get(paneId);
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    try { win.webContents.send(channel, ...args); } catch { /* window closed concurrently */ }
  }
}
export interface ChatWindowPane {
  agent: string; cwd: string; workspacePath?: string; label?: string; providerId?: string; model?: string;
}
export function registerChatWindowHandlers(
  ipc: { handle(channel: string, listener: (_event: unknown, args: { paneId?: string }) => unknown): unknown },
  windows: ChatWindows,
  lookup: (paneId: string) => ChatWindowPane | null,
): void {
  ipc.handle("chat:openWindow", (_event, args) => {
    const id = typeof args?.paneId === "string" ? args.paneId : "";
    if (!id || !lookup(id)) return { ok: false, error: "Conversa indispon\u00edvel." };
    try { windows.open(id); return { ok: true }; } catch { return { ok: false, error: "N\u00e3o foi poss\u00edvel abrir a janela." }; }
  });
  ipc.handle("chat:windowInfo", (_event, args) => {
    const id = typeof args?.paneId === "string" ? args.paneId : "";
    const pane = id && lookup(id);
    return pane ? { id, agent: pane.agent, label: pane.label, cwd: pane.cwd, workspacePath: pane.workspacePath, providerId: pane.providerId, model: pane.model } : null;
  });
}
