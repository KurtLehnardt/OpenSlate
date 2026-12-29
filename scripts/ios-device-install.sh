#!/usr/bin/env bash
#
# Build OpenSlate (apps/mobile) in Release with automatic signing, then install
# and launch it on a connected iPad or iPhone.
#
# Run it from anywhere inside a clone of the repository:
#
#   TEAM_ID=ABCDE12345 ./scripts/ios-device-install.sh
#
# Environment variables
#   TEAM_ID        (required) Your 10-character Apple Developer Team ID.
#                  Xcode > Settings > Accounts shows your team; the ID is the
#                  OU= field of your certificate:
#                    security find-certificate -c "Apple Development" -p \
#                      | openssl x509 -noout -subject
#   DEVICE_ID      (optional) UDID or CoreDevice identifier of the target
#                  device. Default: the first paired, physical iPhone or iPad
#                  reported by `xcrun devicectl list devices`.
#   BUNDLE_ID      (optional) Default com.openslate.app. A free Apple ID needs
#                  your own unique value, for example com.example.openslate.
#   FREE_ACCOUNT   (optional) Set to 1 for a free Apple ID. Removes the Push
#                  Notifications entitlement before building (free accounts
#                  cannot sign it). The app only uses local notifications.
#                  Requires a custom BUNDLE_ID.
#   OPENSLATE_ICLOUD_SYNC  (optional) Set to 1 to build household sync
#                  through iCloud (docs/specs/household-sync.md, section 6):
#                  adds the iCloud (CloudKit) entitlements for the container,
#                  pinned to the Production environment. Default 0: the build
#                  claims no iCloud entitlement. Needs a paid team whose App ID
#                  has the iCloud capability with the container (section 18),
#                  so it cannot be combined with FREE_ACCOUNT=1.
#   OPENSLATE_ICLOUD_CONTAINER  (optional) Your own iCloud container, for
#                  example iCloud.com.example.openslate. Required with
#                  OPENSLATE_ICLOUD_SYNC=1 and a custom BUNDLE_ID: the default
#                  container iCloud.com.openslate.app belongs to
#                  com.openslate.app.
#   OPENSLATE_TEST_INTENT  (optional) Set to 1 to add the shortcut action
#                  "OpenSlate start test", which measures how fast the app
#                  answers without a screen (modules/openslate-commands).
#   OPENSLATE_BUILD_NUMBER  (optional) The build number (CFBundleVersion).
#                  Default: the commit count, `git rev-list --count HEAD`. The
#                  script also records the short commit (with "-dirty" when the
#                  tree has changes) and the UTC build time, shown in Settings >
#                  About, so household sync sees every new build as an update.
#   EXPO_PUBLIC_EAS_PROJECT_ID  Any valid UUID for local builds (default below).
#   LOG_DIR        Where logs and build output go.
#                  Default: ${TMPDIR:-/tmp}/openslate-ios-install
#
# The script installs OVER any existing copy of the app and never uninstalls
# it, so your data is kept. Take a backup first (Settings > Security & data > Backup & Restore).
#
# Do not commit the generated apps/mobile/ios folder.
set -euo pipefail

usage() {
  sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

step() { printf '==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# Print the tail of a log, then stop.
fail_with_log() {
  local log="$1" msg="$2"
  printf 'error: %s (full log: %s)\n' "$msg" "$log" >&2
  tail -n 30 "$log" >&2 || true
  exit 1
}

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
TEAM_ID="${TEAM_ID:-}"
DEVICE_ID="${DEVICE_ID:-}"
BUNDLE_ID="${BUNDLE_ID:-com.openslate.app}"
FREE_ACCOUNT="${FREE_ACCOUNT:-0}"
OPENSLATE_ICLOUD_SYNC="${OPENSLATE_ICLOUD_SYNC:-0}"
OPENSLATE_ICLOUD_CONTAINER="${OPENSLATE_ICLOUD_CONTAINER:-}"
OPENSLATE_TEST_INTENT="${OPENSLATE_TEST_INTENT:-0}"
DEFAULT_BUNDLE_ID="com.openslate.app"
DEFAULT_ICLOUD_CONTAINER="iCloud.com.openslate.app"
MIN_POD_TARGET="15.1"

LOG_DIR="${LOG_DIR:-${TMPDIR:-/tmp}/openslate-ios-install}"
DERIVED_DATA="${DERIVED_DATA:-$LOG_DIR/dd}"

# Only checked for presence/format by apps/mobile/app.config.ts, so local
# builds do not need a real value.
export EXPO_PUBLIC_EAS_PROJECT_ID="${EXPO_PUBLIC_EAS_PROJECT_ID:-00000000-0000-4000-8000-000000000000}"
export LANG="${LANG:-en_US.UTF-8}" LC_ALL="${LC_ALL:-en_US.UTF-8}" CI=1

[[ -n "$TEAM_ID" ]] || { usage >&2; echo >&2; die "TEAM_ID is required."; }
if [[ "$FREE_ACCOUNT" == "1" && "$BUNDLE_ID" == "$DEFAULT_BUNDLE_ID" ]]; then
  die "FREE_ACCOUNT=1 needs your own BUNDLE_ID (for example com.example.openslate)."
fi
[[ "$OPENSLATE_ICLOUD_SYNC" == "0" || "$OPENSLATE_ICLOUD_SYNC" == "1" ]] \
  || die "OPENSLATE_ICLOUD_SYNC must be 0 or 1, got '$OPENSLATE_ICLOUD_SYNC'."
if [[ "$OPENSLATE_ICLOUD_SYNC" == "1" ]]; then
  [[ "$FREE_ACCOUNT" != "1" ]] \
    || die "OPENSLATE_ICLOUD_SYNC=1 cannot be combined with FREE_ACCOUNT=1: a free Apple ID cannot sign the iCloud capability."
  if [[ "$BUNDLE_ID" != "$DEFAULT_BUNDLE_ID" && ( -z "$OPENSLATE_ICLOUD_CONTAINER" || "$OPENSLATE_ICLOUD_CONTAINER" == "$DEFAULT_ICLOUD_CONTAINER" ) ]]; then
    die "OPENSLATE_ICLOUD_SYNC=1 with BUNDLE_ID=$BUNDLE_ID needs your own OPENSLATE_ICLOUD_CONTAINER ($DEFAULT_ICLOUD_CONTAINER belongs to $DEFAULT_BUNDLE_ID)."
  fi
fi
[[ "$OPENSLATE_TEST_INTENT" == "0" || "$OPENSLATE_TEST_INTENT" == "1" ]] \
  || die "OPENSLATE_TEST_INTENT must be 0 or 1, got '$OPENSLATE_TEST_INTENT'."
# Read by apps/mobile/app.config.ts during prebuild.
export OPENSLATE_ICLOUD_SYNC OPENSLATE_TEST_INTENT
if [[ -n "$OPENSLATE_ICLOUD_CONTAINER" ]]; then export OPENSLATE_ICLOUD_CONTAINER; else unset OPENSLATE_ICLOUD_CONTAINER; fi
EXPECTED_ICLOUD_CONTAINER="${OPENSLATE_ICLOUD_CONTAINER:-$DEFAULT_ICLOUD_CONTAINER}"

# One entitlement of a plist file, compared exactly. $1: file, $2: where it came
# from, $3: the key, $4: plutil format (json or raw), $5: the expected value.
# plutil reads dots in a key path as nesting, so the key's dots are escaped.
expect_entitlement() {
  local file="$1" where="$2" key="$3" format="$4" want="$5" got
  got="$(plutil -extract "${key//./\\.}" "$format" -o - "$file" 2>/dev/null)" \
    || die "$where has no $key (OPENSLATE_ICLOUD_SYNC=1 needs it)."
  [[ "$got" == "$want" ]] || die "$where has $key = $got; expected exactly $want."
}

# Whether an entitlements plist claims exactly what the household sync flag
# asks for (docs/specs/household-sync.md, sections 6 and 16.5 item 1).
# $1: the plist file, $2: where it came from. An empty or unreadable file fails.
check_icloud_entitlements() {
  local file="$1" where="$2" xml key
  [[ -s "$file" ]] || die "$where has no entitlements to check (empty output)."
  xml="$(plutil -convert xml1 -o - "$file" 2>/dev/null)" || die "$where is not a readable plist."
  if [[ "$OPENSLATE_ICLOUD_SYNC" == "1" ]]; then
    expect_entitlement "$file" "$where" com.apple.developer.icloud-container-identifiers json "[\"$EXPECTED_ICLOUD_CONTAINER\"]"
    expect_entitlement "$file" "$where" com.apple.developer.icloud-services json '["CloudKit"]'
    expect_entitlement "$file" "$where" com.apple.developer.icloud-container-environment raw Production
    # Development signing may add com.apple.developer.icloud-container-development-container-identifiers; that is fine.
    for key in com.apple.developer.ubiquity-container-identifiers com.apple.developer.ubiquity-kvstore-identifier; do
      if plutil -extract "${key//./\\.}" raw -o - "$file" >/dev/null 2>&1; then
        die "$where claims $key (iCloud Documents or the key-value store), which household sync never uses."
      fi
    done
  elif grep -qE '<key>com\.apple\.developer\.(icloud|ubiquity)' <<<"$xml"; then
    die "$where claims an iCloud entitlement, but OPENSLATE_ICLOUD_SYNC is not 1."
  fi
}

# Repository root, found from this script's own location.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
[[ -d "$REPO_ROOT/apps/mobile" ]] || die "apps/mobile not found under $REPO_ROOT"

# ---------------------------------------------------------------------------
# Build identity, read by apps/mobile/app.config.ts (buildIdentity). Without it
# every build reported build "1", and household sync, which rechecks its
# quarantine and retries held-back records and files when the build changes,
# never saw an update. Taken before prebuild, which edits package.json.
# ---------------------------------------------------------------------------
OPENSLATE_BUILD_TIME="$(date -u +%Y%m%dT%H%M%SZ)"
OPENSLATE_BUILD_SHA=""
if git -C "$REPO_ROOT" rev-parse --verify -q HEAD >/dev/null 2>&1; then
  OPENSLATE_BUILD_NUMBER="${OPENSLATE_BUILD_NUMBER:-$(git -C "$REPO_ROOT" rev-list --count HEAD)}"
  OPENSLATE_BUILD_SHA="$(git -C "$REPO_ROOT" rev-parse --short=7 HEAD)"
  if [[ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]]; then
    OPENSLATE_BUILD_SHA="$OPENSLATE_BUILD_SHA-dirty"
  fi
else
  echo "warning: not a git checkout; the build is told apart by its build time only." >&2
fi
OPENSLATE_BUILD_NUMBER="${OPENSLATE_BUILD_NUMBER:-}"
[[ -z "$OPENSLATE_BUILD_NUMBER" || "$OPENSLATE_BUILD_NUMBER" =~ ^[1-9][0-9]{0,9}$ ]] \
  || die "OPENSLATE_BUILD_NUMBER must be a whole number, 1 or more, got '$OPENSLATE_BUILD_NUMBER'."
export OPENSLATE_BUILD_TIME OPENSLATE_BUILD_SHA
if [[ -n "$OPENSLATE_BUILD_NUMBER" ]]; then export OPENSLATE_BUILD_NUMBER; else unset OPENSLATE_BUILD_NUMBER; fi
if [[ -z "$OPENSLATE_BUILD_SHA" ]]; then unset OPENSLATE_BUILD_SHA; fi

# ---------------------------------------------------------------------------
# Prerequisites
# ---------------------------------------------------------------------------
step "check prerequisites"
for tool in xcodebuild xcrun pod node pnpm perl; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool not found on PATH."
done
node_major="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$node_major" == "22" ]] || die "Node 22 required, found $(node -v). Try: brew install node@22"
xcrun devicectl --version >/dev/null 2>&1 || die "xcrun devicectl not available. Install Xcode 15 or newer."

mkdir -p "$LOG_DIR"

# ---------------------------------------------------------------------------
# Pick the device
# ---------------------------------------------------------------------------
if [[ -z "$DEVICE_ID" ]]; then
  step "detect connected device"
  devices_json="$LOG_DIR/devices.json"
  xcrun devicectl list devices --json-output "$devices_json" >/dev/null 2>&1 \
    || die "devicectl could not list devices. Connect and unlock the device, or set DEVICE_ID."
  DEVICE_ID="$(node -e '
    const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const list = (d.result && d.result.devices) || [];
    const ok = list.filter((x) =>
      x.hardwareProperties &&
      x.hardwareProperties.reality === "physical" &&
      ["iOS", "iPadOS"].includes(x.hardwareProperties.platform) &&
      x.connectionProperties && x.connectionProperties.pairingState === "paired");
    if (ok[0]) process.stdout.write(ok[0].hardwareProperties.udid || ok[0].identifier);
  ' "$devices_json")"
  [[ -n "$DEVICE_ID" ]] || die "no paired iPhone or iPad found. Connect it, unlock it, tap Trust, or set DEVICE_ID."
fi
step "target device: $DEVICE_ID"
step "build identity: number ${OPENSLATE_BUILD_NUMBER:-1 (not set)}, commit ${OPENSLATE_BUILD_SHA:-unknown}, time $OPENSLATE_BUILD_TIME"
if [[ "$OPENSLATE_TEST_INTENT" == "1" ]]; then
  step "OPENSLATE_TEST_INTENT=1: THIS IS A TEST BUILD with the shortcut action \"OpenSlate start test\""
fi

# ---------------------------------------------------------------------------
# 1. Dependencies
# ---------------------------------------------------------------------------
cd "$REPO_ROOT"
# Aikido safe-chain checks every downloaded package for known malware, as CI
# does. It is optional here, so a contributor without it can still build; when
# it is installed but broken, stop instead of installing unchecked.
# safe-chain sets this for its children; inherited, it makes the binary read
# its first argument as a script path. safe-chain's own wrappers unset it too.
unset PKG_EXECPATH
SAFE_CHAIN="$(command -v safe-chain || true)"
[[ -n "$SAFE_CHAIN" || ! -e "$HOME/.safe-chain/bin/safe-chain" ]] || SAFE_CHAIN="$HOME/.safe-chain/bin/safe-chain"
PNPM=(pnpm)
if [[ -n "$SAFE_CHAIN" ]]; then
  "$SAFE_CHAIN" --version >/dev/null 2>&1 || die "safe-chain is installed at $SAFE_CHAIN but does not run. Reinstall it (see README, Security checks)."
  PNPM=("$SAFE_CHAIN" pnpm)
  step "pnpm install (downloads checked by safe-chain)"
else
  step "pnpm install (NOT checked for malware: safe-chain is not installed, see README, Security checks)"
fi
"${PNPM[@]}" install --frozen-lockfile >"$LOG_DIR/pnpm.log" 2>&1 || fail_with_log "$LOG_DIR/pnpm.log" "pnpm install failed"

# ---------------------------------------------------------------------------
# 2. Generate the native iOS project
# ---------------------------------------------------------------------------
cd "$REPO_ROOT/apps/mobile"
step "expo prebuild (ios, clean)"
npx expo prebuild -p ios --no-install --clean >"$LOG_DIR/prebuild.log" 2>&1 \
  || fail_with_log "$LOG_DIR/prebuild.log" "expo prebuild failed"
# Prebuild rewrites the ios/android scripts in package.json; undo that.
git checkout -- package.json 2>/dev/null || true

step "check the iCloud entitlements (OPENSLATE_ICLOUD_SYNC=$OPENSLATE_ICLOUD_SYNC)"
checked=0
for ent in ios/*/*.entitlements; do
  [[ -f "$ent" ]] || continue
  check_icloud_entitlements "$ent" "$ent"
  checked=$((checked + 1))
done
if [[ "$OPENSLATE_ICLOUD_SYNC" == "1" && "$checked" == "0" ]]; then
  die "prebuild generated no entitlements file, so the build would claim no iCloud entitlement."
fi

# ---------------------------------------------------------------------------
# 3. Optional: your own bundle identifier (required for a free Apple ID)
# ---------------------------------------------------------------------------
if [[ "$BUNDLE_ID" != "$DEFAULT_BUNDLE_ID" ]]; then
  step "set bundle identifier to $BUNDLE_ID"
  pbxprojs=(ios/*.xcodeproj/project.pbxproj)
  pbxproj="${pbxprojs[0]}"
  # Only the app target uses this identifier; pods use their own.
  perl -pi -e 's/PRODUCT_BUNDLE_IDENTIFIER = "?\Q'"$DEFAULT_BUNDLE_ID"'\E"?;/PRODUCT_BUNDLE_IDENTIFIER = "'"$BUNDLE_ID"'";/g' "$pbxproj"
  grep -q "PRODUCT_BUNDLE_IDENTIFIER = \"$BUNDLE_ID\"" "$pbxproj" || die "could not set the bundle identifier in $pbxproj"
fi

# ---------------------------------------------------------------------------
# 4. Optional: free Apple ID, strip capabilities it cannot sign
# ---------------------------------------------------------------------------
if [[ "$FREE_ACCOUNT" == "1" ]]; then
  step "FREE_ACCOUNT=1: remove the Push Notifications entitlement"
  for ent in ios/*/*.entitlements; do
    [[ -f "$ent" ]] || continue
    /usr/libexec/PlistBuddy -c "Delete :aps-environment" "$ent" 2>/dev/null || true
    echo "    patched $ent"
  done
fi

# ---------------------------------------------------------------------------
# 5. Podfile: raise pod deployment targets
#    Xcode 27 rejects pods whose deployment target is below 15.0.
# ---------------------------------------------------------------------------
step "patch Podfile: raise pod deployment targets to $MIN_POD_TARGET"
if ! grep -q "OPENSLATE_MIN_POD_TARGET" ios/Podfile; then
  perl -0pi -e 's/(react_native_post_install\(.*?\n\s*\)\n)/$1    # OPENSLATE_MIN_POD_TARGET\n    installer.pods_project.targets.each do |t|\n      t.build_configurations.each do |bc|\n        dt = bc.build_settings["IPHONEOS_DEPLOYMENT_TARGET"]\n        bc.build_settings["IPHONEOS_DEPLOYMENT_TARGET"] = "'"$MIN_POD_TARGET"'" if dt.nil? || dt.to_f < '"$MIN_POD_TARGET"'\n      end\n    end\n/s' ios/Podfile
  grep -q "OPENSLATE_MIN_POD_TARGET" ios/Podfile || die "Podfile patch failed; react_native_post_install block not found."
fi

step "pod install"
(cd ios && pod install) >"$LOG_DIR/pod.log" 2>&1 || fail_with_log "$LOG_DIR/pod.log" "pod install failed"

# ---------------------------------------------------------------------------
# 6. Build Release for the device
#    -allowProvisioningDeviceRegistration registers a device that is new to
#    your team; without it a first install fails with "device not registered".
# ---------------------------------------------------------------------------
workspaces=(ios/*.xcworkspace)
workspace="${workspaces[0]}"
[[ -d "$workspace" ]] || die "no .xcworkspace found in apps/mobile/ios"
scheme="$(basename "$workspace" .xcworkspace)"
step "xcodebuild Release ($scheme)"
if ! xcodebuild -workspace "$workspace" -scheme "$scheme" -configuration Release \
    -destination "id=$DEVICE_ID" -derivedDataPath "$DERIVED_DATA" \
    DEVELOPMENT_TEAM="$TEAM_ID" CODE_SIGN_STYLE=Automatic \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    build >"$LOG_DIR/xcodebuild.log" 2>&1; then
  grep -E "error: " "$LOG_DIR/xcodebuild.log" | sort -u | head -n 20 >&2 || true
  fail_with_log "$LOG_DIR/xcodebuild.log" "xcodebuild failed"
fi
app="$DERIVED_DATA/Build/Products/Release-iphoneos/$scheme.app"
[[ -f "$app/main.jsbundle" ]] || die "JS bundle missing in $app (not a Release build?)"
# iOS 27 stops an app built with its SDK at launch when it has no scene life cycle.
scene_delegate="$(plutil -extract UIApplicationSceneManifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication.0.UISceneDelegateClassName raw -o - "$app/Info.plist" 2>/dev/null)" \
  || die "$app has no scene manifest (UIApplicationSceneManifest), so iOS 27 would stop it at launch. Check modules/openslate-scene-delegate."
[[ "$scene_delegate" == *.SceneDelegate ]] || die "$app names the scene delegate '$scene_delegate'; expected <module>.SceneDelegate."

# FoundationModels exists from iOS 26 on and AppIntents from iOS 16 on. A hard link to one of them would stop the app
# at launch on an older system, so they must be weak ones (modules/openslate-foundation-models and
# modules/openslate-commands). Prints the frameworks of $1 that are linked hard.
hard_links() { otool -l "$1" | awk '$1 == "cmd" { hard = ($2 == "LC_LOAD_DYLIB") } $1 == "name" && hard { print $2 }'; }
step "check the links to FoundationModels and AppIntents"
links="$(hard_links "$app/$scheme")" || die "otool could not read $app/$scheme"
[[ -n "$links" ]] || die "otool named no linked library of $app/$scheme, so the links to FoundationModels and AppIntents are not known."
if grep -q '/FoundationModels\.framework/' <<<"$links"; then
  die "$app links FoundationModels hard, so iOS 25 and older would stop it at launch."
fi
if grep -q '/AppIntents\.framework/' <<<"$links"; then
  die "$app links AppIntents hard, so iOS 15 would stop it at launch."
fi

# What the signed app really claims (16.5, item 1): the profile and the
# generated entitlements must agree with the flag before anything is installed.
step "check the signed app's iCloud entitlements"
signed_entitlements="$LOG_DIR/signed.entitlements"
codesign -d --entitlements - --xml "$app" >"$signed_entitlements" 2>"$LOG_DIR/codesign.log" \
  || fail_with_log "$LOG_DIR/codesign.log" "codesign could not read the entitlements of $app"
check_icloud_entitlements "$signed_entitlements" "the signed app"

# ---------------------------------------------------------------------------
# 7. Install over the top and launch. Never uninstall: that deletes your data.
# ---------------------------------------------------------------------------
step "install on device"
# Over Wi-Fi the CoreDevice tunnel sometimes fails with
# "Failed to allocate RSD device (0xE8000003)". One retry usually works; if it
# keeps failing, connect with a USB cable.
if ! xcrun devicectl device install app --device "$DEVICE_ID" "$app"; then
  echo "install failed, retrying once in 5 seconds"
  sleep 5
  xcrun devicectl device install app --device "$DEVICE_ID" "$app" \
    || die "install failed. Try a USB cable, and unlock the device."
fi

step "launch"
xcrun devicectl device process launch --device "$DEVICE_ID" "$BUNDLE_ID" \
  || echo "Could not launch. Unlock the device; if iOS says the developer is untrusted, see Settings > General > VPN & Device Management."

step "done"
