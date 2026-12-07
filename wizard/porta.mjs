#!/usr/bin/env node
/**
 * Codex Web GPT do WizardStudio: segue o launcher original e aplica os nossos consertos em cada versão.
 *
 * O launcher (github.com/miuuyy/codex-chatgpt-web, MIT) se atualiza sozinho e traz o motor em
 * <instalação>/resources/runtime; ao abrir, ele copia esse motor para ~/.codex-chatgpt-web/versions/<versão>.
 * Este script confere o motor instalado; se for o original (versão nova ou reinstalada), aplica os consertos em cima
 * do arquivo publicado (que traz mudanças que não estão no código público), refaz o manifest e, quando nenhuma
 * conversa do Codex estiver rodando, reinicia o launcher para ele passar a usar o motor consertado.
 *
 *   node porta.mjs            confere e porta (o que a tarefa agendada roda a cada 30 min)
 *   node porta.mjs --status   só mostra a situação
 *   node porta.mjs --testar   aplica os consertos numa cópia e testa, sem instalar
 *
 * Se um conserto não achar o seu trecho (o original mudou demais), nada é instalado e o motivo vai para o log.
 */
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CASA = join(homedir(), ".codex-chatgpt-web-wizard");
const ESTADO = join(CASA, "estado.json");
const LOG = join(CASA, "porta.log");
const APP = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Programs", "Codex Web GPT");
const EXE = join(APP, "Codex Web GPT.exe");
const MOTOR = join(APP, "resources", "runtime");

function log(t) {
  mkdirSync(CASA, { recursive: true });
  const linha = `${new Date().toISOString()} ${t}`;
  console.log(linha);
  appendFileSync(LOG, linha + "\n");
}

const lerJson = (f, padrao) => {
  try {
    return JSON.parse(readFileSync(f, "utf8"));
  } catch {
    return padrao;
  }
};

/** O mesmo cálculo do launcher (launcher/electron/runtime-install.cjs, bundleIdFor). */
export function bundleIdFor(files) {
  const d = createHash("sha256");
  for (const f of files) {
    d.update(f.path);
    d.update("\0");
    d.update(String(f.size));
    d.update("\0");
    d.update(f.sha256);
    d.update("\0");
  }
  return d.digest("hex");
}

/**
 * Conserto 1 (relatório 12 do WizardStudio, teste 113 x 119 de 2026-12-06): o ChatGPT às vezes copia o turn_token
 * de 32 letras com uma errada ou a menos; todas as chamadas daquele turno eram recusadas e o modelo ficava relendo a
 * cena até 30 min. Aceita o token do turno ativo quando o copiado está a no máximo 3 letras dele e os outros turnos
 * ativos estão longe (tokens aleatórios ficam a ~40 letras uns dos outros). Mesmo conserto no código-fonte: ramo
 * wizard, src/adapters/chatgpt-web/turn-broker.ts (closestActiveToken).
 */
export const AJUDANTE = String.raw`
function __wizDist(a,b,cap){let p=Array.from({length:b.length+1},(_,j)=>j);for(let i=1;i<=a.length;i++){const r=[i];let m=i;for(let j=1;j<=b.length;j++){const v=Math.min(p[j]+1,r[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));r.push(v);if(v<m)m=v}if(m>cap)return m;p=r}return p[b.length]}
function __wizTokenFix(t,channels){try{if(typeof t!=="string"||channels.has(t))return t;let n=t.replace(/\\/g,"").replace(/[\s\u200b-\u200d\u2060\ufeff\`"'*]/g,"");if(n&&!n.startsWith("turn_")&&/^[A-Za-z0-9_-]{20,40}$/.test(n))n="turn_"+n;if(channels.has(n)){console.error("[chatgpt-web] wizard: turn token cleaned (chars="+t.length+"->"+n.length+")");return n}let best,bestD=1e9,second=1e9;for(const[c,ch]of channels){if(ch&&ch.completionCommitted)continue;if(Math.abs(c.length-n.length)>3)continue;const d=__wizDist(n,c,12);if(d<bestD){second=Math.min(second,bestD);bestD=d;best=c}else second=Math.min(second,d)}if(best&&bestD>0&&bestD<=3&&second>=12){console.error("[chatgpt-web] wizard: turn token miscopied (distance="+bestD+"), using the active turn's token");return best}console.error("[chatgpt-web] wizard: turn token unmatched (chars="+t.length+", prefix="+t.startsWith("turn_")+", backslash="+t.includes("\\")+", nearest="+(best?bestD:"none")+", active="+channels.size+")")}catch{}return t}
`;

export const CONSERTOS = [
  {
    // o formato rígido (turn_ + 32) barrava o token antes do broker, sem rastro no log (teste p3, 2026-12-07): agora
    // todo token chega ao broker, que limpa (barra, espaço, aspas), acha o turno parecido e registra o que não achou
    nome: "token copiado errado: o MCP não barra o token pelo formato",
    aplicar: (s) => {
      const re = /\.regex\(\/\^turn_\[A-Za-z0-9_-\]\{32\}\$\/,"Copy turn_token exactly[^"]*"\)/g;
      if ([...s.matchAll(re)].length !== 1) return null;
      return s.replace(re, ".min(1).max(300)");
    },
  },
  {
    nome: "token copiado errado: o broker acha o turno ativo mais parecido",
    aplicar: (s) => {
      const re = /(if\(typeof (\w+)!=="string"\|\|\2\.length===0\)throw Error\(\w+==="safe"\?"request id is required":"turn token is required"\);)(let \w+=this\.channels\.get\(\2\))/g;
      const achados = [...s.matchAll(re)];
      if (achados.length !== 1) return null;
      return s.replace(re, (_m, antes, tok, depois) => `${antes}${tok}=__wizTokenFix(${tok},this.channels);${depois}`);
    },
  },
  {
    nome: "funções do conserto no começo do arquivo",
    aplicar: (s) => {
      const cab = "#!/usr/bin/env bun\n// @bun\n";
      if (!s.startsWith(cab) || s.includes("function __wizTokenFix(")) return null;
      return cab + AJUDANTE.trim() + "\n" + s.slice(cab.length);
    },
  },
];

/** Muda quando os consertos mudam: o motor já consertado com consertos antigos é refeito a partir do original guardado. */
export const VERSAO_CONSERTOS = createHash("sha256")
  .update(AJUDANTE + CONSERTOS.map((c) => c.nome + c.aplicar.toString()).join("|"))
  .digest("hex")
  .slice(0, 12);

/** Aplica todos os consertos no texto do cli.js; erro com o nome do que não achou o seu trecho. */
export function consertar(cli) {
  let s = cli;
  for (const c of CONSERTOS) {
    const novo = c.aplicar(s);
    if (novo === null) throw new Error(`conserto não encaixou: ${c.nome}`);
    s = novo;
  }
  return s;
}

/** Copia o motor para `destino`, conserta o app/cli.js e refaz o manifest. Devolve o manifest novo. */
export function prepararMotor(origem, destino) {
  rmSync(destino, { recursive: true, force: true });
  cpSync(origem, destino, { recursive: true, verbatimSymlinks: true });
  const cliArq = join(destino, "app", "cli.js");
  const novo = Buffer.from(consertar(readFileSync(cliArq, "utf8")), "utf8");
  writeFileSync(cliArq, novo);
  const man = JSON.parse(readFileSync(join(destino, "manifest.json"), "utf8"));
  const reg = man.files.find((f) => f.path === "app/cli.js");
  if (!reg) throw new Error("manifest sem app/cli.js");
  reg.size = novo.length;
  reg.sha256 = createHash("sha256").update(novo).digest("hex");
  man.bundleId = bundleIdFor(man.files);
  writeFileSync(join(destino, "manifest.json"), JSON.stringify(man, null, 2) + "\n");
  return man;
}

/** O bun do próprio motor abre o cli.js consertado (pega erro de sintaxe antes de instalar). */
function conferirMotor(dir) {
  const bun = join(dir, "runtime", process.platform === "win32" ? "bun.exe" : "bun");
  const saida = execFileSync(bun, [join(dir, "app", "cli.js"), "--version"], { encoding: "utf8", timeout: 60_000 }).trim();
  const man = lerJson(join(dir, "manifest.json"), {});
  if (!saida.includes(man.appVersion)) throw new Error(`o motor consertado respondeu "${saida.slice(0, 120)}"`);
  return saida;
}

/** Conversas do Codex rodando agora (codex exec das cenas, da rede ou do próprio Victor). */
function codexOcupado() {
  if (process.platform !== "win32") return false;
  try {
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='codex.exe'\" | ForEach-Object { $_.CommandLine }"],
      { encoding: "utf8", timeout: 60_000 },
    );
    // `codex exec ...` (uma conversa); o Codex Desktop deixa um "exec-server" fixo, que não conta
    return out.split(/\r?\n/).some((l) => /(^|\s)exec(\s|$)/.test(l));
  } catch {
    return true;
  }
}

function reiniciarLauncher() {
  try {
    execFileSync("taskkill", ["/IM", "Codex Web GPT.exe", "/F"], { stdio: "ignore" });
  } catch {
    /* não estava aberto */
  }
  // o motor (bun.exe em ~/.codex-chatgpt-web/versions) sobrevive ao launcher e segura a pasta: na 1ª troca o
  // launcher abriu com "EPERM ... versions\\6.2.0-win32-x64.previous-..." (2026-12-07)
  try {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name='bun.exe'\" | Where-Object { $_.ExecutablePath -like '*\\.codex-chatgpt-web\\versions\\*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
      ],
      { stdio: "ignore", timeout: 60_000 },
    );
  } catch {
    /* nenhum motor aberto */
  }
  // espera o launcher sair antes de abrir de novo
  const ate = Date.now() + 20_000;
  while (Date.now() < ate) {
    try {
      const l = execFileSync("tasklist", ["/FI", "IMAGENAME eq Codex Web GPT.exe"], { encoding: "utf8" });
      if (!/Codex Web GPT\.exe/.test(l)) break;
    } catch {
      break;
    }
    execFileSync("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep -Seconds 1"]);
  }
  spawn(EXE, [], { detached: true, stdio: "ignore" }).unref();
}

function situacao() {
  const man = lerJson(join(MOTOR, "manifest.json"), null);
  const est = lerJson(ESTADO, {});
  const nosso = !!man && man.bundleId === est.consertadoBundleId;
  return { man, est, nosso, consertado: nosso && est.versaoConsertos === VERSAO_CONSERTOS };
}

async function principal() {
  const arg = process.argv[2] ?? "";
  if (!existsSync(join(MOTOR, "manifest.json"))) {
    log(`launcher não encontrado em ${APP}`);
    return;
  }
  const { man, est, nosso, consertado } = situacao();
  if (arg === "--status") {
    console.log(JSON.stringify({ versao: man.appVersion, bundleId: man.bundleId, consertado, versaoConsertos: VERSAO_CONSERTOS, estado: est }, null, 2));
    return;
  }
  if (arg === "--testar") {
    const tmp = join(CASA, "teste-motor");
    const novo = prepararMotor(nosso ? join(CASA, "originais", est.original) : MOTOR, tmp);
    log(`teste: ${novo.appVersion} consertado (${novo.bundleId.slice(0, 12)}), motor responde: ${conferirMotor(tmp)}`);
    return;
  }
  if (consertado) {
    if (est.reiniciarPendente) {
      if (codexOcupado()) return;
      log(`reiniciando o launcher para usar o motor consertado ${man.appVersion}`);
      reiniciarLauncher();
      writeFileSync(ESTADO, JSON.stringify({ ...est, reiniciarPendente: false, reiniciadoEm: new Date().toISOString() }, null, 2));
    }
    return;
  }
  // motor original (ou o nosso com consertos de antes): guarda o original, conserta e troca
  const original = nosso ? est.original : `${man.appVersion}-${man.bundleId.slice(0, 12)}`;
  const guarda = join(CASA, "originais", original);
  if (!existsSync(guarda)) {
    if (nosso) throw new Error(`o original ${original} guardado sumiu: reinstale o Codex Web GPT`);
    cpSync(MOTOR, guarda, { recursive: true, verbatimSymlinks: true });
  }
  const novoDir = `${MOTOR}.wizard-novo`;
  let novo;
  try {
    novo = prepararMotor(guarda, novoDir);
    conferirMotor(novoDir);
  } catch (e) {
    rmSync(novoDir, { recursive: true, force: true });
    if (est.falhouEm !== original) log(`NÃO portei a versão ${man.appVersion}: ${e.message}. O launcher segue com o original.`);
    writeFileSync(ESTADO, JSON.stringify({ ...est, falhouEm: original, motivo: String(e.message) }, null, 2));
    return;
  }
  const velho = `${MOTOR}.wizard-velho`;
  rmSync(velho, { recursive: true, force: true });
  renameSync(MOTOR, velho);
  try {
    renameSync(novoDir, MOTOR);
  } catch (e) {
    renameSync(velho, MOTOR);
    throw e;
  }
  rmSync(velho, { recursive: true, force: true });
  writeFileSync(
    ESTADO,
    JSON.stringify(
      { original, consertadoBundleId: novo.bundleId, versao: novo.appVersion, versaoConsertos: VERSAO_CONSERTOS, portadoEm: new Date().toISOString(), reiniciarPendente: true },
      null,
      2,
    ),
  );
  log(`portei ${man.appVersion} (consertos ${VERSAO_CONSERTOS}, ${original} -> ${novo.bundleId.slice(0, 12)}); reinicio o launcher quando nenhuma conversa do Codex estiver rodando`);
  if (!codexOcupado()) {
    reiniciarLauncher();
    writeFileSync(ESTADO, JSON.stringify({ ...lerJson(ESTADO, {}), reiniciarPendente: false, reiniciadoEm: new Date().toISOString() }, null, 2));
    log("launcher reiniciado");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((e) => {
    log(`erro: ${e?.stack ?? e}`);
    process.exitCode = 1;
  });
}
