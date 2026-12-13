/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { createRoot } from "react-dom/client";
import { Bell, Copy, Download, Folder, Pencil, Plus, Search, Settings, Trash2 } from "lucide-react";
import "../../../../index.css";
import { t } from "../../../../i18n/runtime";
import { LanguageSelect, useFormat, useT } from "../../../../i18n";
import {
  ActionMenu,
  AgentAvatar,
  AgentAvatarChoice,
  ALL_AVATAR_SILHOUETTES,
  AVATAR_COLOR_CHOICES,
  AVATAR_EXPRESSIONS,
  avatarCandidateSeeds,
  avatarExpressionKey,
  avatarSilhouetteKey,
  avatarSeedForFace,
  Badge,
  Button,
  ConfirmDialog,
  Field,
  IconButton,
  Input,
  ScrollArea,
  Select,
  SettingsGroup,
  SettingsPanel,
  SettingsRow,
  SlidingTabs,
  SlidingTabsContent,
  SlidingTabsContentSlot,
  Spinner,
  Switch,
  SwitchField,
  Textarea,
  Toaster,
  Tooltip,
  type AvatarMood,
} from "../index";

/**
 * Vitrine das primitivas `ob` e do avatar de agente, só para desenvolvimento.
 *
 * É a página que o UI Tester compara com os stories do OpenBot. Cada seção
 * mostra os estados exigidos pela VISION.md: normal, hover/foco (forçados por
 * atributo onde o CSS permite), desabilitado, carregando, erro, vazio, 1 item
 * e 100 itens. Parâmetros: `?theme=light` e `?section=<id>` para isolar uma
 * seção na captura.
 *
 * Dados de exemplo, todos fictícios.
 */

const params = new URLSearchParams(window.location.search);
if (params.get("theme") === "light") document.documentElement.classList.add("light");
const onlySection = params.get("section");

const MOODS: readonly AvatarMood[] = ["idle", "working", "waiting", "responded", "failed", "connecting", "asleep"];
const MOOD_LABELS: Readonly<Record<AvatarMood, string>> = {
  idle: "Parado",
  working: "Trabalhando",
  waiting: "Aguardando você",
  responded: "Respondeu",
  failed: "Erro",
  connecting: "Conectando",
  asleep: "Dormindo",
};

const AGENTS = [
  { id: "orquestrador", name: "Orquestrador", preview: "Distribuí as tarefas da sprint entre o time." },
  { id: "backend", name: "Backend", preview: "Migrations aditivas prontas, testes passando." },
  { id: "frontend", name: "Frontend", preview: "Sidebar nova com seções por projeto." },
  { id: "qa", name: "QA de UI", preview: "Comparei com a referência em 1440×900." },
  { id: "revisor", name: "Revisor", preview: "Dois comentários no PR, nada bloqueante." },
];

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }): React.ReactElement | null {
  if (onlySection && onlySection !== id) return null;
  return (
    <section className="gallery-section" data-section={id}>
      <h2 className="gallery-title">{title}</h2>
      {children}
    </section>
  );
}

/** `firstLine`: altura da primeira linha de itens, para o rótulo centrar nela quando a linha quebra. */
function Row({ label, firstLine, children }: { label: string; firstLine?: number; children: React.ReactNode }): React.ReactElement {
  return (
    <div
      className="gallery-row"
      data-wraps={firstLine ? "" : undefined}
      style={firstLine ? ({ ["--gallery-first-line" as string]: `${firstLine}px` } as React.CSSProperties) : undefined}
    >
      <span className="gallery-label">{label}</span>
      <div className="gallery-items">{children}</div>
    </div>
  );
}

function AvatarSection(): React.ReactElement {
  const [batch, setBatch] = React.useState(0);
  const [picked, setPicked] = React.useState("agente-galeria");
  const candidates = avatarCandidateSeeds("agente-galeria", "agente-galeria", batch);
  return (
    <Section id="avatares" title="Avatares de agente">
      <Row label="Tamanhos (28 · 40 · 56 · 96)">
        {[28, 40, 56, 96].map((size) => (
          <AgentAvatar key={size} seed="orquestrador" size={size} />
        ))}
      </Row>
      <Row label="Silhuetas" firstLine={48}>
        {ALL_AVATAR_SILHOUETTES.map((silhouette) => (
          <Tooltip key={silhouette} content={t(avatarSilhouetteKey(silhouette))}>
            <span tabIndex={0}>
              <AgentAvatar
                seed={avatarSeedForFace("vitrine", { silhouette, expression: "neutre" })}
                size={48}
                color="brand"
              />
            </span>
          </Tooltip>
        ))}
      </Row>
      <Row label="Expressões" firstLine={40}>
        {AVATAR_EXPRESSIONS.map((expression) => (
          <Tooltip key={expression} content={t(avatarExpressionKey(expression))}>
            <span tabIndex={0}>
              <AgentAvatar seed="vitrine" expression={expression} silhouette="cercle" color="cyan" size={40} />
            </span>
          </Tooltip>
        ))}
      </Row>
      <Row label="Cores (paleta Codebrain)" firstLine={40}>
        {AVATAR_COLOR_CHOICES.map((choice) => (
          <AgentAvatar key={choice.id} seed={`cor-${choice.id}`} color={choice.id} size={40} />
        ))}
      </Row>
      <Row label="Humor" firstLine={48}>
        {MOODS.map((mood) => (
          <div key={mood} className="gallery-stack">
            <AgentAvatar seed="backend" mood={mood} size={48} />
            <span className="gallery-caption">{MOOD_LABELS[mood]}</span>
          </div>
        ))}
      </Row>
      <Row label="Marca, foto e foto quebrada">
        <AgentAvatar seed="frontend" size={56} glyph />
        <AgentAvatar seed="frontend" size={56} url="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Crect width='10' height='10' fill='%235855e5'/%3E%3C/svg%3E" />
        <AgentAvatar seed="frontend" size={56} url="http://127.0.0.1:1/nao-existe.png" />
      </Row>
      <Row label="Sortear outro" firstLine={56}>
        <div className="gallery-choices">
          {candidates.map((seed) => (
            <AgentAvatarChoice key={seed} seed={seed} selected={seed === picked} onSelect={setPicked} size={44} />
          ))}
        </div>
        <Button variant="outline" size="sm" onClick={() => setBatch((value) => value + 1)}>
          Sortear outros
        </Button>
      </Row>
    </Section>
  );
}

function AgentRowsSection(): React.ReactElement {
  return (
    <Section id="lista" title="Linhas de agente (avatar grande, nome, hora e prévia)">
      <div className="gallery-agent-list">
        {AGENTS.map((agent, index) => (
          <div key={agent.id} className="gallery-agent-row" data-active={index === 0 ? "" : undefined}>
            <AgentAvatar seed={agent.id} size={40} mood={index === 1 ? "working" : index === 3 ? "waiting" : "idle"} indicator={index === 1 ? "working" : index === 3 ? "waiting" : index === 4 ? "failed" : null} />
            <div className="gallery-agent-copy">
              <div className="gallery-agent-heading">
                <span className="gallery-agent-name">{agent.name}</span>
                <span className="gallery-agent-time">{`${9 + index}:4${index}`}</span>
              </div>
              <span className="gallery-agent-preview">{agent.preview}</span>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function ButtonsSection(): React.ReactElement {
  return (
    <Section id="botoes" title="Botões">
      <Row label="Variantes">
        <Button>Criar agente</Button>
        <Button variant="secondary">Secundário</Button>
        <Button variant="outline">Contorno</Button>
        <Button variant="ghost">Fantasma</Button>
        <Button variant="destructive">Excluir</Button>
        <Button variant="destructive-ghost">Excluir</Button>
        <Button variant="link">Link</Button>
      </Row>
      <Row label="Tamanhos">
        <Button size="xs">Extra pequeno</Button>
        <Button size="sm">Pequeno</Button>
        <Button>Padrão</Button>
        <Button size="lg">Grande</Button>
      </Row>
      <Row label="Estados">
        <Button disabled>Desabilitado</Button>
        <Button loading loadingLabel="Salvando">Salvar</Button>
        <Spinner />
      </Row>
      <Row label="Ícone">
        <IconButton label="Novo agente"><Plus /></IconButton>
        <IconButton label="Buscar" variant="ghost"><Search /></IconButton>
        <IconButton label="Configurações" variant="secondary" size="icon"><Settings /></IconButton>
        <IconButton label="Notificações" variant="outline" size="icon-lg"><Bell /></IconButton>
        <IconButton label="Desabilitado" disabled><Trash2 /></IconButton>
      </Row>
      <Row label="Selos">
        <Badge>Padrão</Badge>
        <Badge variant="secondary">Secundário</Badge>
        <Badge variant="success-light">Trabalhando</Badge>
        <Badge variant="warning-light">Aguardando você</Badge>
        <Badge variant="destructive-light">Erro</Badge>
        <Badge variant="info-light">Informação</Badge>
        <Badge variant="new">Novo</Badge>
        <Badge variant="outline">Contorno</Badge>
      </Row>
    </Section>
  );
}

function FormsSection(): React.ReactElement {
  const [provider, setProvider] = React.useState<string | null>("claude");
  const [on, setOn] = React.useState(true);
  return (
    <Section id="formularios" title="Campos">
      <div className="gallery-grid">
        <Field label="Nome do agente" description="Aparece na sidebar e nas conversas.">
          <Input placeholder="Ex.: Revisor de PR" defaultValue="Backend" />
        </Field>
        <Field label="Pasta do projeto" error="Pasta não encontrada" required>
          <Input defaultValue={"C:\\projetos\\inexistente"} />
        </Field>
        <Field label="Instruções">
          <Textarea placeholder="Como este agente deve trabalhar" rows={3} />
        </Field>
        <Field label="Desabilitado">
          <Input disabled defaultValue="Somente leitura" />
        </Field>
        <Field label="CLI">
          <Select
            aria-label="CLI"
            value={provider}
            onChange={setProvider}
            options={[
              { value: "claude", label: "Claude Code" },
              { value: "codex", label: "Codex" },
              { value: "gemini", label: "Gemini CLI" },
              { value: "kiro", label: "Kiro", disabled: true, reason: "Não instalado" },
            ]}
          />
        </Field>
        <Field label="Sem escolha">
          <Select aria-label="Modelo" value={null} onChange={() => {}} placeholder="Escolha um modelo" options={[]} />
        </Field>
      </div>
      <Row label="Interruptores">
        <Switch aria-label="Ligado" checked={on} onCheckedChange={setOn} />
        <Switch aria-label="Desligado" checked={false} onCheckedChange={() => {}} />
        <Switch aria-label="Pequeno" size="sm" defaultChecked />
        <Switch aria-label="Desabilitado" disabled />
        <Switch aria-label="Inválido" invalid />
      </Row>
      <div className="gallery-narrow">
        <SwitchField label="Notificar ao terminar" description="Mostra um aviso quando o agente responde." defaultChecked />
      </div>
    </Section>
  );
}

function TabsSection(): React.ReactElement {
  const [tab, setTab] = React.useState("todos");
  return (
    <Section id="abas" title="Abas">
      <SlidingTabs
        label="Filtro da sidebar"
        value={tab}
        onChange={setTab}
        items={[
          { value: "todos", label: "Todos" },
          { value: "projetos", label: "Projetos" },
          { value: "squads", label: "Squads" },
        ]}
      >
        <SlidingTabsContentSlot>
          <SlidingTabsContent value="todos" active={tab}>
            <p className="gallery-caption">Todos os agentes.</p>
          </SlidingTabsContent>
          <SlidingTabsContent value="projetos" active={tab}>
            <p className="gallery-caption">Agrupados por projeto.</p>
          </SlidingTabsContent>
          <SlidingTabsContent value="squads" active={tab}>
            <p className="gallery-caption">Agrupados por squad.</p>
          </SlidingTabsContent>
        </SlidingTabsContentSlot>
      </SlidingTabs>
    </Section>
  );
}

function ListsSection(): React.ReactElement {
  const hundred = Array.from({ length: 100 }, (_, index) => `Tarefa de exemplo ${index + 1}`);
  return (
    <Section id="listas" title="Listas: vazio, 1 item e 100 itens">
      <div className="gallery-grid">
        <div className="gallery-panel">
          <div className="gallery-empty">
            <Folder aria-hidden="true" />
            <strong>Nenhum agente ainda</strong>
            <span>Crie o primeiro agente ou instale um squad pronto.</span>
            <Button size="sm">Criar agente</Button>
          </div>
        </div>
        <div className="gallery-panel">
          <div className="gallery-agent-row">
            <AgentAvatar seed="unico" size={40} />
            <div className="gallery-agent-copy">
              <div className="gallery-agent-heading">
                <span className="gallery-agent-name">Único agente</span>
                <span className="gallery-agent-time">agora</span>
              </div>
              <span className="gallery-agent-preview">Pronto para começar.</span>
            </div>
          </div>
        </div>
        <div className="gallery-panel gallery-scroll">
          <ScrollArea label="Cem tarefas">
            <ul className="gallery-plain-list">
              {hundred.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </ScrollArea>
        </div>
      </div>
    </Section>
  );
}

function OverlaysSection(): React.ReactElement {
  const [confirming, setConfirming] = React.useState(false);
  return (
    <Section id="sobreposicoes" title="Menu, diálogo, painel e avisos">
      <Row label="Menu de ações">
        <ActionMenu
          label="Ações do agente"
          trigger={<Button variant="outline">Ações</Button>}
          items={[
            { id: "rename", label: "Renomear", icon: <Pencil /> },
            { id: "pin", label: "Fixar", checked: true },
            { id: "duplicate", label: "Duplicar", icon: <Copy />, trailing: "Ctrl+D" },
            { id: "export", label: "Exportar", icon: <Download />, disabled: true },
            { id: "delete", label: "Excluir", icon: <Trash2 />, danger: true },
          ]}
        />
        <Button variant="destructive" onClick={() => setConfirming(true)}>
          Abrir confirmação
        </Button>
      </Row>
      <ConfirmDialog
        open={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => setConfirming(false)}
        title="Excluir o agente Backend?"
        description="A conversa e as memórias dele saem do Codebrain. O terminal é encerrado."
        confirmLabel="Excluir"
      />
      <div className="gallery-settings">
        <SettingsPanel title="Configurações do agente" onClose={() => {}} onBack={() => {}}>
          <SettingsGroup title="Perfil">
            <SettingsRow label="Nome" value="Backend" onClick={() => {}} />
            <SettingsRow label="Avatar" value={<AgentAvatar seed="backend" size={24} />} onClick={() => {}} />
            <SettingsRow label="Modelo" value="claude-opus" onClick={() => {}} />
          </SettingsGroup>
          <SettingsGroup title="Permissões">
            <SettingsRow label="Acesso a todo o ambiente" control={<Switch aria-label="Acesso a todo o ambiente" />} />
            <SettingsRow label="Pastas extras" value="2" onClick={() => {}} />
          </SettingsGroup>
        </SettingsPanel>
      </div>
      <Toaster
        className="gallery-toaster"
        onDismiss={() => {}}
        entries={[
          { id: "t1", title: "Agente criado", description: "Backend está pronto para conversar.", type: "success" },
          { id: "t2", title: "Aguardando você", description: "QA de UI pediu aprovação.", type: "warning" },
          { id: "t3", title: "Falha ao iniciar o CLI", description: "O Claude Code fechou ao abrir. Veja a saída no terminal do agente.", type: "error", action: { label: "Ver no terminal", onClick: () => {} } },
          { id: "t4", title: "Instalando squad…", type: "loading" },
        ]}
      />
    </Section>
  );
}

/** Troca de idioma ao vivo: o seletor de Configurações › Geral e os textos padrão das primitivas. */
function LanguageSection(): React.ReactElement {
  const tr = useT();
  const f = useFormat();
  const [confirming, setConfirming] = React.useState(false);
  return (
    <Section id="idioma" title={tr("language.label")}>
      <Row label={tr("language.label")}>
        <LanguageSelect />
        <span className="gallery-caption" data-testid="lang-sample">
          {tr("common.close")} · {tr("common.cancel")} · {f.number(1234.5)} · {f.relative(Date.now() - 5 * 60_000)}
        </span>
      </Row>
      <Row label={tr("ui.toast.region")}>
        <Button variant="outline" onClick={() => setConfirming(true)}>
          {tr("common.delete")}
        </Button>
        <AgentAvatarChoice seed="idioma" onSelect={() => {}} size={40} />
      </Row>
      <ConfirmDialog
        open={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => setConfirming(false)}
        title={tr("common.delete")}
        confirmLabel={tr("common.delete")}
      />
    </Section>
  );
}

function Gallery(): React.ReactElement {
  return (
    <main className="gallery">
      <LanguageSection />
      <AvatarSection />
      <AgentRowsSection />
      <ButtonsSection />
      <FormsSection />
      <TabsSection />
      <ListsSection />
      <OverlaysSection />
    </main>
  );
}

const style = document.createElement("style");
style.textContent = `
  html, body, #root { overflow: auto !important; height: auto !important; min-height: 100%; }
  body { background: var(--openbot-bg-canvas); color: var(--openbot-text-primary); font-family: var(--openbot-font-sans); }
  .gallery { display: grid; gap: var(--openbot-space-8); padding: var(--openbot-space-8); max-width: 1280px; margin: 0 auto; }
  .gallery-section { display: grid; gap: var(--openbot-space-4); }
  .gallery-title { margin: 0; font-size: var(--openbot-text-xl); font-weight: var(--openbot-weight-semibold); }
  .gallery-row { display: grid; grid-template-columns: 200px 1fr; gap: var(--openbot-space-4); align-items: center; }
  .gallery-row[data-wraps] { align-items: start; }
  .gallery-row[data-wraps] > .gallery-label { display: flex; align-items: center; min-height: var(--gallery-first-line); }
  .gallery-label { color: var(--openbot-text-muted); font-size: var(--openbot-text-sm); }
  .gallery-items { display: flex; flex-wrap: wrap; gap: var(--openbot-space-3); align-items: center; }
  .gallery-stack { display: grid; justify-items: center; gap: var(--openbot-space-1); }
  .gallery-caption { color: var(--openbot-text-muted); font-size: var(--openbot-text-xs); margin: 0; }
  .gallery-choices { display: flex; flex-wrap: wrap; gap: var(--openbot-space-1); }
  .gallery-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--openbot-space-4); }
  .gallery-narrow { max-width: 420px; }
  .gallery-panel { background: var(--openbot-bg-surface); border-radius: var(--openbot-radius-card); padding: var(--openbot-space-3); min-height: 180px; }
  .gallery-scroll { height: 240px; padding: 0; overflow: hidden; }
  .gallery-scroll .scroll-edges, .gallery-scroll .scroll-edges-view { height: 100%; }
  .gallery-plain-list { margin: 0; padding: var(--openbot-space-3) var(--openbot-space-4); list-style: none; display: grid; gap: var(--openbot-space-2); font-size: var(--openbot-text-sm); color: var(--openbot-text-secondary); }
  .gallery-empty { height: 100%; display: grid; justify-items: center; align-content: center; gap: var(--openbot-space-2); text-align: center; color: var(--openbot-text-muted); font-size: var(--openbot-text-sm); }
  .gallery-empty strong { color: var(--openbot-text-primary); font-size: var(--openbot-text-md); }
  .gallery-agent-list { --agent-avatar-outline: var(--openbot-bg-sidebar); max-width: 320px; background: var(--openbot-bg-sidebar); border-radius: var(--openbot-radius-card); padding: var(--openbot-space-1-5); display: grid; gap: 2px; }
  .gallery-agent-row { display: grid; grid-template-columns: 40px minmax(0, 1fr); gap: var(--openbot-space-3); align-items: center; padding: var(--openbot-space-2); border-radius: var(--openbot-radius-lg); }
  .gallery-agent-row:hover { background: var(--openbot-hover); }
  .gallery-agent-row[data-active] { background: var(--openbot-bg-control-active); --agent-avatar-outline: var(--openbot-bg-control-active); }
  .gallery-agent-copy { display: grid; gap: 2px; min-width: 0; }
  .gallery-agent-heading { display: flex; justify-content: space-between; gap: var(--openbot-space-2); }
  .gallery-agent-name { font-size: var(--openbot-text-md); font-weight: var(--openbot-weight-medium); color: var(--openbot-text-primary); }
  .gallery-agent-time { font-size: var(--openbot-text-xs); color: var(--openbot-text-muted); }
  .gallery-agent-preview { font-size: var(--openbot-text-sm); color: var(--openbot-text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .gallery-settings { position: relative; height: 380px; max-width: 360px; overflow: hidden; border-radius: var(--openbot-radius-card); }
  .gallery-toaster.ui-toaster[data-ob-toaster] { position: static; width: 360px; }
`;
document.head.appendChild(style);

createRoot(document.getElementById("root") as HTMLElement).render(<Gallery />);
