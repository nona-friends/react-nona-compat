# Sourced by desktop.sh. A fresh native window imports each of three JSON
# files. The server checks the wire requests and never reads the exports.
node ci/transfer.mjs "$tmp" >"$log/transfer-server.log" 2>&1 &
transfer_service=$!
fixture_ready transfer-ready
transfer_dir=$(<"$tmp/transfer-ready")
sha256sum "$transfer_dir/source.json" >"$tmp/transfer-input.sha256"

transfer_field() {
  press entry "$1"
  printf '%s' "$2" | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+a ctrl+v
  sleep .18
}
import_collection() {
  launch "$1"
  click 'Collections'
  expect 'Preview import'
  transfer_field 'Source' "$transfer_dir/$2"
  click 'Preview import'
  expect "$3   /   Postman v2.1 Collection"
  expect '2 requests'
  expect 'Import collection'
  transfer_field 'Destination folder' "$transfer_dir"
  if [[ "$1" == transfer-bruno ]]; then
    transfer_field 'Name' Inventory
    click 'Import collection'
    expect 'already exists'
  fi
  transfer_field 'Name' "$4"
  click 'Import collection'
  expect 'Collection imported'
  if [[ "$1" == transfer ]]; then capture imported; fi
  click 'Open imported'
  expect 'Get Users.bru'
  click 'Send'
  fixture_ready "transfer-$5"
  expect "$(cat "$tmp/transfer-$5")"
  click 'Create User'
  expect 'Create User.bru'
  click 'Send'
  fixture_ready "transfer-$6"
  expect "$(cat "$tmp/transfer-$6")"
  expect 'HTTP 201'
}

import_collection transfer source.json Postman Inventory 1 2
capture transferred
click 'Collections'
expect 'Export Bruno'
click 'Export Bruno'
expect 'Bruno JSON   /   Postman v2.1 Collection'
transfer_field 'Destination folder' "$transfer_dir"
transfer_field 'Name' source.json
click 'Save export'
expect 'already exists'
sha256sum -c "$tmp/transfer-input.sha256"
transfer_field 'Name' native.json
click 'Save export'
expect 'Export saved'
click 'Export Postman'
expect 'Postman v2.1   /   Postman v2.1 Collection'
transfer_field 'Destination folder' "$transfer_dir"
transfer_field 'Name' postman.json
click 'Save export'
expect 'Export saved'
capture exported
click 'Back'
expect "$(cat "$tmp/transfer-2")"
close_app

sha256sum "$transfer_dir/Inventory/"* >"$tmp/transfer-before.sha256"
import_collection transfer-bruno native.json 'Bruno JSON' 'Bruno copy' 3 4
close_app
sha256sum -c "$tmp/transfer-before.sha256"
import_collection transfer-postman postman.json Postman 'Postman copy' 5 6
close_app
kill -0 "$transfer_service"
test ! -e "$tmp/failed"
node ci/transfer.mjs "$tmp" verify 2>&1 | tee "$log/transfer-verify.log"
echo 'PASS GTK collection import, overwrite refusal, Bruno and Postman exports and six verified requests'
