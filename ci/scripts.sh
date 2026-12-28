# Sourced by desktop.sh under the same private GTK display as the other flows.
node ci/scripts.mjs "$tmp" >"$log/scripts-server.log" 2>&1 &
script_service=$!
fixture_ready scripts-ready
edit='req.setHeader("X-Edit", "saved");'

launch scripts-edit --collection "$tmp/scripts"
expect 'Orders/create.bru'
click 'Scripts'
expect 'Enable scripts'
press entry 'Pre request'
printf '%s' "$edit" | xclip -selection clipboard -in
xdotool key --clearmodifiers ctrl+a ctrl+v
sleep .2
click 'Back to request'
expect 'Unsaved changes'
click 'Save'
expect 'Saved'
grep -Fxq "  $edit" "$tmp/scripts/Orders/create.bru"
close_app

# Read from the native editors, not just from the files on disk. Editable
# fields are deliberately omitted from VIEW, so use the private clipboard.
check_script() {
  press entry "$1"
  printf '%s' sentinel | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+a ctrl+c
  sleep .12
  timeout 2 xclip -selection clipboard -out | grep -Fq "$2"
}
launch scripts-reopen --collection "$tmp/scripts"
expect 'Orders/create.bru'
click 'Send'
expect 'Enable scripts first'
test ! -e "$tmp/scripts-1"
test ! -e "$tmp/failed"
click 'Scripts'
expect 'Enable scripts'
check_script 'Pre request' "$edit"
click 'Post response'
check_script 'Post response' 'bru.setVar("ticket", res.getBody().ticket)'
click 'Tests'
check_script 'Tests' 'await Promise.resolve(res.getBody())'
capture scripts-editor
click 'Enable scripts'
expect 'Disable scripts'
click 'Back to request'
touch "$tmp/allow-send"
click 'Send'
fixture_ready scripts-1
expect 'checks 3 of 3'
expect "$(cat "$tmp/scripts-1")"
click 'Checks'
expect 'PASS  created'
expect 'PASS  ticket passed'
capture scripts-checks

# The runner requires its own opt-in. The second request must consume the
# fresh ID published by the first request's post-response script.
click 'Collection runner'
expect '2 selected'
expect 'Enable scripts'
click 'Enable scripts'
expect 'Disable scripts'
touch "$tmp/allow-run"
click 'Start run'
expect '2 finished   /   1 failed'
expect 'passed · 201'
expect 'failed · 200'
expect 'Failed · intentional failure'
fixture_ready scripts-3
test "$(cat "$tmp/scripts-1")" != "$(cat "$tmp/scripts-2")"
cmp "$tmp/scripts-2" "$tmp/scripts-3"
capture scripts-runner
close_app
kill -0 "$script_service"
test ! -e "$tmp/failed"
echo 'PASS script edits, opt-in, inherited headers, async checks and shared runner variables'
