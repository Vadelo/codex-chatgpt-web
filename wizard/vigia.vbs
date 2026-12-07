' Codex Web GPT do WizardStudio: confere a cada 30 min se o launcher se atualizou e reaplica os consertos.
' Fica na pasta Inicializar do Windows; roda escondido. Instalado por instalar.ps1.
Set sh = CreateObject("WScript.Shell")
casa = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.codex-chatgpt-web-wizard"
Do
  sh.Run """" & casa & "\bun.exe"" """ & casa & "\porta.mjs""", 0, True
  WScript.Sleep 1800000
Loop
