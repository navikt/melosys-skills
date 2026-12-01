// Delt kode for opencode-fnr-maske.js: avgrensningen (D3) og kallet til
// `fnr-guard masker`. Fila er også skrevet for hooks i Claude Code, derfor
// navnene på verktøyene der. Se README.md i denne mappa.
//
// FNR_MASKE_ROT   mappa hookene gjelder under (standard ~/source/nav)
// FNR_GUARD_BIN   fnr-guard sin bin/fnr-guard.mjs (standard ~/source/nav/fnr-guard/bin/fnr-guard.mjs)
// FNR_GUARD_HJEM  sendes videre til maskeren (hvelvet og navn.txt)
// FNR_MASKE_NODE  node som kjører maskeren (standard: denne prosessen når den er node, ellers node fra PATH)
//
// opencode kjører pluginer i Bun, der process.execPath er opencode selv, derfor nodeBin().

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants, existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const MASKER_TIDSGRENSE_MS = 5000; // D7
export const HOLDT_TILBAKE = "‹fnr-maske: maskeringen feilet, svaret er holdt tilbake›";
export const TOKEN = /‹fnr:(?:N\d+|k[0-9a-f]{6,64})›/;

const hjem = () => process.env.HOME || homedir();
export const rot = () => resolve(process.env.FNR_MASKE_ROT || join(hjem(), "source", "nav"));
export const bin = () => resolve(process.env.FNR_GUARD_BIN || join(hjem(), "source", "nav", "fnr-guard", "bin", "fnr-guard.mjs"));

/** Sant når fila kjøres direkte, også gjennom en symlenke (~/.claude/skills). */
export function erHovedprogram(url) {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}

/** Feilmeldinger kan sitere input (JSON.parse gjør det): ingen sifre ut. */
export const utenSifre = (tekst) => String(tekst).replace(/[0-9]/g, "#");

export function lesInn() {
  return JSON.parse(readFileSync(0, "utf8"));
}

export function svar(objekt) {
  process.stdout.write(JSON.stringify(objekt));
}

const under = (sti, mappe) => sti === mappe || sti.startsWith(mappe + sep);
const utvid = (sti) => (sti === "~" || sti.startsWith("~/") ? join(hjem(), sti.slice(1)) : sti);

/** Strengene som peker på rota: hele stien, ~-formen og de to siste leddene (`source/nav`). */
export function rotMerker(r = rot()) {
  const merker = new Set([r]);
  if (under(r, hjem())) merker.add("~" + r.slice(hjem().length));
  const ledd = r.split(sep).filter(Boolean);
  if (ledd.length >= 2) merker.add(ledd.slice(-2).join("/"));
  return [...merker];
}

/** D3: økta står under rota, en sti i kallet ligger der, eller kallet nevner rota. */
// Hvelvet har hvert nummer maskeren har gitt et token, så det er innenfor også utenfor rota.
export const hvelvMappe = () => resolve(process.env.FNR_GUARD_HJEM || join(hjem(), ".config", "fnr-guard"));
const HVELV_MERKER = [".config/fnr-guard", "fnr-guard/hvelv", "hvelv.tsv"];

export function iScope(inn) {
  const r = rot();
  const h = hvelvMappe();
  const cwd = typeof inn.cwd === "string" && inn.cwd ? inn.cwd : process.cwd();
  if (under(resolve(cwd), r) || under(resolve(cwd), h)) return true;
  const ti = inn.tool_input && typeof inn.tool_input === "object" ? inn.tool_input : {};
  for (const felt of ["file_path", "path", "notebook_path"]) {
    const v = ti[felt];
    if (typeof v === "string" && v && (under(resolve(cwd, utvid(v)), r) || under(resolve(cwd, utvid(v)), h))) return true;
  }
  const tekst = JSON.stringify(ti);
  return [...rotMerker(r), ...rotMerker(h), ...HVELV_MERKER].some((m) => tekst.includes(m));
}

const kjørbar = (f) => {
  try {
    accessSync(f, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** node som skal kjøre maskeren, eller null når ingen finnes. */
export function nodeBin() {
  if (process.env.FNR_MASKE_NODE) return kjørbar(process.env.FNR_MASKE_NODE) ? process.env.FNR_MASKE_NODE : null;
  if (/^node(\.exe)?$/.test(basename(process.execPath))) return process.execPath;
  for (const d of (process.env.PATH || "").split(delimiter)) {
    if (d && kjørbar(join(d, "node"))) return join(d, "node");
  }
  return null;
}

/** Kjør `fnr-guard masker <args>` med `inn` på stdin. Gir { ok, ut (Buffer), status, feil }. */
export function kjorMasker(args, inn) {
  const b = bin();
  if (!existsSync(b)) return { ok: false, feil: `fant ikke ${b}` };
  const node = nodeBin();
  if (!node) return { ok: false, feil: "fant ikke node (sett FNR_MASKE_NODE)" };
  const r = spawnSync(node, [b, "masker", ...args], {
    input: inn,
    timeout: MASKER_TIDSGRENSE_MS,
    maxBuffer: 256 * 1024 * 1024,
    env: process.env,
  });
  if (r.error) return { ok: false, status: r.status, feil: r.error.code === "ETIMEDOUT" ? "brukte over 5 sekunder" : r.error.message };
  return { ok: r.status === 0, status: r.status, ut: r.stdout, feil: r.status === 0 ? null : `exit ${r.status ?? r.signal}` };
}

/** Som kjorMasker, men uten å blokkere: opencode kjører alle øktene i én server. */
export function kjorMaskerAsync(args, inn) {
  return new Promise((ferdig) => {
    const b = bin();
    if (!existsSync(b)) return ferdig({ ok: false, feil: `fant ikke ${b}` });
    const node = nodeBin();
    if (!node) return ferdig({ ok: false, feil: "fant ikke node (sett FNR_MASKE_NODE)" });
    let barn;
    try {
      barn = spawn(node, [b, "masker", ...args], { stdio: ["pipe", "pipe", "ignore"], env: process.env });
    } catch (e) {
      return ferdig({ ok: false, feil: e.message });
    }
    const biter = [];
    let lengde = 0;
    let svart = false;
    const svarEn = (r) => {
      if (svart) return;
      svart = true;
      clearTimeout(klokke);
      ferdig(r);
    };
    const klokke = setTimeout(() => {
      barn.kill("SIGKILL");
      svarEn({ ok: false, feil: "brukte over 5 sekunder" });
    }, MASKER_TIDSGRENSE_MS);
    barn.stdout.on("data", (d) => {
      lengde += d.length;
      if (lengde > 256 * 1024 * 1024) {
        barn.kill("SIGKILL");
        svarEn({ ok: false, feil: "svaret fra maskeren er over 256 MB" });
      } else biter.push(d);
    });
    barn.on("error", (e) => svarEn({ ok: false, feil: e.message }));
    barn.on("close", (status, signal) =>
      svarEn({ ok: status === 0, status, ut: Buffer.concat(biter), feil: status === 0 ? null : `exit ${status ?? signal}` }),
    );
    barn.stdin.on("error", () => {});
    barn.stdin.end(inn);
  });
}

// ---------- verdiene i et svar ----------

const ELEVE_SIFRE = /\d{11}/;

/** Alle strengene i `v` i fast rekkefølge: verdier, nøkler og heltall med 11 sifre. */
export function samle(v, ut = []) {
  if (typeof v === "string") ut.push(v);
  else if (typeof v === "number" && Number.isInteger(v) && ELEVE_SIFRE.test(String(v))) ut.push(String(v));
  else if (Array.isArray(v)) for (const x of v) samle(x, ut);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { ut.push(k); samle(x, ut); }
  return ut;
}

/** Bygger `v` på nytt med strengene fra `nye`, i samme rekkefølge som `samle`. */
export function bytt(v, nye) {
  let i = 0;
  const neste = () => nye[i++];
  const gå = (x) => {
    if (typeof x === "string") return neste();
    if (typeof x === "number" && Number.isInteger(x) && ELEVE_SIFRE.test(String(x))) {
      const ny = neste();
      return ny === String(x) ? x : ny;
    }
    if (Array.isArray(x)) return x.map(gå);
    if (x && typeof x === "object") {
      // fromEntries, ikke o[k] = …: en egen __proto__-nøkkel skal bli en nøkkel.
      return Object.fromEntries(Object.entries(x).map(([, y]) => {
        const nk = neste();
        return [nk, gå(y)];
      }));
    }
    return x;
  };
  return gå(v);
}

// Tilbakeholdt svar må ha samme form, ellers ignorerer Claude Code det og
// sender originalen. Enum-verdier (Read `type`, Grep `mode`, NotebookEdit
// `cell_type`, Agent `status`) og nøklene beholdes derfor når maskeren ville
// latt dem stå: en streng av små bokstaver og _ eller en nøkkel av bokstaver,
// sifre og _ har ikke plass til et nummer (under 9 sifre) eller et navnefelt
// (krever anførselstegn, `(`, `<` eller `:`), og et navn fra navn.txt maskeres bare når det står
// alene, altså når hele strengen er et navn på ett ord.
const ENUM = /^[a-z][a-z_]{0,23}$/;
const NØKKEL = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const NI_SIFRE = /(?:\d\D*){9}/;

/** Navnene i navn.txt med små bokstaver (bare de på ett ord kan bli lik en enum-verdi eller nøkkel). Tom når fila mangler, null når den ikke kan leses. */
export function enkeltnavn() {
  const fil = join(process.env.FNR_GUARD_HJEM || join(hjem(), ".config", "fnr-guard"), "navn.txt");
  let innhold;
  try {
    innhold = readFileSync(fil, "utf8");
  } catch (e) {
    return e.code === "ENOENT" ? new Set() : null;
  }
  const navn = innhold.split(/\r?\n/).map((l) => l.trim()).filter((n) => n.length >= 2 && !n.startsWith("#"));
  return new Set(navn.map((n) => n.toLowerCase()));
}

/**
 * D7 for svar: hver streng blir HOLDT_TILBAKE og hver nøkkel en plassholder,
 * utenom enum-verdier og nøkler maskeren ville latt stå. Med `navn` null (navn.txt
 * kan ikke leses) beholdes de uten navnesjekken, for en annen form lekker alt.
 */
export function holdTilbake(v, navn = enkeltnavn()) {
  const erNavn = (s) => navn !== null && navn.has(s.toLowerCase());
  if (typeof v === "string") return ENUM.test(v) && !erNavn(v) ? v : HOLDT_TILBAKE;
  if (typeof v === "number" && Number.isInteger(v) && ELEVE_SIFRE.test(String(v))) return 0;
  if (Array.isArray(v)) return v.map((x) => holdTilbake(x, navn));
  if (v && typeof v === "object") {
    const behold = (k) => NØKKEL.test(k) && !NI_SIFRE.test(k) && !erNavn(k);
    return Object.fromEntries(Object.entries(v).map(([k, x], i) => [behold(k) ? k : `‹fnr-maske: nøkkel ${i + 1}›`, holdTilbake(x, navn)]));
  }
  return v;
}

/**
 * Masker alle strengene i `v` i ett kall, så navnelaget ser hele svaret.
 * Gir { verdi, endret } eller { feil }. Skillet har bokstaver, så et
 * nummer kan ikke gå over to strenger.
 */
export function maskerVerdi(v, args = []) {
  const strenger = samle(v);
  if (strenger.length === 0) return { verdi: v, endret: false };
  const skille = `\n\x00fnrmaskeskille${randomBytes(8).toString("hex")}\x00\n`;
  const r = kjorMasker(args, Buffer.from(strenger.join(skille), "utf8"));
  if (!r.ok) return { feil: r.feil };
  const nye = r.ut.toString("utf8").split(skille);
  if (nye.length !== strenger.length) return { feil: "maskeren endret skillet mellom strengene" };
  const endret = nye.some((s, i) => s !== strenger[i]);
  return { verdi: endret ? bytt(v, nye) : v, endret };
}
