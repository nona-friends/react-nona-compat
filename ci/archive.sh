#!/usr/bin/env bash
set -euo pipefail
compiler=${1:-out/nona}
mkdir -p out/licenses out/receipts
(cd out && sha256sum native bruno-script bruno-grpc > SHA256SUMS && sha256sum -c SHA256SUMS)
cp out/QuickJS-LICENSE out/licenses/
cp out/SHA256SUMS out/receipts/
cp "$compiler/LICENSE" out/LICENSE.nona
cp "$compiler/THIRD_PARTY_NOTICES.md" out/
shopt -s nocaseglob nullglob
cp client/upstream/license* out/licenses/
cp --parents node_modules/*/license* node_modules/@*/*/license* out/licenses/
(cd out && tar --mode='u=rwX,go=rX' -czf client-linux-x64.tar.gz native bruno-script bruno-grpc SHA256SUMS LICENSE.nona THIRD_PARTY_NOTICES.md licenses)
check=$(mktemp -d)
trap 'rm -rf -- "$check"' EXIT
tar -xzf out/client-linux-x64.tar.gz -C "$check"
(cd "$check" && test -x native && test -x bruno-script && test -s licenses/QuickJS-LICENSE && sha256sum -c SHA256SUMS)
cmp out/native "$check/native"
test -x "$check/bruno-grpc"
test -s "$check"/licenses/grpc/google.golang.org/grpc@*/NOTICE.txt
cmp out/licenses/grpc/Go-LICENSE "$check/licenses/grpc/Go-LICENSE"
cmp out/bruno-grpc "$check/bruno-grpc"
cmp "$compiler/LICENSE" "$check/LICENSE.nona"
cmp "$compiler/THIRD_PARTY_NOTICES.md" "$check/THIRD_PARTY_NOTICES.md"
cmp client/upstream/license.md "$check/licenses/license.md"
cmp node_modules/ws/LICENSE "$check/licenses/node_modules/ws/LICENSE"
cmp node_modules/react/LICENSE "$check/licenses/node_modules/react/LICENSE"
cmp node_modules/react-reconciler/LICENSE "$check/licenses/node_modules/react-reconciler/LICENSE"
(cd out && sha256sum client-linux-x64.tar.gz > client-linux-x64.tar.gz.sha256)
