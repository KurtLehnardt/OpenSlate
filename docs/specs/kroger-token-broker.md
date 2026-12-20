# Kroger: sign in with your Kroger account (token server)

Status: implemented, not deployed (no environment variable or secret is set anywhere). Issues: refs #90 (the spike that needs a real Kroger developer app), #264 (follow-ups from PR #263). Builds on [kroger-ipad.md](kroger-ipad.md), which describes the bring-your-own-credentials (BYO) Labs feature shipped in PR #261 and PR #263.

## Goal

A family with an iPad can connect OpenSlate to Kroger with nothing but their normal Kroger login. They do not register a developer app of their own. To make that possible, the OpenSlate project registers one Kroger app, and a minimal token server holds that app's client secret. The server does exactly two things: it trades a sign-in code for tokens, and it trades a refresh token for new tokens. Everything else (store search, product search, adding to the cart) still goes straight from the iPad to `api.kroger.com` with the user's own token. Shopping list contents never touch the token server.

The existing BYO mode stays, as "Advanced: use your own Kroger developer app".

Nothing in this change is deployed, and no environment variable or secret is set anywhere. The owner does that, following the steps at the end.

## Phase A: what Kroger's published docs and terms say

All pages were read on 2026-12-20. The developer portal renders in the browser, so the pages were read through a page reader rather than a raw download.

### A1. Is a hosted token exchange for a public app allowed?

Yes, as long as the secret stays on the server and the server does not become a general proxy for Kroger's APIs.

- Kroger's Customer authentication guide treats this as the normal case for an app that holds a secret: "If your application is a confidential client, continue to authenticate it with the authorization header shown above." The documented token request carries `Authorization: Basic {{base64(CLIENT_ID:CLIENT_SECRET)}}` for the code exchange. Source: https://developer.kroger.com/documentation/public/security/customer
- The same guide says native apps should use PKCE: "Use Authorization Code with PKCE when your application cannot securely store a client secret, such as a single-page application or native mobile app." It does not say the Basic header may then be left out, and every example still sends it. So whether a public client can trade a code with no secret is still the open question of the spike (#90). The owner setup below starts by trying exactly that, because if Kroger accepts it the token server is not needed at all.
- Terms 4b.1: "Developer credentials (such as passwords, keys, and client IDs) are intended to be used by you and identify your API Client. You will keep your credentials confidential ... Developer credentials may not be embedded in open source projects." Source: https://developer.kroger.com/terms. Consequences for the design:
  - The client secret is read only from the server's environment (`KROGER_CLIENT_SECRET`). It is never in the repository, in the app or in a log.
  - The client id is not in the repository either. The app reads it at build time from `EXPO_PUBLIC_KROGER_CLIENT_ID`, which is set in EAS and in a local `.env` (gitignored), never committed. It is still inside the shipped app binary, and it is visible in the sign-in address, as it is for every OAuth app. The terms list client ids among credentials, so the owner should ask Kroger (developer.kroger.com, Contact us) to confirm that a client id in a distributed app binary, with the secret held on a server, is acceptable. This is in the owner steps.
- Terms 4a.1: "Sublicense an API for use by a third party. Consequently, you will not create an API Client that functions substantially the same as the APIs and offer it for use by third parties." The token server is not a copy of Kroger's APIs: it accepts only the two token grants for OpenSlate's own client id and its one redirect address, and it forwards no product, location or cart call. It cannot mint a token for anyone who has not signed in to Kroger through OpenSlate's sign-in page.
- Terms 2c: "If Kroger assigns you developer credentials (e.g. client IDs), you must use them with the applicable APIs. You will not misrepresent or mask either your identity or your API Client's identity." Every user of "Sign in with Kroger" is one API client (OpenSlate's), and Kroger's consent page names it.
- Terms 3d: a privacy policy that says what is shared with whom. PRIVACY.md is updated (requirement M7).

### A2. Redirect address

- The registration form field is "Web Redirect URL", and "Your App may have multiple redirect URLs." Matching is exact: the documented error is "The redirect_uri did not match the registered redirect_uri for this application." Sources: https://developer.kroger.com/documentation/support/website-help/applications, https://developer.kroger.com/support/faq
- Whether the form accepts the custom scheme `skylite://kroger/callback` is still unknown. That is step 1 of the #90 spike and stays on the owner checklist. The token server sends exactly `skylite://kroger/callback` as `redirect_uri` and takes no redirect address from the caller, so it cannot be used to complete a sign-in that went to any other address.
- If the custom scheme is refused, the deferred fallback from kroger-ipad.md (a static https page that forwards to the app) still applies, and the token server's fixed redirect address changes with it.

### A3. App review and production approval for an app with many users

- Registration is self-service. The applications page describes a form (name, description, support email, environment, API products, redirect URLs, optional logo, terms and privacy links) and shows the client secret once. It describes no review or approval step for a Public API app in production. Source: https://developer.kroger.com/documentation/support/website-help/applications
- Names: "Cannot have Kroger anywhere in the name", "Shouldn't imply endorsement by Kroger", "Must be unique within the marketplace."
- The consent screen shows the app's logo and links to its terms and privacy policy when they are given. The owner should give the privacy policy link.
- Production only: "If you need to test your Authorization Code integration, you must do so in the production environment." (FAQ). Credentials are locked to one environment.
- Terms 2d: "Kroger sets and enforces limits on your use of the APIs (e.g. limiting the number of API requests that you may make or the number of users you may serve) ... If you would like to use any API beyond these limits, you must obtain Kroger's express consent." So there is no review to pass first, but serving many households from one app is the case where Kroger may ask for more. The FAQ points to Partner API access ("requires a contractual agreement with Kroger") only for apps that exceed the limits.

### A4. Shared rate limits

- Per registered app, per day: Products 10,000, Cart 5,000, Locations 1,600 per endpoint, Identity 5,000. "If you receive a `429` response from an API, you have reached the daily rate limit." Source: https://developer.kroger.com/support/faq and https://developer.kroger.com/documentation/api-products/public/locations/overview
- In BYO mode each household has its own limits. In "Sign in with Kroger" mode every household shares OpenSlate's limits, because they are counted per client id. A household that searches a 50 item list uses 50 product calls, so about 200 such visits a day use the whole product limit. The app already shows a plain message on 429, and in this mode the message says the shared limit was reached and BYO mode has its own limits.
- No limit is documented for the token endpoint. The token server adds its own per-address and per-instance limits (B6) so that it is not the easy way to burn whatever Kroger enforces there.
- The web app in `apps/web` already uses `KROGER_CLIENT_ID` and `KROGER_CLIENT_SECRET` for its own Kroger feature (server-side search with a `client_credentials` token). If the owner uses one Kroger app for both, the web app's searches count against the same limits. The owner steps say how to keep them apart.

### A5. Do product and store search accept the user's token?

Yes, so the token server never needs to mint `client_credentials` tokens.

- Products: "To make a request to the Products API, we recommend obtaining an access token using Service to Service Authentication. Optionally, you can use an access token obtained from Customer Authentication, if your application is using an API that requires customer consent." Source: https://developer.kroger.com/documentation/api-products/public/products/product-search
- Locations: the same sentence, word for word, for the Locations API. Source: https://developer.kroger.com/documentation/api-products/public/locations/location-search
- The app's sign-in already asks for `product.compact cart.basic:write`, and the FAQ says "if you need to get a token to call the Public Products API, you must include the `product.compact` scope in the token request." The user token therefore covers product search. Locations needs no scope.
- So in "Sign in with Kroger" mode the app uses the user's token for store search, product search and the cart. In BYO mode it keeps using its own in-memory `client_credentials` token for the two search calls, as today.

### A6. Refresh

- The Customer guide shows the refresh request with no Authorization header; the authorization tutorial sends Basic on every token call (https://developer.kroger.com/documentation/public/security/auth-tutorial). The token server sends Basic on both grants, which is what the BYO mode does today. Unverified until #90, and on the checklist.
- "Refresh tokens ... become invalid once they are used" (https://developer.kroger.com/documentation/public/security/guides-oauth). The app's existing single-flight refresh, "store the new refresh token first" and the `invalid_grant` rules from PR #263 apply unchanged; only the transport of the refresh call changes.

## Phase A: hosting

Recommendation: **(a) a route in `apps/web`, on the existing Vercel deployment**, at `POST /api/grocery/kroger/token`.

- No new infrastructure. The Vercel project, its build in CI (`next build`, `vitest`, `tsc`) and its environment already exist, and the environment variable names `KROGER_CLIENT_ID` and `KROGER_CLIENT_SECRET` are already the ones `apps/web/src/lib/kroger.ts` reads.
- No database. Rate limiting reuses `apps/web/src/lib/rate-limit.ts`, the in-memory limiter the recipe import uses. Its documented limitation (each warm instance keeps its own counts) is acceptable here because Kroger's own limits stand behind it; the owner can add a Vercel Firewall rate-limit rule for the path for a global limit, still with no database.
- No Supabase on this path. The route is excluded from the session middleware's matcher, so the middleware (which calls Supabase and redirects anonymous requests to `/login`) never runs for it, and the route imports nothing from `lib/supabase`.
- The logic is a framework-free module (`apps/web/src/lib/kroger-broker/`) with an injected fetch and clock. The Next.js route is a thin adapter. If the owner later prefers a standalone function (a Cloudflare Worker, say), the module moves without changes.

Rejected: **(b) a standalone function** (`apps/kroger-broker` as a Cloudflare Worker or a separate Vercel project). It would also need no database, but it needs a new account or project, a new deploy pipeline, a new CI job and a second place for the secret. It buys isolation from the web app's deploys, which the thin adapter mostly gives already.

## Phase A: threat model

The token server is public: anyone can send it requests. What an attacker could try, and what stops it:

| Attack | Effect without mitigation | Mitigation |
| --- | --- | --- |
| Trade a sign-in code | Tokens for that Kroger account | A code is issued only after someone signs in to Kroger on Kroger's page, for OpenSlate's client id, to the fixed redirect address. PKCE: the code is useless without the `code_verifier`, which never leaves the device that started the sign-in. Kroger enforces both. The server only adds the secret. |
| Refresh a refresh token they hold | New tokens for that account | Holding a refresh token already means holding the account's access. The server adds nothing an attacker does not already have; refresh tokens are single use, so a stolen one used first ends the real user's session, which the app handles (it asks the user to sign in again). |
| Get an app token (`client_credentials`) | Unlimited product and store calls on OpenSlate's quota without signing in | There is no such endpoint. Any `grant_type` other than `authorization_code` and `refresh_token` is refused before anything is sent to Kroger (A5 shows it is not needed). |
| Burn the shared quota | OpenSlate's daily limits used up | Per-address limits (10 a minute, 60 an hour) and a per-instance cap (600 an hour), a 4 KB body limit, strict input checks, and no product or cart forwarding. A signed-in attacker can still spend product calls with their own token directly at Kroger; that is the same for any Kroger app and is bounded by Kroger's limits. Owner can add a Vercel Firewall rule. |
| Use it as an open proxy or for SSRF | Requests to other hosts, or other Kroger paths | The upstream address is one constant (`https://api.kroger.com/v1/connect/oauth2/token`). Nothing from the request is used to build a URL or a header. Redirects are not followed. A test sends hostile input through every path and checks that every upstream call goes to exactly that address. |
| Read secrets from errors or logs | Code, verifier, token or secret leaks | Logs are an allowlist of fixed fields (grant type, outcome, statuses, duration), never a request body, a response body, a header or an error message. Error answers are fixed text. Tests feed known secrets through every path and search all output for them. |
| Browser abuse (a web page calling the server with a visitor's network) | Cross-site use | No CORS headers at all, `OPTIONS` and every method but `POST` refused, `Content-Type: application/json` required (so a browser must send a preflight, which fails). The caller is the native app, which needs no CORS. |
| Downgrade to http, or response caching | Token exposure | Vercel serves https only; the server also refuses a request whose `x-forwarded-proto` says http. Answers carry `Cache-Control: no-store`. |
| Huge or malformed input | Memory or parser abuse | Body read with a 4 KB cap, JSON only, an object with exactly the allowed keys, each value a string matching a strict pattern. |
| Upstream answers something odd | Unexpected data relayed to the app | Only `access_token`, `refresh_token`, `expires_in`, `token_type` and `scope` are passed back, each type-checked. Anything else in Kroger's answer is dropped. |

Not in scope: Kroger's own security, a compromised iPad, and a compromised Vercel account (which would expose the secret; the owner rotates it in Kroger's portal, "Rotate Secret").

## Requirements

Each requirement lists its tests. Web tests are under `apps/web/src/lib/kroger-broker/`, mobile tests under `apps/mobile/lib/`.

### Token server (apps/web)

- [x] **B1. Two grants only.** `POST /api/grocery/kroger/token` with a JSON body. `{"grant_type":"authorization_code","code":…,"code_verifier":…}` is sent to Kroger as `grant_type=authorization_code&code=…&redirect_uri=skylite://kroger/callback&code_verifier=…`; `{"grant_type":"refresh_token","refresh_token":…}` as `grant_type=refresh_token&refresh_token=…`. Both with `Authorization: Basic base64(id:secret)` from the environment. Any other grant, including `client_credentials`, is a 400 and nothing is sent to Kroger. The caller cannot set `redirect_uri` or `scope`. Tests: `apps/web/src/lib/kroger-broker/broker.test.ts` ("B1: two grants only": the code exchange, the refresh, six refused grants, "does not let the caller choose the redirect address or the scope").
- [x] **B2. Input checks.** Body at most 4096 bytes (413), `Content-Type` `application/json` (415), valid JSON (400), a plain object with exactly the keys of its grant (400). `code` and `refresh_token` match `^[A-Za-z0-9._~+/=-]{8,1024}$`; `code_verifier` matches RFC 7636 (`^[A-Za-z0-9._~-]{43,128}$`). Tests: `apps/web/src/lib/kroger-broker/broker.test.ts` ("B2: input checks": 413, 415, eighteen malformed bodies, "reads at most the limit from a body stream"); `apps/web/src/lib/kroger-broker/route.test.ts` ("refuses an oversized body before reading all of it").
- [x] **B3. Fixed upstream.** The only address fetched is `https://api.kroger.com/v1/connect/oauth2/token`, with `redirect: 'manual'`, no cookies and a 10 second timeout. Tests: `apps/web/src/lib/kroger-broker/broker.test.ts` ("B3: fixed upstream": "only ever contacts the Kroger token address, whatever the input", "gives up after the timeout"); `apps/web/src/lib/kroger-broker/route.test.ts` ("trades a code through the fixed Kroger address").
- [x] **B4. Token fields only.** A 2xx answer from Kroger is returned as 200 with only `access_token` (required, non-empty string), `refresh_token`, `expires_in`, `token_type` and `scope` when they have the right type, and `Cache-Control: no-store`. A 2xx without an access token is a 502. Tests: `apps/web/src/lib/kroger-broker/broker.test.ts` ("B4: token fields only").
- [x] **B5. Errors are generic.** Kroger 400 `invalid_grant` → 400 `{"error":"invalid_grant"}`; other 400 → 400 `{"error":"invalid_request"}`; Kroger 401 (the server's own credentials refused) → 502 `{"error":"server_error"}`; Kroger 429 → 429 `{"error":"rate_limited"}`; 3xx, 5xx, timeout, network failure, unreadable answer → 502 `{"error":"upstream_unavailable"}`. Missing `KROGER_CLIENT_ID` or `KROGER_CLIENT_SECRET` → 503 `{"error":"not_configured"}` and nothing sent. No answer ever carries Kroger's body or an error message. Tests: `apps/web/src/lib/kroger-broker/broker.test.ts` ("B5: errors are generic": nine Kroger statuses, network failure, "is a 503 and contacts nobody"); `apps/web/src/lib/kroger-broker/route.test.ts` ("is a 503 when the environment has no Kroger credentials").
- [x] **B6. Rate limits.** Per client address (Vercel's `x-real-ip`, else the first `x-forwarded-for` entry): 10 a minute and 60 an hour; per instance: 600 an hour. Over the limit → 429 `{"error":"rate_limited"}` with `Retry-After`, and nothing sent to Kroger. The address is used only as a key in memory and is never logged. Tests: `apps/web/src/lib/kroger-broker/broker.test.ts` ("B6: rate limits": 10 a minute, 60 an hour, 600 per instance, invalid requests counted, client address).
- [x] **B7. No secrets in logs.** One structured log line per request with only: `event`, `grant` (one of the two or `invalid`), `outcome` (a fixed word), `status`, `upstreamStatus` and `ms`. Never a code, verifier, token, secret, header, address or body. Tests: `apps/web/src/lib/kroger-broker/broker.test.ts` ("B7: no secrets in logs": the allowed fields, "never logs or answers with a code, verifier, token, secret or address on any path").
- [x] **B8. Closed to browsers, outside the session middleware.** Only `POST`; other methods 405 with no CORS headers; a request marked http by `x-forwarded-proto` is 400. The middleware matcher does not match the path, and the route imports nothing from `lib/supabase`. Tests: `apps/web/src/lib/kroger-broker/broker.test.ts` ("B8: closed to browsers"); `apps/web/src/lib/kroger-broker/route.test.ts` ("B8: the token route is outside the session middleware", "answers 405 to GET and OPTIONS with no CORS headers").

### iPad app (apps/mobile)

- [x] **M1. Project app config.** `EXPO_PUBLIC_KROGER_CLIENT_ID` and `EXPO_PUBLIC_KROGER_BROKER_URL` are read in one file, `lib/grocery/kroger/broker.ts`. Both must be set; the client id must be plain printable text without `:`; the broker URL must be an https origin (no path, query, fragment or user info). Otherwise the mode is off. Tests: `apps/mobile/lib/grocery/kroger/broker.test.ts` ("M1: the project app config").
- [x] **M2. Two modes in Settings, Grocery store.** With the project app configured, the screen leads with "Sign in with Kroger" and puts the client id and secret form under "Advanced: use your own Kroger developer app" (collapsed unless BYO credentials are saved). Without it, the screen is the BYO screen as today. The status line says which mode is connected. Tests: `apps/mobile/lib/grocery/kroger/settings-state.test.ts` ("M2: which connection modes the Grocery store screen offers"); `apps/mobile/lib/grocery/kroger/a11y-source.test.ts` ("M2: the Grocery store screen offers Sign in with Kroger only when the build has the token server", and the existing label, role, PIN and tap target checks over the new controls).
- [x] **M3. Sign in with Kroger.** PKCE and state as today, the project client id, `ASWebAuthenticationSession` with `skylite://kroger/callback`. The code is traded through the token server (`code` and `code_verifier` only). The tokens go into the existing Keychain storage, after `ensureWritable`. Saved BYO credentials are removed only after the exchange succeeds, just before the tokens are saved, so a failed sign-in keeps them. Tokens on file with no BYO credentials mean "Sign in with Kroger" mode. Tests: `apps/mobile/lib/grocery/kroger/connect-project.test.ts` ("M3: Sign in with Kroger", "which mode is connected"); `apps/mobile/lib/grocery/kroger/broker.test.ts` ("M3: the code exchange through the token server").
- [x] **M4. Refresh through the token server.** In that mode the existing single-flight refresh sends only the refresh token to the token server. The PR #263 rules hold unchanged: the new refresh token is stored first, a lost race keeps the newer sign-in, `invalid_grant` disconnects only when the token on file is the one used, a timeout wipes nothing. Tests: `apps/mobile/lib/grocery/kroger/client-project.test.ts` ("M4: refresh goes through the token server and keeps the PR #263 rules"); `apps/mobile/lib/grocery/kroger/broker.test.ts` ("M4: the refresh through the token server"). The existing `client.test.ts` refresh and race tests still pass unchanged for BYO mode.
- [x] **M5. Everything else goes straight to Kroger.** Store search, product search and cart add go to `api.kroger.com` with the user's token (A5); a 401 refreshes once and retries once. The token server receives only the two token bodies; it never receives a list item, a store id, a ZIP code, a product or a quantity. In BYO mode nothing changes. Tests: `apps/mobile/lib/grocery/kroger/client-project.test.ts` ("M5: searches use the user token in Sign in with Kroger mode", including "never sends a list item, store, ZIP, product or quantity to the token server"; "BYO mode is unchanged when a token server is also configured").
- [x] **M6. Narrow network allowance.** `lib/no-cloud-code.test.ts`: the broker variable name and token path may appear only in `lib/grocery/kroger/broker.ts`; broker.ts may send only the two grants and never `client_credentials`; broker.ts imports nothing that holds list or cart data; only `connect.ts`, `client.ts` and `components/grocery/krogerRuntime.ts` may import it; the fetch for the token server is guarded to its origin like the Kroger fetch. Mutation tests prove each rule fails when broken; everything else stays blocked. Tests: `apps/mobile/lib/no-cloud-code.test.ts` ("the token server allowance (Sign in with Kroger)" and its mutation tests); the existing "the Kroger network allowance" tests still pass.
- [x] **M7. Privacy copy.** PRIVACY.md (and the byte-identical docs/privacy-policy.md), apps/mobile/store/data-safety.md, both store listings: in "Sign in with Kroger" mode the one-time sign-in code, the code verifier and the refresh token (and the device's IP address) pass through OpenSlate's token server, which keeps nothing; list items and the store still go straight to Kroger. The data-safety notes say that turning this mode on in a release build changes the App Store privacy answers, and how. Tests: `apps/mobile/lib/grocery/kroger/privacy-docs.test.ts` ("M7: says what passes through the OpenSlate token server in Sign in with Kroger mode", "keeps the docs copy identical to PRIVACY.md").
- [x] **M8. Reuse.** No second token store, refresh routine, PKCE helper, send controller or Keychain gate. Shown by the diff: `client.ts` and `connect.ts` gained a branch each and reuse `storage.ts`, `pkce.ts`, `oauth.ts` (the token answer parser is now shared), `http.ts` (the same hardened fetch and guard) and the send controller unchanged.

### Docs

- [x] **D1.** This spec has the owner setup and the verification checklist (below). `apps/mobile/.env.example` names the two variables with a comment. Done: the owner setup below and `apps/mobile/.env.example`.

## Owner setup (names only; nothing here is done by this PR)

1. **Try without a server first.** Register the Kroger app (step 2), then try a code exchange with PKCE and no Authorization header. If Kroger returns tokens, tell the developer: the app can do the exchange itself and this token server is not needed for sign-in.
2. **Create the Kroger app** at developer.kroger.com, Manage, Apps, Register:
   - Name: no "Kroger" in it and no hint of endorsement (for example "OpenSlate Family Board").
   - Environment: Production.
   - API products: Cart, Products, Locations.
   - Redirect URL: `skylite://kroger/callback`. If the form refuses it, stop and report on #90.
   - Privacy policy URL: `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md`. Optional: homepage, logo, terms.
   - Save the client secret once, in a password manager. Never paste it into an issue, a commit, a chat or a document.
   - Optional but advised: use a separate Kroger app from the one the web app uses, so the iPad's shared limits are its own. If you reuse the web app's Kroger app, add `skylite://kroger/callback` as a second redirect URL.
   - Ask Kroger (Contact us) to confirm that shipping the client id in a distributed app binary, with the secret only on a server, fits Terms 4b, and whether the expected number of households needs their consent under Terms 2d.
3. **Deploy the token server** with the web app (Vercel project for `apps/web`). Set, for Production only, `KROGER_CLIENT_ID` and `KROGER_CLIENT_SECRET` (as a sensitive variable). If the web app's own Kroger feature uses a different Kroger app, keep in mind both read these names: one deployment serves one Kroger app. Optional: a Vercel Firewall rate-limit rule on `/api/grocery/kroger/token`.
4. **Configure the app build:** `EXPO_PUBLIC_KROGER_CLIENT_ID` (the client id) and `EXPO_PUBLIC_KROGER_BROKER_URL` (the web app's https origin, for example `https://<your-vercel-domain>`, no path). For EAS builds: `eas env:create` for the profiles that should have the mode (preview first). For local installs: `apps/mobile/.env`. Both are public values once built into the app; neither is a secret. Leave them unset to ship BYO only.
5. **Update the App Store privacy answers** before releasing a build with the mode on (see data-safety.md).
6. **Verify** (extends the #90 and kroger-ipad.md checklists):
   1. `curl -i -X POST https://<origin>/api/grocery/kroger/token -H 'Content-Type: application/json' -d '{"grant_type":"client_credentials"}'` answers 400 `invalid_request`, and `-X GET` answers 405.
   2. On the iPad: More, Labs, turn on Kroger grocery cart. More, Grocery store shows "Sign in with Kroger". Tap it, sign in on Kroger's page, allow, see "Connected with your Kroger account".
   3. Enter a ZIP, see stores (store search with the user token). Choose one.
   4. Open a shopping list, Send to Kroger, Search: matches show image, size and price (product search with the user token).
   5. Add two items and check https://www.kroger.com/cart.
   6. Wait 31 minutes, send again: the refresh through the token server works. Check the Vercel logs show only the fixed fields.
   7. Disconnect, then open Advanced, save your own client id and secret, Connect: BYO mode still works.
   8. A build without the two variables shows only the BYO screen.

## Status

Unit tests, typecheck and lint pass for both apps. Nothing has run against the real Kroger API, a deployed token server or a device: the sign-in sheet, the custom scheme redirect, Basic auth on refresh and the searches with a user token are covered only by mocks shaped like Kroger's documented examples, and by the owner checklist above.

## Deferred

- Revoking a Kroger sign-in on Disconnect: Kroger documents no revoke endpoint.
- A global, durable rate limit (needs a store, or the Vercel Firewall rule above).
- The #264 follow-ups, which this PR does not change.
