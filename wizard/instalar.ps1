# Codex Web GPT do WizardStudio (Windows): instala o launcher oficial, se faltar, e os nossos consertos.
# Uso (PowerShell, sem administrador):
#   irm https://raw.githubusercontent.com/Vadelo/codex-chatgpt-web/wizard/wizard/instalar.ps1 | iex
# Rodar de novo é seguro: só atualiza o que mudou.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
if ($PSVersionTable.PSVersion.Major -lt 6) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}

$Raw = "https://raw.githubusercontent.com/Vadelo/codex-chatgpt-web/wizard/wizard"
$Casa = Join-Path $env:USERPROFILE ".codex-chatgpt-web-wizard"
$Registro = "HKCU:\Software\d1a6026a-6210-588e-9a2b-da3936f94e02"

function Get-PastaLauncher {
  $padrao = Join-Path $env:LOCALAPPDATA "Programs\Codex Web GPT"
  if (Test-Path (Join-Path $padrao "Codex Web GPT.exe")) { return $padrao }
  try {
    $p = [string](Get-ItemPropertyValue -LiteralPath $Registro -Name "InstallLocation")
    if ($p -and (Test-Path (Join-Path $p "Codex Web GPT.exe"))) { return $p }
  } catch {}
  return $null
}

# 1) launcher oficial (github.com/miuuyy/codex-chatgpt-web), conferido pelo próprio instalador dele
$App = Get-PastaLauncher
if (-not $App) {
  Write-Host "Instalando o Codex Web GPT oficial..."
  Invoke-RestMethod "https://github.com/miuuyy/codex-chatgpt-web/releases/latest/download/install-launcher.ps1" | Invoke-Expression
  $App = Get-PastaLauncher
  if (-not $App) { throw "O Codex Web GPT não ficou instalado. Instale pelo site oficial e rode este comando de novo." }
} else {
  Write-Host "Codex Web GPT já instalado em $App"
}

# 1b) versão mínima: desde a 6.2.2 a imagem anexada chega ao ChatGPT (o Agent manda os quadros das cenas assim)
$Minima = [version]"6.2.2"
$Tem = $null
try { $Tem = [version]((Get-Item (Join-Path $App "Codex Web GPT.exe")).VersionInfo.ProductVersion) } catch {}
if (-not $Tem -or $Tem -lt $Minima) {
  if (Get-Process -Name "Codex Web GPT" -ErrorAction SilentlyContinue) {
    throw "O Codex Web GPT está na versão $Tem e precisa da $Minima ou mais nova. Feche o Codex Web GPT (ícone perto do relógio > Sair) e rode este comando de novo."
  }
  Write-Host "Atualizando o Codex Web GPT ($Tem -> mais nova)..."
  Invoke-RestMethod "https://github.com/miuuyy/codex-chatgpt-web/releases/latest/download/install-launcher.ps1" | Invoke-Expression
  $App = Get-PastaLauncher
  if (-not $App) { throw "A atualização do Codex Web GPT falhou. Atualize pelo botão do próprio app e rode este comando de novo." }
}

# 2) os consertos: porta.mjs, o bun que roda o script e o vigia que confere a cada 30 min
New-Item -ItemType Directory -Force -Path $Casa | Out-Null
Invoke-WebRequest "$Raw/porta.mjs" -OutFile (Join-Path $Casa "porta.mjs") -UseBasicParsing -TimeoutSec 120
Invoke-WebRequest "$Raw/vigia.vbs" -OutFile (Join-Path $Casa "vigia.vbs") -UseBasicParsing -TimeoutSec 120
# cópia própria do bun: o da pasta do launcher é trocado pelos consertos e não pode estar em uso
$BunApp = Join-Path $App "resources\runtime\runtime\bun.exe"
if (-not (Test-Path $BunApp)) { throw "Não achei o bun do launcher em $BunApp" }
Copy-Item $BunApp (Join-Path $Casa "bun.exe") -Force

# 3) vigia: abre com o Windows (pasta Inicializar) e fica conferindo a cada 30 min, escondido
$Inicializar = [Environment]::GetFolderPath("Startup")
$Atalho = Join-Path $Inicializar "Codex Web WizardStudio.vbs"
Copy-Item (Join-Path $Casa "vigia.vbs") $Atalho -Force
Get-CimInstance Win32_Process -Filter "Name='wscript.exe'" |
  Where-Object { $_.CommandLine -like "*Codex Web WizardStudio.vbs*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

# 4) aplica agora (reinicia o launcher se nenhuma conversa do Codex estiver rodando)
Write-Host "Aplicando os consertos..."
& (Join-Path $Casa "bun.exe") (Join-Path $Casa "porta.mjs")
Start-Process wscript.exe -ArgumentList "`"$Atalho`"" -WindowStyle Hidden
Write-Host ""
Write-Host "Pronto. Situação:"
& (Join-Path $Casa "bun.exe") (Join-Path $Casa "porta.mjs") --status
Write-Host "O registro fica em $Casa\porta.log"
