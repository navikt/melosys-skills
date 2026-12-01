// opencode v2-plugin: fødselsnumre og navn maskeres før modellen ser dem, med
// `fnr-guard masker` (navikt/fnr-guard) og avgrensningen i fnr-maske-felles.mjs.
// Installasjon og kjente hull: README.md i denne mappa. Tre hooks (D8), målt på 2.4.2:
//
//   shell.hook("create.before")  bytter skallet med fnr-maske-skall/<zsh|bash|sh>,
//       som kjører det ekte skallet og sender utskriften gjennom maskeren.
//       Kommandoen er urørt, så tilgangssjekken, merge-gaten og varslene ser
//       den som skrevet. Gjelder shell-verktøyet og !-kommandoer. Automasjoner
//       setter skallet tilbake etter hooken (automation/shell.ts), kjent hull.
//       Bakgrunnskommandoer (background: true, sett i tool "execute.before")
//       får --linje. Kast avviser kommandoen (D7).
//   tool.hook("execute.after")   masker hver streng, nøkkel og 11-sifret heltall
//       i resultatet (output, content, metadata) eller feilen, på stedet.
//       Feiler maskeren, holdes resultatet tilbake (holdTilbake).
//   session.hook("context")      og compaction, generate, title: masker system
//       og messages rett før forespørselen, på stedet. Tar det verktøyhookene
//       ikke ser (@-filer, AGENTS.md, det brukeren skriver). Lagringen endres
//       ikke. Feiler maskeren, kastes det, og forespørselen sendes ikke (D7).
//
// Avgrensning (D3): v2 kjører én instans per mappe. Instansen gjelder alt når
// mappa (ctx.location.directory) ligger under rota, ellers bare kall som
// nevner rota: cwd eller kommandoen, stien i verktøyet, eller meldingene.
//
// Ingen import av @opencode/plugin, og fnr-maske-felles.mjs hentes fra den
// virkelige stien til denne fila, så en symlenke i plugins/ virker.

import { spawnSync } from "node:child_process";
import { accessSync, constants, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HER = dirname(realpathSync(fileURLToPath(import.meta.url)));
const SKALL = new Set(["zsh", "bash", "sh"]);
const DYPDE = 64;
/** En bakgrunnsoppføring når create.before innen millisekunder; eldre er fra et kall som ble stoppet. */
const BAKGRUNN_MS = 10_000;

const kjørbar = (f) => {
  try {
    accessSync(f, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};
const lesbar = (f) => {
  try {
    accessSync(f, constants.R_OK);
    return true;
  } catch {
    return false;
  }
};
// En fnr-guard uten `masker` (1.0.0) ville latt kommandoen kjøre og bare holdt
// utskriften tilbake. Sjekkes én gang per node og fil; et nei sjekkes på nytt.
const medMasker = new Set();
const harMasker = (node, bin) => {
  const nøkkel = `${node}\0${bin}`;
  if (medMasker.has(nøkkel)) return true;
  const r = spawnSync(node, [bin, "masker", "--help"], { stdio: "ignore", timeout: 5000 });
  if (r.status !== 0) return false;
  medMasker.add(nøkkel);
  return true;
};
const under = (sti, mappe) => sti === mappe || sti.startsWith(mappe + sep);
const erShell = (verktøy) => typeof verktøy === "string" && /(?:^|[^a-z])(?:shell|bash)$/i.test(verktøy);

/**
 * Hver streng, nøkkel og 11-sifret heltall i `rot`, som referanser som kan
 * skrives tilbake på stedet (forespørselen kan ha klasseinstanser). Null når
 * treet er dypere enn DYPDE: da kan ikke alt maskeres.
 */
function referanser(rot) {
  const refs = [];
  const sett = new Set();
  const gå = (o, d) => {
    if (sett.has(o)) return true;
    if (d > DYPDE) return false;
    sett.add(o);
    const liste = Array.isArray(o);
    for (const k of liste ? o.keys() : Object.keys(o)) {
      if (!liste) refs.push({ o, k, nøkkel: true, verdi: k });
      const v = o[k];
      if (typeof v === "string") refs.push({ o, k, verdi: v });
      else if (typeof v === "number" && Number.isInteger(v) && /\d{11}/.test(String(v))) refs.push({ o, k, verdi: String(v), tall: v });
      else if (v && typeof v === "object" && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer)) {
        if (!gå(v, d + 1)) return false;
      }
    }
    return true;
  };
  return gå(rot, 0) ? refs : null;
}

/** Skriv `v` til `o[k]`, også når feltet bare har en getter (Error.message). Kaster når det ikke går. */
function sett(o, k, v) {
  try {
    o[k] = v;
  } catch {}
  if (o[k] !== v) Object.defineProperty(o, k, { value: v, writable: true, configurable: true, enumerable: true });
}

/**
 * Masker `rot` på stedet i ett kall, så navnelaget ser alt. Gir { endret } eller { feil }.
 * Verdiene skrives før nøklene, så en nøkkel som byttes, tar med den maskerte verdien.
 */
async function maskerPåStedet(rot, felles) {
  const refs = referanser(rot);
  if (refs === null) return { feil: `dypere enn ${DYPDE} nivåer` };
  if (refs.length === 0) return { endret: false };
  const skille = `\n\x00fnrmaskeskille${Math.random().toString(36).slice(2)}${Date.now().toString(36)}\x00\n`;
  const r = await felles.kjorMaskerAsync([], Buffer.from(refs.map((x) => x.verdi).join(skille), "utf8"));
  if (!r.ok) return { feil: r.feil };
  const nye = r.ut.toString("utf8").split(skille);
  if (nye.length !== refs.length) return { feil: "maskeren endret skillet mellom strengene" };
  let endret = false;
  const nøkler = [];
  refs.forEach((x, i) => {
    if (nye[i] === x.verdi) return;
    endret = true;
    if (x.nøkkel) nøkler.push([x, nye[i]]);
    else sett(x.o, x.k, nye[i]);
  });
  for (const [x, ny] of nøkler) {
    const v = x.o[x.k];
    delete x.o[x.k];
    sett(x.o, ny, v);
  }
  return { endret };
}

export default {
  id: "rune.fnr-maske",

  async setup(ctx) {
    // En v2 uten disse hookene kan ikke maskere: kast, så plugin-sjekken viser `failed`.
    for (const [navn, domene] of [["shell", ctx?.shell], ["tool", ctx?.tool], ["session", ctx?.session]])
      if (typeof domene?.hook !== "function") throw new Error(`rune.fnr-maske: ctx.${navn}.hook finnes ikke, så ingenting kan maskeres`);
    const felles = await import(pathToFileURL(join(HER, "fnr-maske-felles.mjs")).href);
    const mappe = typeof ctx?.location?.directory === "string" ? ctx.location.directory : null;
    const mappeIScope = () => mappe !== null && under(resolve(mappe), felles.rot());
    // Arbeidsmappa løses mot instansens mappe, med ~ utvidet. opencode løser den mot
    // øktas arbeidsmappe, som bare er en annen etter cd-verktøyet (eksperimentelt, machines).
    const løs = (sti) => {
      const hjem = process.env.HOME || homedir();
      const utvidet = sti === "~" || sti.startsWith("~/") ? join(hjem, sti.slice(1)) : sti;
      return resolve(mappe ?? process.cwd(), utvidet);
    };
    const iScope = (workdir, tool_input) => {
      if (mappeIScope()) return true;
      try {
        const cwd = typeof workdir === "string" && workdir ? løs(workdir) : (mappe ?? process.cwd());
        return felles.iScope({ cwd, tool_input: { ...tool_input, workdir } });
      } catch {
        return true; // kan ikke leses: masker heller enn å slippe gjennom
      }
    };

    // Kommandoer med background: true, til create.before tar dem (få og kortlevde).
    const bakgrunn = [];
    await ctx.tool.hook("execute.before", (e) => {
      if (erShell(e?.tool) && e?.input?.background === true && typeof e.input.command === "string") {
        // create.before får timeout ?? 0 for et bakgrunnskall i shell-verktøyet, og aldri 0 for et i
        // forgrunnen (tool/plugin/shell.ts). !-kommandoer og automasjoner får 0: kjent hull.
        bakgrunn.push({ kommando: e.input.command, timeout: e.input.timeout ?? 0, tid: Date.now() });
        if (bakgrunn.length > 50) bakgrunn.shift();
      }
    });
    /** Tar oppføringen for kommandoen, også når kallet ikke maskeres, og kaster de som er gått ut. */
    const taBakgrunn = (kommando, timeout) => {
      const grense = Date.now() - BAKGRUNN_MS;
      while (bakgrunn.length && bakgrunn[0].tid < grense) bakgrunn.shift();
      const i = bakgrunn.findIndex((b) => b.kommando === kommando && b.timeout === timeout);
      if (i >= 0) bakgrunn.splice(i, 1);
      return i >= 0;
    };

    await ctx.shell.hook("create.before", async (inv) => {
      if (typeof inv?.shell === "string" && inv.shell.startsWith(join(HER, "fnr-maske-skall") + sep)) return;
      const linje = taBakgrunn(inv?.command, inv?.timeout);
      if (!iScope(inv?.cwd, { command: inv?.command })) return;
      const navn = basename(String(inv.shell ?? "")).replace(/\.exe$/i, "");
      if (!SKALL.has(navn)) throw new Error(`fnr-maske: skallet ${inv.shell} støttes ikke (bare zsh, bash og sh); kommandoen kjøres ikke umaskert (D7)`);
      const node = felles.nodeBin();
      if (!node) throw new Error("fnr-maske: fant ikke node (sett FNR_MASKE_NODE); kommandoen kjøres ikke umaskert (D7)");
      const b = felles.bin();
      if (!lesbar(b)) throw new Error(`fnr-maske: fant ikke maskeren (${b}); kommandoen kjøres ikke umaskert (D7)`);
      if (!harMasker(node, b)) throw new Error(`fnr-maske: ${b} har ikke \`masker\` (trenger fnr-guard 1.1.0 eller nyere); kommandoen kjøres ikke`);
      const innpakning = join(HER, "fnr-maske-skall", navn);
      if (!kjørbar(innpakning)) throw new Error(`fnr-maske: fant ikke ${innpakning}; kommandoen kjøres ikke umaskert (D7)`);
      const env = inv.env;
      // Uten farger (D11). color.ui legges til etter brukerens egne GIT_CONFIG_*.
      const n = Number.parseInt(env.GIT_CONFIG_COUNT ?? "", 10);
      const neste = Number.isInteger(n) && n >= 0 ? n : 0;
      Object.assign(env, {
        NO_COLOR: "1",
        TERM: "dumb",
        GIT_CONFIG_COUNT: String(neste + 1),
        [`GIT_CONFIG_KEY_${neste}`]: "color.ui",
        [`GIT_CONFIG_VALUE_${neste}`]: "never",
        FNR_MASKE_EKTE_SKALL: inv.shell,
        FNR_MASKE_NODE: node,
        FNR_GUARD_BIN: b,
        FNR_MASKE_LINJE: linje ? "1" : "",
      });
      if (process.env.FNR_GUARD_HJEM) env.FNR_GUARD_HJEM = process.env.FNR_GUARD_HJEM;
      inv.shell = innpakning;
    });

    // Feiler maskeren, holdes svaret tilbake. Kaster bare når en feil ikke kan
    // skrives om: da stopper opencode kallet med en defekt i stedet.
    await ctx.tool.hook("execute.after", async (e) => {
      const input = e?.input && typeof e.input === "object" ? e.input : {};
      if (!iScope(input.workdir, input)) return;
      if (e.status === "completed" && e.result != null) {
        const r = await maskerPåStedet(e.result, felles);
        if (r.feil) e.result = felles.holdTilbake(e.result, felles.enkeltnavn());
      } else if (e.status === "error" && e.error && typeof e.error === "object") {
        // opencode bygger meldingen av message og body gjennom .error, .cause og
        // .reason, og av String(x) når .error er en streng eller et tall
        // (toSessionError, providerError, machineMessage).
        const felter = [];
        const besøkt = new Set();
        const kø = [e.error];
        while (kø.length) {
          const x = kø.shift();
          if (!x || typeof x !== "object" || besøkt.has(x)) continue;
          besøkt.add(x);
          for (const k of ["message", "body"]) if (typeof x[k] === "string") felter.push([x, k]);
          for (const k of ["error", "cause", "reason"]) {
            if (typeof x[k] === "string" || typeof x[k] === "number") felter.push([x, k]);
            else kø.push(x[k]);
          }
        }
        const felt = { verdier: felter.map(([x, k]) => String(x[k])), metadata: e.error.metadata };
        const r = await maskerPåStedet(felt, felles);
        if (r.feil) {
          felt.verdier = felter.map(() => felles.HOLDT_TILBAKE);
          felt.metadata = felt.metadata === undefined ? undefined : felles.holdTilbake(felt.metadata, felles.enkeltnavn());
        }
        felter.forEach(([x, k], i) => {
          if (felt.verdier[i] !== String(x[k])) sett(x, k, felt.verdier[i]);
        });
        if (felt.metadata !== undefined) sett(e.error, "metadata", felt.metadata);
      }
    });

    const forespørsel = async (e) => {
      if (!mappeIScope()) {
        let tekst;
        try {
          tekst = JSON.stringify(e?.messages ?? []);
        } catch {
          tekst = null;
        }
        // Bare meldingene: systemteksten nevner ~/source/nav/CLAUDE.md i hver økt.
        if (tekst !== null && !felles.rotMerker().some((m) => tekst.includes(m))) return;
      }
      const r = await maskerPåStedet({ system: e.system, messages: e.messages }, felles);
      if (r.feil) throw new Error(`fnr-maske: ${felles.utenSifre(r.feil)}; forespørselen sendes ikke umaskert (D7)`);
    };
    for (const navn of ["context", "compaction", "generate", "title"]) await ctx.session.hook(navn, forespørsel);
  },
};
