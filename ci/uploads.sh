# Sourced by desktop.sh on its private display. The fixture independently
# checks each HTTP body and issues a fresh receipt before responding.
python3 -B -u ci/uploads.py "$tmp" >"$log/uploads-server.log" 2>&1 &
upload_service=$!
fixture_ready upload-ready
upload_dir=$(<"$tmp/upload-dir")

upload_reply() {
  fixture_ready "upload-$1"
  expect 'HTTP 200'
  expect "$(cat "$tmp/upload-$1")"
}
upload_review() {
  expect 'Confirm file upload'
  expect 'Destination server'
  expect 'Send files'
  for file in "$@"; do expect "$upload_dir/$file"; done
}
upload_value() {
  press entry "$1"
  printf '%s' sentinel | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+a ctrl+c
  sleep .15
  if [[ $(timeout 2 xclip -selection clipboard -out) != "$2" ]]; then
    echo "Unexpected editor value for $1" >&2
    return 1
  fi
}
choose_upload() {
  local picker
  click 'Choose file'
  picker=$(timeout 7 xdotool search --sync --onlyvisible --name '^Choose upload file$' | tail -1)
  timeout 5 xdotool windowactivate --sync "$picker"
  sleep .25
  printf '%s' "$1" | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+l
  sleep .15
  xdotool key --clearmodifiers ctrl+v
  sleep .25
  xdotool key --clearmodifiers Return
  timeout 7 bash -c 'until [[ $(xdotool getactivewindow) == "$1" ]]; do sleep .08; done' _ "$wid"
  timeout 5 xdotool windowactivate --sync "$wid"
  sleep .25
  upload_value 'File path' "$1"
}

launch uploads-edit --collection "$upload_dir"
expect 'Forms/Post.bru'
click 'Edit body'
expect 'Text field'
upload_value 'Field value' initial
input changed 'Field value'
capture multipart
click 'Back to request'
expect 'Unsaved changes'
click 'Save'
expect 'Saved'
grep -Fq 'tag: changed' "$upload_dir/Forms/Post.bru"
close_app

launch uploads --collection "$upload_dir"
expect 'Forms/Post.bru'
click 'Edit body'
expect 'Text field'
upload_value 'Field value' changed
click 'Back to request'
expect 'Edit body'
click 'Send'
upload_review a.bin b.bin
capture approval
click 'Cancel'
expect 'Upload cancelled'
test ! -e "$tmp/upload-1"
click 'Send'
upload_review a.bin b.bin
test ! -e "$tmp/upload-1"
click 'Send files'
upload_reply 1

# Changing the selected file must change the path presented for approval.
click 'Binary'
expect 'Forms/Binary.bru'
click 'Edit body'
expect 'Single file'
choose_upload "$upload_dir/b.bin"
click 'Back to request'
expect 'Edit body'
click 'Send'
upload_review b.bin
expect "1. $upload_dir/b.bin"
test ! -e "$tmp/upload-2"
capture binary-approval
click 'Send files'
upload_reply 2
click 'Save'
expect 'Saved'

for item in Fields XML SPARQL; do
  click "$item"
  expect "Forms/$item.bru"
  click 'Send'
  case "$item" in
    Fields) upload_reply 3 ;;
    XML) upload_reply 4 ;;
    SPARQL) upload_reply 5 ;;
  esac
done
capture sparql

# A prior editor approval must never authorize the collection runner.
click 'Collection runner'
expect '5 selected'
click 'Start run'
upload_review a.bin b.bin
click 'Cancel run'
expect 'Cancelled'
expect '0 finished'
test ! -e "$tmp/upload-6"
click 'Back to request'
expect 'Body types'
input 'Post' 'Find request'
expect '1–1 / 1'
click 'Collection runner'
expect '1 selected'
click 'Start run'
upload_review a.bin b.bin
test ! -e "$tmp/upload-6"
click 'Send files'
fixture_ready upload-6
expect '1 finished   /   0 failed'
expect 'passed · 200'
capture uploads-runner
close_app

# A newly composed request must use the same approval path. The missing
# file must fail locally, without falling back to an empty HTTP body.
launch uploads-scratch
expect 'Scratch request'
input "$(cat "$tmp/upload-ready")/missing" URL
click 'Body types'
expect 'Binary file'
click 'Binary file'
expect 'Add file'
click 'Add file'
expect 'Single file'
input "$upload_dir/missing.bin" 'File path'
click 'Back to request'
expect 'Edit body'
click 'Send'
upload_review missing.bin
click 'Send files'
expect 'Could not read an upload file'
click 'Body types'
expect 'Current body'
click XML
expect 'Clear and switch'
click 'Keep current'
expect 'Current body   /   Binary file'
click XML
expect 'Clear and switch'
click 'Clear and switch'
expect 'Body types'
expect 'POST'
close_app
kill -0 "$upload_service"
test ! -e "$tmp/upload-7"
test ! -e "$tmp/failed"
echo 'PASS multipart edit and restart, one-shot approval, native file picker, form fields, XML, SPARQL and runner'
