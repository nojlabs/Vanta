#!/bin/bash
# Installs Vanta on a Mac. It asks before it downloads anything, then opens the installer's window in your browser.
#   bash install.sh            the window            bash install.sh --text     without the window
#   bash install.sh --dry      only looks at this Mac and shows the plan         --to <folder>   picks the folder, with --text or --dry
# It also works on its own: then it gets Vanta itself from its GitHub page first.
main() {
  local to="$HOME/Vanta" dry="" text="" here="" tmp="" node="" root="" said=""
  while [ $# -gt 0 ]; do case "$1" in --dry) dry=1; text=1;; --text) text=1;; --to) shift; to="$1";; *) echo "I don't know $1."; return 1;; esac; shift; done
  stop() { printf '\nIt stopped: %s\n' "$1"; [ -n "$text" ] || osascript -e 'on run a' -e 'display dialog (item 1 of a) with title "Install Vanta" buttons {"OK"} default button 1 with icon caution' -e 'end run' "$1" >/dev/null 2>&1; exit 1; }
  part() { sed -n '/"node"/s/.*"'"$1"'": "\{0,1\}\([^",]*\).*/\1/p' "$root/installer/mac-parts.json"; }
  printf '\n  Vanta installer\n\n'
  [ "$(uname -s)" = Darwin ] || stop "This is the installer for a Mac. On Windows, use Install Vanta.bat."
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ] || stop "Vanta needs a Mac with an Apple chip (M1 or newer). This one has an Intel chip."
  local os; os="$(sw_vers -productVersion)"; [ "${os%%.*}" -ge 15 ] 2>/dev/null || stop "Vanta needs macOS 15 or newer, and this Mac has $os. Update it under System Settings, General, Software Update, and start this again."
  case "$to" in "~") to="$HOME";; "~/"*) to="$HOME/${to#\~/}";; esac
  case "$to" in /*) ;; *) stop "Type the whole folder, like $HOME/Vanta.";; esac
  to="${to%/}"
  [ -n "${BASH_SOURCE[0]}" ] && [ -f "${BASH_SOURCE[0]}" ] && here="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." 2>/dev/null && pwd)"
  [ -n "$here" ] && [ -f "$here/installer/mac.mjs" ] && root="$here"
  # Node from an earlier install is used again when it's the right version. Only looking also takes the Mac's own.
  find_node() {
    local n v; for n in "$to/parts/nodejs/bin/node" "$HOME/Vanta/parts/nodejs/bin/node"; do [ -x "$n" ] && [ "$("$n" -v 2>/dev/null)" = "v$(part version)" ] && { node="$n"; return; }; done
    [ -n "$dry" ] && n="$(command -v node)" && v="$("$n" -p 'process.versions.node.split(".")[0]' 2>/dev/null)" && [ "${v:-0}" -ge 24 ] 2>/dev/null && node="$n"
  }
  [ -n "$root" ] && find_node
  tmp="$(mktemp -d)" || stop "Couldn't make a temporary folder."
  trap 'rm -rf "$tmp"' EXIT
  if [ -z "$root" ] || [ -z "$node" ]; then
    local ask="To start, this gets Node from nodejs.org (58 MB), which runs Vanta."; [ -n "$root" ] || ask="To start, this gets Vanta from its GitHub page (under 1 MB) and Node from nodejs.org (58 MB), which runs it."
    ask="$ask Then it looks at your Mac and shows the full plan. The chat model comes later, and only after you say yes."
    if [ -n "$text" ]; then printf '%s\nGo on? Type yes: ' "$ask"; read -r said || said=""; case "$said" in [Yy]|[Yy][Ee][Ss]) ;; *) echo "Nothing was downloaded."; return 0;; esac
    else osascript -e 'on run a' -e 'display dialog (item 1 of a) with title "Install Vanta" buttons {"Cancel", "Go on"} default button 2 cancel button 1' -e 'end run' "$ask" >/dev/null 2>&1 || { echo "Nothing was downloaded."; return 0; }; fi
  fi
  if [ -z "$root" ]; then
    mkdir "$tmp/vanta"; curl -fL --proto '=https' --progress-bar -o "$tmp/vanta.tar.gz" https://codeload.github.com/nojlabs/vanta/tar.gz/refs/heads/mac && tar -xzf "$tmp/vanta.tar.gz" -C "$tmp/vanta" --strip-components 1 || stop "Vanta didn't arrive. Check your internet and start this again."
    root="$tmp/vanta"; [ -f "$root/installer/mac.mjs" ] || stop "The download has no Mac version in it."; find_node
  fi
  if [ -z "$node" ]; then
    curl -fL --proto '=https' --progress-bar -o "$tmp/node.tar.gz" "$(part url)" || stop "Node didn't arrive. Check your internet and start this again."
    [ "$(shasum -a 256 "$tmp/node.tar.gz" | cut -d ' ' -f 1)" = "$(part sha256)" ] || stop "The Node download isn't the file it should be, so it wasn't used. Try again later."
    mkdir "$tmp/node" && tar -xzf "$tmp/node.tar.gz" -C "$tmp/node" --strip-components 1 || stop "Couldn't unpack Node."
    node="$tmp/node/bin/node"; export VANTA_NEW_NODE="$tmp/node"
  fi
  if [ -n "$text" ]; then "$node" "$root/installer/mac.mjs" --to "$to" ${dry:+--dry}; else "$node" "$root/installer/mac/window.mjs"; fi
}
main "$@"
