import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { closestActiveToken, editDistance } from "../src/adapters/chatgpt-web/turn-broker";

const novo = () => `turn_${randomBytes(24).toString("base64url")}`;

describe("WizardStudio: turn_token copiado errado", () => {
  test("distância de edição", () => {
    expect(editDistance("abc", "abc")).toBe(0);
    expect(editDistance("abc", "ab")).toBe(1);
    expect(editDistance("abc", "aXc")).toBe(1);
    expect(editDistance("abcd", "Abdc")).toBe(3);
  });

  test("uma letra a menos (31 caracteres) acha o turno ativo", () => {
    const t = novo();
    const canais = new Map([[t, {}], [novo(), {}], [novo(), {}]]);
    const errado = t.slice(0, 20) + t.slice(21);
    expect(errado.length).toBe(36);
    expect(closestActiveToken(errado, canais)).toEqual({ token: t, distance: 1 });
  });

  test("maiúscula trocada e letra a mais também", () => {
    const t = novo();
    const canais = new Map([[t, {}]]);
    const c = t[10]!;
    const trocado = t.slice(0, 10) + (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()) + t.slice(11) + "x";
    expect(closestActiveToken(trocado, canais)?.token).toBe(t);
  });

  test("token de outro jeito, turno encerrado ou exato: não corrige", () => {
    const t = novo();
    expect(closestActiveToken(novo(), new Map([[t, {}]]))).toBeUndefined();
    expect(closestActiveToken(t.slice(1), new Map([[t, { completionCommitted: true }]]))).toBeUndefined();
    expect(closestActiveToken(t, new Map([[t, {}]]))).toBeUndefined();
    expect(closestActiveToken("turn_abc", new Map([[t, {}]]))).toBeUndefined();
  });

  test("dois turnos ativos parecidos: não adivinha", () => {
    const t = novo();
    const quase = t.slice(0, 30) + "ZZZZ" + t.slice(34);
    expect(closestActiveToken(t.slice(0, 20) + t.slice(21), new Map([[t, {}], [quase, {}]]))).toBeUndefined();
  });
});

describe("WizardStudio: token com o que a cópia do chat acrescenta", () => {
  test("barra do markdown, espaços, crase e turn_ esquecido", () => {
    const t = novo();
    const canais = new Map([[t, {}]]);
    expect(closestActiveToken(t.replace("turn_", String.raw`turn\_`), canais)?.token).toBe(t);
    expect(closestActiveToken(` ${t}\n`, canais)?.token).toBe(t);
    expect(closestActiveToken(`\`${t}\``, canais)?.token).toBe(t);
    expect(closestActiveToken(t.slice(5), canais)?.token).toBe(t);
  });
});
