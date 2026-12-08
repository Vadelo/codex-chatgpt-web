#!/bin/sh
# Codex Web GPT do WizardStudio (Linux x64/arm64): instala o launcher oficial, se faltar, e os nossos consertos.
# Uso (terminal, sem sudo):
#   curl -fsSL https://raw.githubusercontent.com/Vadelo/codex-chatgpt-web/wizard/wizard/instalar.sh | sh
# Rodar de novo é seguro.
set -eu

RAW="${WIZARD_RAW:-https://raw.githubusercontent.com/Vadelo/codex-chatgpt-web/wizard/wizard}"
CASA="$HOME/.codex-chatgpt-web-wizard"
WRAPPER="${CODEX_WEB_GPT_BIN_DIR:-$HOME/.local/bin}/codex-web-gpt"

# 1) launcher oficial (github.com/miuuyy/codex-chatgpt-web), conferido pelo próprio instalador dele
if [ ! -x "$WRAPPER" ]; then
  echo "Instalando o Codex Web GPT oficial..."
  curl -fsSL https://github.com/miuuyy/codex-chatgpt-web/releases/latest/download/install-launcher.sh | sh
fi
[ -x "$WRAPPER" ] || { echo "O Codex Web GPT não ficou instalado em $WRAPPER" >&2; exit 1; }

appimage() { sed -n "s/^export CODEX_WEB_GPT_APPIMAGE='\(.*\)'$/\1/p" "$WRAPPER" | head -n 1; }
APPIMAGE="$(appimage)"
[ -f "$APPIMAGE" ] || { echo "Não achei o AppImage do Codex Web GPT (atalho $WRAPPER)" >&2; exit 1; }

# 1b) versão mínima: desde a 6.2.2 a imagem anexada chega ao ChatGPT (o Agent manda os quadros das cenas assim)
MINIMA="6.2.2"
TEM="$(basename "$(dirname "$APPIMAGE")")"
if [ "$(printf '%s\n%s\n' "$MINIMA" "$TEM" | sort -V | head -n 1)" != "$MINIMA" ]; then
  echo "Atualizando o Codex Web GPT ($TEM -> mais nova)..."
  if ! curl -fsSL https://github.com/miuuyy/codex-chatgpt-web/releases/latest/download/install-launcher.sh | sh; then
    echo "O Codex Web GPT está na versão $TEM e precisa da $MINIMA ou mais nova. Feche o Codex Web GPT e rode este comando de novo." >&2
    exit 1
  fi
  APPIMAGE="$(appimage)"
  [ -f "$APPIMAGE" ] || { echo "Não achei o AppImage do Codex Web GPT depois de atualizar" >&2; exit 1; }
fi

# 2) os consertos e o bun que roda o script (tirado do próprio AppImage)
mkdir -p "$CASA"
curl -fsSL "$RAW/porta.mjs" -o "$CASA/porta.mjs.next" && mv -f "$CASA/porta.mjs.next" "$CASA/porta.mjs"
curl -fsSL "$RAW/porta-linux.mjs" -o "$CASA/porta-linux.mjs.next" && mv -f "$CASA/porta-linux.mjs.next" "$CASA/porta-linux.mjs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT HUP INT TERM
(cd "$TMP" && "$APPIMAGE" --appimage-extract 'resources/runtime/runtime/bun' >/dev/null 2>&1) || true
if [ ! -x "$TMP/squashfs-root/resources/runtime/runtime/bun" ]; then
  (cd "$TMP" && "$APPIMAGE" --appimage-extract >/dev/null)
fi
install -m 0755 "$TMP/squashfs-root/resources/runtime/runtime/bun" "$CASA/bun.next"
mv -f "$CASA/bun.next" "$CASA/bun"

# 3) vigia: confere a cada 30 min (timer do systemd do usuário; sem systemd, crontab)
RODAR="\"$CASA/bun\" \"$CASA/porta.mjs\""
if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  UNIDADES="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  mkdir -p "$UNIDADES"
  cat > "$UNIDADES/codex-web-wizard.service" <<EOF
[Unit]
Description=Codex Web GPT do WizardStudio: reaplica os consertos

[Service]
Type=oneshot
ExecStart=$CASA/bun $CASA/porta.mjs
EOF
  cat > "$UNIDADES/codex-web-wizard.timer" <<EOF
[Unit]
Description=Codex Web GPT do WizardStudio a cada 30 min

[Timer]
OnBootSec=2min
OnUnitActiveSec=30min

[Install]
WantedBy=timers.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now codex-web-wizard.timer >/dev/null
  echo "Vigia: timer do systemd (codex-web-wizard.timer)"
elif command -v crontab >/dev/null 2>&1; then
  (crontab -l 2>/dev/null | grep -v 'codex-chatgpt-web-wizard/porta.mjs' || true; echo "*/30 * * * * $RODAR >/dev/null 2>&1") | crontab -
  echo "Vigia: crontab a cada 30 min"
else
  echo "Aviso: sem systemd nem crontab; rode este comando de novo depois de cada atualização do Codex Web GPT." >&2
fi

# 4) aplica agora (reabre o launcher se estiver aberto e nenhuma conversa do Codex estiver rodando)
echo "Aplicando os consertos..."
"$CASA/bun" "$CASA/porta.mjs"
echo
echo "Pronto. Situação:"
"$CASA/bun" "$CASA/porta.mjs" --status
echo "O registro fica em $CASA/porta.log"
