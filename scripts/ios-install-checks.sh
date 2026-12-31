# shellcheck shell=bash
#
# What ios-device-install.sh checks and changes in the generated project and in
# the signed app. It is sourced, never run. It builds, signs and installs
# nothing, so apps/mobile/lib/ios-install-checks.test.ts can run it on made-up
# files (on a Mac: it needs plutil).
#
# The caller defines die and fail_with_log, and sets OPENSLATE_ICLOUD_SYNC,
# OPENSLATE_WIDGETS, EXPECTED_ICLOUD_CONTAINER, DEFAULT_BUNDLE_ID and
# DERIVED_DATA (the build folder).

# As in apps/mobile/modules/openslate-widgets/app.plugin.js.
WIDGET_TARGET="OpenSlateWidgets"
APP_GROUP_INFO_KEY="OpenSlateAppGroup"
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

# The App Group of the app: exactly the one of its widgets, or none without the
# widgets flag (docs/specs/widgets.md, section 3.2).
# $1: the plist file, $2: where it came from, $3: the group.
check_app_group() {
  local file="$1" where="$2" group="$3"
  if [[ "$OPENSLATE_WIDGETS" == "1" ]]; then
    expect_entitlement "$file" "$where" "$APP_GROUPS_ENTITLEMENT" json "[\"$group\"]"
  elif plutil -extract "${APP_GROUPS_ENTITLEMENT//./\\.}" raw -o - "$file" >/dev/null 2>&1; then
    die "$where claims an App Group, but OPENSLATE_WIDGETS is not 1."
  fi
}

# What the widgets may claim: the App Group and Data Protection. Never iCloud or
# push. $1: the plist file, $2: where it came from, $3: the group.
check_widget_entitlements() {
  local file="$1" where="$2" group="$3" xml
  [[ -s "$file" ]] || die "$where has no entitlements to check (empty output)."
  xml="$(plutil -convert xml1 -o - "$file" 2>/dev/null)" || die "$where is not a readable plist."
  expect_entitlement "$file" "$where" "$APP_GROUPS_ENTITLEMENT" json "[\"$group\"]"
  # Hides the widgets while the device is locked (section 6.1).
  expect_entitlement "$file" "$where" com.apple.developer.default-data-protection raw NSFileProtectionComplete
  if grep -qE '<key>(com\.apple\.developer\.(icloud|ubiquity)|([A-Za-z.]*\.)?aps-environment<)' <<<"$xml"; then
    die "$where claims iCloud or push, which the widgets never use."
  fi
}

# Every entitlements file that prebuild wrote, each with the rules of its
# target. $1: the ios folder, $2: the App Group.
check_generated_entitlements() {
  local ios="$1" group="$2" ent apps=0 widgets=0
  for ent in "$ios"/*/*.entitlements; do
    [[ -f "$ent" ]] || continue
    if [[ "$ent" == "$ios/$WIDGET_TARGET/"* ]]; then
      [[ "$OPENSLATE_WIDGETS" == "1" ]] || die "$ent exists, but OPENSLATE_WIDGETS is not 1."
      check_widget_entitlements "$ent" "$ent" "$group"
      widgets=$((widgets + 1))
    else
      check_icloud_entitlements "$ent" "$ent"
      check_app_group "$ent" "$ent" "$group"
      apps=$((apps + 1))
    fi
  done
  if [[ "$OPENSLATE_ICLOUD_SYNC" == "1" && "$apps" == "0" ]]; then
    die "prebuild generated no entitlements file, so the build would claim no iCloud entitlement."
  fi
  if [[ "$OPENSLATE_WIDGETS" == "1" && ( "$apps" == "0" || "$widgets" != "1" ) ]]; then
    die "prebuild generated no entitlements for the app or for its widgets, so they could not share a file."
  fi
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
  [[ "$OPENSLATE_WIDGETS" == "1" ]] || return 0

  perl -pi -e 's/PRODUCT_BUNDLE_IDENTIFIER = "?\Q'"$DEFAULT_BUNDLE_ID"'\E\.widgets"?;/PRODUCT_BUNDLE_IDENTIFIER = "'"$id"'.widgets";/g' "$pbxproj"
  grep -q "PRODUCT_BUNDLE_IDENTIFIER = \"$id.widgets\"" "$pbxproj" || die "could not set the bundle identifier of the widgets in $pbxproj"
  for file in "$ios"/*/*.entitlements; do
    plutil -replace "${APP_GROUPS_ENTITLEMENT//./\\.}" -json "[\"group.$id\"]" "$file" || die "could not set the App Group in $file"
  done
  for file in "$ios"/*/Info.plist "$ios/$WIDGET_TARGET/$WIDGET_TARGET-Info.plist"; do
    plutil -replace "$APP_GROUP_INFO_KEY" -string "group.$id" "$file" || die "could not set $APP_GROUP_INFO_KEY in $file"
  done
}

# Prints the frameworks of $1 that are linked hard.
hard_links() { otool -l "$1" | awk '$1 == "cmd" { hard = ($2 == "LC_LOAD_DYLIB") } $1 == "name" && hard { print $2 }'; }

# The app starts from iOS 15.1 on. A hard link to a framework that came later
# would stop it at launch on an older system, so these must be weak ones:
# FoundationModels (modules/openslate-foundation-models), AppIntents
# (modules/openslate-commands), and ActivityKit and RelevanceKit, which
# "import WidgetKit" brings along (modules/openslate-widgets, in every build).
# $1: the app's binary, $2: the app.
check_hard_links() {
  local binary="$1" app="$2" links item framework since
  links="$(hard_links "$binary")" || die "otool could not read $binary"
  [[ -n "$links" ]] || die "otool named no linked library of $binary, so the links to newer frameworks are not known."
  for item in "FoundationModels 26" "AppIntents 16" "ActivityKit 16.1" "RelevanceKit 26"; do
    read -r framework since <<<"$item"
    if grep -q "/$framework\.framework/" <<<"$links"; then
      die "$app links $framework hard, which exists from iOS $since on, so an older system would stop the app at launch."
    fi
  done
}

# One value of an Info.plist, or nothing. $1: the file, $2: the key.
info_value() { plutil -extract "$2" raw -o - "$1" 2>/dev/null || true; }

# What the signature of a bundle really claims. $1: the bundle, $2: the file for
# it, $3: the log.
read_signed_entitlements() {
  codesign -d --entitlements - --xml "$1" >"$2" 2>"$3" \
    || fail_with_log "$3" "codesign could not read the entitlements of $1"
}

# The widgets in the signed app: exactly one extension with the flag and none
# without it. $1: the app, $2: its bundle identifier, $3: the app's signed
# entitlements, $4: the folder for logs.
check_signed_widgets() {
  local app="$1" id="$2" app_entitlements="$3" logs="$4" group="group.$2" found="" ext key value
  for ext in "$app"/PlugIns/*.appex; do
    if [[ -d "$ext" ]]; then found="$found${found:+ }$(basename "$ext")"; fi
  done
  check_app_group "$app_entitlements" "the signed app" "$group"
  if [[ "$OPENSLATE_WIDGETS" != "1" ]]; then
    [[ -z "$found" ]] || die "$app contains $found, but OPENSLATE_WIDGETS is not 1. It may be left from an earlier build: delete the build folder $DERIVED_DATA and try again."
    [[ -z "$(info_value "$app/Info.plist" "$APP_GROUP_INFO_KEY")" ]] || die "$app names an App Group ($APP_GROUP_INFO_KEY), but OPENSLATE_WIDGETS is not 1."
    return 0
  fi

  [[ "$found" == "$WIDGET_TARGET.appex" ]] || die "$app/PlugIns has '$found'; expected exactly $WIDGET_TARGET.appex."
  ext="$app/PlugIns/$WIDGET_TARGET.appex"
  value="$(info_value "$ext/Info.plist" CFBundleIdentifier)"
  [[ "$value" == "$id.widgets" ]] || die "the widgets have the bundle identifier '$value'; expected $id.widgets."
  for key in CFBundleShortVersionString CFBundleVersion; do
    value="$(info_value "$app/Info.plist" "$key")"
    [[ -n "$value" && "$(info_value "$ext/Info.plist" "$key")" == "$value" ]] \
      || die "the app has $key '$value' and its widgets '$(info_value "$ext/Info.plist" "$key")'; they must be equal."
  done
  for value in "$app" "$ext"; do
    [[ "$(info_value "$value/Info.plist" "$APP_GROUP_INFO_KEY")" == "$group" ]] || die "$value does not name $group in $APP_GROUP_INFO_KEY."
  done
  read_signed_entitlements "$ext" "$logs/signed-widgets.entitlements" "$logs/codesign-widgets.log"
  check_widget_entitlements "$logs/signed-widgets.entitlements" "the signed widget extension" "$group"
}
