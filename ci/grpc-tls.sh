# Negative calls use the local schema so Invoke goes straight to Echo.
# Only the middle, successful client may negotiate h2 and send any RPC.
node ci/grpc-tls.mjs "$tmp" >"$log/grpc-tls-server.log" 2>&1 &
grpc_tls_service=$!
fixture_ready grpc-tls-ready
launch grpc-tls-untrusted --request "$tmp/grpc-tls-secure.bru" --grpc-proto "$PWD/ci/grpc-service.proto"
click Invoke
expect 'gRPC 14 · Unavailable'
expect 'certificate signed by unknown authority'
fixture_ready grpc-tls-untrusted
capture grpc-tls-untrusted
close_app
test ! -e "$tmp/grpc-tls-streams"
test ! -e "$tmp/grpc-tls-echo"

touch "$tmp/grpc-tls-allow"
launch grpc-tls-trusted --request "$tmp/grpc-tls-secure.bru" --grpc-ca "$tmp/grpc-tls-ca.pem"
click Discover
expect 'Methods loaded'
fixture_ready grpc-tls-reflection
expect '/demo.Ledger/Echo'
click Invoke
expect 'gRPC 0 · OK'
expect 'TLS · Custom CA'
fixture_ready grpc-tls-echo
expect "$(<"$tmp/grpc-tls-echo")"
expect '9007199254740993'
capture grpc-tls-trusted
close_app
test "$(grep -Fxc '/demo.Ledger/Echo' "$tmp/grpc-tls-streams")" = 1
grpc_tls_streams=$(<"$tmp/grpc-tls-streams")

touch "$tmp/grpc-tls-wrong-ip"
launch grpc-tls-mismatch --request "$tmp/grpc-tls-mismatch.bru" --grpc-proto "$PWD/ci/grpc-service.proto" \
  --grpc-ca "$tmp/grpc-tls-ca.pem"
click Invoke
expect 'gRPC 14 · Unavailable'
expect 'certificate is valid for 127.0.0.2'
fixture_ready grpc-tls-mismatch
capture grpc-tls-mismatch
close_app
test "$(<"$tmp/grpc-tls-streams")" = "$grpc_tls_streams"
test ! -s "$tmp/failed"
kill -0 "$grpc_tls_service"
echo 'PASS GTK grpcs private CA, IP verification, reflection and unary RPC with no calls on either TLS rejection'
