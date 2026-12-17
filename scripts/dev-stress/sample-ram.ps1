<#
  Mede a RAM de uma instÃ¢ncia do Codebrain e de todos os processos filhos
  (Electron, agentes, terminais) e grava uma linha CSV a cada intervalo.

    powershell -File scripts/dev-stress/sample-ram.ps1 -RootPid 6808 -Minutes 30
#>
param(
  [Parameter(Mandatory)][int]$RootPid,
  [int]$Minutes = 30,
  [int]$EverySec = 15,
  [string]$Out = (Join-Path $env:LOCALAPPDATA "codebrain-stress\ram.csv")
)
$ErrorActionPreference = "SilentlyContinue"
[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture
$topOut = [IO.Path]::ChangeExtension($Out, ".other.txt")
"time,electronMain,electronRenderer,electronGpu,electronOther,codex,codexHost,terminals,conhost,other,totalMB,agents,terminalCount,electronCpuSec" | Set-Content $Out
$end = (Get-Date).AddMinutes($Minutes)
while ((Get-Date) -lt $end) {
  $all = Get-CimInstance Win32_Process
  $byParent = $all | Group-Object ParentProcessId -AsHashTable -AsString
  $tree = New-Object System.Collections.Generic.List[object]
  $stack = New-Object System.Collections.Stack
  $root = $all | Where-Object ProcessId -eq $RootPid
  if (-not $root) { break }
  $stack.Push($root)
  while ($stack.Count) {
    $p = $stack.Pop(); $tree.Add($p)
    foreach ($c in $byParent["$($p.ProcessId)"]) { $stack.Push($c) }
  }
  $mb = @{ electronMain = 0; electronRenderer = 0; electronGpu = 0; electronOther = 0; codex = 0; codexHost = 0; terminals = 0; conhost = 0; other = 0 }
  $agents = 0; $terms = 0; $cpu = 0; $others = @{}
  foreach ($p in $tree) {
    $ws = [math]::Round($p.WorkingSetSize / 1MB, 1)
    $cmd = "$($p.CommandLine)"
    if ($p.Name -eq "electron.exe") {
      $cpu += (Get-Process -Id $p.ProcessId).CPU
      if ($p.ProcessId -eq $RootPid) { $mb.electronMain += $ws }
      elseif ($cmd -match "--type=renderer") { $mb.electronRenderer += $ws }
      elseif ($cmd -match "--type=gpu-process") { $mb.electronGpu += $ws }
      else { $mb.electronOther += $ws }
    }
    elseif ($p.Name -eq "codex.exe") { $mb.codex += $ws; $agents++ }
    elseif ($p.Name -like "codex-code-mode-host*") { $mb.codexHost += $ws }
    elseif ($p.Name -eq "node.exe" -and $cmd -match "terminal-flood") { $mb.terminals += $ws; $terms++ }
    elseif ($p.Name -eq "conhost.exe" -or $p.Name -eq "OpenConsole.exe") { $mb.conhost += $ws }
    else { $mb.other += $ws; $others[$p.Name] = [math]::Round(($others[$p.Name] + $ws), 1) }
  }
  $total = ($mb.Values | Measure-Object -Sum).Sum
  "{0},{1},{2},{3},{4},{5},{6},{7},{8},{9},{10},{11},{12},{13}" -f (Get-Date -Format "HH:mm:ss"), $mb.electronMain, $mb.electronRenderer, $mb.electronGpu, $mb.electronOther, $mb.codex, $mb.codexHost, $mb.terminals, $mb.conhost, $mb.other, [math]::Round($total, 0), $agents, $terms, [math]::Round($cpu, 1) | Add-Content $Out
  "$(Get-Date -Format HH:mm:ss) " + (($others.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 8 | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join " ") | Add-Content $topOut
  Start-Sleep $EverySec
}

