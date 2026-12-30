#!/bin/bash
# Turns Vanta and its chat engine on, then opens it. Close this window to turn both off.
# With "quiet" it opens no page and writes its messages to local/app.log. "Start Vanta.command" in Vanta's folder runs this file.
main() {
  cd "$(dirname "$0")/../.." || exit 1
  printf '\033]0;%s\007' "$(basename "$PWD")"
  node="$PWD/parts/nodejs/bin/node"; [ -x "$node" ] || node="$(command -v node)"
  [ -n "$node" ] || { echo "Vanta isn't installed here yet. Run its installer first."; exit 1; }
  [ -f local/config.json ] || { mkdir -p local && chmod 700 local && cp config.example.json local/config.json; }
  port="$("$node" tools/address.mjs)"; port="${port:-4350}"
  if curl -s -o /dev/null -m 3 "http://127.0.0.1:$port/ping"; then [ "$1" = quiet ] || open "http://localhost:$port"; exit 0; fi
  engine=""; app=""
  # The engine doesn't hear the window close, so it's told to stop here, and stops the chat model with it.
  off() { trap - EXIT HUP INT TERM; [ -n "$app" ] && kill "$app" 2>/dev/null; [ -n "$engine" ] && kill "$engine" 2>/dev/null; wait 2>/dev/null; exit 0; }
  trap off EXIT HUP INT TERM
  if [ -s local/engine-port.txt ] && [ -x parts/llama-swap/llama-swap ]; then
    (trap '' HUP INT; exec parts/llama-swap/llama-swap -config local/engine.yaml -listen "127.0.0.1:$(cat local/engine-port.txt)") > local/engine.log 2>&1 & engine=$!
  fi
  if [ "$1" = quiet ]; then "$node" app/start.mjs >> local/app.log 2>&1 & app=$!
  else "$node" app/start.mjs & app=$!; (for _ in $(seq 60); do curl -s -o /dev/null -m 2 "http://127.0.0.1:$port/ping" && break; sleep 0.5; done; open "http://localhost:$port") & fi
  wait "$app"
}
main "$@"; exit
