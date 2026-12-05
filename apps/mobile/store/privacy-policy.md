# OpenSlate Privacy Policy

**Publish this at `https://skylite.app/privacy`.** Both stores require a
reachable privacy-policy URL in the listing, and Apple (Guideline 5.1.1(i)) and
Play both additionally require it to be linked from inside the app —
`app/settings/about.tsx` already links there, so the page must exist before the
first submission.

Every statement below was derived from the code, not from a template. If the
code changes, this changes. Where something could not be established from the
repository it is marked `[CONFIRM]` and **must be resolved by a human before
publishing** — an inaccurate privacy policy is worse than a missing one, and
"failing to identify the data you collect" is on Apple's published list of
common rejection causes.

Placeholders to fill in: `[LEGAL ENTITY]`, `[POSTAL ADDRESS]`,
`[GOVERNING JURISDICTION]`, `[EFFECTIVE DATE]`.

---

## Publishable text

> **OpenSlate Privacy Policy**
>
> Last updated: `[EFFECTIVE DATE]`
>
> OpenSlate is a shared calendar, chore, list, and meal-planning service for
> households, made up of a mobile app and a web dashboard that can also run on
> a wall-mounted display. This policy explains what we collect, why, and what
> you can do about it. It covers both the app and the website.
>
> OpenSlate is operated by `[LEGAL ENTITY]`, `[POSTAL ADDRESS]`.
>
> ### The short version
>
> - We collect the information you type into OpenSlate, and the account details
>   needed to sign you in.
> - **We do not run analytics, advertising, or tracking of any kind.** There is
>   no advertising identifier, no ad network, no third-party analytics SDK, and
>   no cross-app or cross-site tracking.
> - We do not sell your information, and we do not share it for advertising.
> - Everything you add is visible to the other members of your household, and
>   to nobody else.
>
> ### What we collect
>
> **Account information.** When you create an account we collect your email
> address and the name you give us. If you sign up with a password, that
> password is stored by our authentication provider as a salted hash and is
> never visible to us. If you sign in with Apple or Google, we receive your
> email address, your name if you choose to share it, and an identifier from
> that provider — we do not receive your password.
>
> **Household profile.** Your display name, your email address, the colour
> assigned to you in the calendar, and your role in the household (admin,
> member, or child).
>
> **What you put into OpenSlate.** Everything you and your household create:
> calendar events including their titles, notes, times, and any location text
> you type; chores and who completed them; rewards and reward requests; the
> items on your shopping and to-do lists; recipes and your weekly meal plan;
> your household's name, time zone, and any city or postcode you enter for
> weather. On the web dashboard, this also includes any photos or documents you
> upload.
>
> **Invitations.** When you invite someone to your household we store the email
> address you entered and a single-use invitation link.
>
> **Notification registration.** If you allow notifications, we store a push
> token issued by Apple or Google via Expo, and whether it belongs to an iOS or
> an Android device. This token lets us deliver a notification to that
> installation of the app. It is not an advertising identifier and it does not
> identify your device to anyone else. Revoking notification permission, or
> deleting the app, retires it.
>
> **Information stored on your device.** The app keeps a local copy of your
> recent calendar events, chores, and lists so it works without a connection,
> and it queues anything you create offline until it can be sent. Your sign-in
> session is stored in the iOS Keychain or the Android Keystore. All of this is
> removed when you delete the app.
>
> ### What we do not collect
>
> We want to be specific, because most apps in this category do collect these:
>
> - **No location from your device.** The app does not request location
>   permission and contains no location code. If your household has a weather
>   widget on the web dashboard, the city or postcode it uses is one somebody
>   typed into settings.
> - **No access to your device's camera, photo library, contacts, or calendar
>   app.** The mobile app requests none of these permissions.
> - **No phone number.**
> - **No analytics or usage tracking.** We do not measure which screens you
>   visit or what you tap.
> - **No crash or diagnostic reports sent to us.** Errors are logged to the
>   device console only.
> - **No advertising identifier (IDFA / Android Advertising ID), no ads, and no
>   tracking across other companies' apps or websites.**
>
> ### Who can see your information
>
> **Other members of your household.** OpenSlate is a shared product. Calendar
> events, chores, lists, meal plans, rewards, and member names and colours are
> visible to everyone in your household. Household administrators can
> additionally manage members and settings. Nothing is shared with any other
> household.
>
> **Service providers.** We use a small number of companies to run OpenSlate.
> They process information on our instructions and may not use it for their
> own purposes:
>
> | Provider | What it receives | Why |
> |---|---|---|
> | Supabase | All account and household information described above | Database, authentication, and file storage |
> | Expo (`exp.host`) | Your push token and the text of the notification | Delivering notifications to your device |
> | Apple, Google | Authentication exchange when you use Sign in with Apple or Google | Signing you in |
> | Anthropic | The cuisine, dietary preferences, ingredients, and serving count you enter when you ask OpenSlate to suggest a recipe | Generating the recipe |
> | Vercel | Web requests and server logs for the website | Hosting the web dashboard |
>
> If you connect an optional integration **on the web dashboard**, that
> provider is involved too, and only for what you connect:
>
> | Integration | What is exchanged |
> |---|---|
> | Google Calendar | Read and write access to the calendar you select, so events can sync in both directions |
> | Microsoft Outlook Calendar | The same, for an Outlook calendar |
> | Google Photos, Google Drive | Read-only access to the photos or files you pick, to display them on your wall screen |
> | Kroger | Product searches and the items you add to a Kroger cart, plus a store postcode you enter |
> | OpenWeatherMap | The city or postcode in your household settings |
>
> **None of these integrations exist in the mobile app.** They are set up and
> used on the web dashboard, and you can disconnect any of them there at any
> time. Access tokens for them are encrypted before they are stored.
>
> **Legal requests.** We will disclose information if we are legally required
> to, and we will tell you unless we are prohibited from doing so.
>
> ### Where your information is stored, and for how long
>
> OpenSlate's database and file storage are hosted in the United States
> `[CONFIRM: the Supabase project region — the previous project was in
> aws-0-us-west-2]`. We keep your household's content for as long as your
> household exists.
>
> ### Security
>
> All connections between the app, the website, and our servers use HTTPS.
> Sign-in sessions on your phone are held in the operating system's secure
> store — the iOS Keychain or the Android Keystore. Access to your household's
> data is enforced at the database level, so one household cannot read
> another's. Parental-lock PINs are stored as a bcrypt hash and are checked
> inside the database; the hash is never sent to any app. Tokens for connected
> Google, Microsoft, and Kroger accounts are encrypted before storage.
>
> No system is perfectly secure, and we do not claim otherwise.
>
> ### Children
>
> OpenSlate is designed for households, and households have children in them.
> Children usually appear in OpenSlate as a name and a colour created by a
> parent, with no account and no login of their own. A household
> administrator can also invite someone as a "child" member with their own
> sign-in; if you do that for a child under 13, you are acting as their parent
> or guardian and consenting on their behalf.
>
> OpenSlate is not directed to children under 13 and we do not knowingly collect
> personal information from a child under 13 without a parent or guardian
> setting up that account. If you believe a child's information has been
> provided to us without that, contact us at `[CONTACT EMAIL]` and we will
> remove it.
>
> ### Your choices
>
> **See and change your information.** Your name and colour are in the app
> under More → Profile. Household settings are under More → Household. Every
> event, chore, list item, recipe, and reward can be edited or deleted where
> you created it.
>
> **Turn off notifications.** In the app under More → Notifications, or in your
> device's system settings. Turning them off in system settings stops delivery
> immediately.
>
> **Delete your account.** In the app, go to **More → Delete Account** and
> confirm by typing DELETE. This permanently deletes your sign-in credentials
> and your notification registrations, and removes you from your household so
> that you can no longer see or be seen in it. You can also request deletion by
> emailing `[CONTACT EMAIL]`.
>
> Two things to understand about deletion:
>
> - **Content you created stays with the household.** Events you added,
>   chores you completed, and list items you wrote remain visible to the
>   household you were part of, because they belong to the shared household
>   rather than to you individually. Delete anything you do not want to leave
>   behind *before* you delete your account.
> - **To delete an entire household** and everything in it, the household
>   administrator should email `[CONTACT EMAIL]`.
>   `[CONFIRM: this must be a real, staffed process before this sentence is
>   published, or the self-serve equivalent must be built.]`
>
> **If you are in the EEA, the UK, or Switzerland**, you have rights to
> access, correct, delete, restrict, object to, and port your personal data,
> and to complain to your local supervisory authority. We rely on the
> performance of our contract with you to provide the service, and on your
> consent for optional integrations and notifications.
>
> **If you are in California**, you have the rights to know, delete, correct,
> and opt out of "sale" or "sharing" of personal information. **We do not sell
> or share personal information**, and we do not process it for cross-context
> behavioural advertising. Exercising these rights will never get you worse
> service.
>
> ### Changes
>
> If we change this policy we will update the date at the top and, for
> significant changes, tell you in the app. If we ever start collecting
> something materially new — analytics, for example — we will say so here
> before we start.
>
> ### Contact
>
> `[CONTACT EMAIL]` · `[LEGAL ENTITY]`, `[POSTAL ADDRESS]`
>
> This policy is governed by the laws of `[GOVERNING JURISDICTION]`.

---

## Items a human must resolve before this is published

| # | Item | Why it matters |
|---|---|---|
| 1 | `[LEGAL ENTITY]`, `[POSTAL ADDRESS]`, `[CONTACT EMAIL]`, `[GOVERNING JURISDICTION]`, `[EFFECTIVE DATE]` | A policy with unfilled placeholders is a broken policy, and Apple reads them. |
| 2 | **Google OAuth scopes granted to the mobile app** | `lib/auth/google.ts` calls `signInWithOAuth` with **no `scopes` option**, so the granted scopes are whatever the Supabase project's Google provider is configured with in the Supabase dashboard — a setting that is not in this repository. Check the Supabase console. The policy above assumes the default `openid email profile`; if Calendar or Drive scopes were ever added there, this section is wrong. |
| 3 | **Data residency** | The policy says United States. Confirm the region of whatever Supabase project replaces the deleted one. |
| 4 | **Household deletion process** | The policy promises one by email. Either staff it or remove the sentence. |
| 5 | **Whether email import is live** | `apps/web/src/app/api/import/email/route.ts` implies an inbound-email processor (a SendGrid Inbound Parse webhook or similar) that would receive **entire forwarded emails** and pass their text to Anthropic. No credential for it exists in the repo. If that feature is live, this policy must name that processor and say that forwarded email content is sent to Anthropic. |
| 6 | **Terms of service** | `app/settings/about.tsx` also links to `https://skylite.app/terms`, which does not exist either. Apple's "broken links" rejection applies to both. |
