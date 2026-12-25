#!/bin/bash
# Builds PA.app and puts it in Applications: npm run mac-app
# Run it again after changing PA. Your records are in PostgreSQL, not in the app.
set -euo pipefail
cd "$(dirname "$0")/.."
app=${1:-/Applications/PA.app}
id=$(plutil -extract CFBundleIdentifier raw mac/Info.plist)

command -v swiftc > /dev/null || { echo "This needs Apple's command line tools: xcode-select --install"; exit 1; }
[ -x .venv/bin/python ] || { echo "This needs PA's Python packages. README.md says how to get them."; exit 1; }
if [ -e "$app" ] && [ "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist" 2> /dev/null)" != "$id" ]; then
  echo "$app is something else, so nothing was changed."; exit 1
fi
if pgrep -qf "^$app/Contents/MacOS/PA"; then echo "PA is open. Quit it, then run this again."; exit 1; fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
new=$work/PA.app/Contents
pa=$new/Resources/pa
mkdir -p "$new/MacOS" "$pa"
cp mac/Info.plist "$new/"
# The logo on the macOS icon shape, made by mac/icon/draw.swift
cp mac/AppIcon.icns "$new/Resources/"
# The Python that .venv was made with. Homebrew keeps this path when it updates Python.
python=$(sed -n 's/^home = //p' .venv/pyvenv.cfg)/python3.15
plutil -replace CFBundleShortVersionString -string "$(node -p "require('./package.json').version")" "$new/Info.plist"
plutil -insert PAPython -string "$python" "$new/Info.plist"

npx vite build --logLevel warn --outDir "$pa/dist" & pages=$!
# Exactly what pylock.toml names: pip compares every checksum.
.venv/bin/pip install -qq --disable-pip-version-check --only-binary :all: --no-compile --target "$pa/packages" -r pylock.toml & packages=$!
swiftc -O -target "$(uname -m)-apple-macos13.0" mac/*.swift -o "$new/MacOS/PA" & window=$!
wait $pages; wait $packages; wait $window # any failure stops here, before the installed app is touched

rm -rf "$pa/packages/bin"
rsync -a --exclude __pycache__ --exclude tests --exclude web base modules mac/start.py "$pa/"
# Compiled now, because the finished app is sealed and Python must not write into it.
"$python" -I -m compileall -q -j 0 --invalidation-mode unchecked-hash "$pa"

codesign --force --sign - "$work/PA.app"
rm -rf "$app"
mv "$work/PA.app" "$app"
echo "PA is ready: $app"
