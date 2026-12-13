import React from 'react';
import { Bot, X } from 'lucide-react';
import { useT } from '../../i18n';
import '../providers/custom-provider-dialog.css';
import { Dialog, Field, Input, Textarea } from '../ui/ob';
import { LoginIndicator } from '../cli-login/LoginIndicator';
import { LoginDialog } from '../cli-login/LoginDialog';
import { useCliLogin } from '../cli-login/use-cli-login';

type Agent = { id: string; name: string; command: string; args: string[]; kind?: 'kiro'; detected?: boolean };
export function CustomAcpSettings() {
  const t = useT();
  const [agents, setAgents] = React.useState<Agent[]>([]);
  const [draft, setDraft] = React.useState<Agent | null>(null);
  const [loginAgent, setLoginAgent] = React.useState<Agent | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const { statusFor, refresh: refreshLogin } = useCliLogin();
  const refresh = React.useCallback(async () => {
    try {
      const api = window.codeBrainApp.customAcp;
      setAgents(await api.list());
      void refreshLogin();
    } catch { setError(t('customAcp.loadError')); }
  }, [refreshLogin, t]);
  React.useEffect(() => { void refresh(); }, [refresh]);
  async function save() {
    if (!draft || busy) return;
    setBusy(true); setError('');
    try {
      const result = await window.codeBrainApp.customAcp.save({ ...draft, id: draft.id || undefined });
      if (!result.ok) setError(t(result.error === 'handshake' ? 'customAcp.checkError' : 'customAcp.saveError'));
      else { setDraft(null); await refresh(); window.dispatchEvent(new Event('codebrain:custom-acp-updated')); }
    } catch { setError(t('customAcp.saveError')); } finally { setBusy(false); }
  }
  async function remove(agent: Agent) {
    if (!window.confirm(t('customAcp.confirmDelete', { name: agent.name }))) return;
    try { const result = await window.codeBrainApp.customAcp.delete(agent.id); if (!result.ok) throw new Error(); await refresh(); window.dispatchEvent(new Event('codebrain:custom-acp-updated')); } catch { setError(t('customAcp.saveError')); }
  }
  return <div className="cb-custom-acp">
    <div className="cb-custom-acp-heading"><div className="ui-item-content"><strong className="ui-item-title">{t('customAcp.title')}</strong><p className="ui-item-description">{t('customAcp.hint')}</p></div><button className="ui-button ui-button-variant-default ui-button-size-sm" onClick={() => { setError(''); setDraft({ id: '', name: '', command: '', args: [] }); }}>{t('customAcp.add')}</button></div>
    {agents.map(agent => {
      const status = statusFor(agent.id);
      return <div className="ui-item cb-custom-acp-item" key={agent.id}>
        <div className="ui-item-content"><strong>{agent.name}</strong><span className="ui-item-description">{agent.kind === 'kiro' ? `${agent.command} acp` : agent.command}</span></div>
        <div className="ui-item-actions">
          {status?.state === 'signed-out' ? <button className="ui-button ui-button-variant-ghost ui-button-size-xs" onClick={() => setLoginAgent(agent)}>{t('customAcp.signIn', { name: agent.name })}</button> : <LoginIndicator status={status} />}
          {agent.detected ? <span className="cb-ob-tag">{t('customAcp.detected')}</span> : <>
            <button className="ui-button ui-button-variant-ghost ui-button-size-xs" onClick={() => { setError(''); setDraft(agent); }}>{t('customAcp.edit')}</button>
            <button className="ui-button ui-button-variant-ghost ui-button-size-xs" onClick={() => void remove(agent)}>{t('customAcp.delete')}</button>
          </>}
        </div>
      </div>;
    })}
    {loginAgent && <LoginDialog agent={loginAgent.id} displayName={loginAgent.name} open onClose={() => setLoginAgent(null)} />}
    {!draft && error && <p role="alert">{error}</p>}
    <Dialog open={!!draft} onClose={() => { if (!busy) setDraft(null); }} label={draft?.id ? t('customAcp.editTitle') : t('customAcp.add')} className="custom-provider-dialog" overlayClassName="cb-provider-dialog-overlay">
      {draft && <>
        <header className="custom-provider-header"><span className="custom-provider-mark" aria-hidden="true"><Bot /></span><div className="custom-provider-title"><h2 className="ui-heading" data-size="md">{draft.id ? t('customAcp.editTitle') : t('customAcp.add')}</h2><p className="ui-text" data-variant="caption" data-tone="muted">{t('customAcp.hint')}</p></div><button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-sm custom-provider-close" aria-label={t('common.close')} disabled={busy} onClick={() => setDraft(null)}><X aria-hidden="true" /></button></header>
        <form className="custom-provider-body" onSubmit={event => { event.preventDefault(); void save(); }}>
          <div className="custom-provider-form"><div className="custom-provider-fields">
            <Field label={t('customAcp.name')} required><Input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} required disabled={busy} /></Field>
            <Field label={t('customAcp.command')} required><Input value={draft.command} onChange={e => setDraft({ ...draft, command: e.target.value })} required disabled={busy} /></Field>
            <Field label={t('customAcp.args')} description={t('customAcp.argsHint')}><Textarea value={draft.args.join('\n')} onChange={e => setDraft({ ...draft, args: e.target.value ? e.target.value.split('\n') : [] })} disabled={busy} /></Field>
          </div>{error && <p className="custom-provider-rows-error" role="alert">{error}</p>}</div>
          <footer className="custom-provider-actions cb-provider-actions"><button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" disabled={busy} onClick={() => setDraft(null)}>{t('customAcp.cancel')}</button><button type="submit" className="ui-button ui-button-variant-default ui-button-size-sm" disabled={busy}>{t(busy ? 'customAcp.checking' : 'customAcp.save')}</button></footer>
        </form>
      </>}
    </Dialog>
  </div>;
}
