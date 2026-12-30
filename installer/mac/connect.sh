#!/bin/bash
main() {
  cd "$(dirname "$0")/../.." || exit 1
  node="$PWD/parts/nodejs/bin/node"; [ -x "$node" ] || node="$(command -v node)"
  "$node" tools/connect.mjs "$@"
}
main "$@"; exit
