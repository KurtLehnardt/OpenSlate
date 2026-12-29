#!/bin/bash
# Takes the App Store screenshots of one simulator (store/assets-spec.md, section 3).
#
#   scripts/store-screenshots.sh [--dry-run] <simulator name> ipad|iphone <output folder>
#
# The simulator must be running, with a development build and the demo household in it.
# The script does not build, install or start anything, and it does not tap in the app:
# it names a screen, waits until you have opened it and pressed Return, and takes the
# picture. --dry-run prints the commands and touches no simulator.
set -euo pipefail

DRY=0
if [ "${1:-}" = "--dry-run" ]; then DRY=1; shift; fi
if [ $# -ne 3 ]; then sed -n '2,9p' "$0" | cut -c3-; exit 2; fi
DEVICE=$1
KIND=$2
OUT=$3

# The lists are the table "The pictures, in order"; the sizes are Apple's.
case "$KIND" in
  ipad)
    SIZES="2064x2752 2048x2732"
    SCREENS=("today|the Today tab" "calendar-week|Calendar > Week" "tasks|the Tasks tab" "meals|the Meals tab"
      "rewards|Tasks > Rewards" "calendar-month|Calendar > Month" "what-can-i-make|Meals > All recipes > What can I make?")
    ;;
  iphone)
    SIZES="1206x2622 1179x2556 1320x2868 1290x2796 1260x2736"
    SCREENS=("calendar-week|Calendar > Week" "tasks|the Tasks tab" "meals|the Meals tab" "groceries|Lists > Groceries"
      "rewards|Tasks > Rewards" "calendar-month|Calendar > Month" "recipe|Meals > All recipes > any recipe")
    ;;
  *) echo "The second argument must be ipad or iphone." >&2; exit 2 ;;
esac

run() {
  if [ "$DRY" = 1 ]; then printf '+'; printf ' %q' "$@"; printf '\n'; else "$@"; fi
}

# Prints "WIDTHxHEIGHT ALPHA" of a picture.
facts() {
  sips -g pixelWidth -g pixelHeight -g hasAlpha "$1" | awk '/pixelWidth/{w=$2} /pixelHeight/{h=$2} /hasAlpha/{a=$2} END{print w "x" h, a}'
}

# Apple accepts each size in both orientations.
accepted() {
  local size
  for size in $SIZES; do
    if [ "$1" = "$size" ] || [ "$1" = "${size#*x}x${size%x*}" ]; then return 0; fi
  done
  return 1
}

FOLDER="$OUT/$(printf '%s' "$DEVICE" | tr -cs 'A-Za-z0-9' '-' | sed 's/-$//')"
run mkdir -p "$FOLDER"
# The simulator gets its own status bar back, also when the script is stopped half way.
trap 'run xcrun simctl status_bar "$DEVICE" clear' EXIT
run xcrun simctl status_bar "$DEVICE" override --time 9:41 --dataNetwork wifi --wifiBars 3 --cellularBars 4 --batteryState charged --batteryLevel 100

number=0
bad=0
for entry in "${SCREENS[@]}"; do
  number=$((number + 1))
  file="$FOLDER/$(printf '%02d' "$number")-${entry%%|*}.png"
  if [ "$DRY" = 1 ]; then
    echo "# open ${entry#*|}"
  else
    read -r -p "$number of ${#SCREENS[@]}: open ${entry#*|}, then press Return. " _ </dev/tty
  fi
  run xcrun simctl io "$DEVICE" screenshot --type=png "$file"
  if [ "$DRY" = 1 ]; then continue; fi
  read -r size alpha <<<"$(facts "$file")"
  if ! accepted "$size"; then
    echo "  $size is not a size that Apple accepts for this set: $SIZES" >&2
    bad=1
  fi
  if [ "$alpha" = yes ]; then
    # JPEG has no alpha channel, and Apple refuses a picture with one.
    sips -s format jpeg -s formatOptions best "$file" --out "${file%.png}.jpg" >/dev/null
    echo "  ${file%.png}.jpg ($size): upload this one, the .png has an alpha channel."
  else
    echo "  $file ($size)"
  fi
done

if [ "$bad" = 1 ]; then echo "At least one picture has a wrong size." >&2; exit 1; fi
