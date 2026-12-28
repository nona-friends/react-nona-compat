# Exercise all four RPC shapes against a separate grpc-js HTTP/2 server.
node ci/grpc-service.mjs "$tmp" >"$log/grpc-server.log" 2>&1 &
grpc_service=$!
fixture_ready grpc-ready
grpc_dir=$(<"$tmp/grpc-dir")
grpc_field() {
  press entry "$1"
  printf %s '__empty__' | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+a ctrl+c
  sleep .1
  test "$(timeout 2 xclip -selection clipboard -out)" = "$2"
}
launch grpc --collection "$grpc_dir"
expect Echo.bru
click Discover
expect 'Methods loaded'
fixture_ready grpc-reflection-list
fixture_ready grpc-reflection
input Echo 'Find method'
expect '1/1 · /demo.Ledger/Echo'
click 'Use method'
click Metadata
expect 'Metadata   /   1 of 2'
grpc_field 'Metadata name' x-grpc-test
click Schema
click Invoke
expect 'echo alpha'
expect '9007199254740993'
expect 'gRPC 0 · OK'
fixture_ready grpc-echo
click Details
expect x-reply
expect ledger
expect x-result
expect accepted
capture grpc-metadata
click Responses
click 'Next msg'
expect '2 of 4'
click Invoke
expect 'gRPC 3 · InvalidArgument'
expect 'Rejected by ledger'
fixture_ready grpc-error
click Details
expect rejected
click 'Next msg'
expect '3 of 4'
click Invoke
fixture_ready grpc-waiting
touch "$tmp/grpc-cancel-now"
click Cancel
expect Cancelled
fixture_ready grpc-cancelled
click 'Next msg'
expect '4 of 4'
click Invoke
expect 'gRPC 0 · OK'
expect 'Page 1/4'
expect 'start alpha'
for number in 1 2 3; do
  click "Page $number/4  ›"
  expect "Page $((number+1))/4"
done
expect 'end-marker'
expect '9007199254740993'
fixture_ready grpc-long
click Details
expect '[redacted]'
if grep -Fq 'hidden-fixture-value' "$events"; then exit 1; fi

click Watch
expect Watch.bru
click Invoke
fixture_ready grpc-first
expect 'watch first'
expect Cancel
touch "$tmp/grpc-next"
expect 'watch second'
expect 'gRPC 0 · OK'
fixture_ready grpc-watch
click Earlier
expect 'watch first'
click Latest
expect 'watch second'

click Collect
expect Collect.bru
click Invoke
fixture_ready grpc-collect-first
expect 'Sent 1'
click 'Next msg'
expect '2 of 2'
click 'Send next'
expect 'Sent 2'
click Finish
expect 'collected alpha beta'
fixture_ready grpc-collect
expect 'gRPC 0 · OK'

click Chat
expect Chat.bru
click Invoke
expect 'chat alpha'
fixture_ready grpc-chat-first
click 'Next msg'
expect '2 of 2'
press entry Message
printf '%s' '{"id":"invalid"}' | xclip -selection clipboard -in
xdotool key --clearmodifiers ctrl+a ctrl+v
sleep .15
click 'Send next'
expect 'Message does not match the protobuf schema'
press entry Message
printf '%s' '{"text":"beta","id":"9007199254740993"}' | xclip -selection clipboard -in
xdotool key --clearmodifiers ctrl+a ctrl+v
sleep .15
click 'Send next'
expect 'chat beta'
expect 'Sent   /   Plaintext'
fixture_ready grpc-chat-second
expect 'Sent 2   /   Reply 2 of 2'
capture grpc-stream
click Finish
fixture_ready grpc-chat
expect 'gRPC 0 · OK'
click Earlier
expect 'chat alpha'
input 'Second message' 'Message name'
click Save
expect Saved
close_app
grep -Fq 'name: Second message' "$grpc_dir/Chat.bru"

launch grpc-local --collection "$grpc_dir" --grpc-proto "$(<"$tmp/grpc-proto")"
expect 'Proto ·'
click Discover
expect 'Methods loaded'
expect '3/4 · /demo.Ledger/Echo'
click Invoke
expect 'echo alpha'
click Chat
expect Chat.bru
click 'Next msg'
grpc_field 'Message name' 'Second message'
click Reflection
expect 'Server reflection'
click Collect
expect 'Proto ·'
click Chat
expect 'Server reflection'
grpc_field 'Message name' 'Second message'
close_app

launch grpc-missing --request "$tmp/missing.bru"
click Invoke
expect 'Method not found in schema'
click Discover
expect 'Methods loaded'
input Echo 'Find method'
click 'Use method'
grpc_field Method /demo.Ledger/Echo
click Invoke
expect 'echo alpha'
close_app

# Run Bruno's original requests. The test changes only the environment URL.
launch grpc-upstream --collection "$(<"$tmp/grpc-hello-dir")" --environment Env
expect SayHello.bru
click Invoke
expect 'hello amoveo'
fixture_ready grpc-hello-SayHello
fixture_ready grpc-hello-reflection
click LotOfReplies
expect 'HelloService/LotOfReplies'
grpc_field Method /hello.HelloService/LotsOfReplies
click Invoke
expect 'hello suadeo #10'
expect 'Reply 10 of 10'
fixture_ready grpc-hello-LotsOfReplies
click LotOfGreetings
expect 'HelloService/LotOfGreetings'
grpc_field Method /hello.HelloService/LotsOfGreetings
click Invoke
expect 'Sent 1'
click 'Next msg'
expect '2 of 2'
click 'Send next'
expect 'Sent 2'
click Finish
expect 'hello sortitus, porro'
fixture_ready grpc-hello-LotsOfGreetings
click BidiHello
expect BidiHello.bru
click Invoke
expect 'hello cuius'
click 'Next msg'
expect '2 of 2'
click 'Send next'
expect 'hello adfectus'
click Finish
fixture_ready grpc-hello-BidiHello
expect 'gRPC 0 · OK'
capture grpc-hello
close_app
test ! -s "$tmp/failed"
kill -0 "$grpc_service"
echo 'PASS GTK gRPC unary, client, server and bidi streams, reflection, local imports, status, cancellation and restart'
