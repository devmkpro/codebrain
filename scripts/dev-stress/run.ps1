<#
  Abre o Codebrain em modo dev com carga de agentes e terminais.

  Exemplos:
    # Agentes Codex reais (gastam cota) com GPT-6-Luna, mais terminais:
    powershell -File scripts/dev-stress/run.ps1 -Cli codex -Model gpt-6-luna -Agents 6 -Terminals 6

    # Agentes falsos, sem modelo nem rede:
    powershell -File scripts/dev-stress/run.ps1 -Cli fake -Agents 8 -Terminals 6 -Interval 12

  O userData (sessÃµes, panes restaurados, configuraÃ§Ãµes) fica em
  %LOCALAPPDATA%\codebrain-stress\userData, separado do Codebrain instalado.
  Os agentes reais trabalham numa cÃ³pia do projeto em
  %LOCALAPPDATA%\codebrain-stress\workspace, nunca no repositÃ³rio.
  O login do CLI (ex.: ~/.codex) Ã© o real, para o agente conseguir rodar.
#>
param(
  [string]$Cli = "codex",
  [string]$Model = "gpt-6-luna",
  [int]$Agents = 6,
  [int]$Terminals = 6,
  [int]$Interval = -1,
  [int]$ChunkMs = 40,
  [int]$LinesPerSec = 60,
  [switch]$Fresh,
  # Grava um perfil de CPU do main: "atraso,duração" em segundos (ex.: "60,60").
  [string]$ProfileMain = "",
  # Usa o build de produção (electron-vite preview), sem o custo do React de desenvolvimento.
  [switch]$Prod,
  # Todo pane com fogo (calor 2/3/4), o pior caso das animações.
  [switch]$Hot
)
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$root = Join-Path $env:LOCALAPPDATA "codebrain-stress"
if ($Fresh -and (Test-Path $root)) { Remove-Item -Recurse -Force $root }
$userData = Join-Path $root "userData"
$workspace = Join-Path $root "workspace"
New-Item -ItemType Directory -Force $userData, $workspace | Out-Null

if ($Cli -ne "fake") {
  # CÃ³pia sÃ³ do cÃ³digo, sem dependÃªncias nem builds, para o agente ler Ã  vontade.
  foreach ($dir in "src", "electron", "packages", "scripts") {
    robocopy (Join-Path $repo $dir) (Join-Path $workspace $dir) /E /XD node_modules out dist .git /NFL /NDL /NJH /NJS /NP | Out-Null
  }
  Copy-Item (Join-Path $repo "package.json"), (Join-Path $repo "README.md") $workspace -Force
}

$spec = "agents=$Agents,terminals=$Terminals,cli=$Cli"
if ($Model -and $Cli -ne "fake") { $spec += ",model=$Model" }
if ($Interval -ge 0) { $spec += ",interval=$Interval" }

$env:CODEBRAIN_DEV_USER_DATA = $userData
# A DevTools aberta pesa no renderer e distorce a medição; F12 ainda abre.
$env:CODEBRAIN_NO_DEVTOOLS = "1"
$env:CODEBRAIN_STRESS = $spec
$env:CODEBRAIN_STRESS_CWD = $workspace
$env:STRESS_CHUNK_MS = "$ChunkMs"
$env:STRESS_LINES_PER_SEC = "$LinesPerSec"
if ($Hot) { $env:CODEBRAIN_STRESS_HEAT = "1" }
if ($ProfileMain) { $env:CODEBRAIN_PROFILE_MAIN = $ProfileMain; $env:CODEBRAIN_DEV_EVAL = "1" }

Write-Host "userData isolado: $userData"
Write-Host "Pasta dos agentes: $workspace"
Write-Host "Carga: $spec"
Set-Location $repo
if ($Prod) { npx electron-vite preview } else { npx electron-vite dev }





