// bun test hooks/opencode-fnr-maske.test.js
//
// Kjører pluginen slik opencode v2 gjør: setup(ctx) med en falsk ctx som tar
// vare på hookene, og så hookene med hendelser i formen P0 målte på 2.4.2.
// Maskeren er den ekte `fnr-guard masker` (FNR_GUARD_BIN, standard
// ~/source/nav/fnr-guard). Numrene lages mens testene kjører, og ingen
// forventning skriver et nummer ut: de sjekker bare sant/usant.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const HER = import.meta.dir;
const mod = await import(join(HER, "opencode-fnr-maske.js"));
const felles = await import(join(HER, "fnr-maske-felles.mjs"));
const BIN = process.env.FNR_GUARD_BIN || join(homedir(), "source", "nav", "fnr-guard", "bin", "fnr-guard.mjs");
const SKALL = join(HER, "fnr-maske-skall");

const tmp = mkdtempSync(join(tmpdir(), "oc-fnr-maske-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const HJEM = join(tmp, "hjem");
const ROT = join(tmp, "source", "nav");
const REPO = join(ROT, "repo");
const UTENFOR = join(tmp, "annet");
for (const d of [HJEM, REPO, UTENFOR]) mkdirSync(d, { recursive: true });
writeFileSync(join(HJEM, "navn.txt"), "Oppdiktet Navnesen\n");

const stub = (navn, kode) => {
  const f = join(tmp, navn);
  writeFileSync(f, kode);
  return f;
};
const FEILER = stub("feiler.mjs", "process.stdin.resume(); process.stdin.on('end', () => process.exit(2));");
const TREG = stub("treg.mjs", "setTimeout(() => {}, 20000);");
const SPISER = stub("spiser.mjs", "let s=''; process.stdin.on('data', d => s += d); process.stdin.on('end', () => process.stdout.write(s.replace(/\\x00fnrmaskeskille[0-9a-z]+\\x00/g, '')));");

const ENV = { FNR_MASKE_ROT: ROT, FNR_GUARD_BIN: BIN, FNR_GUARD_HJEM: HJEM };
let lagret;
beforeEach(() => {
  lagret = Object.fromEntries(["FNR_MASKE_ROT", "FNR_GUARD_BIN", "FNR_GUARD_HJEM", "FNR_MASKE_NODE"].map((k) => [k, process.env[k]]));
  Object.assign(process.env, ENV);
  delete process.env.FNR_MASKE_NODE;
});
afterEach(() => {
  for (const [k, v] of Object.entries(lagret)) v === undefined ? delete process.env[k] : (process.env[k] = v);
});

// ---------- numre ----------

const V1 = [3, 7, 6, 1, 8, 9, 4, 5, 2];
const V2 = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
const kontroll = (sifre, vekter) => {
  const k = 11 - (vekter.reduce((s, v, i) => s + v * sifre[i], 0) % 11);
  return k === 11 ? 0 : k;
};
function lagNummer({ d = false } = {}) {
  for (;;) {
    const p = (n, l) => String(n).padStart(l, "0");
    const sifre = [...`${p(1 + Math.floor(Math.random() * 28) + (d ? 40 : 0), 2)}${p(1 + Math.floor(Math.random() * 12), 2)}${p(50 + Math.floor(Math.random() * 50), 2)}${p(Math.floor(Math.random() * 500), 3)}`].map(Number);
    const k1 = kontroll(sifre, V1);
    if (k1 === 10) continue;
    const k2 = kontroll([...sifre, k1], V2);
    if (k2 === 10) continue;
    return [...sifre, k1, k2].join("");
  }
}
const FNR = lagNummer();
let FNR_TALL;
do FNR_TALL = lagNummer(); while (FNR_TALL.startsWith("0"));
const DNR = lagNummer({ d: true });
const harNummer = (v) => {
  const s = typeof v === "string" ? v : JSON.stringify(v, (_k, x) => (typeof x === "number" ? String(x) : x));
  return s.includes(FNR) || s.includes(DNR) || s.includes(FNR_TALL);
};
const TOKEN = /‹fnr:k[0-9a-f]{6,}›/;

// ---------- pluginen ----------

async function oppsett(mappe = REPO) {
  const hooks = {};
  const domene = (navn) => ({ hook: async (h, f) => void (hooks[`${navn}.${h}`] = f) });
  await mod.default.setup({ location: { directory: mappe }, shell: domene("shell"), tool: domene("tool"), session: domene("session") });
  return hooks;
}
const kall = (cwd = REPO, command = "cat data.json", shell = "/bin/zsh", env = {}) => ({ command, cwd, timeout: 0, shell, env: { TERM: "xterm-256color", ...env } });
const lesResultat = (tekst) => ({
  output: { type: "text", offset: 1, content: tekst },
  content: [{ type: "text", text: `Read file data.json\n1: ${tekst}` }],
  metadata: { truncated: false },
});
const person = () => `{"ident": "${FNR}", "fornavn": "Testine", "etternavn": "Oppdiktesen"}`;

describe("setup", () => {
  test("eksporterer bare default med id", () => {
    expect(Object.keys(mod)).toEqual(["default"]);
    expect(mod.default.id).toBe("rune.fnr-maske");
  });

  test("kaster når ctx mangler en av hookene, så plugin-sjekken viser failed", async () => {
    for (const mangler of ["shell", "tool", "session"]) {
      const ctx = { location: { directory: REPO }, shell: { hook: async () => {} }, tool: { hook: async () => {} }, session: { hook: async () => {} } };
      delete ctx[mangler];
      await expect(mod.default.setup(ctx)).rejects.toThrow(`ctx.${mangler}.hook`);
    }
  });

  test("registrerer de tre hookene (D8), compaction, generate og title, og execute.before for bakgrunn", async () => {
    expect(Object.keys(await oppsett()).sort()).toEqual(
      ["session.compaction", "session.context", "session.generate", "session.title", "shell.create.before", "tool.execute.after", "tool.execute.before"].sort(),
    );
  });
});

describe("shell create.before", () => {
  test("bytter skallet, lar kommandoen stå og slår av farger (D11)", async () => {
    const h = await oppsett();
    const inv = kall();
    await h["shell.create.before"](inv);
    expect(inv.shell).toBe(join(SKALL, "zsh"));
    expect(inv.command).toBe("cat data.json");
    expect(inv.env).toMatchObject({
      NO_COLOR: "1",
      TERM: "dumb",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "color.ui",
      GIT_CONFIG_VALUE_0: "never",
      FNR_MASKE_EKTE_SKALL: "/bin/zsh",
      FNR_GUARD_BIN: BIN,
      FNR_GUARD_HJEM: HJEM,
      FNR_MASKE_LINJE: "",
    });
    expect(existsSync(inv.env.FNR_MASKE_NODE)).toBe(true);
  });

  test("color.ui legges etter brukerens egne GIT_CONFIG_*", async () => {
    const h = await oppsett();
    const inv = kall(REPO, "git log", "/bin/bash", { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "a.b", GIT_CONFIG_VALUE_0: "1", GIT_CONFIG_KEY_1: "c.d", GIT_CONFIG_VALUE_1: "2" });
    await h["shell.create.before"](inv);
    expect(inv.shell).toBe(join(SKALL, "bash"));
    expect(inv.env).toMatchObject({ GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "a.b", GIT_CONFIG_KEY_1: "c.d", GIT_CONFIG_KEY_2: "color.ui", GIT_CONFIG_VALUE_2: "never" });
  });

  test("background: true gir --linje én gang", async () => {
    const h = await oppsett();
    await h["tool.execute.before"]({ tool: "shell", input: { command: "sleep 1; cat data.json", background: true } });
    const a = kall(REPO, "sleep 1; cat data.json");
    const b = kall(REPO, "sleep 1; cat data.json");
    await h["shell.create.before"](a);
    await h["shell.create.before"](b);
    expect(a.env.FNR_MASKE_LINJE).toBe("1");
    expect(b.env.FNR_MASKE_LINJE).toBe("");
  });

  test("utenfor rota går kallet rett gjennom, men en kommando som nevner rota, pakkes inn", async () => {
    const h = await oppsett(UTENFOR);
    const rett = kall(UTENFOR);
    await h["shell.create.before"](rett);
    expect(rett.shell).toBe("/bin/zsh");
    expect(rett.env).toEqual({ TERM: "xterm-256color" });
    const nevner = kall(UTENFOR, `cat ${REPO}/data.json`);
    await h["shell.create.before"](nevner);
    expect(nevner.shell).toBe(join(SKALL, "zsh"));
    const cwd = kall(REPO);
    await h["shell.create.before"](cwd);
    expect(cwd.shell).toBe(join(SKALL, "zsh"));
  });

  test("et skall som ikke støttes, en manglende maskerer eller node avviser kommandoen (D7)", async () => {
    const h = await oppsett();
    await expect(h["shell.create.before"](kall(REPO, "ls", "/opt/homebrew/bin/fish"))).rejects.toThrow("støttes ikke");
    process.env.FNR_GUARD_BIN = join(tmp, "finnes-ikke.mjs");
    await expect(h["shell.create.before"](kall())).rejects.toThrow("fant ikke maskeren");
    process.env.FNR_GUARD_BIN = BIN;
    process.env.FNR_MASKE_NODE = join(tmp, "ikke-node");
    await expect(h["shell.create.before"](kall())).rejects.toThrow("fant ikke node");
  });

  test("et skall som alt er byttet, røres ikke", async () => {
    const h = await oppsett();
    const inv = kall(REPO, "ls", join(SKALL, "zsh"));
    await h["shell.create.before"](inv);
    expect(inv.shell).toBe(join(SKALL, "zsh"));
    expect(inv.env.FNR_MASKE_EKTE_SKALL).toBeUndefined();
  });
});

describe("innpakningen", () => {
  /** Kjør kommandoen slik opencode gjør etter create.before: skallet + `+o nomatch -c` for zsh. */
  async function kjør(command, { bakgrunn = false, env } = {}) {
    const h = await oppsett();
    if (bakgrunn) await h["tool.execute.before"]({ tool: "shell", input: { command, background: true } });
    const inv = kall(REPO, command);
    await h["shell.create.before"](inv);
    const r = spawnSync(inv.shell, ["+o", "nomatch", "-c", inv.command], { cwd: REPO, env: env ?? { ...process.env, ...inv.env }, encoding: "utf8" });
    return { status: r.status, ut: r.stdout, feil: r.stderr };
  }

  test("stdout og stderr maskeres, navnelaget virker og exit-koden beholdes", async () => {
    writeFileSync(join(REPO, "data.json"), person());
    const r = await kjør(`cat data.json; echo ${DNR} >&2; exit 3`);
    expect(r.status).toBe(3);
    expect(harNummer(r.ut + r.feil)).toBe(false);
    expect(TOKEN.test(r.ut)).toBe(true);
    expect(r.ut.includes("Testine")).toBe(false);
    expect(r.ut.includes("‹navn›")).toBe(true);
  });

  test("bakgrunn gir --linje: numrene maskeres, navnelaget ikke (D13)", async () => {
    writeFileSync(join(REPO, "data.json"), person());
    const r = await kjør("cat data.json", { bakgrunn: true });
    expect(harNummer(r.ut)).toBe(false);
    expect(r.ut.includes("Testine")).toBe(true);
  });

  test("brukerens egne rør beholder exit-koden sin (pipefail gjelder bare innpakningen)", async () => {
    expect((await kjør("yes | head -1")).status).toBe(0);
  });

  test("feiler maskeren, er exit-koden ikke 0", async () => {
    const h = await oppsett();
    const inv = kall(REPO, "echo hei");
    await h["shell.create.before"](inv);
    const r = spawnSync(inv.shell, ["+o", "nomatch", "-c", inv.command], { env: { ...process.env, ...inv.env, FNR_GUARD_BIN: FEILER }, encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stdout).toBe("");
  });

  test("uten variablene fra pluginen kjører ikke kommandoen (D7)", () => {
    const merke = join(tmp, "kjorte");
    const r = spawnSync(join(SKALL, "zsh"), ["+o", "nomatch", "-c", `touch ${merke}`], { env: { PATH: process.env.PATH }, encoding: "utf8" });
    expect(r.status).toBe(126);
    expect(existsSync(merke)).toBe(false);
  });

  test("lenkene zsh, bash og sh peker på samme skript", () => {
    for (const s of ["zsh", "bash", "sh"]) {
      const r = spawnSync(join(SKALL, s), ["-c", "echo ok"], { env: { PATH: process.env.PATH }, encoding: "utf8" });
      expect(r.status).toBe(126);
    }
  });
});

describe("tool execute.after", () => {
  test("Read: hver streng maskeres på stedet, formen og andre tall beholdes", async () => {
    const h = await oppsett();
    const result = lesResultat(person());
    const content = result.content;
    const e = { tool: "read", status: "completed", input: { path: "data.json" }, result };
    await h["tool.execute.after"](e);
    expect(e.result).toBe(result);
    expect(e.result.content).toBe(content);
    expect(harNummer(e.result)).toBe(false);
    expect(TOKEN.test(e.result.output.content)).toBe(true);
    expect(e.result.output.type).toBe("text");
    expect(e.result.output.offset).toBe(1);
    expect(e.result.metadata.truncated).toBe(false);
  });

  test("navnelaget ser hele resultatet: nummer i output, navn i content", async () => {
    const h = await oppsett();
    const e = { tool: "grep", status: "completed", input: {}, result: { output: [{ text: `"ident": "${FNR}"` }], content: [{ type: "text", text: '"fornavn": "Testine"' }] } };
    await h["tool.execute.after"](e);
    expect(JSON.stringify(e.result).includes("Testine")).toBe(false);
  });

  test("nøkler og heltall med 11 sifre maskeres", async () => {
    const h = await oppsett();
    const e = { tool: "x", status: "completed", input: {}, result: { output: { [DNR]: 1, tall: Number(FNR_TALL), lite: 42 }, content: [] } };
    await h["tool.execute.after"](e);
    expect(harNummer(e.result)).toBe(false);
    expect(e.result.output.lite).toBe(42);
  });

  test("utenfor rota går resultatet rett gjennom, men en sti under rota maskeres", async () => {
    const h = await oppsett(UTENFOR);
    const rett = { tool: "read", status: "completed", input: { path: join(UTENFOR, "a.json") }, result: lesResultat(person()) };
    await h["tool.execute.after"](rett);
    expect(harNummer(rett.result)).toBe(true);
    const under = { tool: "read", status: "completed", input: { path: join(REPO, "data.json") }, result: lesResultat(person()) };
    await h["tool.execute.after"](under);
    expect(harNummer(under.result)).toBe(false);
  });

  for (const [hva, bin] of [["feiler", FEILER], ["spiser skillet", SPISER], ["mangler", join(tmp, "finnes-ikke.mjs")]]) {
    test(`maskeren ${hva}: resultatet holdes tilbake og beholder type (D7)`, async () => {
      const h = await oppsett();
      process.env.FNR_GUARD_BIN = bin;
      const e = { tool: "read", status: "completed", input: {}, result: { ...lesResultat(person()), ekstra: "to" } };
      await h["tool.execute.after"](e);
      expect(harNummer(e.result)).toBe(false);
      expect(e.result.output.type).toBe("text");
      expect(e.result.content[0]).toEqual({ type: "text", text: felles.HOLDT_TILBAKE });
    });
  }

  test("maskeren bruker over 5 sekunder: resultatet holdes tilbake", async () => {
    const h = await oppsett();
    process.env.FNR_GUARD_BIN = TREG;
    const e = { tool: "read", status: "completed", input: {}, result: lesResultat(person()) };
    const start = Date.now();
    await h["tool.execute.after"](e);
    expect(Date.now() - start).toBeLessThan(8000);
    expect(harNummer(e.result)).toBe(false);
  }, 15000);

  test("dypere enn 64 nivåer: resultatet holdes tilbake", async () => {
    const h = await oppsett();
    let dypt = { tekst: FNR };
    for (let i = 0; i < 70; i++) dypt = { neste: dypt };
    const e = { tool: "x", status: "completed", input: {}, result: { output: dypt, content: [] } };
    await h["tool.execute.after"](e);
    expect(harNummer(e.result)).toBe(false);
  });

  test("feil: message med bare getter, metadata og årsaken maskeres", async () => {
    const h = await oppsett();
    class VerktøyFeil {
      constructor(m) {
        this._m = m;
        this.metadata = { sti: FNR };
        this.error = new Error(`årsak ${DNR}`);
      }
      get message() {
        return this._m;
      }
    }
    const err = new VerktøyFeil(`fant ikke ${FNR}`);
    const e = { tool: "read", status: "error", input: {}, error: err };
    await h["tool.execute.after"](e);
    expect(e.error).toBe(err);
    expect(harNummer(err.message)).toBe(false);
    expect(TOKEN.test(err.message)).toBe(true);
    expect(harNummer(err.metadata)).toBe(false);
    expect(harNummer(err.error.message)).toBe(false);
  });

  test("feil og maskeren feiler: meldingen holdes tilbake", async () => {
    const h = await oppsett();
    process.env.FNR_GUARD_BIN = FEILER;
    const err = new Error(`fant ikke ${FNR}`);
    await h["tool.execute.after"]({ tool: "read", status: "error", input: {}, error: err });
    expect(err.message).toBe(felles.HOLDT_TILBAKE);
  });

  test("en feil som ikke kan skrives om, kaster (opencode stopper kallet)", async () => {
    const h = await oppsett();
    const err = Object.freeze({ message: `fant ikke ${FNR}` });
    await expect(h["tool.execute.after"]({ tool: "read", status: "error", input: {}, error: err })).rejects.toThrow();
  });
});

describe("session context", () => {
  class Del {
    constructor(text) {
      this.type = "text";
      this.text = text;
    }
  }
  const hendelse = (tekst) => ({
    sessionID: "ses_1",
    system: [new Del("Du er en agent.")],
    messages: [{ role: "user", content: [new Del(tekst)] }, { role: "assistant", content: [{ type: "tool-call", input: { n: Number(FNR_TALL) } }] }],
  });

  test("system og meldinger maskeres på stedet, klasseinstanser beholdes", async () => {
    const h = await oppsett();
    const e = hendelse(`AGENTS.md: ${person()}`);
    const del = e.messages[0].content[0];
    e.system.push(new Del(`kontakt ${DNR}`));
    await h["session.context"](e);
    expect(e.messages[0].content[0]).toBe(del);
    expect(del instanceof Del).toBe(true);
    expect(harNummer(e)).toBe(false);
    expect(JSON.stringify(e).includes("Testine")).toBe(false);
  });

  test("compaction, generate og title masker på samme måte", async () => {
    const h = await oppsett();
    for (const navn of ["compaction", "generate", "title"]) {
      const e = hendelse(person());
      await h[`session.${navn}`](e);
      expect(harNummer(e)).toBe(false);
    }
  });

  test("utenfor rota: uendret, med mindre meldingene nevner rota (systemteksten teller ikke)", async () => {
    const h = await oppsett(UTENFOR);
    const rett = hendelse(person());
    rett.system.push(new Del(`Instructions from: ${ROT}/CLAUDE.md`));
    await h["session.context"](rett);
    expect(harNummer(rett)).toBe(true);
    const nevner = hendelse(`se ${REPO}/data.json: ${person()}`);
    await h["session.context"](nevner);
    expect(harNummer(nevner)).toBe(false);
  });

  test("maskeren feiler: kaster uten sifre, og forespørselen sendes ikke (D7)", async () => {
    const h = await oppsett();
    process.env.FNR_GUARD_BIN = FEILER;
    const e = hendelse(person());
    let feil;
    try {
      await h["session.context"](e);
    } catch (x) {
      feil = x;
    }
    expect(feil?.message).toContain("forespørselen sendes ikke umaskert");
    expect(/\d/.test((feil?.message ?? "x").replace("(D7)", ""))).toBe(false);
  });
});

describe("fix-runde 1 batch 1", () => {
  const PRIVAT = join(tmp, "source", "private", "x");
  mkdirSync(PRIVAT, { recursive: true });

  test("relativ workdir inn under rota: skallet byttes", async () => {
    const h = await oppsett(PRIVAT);
    const inv = kall("../../nav/repo", "cat data.json");
    await h["shell.create.before"](inv);
    expect(inv.shell).toBe(join(SKALL, "zsh"));
  });

  test("relativ workdir inn under rota: resultatet maskeres", async () => {
    const h = await oppsett(PRIVAT);
    const e = { tool: "shell", status: "completed", input: { command: "cat data.json", workdir: "../../nav/repo" }, result: lesResultat(person()) };
    await h["tool.execute.after"](e);
    expect(harNummer(e.result)).toBe(false);
  });

  test("workdir med ~ inn under rota: skallet byttes", async () => {
    const gammel = process.env.HOME;
    process.env.HOME = tmp;
    try {
      const h = await oppsett(PRIVAT);
      const inv = kall("~/source/./nav/repo", "cat data.json");
      await h["shell.create.before"](inv);
      expect(inv.shell).toBe(join(SKALL, "zsh"));
    } finally {
      process.env.HOME = gammel;
    }
  });

  test("en bakgrunnsoppføring tatt av et kall utenfor rota, gir ikke --linje til neste kall under rota", async () => {
    const h = await oppsett(PRIVAT);
    await h["tool.execute.before"]({ tool: "shell", input: { command: "cat data.json", background: true } });
    await h["shell.create.before"](kall(PRIVAT, "cat data.json"));
    const inv = kall(REPO, "cat data.json");
    await h["shell.create.before"](inv);
    expect(inv.shell).toBe(join(SKALL, "zsh"));
    expect(inv.env.FNR_MASKE_LINJE).toBe("");
  });

  test("en bakgrunnsoppføring som aldri nådde create.before, går ut etter noen sekunder", async () => {
    const { setSystemTime } = await import("bun:test");
    const h = await oppsett();
    try {
      setSystemTime(new Date(Date.now()));
      await h["tool.execute.before"]({ tool: "shell", input: { command: "cat data.json", background: true } });
      setSystemTime(new Date(Date.now() + 60_000));
      const inv = kall(REPO, "cat data.json");
      await h["shell.create.before"](inv);
      expect(inv.env.FNR_MASKE_LINJE).toBe("");
    } finally {
      setSystemTime();
    }
  });

  test("feil: meldingene i hele kjeden av error og cause maskeres", async () => {
    const h = await oppsett();
    const indre = new Error(`indre ${FNR}`);
    const årsak = new Error(`årsak ${DNR}`, { cause: new Error(`dypest ${FNR}`) });
    const err = new Error("ytre");
    err.error = årsak;
    årsak.error = indre;
    await h["tool.execute.after"]({ tool: "x", status: "error", input: {}, error: err });
    expect([harNummer(årsak.message), harNummer(årsak.cause.message), harNummer(indre.message)]).toEqual([false, false, false]);
  });
});

test("fix-runde 1 batch 1: en feilkjede på 40 ledd maskeres helt", async () => {
  const h = await oppsett();
  let err = new Error(`dypest ${FNR}`);
  for (let i = 0; i < 40; i++) {
    const ytre = new Error(`ledd ${i}`);
    ytre.cause = err;
    err = ytre;
  }
  await h["tool.execute.after"]({ tool: "x", status: "error", input: {}, error: err });
  let x = err;
  let rå = false;
  while (x) {
    rå ||= harNummer(x.message);
    x = x.cause;
  }
  expect(rå).toBe(false);
  expect(err.message).toBe("ledd 39");
});

describe("fix-runde 1 batch 2", () => {
  test("skallet drept av et signal: innpakningens statuslinje når ikke modellen", async () => {
    const h = await oppsett();
    const inv = kall(REPO, "kill -TERM $$");
    await h["shell.create.before"](inv);
    const r = spawnSync(inv.shell, ["+o", "nomatch", "-c", inv.command], { cwd: REPO, env: { ...process.env, ...inv.env }, encoding: "utf8" });
    expect(r.status).toBe(143);
    expect((r.stdout + r.stderr).includes("FNR_MASKE")).toBe(false);
  });

  test("en nøkkel som byttes, tar med den maskerte verdien (verdiene skrives før nøklene)", async () => {
    const h = await oppsett();
    const e = { tool: "x", status: "completed", input: {}, result: { output: { [DNR]: `nr ${FNR}` }, content: [] } };
    await h["tool.execute.after"](e);
    expect(harNummer(e.result)).toBe(false);
    expect(Object.keys(e.result.output).length).toBe(1);
  });

  test("dypere enn 64 nivåer gir tilbakeholdt svar, ikke et maskert", async () => {
    const h = await oppsett();
    let dypt = { tekst: FNR };
    for (let i = 0; i < 70; i++) dypt = { neste: dypt };
    const e = { tool: "x", status: "completed", input: {}, result: { output: dypt, content: [] } };
    await h["tool.execute.after"](e);
    expect(JSON.stringify(e.result).includes(felles.HOLDT_TILBAKE)).toBe(true);
    expect(TOKEN.test(JSON.stringify(e.result))).toBe(false);
  });
});

describe("fix-runde 1 batch 3", () => {
  test("et resultat med en sykel maskeres uten å henge eller holdes tilbake", async () => {
    const h = await oppsett();
    const output = { tekst: `nr ${FNR}` };
    output.selv = output;
    const e = { tool: "x", status: "completed", input: {}, result: { output, content: [{ type: "text", text: "ok" }] } };
    await h["tool.execute.after"](e);
    expect(harNummer(e.result.output.tekst)).toBe(false);
    expect(TOKEN.test(e.result.output.tekst)).toBe(true);
    expect(e.result.output.selv).toBe(e.result.output);
  });

  test("nodeBin under Bun gir node fra PATH, ikke process.execPath (opencode selv)", () => {
    expect(process.versions.bun).toBeDefined();
    const node = felles.nodeBin();
    expect(node).not.toBe(process.execPath);
    expect(node.endsWith("/node")).toBe(true);
  });
});

describe("fix-runde 2 batch 1", () => {
  test("feil: en streng i .error maskeres", async () => {
    const h = await oppsett();
    const err = new Error("ytre");
    err.error = `streng ${FNR}`;
    await h["tool.execute.after"]({ tool: "x", status: "error", input: {}, error: err });
    expect(harNummer(err.error)).toBe(false);
  });

  test("feil: et tall i .error maskeres", async () => {
    const h = await oppsett();
    const err = new Error("ytre");
    err.error = Number(FNR_TALL);
    await h["tool.execute.after"]({ tool: "x", status: "error", input: {}, error: err });
    expect(harNummer(String(err.error))).toBe(false);
  });

  test("feil: reason.message og reason.body (AIError) maskeres", async () => {
    const h = await oppsett();
    const err = new Error("ytre");
    err.error = { message: "ai", reason: { message: `r ${FNR}`, body: `b ${DNR}` } };
    await h["tool.execute.after"]({ tool: "x", status: "error", input: {}, error: err });
    expect([harNummer(err.error.reason.message), harNummer(err.error.reason.body)]).toEqual([false, false]);
  });

  test("en bakgrunnsoppføring fra et kall som stoppet før create.before, gir ikke --linje til en forgrunnskommando", async () => {
    const h = await oppsett();
    await h["tool.execute.before"]({ tool: "shell", input: { command: "cat data.json", background: true } });
    const inv = { ...kall(REPO, "cat data.json"), timeout: 120000 };
    await h["shell.create.before"](inv);
    expect(inv.env.FNR_MASKE_LINJE).toBe("");
  });

  test("maskeren drept av et signal: stderr sier at maskeren feilet, og exit-koden er ikke 0", async () => {
    const DREPT = stub("drept.mjs", "process.kill(process.pid, 'SIGKILL');");
    const h = await oppsett();
    const inv = kall(REPO, "echo hei");
    await h["shell.create.before"](inv);
    const r = spawnSync(inv.shell, ["+o", "nomatch", "-c", inv.command], { env: { ...process.env, ...inv.env, FNR_GUARD_BIN: DREPT }, encoding: "utf8" });
    expect(r.status).toBe(137);
    expect(r.stdout).toBe("");
    expect(r.stderr.includes("maskeren feilet")).toBe(true);
  });
});

describe("fix-runde 2 batch 2", () => {
  test("feil og maskeren feiler: hele kjeden holdes tilbake, ikke bare første ledd", async () => {
    const h = await oppsett();
    process.env.FNR_GUARD_BIN = FEILER;
    const err = new Error("ytre", { cause: new Error(`årsak ${FNR}`) });
    await h["tool.execute.after"]({ tool: "x", status: "error", input: {}, error: err });
    expect(err.cause.message).toBe(felles.HOLDT_TILBAKE);
  });

  test("en workdir som bare teksten viser er under rota, gjør kallet i scope", async () => {
    const h = await oppsett(join(tmp, "source", "private", "x"));
    const inv = kall(`local:${REPO}`, "cat data.json");
    await h["shell.create.before"](inv);
    expect(inv.shell).toBe(join(SKALL, "zsh"));
  });
});

describe("fix-runde 2 batch 3", () => {
  const innpakket = async (command, ekstra = {}) => {
    const h = await oppsett();
    const inv = kall(REPO, command);
    await h["shell.create.before"](inv);
    return spawnSync(inv.shell, ["+o", "nomatch", "-c", inv.command], { cwd: REPO, env: { ...process.env, ...inv.env, ...ekstra }, encoding: "utf8" });
  };

  test("maskerens egne feilmeldinger når den ekte stderr", async () => {
    const SIER = stub("sier.mjs", "process.stdin.resume(); process.stdin.on('end', () => { process.stderr.write('maskeren-sier-fra\\n'); process.exit(3); });");
    const r = await innpakket("echo hei", { FNR_GUARD_BIN: SIER });
    expect(r.status).toBe(3);
    expect(r.stderr.includes("maskeren-sier-fra")).toBe(true);
  });

  test("kommandoen får ikke fd 3, så den kan ikke skrive forbi maskeren", async () => {
    writeFileSync(join(REPO, "data.json"), person());
    const r = await innpakket("cat data.json >&3");
    expect(harNummer(r.stdout + r.stderr)).toBe(false);
  });
});

describe("melosys-skills #2 fix-runde 1", () => {
  // fnr-guard 1.0.0 har ikke `masker`: kommandoen gir exit 2 med «Ukjent kommando».
  const GAMMEL = stub("gammel.mjs", "process.stdout.write('Ukjent kommando\\n'); process.exit(process.argv[2] === 'masker' ? 2 : 0);");

  test("en fnr-guard uten masker avviser kommandoen før den kjører", async () => {
    const h = await oppsett();
    process.env.FNR_GUARD_BIN = GAMMEL;
    const inv = kall();
    await expect(h["shell.create.before"](inv)).rejects.toThrow(/masker/);
    expect(inv.shell).toBe("/bin/zsh");
  });

  // En fnr-guard-mappe med bin/ og src/, der maskeren kan fjernes eller henge.
  const lagFnrGuard = (navn, bin) => {
    const rot = join(tmp, navn);
    mkdirSync(join(rot, "bin"), { recursive: true });
    mkdirSync(join(rot, "src"), { recursive: true });
    writeFileSync(join(rot, "bin", "fnr-guard.mjs"), bin);
    writeFileSync(join(rot, "src", "masker.mjs"), "");
    return rot;
  };

  test("en nedgradering i samme mappe (masker fjernet) avviser neste kommando", async () => {
    const rot = lagFnrGuard("nedgradert", "process.exit(0);");
    const h = await oppsett();
    process.env.FNR_GUARD_BIN = join(rot, "bin", "fnr-guard.mjs");
    const først = kall();
    await h["shell.create.before"](først);
    expect(først.shell).toBe(join(SKALL, "zsh"));
    rmSync(join(rot, "src", "masker.mjs"));
    const så = kall();
    await expect(h["shell.create.before"](så)).rejects.toThrow(/masker/);
    expect(så.shell).toBe("/bin/zsh");
  });

  test("sjekken av maskeren starter ingen prosess, så en maskerer som henger, holder ikke igjen kommandoen", async () => {
    const rot = lagFnrGuard("henger", "setTimeout(() => {}, 20000);");
    const h = await oppsett();
    process.env.FNR_GUARD_BIN = join(rot, "bin", "fnr-guard.mjs");
    const start = Date.now();
    const inv = kall();
    await h["shell.create.before"](inv);
    expect(Date.now() - start).toBeLessThan(1000);
    expect(inv.shell).toBe(join(SKALL, "zsh"));
  });

  test("hvelvet er innenfor også utenfor rota: en kommando som nevner det, pakkes inn", async () => {
    const h = await oppsett(UTENFOR);
    for (const command of [`cat ${join(HJEM, "nokkel")}`, "cat $HOME/.config/fnr-guard/hvelv.tsv", "cd ~/.config && grep 1 fnr-guard/hvelv.tsv"]) {
      const inv = kall(UTENFOR, command);
      await h["shell.create.before"](inv);
      expect(inv.shell).toBe(join(SKALL, "zsh"));
    }
    const cwd = kall("../hjem", "cat nokkel");
    await h["shell.create.before"](cwd);
    expect(cwd.shell).toBe(join(SKALL, "zsh"));
  });

  test("hvelvet er innenfor også utenfor rota: read av hvelvet maskeres", async () => {
    const h = await oppsett(UTENFOR);
    const e = { tool: "read", status: "completed", input: { path: join(HJEM, "hvelv.tsv") }, result: lesResultat(`tok\tk1a2b3c\t${FNR}`) };
    await h["tool.execute.after"](e);
    expect(harNummer(e.result)).toBe(false);
    // En relativ sti inn i hvelvet, som ikke nevner det med navn.
    const relativ = { tool: "read", status: "completed", input: { path: "../hjem/nokkel" }, result: lesResultat(person()) };
    await h["tool.execute.after"](relativ);
    expect(harNummer(relativ.result)).toBe(false);
  });
});
