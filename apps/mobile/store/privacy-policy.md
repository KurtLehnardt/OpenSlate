# OpenSlate Privacy Policy (store submission copy)

The privacy policy text lives in one place: [`PRIVACY.md`](../../../PRIVACY.md) at the repository root. A byte-for-byte mirror is kept at [`docs/privacy-policy.md`](../../../docs/privacy-policy.md) for hosting (for example GitHub Pages). Do not copy the text into this file: three copies drift apart.

It was written from the source code, and every statement in it is listed with its evidence in the pull request that added it. Part 1 covers this app. Part 2 covers the separate web app in `apps/web`.

## URL to enter in App Store Connect

Public URL (works today, no hosting needed):

```
https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md
```

The same URL is the `PRIVACY_URL` constant in [`lib/constants.ts`](../lib/constants.ts), which the About screen opens. If the policy is later published on GitHub Pages, change that constant and the App Store Connect field together.

Support URL: `https://github.com/KurtLehnardt/OpenSlate/blob/main/docs/support.md` (the support page, [`docs/support.md`](../../../docs/support.md), which lists the contact methods). The policy's own contact is the GitHub issues page, because no email address is published.

## Before each submission

1. Re-read Part 1 of `PRIVACY.md` against the build you are submitting. Use the checklist at the bottom of `PRIVACY.md`.
2. Make sure `apps/mobile/store/data-safety.md` still matches `PRIVACY.md`.
3. Have the policy reviewed before the first store submission. It was prepared from the code and is not legal advice.
