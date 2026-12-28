# Save replies through the actual opt-in controls. History mode disables
# --trace, so inspect selected text in GTK and the owner's private file.
journal_dir=$(mktemp -d)
journal="$journal_dir/records.json"
collection="$tmp/journal"
mkdir -p "$collection"
cp "$tmp/workspace/"{basic.bru,bearer.bru,bruno.json} "$collection/"
printf '\nassert {\n  res.status: eq 201\n}\n' >>"$collection/bearer.bru"
journal_start() {
  events="$log/journal-$1.log"
  shift
  ./out/native --history "$journal" "$@" >"$events" 2>&1 &
  pid=$!
  wid=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
  timeout 10 xdotool windowactivate --sync "$wid"
  sleep .25
}
journal_close() {
  xdotool key --clearmodifiers alt+F4
  wait "$pid"
  pid=''
  if grep -Eq 'secret-value|token-value|authorized-|^VIEW ' "$events"; then exit 1; fi
}
tap() {
  xdotool mousemove --window "$wid" "$1" "$2" click 1
  sleep .17
}
journal_expect() {
  local actual
  for _ in {1..6}; do
    kill -0 "$pid"
    # xclip forks a selection owner. Keep its stdout out of the command
    # substitution so a missed Ctrl+C cannot keep the capture pipe open.
    printf '%s' sentinel | xclip -selection clipboard -in >/dev/null
    tap "$1" "$2"
    xdotool key --clearmodifiers ctrl+a ctrl+c
    sleep .1
    if actual=$(timeout 2 xclip -selection clipboard -out) && [[ "$actual" == "$3" ]]; then
      return 0
    fi
  done
  echo "GTK field at $1,$2 did not match in ${events##*/} (line ${BASH_LINENO[0]})" >&2
  return 1
}
journal_input() {
  tap "$1" "$2"
  printf '%s' "$3" | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+a ctrl+v
  sleep .2
}
save_reply() {
  local previous=''
  if [[ -s "$tmp/$1" ]]; then previous=$(<"$tmp/$1"); fi
  tap "${2:-1117}" 86
  timeout 7 bash -c 'until test -s "$1" && [[ $(<"$1") != "$2" ]] && grep -Fq "authorized-$(<"$1")" "$3"; do
    kill -0 "$4" || exit 1
    sleep .08
  done' _ "$tmp/$1" "$previous" "$journal" "$pid"
}

journal_start initial --collection "$collection"
tap 940 372
for i in 1 2 3; do
  save_reply basic
  basic[$i]=$(<"$tmp/basic")
done
tap 135 325
tap 940 372
for i in 1 2; do
  save_reply bearer
  bearer[$i]=$(<"$tmp/bearer")
done
journal_close
test "$(stat -c %a "$journal")" = 600
python3 -B - "$journal" <<'PY'
import json, sys
from pathlib import Path
raw = Path(sys.argv[1]).read_text()
assert all(s not in raw for s in ('secret-value', 'token-value', '127.0.0.1', '.bru', 'bruno-id'))
groups = json.loads(raw)['groups']
assert [len(g['entries']) for g in groups] == [2, 3]
items = [entry for group in groups for entry in group['entries']]
assert all(i['recordedAt'] > 0 and i['requestShape'] == {'bodyType': 'none', 'headerCount': 0} for i in items)
assert items[0]['checks'] == [{'passed': False}]
PY
journal_start restored --collection "$collection"
journal_input 673 86 'draft-must-survive'
tap 207 444
capture journal-list
journal_body() {
  journal_expect 831 "$1" '{"reply":"authorized-'"$2"'"}'
}
journal_body 444 "${bearer[2]}"
tap 1116 129 # next page
journal_body 315 "${basic[1]}"
tap 987 129
tap 993 86 # only failed assertions
tap 1117 206
journal_body 360 "${bearer[1]}"
tap 963 250 # open the source, without resending
journal_expect 670 86 "$(cat "$tmp/url")/bearer"
tap 120 279
journal_expect 670 86 'draft-must-survive'
tap 207 444
journal_input 330 86 "${basic[2]}"
journal_body 315 "${basic[2]}"
tap 1111 210 # remove the selected entry
capture journal-confirm
tap 105 191 # cancel
journal_body 315 "${basic[2]}"
tap 1111 210
# A second native window saves a reply outside this collection. The
# selection from the first window must now fail its revision check.
second_window_send() {
  local original_window=$wid original_log=$events
  journal_owner=$pid
  journal_start "$1" --request "$tmp/workspace/basic.bru"
  tap 725 372
  save_reply basic 897
  journal_close
  wid=$original_window
  events=$original_log
  pid=$journal_owner
  journal_owner=''
  timeout 10 xdotool windowactivate --sync "$wid"
}
second_window_send unrelated
unrelated=$(<"$tmp/basic")
before=$(sha256sum "$journal")
tap 285 191 # stale confirmation
[[ $(sha256sum "$journal") == "$before" ]]
capture journal-conflict
tap 817 40 # refresh and confirm again
journal_body 315 "${basic[2]}"
tap 1111 210
tap 285 191
timeout 5 bash -c 'while grep -Fq "$1" "$2"; do sleep .08; done' _ "${basic[2]}" "$journal"
for id in "${basic[1]}" "${basic[3]}" "${bearer[@]}" "$unrelated"; do
  grep -Fq "authorized-$id" "$journal"
done
tap 1090 40 # back to editor with the in-memory draft and updated list
journal_expect 673 86 'draft-must-survive'
journal_body 510 "${basic[3]}"
tap 1014 418 # older skips the removed reply
journal_body 510 "${basic[1]}"
tap 207 444
journal_input 330 86 'bearer.bru'
journal_body 360 "${bearer[2]}"
tap 949 40 # clear all in collection, including filtered-out replies
capture journal-clear
tap 282 155
timeout 5 bash -c 'while grep -Fq "$1" "$2"; do sleep .08; done' _ "${basic[1]}" "$journal"
python3 -B - "$journal" "$unrelated" <<'PY'
import json, sys
with open(sys.argv[1]) as file:
    groups = json.load(file)['groups']
assert len(groups) == 1 and len(groups[0]['entries']) == 1
assert json.loads(groups[0]['entries'][0]['text'])['reply'] == 'authorized-' + sys.argv[2]
PY
journal_close
journal_start remaining --request "$tmp/workspace/basic.bru"
journal_body 510 "$unrelated"
capture journal-remaining
[[ $(<"$tmp/bearer") == "${bearer[2]}" && $(<"$tmp/basic") == "$unrelated" ]]
echo 'PASS saved HTTP history, paging, search, failed checks, draft, stale selection, one deletion and scoped clear'
# The two-step Clear control in the old editor must reject the same race.
tap 878 372
second_window_send concurrent
concurrent=$(<"$tmp/basic")
before=$(sha256sum "$journal")
tap 878 372
[[ $(sha256sum "$journal") == "$before" ]]
tap 386 40 # standalone History, immediately left of Collections
journal_body 360 "$concurrent"
tap 595 40 # Refresh repairs the stale editor state
tap 877 40 # Back to editor
journal_body 510 "$unrelated"
tap 909 418 # Newer
journal_body 510 "$concurrent"
tap 725 372
save_reply basic 897
grep -Fq "$unrelated" "$journal"
grep -Fq "$concurrent" "$journal"
echo 'PASS stale editor clear, refresh preserving current response and re-enabled opt-in'
journal_close
unlink "$journal"
rmdir "$journal_dir"
