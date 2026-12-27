# Sourced by the desktop driver with an independent loopback fixture.
fixture_ready() {
  local marker=$1
  for _ in {1..100}; do
    if [[ -s "$tmp/failed" ]]; then
      cat "$tmp/failed" >&2
      return 1
    fi
    if [[ -s "$tmp/$marker" ]]; then return 0; fi
    sleep .03
  done
  echo "Missing server receipt $marker" >&2
  return 1
}

launch live --request "$tmp/request.bru" --timeout 3000
expect 'Loaded'
input 'edited:42' 'Header value'
click 'Save'
expect 'Saved'
grep -Fxq '  X-Bruno-Case: edited:42' "$tmp/request.bru"
grep -Fxq '  ~X-Disabled: never-send' "$tmp/request.bru"
capture live
close_app

# Reload the on-disk edit. Only the server knows the new response IDs.
launch reopen --request "$tmp/request.bru" --timeout 3000
expect 'Loaded'
click 'Send'
fixture_ready id-1
first=$(<"$tmp/id-1")
expect 'HTTP 201'
expect "h-$first"
expect "accepted-$first"
capture response

click 'Send'
fixture_ready id-2
expect 'HTTP 422'
expect "invalid-$(<"$tmp/id-2")"

click 'Send'
fixture_ready waiting-3
expect 'Sending'
click 'Cancel'
expect 'Cancelled'
fixture_ready closed-3

click 'Send'
fixture_ready waiting-4
expect 'Timed out'
fixture_ready closed-4

click 'Send'
fixture_ready id-5
last=$(<"$tmp/id-5")
[[ "$last" != "$first" ]]
expect 'HTTP 201'
expect "h-$last"
expect "accepted-$last"
capture recovered

# A window close must abort the active transport as well as exit normally.
click 'Send'
fixture_ready waiting-6
expect 'Sending'
close_app
fixture_ready closed-6
cp "$tmp/request.bru" "$log/request.bru"
echo 'PASS saved Bruno request, real replies, cancellation, deadline, recovery and shutdown'
