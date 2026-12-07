# Codex Web GPT do WizardStudio

É o **Codex Web GPT original** (github.com/miuuyy/codex-chatgpt-web) com os consertos do WizardStudio, que
deixam as cenas pelo ChatGPT mais firmes:

- o código do turno (turn_token) copiado com uma letra errada não derruba mais o turno;
- a virada da meia-noite no meio de uma cena não derruba mais a conversa.

O launcher continua se atualizando sozinho pelo original. A cada 30 min um vigia confere e põe os consertos de volta
na versão nova. Se um dia um conserto não servir mais na versão nova, ele fica no original e anota o motivo no log.

## Instalar no Windows

Abra o **PowerShell** (não precisa ser administrador), cole e aperte Enter:

```powershell
irm https://raw.githubusercontent.com/Vadelo/codex-chatgpt-web/wizard/wizard/instalar.ps1 | iex
```

- Se o Codex Web GPT ainda não estiver no PC, o comando instala o oficial primeiro.
- Depois abra o Codex Web GPT e entre na sua conta do ChatGPT, como sempre.
- Rodar o comando de novo é seguro.

Para conferir: `%USERPROFILE%\.codex-chatgpt-web-wizard\porta.log`.

## Desinstalar os consertos

Apague `Codex Web WizardStudio.vbs` da pasta Inicializar do Windows (Win+R → `shell:startup`) e reinstale o
Codex Web GPT oficial.

## Linux

No terminal (sem sudo):

```sh
curl -fsSL https://raw.githubusercontent.com/Vadelo/codex-chatgpt-web/wizard/wizard/instalar.sh | sh
```

- Se o Codex Web GPT ainda não estiver no PC, instala o oficial primeiro (o `install-launcher.sh` do original).
- No Linux o launcher é um AppImage, que não deixa mudar os arquivos de dentro. Por isso o comando abre o AppImage
  numa pasta própria (`~/.codex-chatgpt-web-wizard/linux`), põe os consertos lá e faz o atalho `codex-web-gpt` rodar
  essa cópia, do mesmo jeito que o launcher faz quando o PC não tem FUSE. A atualização automática continua: depois
  dela, o vigia (timer do systemd ou crontab, a cada 30 min) conserta a versão nova.
- Se o launcher estiver aberto, ele é reaberto (só quando nenhuma conversa do Codex estiver rodando).

Para conferir: `~/.codex-chatgpt-web-wizard/porta.log`. Para voltar ao original: `systemctl --user disable --now
codex-web-wizard.timer` e rode o `install-launcher.sh` oficial de novo.
