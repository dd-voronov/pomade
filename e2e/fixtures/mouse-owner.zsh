#!/bin/zsh
# Pomade e2e — a program that owns the mouse, as Claude Code's fullscreen view does: it turns mouse
# reporting on (press, drag and any-motion reports, SGR encoding), repaints a status line on a
# timer, and answers the release of a left-button gesture by copying "its selection" — the
# MOUSE-OWNED-SELECTION line — with an OSC 52 clipboard write, then shows `copied <n>`. A typed `y`
# makes an OSC 52 write that answers no gesture, then prints UNPROMPTED-WRITE-SENT. The terminal's
# own selection never forms while it runs.

copy() { printf '\e]52;c;%s\a' "$(print -n -- "$1" | base64)" }

print 'MOUSE-OWNED-SELECTION'
printf '\e[?1000h\e[?1002h\e[?1003h\e[?1006h'
print 'MOUSE-OWNER-READY'
( i=0; while :; do i=$((i+1)); printf '\e7\e[20;1H\e[2Kstatus tick %d\e8' $i; sleep 0.1; done ) &
trap 'kill $! 2>/dev/null' EXIT
stty raw -echo

seq=''
copies=0
while read -rs -k 1 c; do
  if [[ -z $seq && $c != $'\e' ]]; then
    [[ $c == y ]] && { copy 'UNPROMPTED-CLIPBOARD-WRITE'; printf '\r\nUNPROMPTED-WRITE-SENT\r\n' }
    continue
  fi
  seq+=$c
  # A sequence ends at its final letter (or ~). An SGR mouse report ends in M (press, drag,
  # motion) or m (release); `ESC [<0;…m` is the left button's release.
  if (( ${#seq} > 2 )) && [[ $c == [A-Za-z~] ]]; then
    [[ $seq == $'\e[<0;'*m ]] && { copy 'MOUSE-OWNED-SELECTION'; printf '\e[22;1H\e[2Kcopied %d' $((++copies)) }
    seq=''
  fi
done
