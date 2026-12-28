# Sourced by desktop.sh. A real private window has neither a trace nor a
# history file. Read GTK text using the isolated Xvfb clipboard.
python3 -B -u ci/auth.py "$tmp" >"$log/auth-server.log" 2>&1 &
auth_service=$!
fixture_ready auth-ready
auth_start() {
  events="$log/auth-$1.log"
  [[ -z "$pid" ]]
  ./out/native --collection "$tmp/${2:-auth-collection}" >"$events" 2>&1 &
  pid=$!
  wid=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
  timeout 10 xdotool windowactivate --sync "$wid"
  sleep .25
}
auth_close() {
  xdotool key --clearmodifiers alt+F4
  wait "$pid"
  pid=''
  if grep -Eiq '^VIEW |^CONTROL |secret-key-value|scope-fixture|(branch|edited)(\+|%2b)value' \
      "$events" "$log/auth-server.log"; then
    events=''
    echo 'Unexpected trace or credential in private logs' >&2
    return 1
  fi
}
auth_tap() {
  # Let GTK dispatch pointer motion to newly mounted controls first.
  xdotool mousemove --window "$wid" "$1" "$2" sleep .08 click 1
  sleep .15
}
auth_expect() {
  local actual
  for _ in {1..16}; do
    kill -0 "$pid"
    printf '%s' sentinel | xclip -selection clipboard -in
    auth_tap "$1" "$2"
    xdotool key --clearmodifiers ctrl+a ctrl+c
    sleep .1
    actual=$(timeout 2 xclip -selection clipboard -out)
    if [[ "$actual" == "$3" ]]; then return 0; fi
  done
  echo "Private GTK field at $1,$2 did not match in ${events##*/} (line ${BASH_LINENO[0]})" >&2
  return 1
}
auth_select() {
  # The previous request can still own the widgets while React swaps the
  # editor. Confirm the new URL before clicking a control on the next screen.
  auth_tap 135 "$1"
  selected_url="$(<"$tmp/auth-ready")$2"
  auth_expect 674 86 "$selected_url"
}
auth_edit() {
  auth_tap "$1" "${3:-178}"
  printf '%s' "$2" | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+a ctrl+v
  sleep .2
  printf '%s' sentinel | xclip -selection clipboard -in
}
auth_send() {
  auth_tap 1117 86
  fixture_ready "auth-$1"
  auth_expect 920 492 "$(<"$tmp/auth-$1")"
}
auth_script() {
  auth_tap 1001 40 # Scripts
  auth_tap 905 40  # Enable scripts for this pinned fixture only
  auth_tap 1085 40 # Back to request
  auth_expect 674 86 "$selected_url"
  auth_send "$1"
  auth_tap 921 372 # Checks
  auth_expect 920 492 "PASS  detects API key auth when the $2 key is interpolated"
  capture "auth-$2-check"
}

if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == headers ]]; then
  source ci/headers.sh
  if [[ ${SCENARIO:-all} == headers ]]; then return; fi
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == scopes ]]; then
  source ci/scopes.sh
  if [[ ${SCENARIO:-all} == scopes ]]; then return; fi
fi
auth_start initial
auth_send 1 # inherited folder API key overrides the collection
auth_select 325 '/public'
auth_send 2 # explicit mode:none on the public folder
auth_select 371 '/header'
auth_script 3 header
auth_select 417 '/query?keep=1'
auth_script 4 query
auth_select 463 '/root?keep=1'
auth_send 5 # collection API key header

# Override the inherited credential. Confirm all three fields survive a
# restart and that the private value never enters the editable URL.
auth_tap 707 132 # Auth · Inherit
for _ in {1..4}; do auth_tap 1117 132; done # No auth, Basic, Bearer, API key
auth_edit 486 edited_key
auth_edit 868 'edited+value&more'
auth_tap 1104 178 # Header -> Query param
# Visit every other mode, including the parent. The unsaved API key and
# its placement must survive both the mode cycle and request navigation.
for _ in {1..5}; do auth_tap 1117 132; done
auth_expect 486 178 edited_key
auth_select 325 '/public'
auth_select 463 '/root?keep=1'
auth_tap 707 132
auth_expect 486 178 edited_key
auth_tap 1118 40 # Save
auth_file="$tmp/auth-collection/root.bru"
timeout 5 bash -c 'until grep -Fxq "  placement: queryparams" "$1"; do sleep .06; done' _ "$auth_file"
grep -Fxq '  auth: apikey' "$auth_file"
grep -Fxq '  key: edited_key' "$auth_file"
grep -Fxq '  value: edited+value&more' "$auth_file"
grep -Fxq "  url: $(<"$tmp/auth-ready")/root?keep=1" "$auth_file"
auth_close

auth_start reopened
touch "$tmp/auth-reopened"
auth_select 463 '/root?keep=1'
auth_tap 707 132
auth_expect 486 178 edited_key
auth_expect 674 86 "$(<"$tmp/auth-ready")/root?keep=1"
auth_send 6
auth_expect 674 86 "$(<"$tmp/auth-ready")/root?keep=1"
capture auth-reopened
auth_close
kill -0 "$auth_service"
test ! -e "$tmp/failed"
test "$(grep -c '^PASS private authorization exchange ' "$log/auth-server.log")" = 6
echo 'PASS GTK API key inheritance, folder override and opt-out, both pinned Chai tests, edit, save and restart'
