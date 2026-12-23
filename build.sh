#!/bin/sh
# Construit dist/Claude-Config-Board.dmg (Apple Silicon + Intel).
# Sans variables : signature locale, pour tester sur cette machine.
# Pour distribuer : SIGN_ID="Developer ID Application: Nom (TEAMID)" NOTARY_PROFILE=board ./build.sh
set -eu
cd "$(dirname "$0")"

NODE=v26.15.1
APP="dist/Claude Config Board.app"
DMG=dist/Claude-Config-Board.dmg
TAR=dist/Claude-Config-Board.app.tar.gz
KEY="$HOME/.config/claude-config-board/update.key"
VOL="Claude Config Board"
CACHE=dist/cache

mkdir -p "$CACHE"
[ -f "$CACHE/SHASUMS256-$NODE.txt" ] || curl -fsSL -o "$CACHE/SHASUMS256-$NODE.txt" "https://nodejs.org/dist/$NODE/SHASUMS256.txt"
for arch in arm64 x64; do
  tar=node-$NODE-darwin-$arch.tar.gz
  [ -f "$CACHE/$tar" ] || curl -fsSL -o "$CACHE/$tar" "https://nodejs.org/dist/$NODE/$tar"
  (cd "$CACHE" && grep " $tar\$" "SHASUMS256-$NODE.txt" | shasum -a 256 -c -)
  tar -xzf "$CACHE/$tar" -C "$CACHE" "node-$NODE-darwin-$arch/bin/node" "node-$NODE-darwin-$arch/LICENSE"
done

rm -rf "$APP" "$DMG" dist/dmg dist/rw.dmg "$TAR" dist/latest.json
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp app/Info.plist "$APP/Contents/"
cp app/icon.icns server.mjs lib.mjs index.html "$APP/Contents/Resources/"
cp "$CACHE/node-$NODE-darwin-arm64/LICENSE" "$APP/Contents/Resources/NODE-LICENSE"
lipo -create "$CACHE/node-$NODE-darwin-arm64/bin/node" "$CACHE/node-$NODE-darwin-x64/bin/node" -output "$APP/Contents/Resources/node"
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos13.5" app/main.swift app/updater.swift -o "$CACHE/board-$arch"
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

# archive de mise à jour, faite après la signature ; sans fichiers « ._ » parasites, qui empêcheraient l'installation
if [ -f "$KEY" ]; then
  COPYFILE_DISABLE=1 tar -czf "$TAR" -C dist "Claude Config Board.app"
  swift app/sign.swift "$TAR"
else
  echo "Pas de clé de mise à jour ($KEY) : ni archive ni latest.json."
fi

mkdir dist/dmg
cp -R "$APP" dist/dmg/
ln -s /Applications dist/dmg/Applications
mkdir dist/dmg/.background
swift app/dmg-background.swift "$CACHE/bg.png" 1
swift app/dmg-background.swift "$CACHE/bg@2x.png" 2
tiffutil -cathidpicheck "$CACHE/bg.png" "$CACHE/bg@2x.png" -out dist/dmg/.background/bg.tiff
# image modifiable, mise en page de la fenêtre (icônes côte à côte), puis compression
hdiutil detach -quiet "/Volumes/$VOL" 2>/dev/null || true
hdiutil create -quiet -volname "$VOL" -srcfolder dist/dmg -fs HFS+ -format UDRW dist/rw.dmg
hdiutil attach -quiet dist/rw.dmg -mountpoint "/Volumes/$VOL" -noautoopen
osascript <<APPLESCRIPT || echo "Mise en page de la fenêtre ignorée (Finder indisponible) : l'image reste utilisable."
tell application "Finder"
  tell disk "$VOL"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {200, 120, 740, 488}
    set opts to the icon view options of container window
    set arrangement of opts to not arranged
    set icon size of opts to 112
    set text size of opts to 13
    set background picture of opts to file ".background:bg.tiff"
    set position of item "Claude Config Board.app" of container window to {135, 150}
    set position of item "Applications" of container window to {405, 150}
    close
    open
    update without registering applications
    delay 1
    close
  end tell
end tell
APPLESCRIPT
sync
hdiutil detach -quiet "/Volumes/$VOL"
hdiutil convert -quiet dist/rw.dmg -format UDZO -imagekey zlib-level=9 -o "$DMG"
rm -rf dist/dmg dist/rw.dmg

if [ -n "${SIGN_ID:-}" ] && [ -n "${NOTARY_PROFILE:-}" ]; then
  codesign --sign "$SIGN_ID" --timestamp "$DMG"
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
else
  echo "Non notarisé : macOS bloquera ce .dmg s'il est téléchargé."
fi
echo "OK : $DMG"
