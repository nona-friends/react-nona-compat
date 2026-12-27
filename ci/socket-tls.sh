# The generated test CA stays private to these client processes. An
# untrusted server or a name mismatch must never see application headers.
python3 -B -u ci/socket-tls.py "$tmp" >"$log/socket-tls-server.log" 2>&1 &
tls_service=$!
fixture_ready ws-tls-ready
launch ws-untrusted --request "$tmp/secure.bru"
click Connect
expect 'Secure connection failed'
fixture_ready ws-untrusted
close_app
launch ws-secure --request "$tmp/secure.bru" --ws-ca "$tmp/ws-ca.pem"
click Connect
expect 'Connected'
expect 'Custom WSS trust'
expect 'secure hello'
capture ws-secure
click Disconnect
expect 'Disconnected · 1000'
fixture_ready ws-secure-close
close_app
launch ws-mismatch --request "$tmp/wrong-name.bru" --ws-ca "$tmp/ws-ca.pem"
click Connect
expect 'Secure connection failed'
fixture_ready ws-mismatch
close_app
test ! -s "$tmp/failed"
kill -0 "$tls_service"
echo 'PASS GTK WSS private trust chain, hostname check, refusal before HTTP, verified data and close'
