#!/usr/bin/env bash
# Copyright 2026 Signal Messenger, LLC
# SPDX-License-Identifier: AGPL-3.0-only
#
# Builds the macOS share extension (SignalShareExtension.appex) that lets
# Signal Desktop appear in the macOS Share menu.
#
# By default this uses `swiftc` from the Xcode command line tools so it can run
# on machines without a full Xcode installation. If an Xcode project is present
# at share-extension/SignalShareExtension.xcodeproj, that is used instead so
# release builds get the standard Xcode build pipeline.

set -euo pipefail

if ! command -v swiftc >/dev/null 2>&1 && ! command -v xcodebuild >/dev/null 2>&1; then
  echo "build-share-extension: swiftc/xcodebuild not found; skipping." >&2
  exit 0
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE_DIR="$ROOT_DIR/share-extension/SignalShareExtension"
OUTPUT_APPEX="$ROOT_DIR/build/share-extension/SignalShareExtension.appex"

BUNDLE_EXECUTABLE="SignalShareExtension"
MODULE_NAME="SignalShareExtension"
MIN_OS="${MACOSX_DEPLOYMENT_TARGET:-13.0}"

case "$(uname -m)" in
  arm64) ARCH="${SHARE_EXTENSION_ARCH:-arm64}" ;;
  x86_64) ARCH="${SHARE_EXTENSION_ARCH:-x86_64}" ;;
  *) ARCH="${SHARE_EXTENSION_ARCH:-arm64}" ;;
esac

# Read the app version from package.json so the extension version tracks the
# main app. This must run before `set -e` can interfere with JSON parsing.
APP_VERSION="$(node -p "require('$ROOT_DIR/package.json').version")"

rm -rf "$OUTPUT_APPEX"
mkdir -p "$OUTPUT_APPEX/Contents/MacOS"

if [[ -d "$SOURCE_DIR/SignalShareExtension.xcodeproj" ]]; then
  echo "Building share extension with xcodebuild"

  xcodebuild \
    -project "$SOURCE_DIR/SignalShareExtension.xcodeproj" \
    -target SignalShareExtension \
    -configuration Release \
    CONFIGURATION_BUILD_DIR="$ROOT_DIR/build/share-extension" \
    MARKETING_VERSION="$APP_VERSION" \
    CURRENT_PROJECT_VERSION=1 \
    build

  # xcodebuild emits into build/share-extension/SignalShareExtension.appex
else
  echo "Building share extension with swiftc"

  swiftc \
    -emit-library \
    -module-name "$MODULE_NAME" \
    -target "${ARCH}-apple-macos${MIN_OS}" \
    -O \
    -o "$OUTPUT_APPEX/Contents/MacOS/$BUNDLE_EXECUTABLE" \
    "$SOURCE_DIR/ShareViewController.swift"

  cp "$SOURCE_DIR/Info.plist" "$OUTPUT_APPEX/Contents/Info.plist"

  # Keep the extension version in sync with the app.
  /usr/libexec/PlistBuddy \
    -c "Set :CFBundleShortVersionString $APP_VERSION" \
    "$OUTPUT_APPEX/Contents/Info.plist"
fi

# Sign the extension. Local development uses ad-hoc signing; release builds are
# re-signed by the main macOS signing pipeline (scripts/sign-macos.mts).
if [[ -n "${SHARE_EXTENSION_IDENTITY:-}" ]]; then
  codesign --force --sign "$SHARE_EXTENSION_IDENTITY" \
    --entitlements "$SOURCE_DIR/SignalShareExtension.entitlements" \
    "$OUTPUT_APPEX"
else
  codesign --force --sign - \
    --entitlements "$SOURCE_DIR/SignalShareExtension.entitlements" \
    "$OUTPUT_APPEX"
fi

echo "Built $OUTPUT_APPEX"
