param([Parameter(Mandatory)][string]$Script, [int]$TimeoutSec = 120)
# Executa um script no renderer da instância de teste (ponte de eval do dev-profile).
$dir = Join-Path $env:LOCALAPPDATA "codebrain-stress\userData\devperf"
$out = Join-Path $dir "eval-result.json"
Remove-Item $out -ErrorAction SilentlyContinue
$code = if (Test-Path $Script) { Get-Content $Script -Raw } else { $Script }
[IO.File]::WriteAllText((Join-Path $dir "eval.js"), $code)
$end = (Get-Date).AddSeconds($TimeoutSec)
while (-not (Test-Path $out) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 300 }
if (Test-Path $out) { Get-Content $out -Raw } else { "sem resposta em $TimeoutSec s" }
