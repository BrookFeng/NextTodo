#!/usr/bin/env bash
# Packs the portable app for Windows (docs/desktop.md#便携版), `portable.sh <the zip>`, of the program `tauri build` left and
# what goes beside it where the installer puts it. By its name, NextTodo.exe, it knows itself for the portable one (src-tauri/src/dirs.rs).
set -euo pipefail

mkdir -p "$(dirname "$1")"
to=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
cd "$(dirname "$0")/src-tauri"
built=target/x86_64-pc-windows-msvc/release
dir=$built/portable
rm -rf "$dir" "$to"
# The folder for its data too, empty: the command line looks for it, and may be run before the app.
mkdir -p "$dir/NextTodo/nexttodo-data"
cp "$built/nexttodo-desktop.exe" "$dir/NextTodo/NextTodo.exe"
# As the installer has them, folders end in a slash.
for beside in $(jq -r '.bundle.resources[]' tauri.windows.conf.json); do
  mkdir -p "$dir/NextTodo/$(dirname "$beside")"
  cp -R "$built/${beside%/}" "$dir/NextTodo/${beside%/}"
done
(cd "$dir" && zip -qrX "$to" NextTodo)
rm -rf "$dir"
