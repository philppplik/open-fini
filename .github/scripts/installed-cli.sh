#!/usr/bin/env bash
# Installs the built packages on a throwaway CI runner and uses the commands from there (workflow installed-cli.yml).
set -euo pipefail
[ -n "${CI:-}" ] || { echo "This script is for CI runners." >&2; exit 1; }
bundle=$1
version=$(node -p "require('./package.json').version")
work=$(mktemp -d)/"Entwürfe für Zoë"
mkdir -p "$work"

state() { node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).state"; }
is() { [ "$1" = "$2" ] || { echo "FAILED: $3: got '$1', expected '$2'" >&2; exit 1; }; echo "ok  $3"; }
use() { # the two commands, wherever they come from
  for name in "$1/ofini" "$1/openfini"; do
    "$name" version | grep -qF "ofini $version" || { echo "FAILED: $name version" >&2; exit 1; }
    code=0; "$name" info missing.ofini 2>/dev/null || code=$?
    is "$code" 3 "exit code of $name"
  done
  (cd "$work" && "$1/openfini" new sheet "Übersicht.ofini" --force && "$1/ofini" info "Übersicht.ofini" | grep -q sheet)
}

if [ "$(uname)" = Darwin ]; then
  cp -R "$bundle"/macos/OpenFini.app /Applications/
  cli=/Applications/OpenFini.app/Contents/MacOS/ofini
  codesign --verify --strict "$cli"
  is "$("$cli" setup --json | state)" missing "before"
  sudo "$cli" setup install # the app asks for the password with a dialog; a runner has none
  is "$(ofini setup --json | state)" installed "after"
  use /usr/local/bin
  /Applications/OpenFini.app/Contents/MacOS/openfini version | grep -qF "$version"
  sudo "$cli" setup remove
  is "$("$cli" setup --json | state)" missing "removed"
  [ ! -e /usr/local/bin/ofini ]
  exit 0
fi

sudo apt-get install -y ./"$(ls "$bundle"/deb/*.deb)"
is "$(ofini setup --json | state)" managed "deb"
use /usr/bin
sudo apt-get remove -y "$(dpkg -S /usr/bin/ofini | cut -d: -f1)"
[ ! -e /usr/bin/ofini ]

image=$(ls "$PWD"/"$bundle"/appimage/*.AppImage)
chmod +x "$image"
export APPIMAGE_EXTRACT_AND_RUN=1
"$image" version | grep -qF "ofini $version"
# extract-and-run sets APPDIR but not always APPIMAGE, which a mounted image has
APPIMAGE=$image "$image" setup install
is "$("$HOME/.local/bin/ofini" setup --json | state)" installed "AppImage copy"
use "$HOME/.local/bin"
"$HOME/.local/bin/ofini" setup remove
[ ! -e "$HOME/.local/bin/ofini" ] && [ ! -e "$HOME/.local/bin/openfini" ]
