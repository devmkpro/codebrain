/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Acessos por agente (C6.1): a página "Acessos" do AgentSettingsPanel, no
   padrão das páginas Pastas e Skills do OpenBot (settings-link-group com um
   interruptor por item). E a "Atividade" de cada máquina, da auditoria. */
import React from "react";
import { Server } from "lucide-react";
import { Switch } from "../../components/ui/ob/Switch";
import type { AccessHost } from "../../types/access-vault";
import type { AccessAuditEntry } from "../../types/access";
import { openPage, relative, useResource, useText } from "../parts";

const app = () => (window as any).codeBrainApp;

export function AccessAudit({ hostId, agentId, limit = 10 }: { hostId?: string; agentId?: string; limit?: number }) {
  const text = useText();
  const { t } = text;
  const audit = useResource<AccessAuditEntry[]>(async () => (await app()?.access?.audit?.({ hostId, agentId, limit })) ?? [], [hostId, agentId, limit], []);
  return (
    <section className="ob-detail-section" aria-label={t("access.audit.title")}>
      <p className="ob-detail-label">{t("access.audit.title")}</p>
      {audit.data.length === 0 ? (
        <p className="ob-detail-meta">{t("access.audit.empty")}</p>
      ) : (
        <ul className="ob-audit">
          {audit.data.map((entry, index) => (
            <li key={`${entry.at}-${index}`}>
              {t("access.audit.row", {
                agent: entry.agentName ?? t("access.audit.someone"),
                action: t(`access.audit.action.${entry.action}`),
                result: t(`access.audit.result.${entry.result}`),
                when: relative(text, entry.at),
              })}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export interface AgentAccessPageProps {
  agent: { id: string; name: string; accessHostIds?: string[] };
  /** O mesmo `save(patch)` das outras páginas do AgentSettingsPanel. */
  save: (patch: { accessHostIds: string[] }) => unknown;
}

/** Página "Acessos" do painel do agente. */
export function AgentAccessPage({ agent, save }: AgentAccessPageProps) {
  const { t } = useText();
  const hosts = useResource<AccessHost[]>(
    async () => {
      const list = await app()?.accessVault?.list?.();
      return (list?.hosts ?? []) as AccessHost[];
    },
    [],
    [],
  );
  const granted = new Set(agent.accessHostIds ?? []);
  const eligible = hosts.data.filter((host) => host.allowAgentAccess);
  const canGrantAll = eligible.some((host) => !granted.has(host.id));
  const toggle = (hostId: string, on: boolean) => {
    const next = new Set(granted);
    if (on) next.add(hostId);
    else next.delete(hostId);
    void save({ accessHostIds: [...next] });
  };
  return (
    <div className="agent-settings-page ob-detail">
      <p className="ob-detail-meta">{t("access.agent.description")}</p>
      {hosts.data.length === 0 && !hosts.loading ? (
        <div className="ob-empty" role="status">
          <span className="ob-empty-mark" aria-hidden="true">
            <Server />
          </span>
          <p className="ob-empty-body">{t("access.agent.empty")}</p>
          <button type="button" className="ui-button ui-button-variant-default ui-button-size-sm" onClick={() => openPage("/acessos")}>
            {t("access.agent.open")}
          </button>
        </div>
      ) : (
        <>
          <p className="ob-detail-label">{t("access.agent.count", { count: hosts.data.filter((host) => granted.has(host.id)).length })}</p>
          <button
            type="button"
            className="ui-button ui-button-variant-default ui-button-size-sm"
            disabled={!canGrantAll}
            onClick={() => void save({ accessHostIds: [...new Set([...granted, ...eligible.map((host) => host.id)])] })}
          >
            {t("access.agent.grantAll")}
          </button>
          {hosts.data.some((host) => !host.allowAgentAccess) && <p className="ob-detail-meta">{t("access.agent.grantAllBlocked")}</p>}
          <div className="settings-link-group settings-link-group-inset">
            {hosts.data.map((host) => (
              <div key={host.id} className="agent-settings-switch-row">
                <span className="ob-row-copy">
                  <span className="settings-link-label">{host.label}</span>
                  <span className="ob-row-meta">{host.allowAgentAccess ? `${host.username}@${host.hostname}` : t("access.agent.blocked")}</span>
                </span>
                <Switch
                  size="sm"
                  aria-label={t("access.agent.toggle", { agent: agent.name, host: host.label })}
                  checked={granted.has(host.id)}
                  disabled={!host.allowAgentAccess}
                  onCheckedChange={(checked: boolean) => toggle(host.id, checked)}
                />
              </div>
            ))}
          </div>
          <AccessAudit agentId={agent.id} />
        </>
      )}
    </div>
  );
}
