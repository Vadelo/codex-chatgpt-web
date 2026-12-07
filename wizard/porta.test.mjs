import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AJUDANTE, consertar } from "./porta.mjs";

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
  assert.doesNotMatch(s, /turn_\[A-Za-z0-9_-\]\{32\}\$\/,"Copy turn_token exactly/);
  assert.match(s, /\.min\(1\)\.max\(300\)/);
  assert.throws(() => consertar(s), /não encaixou/);
});
