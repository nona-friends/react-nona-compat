#!/usr/bin/env bash
set -euo pipefail
mkdir -p out/receipts out/licenses/grpc
cd transport
export CGO_ENABLED=0 GOTOOLCHAIN=local
go version
test "$(go env GOVERSION)" = go1.26.12
go mod download
go mod verify
go test -mod=readonly -parallel 1 -timeout 45s .
go build -mod=readonly -buildvcs=false -trimpath -ldflags="-s -w" -o ../out/bruno-grpc .
go version -m ../out/bruno-grpc >../out/receipts/grpc-build.txt
test -x ../out/bruno-grpc
cp "$(go env GOROOT)/LICENSE" ../out/licenses/grpc/Go-LICENSE
# Use the production dependency graph. Test servers are separate binaries.
go list -buildvcs=false -mod=readonly -deps -f '{{with .Module}}{{if not .Main}}{{.Path}}@{{.Version}}{{"\t"}}{{.Dir}}{{end}}{{end}}' . |
  sort -u | while IFS=$'\t' read -r module dir; do
    [[ -n $module ]] || continue
    target="../out/licenses/grpc/$module"
    mkdir -p "$target"
    cmp -s "$dir/LICENSE" "$target/LICENSE" || cat "$dir/LICENSE" >"$target/LICENSE"
    for notice in "$dir"/NOTICE*; do
      if [[ -f "$notice" ]]; then
        copy="$target/${notice##*/}"
        cmp -s "$notice" "$copy" || cat "$notice" >"$copy"
      fi
    done
  done
test -s ../out/licenses/grpc/google.golang.org/grpc@*/NOTICE.txt
test -s ../out/licenses/grpc/github.com/bufbuild/protocompile@*/LICENSE
