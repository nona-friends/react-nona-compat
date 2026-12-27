# Sourced by the GTK driver. Introspection must use the same headers as send.
node ci/graphql.mjs "$tmp" >"$log/graphql-server.log" 2>&1 &
graph=$!
timeout 12 bash -c 'until test -s "$1"; do kill -0 "$2" || exit 1; sleep .05; done' _ "$tmp/sku" "$graph"
sku=$(<"$tmp/sku")
paste_graphql() {
  press entry "$2"
  after=$(wc -l <"$events")
  printf '%s' "$1" | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+a ctrl+v
  sleep .2
}

launch graphql --request "$tmp/shop.bru"
expect 'GraphQL operation'
click 'Variables'
paste_graphql '{"id":"23"}' 'GraphQL variables'
click 'Save'
expect 'Saved'
close_app

launch graph-reopen --request "$tmp/shop.bru"
click 'Send'
fixture_ready graphql-1
expect "Tea-$sku"
expect 'Permission denied'
expect 'checks 1 of 1'
capture partial
click 'Schema'
fixture_ready graphql-2
expect 'Find a product by ID.'
click 'Reset fields'
input '23' 'Argument value'
click 'Open type'
expect 'name   String!'
click 'Add field'
expect 'query Item'
click 'Next field'
expect 'stock   Int!'
click 'Add field'
expect 'Applying replaces'
capture builder
click 'Use query'
expect 'Unsaved changes'
click 'Send'
fixture_ready graphql-3
expect "Tea-$sku"
expect '"stock":10'
paste_graphql 'mutation Reserve($quantity: Int!) { reserve(quantity: $quantity) { name stock } }' 'Body'
click 'Variables'
paste_graphql '{"quantity":3}' 'GraphQL variables'
click 'Query'
click 'Save'
expect 'Saved'
click 'Send'
fixture_ready graphql-4
expect '"stock":7'
capture mutation
close_app

# A schema refusal must not send the mutation or change the selected draft.
launch graph-lock --request "$tmp/locked.bru"
click 'Schema'
fixture_ready graphql-5
expect 'GraphQL introspection failed'
click 'Back to editor'
expect 'GraphQL operation'
press entry 'Body'
xdotool key --clearmodifiers ctrl+a ctrl+c
sleep .1
timeout 2 xclip -selection clipboard -out | grep -Fq 'query Product($id: ID!)'
close_app
python3 - "$tmp" <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
first, schema, built, mutation, denied = [json.loads((p / f"graphql-{i}").read_text()) for i in range(1, 6)]
assert first['result']['errors'][0]['path'] == ['item', 'restricted']
assert schema['lookup'] and schema['variables'] == {} and schema['stock'] == 10
assert built['variables'] == {'id':'23'} and 'errors' not in built['result']
assert mutation['variables'] == {'quantity':3} and mutation['stock'] == 7
assert denied['blocked'] and denied['stock'] == 7
assert not (p / 'graphql-6').exists()
PY
launch graph-examples --collection "$tmp/examples"
expect 'Upstream'
click 'Collection runner'
expect '2 selected'
click 'Start run'
expect '2 finished   /   0 failed'
fixture_ready graphql-7
grep -Fq '"ceo":"Elon Musk"' "$tmp/graphql-6"
grep -Fq '"success":true' "$tmp/graphql-7"
close_app
echo 'PASS original Bruno GraphQL queries and assertions in a collection'
echo 'PASS GraphQL variables, partial error, live introspection, nested query, mutation and refusal'
