# Skylite

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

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
- [Web app: run it yourself (Vercel, Supabase, AI keys)](#web-app-run-it-yourself-vercel-supabase-ai-keys)
  - [Web: what you need](#web-what-you-need)
  - [Web: set up Supabase](#web-set-up-supabase)
  - [Web: check that the tables exist](#web-check-that-the-tables-exist)
  - [Web: Supabase Auth settings](#web-supabase-auth-settings)
  - [Web: scheduled jobs (pg_cron)](#web-scheduled-jobs-pg_cron)
  - [Web: storage buckets and Edge Functions](#web-storage-buckets-and-edge-functions)
  - [Web: environment variables](#web-environment-variables)
  - [Web: deploy on Vercel](#web-deploy-on-vercel)
  - [Web: first run](#web-first-run)
  - [Web: wall display and kiosk tips](#web-wall-display-and-kiosk-tips)
  - [Web: troubleshooting](#web-troubleshooting)
  - [Web: security notes](#web-security-notes)
  - [Web: self-hosting the Kroger token server](#web-self-hosting-the-kroger-token-server)
- [Security checks](#security-checks)
- [Privacy policy](#privacy-policy)
- [Getting Started](#getting-started)
- [Learn More](#learn-more)
- [Deploy on Vercel](#deploy-on-vercel)

## iOS app (iPad and iPhone): install from this repo

### What it is

OpenSlate is a local-first family organizer for iPad and iPhone: calendar, tasks and rewards, lists, meals and recipes. All data stays on the device. No account is needed. The code is in [`apps/mobile`](apps/mobile). Privacy policy: [`PRIVACY.md`](PRIVACY.md) (the iOS app and the web app are covered in separate parts).

### Requirements

- A Mac with Xcode (full app, not only the command line tools)
- An Apple ID (free is enough to try it; see [Free vs paid Apple account](#free-vs-paid-apple-account))
- Node 22 or newer (CI uses 22), [pnpm](https://pnpm.io/installation) and [CocoaPods](https://cocoapods.org) (`brew install node pnpm cocoapods`)
- An iPad or iPhone on iPadOS or iOS 15.1 or newer, with a cable
- Developer Mode on the device: Settings > Privacy & Security > Developer Mode, then restart. The switch only appears after the device has been connected to Xcode once.

### Install steps

1. Clone and install dependencies:

   ```bash
   git clone https://github.com/KurtLehnardt/skylite.git
   cd skylite
   pnpm install
   ```

2. Set the one required environment variable. `apps/mobile/app.config.ts` stops with an error if it is missing. For a local build the value does not need to be real:

   ```bash
   export EXPO_PUBLIC_EAS_PROJECT_ID=00000000-0000-4000-8000-000000000000  # any UUID, not the placeholder "your-project-id"
   ```

   The install script uses this same value when it is unset. The app has no backend, so no other variables are needed.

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
| Push Notifications capability | Not available | Available |
| TestFlight | No | Yes, later |
| Bundle identifier | Must be your own unique one | `com.openslate.app` works |
| Status | Not yet verified end to end by the maintainer | Install verified by the maintainer on an iPad |

OpenSlate only needs local notifications, so a free account can work by removing the push capability it cannot sign and using your own bundle identifier. The script does both:

```bash
FREE_ACCOUNT=1 BUNDLE_ID=com.example.yourname.openslate TEAM_ID=ABCDE12345 ./scripts/ios-device-install.sh
```

By hand, after `npx expo prebuild -p ios` in `apps/mobile`: delete the `aps-environment` key from `ios/OpenSlate/OpenSlate.entitlements` (the file name follows the generated project; look in `ios/*/*.entitlements`), and change the bundle identifier of the app target in Xcode. Not yet verified end to end by the maintainer: treat this path as experimental.

### Update without losing data

1. Take a backup first: Settings > Security & data > Backup & Restore > Back up now, then save the file somewhere outside the app (Files, AirDrop, iCloud Drive).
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

- Everything lives in a local database in the app's private storage on the device. There is no account and no server copy. (Household sharing, only once you turn it on, also keeps the household in your own iCloud. Sign in with Kroger, only if you use it, passes its sign-in through the OpenSlate token server.)
- Backups are files you create yourself in Settings > Security & data > Backup & Restore.
- To erase everything: Settings > Security & data > Backup & Restore > Erase all data, or delete the app from the device.

### Home Screen widgets (experimental, off)

A build made with `OPENSLATE_WIDGETS=1` has a widget extension ([`docs/specs/widgets.md`](docs/specs/widgets.md)). It holds three widgets for iOS 17 and later: "Next event" (small), "Today" (medium and large) and "Chores" (small, medium and large). They read one file with the household's next seven days (event titles and times, names and chore counts), which the app writes; it stays on the device, outside device backups, and Erase all data deletes it. Without the flag, which is the default, the project has no extension and no App Group.

```bash
OPENSLATE_WIDGETS=1 TEAM_ID=ABCDE12345 ./scripts/ios-device-install.sh
```

**The first signed build with the flag changes your Apple developer account.** The script lets Xcode update your account, so it can add the App Group `group.<bundle identifier>` and the App ID `<bundle identifier>.widgets`, and turn on App Groups for the App ID of the app. With your own `BUNDLE_ID` all of these names follow it. If a build without the flag reports an extension left from an earlier build, delete the build folder (`${TMPDIR:-/tmp}/openslate-ios-install/dd`) and run the script again.

### Share to OpenSlate (experimental, off)

A build made with `OPENSLATE_SHARE=1` is in the share sheet of iOS ([`docs/specs/share-extension.md`](docs/specs/share-extension.md)). Share a recipe link, a text, up to 6 pictures, a PDF or a calendar file from another app, then open OpenSlate: the import of a recipe or of events opens with them, and a switch at the top takes a text or a picture to the other one. Mail offers this for an attachment and for selected text, not for a whole email. iOS does not let a share sheet open the app by itself. A pin from Pinterest opens the import with the advice to share the page of the recipe instead, because OpenSlate never asks Pinterest. The flag works with and without `OPENSLATE_WIDGETS=1`.

```bash
OPENSLATE_SHARE=1 TEAM_ID=ABCDE12345 ./scripts/ios-device-install.sh
```

The first signed build with this flag changes your Apple developer account in the same way as the one with widgets: it can add the App Group, and the App ID `<bundle identifier>.share`.

### Known limitations

- Household sharing through your own iCloud is only in some builds: the App Store build has it, and a build that you make has it only with the setting below. Without it each device has its own data; move data with backup and restore. A build made with `OPENSLATE_ICLOUD_SYNC=1` (see `scripts/ios-device-install.sh`; it needs a paid Apple Developer team, the iCloud container and its CloudKit schema, `docs/specs/household-sync.md` section 18) has Settings > Security & data > Household sharing, which keeps devices signed in to the same Apple Account in step and lets the owner invite another parent's Apple Account (Apple's sharing sheet or a QR code; the invited parent taps the link or pastes it in Join a household). Photo albums, photos and videos, reward pictures and recipe photos are shared too, unless Include photos and videos is turned off on a device; files over 100 MB stay on the device that has them.
- The Kroger grocery cart and AI with your own key are Labs features on iPhone and iPad, off until you turn them on. With your own key for Anthropic or OpenAI, or with an address that speaks the OpenAI format (a service with a free plan, or a computer at home), AI can change a meal plan, write a new recipe, find the foods in a photo of the fridge or pantry and read a photographed recipe, such as a handwritten card. Other stores are planned but not built. See [open issues labeled `ai`, `kroger`, `cart`](https://github.com/KurtLehnardt/skylite/issues?q=is%3Aissue+is%3Aopen+label%3Aai%2Ckroger%2Ccart) and the [mobile issue list](https://github.com/KurtLehnardt/skylite/issues?q=is%3Aissue+is%3Aopen+label%3Amobile).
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

Open an issue at [github.com/KurtLehnardt/skylite/issues](https://github.com/KurtLehnardt/skylite/issues/new). Include the iOS version, device model, Xcode version and the last lines of `${TMPDIR:-/tmp}/openslate-ios-install/xcodebuild.log` if the build failed. Do not paste Team IDs or backup files.

## Web app: run it yourself (Vercel, Supabase, AI keys)

The web app lives in [`apps/web`](apps/web). It is a Next.js app that stores data in Supabase and calls an AI provider for recipes, meal plans and imports. You can run your own copy from a fork. You need three accounts: GitHub, [Supabase](https://supabase.com) and [Vercel](https://vercel.com). You also need an AI key if you want the AI features.

Everything below comes from reading the code and the migration files. The steps have not been run end to end on a clean fork. If a step does not match what you see, open an issue.

### Web: what you need

- A fork of this repo on GitHub
- A Supabase project (the Free plan works)
- A Vercel project (the Hobby plan works for personal use)
- An [Anthropic API key](https://console.anthropic.com) for the AI features. Or a model you host yourself (see [Web: environment variables](#web-environment-variables)).
- Optional: `psql` and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)

Do the steps in this order. Supabase first, because Vercel needs its keys.

### Web: set up Supabase

1. In the Supabase dashboard, create a new project. Save the database password. You need it in step 3.
2. Open Project Settings > API Keys and copy three values. Dashboard layout can change, so look for these names:

   | Value | Looks like | Goes in | Public? |
   |---|---|---|---|
   | Project URL | `https://YOUR-PROJECT.supabase.co` | `NEXT_PUBLIC_SUPABASE_URL` | Yes |
   | Publishable key (or the legacy `anon` key from the Legacy API Keys tab) | `sb_publishable_...` or a long `eyJ...` token | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes |
   | Secret key (or the legacy `service_role` key) | `sb_secret_...` or a long `eyJ...` token | `SUPABASE_SERVICE_ROLE_KEY` | No. Server only. |

   The project URL is also shown in the Connect dialog.

3. Apply every migration in `supabase/migrations`, in filename order. The chain starts at `00001_core_schema.sql` and ends at `00039_scheduled_jobs.sql` today. Numbers `00003`, `00019` and `00020` do not exist on purpose. The files `00010b_...` and `00012b_...` are real and sort right after `00010` and `00012`. See [`supabase/migrations/README.md`](supabase/migrations/README.md) for what each file does.

   Option A: `psql` with the connection string from the Connect dialog (use the pooler string and your database password). Run this from the repo root. It stops at the first error:

   ```bash
   export DB_URL="postgresql://postgres.YOUR-PROJECT-REF:YOUR-DB-PASSWORD@aws-0-YOUR-REGION.pooler.supabase.com:5432/postgres"
   for f in $(ls supabase/migrations/*.sql | sort); do
     echo "== $f"
     psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$f" || break
   done
   ```

   Option B: the SQL editor. Open each file in order, paste it, and run it. Do not skip any.

   Option C: the Supabase CLI (`supabase link --project-ref YOUR-PROJECT-REF`, then `supabase db push`). The CLI expects file names like `<number>_name.sql`. The two files with a letter after the number (`00010b_...`, `00012b_...`) may not match that pattern, so the CLI may skip them. If you use the CLI, check the table list below afterwards. Option A is safer.

4. Check that all tables exist. See the next section.

### Web: check that the tables exist

A project that was set up earlier and later restored can be missing tables. The real case: every table from the monetization migration onward was missing (`usage_counters`, `usage_events`, `subscriptions`, `referrals`, `stripe_webhook_events`, created in `00033_monetization.sql`, plus `grocery_affiliate_events`, and `cron_job_runs` from `00039_scheduled_jobs.sql`). The app then fails every AI call with "Usage tracking is temporarily unavailable". That is on purpose: [`apps/web/src/lib/usage.ts`](apps/web/src/lib/usage.ts) refuses the call when it cannot read or write the metering tables. It is not an AI key problem.

List the tables in your project (SQL editor):

```sql
select table_name from information_schema.tables where table_schema = 'public' order by 1;
```

List the tables the migrations create (run in the repo root, compare the two lists):

```bash
grep -ohiE 'create table (if not exists )?public\.[a-z_]+' supabase/migrations/*.sql | awk '{print $NF}' | sed 's/public\.//' | sort -u
```

Two names in that list are not expected in your project: `instacart_connections` and `instacart_exports` are renamed to `walmart_*` by `00014`, and `zz_privilege_canary_00035` is a temporary table that `00035` drops.

Quick check for the metering tables. Zero rows means all are present:

```sql
select t.name as missing_table
from unnest(array['usage_counters','usage_events','subscriptions','referrals',
                  'stripe_webhook_events','grocery_affiliate_events','cron_job_runs']) as t(name)
where to_regclass('public.' || t.name) is null;
```

To apply only the missing migrations, find the first migration whose tables are missing and run it and every file after it, in order. Every file from `00014` onward is written so it can be run again safely. So for the monetization case, run `00033` to `00039`:

```bash
for f in $(ls supabase/migrations/0003[3-9]*.sql | sort); do
  echo "== $f"
  psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$f" || break
done
```

Files `00001` to `00013` are not safe to run twice. If tables from those files are missing, start from a fresh project instead.

### Web: Supabase Auth settings

The app signs in with email and password only (`signInWithPassword` and `signUp`). You do not need to turn on any OAuth login provider. Google, Microsoft and Kroger are separate optional integrations, not login methods.

In Authentication > URL Configuration:

- Site URL: your production address, for example `https://YOUR-APP.vercel.app`, or your custom domain. The sign-up call does not set its own redirect, so confirmation emails use the Site URL.
- Redirect URLs: add `https://YOUR-APP.vercel.app/**` and, for local work, `http://localhost:3000/**`.

If the Site URL is still `http://localhost:3000`, confirmation links point at localhost and logins can loop or fail.

In the Auth providers settings:

- Make sure the Email provider is on and that new sign-ups are allowed.
- "Confirm email" decides if people must click a link before their first login. The app tells new users "Check your email to confirm your account." The built-in Supabase email sender has a very low hourly limit. For more than a few users, set up your own SMTP server in the dashboard. For a private family install you can turn Confirm email off.

### Web: scheduled jobs (pg_cron)

The three background jobs (`/api/cron/notifications`, `/api/cron/task-digest` and `/api/cron/calendar-sync`) do not run on Vercel. Migration `00039` schedules them inside Supabase with `pg_cron` and `pg_net`. Notifications and the task digest run every 5 minutes (migration `00043` slowed notifications from every minute), and calendar sync every 15 minutes. Event reminders are sent up to 6 minutes before their stated time and never after it. Both extensions ship with Supabase. The migration enables them if it can.

The migration holds no secrets. After it runs, store two values in Supabase Vault once, in the SQL editor. The second must equal `CRON_SECRET` in Vercel. Use the production address of your app, not a preview address (see [Web: deploy on Vercel](#web-deploy-on-vercel)):

```sql
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM vault.secrets WHERE name = 'skylite_cron_base_url';
  IF v_id IS NULL THEN
    PERFORM vault.create_secret('https://YOUR-APP.vercel.app', 'skylite_cron_base_url', 'Origin the pg_cron jobs call.');
  ELSE
    PERFORM vault.update_secret(v_id, 'https://YOUR-APP.vercel.app');
  END IF;

  SELECT id INTO v_id FROM vault.secrets WHERE name = 'skylite_cron_secret';
  IF v_id IS NULL THEN
    PERFORM vault.create_secret('YOUR-CRON-SECRET', 'skylite_cron_secret', 'Must equal CRON_SECRET in Vercel.');
  ELSE
    PERFORM vault.update_secret(v_id, 'YOUR-CRON-SECRET');
  END IF;
END
$$;
```

Check the jobs (healthy means `failures_24h = 0`):

```sql
SELECT * FROM public.cron_job_health;
```

Without this step the jobs fail quietly. Reminders, the task digest and calendar sync do not run. The core app still works. More detail is in [`supabase/migrations/README.md`](supabase/migrations/README.md), section "Scheduled jobs (00039)".

### Web: storage buckets and Edge Functions

- Storage: migration `00015` creates the `media` and `imports` buckets, and `00016` makes `media` private. You do not need to create buckets by hand.
- Edge Functions: the web app does not call any. The functions in `supabase/functions` are not needed to run the web app, and you do not need to deploy them or set their secrets.

### Web: environment variables

Set these in Vercel (and in a `.env` file at the repo root for local work; start from [`.env.example`](.env.example)). Names marked "Public" start with `NEXT_PUBLIC_`. Next.js bakes those into the browser build, so you must redeploy after changing one. Everything else is server only. Never put a secret in a `NEXT_PUBLIC_` variable.

Required for a working app:

| Variable | Public or server | What breaks without it | Where to get it |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Nothing can reach the database. Login and every page fail. | Supabase, Project Settings > API Keys (project URL), for example `https://YOUR-PROJECT.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | The login page shows "Invalid API key". | Supabase, Project Settings > API Keys: the publishable key (`sb_publishable_...`) or the legacy `anon` key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server | Creating a household during onboarding, AI usage metering and invites fail. | Supabase, Project Settings > API Keys: the secret key (`sb_secret_...`) or the legacy `service_role` key |
| `NEXT_PUBLIC_APP_URL` | Public | Invite links point at `http://localhost:3000`. OAuth redirects and Stripe return URLs break. | Your production address with no trailing slash, for example `https://YOUR-APP.vercel.app` |
| `ENCRYPTION_KEY` | Server | The parental lock, and every Google, Outlook and Kroger connection, stop working with "ENCRYPTION_KEY environment variable is not set". | Make one: `openssl rand -hex 32` (64 hex characters) |
| `METERING_HEALTH_ALLOWED_USER_IDS` | Server | Optional. Nothing breaks without it. When set to a comma-separated list of user ids, only those users can open `/api/health/metering`. Set it on a hosted deployment shared by many households; leave it unset for a single household. | Supabase, Authentication > Users (the user id column) |
| `CRON_SECRET` | Server | Every `/api/cron/*` route refuses to run, so reminders and syncs stop. | Make one: `openssl rand -hex 32`. Store the same value in Supabase Vault (see scheduled jobs above). |
| `ANTHROPIC_API_KEY` | Server | Every AI feature fails with "ANTHROPIC_API_KEY not configured". Not needed if you set `AI_PROVIDER=openai-compatible`. | [console.anthropic.com](https://console.anthropic.com), API Keys |

AI provider settings. The code supports two providers: `anthropic` (the default) and `openai-compatible` (Ollama, llama.cpp, LM Studio, vLLM). Any other `AI_PROVIDER` value throws an error. If you leave `AI_PROVIDER` unset, only `ANTHROPIC_API_KEY` matters. A hosted Vercel app cannot reach a model on your own laptop at `localhost`. The `openai-compatible` option needs a runtime that is reachable from the internet. See [`docs/local-inference.md`](docs/local-inference.md).

| Variable | Public or server | Notes |
|---|---|---|
| `AI_PROVIDER` | Server | Optional. `anthropic` or `openai-compatible`. |
| `AI_BASE_URL` | Server | Required when `AI_PROVIDER=openai-compatible`. Include the `/v1` suffix. |
| `AI_MODEL` | Server | Required when `AI_PROVIDER=openai-compatible`. The model name as the runtime calls it. |
| `AI_API_KEY` | Server | Optional. Only if your runtime needs a key. |
| `AI_JSON_MODE` | Server | Optional. `json_schema` (default), `json_object` or `off`. |
| `AI_TIMEOUT_MS` | Server | Optional. Request timeout in milliseconds. Default 300000. |
| `AI_TEMPERATURE` | Server | Optional. Passed to the runtime unchanged. |

Optional features. Leave these out and the matching feature is simply off or uses a stand-in:

| Variable | Public or server | What it enables | Where to get it |
|---|---|---|---|
| `OPENWEATHERMAP_API_KEY` | Server | Real weather. Without it the app shows made-up sample weather. | [openweathermap.org](https://openweathermap.org/api) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Server | Google Calendar sync, Google Drive import and Google Photos | Google Cloud Console, OAuth client |
| `GOOGLE_WEBHOOK_SECRET` | Server | Google Calendar change notifications. Without it they are ignored. | Make one: `openssl rand -hex 32` |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | Server | Outlook calendar sync | Microsoft Entra app registration |
| `KROGER_CLIENT_ID`, `KROGER_CLIENT_SECRET` | Server | Kroger grocery connection | Kroger developer portal |
| `KROGER_BROKER_CLIENT_ID`, `KROGER_BROKER_CLIENT_SECRET` | Server, Production only | The iPad app's Sign in with Kroger token server. Must be a separate Kroger app from the one above. Without them the route answers 503. | Kroger developer portal; see `docs/specs/kroger-token-broker.md` |
| `ALEXA_SKILL_ID` | Server, Production only | Groceries, dinner and chores with Alexa for the iPad app. Needs migration `00046` and `ENCRYPTION_KEY`. Without it both routes under `/api/alexa` answer 503. | Your own skill in the Alexa developer console; all steps are in `docs/specs/smart-home.md`, section 13 |
| `IMPORT_WEBHOOK_SECRET` | Server | The inbound email import webhook | Make one: `openssl rand -hex 32` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Public (first), server (other two) | Web push notifications. `VAPID_SUBJECT` is a `mailto:` address or a site URL. | `npx web-push generate-vapid-keys` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Server | Paid plans. Without the webhook secret the Stripe webhook answers 500 and does nothing. | Stripe dashboard |
| `STRIPE_PRICE_PLUS_MONTHLY`, `STRIPE_PRICE_PLUS_YEARLY`, `STRIPE_PRICE_PRO_MONTHLY`, `STRIPE_PRICE_PRO_YEARLY` | Server | Price ids (`price_...`) for the four paid plans | Stripe dashboard, Products |

Without Stripe, every household stays on the Free plan. The Free plan has small monthly limits (3 AI recipes, 3 AI meal plans, 5 magic imports, 10 grocery calls, 5 members, 30 photos). The numbers are in [`apps/web/src/lib/billing/tiers.ts`](apps/web/src/lib/billing/tiers.ts).

Do not set `E2E_TEST_MODE`. It turns off authentication. The test runner sets it on its own. `VERCEL`, `NODE_ENV`, `CI` and `TZ` are set by the platform or the tools. You do not set them.

### Web: deploy on Vercel

1. In Vercel choose Add New > Project and import your fork.
2. Leave the Root Directory as the repo root (`.`). Do not set it to `apps/web`. The root `package.json` runs `cd apps/web && next build`, and `apps/web/next.config.ts` writes the build output to the repo root when it runs on Vercel (`distDir: '../../.next'`). This is how the maintainer's project is set up (see [`supabase/migrations/README.md`](supabase/migrations/README.md)). The framework preset is Next.js. The repo uses pnpm (`pnpm-lock.yaml`, `packageManager` in `package.json`), and Vercel installs with it.
3. Set the Node.js version to 22.x in Project Settings > General. The repo asks for Node 22 in `.nvmrc`. There is no `engines` field, and Vercel does not read `.nvmrc` by itself.
4. Add the environment variables from the tables above. At minimum add the seven required ones. Add them for Production, and for Preview if you use preview deployments.
5. Click Deploy.
6. After the first deploy, set `NEXT_PUBLIC_APP_URL` and the Supabase Site URL to the real production address, then redeploy.
7. Redeploy after you change any `NEXT_PUBLIC_` variable. They are baked in at build time. Changing them in the dashboard does nothing until a new build runs. Use Deployments > the three dots > Redeploy.

Things to know:

- Deployment Protection: preview addresses such as `your-project-abc123.vercel.app` can require a Vercel login. Visitors who are not on your Vercel team see a login page, not your app. Share the production domain instead, or turn protection off in Project Settings > Deployment Protection. The scheduled jobs also need an address that answers without a Vercel login.
- Custom domain: optional. Add it under Project Settings > Domains. Then update `NEXT_PUBLIC_APP_URL`, the Supabase Site URL and redirect URLs, and the `skylite_cron_base_url` vault value, and redeploy.
- Free tiers: Vercel Hobby is for personal, non-commercial use. A Supabase Free project is paused after about a week of inactivity. A paused project makes the app fail until you restore it in the Supabase dashboard. Restoring a project is when missing tables can show up, so run the table check above afterwards.

### Web: first run

1. Open your site and choose Sign up. Enter a name, an email and a password. If Confirm email is on, click the link in the email, then log in.
2. The onboarding wizard creates your household and your admin member.
3. To add people, open Household > Members and choose Invite by Email. The app does not send an email. It shows an invite link with a Copy button. Send that link yourself. The link uses `NEXT_PUBLIC_APP_URL`, so check that it is set.

### Web: wall display and kiosk tips

- Add to Home Screen on the iPad: open your site in Safari, tap Share, then Add to Home Screen. The web manifest sets `display: standalone`, so the app opens full screen without browser bars. It starts at `/calendar`.
- Guided Access locks the iPad to one app. Turn it on in Settings > Accessibility > Guided Access. Open the Home Screen app, then triple-click the side button (or the Home button) to start it.
- Wall display pairing: open the Devices page in a logged-in browser to get a pairing code, then open `/pair` on the wall display and enter it. A paired device can view only the calendar, tasks and lists, and needs no login.
- Screensaver: set it in Household > Settings > Screensaver (idle timeout, cycle interval, transition style). The screensaver does not yet start after the configured timeout on the web. That is tracked in [issue #132](https://github.com/KurtLehnardt/skylite/issues/132).
- Also keep the iPad awake: Settings > Display & Brightness > Auto-Lock > Never, and keep it on power.

### Web: troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| "Invalid API key" on the login page | `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel is stale or wrong, for example a key from a deleted or older project | Copy the publishable key (`sb_publishable_...`) or the legacy `anon` key from the Legacy API Keys tab. Put it in Vercel. Redeploy. |
| "Usage metering is not set up on this server..." or "Usage tracking is temporarily unavailable. Please try again in a moment." on any AI feature | The metering tables are missing (`usage_counters`, `usage_events` and others from `00033` on), or `SUPABASE_SERVICE_ROLE_KEY` is missing or wrong. It is not caused by the AI key. | Run the table check above. Apply the missing migrations. Check `SUPABASE_SERVICE_ROLE_KEY`. A household admin can open `/api/health/metering` (and sees a banner on Household Settings) to see which part is missing. The server log carries a `[usage]` line naming the cause. |
| Login redirects back to the login page, or loops | Supabase Auth Site URL or Redirect URLs do not match your Vercel domain, or the Supabase URL and key belong to different projects | Set both in Authentication > URL Configuration. Check that both Supabase values come from the same project. |
| Confirmation email link goes to localhost | Site URL is still `http://localhost:3000` | Change the Site URL, then sign up again or resend the email. |
| "ANTHROPIC_API_KEY not configured" when generating a recipe or meal plan | `ANTHROPIC_API_KEY` is not set in Vercel (and `AI_PROVIDER` is not `openai-compatible`) | Add the key. Redeploy. |
| AI generation fails with an authentication error from the provider | The key is invalid, revoked, or the account has no credit | Create a new key in the Anthropic console and update `ANTHROPIC_API_KEY`. |
| `AI_PROVIDER must be "anthropic" or "openai-compatible"` | Typo in `AI_PROVIDER` | Fix the value or remove the variable. |
| "ENCRYPTION_KEY environment variable is not set" or "ENCRYPTION_KEY must be a 64-character hex string (32 bytes)" | Missing or wrong-length key | `openssl rand -hex 32`, set it, redeploy. |
| Onboarding or invites fail | `SUPABASE_SERVICE_ROLE_KEY` missing or from another project | Fix the key. Redeploy. |
| Reminders and calendar sync never run | Vault values not set, `CRON_SECRET` does not match, or the base URL is a protected preview address | Redo the vault step. Run `select * from public.cron_job_health;`. |
| Visitors see a Vercel login page | Deployment Protection on a preview address | Share the production domain, or turn protection off. |
| App stopped working after weeks of no use | Supabase Free paused the project | Restore the project in the Supabase dashboard. Run the table check. |
| Vercel build fails | Wrong Node version, or the Root Directory is not the repo root | Set Node.js to 22.x. Set Root Directory to `.`. Read the first error in the build log. |

### Web: security notes

Never commit keys or `.env` files. The repo ignores `.env*` files except `.env.example`. Keep it that way.

The Supabase secret key (service role key) bypasses all database access rules. Use it only on the server, in the `SUPABASE_SERVICE_ROLE_KEY` variable. Never put it in a `NEXT_PUBLIC_` variable, in client code or in a screenshot. The publishable (anon) key is meant to be public.

If a secret key was exposed, rotate it right away. In the Supabase dashboard, create a new secret key under Project Settings > API Keys and delete the old one (for the legacy keys, rotate the JWT secret). Then update `SUPABASE_SERVICE_ROLE_KEY` in Vercel and redeploy. Do the same for any exposed AI, Stripe or OAuth key in that provider's dashboard. If you change `CRON_SECRET`, update the vault value too.

### Web: self-hosting the Kroger token server

This applies only if you set `KROGER_BROKER_CLIENT_ID` and `KROGER_BROKER_CLIENT_SECRET` and run the web app somewhere other than Vercel (for example `next start` on your own server). The details are in [`docs/specs/kroger-token-broker.md`](docs/specs/kroger-token-broker.md).

- Off Vercel, the token route (`/api/grocery/kroger/token`) trusts no forwarding header. A client can send any `x-real-ip` or `x-forwarded-for` it likes, so the route ignores them, and every request shares one rate limit key. The limit of 10 requests a minute and 60 an hour is then a limit for all your users together, and one caller can use it up for everyone. Each log line says `"key":"shared"` when this happens.
- This is so even behind a proxy that sets the real address, such as `x-real-ip` from nginx's real IP module or `CF-Connecting-IP` from Cloudflare. The route does not read those headers off Vercel, because a client that reaches your server without going through the proxy could set them itself.
- For per-client limits, rate-limit the path in the proxy instead (for example a Cloudflare rate limiting rule, or nginx `limit_req`), and make sure the server can be reached only through the proxy.
- Do not set `VERCEL=1` yourself to make the route use `x-real-ip`. The route would then trust a header any client can send, unless your proxy always overwrites it, and without `VERCEL_ENV=production` the route answers 503.

## Security checks

Three checks guard the supply chain and the code. They run on GitHub Actions, and none of them needs a secret.

- Aikido safe-chain runs inside the shared setup action (`.github/actions/setup`), right before `pnpm install` in every CI job. Every package that is downloaded is checked: it blocks packages that are known malware and package versions published less than 48 hours ago. Packages restored from the CI cache are not downloaded, so they are not checked again. A weekly job (`.github/workflows/safe-chain-cold-install.yml`) installs the whole lockfile into an empty store to cover them. The installer is pinned to release 1.5.32, and its SHA-256 checksum is verified before it runs. After the install step, CI checks that `pnpm` resolves to the safe-chain shim, and the Guardrails job checks that a known-malware test package is blocked.
- CodeQL (`.github/workflows/codeql.yml`) scans the JavaScript and TypeScript code with the `security-extended` queries. It runs on every pull request, on every push to `main`, and once a week. Findings appear under Security, Code scanning on GitHub.
- Dependency review (`.github/workflows/dependency-review.yml`) runs on pull requests. It fails the pull request if a dependency it adds or updates has a known vulnerability of high severity or worse.

To use safe-chain on your own machine, download the pinned installer, check its checksum, run it, and then restart your shell so the new `pnpm`, `npm` and `npx` wrappers load.

```sh
curl -fsSL https://github.com/AikidoSec/safe-chain/releases/download/1.5.32/install-safe-chain.sh -o /tmp/install-safe-chain.sh \
  && echo "9da16bee83aa9210d96f6dd3f85e7580ff1315ac2445c74a0839b2b8fe56ba29  /tmp/install-safe-chain.sh" | sha256sum -c - \
  && sh /tmp/install-safe-chain.sh \
  && rm /tmp/install-safe-chain.sh
```

If safe-chain blocks a version that is less than 48 hours old, the install fails with a message such as `Forbidden - blocked by safe-chain direct download minimum package age (package@version)`. The simplest fix is to wait until the version is 48 hours old, or to pin the previous version. If you must use the new version, for example for a security fix, add the package to the exclusion list in a `.aikido` file at the repository root, and explain why in the pull request:

```yaml
safe-chain:
  npm:
    minimumPackageAgeExclusions:
      - "package-name"
```

On your own machine you can set the `SAFE_CHAIN_MINIMUM_PACKAGE_AGE_EXCLUSIONS` environment variable instead. Do not use it to switch the check off for everything.

On macOS, `sha256sum` may be missing. Use `shasum -a 256 -c -` in its place. After you restart the shell, run `pnpm install` as usual, and safe-chain checks it.

## Privacy policy

The privacy policy is [`PRIVACY.md`](PRIVACY.md). It was written from the source code. Part 1 covers the iPhone and iPad app (local data only, no account, no analytics). Part 2 covers the web app (Supabase and Vercel), which is a different product. A mirror for hosting is at [`docs/privacy-policy.md`](docs/privacy-policy.md). Change one, change both. The About screen in the app links to the policy on GitHub.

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

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
