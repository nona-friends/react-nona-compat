launch collection --collection "$tmp/workspace"
expect 'Inventory'
expect 'Orders/order.bru'
expect '1–3 / 3'
click 'Send'
expect 'Variable is missing'
input 'edited' 'Header value'
click 'Basic access'
expect 'Auth · Basic'
click 'Auth · Basic'
expect 'Username'
click 'Create order'
expect 'Unsaved changes'
click 'Save'
expect 'Saved'
grep -Fq 'X-Entry: edited' "$tmp/workspace/Orders/order.bru"
grep -Fq 'url: {{path}}/{{city}}' "$tmp/workspace/Orders/order.bru"
input 'orders' 'Find request'
expect '1–1 / 1'
input '' 'Find request'
expect '1–3 / 3'
click 'No environment'
expect 'Local'
click 'Edit'
expect 'Variable   /   1 of 6'
input 'London' 'Variable value'
click 'Save environment'
expect 'Environment saved'
grep -Fq 'city: London' "$tmp/workspace/environments/Local.bru"
click 'Local'
expect 'Staging'
click 'Send'
fixture_ready Rome
expect "Rome-$(cat "$tmp/Rome")"
capture staging
close_app

launch selected --collection "$tmp/workspace" --environment Local
click 'Send'
fixture_ready London
expect "London-$(cat "$tmp/London")"
expect 'checks 3 of 3'
capture inventory
click 'Collection runner'
expect '3 selected'
input 'daily' 'Include tags'
expect '1 selected'
input 'smoke' 'Exclude tags'
expect '0 selected'
input '' 'Exclude tags'
input '3' 'Iterations'
click 'Continue on failure'
click 'Start run'
expect 'Stopped'
expect '2 finished   /   1 failed'
expect 'failed · 422'
expect 'Failed · res.status: eq'
fixture_ready order-4
test ! -e "$tmp/order-5"
capture report
input '6000' 'Delay'
click 'Start run'
fixture_ready order-5
expect '1 finished'
click 'Stop run'
expect 'Cancelled'
click 'Back to request'
expect 'Orders/order.bru'
click 'Bearer access'
expect 'Auth · Bearer'
click 'Auth · Bearer'
expect 'Token'
click 'Send'
expect 'Trace requires a loopback URL'
close_app
if grep -Eq 'token-value|secret-value' "$log/collection.log" "$log/selected.log"; then exit 1; fi

# Authorization is available only outside trace mode. Read the synthetic
# service's observations, keeping both credentials out of application logs.
private=$(mktemp -d)
history="$private/previews.json"
for mode in basic bearer; do
  ./out/native --request "$tmp/workspace/$mode.bru" --history "$history" >"$log/$mode.log" 2>&1 &
  pid=$!
  wid=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
  timeout 10 xdotool windowactivate --sync "$wid"
  if [[ "$mode" == bearer ]]; then
    xdotool mousemove --window "$wid" 725 372 click 1
  fi
  xdotool mousemove --window "$wid" 897 86 click 1
  fixture_ready "$mode"
  if [[ "$mode" == bearer ]]; then
    timeout 5 bash -c 'until test -s "$1"; do sleep .07; done' _ "$history"
  else
    sleep .2
    test ! -e "$history"
  fi
  xdotool key --clearmodifiers alt+F4
  wait "$pid"
  pid=''
  if grep -Eq 'token-value|secret-value' "$log/$mode.log"; then exit 1; fi
done
test "$(stat -c %a "$history")" = 600
if grep -Eq 'token-value|secret-value|bruno-id|bearer.bru|127\.0\.0\.1' "$history"; then exit 1; fi
nonce=$(<"$tmp/bearer")
grep -Fq "authorized-$nonce" "$history"
# Recover the saved body in a new, untraced window without a second send.
restore_preview() {
  ./out/native --request "$tmp/workspace/bearer.bru" --history "$history" >"$log/restored.log" 2>&1 &
  pid=$!
  wid=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
  timeout 10 xdotool windowactivate --sync "$wid"
  printf '%s' sentinel | xclip -selection clipboard -in
  xdotool mousemove --window "$wid" 750 545 click 1
  xdotool key --clearmodifiers ctrl+a ctrl+c
  sleep .15
  timeout 2 xclip -selection clipboard -out | grep -Fq "authorized-$nonce"
  capture restored
  xdotool mousemove --window "$wid" 880 372 click 1
  grep -Fq "authorized-$nonce" "$history"
  xdotool click 1
  timeout 4 bash -c 'while grep -Fq "$1" "$2"; do sleep .07; done' _ "$nonce" "$history"
  python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["groups"] == []' "$history"
  test "$(cat "$tmp/bearer")" = "$nonce"
  xdotool key --clearmodifiers alt+F4
  wait "$pid"
  pid=''
}
restore_preview
unlink "$history"
rmdir "$private"
echo 'PASS history off by default, explicit save, private permissions, restored GTK preview and confirmed clear'
test ! -e "$tmp/order-6"
echo 'PASS nested collection, drafts, variable precedence, persistence, auth, assertions, runner and cancellation'
