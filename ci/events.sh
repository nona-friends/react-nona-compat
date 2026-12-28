# Interrupted streams stay open until the real GTK client closes them.
python3 -B -u ci/events.py "$tmp" >"$log/events-server.log" 2>&1 &
event_service=$!
fixture_ready events-ready
launch events --collection "$(<"$tmp/events-dir")" --timeout 30000
expect 'Stream.bru'
click Send
expect 'Live'
expect '[progress]'
expect '"state": "ready"'
clock_ms() { sed -n 's/^VIEW .*Live   \/   \([0-9]*\) ms.*/\1/p' "$events" | tail -1; }
first_ms=$(clock_ms)
sleep 1
test "$(clock_ms)" -gt "$first_ms"
click Other
expect 'Other.bru'
expect 'Return to stream'
touch "$tmp/events-next"
sleep .5
click 'Return to stream'
expect 'Café 東京\nsecond line'
expect '2 events'
test "$(clock_ms)" -gt "$((first_ms + 1000))"
click 'Previous event'
expect '[progress]'
capture events
click Other
expect 'Return to stream'
click Stream
expect '[progress]'
click Raw
expect '{"state":"ready","count":2}'
click JSON
expect '"count": 2'
click 'Raw stream'
expect 'data: second line'
click Headers
expect 'text/event-stream'
click Events
expect '[progress]'
click 'Next event'
expect 'Café 東京\nsecond line'
test ! -e "$tmp/closed-1"
click Resend
fixture_ready closed-1
expect 'hold for cancel'
expect '1 event'
test ! -e "$tmp/closed-2"
click Cancel
fixture_ready closed-2
expect Cancelled
expect 'hold for cancel'
click Send
fixture_ready events-finished
expect Complete
expect '3 events'
expect 'checks 2 of 2'
expect '|EOF'
click 'Previous event'
expect 'Café 東京\nsecond line'
click Latest
expect '|EOF'
click Other
expect 'Other.bru'
click Send
fixture_ready events-other
expect 'ordinary response'
click Stream
expect '3 events'
expect '|EOF'
click Send
expect '|interrupted'
click 'Raw stream'
expect 'data: pending'
click Cancel
fixture_ready closed-4
expect Cancelled
click Older
expect 'checks 2 of 2'
click Checks
expect 'PASS'
click Newer
expect Cancelled
expect '|interrupted'
# Switching away before a repeat request receives headers must cancel it.
click Send
fixture_ready before-headers
click Other
expect 'Other.bru'
fixture_ready closed-5
close_app

# Explicitly opt in, then read the last parsed event in a second process.
event_private=$(mktemp -d)
history="$event_private/events.json"
event_text() {
  # Keep the background clipboard owner from holding $(event_text) open.
  printf '%s' sentinel | xclip -selection clipboard -in >/dev/null
  xdotool mousemove --window "$wid" 570 590 click 1
  xdotool key --clearmodifiers ctrl+a ctrl+c
  sleep .2
  timeout 2 xclip -selection clipboard -out
}
for mode in save restore; do
  ./out/native --collection "$(<"$tmp/events-dir")" --history "$history" >"$log/events-$mode.log" 2>&1 &
  pid=$!
  wid=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
  timeout 10 xdotool windowactivate --sync "$wid"
  if [[ $mode == save ]]; then
    xdotool mousemove --window "$wid" 945 372 click 1
    xdotool mousemove --window "$wid" 1118 86 click 1
    timeout 5 bash -c 'until test -s "$1"; do sleep .07; done' _ "$history"
    test "$(stat -c %a "$history")" = 600
    python3 - "$history" <<'PY'
import json, sys
with open(sys.argv[1], encoding='utf-8') as source:
    [group] = json.load(source)['groups']
[preview] = group['entries']
assert preview['events'][0]['event'] == 'progress'
assert [row['data'] for row in preview['events'][1:]] == ['Café 東京\nsecond line', 'EOF']
assert len(preview['checks']) == 2 and all(row['passed'] for row in preview['checks'])
PY
    # Saving is still enabled. Leave during the next stream, return and
    # allow it to finish. The first saved response must stay byte-identical.
    before=$(sha256sum "$history")
    xdotool mousemove --window "$wid" 1118 86 click 1
    fixture_ready session-stream
    sleep .3
    test "$(event_text)" = 'switched away'
    xdotool mousemove --window "$wid" 142 326 click 1
    sleep .2
    xdotool mousemove --window "$wid" 142 280 click 1
    sleep .2
    touch "$tmp/release-session"
    sleep .4
    test "$(event_text)" = 'only in memory'
    test "$before" = "$(sha256sum "$history")"
  else
    test "$(event_text)" = EOF
  fi
  xdotool key --clearmodifiers alt+F4
  wait "$pid"
  pid=''
done
unlink "$history"
rmdir "$event_private"
test ! -s "$tmp/failed"
kill -0 "$event_service"
echo 'PASS GTK SSE incremental JSON and multiline events, elapsed time, tabs, resend, abort, EOF, checks and restart'
