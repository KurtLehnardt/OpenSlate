# OpenSlate

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

OpenSlate was previously named Skylite. Existing on-device storage keys and database names, the `skylite://` URL scheme, and deployed service addresses retain their original names for compatibility. Changing these requires a migration and corresponding service configuration.

## Table of contents

- [iOS app (iPad and iPhone): install from this repo](#ios-app-ipad-and-iphone-install-from-this-repo)
  - [What it is](#what-it-is)
  - [Requirements](#requirements)
  - [Install steps](#install-steps)
  - [Free vs paid Apple account](#free-vs-paid-apple-account)
  - [Update without losing data](#update-without-losing-data)
  - [First run](#first-run)
  - [Your data](#your-data)
  - [Known limitations](#known-limitations)
  - [Troubleshooting](#troubleshooting)
  - [Report a problem](#report-a-problem)
- [Getting Started](#getting-started)
- [Learn More](#learn-more)
- [Deploy on Vercel](#deploy-on-vercel)

## iOS app (iPad and iPhone): install from this repo

### What it is

OpenSlate is a local-first family organizer for iPad and iPhone: calendar, tasks and rewards, lists, meals and recipes. All data stays on the device. No account is needed. The code is in [`apps/mobile`](apps/mobile). Privacy policy: [`apps/mobile/store/privacy-policy.md`](apps/mobile/store/privacy-policy.md).

### Requirements

- A Mac with Xcode (full app, not only the command line tools)
- An Apple ID (free is enough to try it; see [Free vs paid Apple account](#free-vs-paid-apple-account))
- Node 22, [pnpm](https://pnpm.io/installation) and [CocoaPods](https://cocoapods.org) (`brew install node@22 pnpm cocoapods`)
- An iPad or iPhone on iPadOS or iOS 15.1 or newer, with a cable
- Developer Mode on the device: Settings > Privacy & Security > Developer Mode, then restart. The switch only appears after the device has been connected to Xcode once.

### Install steps

1. Clone and install dependencies:

   ```bash
   git clone https://github.com/KurtLehnardt/OpenSlate.git
   cd OpenSlate
   pnpm install
   ```

2. Set the two required environment variables. `apps/mobile/app.config.ts` stops with an error if either is missing. For a local build the values do not need to be real:

   ```bash
   export EXPO_PUBLIC_EAS_PROJECT_ID=00000000-0000-4000-8000-000000000000  # any UUID, not the placeholder "your-project-id"
   export EXPO_PUBLIC_APP_URL=https://example.com                          # any http(s) URL, no trailing slash needed
   ```

   The install script uses these same values when they are unset. The Supabase variables in `apps/mobile/.env.example` are not needed for a local build.

3. Connect the device with a cable, unlock it, and tap Trust.

4. Find your Team ID (Xcode > Settings > Accounts, add your Apple ID first) and run the script:

   ```bash
   security find-certificate -c "Apple Development" -p | openssl x509 -noout -subject   # the OU= value is your Team ID
   TEAM_ID=ABCDE12345 ./scripts/ios-device-install.sh
   ```

   [`scripts/ios-device-install.sh`](scripts/ios-device-install.sh) runs `pnpm install`, `expo prebuild`, `pod install` (with pod deployment targets raised to 15.1 for Xcode 27), a Release `xcodebuild` with `-allowProvisioningUpdates -allowProvisioningDeviceRegistration`, then installs and launches the app with `devicectl`. It picks the first connected device; set `DEVICE_ID` to choose one. Run `./scripts/ios-device-install.sh --help` for all options. It takes several minutes the first time. Logs go to `${TMPDIR:-/tmp}/openslate-ios-install`.

5. If iOS says "Untrusted Developer", trust the certificate: Settings > General > VPN & Device Management > your Apple ID > Trust.

### Free vs paid Apple account

| | Free Apple ID | Paid Apple Developer Program |
|---|---|---|
| Cost | Free | 99 USD per year |
| App validity | 7 days, then reinstall | 1 year |
| Device registration | Automatic, small device limit | Registered device via the script |
| Push Notifications and Sign in with Apple capabilities | Not available | Available |
| TestFlight | No | Yes, later |
| Bundle identifier | Must be your own unique one | `com.openslate.app` works |
| Status | Not yet verified end to end by the maintainer | Install verified by the maintainer on an iPad |

OpenSlate only needs local notifications, so a free account can work by removing the two capabilities it cannot sign and using your own bundle identifier. The script does both:

```bash
FREE_ACCOUNT=1 BUNDLE_ID=com.example.yourname.openslate TEAM_ID=ABCDE12345 ./scripts/ios-device-install.sh
```

By hand, after `npx expo prebuild -p ios` in `apps/mobile`: delete the `aps-environment` and `com.apple.developer.applesignin` keys from `ios/OpenSlate/OpenSlate.entitlements` (the file name follows the generated project; look in `ios/*/*.entitlements`), and change the bundle identifier of the app target in Xcode. Not yet verified end to end by the maintainer: treat this path as experimental. Sign in with Apple is not needed by the current local-only app.

### Update without losing data

1. Take a backup first: Settings > Backup & Restore > Back up now, then save the file somewhere outside the app (Files, AirDrop, iCloud Drive).
2. Pull the new version and run the same script again with the same `BUNDLE_ID`:

   ```bash
   git pull
   TEAM_ID=ABCDE12345 ./scripts/ios-device-install.sh
   ```

3. The script installs over the existing app. Never uninstall first: deleting the app deletes its data. With a free account, reinstalling over the top every 7 days works the same way.

### First run

The Welcome screen asks for:

- Household name
- Timezone (search by city or region)
- Members (name, colour, role)
- A Security PIN (optional; you can skip it)

If you have a backup, use "Have a backup? Restore from a backup file" on the Welcome screen.

### Your data

- Everything lives in a local database in the app's private storage on the device. There is no account and no server copy.
- Backups are files you create yourself in Settings > Backup & Restore.
- To erase everything: Settings > Backup & Restore > Erase all data, or delete the app from the device.

### Known limitations

- No sync between devices yet. Each device has its own data; move data with backup and restore.
- Optional features such as AI meal planning, Kroger and grocery cart, and calendar sync are planned but not built. See [open issues labeled `ai`, `kroger`, `cart`](https://github.com/KurtLehnardt/OpenSlate/issues?q=is%3Aissue+is%3Aopen+label%3Aai%2Ckroger%2Ccart) and the [mobile issue list](https://github.com/KurtLehnardt/OpenSlate/issues?q=is%3Aissue+is%3Aopen+label%3Amobile).
- Not on the App Store or TestFlight yet. There is no prebuilt IPA, so installing means building from source.
- Only a paid-account install on an iPad has been verified by the maintainer.

### Troubleshooting

- "Developer Mode disabled": turn it on in Settings > Privacy & Security > Developer Mode and restart. Connect the device to Xcode once if the switch is missing.
- "Untrusted Developer" when opening the app: Settings > General > VPN & Device Management > Trust.
- "Device not registered" or provisioning error: the script already passes `-allowProvisioningDeviceRegistration`; check that the device is unlocked and `TEAM_ID` is right.
- Xcode 27 pods "deployment target" error: the script raises pod targets to 15.1 in the Podfile. If you ran `pod install` by hand, re-run the script.
- Install over Wi-Fi fails with error `0xE8000003` ("Failed to allocate RSD device"): the script retries once; if it fails again, use a USB cable.
- "Cannot register capability" or provisioning profile errors on a free account: use `FREE_ACCOUNT=1` and your own `BUNDLE_ID`.

### Report a problem

Open an issue at [github.com/KurtLehnardt/OpenSlate/issues](https://github.com/KurtLehnardt/OpenSlate/issues/new). Include the iOS version, device model, Xcode version and the last lines of `${TMPDIR:-/tmp}/openslate-ios-install/xcodebuild.log` if the build failed. Do not paste Team IDs or backup files.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
