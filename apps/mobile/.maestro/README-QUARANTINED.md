# Maestro suite: quarantined

This suite is out of date and is expected to fail.

Every flow in `flows/` starts from `flows/shared/login.yaml`, which signs in
through the email/password login screen. OpenSlate is now local-only: there
are no accounts, and the login, sign-up, invite and sign-out screens were
removed. On a fresh install the app opens the first-run onboarding wizard
(`app/onboarding/index.tsx`: household name and timezone, members, a Security
PIN note, optional notifications) and then the tab shell.

`flows/shared/login.yaml` now fails immediately with a clear message instead
of timing out on a screen that no longer exists. The flows themselves are
kept so they can be adapted.

To do (docs/test task):

- Replace `shared/login.yaml` with a `shared/onboarding.yaml` that launches
  with `clearState: true`, completes the wizard, and asserts the Calendar tab.
- Delete or rewrite `08_sign_out.yaml` and `shared/logout.yaml` (there is no
  sign-out any more), and drop `TEST_EMAIL` / `TEST_PASSWORD` from
  `.env.test.example` and `run-tests.sh`.
- Update `06_settings_navigation.yaml` for the new More tab (Switch profile;
  no Sign Out, Delete Account or Wall Display).
