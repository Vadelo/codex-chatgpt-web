// node --test wizard/porta-linux.test.mjs  (MOTOR_622=<pasta com app/cli.js original, manifest.json e runtime/> para o teste completo)
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { escreverAtalho, lerAtalho, portarLinux } from "./porta-linux.mjs";

const OFICIAL = `#!/bin/sh
set -eu
export CODEX_WEB_GPT_LAUNCHER_EXECUTABLE='/home/a/.local/bin/codex-web-gpt'
export CODEX_WEB_GPT_APPIMAGE='/home/a/.local/lib/codex-web-gpt/6.2.2/Codex Web GPT.AppImage'
exec '/home/a/.local/lib/codex-web-gpt/run-appimage' '/home/a/.local/lib/codex-web-gpt/6.2.2/Codex Web GPT.AppImage' "$@"
`;

describe("atalho do Linux", () => {
  it("lê o atalho oficial e o nosso", () => {
    assert.deepEqual(lerAtalho(OFICIAL), { appimage: "/home/a/.local/lib/codex-web-gpt/6.2.2/Codex Web GPT.AppImage", nosso: false });
    const nosso = escreverAtalho({ wrapper: "/w", appimage: "/x/it's.AppImage", appdir: "/d/squashfs-root" });
    assert.deepEqual(lerAtalho(nosso), { appimage: "/x/it's.AppImage", nosso: true });
    assert.match(nosso, /exec '\/d\/squashfs-root\/AppRun' "\$@"/);
    assert.match(nosso, /export APPDIR='\/d\/squashfs-root'/);
  });
});

const MOTOR = process.env.MOTOR_622;
describe("rodada completa (motor 6.2.2 de verdade, AppImage simulado)", { skip: !MOTOR && "sem MOTOR_622" }, () => {
  const home = mkdtempSync(join(tmpdir(), "wiz-linux-"));
  after(() => rmSync(home, { recursive: true, force: true }));
  const lib = join(home, ".local", "lib", "codex-web-gpt", "6.2.2");
  const app = join(lib, "Codex Web GPT.AppImage");
  const bin = join(home, ".local", "bin");
  const env = { CODEX_WEB_GPT_BIN_DIR: bin, CODEX_WEB_GPT_WIZARD_HOME: join(home, ".codex-chatgpt-web-wizard") };
  let extraidos = 0;
  let reinicios = 0;
  const deps = {
    extrair: (_a, dir) => {
      extraidos++;
      cpSync(MOTOR, join(dir, "squashfs-root", "resources", "runtime"), { recursive: true });
      writeFileSync(join(dir, "squashfs-root", "AppRun"), "#!/bin/sh\n");
    },
    ocupado: () => false,
    reiniciar: () => (reinicios++, "reaberto"),
  };

  it("conserta a cópia e troca o atalho", () => {
    mkdirSync(lib, { recursive: true });
    mkdirSync(bin, { recursive: true });
    writeFileSync(app, "AppImage falso");
    writeFileSync(join(bin, "codex-web-gpt"), OFICIAL.replaceAll("/home/a/.local/lib/codex-web-gpt/6.2.2/Codex Web GPT.AppImage", app));
    const r = portarLinux({ env, home, deps });
    assert.equal(r.feito, "portado");
    const cli = readFileSync(join(r.destino, "squashfs-root", "resources", "runtime", "app", "cli.js"), "utf8");
    assert.ok(cli.includes("function __wizTokenFix("));
    const at = lerAtalho(readFileSync(join(bin, "codex-web-gpt"), "utf8"));
    assert.deepEqual(at, { appimage: app, nosso: true });
    assert.ok(existsSync(join(env.CODEX_WEB_GPT_WIZARD_HOME, "linux", "atalho-original")));
    assert.equal(reinicios, 1);
  });

  it("a segunda rodada não refaz nada", () => {
    const r = portarLinux({ env, home, deps });
    assert.equal(r.feito, "ja-consertado");
    assert.equal(extraidos, 1);
  });

  it("depois da atualização do launcher (atalho oficial novo), conserta a versão nova", () => {
    const lib2 = join(home, ".local", "lib", "codex-web-gpt", "6.2.3");
    mkdirSync(lib2, { recursive: true });
    const app2 = join(lib2, "Codex Web GPT.AppImage");
    writeFileSync(app2, "AppImage falso 2");
    writeFileSync(join(bin, "codex-web-gpt"), OFICIAL.replaceAll("/home/a/.local/lib/codex-web-gpt/6.2.2/Codex Web GPT.AppImage", app2));
    const r = portarLinux({ env, home, deps });
    assert.equal(r.feito, "portado");
    assert.match(r.destino, /6\.2\.3-/);
    assert.equal(extraidos, 2);
    assert.equal(lerAtalho(readFileSync(join(bin, "codex-web-gpt"), "utf8")).appimage, app2);
  });
});
