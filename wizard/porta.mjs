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
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CASA = join(homedir(), ".codex-chatgpt-web-wizard");
const ESTADO = join(CASA, "estado.json");
const LOG = join(CASA, "porta.log");
/** Onde o instalador oficial pôs o launcher (registro do Windows); senão, a pasta padrão. */
function pastaDoLauncher() {
  if (process.env.CODEX_WEB_GPT_DIR) return process.env.CODEX_WEB_GPT_DIR;
  const padrao = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Programs", "Codex Web GPT");
  if (process.platform !== "win32" || existsSync(padrao)) return padrao;
  try {
    const out = execFileSync("reg", ["query", "HKCU\\Software\\d1a6026a-6210-588e-9a2b-da3936f94e02", "/v", "InstallLocation"], { encoding: "utf8" });
    const m = out.match(/InstallLocation\s+REG_\w+\s+(.+)/);
    if (m) return m[1].trim();
  } catch {
    /* não instalado */
  }
  return padrao;
}
const APP = pastaDoLauncher();
const EXE = join(APP, "Codex Web GPT.exe");
const MOTOR = join(APP, "resources", "runtime");

export function log(t) {
  mkdirSync(CASA, { recursive: true });
  const linha = `${new Date().toISOString()} ${t}`;
  console.log(linha);
  appendFileSync(LOG, linha + "\n");
}

export const lerJson = (f, padrao) => {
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
function __wizDeltaAmbiente(e,g){try{if(!g||!g.cwd)return;let b=e&&e._rawBody;if(typeof b==="string")b=JSON.parse(b);const inp=b&&Array.isArray(b.input)?b.input:[];const envs=[];for(const it of inp){if(!it||it.type!=="message"||it.role!=="user")continue;const cs=typeof it.content==="string"?[it.content]:Array.isArray(it.content)?it.content.map((c)=>c&&c.text):[];for(const t of cs)if(typeof t==="string"&&/^\s*<environment_context>[\s\S]*<\/environment_context>\s*$/.test(t))envs.push(t.trim())}const ult=envs.at(-1);if(!ult||/<\/?(?:cwd|environments)\b/i.test(ult)||!/<current_date>\d{4}-\d{2}-\d{2}<\/current_date>/.test(ult))return;const nz=(p)=>String(p).trim().replace(/\//g,"\\").replace(/\+$/,"").toLowerCase();const fs=(t)=>{const m=t.match(/<filesystem>[\s\S]*?<\/filesystem>/g);return m&&m.length===1?m[0].replace(/>\s+</g,"><"):void 0};const novo=fs(ult);const base=envs.slice(0,-1).reverse().find((t)=>{const c=[...t.matchAll(/<cwd>([^<]+)<\/cwd>/g)];return c.length===1&&nz(c[0][1])===nz(g.cwd)});if(!novo||!base||fs(base)!==novo)return;const rs=[...novo.matchAll(/<root>([^<]+)<\/root>/g)].map((m)=>nz(m[1]));const gs=new Set((g.roots||[]).map(nz));if(!rs.length||rs.some((r)=>!gs.has(r)))return;console.error("[chatgpt-web] wizard: environment delta without cwd (date change), reusing this thread's trusted environment");return{cwd:g.cwd,roots:g.roots,writableRoots:g.writableRoots,sandboxPolicy:g.sandboxPolicy,tools:e.context&&e.context.tools||[]}}catch{}}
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
    // teste p4 (2026-12-07, 00:00 em São Paulo): a data virou no meio do turno do animador; o Codex mandou um
    // environment_context só com o que mudou (data, sem cwd) e a ponte recusou 6 vezes ("unrecognized_current_context"),
    // derrubando o turno ("stream disconnected"). Agora, se o último bloco é só a data nova com as MESMAS pastas e
    // permissões do bloco anterior com cwd, a ponte usa o ambiente que ela já confirmou para essa conversa.
    nome: "meia-noite: bloco de ambiente só com a data nova não derruba o turno",
    aplicar: (s) => {
      const re = /(resolve\((\w+)\)\{let (\w+)=\w+\(\2\)[\s\S]{0,2500}?)if\(([^()]*)\)throw console\.warn\("\[chatgpt-web\] trusted_environment_recovery rejected=unrecognized_current_context"\),(\w+);/g;
      const achados = [...s.matchAll(re)];
      if (achados.length !== 1) return null;
      return s.replace(
        re,
        (_m, antes, e, t, cond, r) =>
          `${antes}if(${cond}){let __w;try{__w=__wizDeltaAmbiente(${e},this.get(${t}.threadId))}catch{}if(__w)return __w;throw console.warn("[chatgpt-web] trusted_environment_recovery rejected=unrecognized_current_context"),${r}}`,
      );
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
  // o texto do próprio arquivo: Node e Bun escrevem as funções de jeitos diferentes (toString daria versões diferentes)
  .update(readFileSync(fileURLToPath(import.meta.url), "utf8").replace(/\r\n/g, "\n"))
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
export function conferirMotor(dir) {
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

const contarArquivos = (d) => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;

/**
 * A cópia guardada do motor original está inteira: mesmo bundleId e o mesmo número de arquivos do instalado.
 * 2026-12-08: o vigia copiou o motor no meio da atualização 6.2.0 → 6.2.2 (1764 de 4908 arquivos, sem bun.exe) e,
 * com a cópia pela metade guardada, nunca mais portava a 6.2.2 (e só avisava da 1ª vez).
 */
export function guardaInteira(guarda, motor, bundleId) {
  const m = lerJson(join(guarda, "manifest.json"), null);
  try {
    return !!m && m.bundleId === bundleId && contarArquivos(guarda) === contarArquivos(motor);
  } catch {
    return false;
  }
}

function situacao() {
  const man = lerJson(join(MOTOR, "manifest.json"), null);
  const est = lerJson(ESTADO, {});
  const nosso = !!man && man.bundleId === est.consertadoBundleId;
  return { man, est, nosso, consertado: nosso && est.versaoConsertos === VERSAO_CONSERTOS };
}

async function principal() {
  const arg = process.argv[2] ?? "";
  if (process.platform === "linux") {
    const { principalLinux } = await import("./porta-linux.mjs");
    return principalLinux(arg);
  }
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
  if (!nosso && existsSync(guarda) && !guardaInteira(guarda, MOTOR, man.bundleId)) {
    log(`a cópia guardada de ${original} estava pela metade: copio de novo`);
    rmSync(guarda, { recursive: true, force: true });
  }
  if (!existsSync(guarda)) {
    if (nosso) throw new Error(`o original ${original} guardado sumiu: reinstale o Codex Web GPT`);
    const copiando = `${guarda}.copiando`;
    rmSync(copiando, { recursive: true, force: true });
    cpSync(MOTOR, copiando, { recursive: true, verbatimSymlinks: true });
    // o launcher pode estar se atualizando (arquivos ainda chegando): não guarda nem marca falha, tenta na próxima volta
    if (!guardaInteira(copiando, MOTOR, man.bundleId)) {
      rmSync(copiando, { recursive: true, force: true });
      log(`o motor ${man.appVersion} mudou durante a cópia (atualização em andamento?): tento de novo na próxima volta`);
      return;
    }
    renameSync(copiando, guarda);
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
