#!/usr/bin/env bash
set -euo pipefail
test -s out/sandbox.js
work=$(mktemp -d /tmp/bruno-script.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
sha=996c6b5018fc955ad4d06426d0e9cb713685a00c825aa5c0418bd53f7df8b0b4
if [[ -s out/quickjs.tar.xz ]]; then
  cp out/quickjs.tar.xz "$work/quickjs.tar.xz"
else
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 2 --max-time 90 \
    https://bellard.org/quickjs/quickjs-2025-09-13-2.tar.xz -o "$work/quickjs.tar.xz"
fi
(cd "$work" && echo "$sha  quickjs.tar.xz" | sha256sum -c -)
if [[ ! -s out/quickjs.tar.xz ]]; then cp "$work/quickjs.tar.xz" out/quickjs.tar.xz; fi
tar -xJf "$work/quickjs.tar.xz" -C "$work" --no-same-owner
src="$work/quickjs-2025-09-13"

# A byte-exact UTF-8 C string with the trailing NUL required by JS_Eval.
python3 - >"$work/bootstrap.h" <<'PY'
from pathlib import Path

code = Path('out/sandbox.js').read_bytes()
if b'\0' in code:
    raise ValueError('Unexpected NUL in bootstrap')
print('static const char bootstrap[] =')
for i in range(0, len(code), 64):
    print('"' + ''.join(f'\\x{byte:02x}' for byte in code[i:i + 64]) + '"')
print(';')
PY

compiler=${CC:-cc}
if [[ "$compiler" == cc ]] && ! command -v cc >/dev/null; then compiler=x86_64-linux-gnu-gcc-13; fi
"$compiler" -std=gnu11 -O2 -fwrapv -fno-strict-aliasing -fstack-protector-strong \
  -D_FORTIFY_SOURCE=2 -fPIE -pie -Wl,-z,relro,-z,now,-z,noexecstack \
  -D_GNU_SOURCE -DCONFIG_VERSION='"2025-09-13"' -I"$src" -I"$work" \
  ci/script-host.c "$src"/{quickjs,dtoa,libregexp,libunicode,cutils}.c \
  -lm -pthread -o "$work/bruno-script"
cp "$work/bruno-script" out/bruno-script
test -x out/bruno-script
cp "$src/LICENSE" out/QuickJS-LICENSE
