# Aviso de origem — código portado do OpenBot

Os arquivos de `src/styles/openbot/`, as primitivas de `src/components/ui/ob/`
e os trechos marcados com

```
/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
```

foram copiados ou reescritos a partir do OpenBot. O autor autorizou esse
reaproveitamento. Este aviso precisa ser mantido junto do código portado.

## Cabeçalho do `NOTICE` do OpenBot

```
OpenBot
Copyright 2026 Synthetify Labs spółka z ograniczoną odpowiedzialnością

This product includes software developed by Synthetify Labs spółka z ograniczoną odpowiedzialnością.

For a commercial license, contact licenses@openbot.run.
```

## Licença do OpenBot

PolyForm Noncommercial License 1.0.0 —
<https://polyformproject.org/licenses/noncommercial/1.0.0>

## O que veio de onde

Três arquivos foram renomeados em relação ao OpenBot porque o resolvedor de
`@import` do Tailwind descarta o segundo arquivo de mesmo nome do grafo, e
`src/styles/` já tem `tokens.css`, `primitives.css` e `base.css`. O conteúdo
é o do original.

| Arquivo aqui | Origem no OpenBot |
| --- | --- |
| `brand-tokens.css` | `packages/brand/src/tokens.css` |
| `brand-tokens-light.css` | `packages/brand/src/tokens-light.css` (seletor adaptado para `:root.light`) |
| `ui-primitives.css` | `packages/ui/src/styles/primitives.css` |
| `action-menu.css`, `sliding-tabs.css`, `scroll-edges.css`, `settings-panel.css`, `sr-only.css`, `chart.css`, `confetti.css`, `reference-chip.css`, `provider-code-login.css` | `packages/ui/src/styles/` |
| `shell-base.css`, `transitions.css`, `app-shell.css` | `src/renderer/src/styles/` (`base.css`, `transitions.css`, `app-shell.css`) |
| `motion.css` | bloco `:root` de `src/renderer/src/styles.css` (variáveis de movimento usadas por `transitions.css`) |
| `openbot.css` | ordem de importação de `src/renderer/src/styles.css`, reduzida ao que foi portado |
| `features/auth.css` | `packages/ui/src/features/account/auth.css` |
| `features/search-picker.css` | `packages/ui/src/components/search-picker.css` |
| `features/settings-modal.css` | `packages/ui/src/features/settings/settings-modal.css` |
| `features/settings-modal-shell.css` | `src/renderer/src/features/settings/settings-modal.css` |
| `features/page-header.css`, `features/page-rail.css` | `packages/ui/src/features/window/` |
| `features/window.css` | `src/renderer/src/features/window/window.css` |
| `features/side-panel.css`, `features/panel-layout.css` | `packages/ui/src/features/conversation/styles/` |
| `features/marketplace.css` | `packages/ui/src/features/marketplace/marketplace.css` |
| `features/dashboard.css` | `packages/ui/src/features/dashboard/dashboard.css` |
| `features/dashboard-page.css` | `src/renderer/src/features/dashboard/dashboard-page.css` |
| `features/library.css` | `src/renderer/src/features/files/library.css` |
| `features/agent-usage-report.css`, `features/usage-savings.css`, `features/usage-machine-meter.css` | `packages/ui/src/features/usage/` |
| `features/usage-page.css` | `src/renderer/src/features/usage/usage.css` (renomeado: nome único no grafo) |
| `features/custom-providers.css` | `packages/ui/src/features/custom-providers/custom-providers.css` |
| `features/terminal.css` | `src/renderer/src/features/terminal/terminal.css` |
| `features/rail-usage.css` | `packages/ui/src/features/window/rail-usage.css` (importado por `page-rail.css`) |
| `src/components/ui/ob/*` | `packages/ui/src/*.tsx` e `packages/ui/src/components/*`, reescritos de Solid para React |

Em `app-shell.css` e `scroll-edges.css`, as regras que dependiam de
`:root[data-openbot-color-scheme="light"]` ganharam um seletor irmão
`:root.light`, que é a classe de tema do Codebrain. Nada mais mudou.

### Mudanças deliberadas em relação ao OpenBot

Seguem a regra do próprio OpenBot (src/renderer/AGENTS.md, Design system:
"no drop shadows on dialogs… a dialog has only the 1px ring of
`.ui-dialog-content`"), que o CSS original não cumpre em três lugares:

| Arquivo | Regra | Original | Aqui |
| --- | --- | --- | --- |
| `ui-primitives.css` | `.ui-dialog-overlay` | `backdrop-filter: blur(4px)` | sem desfoque; fundo só `--openbot-dialog-overlay` |
| `app-shell.css` | `.global-search-dialog` | anel + `--openbot-shadow-dialog` | só o anel de 1px |
| `features/settings-modal.css` | `.settings-modal` (shell do modal de configurações) | `--openbot-shadow-raised` + anel | só o anel de 1px |
