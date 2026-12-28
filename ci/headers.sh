python3 -B -u ci/headers.py "$tmp" >"$log/headers-server.log" 2>&1 &
header_service=$!
fixture_ready headers-ready
header_dir="$tmp/headers-collection/folder-1/folder-2"
header_url="$(<"$tmp/headers-ready")/headers"
header_send() {
  local offset=${2:-0}
  auth_expect 674 "$((86 + offset))" "$header_url"
  auth_tap 1001 "$((40 + offset))"
  auth_tap 905 "$((40 + offset))"
  auth_tap 1085 "$((40 + offset))"
  auth_expect 674 "$((86 + offset))" "$header_url"
  auth_tap 1117 "$((86 + offset))"
  fixture_ready "headers-$1"
  auth_expect 920 "$((492 + offset))" "$(<"$tmp/headers-$1")"
}
auth_start headers headers-collection
header_send 1
capture headers-initial
auth_tap 860 40
capture headers-rules
auth_tap 939 40
for y in 290 336 382 428; do auth_tap 1082 "$y"; done
capture headers-omit
auth_tap 1088 40
auth_tap 1118 40
timeout 5 bash -c 'until grep -Fq "omitHeaders:" "$1"; do sleep .1; done' _ "$header_dir/get-headers.bru"
for key in User-Agent Accept Accept-Encoding Connection; do
  grep -Fixq "    $key" "$header_dir/get-headers.bru"
done
auth_close
auth_start headers-restored headers-collection
header_send 2
auth_tap 214 352
capture headers-scope
auth_tap 959 492
auth_edit 193 Accept 539
auth_edit 703 application/example 539
auth_expect 193 539 Accept
auth_expect 703 539 application/example
auth_tap 110 446
timeout 5 bash -c 'until grep -Fxq "  Accept: application/example" "$1"; do sleep .1; done' _ "$header_dir/folder.bru"
header_send 3 36 # saved folder notification
auth_close

# The runner must independently pick up both saved files and run the
# original script chain with a fresh opt-in.
launch headers-runner --collection "$tmp/headers-collection"
expect 'timeline-headers'
click 'Collection runner'
expect 'Enable scripts'
click 'Enable scripts'
expect 'Disable scripts'
click 'Start run'
fixture_ready headers-4
expect '1 finished   /   0 failed'
capture headers-runner
close_app
kill -0 "$header_service"
test ! -e "$tmp/failed"
test "$(grep -c '^PASS headers request ' "$log/headers-server.log")" = 4
echo 'PASS GTK inherited headers, scripts, default omissions, folder edits, restart and runner'
