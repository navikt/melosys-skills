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

1. Klon fnr-guard dit pluginen leter etter den (eller oppdater en klon du har fra før):

   ```bash
   git clone https://github.com/navikt/fnr-guard ~/source/nav/fnr-guard
   echo test | node ~/source/nav/fnr-guard/bin/fnr-guard.mjs masker   # skal skrive «test»
   ```

   Ligger fnr-guard et annet sted, sett `FNR_GUARD_BIN` til stien til `bin/fnr-guard.mjs` i miljøet opencode starter i.

2. Lenk pluginen inn i opencode, fra rota av dette repoet:

   ```bash
   mkdir -p ~/.config/opencode/plugins
   ln -s "$PWD/opencode-fnr-maske/opencode-fnr-maske.js" ~/.config/opencode/plugins/fnr-maske.js
   ```

3. Start opencode på nytt. Kjører du `opencode serve` som en tjeneste, start den også på nytt.

4. Sjekk at den er aktiv. Be opencode kjøre `echo "skall: $FNR_MASKE_EKTE_SKALL"` i en økt under `~/source/nav`. Svaret skal vise stien til skallet ditt, for eksempel `skall: /bin/zsh`. Bare pluginen setter den variabelen. Er den tom, er pluginen ikke lastet. opencode v2 hopper over en plugin som feiler ved oppstart uten å si fra, så sjekken er den eneste måten å se det på.

Avinstaller ved å slette lenka i `~/.config/opencode/plugins/` og starte opencode på nytt.

## Feil stenger

Pluginen slipper ingenting umaskert gjennom. Før hver shell-kommando sjekker den at fnr-guard finnes og har `masker` (fila `src/masker.mjs`, som kom i 1.1.0). Mangler den, kjører ikke kommandoen, så med fnr-guard borte eller 1.0.0 kjører ingen shell-kommandoer under `~/source/nav`. Feiler maskeren først mens den masker utskriften, har kommandoen alt kjørt, og da holdes utskriften tilbake. Feiler den på et verktøysvar, holdes svaret tilbake, og feiler den på forespørselen, sendes den ikke.

## Innstillinger

| Variabel | Hva | Standard |
|---|---|---|
| `FNR_MASKE_ROT` | Mappa pluginen gjelder under | `~/source/nav` |
| `FNR_GUARD_BIN` | `bin/fnr-guard.mjs` i fnr-guard | `~/source/nav/fnr-guard/bin/fnr-guard.mjs` |
| `FNR_GUARD_HJEM` | Mappa med hvelvet og `navn.txt` | `~/.config/fnr-guard` |
| `FNR_MASKE_NODE` | Node som kjører maskeren | `node` fra `PATH` |

Hvelvet (`~/.config/fnr-guard/hvelv.tsv`, mode 600) husker hvilket nummer hvert token står for. Samme nummer gir samme token i alle økter på maskinen din. Fordi hvelvet har numrene i klartekst, maskeres et kall som leser mappa (`FNR_GUARD_HJEM`), også i økter utenfor `~/source/nav`. `fnr-guard masker oppslag --til <fil>` bytter token tilbake til numrene i en fil, for skript som trenger dem.

Strengene i `~/.config/fnr-guard/navn.txt` (én per linje) maskeres alltid, også uten et nummer i nærheten. Fila er valgfri, og du lager den selv.

## Kjente hull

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

Testene bruker den ekte maskeren (`FNR_GUARD_BIN`, standard `~/source/nav/fnr-guard`) og et eget hvelv i en midlertidig mappe. Numrene lages mens testene kjører.
