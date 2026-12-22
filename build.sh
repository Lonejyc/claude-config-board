#!/bin/sh
# Construit dist/Claude-Config-Board.dmg (Apple Silicon + Intel).
# Sans variables : signature locale, pour tester sur cette machine.
# Pour distribuer : SIGN_ID="Developer ID Application: Nom (TEAMID)" NOTARY_PROFILE=board ./build.sh
set -eu
cd "$(dirname "$0")"

NODE=v26.15.1
APP="dist/Claude Config Board.app"
DMG=dist/Claude-Config-Board.dmg
CACHE=dist/cache

mkdir -p "$CACHE"
[ -f "$CACHE/SHASUMS256-$NODE.txt" ] || curl -fsSL -o "$CACHE/SHASUMS256-$NODE.txt" "https://nodejs.org/dist/$NODE/SHASUMS256.txt"
for arch in arm64 x64; do
  tar=node-$NODE-darwin-$arch.tar.gz
  [ -f "$CACHE/$tar" ] || curl -fsSL -o "$CACHE/$tar" "https://nodejs.org/dist/$NODE/$tar"
  (cd "$CACHE" && grep " $tar\$" "SHASUMS256-$NODE.txt" | shasum -a 256 -c -)
  tar -xzf "$CACHE/$tar" -C "$CACHE" "node-$NODE-darwin-$arch/bin/node" "node-$NODE-darwin-$arch/LICENSE"
done

rm -rf "$APP" "$DMG" dist/dmg
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp app/Info.plist "$APP/Contents/"
cp app/icon.icns server.mjs lib.mjs index.html "$APP/Contents/Resources/"
cp "$CACHE/node-$NODE-darwin-arm64/LICENSE" "$APP/Contents/Resources/NODE-LICENSE"
lipo -create "$CACHE/node-$NODE-darwin-arm64/bin/node" "$CACHE/node-$NODE-darwin-x64/bin/node" -output "$APP/Contents/Resources/node"
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos13.5" app/main.swift -o "$CACHE/board-$arch"
done
lipo -create "$CACHE/board-arm64" "$CACHE/board-x86_64" -output "$APP/Contents/MacOS/board"

if [ -n "${SIGN_ID:-}" ]; then
  set -- --force --options runtime --timestamp --sign "$SIGN_ID"
else
  set -- --force --sign -
fi
codesign "$@" --entitlements app/node.entitlements "$APP/Contents/Resources/node"
codesign "$@" "$APP"
codesign --verify --strict "$APP"

mkdir dist/dmg
cp -R "$APP" dist/dmg/
ln -s /Applications dist/dmg/Applications
hdiutil create -quiet -volname "Claude Config Board" -srcfolder dist/dmg -format UDZO "$DMG"
rm -rf dist/dmg

if [ -n "${SIGN_ID:-}" ] && [ -n "${NOTARY_PROFILE:-}" ]; then
  codesign --sign "$SIGN_ID" --timestamp "$DMG"
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
else
  echo "Non notarisé : macOS bloquera ce .dmg s'il est téléchargé."
fi
echo "OK : $DMG"
