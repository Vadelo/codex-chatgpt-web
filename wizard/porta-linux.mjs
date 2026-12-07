/**
 * Codex Web GPT do WizardStudio no Linux.
 *
 * No Linux o launcher é um AppImage (só leitura): o install-launcher.sh oficial o põe em
 * ~/.local/lib/codex-web-gpt/<versão>/Codex Web GPT.AppImage e escreve o atalho ~/.local/bin/codex-web-gpt, que roda
 * o AppImage. Ao se atualizar, o launcher baixa a versão nova para outra pasta e reescreve esse atalho.
 *
 * Aqui: quando o atalho aponta para um AppImage (instalação nova ou atualização), abrimos o AppImage numa pasta nossa,
 * consertamos o motor dentro dela (resources/runtime) e trocamos o atalho para rodar essa cópia do mesmo jeito que o
 * próprio launcher faz quando falta FUSE (APPIMAGE=… APPDIR=… AppRun). O atalho continua dizendo ao launcher onde está o
 * AppImage, então a atualização automática segue funcionando; depois dela, a próxima rodada conserta a versão nova.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, chmodSync, copyFileSync, openSync, readSync, closeSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { CASA, conferirMotor, lerJson, log, prepararMotor, VERSAO_CONSERTOS } from "./porta.mjs";

const MARCA = "# wizardstudio-codex-web";

export function caminhos(env = process.env, home = homedir()) {
  const bin = env.CODEX_WEB_GPT_BIN_DIR || join(home, ".local", "bin");
  return {
    wrapper: join(bin, "codex-web-gpt"),
    pasta: join(env.CODEX_WEB_GPT_WIZARD_HOME || CASA, "linux"),
    estado: join(env.CODEX_WEB_GPT_WIZARD_HOME || CASA, "estado-linux.json"),
  };
}

const aspas = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** Lê o atalho: o AppImage que ele roda e se já é o nosso. */
export function lerAtalho(texto) {
  const m = texto.match(/^export CODEX_WEB_GPT_APPIMAGE=(.+)$/m);
  if (!m) return null;
  let v = m[1].trim();
  if (v.startsWith("'")) v = v.slice(1, -1).replace(/'\\''/g, "'");
  else if (v.startsWith('"')) v = v.slice(1, -1);
  return { appimage: v, nosso: texto.includes(MARCA) };
}

/** O atalho nosso: mesmas variáveis do oficial + roda a cópia consertada como o fallback sem FUSE do launcher. */
export function escreverAtalho({ wrapper, appimage, appdir }) {
  return [
    "#!/bin/sh",
    MARCA,
    "set -eu",
    `export CODEX_WEB_GPT_LAUNCHER_EXECUTABLE=${aspas(wrapper)}`,
    `export CODEX_WEB_GPT_APPIMAGE=${aspas(appimage)}`,
    `export APPIMAGE=${aspas(appimage)}`,
    `export APPDIR=${aspas(appdir)}`,
    "unset APPIMAGE_EXTRACT_AND_RUN",
    `exec ${aspas(`${appdir}/AppRun`)} "$@"`,
    "",
  ].join("\n");
}

/** Identidade de um AppImage sem ler 190 MB: tamanho + hash do começo e do fim. */
function idDoAppImage(f) {
  const t = statSync(f).size;
  const h = createHash("sha256").update(String(t));
  const fd = openSync(f, "r");
  try {
    for (const pos of [0, Math.max(0, t - 1_048_576)]) {
      const b = Buffer.alloc(Math.min(1_048_576, t));
      readSync(fd, b, 0, b.length, pos);
      h.update(b);
    }
  } finally {
    closeSync(fd);
  }
  return h.digest("hex").slice(0, 12);
}

function extrairPadrao(appimage, dir) {
  mkdirSync(dir, { recursive: true });
  const env = { ...process.env };
  for (const k of ["APPIMAGE", "APPDIR", "ARGV0", "OWD", "APPIMAGE_EXTRACT_AND_RUN"]) delete env[k];
  try {
    execFileSync(appimage, ["--appimage-extract"], { cwd: dir, env, stdio: ["ignore", "ignore", "pipe"], timeout: 600_000, maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    // 2º jeito: pelo sh, como o install-launcher.sh oficial faz
    try {
      execFileSync("sh", ["-c", 'cd "$1" && "$2" --appimage-extract >/dev/null', "sh", dir, appimage], { env, stdio: ["ignore", "ignore", "pipe"], timeout: 600_000 });
    } catch (e2) {
      const err = (x) => `${x?.status ?? ""} ${x?.signal ?? ""} ${String(x?.stderr ?? "").slice(-300)}`.trim();
      throw new Error(`não consegui abrir o AppImage (${err(e)} | sh: ${err(e2)})`);
    }
  }
}

/** Processos do launcher rodando (o Electron do AppImage oficial ou da nossa cópia) e o ambiente gráfico de um deles. */
function processosDoLauncher(pasta) {
  const achados = [];
  for (const pid of readdirSync("/proc")) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    let cmd;
    try {
      cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ");
    } catch {
      continue;
    }
    const launcher = cmd.includes("Codex Web GPT.AppImage") || cmd.includes("codex-web-gpt-appimage-") || cmd.includes(pasta) || /\/\.mount_Codex[^/]*\//.test(cmd);
    const motor = /\.codex-chatgpt-web\/versions\/.*\/runtime\/bun/.test(cmd);
    if (launcher || motor) achados.push({ pid: Number(pid), launcher });
  }
  return achados;
}

function ambienteGrafico(procs) {
  for (const p of procs.filter((x) => x.launcher)) {
    try {
      const env = {};
      for (const kv of readFileSync(`/proc/${p.pid}/environ`, "utf8").split("\0")) {
        const i = kv.indexOf("=");
        if (i > 0) env[kv.slice(0, i)] = kv.slice(i + 1);
      }
      if (env.DISPLAY || env.WAYLAND_DISPLAY) return env;
    } catch {
      /* processo sumiu */
    }
  }
  return null;
}

function codexOcupadoLinux() {
  for (const pid of readdirSync("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const args = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      if (/(^|\/)codex$/.test(args[0] ?? "") || args.some((a, i) => i < 3 && /(^|\/)codex(\.js)?$/.test(a))) {
        if (args.includes("exec")) return true;
      }
    } catch {
      /* sumiu */
    }
  }
  return false;
}

/** Fecha o launcher que estiver aberto e abre pelo atalho (com o ambiente gráfico dele). Só se estava aberto. */
function reiniciarLinux(wrapper, pasta) {
  const procs = processosDoLauncher(pasta);
  if (!procs.some((p) => p.launcher)) return "fechado";
  const env = ambienteGrafico(procs);
  for (const p of procs) {
    try {
      process.kill(p.pid, "SIGTERM");
    } catch {
      /* já foi */
    }
  }
  const ate = Date.now() + 15_000;
  while (Date.now() < ate && processosDoLauncher(pasta).some((p) => p.launcher)) execFileSync("sleep", ["1"]);
  for (const p of processosDoLauncher(pasta)) {
    try {
      process.kill(p.pid, "SIGKILL");
    } catch {
      /* já foi */
    }
  }
  if (!env) return "sem-tela";
  spawn(wrapper, [], { detached: true, stdio: "ignore", env }).unref();
  return "reaberto";
}

/**
 * Uma rodada. `deps` só nos testes (extrair, conferir, reiniciar, ocupado).
 */
export function portarLinux({ env = process.env, home = homedir(), deps = {} } = {}) {
  const c = caminhos(env, home);
  const extrair = deps.extrair ?? extrairPadrao;
  const conferir = deps.conferir ?? conferirMotor;
  const ocupado = deps.ocupado ?? codexOcupadoLinux;
  const reiniciar = deps.reiniciar ?? reiniciarLinux;
  if (!existsSync(c.wrapper)) {
    log(`launcher não encontrado (${c.wrapper}); instale o Codex Web GPT com o install-launcher.sh oficial`);
    return { feito: "sem-launcher" };
  }
  const atalho = lerAtalho(readFileSync(c.wrapper, "utf8"));
  if (!atalho) {
    log(`não entendi o atalho ${c.wrapper}; nada feito`);
    return { feito: "atalho-estranho" };
  }
  const est = lerJson(c.estado, {});
  if (!existsSync(atalho.appimage)) {
    log(`o AppImage ${atalho.appimage} sumiu; abra o Codex Web GPT ou rode o install-launcher.sh oficial de novo`);
    return { feito: "sem-appimage" };
  }
  const versao = basename(dirname(atalho.appimage));
  const id = `${versao}-${idDoAppImage(atalho.appimage)}`;
  const destino = join(c.pasta, `${id}-${VERSAO_CONSERTOS}`);
  const appdir = join(destino, "squashfs-root");

  if (atalho.nosso && est.atual === destino && existsSync(join(appdir, "AppRun"))) {
    if (est.reiniciarPendente && !ocupado()) {
      const r = reiniciar(c.wrapper, c.pasta);
      writeFileSync(c.estado, JSON.stringify({ ...est, reiniciarPendente: false, reiniciadoEm: new Date().toISOString(), reinicio: r }, null, 2));
      log(`launcher: ${r}`);
    }
    return { feito: "ja-consertado", destino };
  }
  if (est.falhouEm === id + VERSAO_CONSERTOS) return { feito: "falhou-antes" };

  if (!existsSync(join(appdir, "AppRun"))) {
    const tmp = `${destino}.novo`;
    rmSync(tmp, { recursive: true, force: true });
    try {
      extrair(atalho.appimage, tmp);
      const motor = join(tmp, "squashfs-root", "resources", "runtime");
      if (!existsSync(join(motor, "manifest.json"))) throw new Error("o AppImage não tem resources/runtime/manifest.json");
      const novo = `${motor}.wizard-novo`;
      const man = prepararMotor(motor, novo);
      conferir(novo);
      rmSync(motor, { recursive: true, force: true });
      renameSync(novo, motor);
      rmSync(destino, { recursive: true, force: true });
      renameSync(tmp, destino);
      log(`portei ${man.appVersion} (consertos ${VERSAO_CONSERTOS}) em ${destino}`);
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true });
      log(`NÃO portei ${versao}: ${e?.message ?? e}. O launcher segue com o original.`);
      writeFileSync(c.estado, JSON.stringify({ ...est, falhouEm: id + VERSAO_CONSERTOS, motivo: String(e?.message ?? e) }, null, 2));
      return { feito: "falhou", motivo: String(e?.message ?? e) };
    }
  }

  if (!atalho.nosso) {
    mkdirSync(c.pasta, { recursive: true });
    copyFileSync(c.wrapper, join(c.pasta, "atalho-original"));
  }
  const prox = `${c.wrapper}.wizard-${process.pid}`;
  writeFileSync(prox, escreverAtalho({ wrapper: c.wrapper, appimage: atalho.appimage, appdir }));
  chmodSync(prox, 0o755);
  renameSync(prox, c.wrapper);

  for (const d of existsSync(c.pasta) ? readdirSync(c.pasta) : []) {
    const p = join(c.pasta, d);
    if (p !== destino && d !== "atalho-original") rmSync(p, { recursive: true, force: true });
  }
  const pendente = ocupado();
  const r = pendente ? "esperando o Codex terminar" : reiniciar(c.wrapper, c.pasta);
  writeFileSync(
    c.estado,
    JSON.stringify({ atual: destino, appimage: atalho.appimage, versaoConsertos: VERSAO_CONSERTOS, portadoEm: new Date().toISOString(), reiniciarPendente: pendente, reinicio: r }, null, 2),
  );
  log(`atalho aponta para a cópia consertada; launcher: ${r}`);
  return { feito: "portado", destino };
}

export async function principalLinux(arg) {
  if (arg === "--status") {
    const c = caminhos();
    const atalho = existsSync(c.wrapper) ? lerAtalho(readFileSync(c.wrapper, "utf8")) : null;
    console.log(JSON.stringify({ atalho: c.wrapper, ...atalho, versaoConsertos: VERSAO_CONSERTOS, estado: lerJson(c.estado, {}) }, null, 2));
    return;
  }
  portarLinux();
}
