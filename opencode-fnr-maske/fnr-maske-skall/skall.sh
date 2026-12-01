#!/bin/bash
# Skallet opencode-fnr-maske.js gir opencode i stedet for det ekte (PR 3).
# opencode velger argumentene ut fra navnet på skallet, så zsh, bash og sh
# her er lenker til denne fila. Den kjører det ekte skallet med de samme
# argumentene og sender stdout og stderr gjennom `fnr-guard masker`.
# Kommandoen er urørt, så tilgangssjekken i opencode leser den som før.
#
# Pluginen setter variablene. Mangler en av dem, kjører ikke kommandoen (D7).
# Exit-koden er kommandoens, eller maskerens når den feiler.
if [[ ! -x "${FNR_MASKE_EKTE_SKALL-}" || ! -x "${FNR_MASKE_NODE-}" || ! -f "${FNR_GUARD_BIN-}" ]]; then
  echo "fnr-maske: innpakningen mangler skallet, node eller maskeren; kommandoen kjøres ikke umaskert (D7)" >&2
  exit 126
fi
# bash skriver en statuslinje med hele røret på stderr når et ledd dør av et
# signal. Den går til /dev/null; maskerens egne feil og meldingen under går
# til den ekte stderr gjennom fd 3, som kommandoen ikke får.
exec 3>&2 2>/dev/null
"$FNR_MASKE_EKTE_SKALL" "$@" 2>&1 3>&- | "$FNR_MASKE_NODE" "$FNR_GUARD_BIN" masker ${FNR_MASKE_LINJE:+--linje} 2>&3 3>&-
status=("${PIPESTATUS[@]}")
if [[ ${status[1]} -ne 0 ]]; then
  echo "fnr-maske: maskeren feilet (exit ${status[1]}); utskriften er holdt tilbake (D7)" >&3
  exit "${status[1]}"
fi
exit "${status[0]}"
