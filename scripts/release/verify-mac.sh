#!/bin/bash
# Check the app inside each final installer, including the ZIP used for updates.
set -euo pipefail
version=${GITHUB_REF_NAME#v}
work=$(mktemp -d)
mounted=false
clean_release_checks() {
  if [ "$mounted" = true ]; then hdiutil detach "$work/disk"; fi
  rm -rf "$work"
}
trap clean_release_checks EXIT
verify_release_app() {
  local app="$1" plist="$1/Contents/Info.plist"
  codesign --verify --deep --strict --verbose=2 "$app"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=2 "$app"
  test "$(plutil -extract CFBundleIdentifier raw "$plist")" = com.conduit.app
  test "$(plutil -extract CFBundleShortVersionString raw "$plist")" = "$version"
  test "$(plutil -extract LSMinimumSystemVersion raw "$plist")" = 13.5
  lipo "$app/Contents/MacOS/Conduit" -verify_arch arm64
}
ditto -x -k "release/Conduit-$version-arm64-mac.zip" "$work/zip"
verify_release_app "$work/zip/Conduit.app"
hdiutil attach "release/Conduit-$version-arm64.dmg" -readonly -nobrowse -mountpoint "$work/disk"
mounted=true
verify_release_app "$work/disk/Conduit.app"
