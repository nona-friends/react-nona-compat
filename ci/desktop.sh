#!/usr/bin/env bash
set -euo pipefail
case ${SCENARIO:-all} in
  all|demo|network|collection|journal|auth|scopes|headers|graphql|scripts|transfer|uploads|events|websocket|socket-tls|grpc|grpc-tls) ;;
  *) echo 'Unknown GTK scenario' >&2; exit 2 ;;
esac
log=out/receipts
mkdir -p "$log"
if [[ ${1:-} != display ]]; then
  (cd out && sha256sum -c SHA256SUMS)
  ldd out/native | tee "$log/libraries.txt"
  export LANG=C.UTF-8 GDK_BACKEND=x11 GSK_RENDERER=cairo
  exec timeout -k 5 420 dbus-run-session -- xvfb-run -a -s '-screen 0 1440x1024x24 -nolisten tcp' bash ci/desktop.sh display
fi

tmp=$(mktemp -d "$PWD/out/session.XXXXXXXX")
pid=''
journal_owner=''
auth_service=''
scope_service=''
header_service=''
fixture=''
graph=''
script_service=''
transfer_service=''
upload_service=''
event_service=''
socket_service=''
tls_service=''
grpc_service=''
grpc_tls_service=''
events=''
timeout 8 bash -c 'until xdotool getdisplaygeometry >/dev/null 2>&1; do sleep .05; done'
openbox >"$log/openbox.log" 2>&1 &
wm=$!
cleanup() {
  local result=$?
  if (( result != 0 )); then
    scrot -o "$log/failure.png" || true
    if [[ -n "$events" ]]; then tail -40 "$events" || true; fi
    if [[ -n "$fixture" ]]; then tail -30 "$log/fixture.log" || true; fi
    if [[ -n "$auth_service" ]]; then tail -30 "$log/auth-server.log" || true; fi
    if [[ -n "$header_service" ]]; then tail -12 "$log/headers-server.log" || true; fi
    if [[ -n "$script_service" ]]; then tail -30 "$log/scripts-server.log" || true; fi
    if [[ -n "$transfer_service" ]]; then tail -30 "$log/transfer-server.log" || true; fi
    if [[ -n "$upload_service" ]]; then tail -30 "$log/uploads-server.log" || true; fi
    if [[ -n "$event_service" ]]; then tail -30 "$log/events-server.log" || true; fi
    if [[ -n "$socket_service" ]]; then tail -30 "$log/websocket-server.log" || true; fi
    if [[ -n "$grpc_tls_service" ]]; then tail -30 "$log/grpc-tls-server.log" || true; fi
    if [[ -n "$grpc_service" ]]; then tail -30 "$log/grpc-server.log" || true; fi
    if [[ -n "$tls_service" ]]; then tail -30 "$log/socket-tls-server.log" || true; fi
  fi
  for process in "$pid" "$journal_owner" "$auth_service" "$scope_service" "$header_service" "$grpc_tls_service" "$grpc_service" "$tls_service" "$socket_service" "$event_service" "$upload_service" "$transfer_service" "$script_service" "$graph" "$fixture" "$wm"; do
    if [[ -n "$process" ]]; then
      kill "$process" 2>/dev/null || true
      wait "$process" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT
timeout 8 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'

# Only the newest render following the last interaction can satisfy a check.
expect() {
  local view previous=''
  for _ in {1..65}; do
    kill -0 "$pid"
    view=$(awk -v n="$after" 'NR > n && /^VIEW / { latest=$0 } END { print latest }' "$events")
    if [[ "$view" == "VIEW "*"$1"* && "$view" == "$previous" ]]; then return 0; fi
    previous=$view
    sleep .10
  done
  echo "Missing '$1' in latest view: $view" >&2
  return 1
}
launch() {
  events="$log/$1.log"
  shift
  [[ -z "$pid" ]]
  ./out/native --trace "$@" >"$events" 2>&1 &
  pid=$!
  timeout 15 bash -c 'until grep -Fxq READY "$1"; do kill -0 "$2" || exit 1; sleep .05; done' _ "$events" "$pid"
  wid=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
  timeout 10 xdotool windowactivate --sync "$wid"
  after=0
  expect ''
}
capture() { scrot -o "$log/$1.png"; }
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
close_app() {
  xdotool key --clearmodifiers alt+F4
  wait "$pid"
  pid=''
  test "$(grep -Fxc CLOSED "$events")" = 1
}
press() {
  local x y
  if ! read -r x y < <(awk -v role="$1" -v label="$2" '
    /^VIEW / { count=0 }
    $1=="CONTROL" && $4==role {
      if (label=="" || substr($0,index($0," " role " ")+length(role)+2)==label) {
        count++; x=$2; y=$3
      }
    }
    END { if (count==1) printf "%.0f %.0f\n", x, y }
  ' "$events"); then
    echo "Expected one $1 '$2'" >&2
    return 1
  fi
  after=$(wc -l <"$events")
  xdotool mousemove --window "$wid" "$x" "$y" click 1
  sleep .12
}
click() { press button "$1"; }
input() {
  press entry "${2:-}"
  after=$(wc -l <"$events")
  xdotool key --clearmodifiers ctrl+a BackSpace
  if [[ -n "$1" ]]; then xdotool type --clearmodifiers --delay 30 -- "$1"; fi
  sleep .18
}

if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == demo ]]; then
  launch demo --demo
  capture initial
  source ci/scenario.sh
  capture final
  close_app
  echo 'PASS GTK demo and clean exit'
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == network || ${SCENARIO:-all} == collection || ${SCENARIO:-all} == journal ]]; then
  python3 -B -u ci/fixture.py "$tmp" >"$log/fixture.log" 2>&1 &
  fixture=$!
  timeout 15 bash -c 'until test -s "$1"; do kill -0 "$2" || exit 1; sleep .05; done' _ "$tmp/url" "$fixture"
  if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == network ]]; then source ci/network.sh; fi
  if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == collection ]]; then source ci/collection.sh; fi
  if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == journal ]]; then source ci/journal.sh; fi
  [[ -z "$pid" ]]
  kill -0 "$fixture"
  echo 'PASS GTK network and clean exit'
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == graphql ]]; then
  source ci/graphql.sh
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == scripts ]]; then
  source ci/scripts.sh
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == transfer ]]; then
  source ci/transfer.sh
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == uploads ]]; then
  source ci/uploads.sh
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == events ]]; then
  source ci/events.sh
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == websocket ]]; then
  source ci/websocket.sh
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == socket-tls ]]; then
  source ci/socket-tls.sh
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == grpc ]]; then
  source ci/grpc.sh
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == grpc-tls ]]; then
  source ci/grpc-tls.sh
fi
if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == auth || ${SCENARIO:-all} == scopes || ${SCENARIO:-all} == headers ]]; then
  source ci/auth.sh
fi
