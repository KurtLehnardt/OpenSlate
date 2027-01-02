# shellcheck shell=bash
#
# What ios-device-install.sh checks and changes in the generated project, in the
# build folder and in the signed app. It is sourced, never run. It builds, signs
# and installs nothing, so apps/mobile/lib/ios-install-checks.test.ts can run it
# on made-up files (on a Mac: it needs plutil).
#
# The caller defines die and fail_with_log, and sets OPENSLATE_ICLOUD_SYNC,
# OPENSLATE_WIDGETS, OPENSLATE_SHARE, OPENSLATE_SIRI_SCHEMAS,
# EXPECTED_ICLOUD_CONTAINER, DEFAULT_BUNDLE_ID and DERIVED_DATA (the build
# folder).

# The extensions that a build can have, each with its flag, the end of its bundle
# identifier and its key for the App Group, as in the app.plugin.js of
# apps/mobile/modules/openslate-share and openslate-widgets. By name, which is the
# order in which the shell lists them.
EXTENSIONS=(
  "OpenSlateShare OPENSLATE_SHARE share OpenSlateShareGroup"
  "OpenSlateWidgets OPENSLATE_WIDGETS widgets OpenSlateAppGroup"
)
APP_GROUPS_ENTITLEMENT="com.apple.security.application-groups"

# One entitlement of a plist file, compared exactly. $1: file, $2: where it came
# from, $3: the key, $4: plutil format (json or raw), $5: the expected value.
# plutil reads dots in a key path as nesting, so the key's dots are escaped.
expect_entitlement() {
  local file="$1" where="$2" key="$3" format="$4" want="$5" got
  got="$(plutil -extract "${key//./\\.}" "$format" -o - "$file" 2>/dev/null)" \
    || die "$where has no $key, which this build needs (see the flags in ios-device-install.sh --help)."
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

# The App Group of the app: exactly the one that its extensions share with it, or
# none without an extension (docs/specs/widgets.md, section 3.2).
# $1: the plist file, $2: where it came from, $3: the group.
check_app_group() {
  local file="$1" where="$2" group="$3"
  if [[ "$OPENSLATE_WIDGETS" == "1" || "$OPENSLATE_SHARE" == "1" ]]; then
    expect_entitlement "$file" "$where" "$APP_GROUPS_ENTITLEMENT" json "[\"$group\"]"
  elif plutil -extract "${APP_GROUPS_ENTITLEMENT//./\\.}" raw -o - "$file" >/dev/null 2>&1; then
    die "$where claims an App Group, but neither OPENSLATE_WIDGETS nor OPENSLATE_SHARE is 1."
  fi
}

# What an extension may claim: the App Group, and the widgets Data Protection.
# Never iCloud or push. $1: the plist file, $2: where it came from, $3: the
# group, $4: the extension.
check_extension_entitlements() {
  local file="$1" where="$2" group="$3" target="$4" xml
  [[ -s "$file" ]] || die "$where has no entitlements to check (empty output)."
  xml="$(plutil -convert xml1 -o - "$file" 2>/dev/null)" || die "$where is not a readable plist."
  expect_entitlement "$file" "$where" "$APP_GROUPS_ENTITLEMENT" json "[\"$group\"]"
  if [[ "$target" == "OpenSlateWidgets" ]]; then
    # Hides the widgets while the device is locked (section 6.1).
    expect_entitlement "$file" "$where" com.apple.developer.default-data-protection raw NSFileProtectionComplete
  fi
  if grep -qE '<key>(com\.apple\.developer\.(icloud|ubiquity)|([A-Za-z.]*\.)?aps-environment<)' <<<"$xml"; then
    die "$where claims iCloud or push, which an extension of OpenSlate never uses."
  fi
}

# Every entitlements file that prebuild wrote, each with the rules of its
# target. $1: the ios folder, $2: the App Group.
check_generated_entitlements() {
  local ios="$1" group="$2" ent apps=0 item target flag
  for ent in "$ios"/*/*.entitlements; do
    [[ -f "$ent" ]] || continue
    for item in "${EXTENSIONS[@]}"; do
      read -r target _ <<<"$item"
      if [[ "$ent" == "$ios/$target/"* ]]; then continue 2; fi
    done
    check_icloud_entitlements "$ent" "$ent"
    check_app_group "$ent" "$ent" "$group"
    apps=$((apps + 1))
  done
  if [[ "$OPENSLATE_ICLOUD_SYNC" == "1" && "$apps" == "0" ]]; then
    die "prebuild generated no entitlements file, so the build would claim no iCloud entitlement."
  fi
  for item in "${EXTENSIONS[@]}"; do
    read -r target flag _ <<<"$item"
    ent="$ios/$target/$target.entitlements"
    if [[ "${!flag}" != "1" ]]; then
      [[ ! -e "$ios/$target" ]] || die "$ios/$target exists, but $flag is not 1."
    elif [[ "$apps" == "0" || ! -f "$ent" ]]; then
      die "prebuild generated no entitlements for the app or for $target, so they could not share a file."
    else
      check_extension_entitlements "$ent" "$ent" "$group" "$target"
    fi
  done
}

# Gives the generated project another bundle identifier, and with it the
# extension and the App Group, whose names follow from it.
# $1: the ios folder, $2: the identifier.
set_bundle_identifier() {
  local ios="$1" id="$2" pbxproj file
  local pbxprojs=("$ios"/*.xcodeproj/project.pbxproj)
  pbxproj="${pbxprojs[0]}"
  # Only the app target uses this identifier; pods use their own.
  perl -pi -e 's/PRODUCT_BUNDLE_IDENTIFIER = "?\Q'"$DEFAULT_BUNDLE_ID"'\E"?;/PRODUCT_BUNDLE_IDENTIFIER = "'"$id"'";/g' "$pbxproj"
  grep -q "PRODUCT_BUNDLE_IDENTIFIER = \"$id\"" "$pbxproj" || die "could not set the bundle identifier in $pbxproj"

  local item target flag suffix key
  for item in "${EXTENSIONS[@]}"; do
    read -r target flag suffix key <<<"$item"
    [[ "${!flag}" == "1" ]] || continue
    perl -pi -e 's/PRODUCT_BUNDLE_IDENTIFIER = "?\Q'"$DEFAULT_BUNDLE_ID.$suffix"'\E"?;/PRODUCT_BUNDLE_IDENTIFIER = "'"$id.$suffix"'";/g' "$pbxproj"
    grep -q "PRODUCT_BUNDLE_IDENTIFIER = \"$id.$suffix\"" "$pbxproj" || die "could not set the bundle identifier of $target in $pbxproj"
    for file in "$ios"/*/Info.plist "$ios/$target/$target-Info.plist"; do
      plutil -replace "$key" -string "group.$id" "$file" || die "could not set $key in $file"
    done
  done
  [[ "$OPENSLATE_WIDGETS" == "1" || "$OPENSLATE_SHARE" == "1" ]] || return 0
  for file in "$ios"/*/*.entitlements; do
    plutil -replace "${APP_GROUPS_ENTITLEMENT//./\\.}" -json "[\"group.$id\"]" "$file" || die "could not set the App Group in $file"
  done
}

# Prints the frameworks of $1 that are linked hard.
hard_links() { otool -l "$1" | awk '$1 == "cmd" { hard = ($2 == "LC_LOAD_DYLIB") } $1 == "name" && hard { print $2 }'; }

# The app starts from iOS 15.1 on. A hard link to a framework that came later
# would stop it at launch on an older system, so these must be weak ones:
# FoundationModels (modules/openslate-foundation-models), AppIntents and, with
# OPENSLATE_SIRI_SCHEMAS=1, GeoToolbox and its part for AppIntents, which comes
# along by itself (modules/openslate-commands), and ActivityKit and RelevanceKit,
# which "import WidgetKit" brings along (modules/openslate-widgets, in every
# build).
# $1: the app's binary, $2: the app.
check_hard_links() {
  local binary="$1" app="$2" links item framework since
  links="$(hard_links "$binary")" || die "otool could not read $binary"
  [[ -n "$links" ]] || die "otool named no linked library of $binary, so the links to newer frameworks are not known."
  for item in "FoundationModels 26" "AppIntents 16" "GeoToolbox 26" "_GeoToolbox_AppIntents 26" "ActivityKit 16.1" "RelevanceKit 26"; do
    read -r framework since <<<"$item"
    if grep -q "/$framework\.framework/" <<<"$links"; then
      die "$app links $framework hard, which exists from iOS $since on, so an older system would stop the app at launch."
    fi
  done
}

# Deletes the two products of an earlier build that keep Xcode from training the
# phrases for Siri again. When the build number does not change, it writes
# Metadata.appintents anew but skips the training, and the app would lack the
# phrases (check_siri_phrases). Everything after the build folder is literal
# text, so that an empty variable cannot widen what is deleted.
remove_old_siri_products() {
  [[ -n "${DERIVED_DATA:-}" ]] || die "the build folder (DERIVED_DATA) is empty, so nothing was deleted."
  rm -rf "$DERIVED_DATA/Build/Intermediates.noindex/OpenSlate.build/Release-iphoneos/OpenSlate.build/ssu" \
    "$DERIVED_DATA/Build/Products/Release-iphoneos/OpenSlate.app" \
    || die "could not delete the old products in $DERIVED_DATA. Delete that folder and run this script again."
}

# Whether the built app holds the trained phrases for Siri. Without them Siri has
# no model of the phrases. Every build of this app has App Shortcuts, so Xcode
# writes both files. $1: the app, $2: the log of the build.
check_siri_phrases() {
  local app="$1" log="$2" file
  for file in Metadata.appintents/root.ssu.yaml Metadata.appintents/nlu/nlu.lzfse; do
    [[ -s "$app/$file" ]] || die "$app lacks $file, so Siri would not know the phrases of OpenSlate. Nothing was installed. Delete the build folder $DERIVED_DATA and run this script again. If it stops here again, search $log for AppIntentsSSUTraining, the step that writes these files. Xcode 27.1 and 27.2 write both (xcode-select -p shows which Xcode is used)."
  done
}

# The trial for Siri AI (OPENSLATE_SIRI_SCHEMAS, docs/specs/smart-home.md, 5.8)
# uses Apple's schemas, which the SDK has from iOS 27 on. $1: the version of the
# SDK, such as 27.2.
check_siri_schemas_sdk() {
  [[ "$OPENSLATE_SIRI_SCHEMAS" == "1" ]] || return 0
  [[ "$1" =~ ^[0-9]+(\.[0-9]+)*$ && "${1%%.*}" -ge 27 ]] \
    || die "OPENSLATE_SIRI_SCHEMAS=1 needs the iOS SDK 27 or newer, found '$1'. Choose Xcode 27 with xcode-select, or build without the flag."
}

# Whether the built app offers Apple's schema for a new reminder to Siri, exactly
# when the flag is set. Without it in the metadata, a try on the iPhone would say
# nothing. $1: the app.
check_siri_schemas() {
  local file="$1/Metadata.appintents/extract.actionsdata"
  [[ -s "$file" ]] || die "$1 lacks Metadata.appintents/extract.actionsdata, so Siri would know no action of OpenSlate."
  if [[ "$OPENSLATE_SIRI_SCHEMAS" == "1" ]]; then
    grep -q '"CreateReminderIntent"' "$file" || die "$1 does not offer Apple's schema for a new reminder, although OPENSLATE_SIRI_SCHEMAS is 1. Nothing was installed."
  elif grep -q '"CreateReminderIntent"' "$file"; then
    die "$1 offers Apple's schema for a new reminder, but OPENSLATE_SIRI_SCHEMAS is not 1. It may be left from an earlier build: delete the build folder $DERIVED_DATA and try again."
  fi
}

# One value of an Info.plist, or nothing. $1: the file, $2: the key.
info_value() { plutil -extract "$2" raw -o - "$1" 2>/dev/null || true; }

# What the signature of a bundle really claims. $1: the bundle, $2: the file for
# it, $3: the log.
read_signed_entitlements() {
  codesign -d --entitlements - --xml "$1" >"$2" 2>"$3" \
    || fail_with_log "$3" "codesign could not read the entitlements of $1"
}

# The extensions in the signed app: exactly those whose flags are set.
# $1: the app, $2: its bundle identifier, $3: the app's signed entitlements,
# $4: the folder for logs.
check_signed_extensions() {
  local app="$1" id="$2" app_entitlements="$3" logs="$4" group="group.$2" found="" wanted=""
  local item target flag suffix info_key ext key value
  check_app_group "$app_entitlements" "the signed app" "$group"
  for item in "${EXTENSIONS[@]}"; do
    read -r target flag suffix info_key <<<"$item"
    if [[ "${!flag}" == "1" ]]; then
      wanted="$wanted${wanted:+ }$target.appex"
      continue
    fi
    [[ ! -d "$app/PlugIns/$target.appex" ]] || die "$app contains $target.appex, but $flag is not 1. It may be left from an earlier build: delete the build folder $DERIVED_DATA and try again."
    [[ -z "$(info_value "$app/Info.plist" "$info_key")" ]] || die "$app names an App Group ($info_key), but $flag is not 1."
  done
  for ext in "$app"/PlugIns/*.appex; do
    if [[ -d "$ext" ]]; then found="$found${found:+ }$(basename "$ext")"; fi
  done
  [[ "$found" == "$wanted" ]] || die "$app/PlugIns has '$found'; expected exactly '$wanted'."

  for item in "${EXTENSIONS[@]}"; do
    read -r target flag suffix info_key <<<"$item"
    [[ "${!flag}" == "1" ]] || continue
    ext="$app/PlugIns/$target.appex"
    value="$(info_value "$ext/Info.plist" CFBundleIdentifier)"
    [[ "$value" == "$id.$suffix" ]] || die "$target has the bundle identifier '$value'; expected $id.$suffix."
    for key in CFBundleShortVersionString CFBundleVersion; do
      value="$(info_value "$app/Info.plist" "$key")"
      [[ -n "$value" && "$(info_value "$ext/Info.plist" "$key")" == "$value" ]] \
        || die "the app has $key '$value' and $target '$(info_value "$ext/Info.plist" "$key")'; they must be equal."
    done
    for value in "$app" "$ext"; do
      [[ "$(info_value "$value/Info.plist" "$info_key")" == "$group" ]] || die "$value does not name $group in $info_key."
    done
    read_signed_entitlements "$ext" "$logs/signed-$suffix.entitlements" "$logs/codesign-$suffix.log"
    check_extension_entitlements "$logs/signed-$suffix.entitlements" "the signed $target" "$group" "$target"
  done
}
