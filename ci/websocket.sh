# A separate server checks the HTTP upgrade, masks, opcode, byte sequence
# and close handshake without sharing the client's frame implementation.
python3 -B -u ci/websocket.py "$tmp" >"$log/websocket-server.log" 2>&1 &
socket_service=$!
fixture_ready ws-ready
ws_dir=$(<"$tmp/ws-dir")
write_message() {
  press entry Message
  printf %s "$1" | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+a ctrl+v
  sleep .2
}
launch socket-edit --collection "$ws_dir"
expect Echo.bru
expect 'Message   /   1 of 2'
click 'Next msg'
expect '2 of 2'
write_message 'hello {{room}}'
click 'New msg'
expect '3 of 3'
click TEXT
expect '|JSON|'
click JSON
expect '|XML|'
write_message '<room>{{room}}</room>'
click 'Previous msg'
expect '2 of 3'
click 'Previous msg'
expect '1 of 3'
click Settings
expect 'Keepalive interval'
input '1500' 'Keepalive interval'
click Save
expect Saved
close_app
grep -Fq 'hello {{room}}' "$ws_dir/Echo.bru"
grep -Fq '<room>{{room}}</room>' "$ws_dir/Echo.bru"
grep -Fq 'keepAliveInterval: 1500' "$ws_dir/Echo.bru"

launch websocket --collection "$ws_dir"
expect 'Message   /   1 of 3'
click Connect
expect 'Connected · mqtt'
expect 'Unencrypted WS'
fixture_ready ws-open
fixture_ready ws-pong
expect '"city": "Café 東京"'
expect 'Pings received 1'
capture websocket
fixture_ready ws-ping
expect 'Pongs received 1'
click Ping
fixture_ready ws-manual
click 'Send message'
fixture_ready ws-json
expect 'json accepted'
click 'Next msg'
expect '2 of 3'
click 'Send message'
fixture_ready ws-text
expect 'text accepted'
click 'Next msg'
expect '3 of 3'
click 'Send message'
fixture_ready ws-xml
expect 'xml accepted'
expect '7 of 7'
click Earlier
expect '<room>green</room>'
expect 'Sent'
capture socket-log
click Later
expect 'xml accepted'
click Disconnect
fixture_ready ws-closed
expect 'Disconnected · 1000'
click Reconnect
fixture_ready ws-reconnected
expect 'reconnected'
expect 'Disconnected · 1000 · done'
click Timeout
expect Timeout.bru
click Connect
expect 'Handshake timed out'
fixture_ready ws-timeout
click Refused
expect Refused.bru
click Connect
expect 'Handshake HTTP 403'
fixture_ready ws-refused
close_app

launch socket-scratch
click WebSocket
expect 'Bruno   /   WebSocket'
input 'ws://example.org/' URL
click Connect
expect 'Trace requires a loopback URL'
click HTTP
expect 'Bruno   /   HTTP'
close_app
test ! -s "$tmp/failed"
kill -0 "$socket_service"
echo 'PASS GTK WebSocket templates, upgrade, subprotocol, ordered text, controls, close, reconnect and handshake failures'
