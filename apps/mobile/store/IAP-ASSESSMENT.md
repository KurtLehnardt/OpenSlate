# Apple IAP risk assessment and decision for the OpenSlate monetization layer

> ## Decision: iOS v1 ships with no premium gating and no purchase surface
>
> **Status: decided.** This is Option D in section 3. The iOS app carries no
> paywall, no tier check, no entitlement read, no price, no upgrade prompt and
> no link-out. Households that subscribe on the web receive their benefits on
> the web. Guideline 3.1.3(f), companion app.
>
> Explicitly **not** Option E — reading the web entitlement to unlock premium
> UI with no purchase surface. That is the one path that is both a 3.1.1
> violation on the text and demonstrably rejected in practice, and it is the
> pattern the app must keep not having.
>
> The reasoning is in section 5. The conditions that would reopen this are in
> "What would reopen this decision".

A monetization layer built on Stripe is being developed concurrently
(`docs/monetization-plan.md`); this document sets out what App Store Review
Guideline 3.1.1 permits, what it costs to comply, and what each option would
take. The analysis below is kept in full, because the decision is only as
durable as the conditions it was made under.

Researched against live sources in **September 2026**. This area moved
substantially in 2025–26 and most published guidance — including a lot of the
first page of search results — describes the January 2024 rules and is now
wrong. Sources are cited inline; anything unconfirmed is marked UNVERIFIED.

Not legal advice.

---

## 1. Where OpenSlate actually stands today

| Fact | Evidence |
|---|---|
| The mobile app contains **no monetization code at all** — no paywall, no tier check, no `is_premium` read, no IAP library, no Stripe | Grep for `is_premium`, `isPremium`, `entitlement`, `premium`, `paywall`, `tier`, `upgrade`, `purchase`, `RevenueCat`, `StoreKit`, `react-native-iap`, `expo-in-app-purchases` across `apps/mobile/**/*.{ts,tsx}` returns **zero** matches; no dependency in `package.json` is an IAP or billing SDK. Re-verified when this decision was recorded. |
| `households.is_premium` exists but is read only by **web photo upload** | `supabase/migrations/00029_premium_tier.sql`; consumed in `apps/web` only |
| In-app purchases are an explicit **v1 non-goal** | `docs/mobile-roadmap.md` lists "In-app purchases or subscription billing" under non-goals |
| Planned pricing | OpenSlate+ **$7.99/mo or $69.99/yr**; Family Pro $14.99/mo or $129.99/yr (`docs/monetization-plan.md` §2) |

**This matters more than any of the legal analysis below.** Today the iOS app
is fully compliant because there is nothing to gate. The risk only appears the
moment a premium tier becomes visible on the phone — which is precisely why
the decision above is a decision about what *not* to build, and why it has to
be re-checked whenever a premium surface is proposed for mobile.

### And most of the paid value is not on the phone

Working through the planned tier table against what the mobile app can actually
do:

| Planned premium feature | Lives where |
|---|---|
| Unlimited calendar sync (fair use) | **Web** — the app has no sync setup UI |
| Magic Import quota | **Web** |
| Grocery integrations (Kroger, Walmart, Instacart) | **Web** |
| Photo storage quota | **Web** |
| Screensaver themes, display layouts | **Web / wall display** |
| AI meal plans | **Web** |
| **AI recipe generation quota** | **Mobile** (`app/recipe/generate.tsx`) and web |
| **Recurring task limit** | Mobile and web |
| **Advanced rewards (allowance tracking, charts)** | Neither yet — not built |
| **Member count limit** | Mobile and web |
| Priority notifications, digest scheduling | Mobile and web |
| Support tier | Neither |

Roughly **three** of the twelve differentiators are things a user would hit on
a phone, and one of those is not built. That changes the economics of this
decision considerably, and it is the single most important input to it.

---

## 2. What Guideline 3.1.1 says, and what the 2025–26 rulings did and did not change

### 3.1.1 itself is unchanged

> "If you want to unlock features or functionality within your app, (by way of
> example: **subscriptions**, in-game currencies, game levels, access to
> premium content, or unlocking a full version), **you must use in-app
> purchase**. Apps may not use their own mechanisms to unlock content or
> functionality, such as license keys…"
>
> — [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)

This sentence was **not amended** in 2025 or 2026. A server-side entitlement
flag set by a Stripe subscription is "your own mechanism".

### What the US injunction actually changed

This is the distinction everything else turns on: **the US relief is about
steering and linking, not about whether IAP is required to unlock features.**

| Date | Event |
|---|---|
| 30 Apr 2025 | Judge Gonzalez Rogers holds Apple in civil contempt (*Epic III*), enjoining the 27%/12% link-out commission, the "scare screen", link-style restrictions, category exclusions, and the ban on dynamic links |
| 1 May 2025 | Apple revises Guidelines 3.1.1, 3.1.1(a), 3.1.3, 3.1.3(a) for the US storefront ([Apple Developer News](https://developer.apple.com/news/?id=9txfddzf)) |
| 11 Dec 2025 | Ninth Circuit **affirms the contempt finding**, refuses to vacate the injunction, but **reverses the blanket commission ban** as an abuse of discretion — Apple may charge a "non-prohibitive" fee to be set on remand ([CA9 No. 25-2935](https://cdn.ca9.uscourts.gov/datastore/opinions/2025/12/11/25-2935.pdf)) |
| 30 Jun 2026 | SCOTUS grants cert on **one narrow question** — whether civil contempt can rest on an injunction's implied purpose where its text is silent ([IPWatchdog](https://ipwatchdog.com/2026/06/30/high-court-grants-cert-in-apples-challenge-to-ninth-circuit-contempt-ruling-in-app-store-dispute/)) |
| Aug 2026 | Apple's further stay application **denied**; the injunction runs on its ordinary schedule ([MacObserver](https://www.macobserver.com/news/supreme-court-denied-apple-stay-request-epic-case-august/)) |
| Aug–Sep 2026 | Apple proposes 15% / 10% / 5% on remand; Epic holds out for 0%; **no rate set, none published** ([MacObserver, 13 Sep 2026](https://www.macobserver.com/news/app-store-link-out-commission-rate-not-set-us/)) |

Current guideline text, verbatim:

> "**These entitlements are not required for developers to include buttons,
> external links, or other calls to action in their United States storefront
> apps.**" — 3.1.1(a)
>
> "…**except for apps on the United States storefront**, where this prohibition
> does not apply…" — 3.1.3 preamble

**So, in the US, today:** you may put a button in your app that opens your
Stripe checkout, with a dynamic deep link carrying the logged-in user, styled
however you like, and Apple currently takes **0%** of it. Three limits survive:
your call-to-action may not be more prominent than Apple's own where both
appear on the same screen; link language must meet Apple's general content
standards; and a neutral system notice about leaving for a third-party site is
permitted.

**Three caveats that are easy to miss:**

1. **This does not exempt you from 3.1.1.** Link-out freedom and the
   must-use-IAP rule are separate. Linking out is something you may do *in
   addition to* offering IAP, not *instead of* it.
2. **US storefront only.** Every other storefront except the EU still bans
   in-app calls to action to outside purchasing. A single global binary showing
   a Stripe link violates 3.1.1(a) everywhere else, so any link must be gated
   on the StoreKit storefront country.
3. **The 0% is temporary and unresolved.** The Ninth Circuit reversed the
   commission ban; a rate will very likely return. Apple proposed 15/10/5 in
   August 2026. Build any link-out so that a commission calculation and
   reporting obligation can be switched on later.

### Do any 3.1.3 exceptions save a family organizer?

| Exception | Applies? | Why |
|---|---|---|
| **3.1.3(a) Reader Apps** | **No** | The list is exhaustive: "specifically: magazines, newspapers, books, audio, music, and video". A calendar is none of those. |
| **3.1.3(b) Multiplatform Services** | **No, on its own** | It permits honouring a web purchase "**provided those items are also available as in-app purchases within the app**". It is a permission to *also* honour, not an exemption from IAP. |
| **3.1.3(c) Enterprise Services** | **No — and pointedly so** | It expressly excludes "**Consumer, single user, or family sales**", which "must use in-app purchase". A family organizer is named in the exclusion. |
| **3.1.3(f) Free Stand-alone Apps** | **Possibly — the only candidate** | "Free apps acting as a stand-alone companion to a paid web based tool… do not need to use in-app purchase, **provided there is no purchasing inside the app, or calls to action for purchase outside of the app**." |

### The practical rejection risk, with evidence

The pattern that gets rejected is precise: *an app that unlocks premium
capability based on a subscription that cannot be bought inside the app.*

- [Apple Developer Forums thread 811018](https://developer.apple.com/forums/thread/811018)
  (Dec 2025): a B2B SaaS app with login only, no IAP, no sign-up, no pricing
  screen, and no external checkout link was still rejected under 3.1.1 —
  *"Your app accesses digital content purchased outside the app, and that
  content is not available through in-app purchase."* The developer cited
  3.1.3(b) and named competitors shipping the same model; the thread is
  unresolved.
- The [HEY Calendar rejection](https://www.linkedin.com/posts/david-heinemeier-hansson-374b18221_apple-rejects-the-hey-calendar-from-their-activity-7149135394389790720-5ha3)
  (Jan 2024) shows that even a pure sign-in companion can draw a rejection.

Enforcement is inconsistent — plenty of apps ship the "reads a web entitlement"
model unmolested — but inconsistent enforcement is a bad thing to depend on
when the downside is a blocked release.

---

## 3. The options

### A — StoreKit IAP via RevenueCat

Ship a real in-app subscription. `react-native-purchases` is RevenueCat's
React Native SDK, with an
[officially documented Expo path](https://www.revenuecat.com/docs/getting-started/installation/expo)
(`npx expo install expo-dev-client react-native-purchases react-native-purchases-ui`).
Requires a development build — it does not work in Expo Go, which is already
true of this app's push notifications.

- **Effort:** ~2–4 days. Product setup in both consoles, a paywall screen, a
  RevenueCat webhook writing entitlements into Supabase, sandbox testing.
- **Cost:** Apple's commission, plus **RevenueCat free below $2,500 monthly
  tracked revenue, then 1% of MTR** ([pricing](https://www.revenuecat.com/pricing/)).
- **Compliance:** fully compliant, in every storefront.

### B — StoreKit IAP direct, via `expo-iap`

`expo-in-app-purchases` is dead (unmaintained, dropped from Expo's docs) and
`react-native-iap` is deprecated in favour of **`expo-iap`**, which is active
and is one of the two libraries
[Expo now recommends](https://docs.expo.dev/guides/in-app-purchases/).

- **Effort:** ~1.5–3 weeks. Everything in option A, plus your own JWS/receipt
  verification endpoint, App Store Server Notifications V2 and Play RTDN
  handlers, and a renewal/grace/billing-retry/refund state machine.
- **Cost:** Apple's commission only.
- **Compliance:** identical to A.

### C — A US-storefront link-out to Stripe, *in addition to* IAP

- **Effort:** +1–2 days on top of A or B — a storefront check
  (`Storefront.current.countryCode == "USA"`), a dynamic deep link carrying the
  logged-in user, parity-compliant styling, and a remote kill switch.
- **Cost:** 0% to Apple **today**; unknown after the remand.
- **Compliance:** permitted in the US; must be invisible everywhere else.

### D — No premium gating on iOS at all

The iOS app stays a free companion: no paywall, no tier limits, no pricing, no
upgrade prompt, no link. Users who subscribe on the web get their benefits on
the web. 3.1.3(f).

- **Effort:** ~0–2 days — a build-time or remote flag suppressing premium
  surfaces on iOS.
- **Cost:** $0 to Apple. You forgo iOS-originated conversions.
- **Compliance:** the intended reading of 3.1.3(f). Moderate residual risk,
  since reviewers have rejected companion apps before.

### E — Read the web entitlement and unlock premium UI, with no purchase surface

- **Effort:** none beyond what the monetization layer already does.
- **Cost:** $0 to Apple.
- **Compliance:** **this is the option that gets rejected.** It is exactly the
  811018 pattern, and it is a 3.1.1 violation on the text. Widely shipped,
  frequently survives, and one reviewer away from blocking a release.

### What it actually costs, per subscriber, at the planned $7.99/mo

| Path | Apple/Google take | Processor | You keep | vs Stripe-direct |
|---|---|---|---|---|
| Stripe on the web | — | ~$0.53 (2.9% + $0.30) | **$7.46** | — |
| IAP, Small Business Program (15%) | $1.20 | — | **$6.79** | −$0.67/mo ≈ −$8/yr |
| IAP, standard (30%) | $2.40 | — | **$5.59** | −$1.87/mo ≈ −$22/yr |
| IAP + RevenueCat above $2.5k MTR | $1.20 + $0.08 | — | **$6.71** | −$0.75/mo ≈ −$9/yr |
| US link-out to Stripe (today) | $0 | ~$0.53 | **$7.46** | $0 |

The **Small Business Program** is 15% while total proceeds stay at or below
**$1,000,000/yr** ([Apple](https://developer.apple.com/app-store/small-business-program/)),
and auto-renewing subscriptions drop to 15% anyway after a subscriber completes
12 paid months. For a pre-revenue product the realistic rate is **15%**, not
30% — which makes IAP roughly **$8 per iOS subscriber per year** more expensive
than Stripe. At 1,000 iOS subscribers that is about $8,000/yr: real, but far
less than the engineering cost of getting this wrong.

---

## 4. Google Play is now materially looser, and should be decided separately

Play's policy still requires Play Billing for in-app digital goods, but the
Epic v. Google injunction (affirmed [CA9 24-6256](https://cdn.ca9.uscourts.gov/datastore/opinions/2025/07/31/24-6256.pdf), July 2025; SCOTUS declined to stay it) forced alternative
billing and in-app communication of alternatives for US Android developers, and
the fee structure changed on **30 June 2026**
([Android Developers Blog](https://android-developers.googleblog.com/2026/06/play-expanded-billing.html)):

- **Auto-renewing subscriptions: 10% service fee** on the first $1M annual
  earnings, **regardless of billing method**.
- **+5% billing fee only if you use Google Play Billing.** Alternative billing
  or an external web link → no billing fee.
- Developers may design their own choice screens.
- Rest of world, pending rollout: 15% flat on subscriptions, Play Billing
  required.

So on Android in the US/EEA/UK, a Stripe link-out costs **10%** and is
explicitly permitted. **Do not assume the two stores need the same answer.**

---

## 5. Decision and its reasoning

**Decided: iOS v1 ships with no premium gating and no purchase surface —
Option D.**

The reasoning, in the order it actually carries weight:

1. **There is almost nothing on the phone worth gating.** Of the twelve
   planned premium differentiators in section 1, only three are reachable from
   a phone at all, and two of those three are quota limits on features that
   mostly run on the web. The iOS conversion that 2–4 days of StoreKit work
   would buy is close to zero today.
2. **It is the cheapest compliant answer.** $0 to Apple, no SDK, no receipt
   validation, no restore-purchases flow, no second entitlement source of
   truth to keep in sync with Stripe. The alternative is a permanent
   engineering surface.
3. **It removes the rejection risk rather than managing it.** An app with
   nothing to gate cannot violate 3.1.1. Every other option trades a known
   engineering cost for a residual review risk.
4. **It is reversible.** Nothing about shipping ungated forecloses adding IAP
   later; the reverse is not true, since a shipped purchase surface is
   difficult to withdraw without disrupting existing subscribers.

**Accepted trade-off:** iOS-originated conversions are forgone entirely, and
Option D carries moderate residual risk of its own — reviewers have rejected
companion apps before. If review challenges the companion-app posture, the
answer is that the app sells nothing, mentions no price, and unlocks nothing
based on a subscription, which is the 3.1.3(f) reading.

**Ruled out, and to stay ruled out: Option E.** Reading the web entitlement to
unlock premium UI with no purchase surface is exactly the 811018 pattern and a
3.1.1 violation on the text. It is the one option that looks free and is not.

### What would reopen this decision

Any one of these is a trigger to re-read this document, not to quietly add a
paywall:

| Trigger | Response |
|---|---|
| A premium differentiator becomes genuinely mobile-first — mobile AI recipe generation converting, or advanced rewards shipping on the phone | Re-run the section 3 comparison; the "nothing to gate" premise has expired |
| iOS-originated demand shows up as measurable intent (support requests, web signups attributed to mobile) | Move to **A + C**: RevenueCat for the StoreKit purchase 3.1.1 requires, plus a US-storefront-gated Stripe link-out — never to E |
| App Review rejects the build on companion-app grounds | Escalate on 3.1.3(f); fall back to A if the rejection stands |
| Anyone proposes reading `is_premium`, an entitlement, or a tier in `apps/mobile` | Stop — that is Option E arriving by accident. It requires a purchase surface to be compliant |
| The remand sets a commission rate, or SCOTUS rules | Re-cost the table in section 3; the link-out's 0% is a litigation artefact |

### Still open, and deliberately separate

| Question | Who decides | When |
|---|---|---|
| ~~Does the iOS app show *any* premium surface in v1?~~ | ~~Product~~ | **Decided: no.** See above |
| Is there an Android-specific answer? | Product | Can wait; Play's rules are looser and its fees lower (section 4) |
| If IAP later: RevenueCat or direct? | Engineering | When a trigger above fires |
| Is a US link-out worth the storefront-gating complexity? | Product | After the remand sets a commission rate |

### Things to watch

- **The commission rate on remand.** 0% today is a litigation artefact, not a
  policy. Apple proposed 15/10/5 in August 2026; nothing is set.
- **SCOTUS.** Argument in the October 2026 term, decision expected 2027. The
  granted question is narrow (the contempt standard) and the Ninth Circuit
  refused to vacate the underlying 2021 injunction, so even an Apple win is
  unlikely to restore the pre-2024 anti-steering regime outright — but it is
  not nothing.
- **EU terms from 1 October 2026**: App Store + web link-out at 15% (10% for
  Small Business), a 5% Core Technology Commission replacing the per-install
  Core Technology Fee ([Apple Newsroom](https://www.apple.com/newsroom/2026/08/apple-announces-changes-for-apps-in-the-european-union/)).
  Only relevant if OpenSlate ships in the EU.

### UNVERIFIED

- Whether Apple's StoreKit `ExternalPurchaseLink` API and system disclosure
  sheet remain available or expected for US link-outs after the stay was
  denied — Apple has published no updated US implementation guidance.
- Whether the district court has issued any interim commission ruling on
  remand. None found; no date on any public docket reviewed.
- Whether `react-native-purchases` ships a formal Expo config plugin or relies
  on autolinking. RevenueCat's Expo doc describes `npx expo install` plus a
  dev client without naming a plugin.
