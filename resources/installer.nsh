; Incluído pelo electron-builder no instalador e no desinstalador.
;
; A checagem padrão procura "Codebrain.exe" pelo nome, espera pouco e desiste com
; "não foi possível fechar". Agentes e clientes MCP também rodam com esse executável e
; podem subir de novo no meio da atualização. Aqui o alvo é tudo que roda de dentro da
; pasta de instalação, e a espera vai até a pasta ficar livre.

!macro codebrainStopAll GRACE_SECONDS
  System::Call 'kernel32::SetEnvironmentVariable(t "CODEBRAIN_INSTALL_DIR", t "$INSTDIR")'
  ; sysnative: o instalador é 32 bits e só o PowerShell de 64 bits enxerga o caminho do app.
  nsExec::Exec `"$WINDIR\sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$d=$$env:CODEBRAIN_INSTALL_DIR.TrimEnd('\')+'\';$$g=(Get-Date).AddSeconds(${GRACE_SECONDS});$$e=(Get-Date).AddSeconds(25);do{$$p=@(Get-Process|Where-Object{$$_.Path -and $$_.Path.StartsWith($$d,[StringComparison]::OrdinalIgnoreCase) -and $$_.Name -notlike 'Uninstall *'});if(!$$p.Count){exit 0};if((Get-Date) -ge $$g){$$p|Stop-Process -Force -ErrorAction SilentlyContinue};Start-Sleep -Milliseconds 250}while((Get-Date) -lt $$e);exit 1"`
  Pop $R0
  ${if} $R0 != 0
    nsExec::Exec `"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}"`
    Pop $R0
    Sleep 1000
  ${endIf}
!macroend

!macro customCheckAppRunning
  ${if} ${isUpdated}
    ; O app já está saindo: cinco segundos para ele terminar sozinho.
    !insertmacro codebrainStopAll 5
  ${else}
    !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
    ${if} $R0 == 0
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK +2
      Quit
    ${endIf}
    !insertmacro codebrainStopAll 0
  ${endIf}
!macroend

; O desinstalador da versão antiga falhou (algo voltou a abrir): fecha de novo e repete.
; Se ainda assim falhar, reabre a versão que já estava instalada.
!macro customUnInstallCheck
  ${if} ${Errors}
    ClearErrors
  ${elseIf} $R0 != 0
    !insertmacro codebrainStopAll 0
    ClearErrors
    Push "SHELL_CONTEXT"
    Call uninstallOldVersion
    ${if} ${Errors}
      ClearErrors
    ${elseIf} $R0 != 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
      ${if} ${FileExists} "$appExe"
        ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" ""
      ${endIf}
      SetErrorLevel 2
      Quit
    ${endIf}
  ${endIf}
!macroend
