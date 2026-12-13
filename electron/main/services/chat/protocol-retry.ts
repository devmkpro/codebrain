/**
 * C1.6: panes cujo protocolo não abriu. Guarda o pedido original para o
 * "Tentar de novo" do chat reabrir o mesmo agente pelo protocolo.
 */
export interface ProtocolRetryEntry<T = unknown> {
  config: T;
  agent: string;
}

const entries = new Map<string, ProtocolRetryEntry>();

export const protocolRetry = {
  remember<T>(paneId: string, entry: ProtocolRetryEntry<T>): void {
    entries.set(paneId, entry as ProtocolRetryEntry);
  },
  take<T>(paneId: string): ProtocolRetryEntry<T> | undefined {
    const entry = entries.get(paneId) as ProtocolRetryEntry<T> | undefined;
    entries.delete(paneId);
    return entry;
  },
  has(paneId: string): boolean {
    return entries.has(paneId);
  },
  forget(paneId: string): void {
    entries.delete(paneId);
  },
};
