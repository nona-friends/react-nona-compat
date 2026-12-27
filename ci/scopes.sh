python3 -B -u ci/scopes.py "$tmp" >"$log/scopes-server.log" 2>&1 &
scope_service=$!
fixture_ready scopes-ready
auth_start scopes scope-collection
scope_send() {
  auth_tap 1117 "$2"
  fixture_ready "scope-$1"
  auth_expect 920 525 "$(<"$tmp/scope-$1")"
}
scope_edit() {
  auth_tap "$1" "$2"
  printf '%s' "$3" | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+a ctrl+v
  sleep .2
  printf '%s' sentinel | xclip -selection clipboard -in
}
scope_send 1 86
scope_edit 780 178 retained
auth_tap 214 399
capture scopes-new
auth_tap 944 99
capture scopes-parent
scope_file="$tmp/scope-collection/collection.bru"
scope_folder="$tmp/scope-collection/Orders/folder.bru"
scope_edit 705 383 revised
auth_tap 110 457
timeout 5 bash -c 'until grep -Fxq "  store: revised" "$1"; do sleep .08; done' _ "$scope_file"
grep -Fxq '  Keep these notes.' "$scope_file"
scope_send 2 122
auth_tap 214 399
for _ in {1..3}; do auth_tap 1100 220; done
scope_edit 804 264 '{{token}}'
auth_tap 960 337
scope_edit 199 383 token
scope_edit 714 383 folder-value
capture scopes-folder
auth_tap 110 457
timeout 5 bash -c 'until test -s "$1"; do sleep .08; done' _ "$scope_folder"
grep -Fxq '  mode: bearer' "$scope_folder"
grep -Fxq '  token: {{token}}' "$scope_folder"
grep -Fxq '  token: folder-value' "$scope_folder"
scope_send 3 122
auth_tap 134 325
scope_send 4 86
auth_tap 214 399
scope_edit 705 383 obsolete
# Simulate a competing editor while the scope draft remains open.
printf '\n' >>"$scope_file"
auth_tap 110 457
auth_expect 699 383 obsolete
grep -Fxq '  store: revised' "$scope_file"
capture scopes-conflict
auth_tap 953 40
capture scopes-confirm
auth_tap 101 298
auth_expect 705 383 obsolete
auth_tap 953 40
auth_tap 285 298
auth_expect 705 383 revised
# Another editor modifies a different request with an open draft.
orders="$tmp/scope-collection/Orders/orders.bru"
cp "$orders" "$tmp/original-order"
printf '\n' >>"$orders"
auth_tap 1100 40
capture scopes-recovery
cp "$tmp/original-order" "$orders"
auth_tap 104 220
auth_tap 135 281
auth_expect 775 178 retained
auth_close
auth_start scopes-restored scope-collection
scope_send 5 86
test ! -e "$tmp/failed"
grep -Fxq '  X-Draft: initial' "$tmp/scope-collection/Orders/orders.bru"
test "$(grep -c '^PASS scope request ' "$log/scopes-server.log")" = 5
echo 'PASS GTK scope creation, parent settings, precedence, drafts, external conflict and restart'
auth_close
