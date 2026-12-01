# opencode-fnr-maske

En plugin til opencode v2 som holder fødselsnumre, D-numre og navn ute av det modellen leser. Den gjelder bare i økter under `~/source/nav`. Modellen ser `‹fnr:k1a2b3c›` i stedet for et nummer og `‹navn›` i stedet for verdien i et navnefelt (`fornavn`, `etternavn` og lignende) ved siden av et nummer.

Pluginen bruker `fnr-guard masker` fra [navikt/fnr-guard](https://github.com/navikt/fnr-guard) og gjør tre ting:

- **Shell-kommandoer** kjører i et skall som sender utskriften gjennom maskeren før opencode ser den. Det gjelder også `!`-kommandoer du skriver selv. Kommandoen er urørt, så tillatelsene dine virker som før. Kommandoene kjører uten farger (`NO_COLOR=1`, `TERM=dumb`).
- **Svar fra de andre verktøyene** (read, grep, MCP og andre) maskeres etter at verktøyet har kjørt.
- **Hele forespørselen** maskeres rett før den sendes til modellen, også filer du nevner med `@` og `AGENTS.md`.

Dette er ikke en skill og har ingen `SKILL.md`. Den installeres som en opencode-plugin.

## Krav

- opencode v2. Pluginen er prøvd på 2.4.2. opencode 1.x har ikke plugin-API-et den bruker.
- Node 20 eller nyere på `PATH`.
- fnr-guard 1.1.0 eller nyere, som har `masker`.

## Installasjon

1. Klon fnr-guard dit pluginen leter etter den, eller oppdater klonen du har fra før. Sjekk deretter at den har `masker`:

   ```bash
   git clone https://github.com/navikt/fnr-guard ~/source/nav/fnr-guard   # eller: git -C ~/source/nav/fnr-guard pull
   echo test | node ~/source/nav/fnr-guard/bin/fnr-guard.mjs masker       # skal skrive «test»
   ```

   Gir sjekken `Ukjent kommando «masker»`, er fnr-guard for gammel. Ikke gå videre før den skriver `test` (se [Feil stenger](#feil-stenger)).

   Ligger fnr-guard et annet sted, for eksempel installert med npm, sett `FNR_GUARD_BIN` til stien til `bin/fnr-guard.mjs` i miljøet opencode starter i.

2. Lenk pluginen inn i opencode, fra rota av dette repoet:

   ```bash
   mkdir -p ~/.config/opencode/plugins
   ln -s "$PWD/opencode-fnr-maske/opencode-fnr-maske.js" ~/.config/opencode/plugins/fnr-maske.js
   ```

3. Start opencode på nytt. Kjører du `opencode serve` som en tjeneste, start den også på nytt.

4. Sjekk at den er aktiv. Be opencode kjøre `echo "skall: $FNR_MASKE_EKTE_SKALL"` i en økt under `~/source/nav`. Svaret skal vise stien til skallet ditt, for eksempel `skall: /bin/zsh`. Bare pluginen setter den variabelen. Er den tom, er pluginen ikke lastet. opencode v2 hopper over en plugin som feiler ved oppstart uten å si fra, så sjekken er den eneste måten å se det på.

Avinstaller ved å slette lenka i `~/.config/opencode/plugins/` og starte opencode på nytt.

## Feil stenger

Pluginen slipper ingenting umaskert gjennom, men en shell-kommando kan ha kjørt før maskeren feiler:

- **fnr-guard finnes ikke** (`FNR_GUARD_BIN` peker ingen steder): shell-kommandoer under `~/source/nav` kjører ikke. Meldingen `fnr-maske: fant ikke maskeren …` står i loggen til opencode. En `!`-kommando du skriver selv, gir bare en generell feil fra opencode.
- **fnr-guard er for gammel** (1.0.0, uten `masker`), **eller maskeren feiler**: kommandoen kjører, men utskriften holdes tilbake, og du ser `fnr-maske: maskeren feilet`. Det kommandoen gjorde, er gjort, så ikke kjør den på nytt før maskeren virker. Sjekken i steg 1 fanger en for gammel fnr-guard.
- **Maskeren feiler på et verktøysvar:** svaret holdes tilbake.
- **Maskeren feiler på forespørselen:** den sendes ikke til modellen.

## Innstillinger

| Variabel | Hva | Standard |
|---|---|---|
| `FNR_MASKE_ROT` | Mappa pluginen gjelder under | `~/source/nav` |
| `FNR_GUARD_BIN` | `bin/fnr-guard.mjs` i fnr-guard | `~/source/nav/fnr-guard/bin/fnr-guard.mjs` |
| `FNR_GUARD_HJEM` | Mappa med hvelvet og `navn.txt` | `~/.config/fnr-guard` |
| `FNR_MASKE_NODE` | Node som kjører maskeren | `node` fra `PATH` |

Hvelvet (`~/.config/fnr-guard/hvelv.tsv`, mode 600) husker hvilket nummer hvert token står for. Samme nummer gir samme token i alle økter på maskinen din. `fnr-guard masker oppslag --til <fil>` bytter token tilbake til numrene i en fil, for skript som trenger dem.

Strengene i `~/.config/fnr-guard/navn.txt` (én per linje) maskeres alltid, også uten et nummer i nærheten. Fila er valgfri, og du lager den selv.

## Kjente hull

- Hvelvet (`~/.config/fnr-guard/hvelv.tsv`) har numrene i klartekst. Pluginen maskerer bare økter og kall som gjelder `~/source/nav`, så en økt et annet sted kan lese hvelvet, for eksempel med `grep -r` i hjemmemappa. Ikke la en agent lese `~/.config/fnr-guard`.
- Det som lagres i `~/.local/share/opencode/opencode.db`, endres ikke. Filer nevnt med `@` og det du skriver selv, står rått der, selv om modellen bare ser token.
- Automasjoner i opencode kjører shell-kommandoene sine umaskert.
- Utskrift som er kodet eller delt opp (`base64`, `od -c`, `rev`, `fold`) slipper gjennom. Maskeren verner mot vanlig lesing, ikke mot en agent som koder utskriften.
- Utskrift fra bakgrunnskommandoer maskeres linje for linje, uten navnefeltene. Der verner bare `navn.txt`.
- Et navn langt fra et nummer maskeres bare når det står i `navn.txt`. Det gjelder også navn i verdier uten anførselstegn (Kotlin-`toString`, logfmt, URL-er).
- Maskeren har egne kjente hull, som navn i XML-CDATA og numre delt av blandede escape-koder. De står under «Kjent og utsatt» i [navikt/fnr-guard#6](https://github.com/navikt/fnr-guard/pull/6).

## Tester

```bash
bun test opencode-fnr-maske/opencode-fnr-maske.test.js
```

Testene trenger [bun](https://bun.sh). De bruker den ekte maskeren (`FNR_GUARD_BIN`, standard `~/source/nav/fnr-guard`) og et eget hvelv i en midlertidig mappe. Numrene lages mens testene kjører.
