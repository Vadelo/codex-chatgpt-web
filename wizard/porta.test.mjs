import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AJUDANTE, consertar, guardaInteira } from "./porta.mjs";

const fix = new Function(`${AJUDANTE}; return __wizTokenFix;`)();
const novo = () => `turn_${randomBytes(24).toString("base64url")}`;

test("o ajudante acha o turno ativo com uma letra a menos e não adivinha nos outros casos", () => {
  const t = novo();
  const canais = new Map([[t, {}], [novo(), {}], [novo(), { completionCommitted: true }]]);
  assert.equal(fix(t.slice(0, 20) + t.slice(21), canais), t);
  assert.equal(fix(t, canais), t);
  const outro = novo();
  assert.equal(fix(outro, canais), outro);
  const fechado = novo();
  assert.equal(fix(fechado.slice(1), new Map([[fechado, { completionCommitted: true }]])), fechado.slice(1));
  const quase = t.slice(0, 30) + "ZZZZ" + t.slice(34);
  const errado = t.slice(0, 20) + t.slice(21);
  assert.equal(fix(errado, new Map([[t, {}], [quase, {}]])), errado);
});

test("os consertos encaixam no cli.js publicado (a cópia original guardada), uma vez cada", () => {
  const casa = join(homedir(), ".codex-chatgpt-web-wizard", "originais");
  const versoes = existsSync(casa) ? readdirSync(casa) : [];
  const app = versoes.length
    ? join(casa, versoes.sort().at(-1), "app", "cli.js")
    : join(process.env.LOCALAPPDATA, "Programs", "Codex Web GPT", "resources", "runtime", "app", "cli.js");
  const s = consertar(readFileSync(app, "utf8"));
  assert.equal(s.split("__wizTokenFix(").length - 1, 2);
  assert.equal(s.split("__wizDeltaAmbiente(").length - 1, 2);
  assert.doesNotMatch(s, /turn_\[A-Za-z0-9_-\]\{32\}\$\/,"Copy turn_token exactly/);
  assert.match(s, /\.min\(1\)\.max\(300\)/);
  assert.throws(() => consertar(s), /não encaixou/);
});

const delta = new Function(`${AJUDANTE}; return __wizDeltaAmbiente;`)();
const PASTA = String.raw`C:\Users\Administrador\wizardtube\testes-planos-e-passagens\testes\teste-113-vs-119\saida-ponte-nossa\cenas\p4-98f6bd2065bb`;
const FS = `<filesystem><workspace_roots><root>${PASTA}</root></workspace_roots><permission_profile type="managed"><file_system type="restricted"><entry access="read"><special>:root</special></entry></file_system></permission_profile></filesystem>`;
const CHEIO = `<environment_context>\n  <cwd>${PASTA}</cwd>\n  <shell>powershell</shell>\n  <current_date>2026-12-06</current_date>\n  <timezone>America/Sao_Paulo</timezone>\n  ${FS}\n</environment_context>`;
const SO_DATA = (fs = FS) => `<environment_context>\n  <current_date>2026-12-07</current_date>\n  <timezone>America/Sao_Paulo</timezone>\n  ${fs}\n</environment_context>`;
const msg = (text) => ({ type: "message", role: "user", id: "m", content: [{ type: "input_text", text }] });
const pedido = (...ambientes) => ({
  _rawBody: { input: [msg(ambientes[0]), msg("faça a cena"), { type: "function_call", name: "salvar_cena" }, { type: "function_call_output" }, ...ambientes.slice(1).map(msg)] },
  context: { tools: ["t"] },
});
const GUARDADO = { cwd: PASTA, roots: [PASTA], writableRoots: [], sandboxPolicy: { type: "readOnly" } };

test("meia-noite (p4, 2026-12-07): só a data nova reaproveita o ambiente já confirmado da conversa", () => {
  const r = delta(pedido(CHEIO, SO_DATA()), GUARDADO);
  assert.equal(r?.cwd, PASTA);
  assert.deepEqual(r.sandboxPolicy, { type: "readOnly" });
  assert.deepEqual(r.tools, ["t"]);
  // corpo em texto também
  assert.equal(delta({ ...pedido(CHEIO, SO_DATA()), _rawBody: JSON.stringify(pedido(CHEIO, SO_DATA())._rawBody) }, GUARDADO)?.cwd, PASTA);
});

test("meia-noite: qualquer outra mudança continua recusada", () => {
  // sem conversa confirmada
  assert.equal(delta(pedido(CHEIO, SO_DATA()), undefined), undefined);
  // permissões mudaram
  assert.equal(delta(pedido(CHEIO, SO_DATA(FS.replace('access="read"', 'access="write"'))), GUARDADO), undefined);
  // pasta mudou
  const outra = FS.replaceAll(PASTA, String.raw`C:\outra`);
  assert.equal(delta(pedido(CHEIO, SO_DATA(outra)), GUARDADO), undefined);
  // o último bloco tem cwd (não é só a data)
  assert.equal(delta(pedido(CHEIO, CHEIO), GUARDADO), undefined);
  // sem o bloco anterior com cwd no pedido
  assert.equal(delta(pedido(SO_DATA(), SO_DATA()), GUARDADO), undefined);
  // cwd guardado é de outra pasta
  assert.equal(delta(pedido(CHEIO, SO_DATA()), { ...GUARDADO, cwd: String.raw`C:\outra` }), undefined);
});

test("cópia guardada pela metade (atualização em andamento) não conta como inteira", () => {
  const base = mkdtempSync(join(tmpdir(), "porta-guarda-"));
  const fazer = (nome, arquivos, bundleId) => {
    const d = join(base, nome);
    mkdirSync(join(d, "runtime"), { recursive: true });
    writeFileSync(join(d, "manifest.json"), JSON.stringify({ bundleId }));
    for (const a of arquivos) writeFileSync(join(d, "runtime", a), "x");
    return d;
  };
  const motor = fazer("motor", ["bun.exe", "cli.js", "a.js"], "b1");
  assert.equal(guardaInteira(fazer("inteira", ["bun.exe", "cli.js", "a.js"], "b1"), motor, "b1"), true);
  assert.equal(guardaInteira(fazer("metade", ["cli.js"], "b1"), motor, "b1"), false);
  assert.equal(guardaInteira(fazer("outra", ["bun.exe", "cli.js", "a.js"], "b0"), motor, "b1"), false);
  assert.equal(guardaInteira(join(base, "nao-existe"), motor, "b1"), false);
});
