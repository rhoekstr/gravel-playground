#!/bin/sh
# Download the national road map into site/data/us. Made by the scripts in this folder.
set -e
release=data-2026-12-30
sum=637fa218fd7fe15c2ee0cfe9e48348814f6fe7f6add238cb6964b97c6f7acd37
to="$(cd "$(dirname "$0")/.." && pwd)/site/data/us"
if [ -e "$to/tiles.gz" ]; then echo "Already there: $to"; exit 0; fi
tar="$(mktemp)"
trap 'rm -f "$tar"' EXIT
curl -fL --retry 3 -o "$tar" "https://github.com/rhoekstr/gravel-playground/releases/download/$release/us.tar"
if command -v sha256sum >/dev/null; then got=$(sha256sum "$tar"); else got=$(shasum -a 256 "$tar"); fi
[ "${got%% *}" = "$sum" ] || { echo "The download doesn't match its checksum."; exit 1; }
mkdir -p "$to"
tar -xf "$tar" -C "$to"
