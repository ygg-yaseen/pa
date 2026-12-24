#!/bin/bash
# Builds PA.app and puts it in Applications: npm run mac-app
# Run it again after changing PA. Your records are in PostgreSQL, not in the app.
set -euo pipefail
cd "$(dirname "$0")/.."
app=${1:-/Applications/PA.app}
id=$(plutil -extract CFBundleIdentifier raw mac/Info.plist)

command -v swiftc > /dev/null || { echo "This needs Apple's command line tools: xcode-select --install"; exit 1; }
if [ -e "$app" ] && [ "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist" 2> /dev/null)" != "$id" ]; then
  echo "$app is something else, so nothing was changed."; exit 1
fi
if pgrep -qf "^$app/Contents/MacOS/PA"; then echo "PA is open. Quit it, then run this again."; exit 1; fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
new=$work/PA.app/Contents
mkdir -p "$new/MacOS" "$new/Resources/pa"
cp mac/Info.plist "$new/"
# The logo (web/public/icon.svg) on the macOS icon shape, 128 pixels and up: macOS frames smaller drawings in grey.
cp mac/AppIcon.icns "$new/Resources/"
plutil -replace CFBundleShortVersionString -string "$(node -p "require('./package.json').version")" "$new/Info.plist"
plutil -insert PANode -string "$(command -v node)" "$new/Info.plist"

npx vite build --logLevel warn --outDir "$new/Resources/pa/dist" & pages=$!
npx vite build --logLevel warn --config mac/vite.config.ts --outDir "$new/Resources/pa/server" & server=$!
swiftc -O -target "$(uname -m)-apple-macos13.0" mac/*.swift -o "$new/MacOS/PA" & window=$!
wait $pages; wait $server; wait $window # any failure stops here, before the installed app is touched

codesign --force --sign - "$work/PA.app"
rm -rf "$app"
mv "$work/PA.app" "$app"
echo "PA is ready: $app"
