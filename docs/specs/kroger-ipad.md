# Kroger grocery cart on the iPad app (Labs, bring your own credentials)

Status: implemented, review fixes applied (see the table at the end), awaiting the owner's device checklist. Issues: closes #91, #92, #93; refs #90 (the spike, which needs a real Kroger developer app and so cannot be closed from code).

## Goal

From a shopping list in OpenSlate (apps/mobile), the user can search Kroger products for each unchecked item, confirm one product and a quantity per item, and add the confirmed items to their own Kroger cart. The app never checks out and never sends anything the user has not confirmed. The feature is a Labs feature, off by default, and it uses credentials that the user registers themselves at developer.kroger.com. There is no backend: the app talks to Kroger directly from the device.

## Phase A: what Kroger's published terms and docs say

All quotes were read from the live pages on 2026-12-19. The developer portal is a client-rendered site, so the pages were read through a page reader rather than a raw download.

### A1. PKCE and the client secret

- PKCE is supported. The Customer authentication guide says: "For browser-based and native applications, implement the Authorization Code flow with PKCE." The authorize request takes `code_challenge` and `code_challenge_method=S256`, and the token request takes `code_verifier`. Source: https://developer.kroger.com/documentation/public/security/customer
- The client secret is still sent on the token exchange. The documented token request carries `Authorization: Basic {{base64(CLIENT_ID:CLIENT_SECRET)}}`, and the guide says: "If your application is a confidential client, continue to authenticate it with the authorization header shown above. PKCE adds the `code_verifier` requirement to the token exchange; it does not replace the authorization code itself." The page does not show a way to leave the secret out, and Kroger issues every registered app a secret (https://developer.kroger.com/documentation/support/website-help/applications). Conclusion: treat the secret as mandatory for the exchange. This is why the feature is bring your own credentials: a secret shipped inside a public app would be shared by everyone, and Kroger's terms forbid that (see A3).
- Refresh: the same guide shows `grant_type=refresh_token&refresh_token=...` with no Authorization header in the example, while Kroger's authorization tutorial sends Basic on every token call (https://developer.kroger.com/documentation/public/security/auth-tutorial). The app sends Basic with the client id and secret on refresh too. This is unverified against a live app and is on the manual checklist.
- Token lifetimes: "Access tokens are valid for 1800 seconds (30 minutes)" and refresh tokens "are valid for 15,768,000 seconds (6 months)". The OAuth guide adds that refresh tokens "become invalid once they are used", and the refresh response "issues both a new access and refresh token". So every refresh must store the new refresh token before anything else happens, and two refreshes must never run at once. Sources: https://developer.kroger.com/support/faq and https://developer.kroger.com/documentation/public/security/guides-oauth

### A2. Redirect URI (custom scheme or https)

- Not documented either way. The docs only show examples: "`https://your-app.com/callback` or `http://localhost:8000/callback`" (https://developer.kroger.com/support/faq), and the registration form field is named "Web Redirect URL" (https://developer.kroger.com/documentation/support/website-help/applications). The authorize call fails with `redirect_uri did not match the registered redirect_uri` when the value differs from what was registered, so matching is exact.
- Whether Kroger's registration form accepts `skylite://kroger/callback` cannot be learned without registering an app, which needs the owner's login. That is the spike (#90). It is on the manual checklist as step 1, and it blocks everything else on a real device.
- Design: the app opens the authorize URL with `ASWebAuthenticationSession` (through expo-web-browser's `openAuthSessionAsync`) and the callback scheme `skylite`. That needs no backend and no associated-domains entitlement. The redirect URI is `skylite://kroger/callback`.
- If Kroger rejects a custom scheme, there is still a backend-free fallback: a static page on GitHub Pages (https) that forwards its query string to `skylite://kroger/callback`. The authorization code would then appear in the static host's request log, so the PKCE verifier and the client secret remain what protect it. That fallback is deferred. It is not built in this PR.

### A3. Do the terms allow this approach

The terms are the Terms of Service (https://developer.kroger.com/terms, last modified April 9, 2019), the Acceptable Use of Public APIs page (https://developer.kroger.com/documentation/public/getting-started/acceptable-use) and the Branding Guidelines (https://developer.kroger.com/documentation/public/getting-started/branding). The FAQ states these three are required: "we require that you adhere to the following terms and guidelines: Terms or Service, API Acceptable Use, Branding Guidelines".

Allowed or neutral for this design:

- Each person registers their own app. Terms 4b: "Developer credentials ... are intended to be used by you and identify your API Client. You will keep your credentials confidential and make reasonable efforts to prevent and discourage other API Clients from using your credentials. Developer credentials may not be embedded in open source projects." OpenSlate is open source, so the app must not ship any Kroger credentials, and it does not: the user pastes their own. Each household is then its own API client, using its own credentials, on its own device. Nothing is sublicensed (4a.1) and no credentials are shared.
- Storing the credentials on the device is not forbidden. The guidance is "You should never share your credentials with anyone or store them in a place that can be accessed by anyone but the application owner" (OAuth guide). The iOS Keychain, readable only by the app on that device, in this-device-only mode, is that kind of place. The credentials never enter a backup file.
- Adding items to the cart is the documented use of the Cart API: "Adding an item to a customer's cart." Checkout is out of the app: "To allow the customer to checkout, you must redirect them to the Kroger site (`www.kroger.com` or `www.kroger.com/checkout`)."
- Third-party apps are expected to ship an end-user privacy policy that says what is shared with Kroger (Terms 3d). PRIVACY.md and docs/privacy-policy.md get that.

Rules that shape the design (these are why some of issue #93 changes):

- "Adding items to a customer's cart without their knowledge" is prohibited, and so is "Tracking, sharing, or storing data derived from items added to a customer's cart" and "Tracking, sharing, or storing data derived from customer searches or frequently viewed products." Issue #93 asks for the last choice per item to be remembered. A remembered choice is stored data derived from items added to the cart, so it is not persisted. The choice is kept in memory for the current visit only and is dropped when the app goes to the background or the send finishes. The Cart API page also allows "Temporarily storing or caching data for displaying items added to a cart. All data should be terminated when a user closes the application, site, or browser." A persistent "remember my choice" would need Kroger's written consent and is deferred. This is the one deliberate deviation from #93.
- "Tracking, sharing, or storing data about the location of a customer" is prohibited. The ZIP code the user types is held in memory only and is never saved. What is saved is the store the user picked, as its `locationId` and name only (no street address, city, state or ZIP; the address is shown in the list of results while the user chooses and is then dropped), because the Products API needs a `locationId` to return prices. The user can clear it with Disconnect. The owner should confirm that they read a chosen store as a retail location rather than the customer's own location. The conservative alternative is to pick the store on every visit; that is a one-line change and is noted under deferred work.
- Product and location data must be shown "exactly as it is returned from the server. For example, don't shorten or alter product descriptions." Descriptions wrap and are never truncated. Prices, names and sizes are not reformatted beyond showing the number as a price. The app may omit parts it does not need. Product images: "All images should be displayed in their original form" (no cropping, filters or overlays), so the image uses `contentFit="contain"` with nothing drawn over it. Image caching is memory only.
- "Systematically scraping or gathering response data to create a database" and bots are prohibited. The app makes one search per unchecked item when the user opens the send screen and taps Search, and after that only when the user asks for one item (Change search, See more, Search again, R15). It never searches while the user types, and never in the background.
- Comparing prices with other retailers is prohibited. The app does not.
- "Remove, obscure, or alter any Kroger terms of service" and "Manipulating product data": ranking the top three only reorders and filters the items Kroger returned. It does not change any value.
- Branding: the app uses text only and no Kroger logo. "When using the Add to Cart API, always make it clear to users which cart they're adding items to": the confirm step names the store and says "your Kroger cart". The user's registered app name "Cannot have Kroger anywhere in the name" (Branding Guidelines and the registration form); the setup steps below give a name.
- Terms 3d and 3b: the app keeps a privacy policy that lists what Kroger receives, and protects user information with reasonable measures.
- Terms 2c: "You will only access (or attempt to access) an API by the means described in the documentation of that API." The app calls only the documented endpoints below.

Verdict: the approach is allowed. Nothing in the terms forbids a user registering their own app and using its credentials in their own copy of an app, provided the app does not embed credentials, does not persist cart or search derived data, and shows Kroger data unchanged. Phase B proceeds with the changes above.

### A4. Scopes, rate limits, environments

- Scopes: `product.compact` for the Products API and `cart.basic:write` for the Cart API ("if you make a request to the Public Cart API, you must include the `cart.basic:write` scope in the token request"). The cart scope cannot be used with `client_credentials`: `scope cart.basic:write cannot be used for grant_type client_credentials`. `profile.full` and the Identity API are not needed, and the app does not request them: storing a profile id is prohibited. The app's Kroger registration must select the Cart, Products and Locations public APIs; the scopes follow from that ("your client credentials are assigned the appropriate OAuth2 Scopes").
- Rate limits per registered app, per day: Products 10,000, Cart 5,000, Locations 1,600 per endpoint, and "If you receive a `429` response from an API, you have reached the daily rate limit." A household uses its own app, so the limits are per household. The app searches once per item (at most 50 items per visit), then once for each search the user asks for on one item and once for each further page (R15), and shows a plain message on 429.
- Environments: production is `https://api.kroger.com/v1/` and certification is `https://api-ce.kroger.com/v1/`. Credentials are locked to the environment chosen at registration. "At this time, user accounts are not available in the certification environment", so the Cart API can only be tested in production. The app uses production only and the certification host is not allowed anywhere.
- Endpoints used (all documented):
  - `GET /v1/connect/oauth2/authorize` (in the system browser session), `POST /v1/connect/oauth2/token` (authorization_code, refresh_token, client_credentials).
  - `GET /v1/locations?filter.zipCode.near=ZIP&filter.limit=10`, then the location fields `locationId`, `name`, `chain`, `address`.
  - `GET /v1/products?filter.term=...&filter.locationId=...&filter.limit=10` (and `&filter.start=N` for a further page, R15); fields `productId`, `upc`, `description`, `brand`, `images[].sizes[].url`, `items[0].size`, `items[0].price.regular|promo`, `items[0].inventory.stockLevel`, `items[0].fulfillment`.
  - `PUT /v1/cart/add` with `{ "items": [{ "upc": "...", "quantity": 1, "modality": "PICKUP" }] }`, answering `204 No Content`.
- Locations and Products are documented with "ClientContext" authorization, so the app gets a short-lived `client_credentials` token (scope `product.compact`, kept in memory only) for those two calls and uses the customer token only for the cart. Whether Locations needs a scope is not stated; step 4 of the manual checklist verifies it.

## Requirements

Each requirement has acceptance criteria. Test files are under apps/mobile and the names are filled in as they are written.

### R1. Labs toggle, off by default (issue #92)
- A device preference `labs.kroger` (kv, not in backups) is off by default.
- While off: no Grocery store row in More, no Kroger button on a list, no network request, and the Grocery store route redirects back.
- The switch is offered on iOS only. Turning it off asks "Also disconnect and remove your Kroger details?"; yes disconnects, clears the saved store and resets the client, no keeps the Grocery store row in More (and the screen open) while any Kroger detail is saved. With Labs off and nothing saved, the Grocery store screen leaves.
- Settings > Labs has one switch for it and a short note on what it does. That list item names go to Kroger is said on the search screen, before the first search (#545).
- Tests: store.test.ts ("Labs switch": off by default, on and off, any value but 1 is off), entry.test.ts ("is hidden while Labs is off").

### R2. PKCE and state (issue #91)
- The verifier is 64 characters from the RFC 7636 alphabet, from a CSPRNG. The challenge is base64url(SHA-256(verifier)) with no padding. State is 32 random characters. Matches the RFC 7636 appendix B vector.
- Tests: pkce.test.ts ("derives the S256 challenge of the RFC 7636 appendix B example").

### R3. OAuth flow (issue #91)
- The authorize URL has `response_type=code`, `client_id`, `redirect_uri=skylite://kroger/callback`, `scope=product.compact cart.basic:write`, `state`, `code_challenge`, `code_challenge_method=S256`.
- The callback is accepted only when its state matches and it carries a `code`. A user cancel, an `error` parameter, a missing or wrong state, and a replayed callback are errors and nothing is stored.
- The token exchange is a POST to `https://api.kroger.com/v1/connect/oauth2/token`, form encoded, with Basic auth and `code_verifier`. The result is stored in SecureStore with its expiry time.
- Tests: oauth.test.ts ("authorize address", "callback", "token requests"), connect.test.ts ("runs the code flow", "stores nothing and makes no token request when the state does not match").

### R4. Credentials and tokens only in SecureStore (issue #92)
- `SECURE_KEYS` gains the client id, client secret, access token, refresh token and expiry. They use `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so they are not in iCloud or device backups.
- Erase all and restore delete them (the existing `clearSecureKeys` loop, proven by a test), and they are not in any OpenSlate backup file or kv key. An iOS device backup includes the app's own data (the database), so the saved store (id, name and banner) can be in one; the credentials and tokens cannot, because they are this-device-only Keychain items.
- The store the user picked is a kv key that is not in `BACKUP_KV_KEYS`, so it is not in OpenSlate backup files.
- Tests: storage.test.ts ("keeps the credentials and tokens only in the Keychain, this device only", "is wiped by clearSecureKeys", "has no Kroger value in the backup key list"). The existing loops over every `SECURE_KEYS` entry in lib/db/kv.test.ts and lib/db/backup.test.ts (restore, erase, and the exported text holding no key name) now cover the five Kroger keys.

### R5. Refresh (issue #91)
- A token is refreshed when it expires within 60 seconds, and once after a 401, then the request is retried once. A second 401 is an error that says to reconnect.
- Refresh calls are single flight, so two requests share one refresh. The new refresh token is stored before the retry. The refresh does not take a caller's abort signal and has its own 30 second timeout, because Kroger retires the old refresh token as soon as it issues the new one. If the answer has no `refresh_token`, the old one is kept (RFC 6749 section 6). A rejected refresh (`invalid_grant`) disconnects (the tokens are removed and the app asks the user to connect again) only if the refresh token on file is still the one that was used. A 401 from the token endpoint is reported as `unauthorized` and wipes nothing, because Basic auth on refresh is unverified until #90. A timeout wipes nothing. The app level `client_credentials` token is single flight too, so three parallel searches make one token request.
- Tests: client.test.ts ("token refresh": 60 second margin, once after a 401, single flight, rejected refresh token disconnects; "token refresh: what survives a bad refresh": no refresh_token in the answer, refresh timeout, caller cancel, 401 from the token endpoint, invalid_grant for an older token; "app level token": three searches, one token request).

### R6. Network allowance and no leaks (issue #91)
- Only `https://api.kroger.com/` is requested. No redirects are followed, no cookies, a 15 second timeout (60 seconds for the cart add only, issue #412), https only, and the certification host is refused.
- A static test in lib/no-cloud-code.test.ts fails if `api.kroger.com` appears in any source file other than lib/grocery/kroger/oauth.ts (which owns the one origin constant; client.ts imports it), and fails if any other `kroger.com` host appears outside lib/grocery/kroger/links.ts and image-url.ts (the cart link and the product image check). Product pictures are the one kroger.com load that is not an API call: they are fetched by the image component from `*.kroger.com` hosts that image-url.ts allows (https only), and Kroger sees the device's IP address when one loads. The platform fetch is bound once in components/grocery/krogerRuntime.ts and is exported only after it is wrapped with the same origin check (`guardFetch`). The test also fails if lib/grocery/kroger/ imports a removed cloud package, and has mutation tests like the existing ones.
- Tokens, secrets and authorization codes are never logged and never put in an error message or a URL that is logged. Tests feed a secret through every failing path and check that the thrown messages and logger calls do not contain it.
- Tests: lib/no-cloud-code.test.ts ("the Kroger network allowance" and its mutation tests), http.test.ts (other hosts refused, timeout, cancel, no redirects or cookies), no-leak.test.ts.

### R7. Store choice (issue #92)
- The user enters a 5 digit ZIP, sees up to 10 Kroger-family stores exactly as returned (name, address), and taps one. The ZIP is not saved. The chosen store is saved locally.
- Tests: client.test.ts ("locations"), store.test.ts ("saves nothing but the id and the name", "drops an address that an earlier build saved"), settings-state.test.ts ("ZIP").

### R8. Product search and ranking (issue #91)
- One search per unchecked item with `filter.term` (at most 8 words, at least 3 characters; a shorter item is shown as "too short to search" so the user can edit the words) and `filter.locationId`. Results are ranked and the top three listed (the rest are held for See more, R15): more words from the item that appear in the description or brand first, then fewer candy or chocolate words the item did not ask for, then available (not `TEMPORARILY_OUT_OF_STOCK`) over unavailable, then has a price, then Kroger's own order. Nothing about a product is changed. Nothing is labelled popular or most common (see R15).
- The words searched and ranked are the item without its amount. An amount with a unit comes off ("13 cups whole milk" is "whole milk"), and so does a plain count in front ("7 potatoes" is "potatoes", "2-3 carrots" is "carrots") or a multiplier behind ("eggs x2"). The notes and size words of such a line are dropped too, and so is a closing usage note ("salt, to taste"). A number stays when it belongs to the name: no space follows it ("7up", "2% milk"), it is a size ("2 liter Coke", "4 C batteries"), the next word says what it is ("9 volt", "12 grain"), it is 100 or more or starts with 0 ("409 cleaner", "00 flour"), or the name is on a short list ("7 Up", "3 Musketeers"). The quantity to add is not read from the item.
- Tests: match.test.ts ("ranking", "search term", "parsing"), client.test.ts ("products").

### R9. Confirm each item and quantity (issue #93)
- For each unchecked item the user sees three products (more with See more, R15) with image, name, brand, size and price, taps one to include it (none is included until tapped, so nothing is sent by default) and sets a quantity from 1 up to the product's maximum order quantity (or 99).
- A choice made earlier in the same visit is pre-highlighted but still not included until tapped. It is kept in memory only (see A3), is dropped when the app goes to the background and after a send, and is never written to SQLite, kv, SecureStore or a file.
- Tests: send-state.test.ts ("confirming each item", "quantity"), session.test.ts ("is dropped when the app leaves the foreground", "writes nothing to the database or the Keychain").

### R10. Send to cart (issue #93)
- The button reads "Add N to Kroger cart", N being the included items, and is disabled at zero. Tapping it shows a confirmation that names the store and says it is the user's Kroger cart. Only after "Add" does the app call `PUT /v1/cart/add`, once, with the chosen `upc` and `quantity` and a modality chosen on the screen (Pickup or Delivery, default Pickup).
- The result is shown in the bottom bar, and the bar's primary button becomes "View Kroger cart", in the same place on screen (issue #412). It opens https://<banner site>/cart (for example www.smithsfoodanddrug.com for a Smith's store; kroger.com when the store has no known banner. iOS opens the banner's app for that link when it is installed). The app never calls a checkout endpoint and never opens checkout.
- On any 2xx it shows "Added N items to your Kroger cart.", that nothing has been bought, and Done. Only the status of the cart add is read, so a body that fails or never ends cannot turn an accepted add into an unclear one.
- The cart add waits up to 60 seconds (KROGER_CART_ADD_TIMEOUT_MS); every other request waits 15. It cannot be repeated safely, so waiting longer is cheaper than giving up early. While it runs, the bar says what is being added (the item number in a one-at-a-time send), that this can take a minute or more (a 401 and a token refresh add to the wait), and asks to keep the app open. Back and the swipe back are off.
- When a PUT times out, loses its connection, is cancelled or gets a 5xx, Kroger may have added the items. The bar says "Kroger did not confirm", gives the reason ("Kroger did not answer in time", "The connection failed before Kroger answered", "Kroger had a server error (503) and did not confirm", "The request stopped before Kroger answered"), says the items are probably (timeout) or possibly (the rest) in the cart, and to check the cart before adding again. It offers View Kroger cart, and Add stays unavailable until the user taps "I checked my Kroger cart". A one-at-a-time send that stops partway says how many items Kroger confirmed.
- A send that added some items but not all keeps Add off once the screen no longer shows only what is left: after the app left the foreground, after the screen was closed and opened again, or if the app left the foreground before the send ended. The bar then says "Added 2 of 3 items to your Kroger cart. The list shows all of them again, so check your Kroger cart before adding more.", offers View Kroger cart, and Add stays off until the user taps "I checked my Kroger cart"; choosing products does not end this. While the rows are still on screen, the items left over can be added as before. The same block comes back once when rows that left added items out are listed in full again (the app left the foreground, or the screen was opened again), even if the user had already checked while only the rest was listed. A screen of another list gets the block with neutral text and no counts, and keeps its rows; the list id is held in memory only and never logged. Like the unknown outcome, this is held in memory by the app, so it does not survive the app being closed.
- A one-at-a-time send starts no further item once the app is in the background (a brief inactive state such as Control Center does not count). The request already on its way may finish. The result says how many were added and how many were not sent, under the block above.
- A screen of the same list opened while another screen's send is running takes over its result when it ends: the counts and fixed texts only, never a product.
- When the rest of a partly added send ends without an answer, the text also says how many items were added earlier.
- A failed cart add is logged (logError, scope `kroger-cart-add`) with its kind (timeout, network, cancelled or the HTTP status), the elapsed time, and "(sent)" when Kroger may have the add or "(not sent)" when it failed before anything reached the cart service (for example a token refresh that timed out). A refusal that carries an HTTP status has neither. Nothing else is logged.
- Errors: 401 after one refresh asks to reconnect; 403 says the Kroger app is missing the cart permission; 429 says the daily limit was reached; others say Kroger could not be reached. Nothing is retried automatically after a successful 204. The cart add is additive, so a second add puts the items in the cart twice: only one confirmation can be open, only that confirmation can start a send, and the send phase is a pure state machine in send-state.ts. A 400 on several lines offers "Send items one at a time" and marks the items Kroger refused. Merged quantities never pass the product's own maximum. The confirmation says: "Prices shown are for {store}; your Kroger cart uses the store set in your Kroger account."
- Tests: client.test.ts ("cart"), send-state.test.ts ("what is sent"), send-flow.test.ts ("one confirmation and one send at a time", "a send whose outcome is unknown", "sending one at a time", "nothing happens before the user asks"), send-outcome.test.ts (texts and bar by outcome and reason), send-controller.test.ts ("a partly added send never leads to adding again without the check", "one at a time stops once the app is in the background", "a screen opened while another screen is sending"), send-guard.test.ts, integration/journeys/kroger-send.test.tsx (the screen).

### R11. More > Tasks & meals > Grocery store (issue #92)
- Fields: client id, client secret (secure text entry), a Save button, Connect, ZIP then Choose store, Disconnect. The screen shows the exact redirect URI to register. Every change is behind the admin PIN gate like other settings (`useAdminGate`, `requireAdminAccess`). The sign-in sheet registers with the screensaver presentation gate before it opens and releases it when it closes, cancels or fails (auth-session.ts), so keep-awake cannot hold the screen on all night.
- Disconnect deletes the tokens, the id and secret, and the saved store.
- Tests: settings-state.test.ts, connect.test.ts ("disconnect"), storage.test.ts ("clearTokens keeps the credentials; clearAll removes everything"), a11y-source.test.ts (PIN gate, secret field hidden).

### R12. Entry point on shopping lists only (issue #93)
- A "Send to Kroger" button on a list whose type is shopping, only when Labs is on. If not connected or no store chosen it says what is missing and opens More > Tasks & meals > Grocery store.
- Tests: entry.test.ts ("is hidden on to-do and other lists", "shows on shopping lists", "sends the user to setup"), availability.test.ts ("the Send to Kroger button on a list", "turning Labs off").

### R13. Privacy and store copy
- PRIVACY.md, docs/privacy-policy.md, apps/mobile/store/data-safety.md and the App Store and Play listing copy say: only when you turn on Kroger and tap Search, list item names (and the store id) are sent directly from the device to Kroger; your Kroger credentials stay in the iOS Keychain on the device, never in a backup; the app saves nothing from Kroger's answers.
- Test: privacy-docs.test.ts.

### R14. Design rules
- Theme tokens only (the colour-literal guard passes), 44 point targets (`MIN_TAP_TARGET`), VoiceOver labels on every control and image, `usePresented` for each new Modal, no truncated product text.
- Tests: a11y-source.test.ts, plus the existing colour-literal guard (theme/no-color-literals.test.ts). Product pictures use expo-image directly (components/grocery/ProductImage.tsx) because the existing RecipeImage only loads local files; it keeps nothing on disk.

### R15. Search with your own words, and See more (issue #415)

What Kroger documents, read on 2026-12-24 (Products API reference 1.3.0, https://developer.kroger.com/api-products/api/product-api-public, and API Basics, https://developer.kroger.com/documentation/public/getting-started/apis):

- No popularity, sales or sort field, and no sort parameter. Search results "are based on how relevant the term is to the product description". The sample answer carries `ratingsAndReviews` (average rating and review count); it is not a sales figure and is not described as being for one store, so the app does not read it. Results are never called popular or most common.
- `filter.start` is "the number of products to skip", an integer from 1 to 250. `filter.limit` is from 1 to 50. API Basics says answers carry `meta.pagination` with `total`, `start` and `limit`.
- "Since searching by a term acts as a fuzzy search, the order of the results can change with each new request." So a later page may repeat a product, and the app drops repeats.
- `inventory.stockLevel` is `HIGH`, `LOW` or `TEMPORARILY_OUT_OF_STOCK`, and is omitted when unavailable. `fulfillment.instore` does not mean in stock. The ranking of R8 already puts a product marked temporarily out of stock after the others, and treats a missing level as no information.
- Unverified against the live API: that `filter.start` skips exactly that many (a first page leaves it out, later pages send 10, 20 and so on; an off by one would only repeat a product, which is dropped), and what Kroger answers past 250.

Behaviour:

- Every item row has "Change search": before and after a search, when nothing was found, when the item is too short and after an error. It opens a field filled with the words the app used (the item text when there are none), limited to 100 characters. The keyboard's Search key or the Search button sends them; nothing is sent while typing. The words go out as typed (punctuation cleaned, an amount with a unit kept; a plain count or multiplier comes off by the rule of R8), at most 8 words and 100 characters (whole words are dropped to fit); under 3 characters a message says so and nothing is sent. Results are ranked against the typed words. The list item is not changed.
- The row then says "Searched for: <words>" and offers "Back to the original search", which shows the earlier results from memory, or searches the item's words if they were never searched. It is offered after a failed search with typed words too.
- "See more" lists three more. Loaded results show first; when fewer than three are left, the next page of 10 is asked for (`filter.start`) with the same words and store. Pages are ranked one at a time and only appended, so nothing listed moves. No product is listed twice. At the end it says "No more matches". A page that fails keeps what is listed and offers "Try again". A page with nothing new tries the next, at most 3 per tap. VoiceOver is told how many were added.
- A chosen product stays chosen, with its quantity (held to the newest order limit), until the user picks another or removes it. When new results do not have it in their first three it is shown above them as "Your choice from an earlier search". The remembered choice (R9) is still keyed by the list item's own text, never by typed words.
- One request per row: a newer one aborts the older, and an answer that is not the row's current request is dropped. A whole search skips rows the user has searched meanwhile.
- While the confirmation is open or a send runs (here or on another screen) no search or page starts, and an open field cannot be cancelled. While this screen's own send runs, the whole-list Search and every product and quantity button are off (a send puts its rows back when it ends); a send from another screen leaves them on. Add is off while a row's new results are loading, and a page still loading is dropped when the confirmation opens. The blocks of R10 and the send guard are unchanged.
- Typed words and results are in memory only, never logged or saved, and are dropped by the background wipe (the open field too). A brief inactive state (Control Center, a call) drops results and searched words but keeps text not yet searched with in its open field: Kroger has had no part in it. The background drops it.
- Kroger's shared daily limit (`shared_limit`) stops a whole search, as the other failures that would repeat for every item do.
- After words are sent, VoiceOver is put on the item's name.
- The screen is inside a `KeyboardAvoidingView`, so the bottom bar sits above the keyboard, and the list scrolls the field being typed in to the top of what is left, never past the end of the list, and again when the field moves.
- Tests: send-search.test.ts, match.test.ts, client.test.ts, a11y-source.test.ts, integration/journeys/kroger-search.test.tsx. Keyboard placement, VoiceOver and Dynamic Type are on the manual checklist.

## Test plan

- Unit tests with sanitized fixtures shaped exactly like the documented examples (`lib/grocery/kroger/fixtures.ts`): token response, locations list, products list, cart 204 and the documented error bodies. No real token or id appears in any fixture.
- Network is an injected `fetchImpl`, so no test touches the network.
- `pnpm --filter @skylite/mobile test`, `typecheck` and `lint` pass, and CI runs `pnpm install --frozen-lockfile`.

## Manual checklist (needs the owner)

1. Create an app at developer.kroger.com with redirect URI `skylite://kroger/callback`. If the form refuses a non-https value, stop: the spike (#90) answer is "custom scheme rejected", and the GitHub Pages forwarder in the deferred list is the next step.
2. In OpenSlate: More > Help & about > Labs > turn on Kroger grocery cart. More > Tasks & meals > Grocery store: paste the client id and secret, Save, Connect, sign in with a Kroger account, allow, and see "Connected".
3. Confirm after a force quit that the app is still connected, then wait 31 minutes and send a list to confirm the refresh works with Basic auth on refresh.
4. Enter a ZIP, check that stores appear (this verifies the Locations call with the client credentials token), choose one.
5. Open a shopping list, tap Send to Kroger, check matches show image, size and price with nothing cropped.
6. Include two items, change a quantity, tap Add 2 to Kroger cart, confirm. The same button now reads "View Kroger cart"; open the cart through it and see exactly those items.
6a. Repeat step 6 with a Smith's account and a Smith's store (for example in Utah): "View Kroger cart" opens smithsfoodanddrug.com/cart, and shows the same two items. This is the assumption the banner link rests on (items added through the Cart API appear in the cart on the banner's site) and it has not been checked on a device yet. Also check a store saved before the banner was kept: tapping Search fills in its banner once (and the "choose your store again" hint then goes away).
6b. On a small iPhone at the largest text size, after an unclear answer (turn on airplane mode just after confirming): "View Kroger cart" and "I checked my Kroger cart" are both fully visible, the text above them scrolls, and the store note is there.
7. Disconnect, and check that Settings shows no id, secret or store, and that Send to Kroger asks to connect.
8. Erase all data, and confirm no Kroger key is left (a fresh install shows an empty Grocery store screen).
9. VoiceOver pass over the three screens, and the screensaver coming on while a Kroger sheet is up.
10. Change search on the last row of a long list, in portrait and landscape, on iPad and iPhone: the field and the bottom bar stay above the keyboard (also the floating keyboard). Paste into the field and use dictation: if iOS shows a permission prompt, the app counts as inactive and drops the results, and the typed text stays.
11. See more several times on a common item: no repeats, "No more matches" or further pages, and nothing on screen moves. This checks `filter.start` against the live API.

## Deferred

- Persistent "remember my last choice per item" (needs Kroger's written consent, see A3).
- The https forwarder page, only if Kroger rejects a custom scheme.
- Kroger logo in the Add to Cart button (allowed for non-monetized apps, skipped to avoid any appearance of endorsement).
- Choosing the store on every visit instead of saving it (see A3).
- An iPhone layout pass; this PR targets the iPad.

## Review fixes

Critic findings on PR #261 and where each was fixed. B1 is the rebase onto main (PR #259, Calendar sync); its resolution is in the privacy documents commit.

| Finding | Commit | Test |
| --- | --- | --- |
| B1 PR conflicts with main in PRIVACY.md, docs/privacy-policy.md, data-safety.md | c976377 (rebased onto 9069f8a) | privacy-docs.test.ts ("keeps the docs copy identical", "keeps what the Calendar sync change (#259) added") |
| B2 Sign-in sheet does not block the screensaver | 13390db | auth-session.test.ts (register before open, release on sign-in, cancel and error) |
| B3 Duplicate cart adds | 6fc07bc | send-flow.test.ts (double confirm, unknown outcome keeps Add disabled, acknowledge); client.test.ts ("cart: when the outcome is unknown") |
| N1 Labs off strands the secret and refresh token | 170620d | availability.test.ts ("turning Labs off") |
| N2 Source-text tests replaced by behavioural tests | 8a3fe51, 6fc07bc, fdbabea | session.test.ts, no-leak.test.ts, send-flow.test.ts, oauth.test.ts (look-alike callbacks), client.test.ts (no refresh_token, refresh timeout), availability.test.ts (list button hidden with Labs off) |
| N3 Refresh token loss | fdbabea | client.test.ts ("token refresh: what survives a bad refresh") |
| N4 Store only id and name; backup wording | 45fec7e | store.test.ts, privacy-docs.test.ts |
| N5 Confirm text names the price store and the account store | 6fc07bc | send-flow.test.ts ("the confirmation text") |
| N6 Clamp merged quantities; one at a time on a 400 | 6fc07bc | send-flow.test.ts ("quantities when two items chose the same product", "sending one at a time") |
| N7 Labs switch iOS only; Play listing | 170620d | availability.test.ts ("where the feature is offered") |
| N9 Narrow the network guard; no raw fetch export | 8a3fe51 | no-cloud-code.test.ts (mutation test for client.ts), http.test.ts ("guardFetch") |
| N10 Single flight app level token | fdbabea | client.test.ts ("app level token") |
| N11 Exact callback path; dead @ check; random values import; data-safety item 8; R6 images; grocery settings redirect; loading row label | 8a3fe51, 170620d, 45fec7e, 8cb8bcb | oauth.test.ts, availability.test.ts ("a stale link ... leaves"), send-flow.test.ts ("the spinner row has a spoken label") |

Open, not fixed here: N8, the owner's decision on whether the Add button should ask for the admin PIN.

Known gaps: after an unknown outcome the send guard is kept in memory only, for the life of the app process. If the user leaves the send screen and comes back, the guard still blocks a second send. If the app is closed or killed, or the Keychain is erased, the guard is gone and the screen does not remember that a send may have gone through, so the user must check the Kroger cart themselves. The Basic-auth-on-refresh question stays open until the spike (#90).

## Status

Unit and source tests, typecheck and lint pass. Nothing in R1 to R14 has been run on a device: the sign-in sheet, the Keychain, the screens and the real Kroger API are covered only by the manual checklist above, and by mocks shaped like Kroger's documented examples. The red-first order was bent for the core library (the first tests were written right after the first implementation), and every behaviour above has a test that fails if the behaviour is removed.
