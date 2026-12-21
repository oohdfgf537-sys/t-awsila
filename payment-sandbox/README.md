# JAYEK / Ezone Pay sandbox pilot

Never deploy these Firestore rules to the current JAYEK project (tawsila-53870).
No real payments or existing wallet writes. The backend rejects any non-test
Ezone base URL and storage projects outside jayek-payment-sandbox-*.
The production project's Firebase ID token is used only to look up the signed-in
account and read its own driver and staff documents under existing rules.
Only the configured approved pilot driver can use the wallet.
The sandbox uses a separate balance/receipt/order collection; no withdrawals.

## Before enabling
1. Create a new Firebase project, ID beginning jayek-payment-sandbox- (max 30 chars).
   Create the default Firestore database and publish the rules in this directory
   **only to that new project**. For example, from Firebase CLI use the explicit
   new project ID; never deploy these rules with the production project selected.
2. Create a dedicated service account in the new project with Cloud Datastore User
   role on the new project only. No production permissions. Store its JSON key as
   a Cloudflare Worker secret SANDBOX_SERVICE_ACCOUNT_JSON. Do not commit it.
3. Preserve the existing Ezone sandbox API key secret EZONE_API_KEY. Configure
   EZONE_BASE_URL=https://test.ezonepay.ly and FIREBASE_WEB_API_KEY (the existing
   public app API key), SANDBOX_FIREBASE_PROJECT, PILOT_DRIVER_UID (approved test
   account UID), APP_ORIGIN (exact app HTTPS origin, no trailing slash),
   EZONE_TEST_CUSTOMER_PHONE (only a provider-approved synthetic test phone).
4. Deploy worker.mjs to jayek-payment initially disabled. Keep a rollback copy of
   the v1.0.5 Worker. Register Ezone sandbox Paid event (2) at /Webhook/subscribe
   with Url https://jayek-payment.oohdfgf537.workers.dev/webhook/ezone and Event 2.
   **Check existing subscriptions first**; a subscription replaces the previous
   callback for that event. Do not overwrite an unrelated callback. Store
   SecretKey returned by the provider as Worker secret EZONE_WEBHOOK_SECRET.
   Do not send or print it. HMAC is computed using the UTF-8 secret string
   per provider examples, not a decoded key. The API's dummy webhook must never
   credit a wallet; unsupported or unknown order references are rejected.
5. Configure rate limits on sandbox creation and verification; keep pilot
   UID allowlisted. Enable SANDBOX_ENABLED only when all settings are present.
   Do not change production app code until the sandbox endpoint is verified.

## Verification
Run node --test payment-sandbox/worker.test.mjs. This tests mock provider
responses and conditional writes, not real Firebase/Cloudflare deployment.
Use the pilot driver's normal authenticated app session. Open the sandbox
wallet, create one 30 LYD test link, pay using a sandbox payment method, then
verify. Confirm sandboxWallets.balanceMinor = 3000, one sandboxReceipts entry,
and credited sandboxOrders. Replay verification; balance must stay 3000.
Check real wallet balance separately (read-only, no test mutations).
Verify provider webhook delivery with an actual sandbox payment; a dummy event
is intentionally not a valid credit. Test malformed signature returns 401.
Disable SANDBOX_ENABLED if any step fails.

Provider documentation: EzonePay_Api_Docs_Public_v1.4.0.html, payment-link/new,
payment-link/{id}, payment-link/{id}/transactions, and WebhookController.
Firestore atomic commit uses create-only receipt and document version
preconditions. Amounts use integer minor units (100 per LYD), and only a
single paid transaction of the exact amount and currency is accepted.
No client-supplied UID, amount or receipt is trusted during settlement.

## v1.1.1 disabled preflight
Keep SANDBOX_ENABLED=false. Use the existing PAYMENT_TEST_SECRET (minimum
32 characters) in the X-Test-Secret header of POST /sandbox/preflight.
It only reads the pilot's sandbox wallet document and Ezone test configuration;
no wallet credit, order creation, or production write occurs. The response
contains boolean checks and the sandbox method ID, never credentials. A false
subscription-secret comparison may indicate the provider masks the secret or
denies subscription lookup; do not enable until independently verified.
A correctly signed Ezone dummy Paid webhook with a non-JAYEK-SBX reference
returns diagnosticOnly=true, walletCredited=false while disabled. A real
JAYEK-SBX order event remains blocked in disabled mode.
The Worker discovers the unique online method named "ون باي - تجريبي",
passes its ID in IncludedPaymentMethods, and requires the link detail to list
only that method; settlement also requires its exact name. If the live
sandbox API returns a different schema or method name, fail closed and review
with the provider. Do not relax the constraint or switch to a live base URL.
The configured Firebase project must be exactly jayek-payment-sandbox-2026;
the application origin must be https://oohdfgf537-sys.github.io.

## v1.1.2 webhook verification (keep disabled)
The provider-supplied Paid dummy payload may use transactionType=offline.
Only while SANDBOX_ENABLED=false, a correctly signed Paid event with a
non-JAYEK-SBX reference (or null reference) is acknowledged for diagnostics;
it cannot touch Firestore or create a wallet credit. Offline transactions
remain ineligible for actual settlement. All JAYEK-SBX-prefixed events
are blocked while disabled. Missing/invalid signatures still return 401.
Preflight distinguishes HTTP errors, unexpected formats, missing/ambiguous
subscriptions, inactive subscriptions, callback mismatch and absent/mismatched
(or masked) secrets. It accepts documented PascalCase and camelCase fields,
and never exposes the response or key. A failed or masked subscription lookup
does not constitute evidence of verified configuration.
After deploying this version with SANDBOX_ENABLED=false, open the Worker
live logs and send the provider's Paid test event from its sandbox dashboard.
A fresh log line JAYEK_SANDBOX_WEBHOOK_SIGNATURE_VERIFIED_NO_CREDIT confirms
that the Worker verified a signed Paid notification while disabled; no payload,
secret, headers, personal data, or balance is logged by this code. Do not
enable if subscription lookup or actual signature verification is unresolved.
No actual provider or Firebase write is exercised by the unit tests.

## v1.1.3 eligibility and rate limits (disabled rollout)
The preflight response adds a subscription count and counts of numeric 2,
string "2", named "Paid", and other event formats without returning rows,
URLs or secrets. An empty or unrecognized list is NOT success. If it remains
empty, ask Ezone Pay whether the API key and dashboard merchant/environment
are the same and whether the key can list the Paid subscription; do not
replace subscriptions or rotate keys merely to make the check pass.
Signed dummy delivery proves the endpoint and signature at delivery time;
it does not prove the subscription list. Creation now refuses new orders
unless the subscription and secret comparison succeed.

POST /sandbox/status with a valid pilot Firebase ID token is read-only,
including while SANDBOX_ENABLED=false. It verifies the allowlisted driver,
approved role, and absence of a staff document using existing production
rules, projecting only role/approval fields. It does not access balances.
The UI displays the isolated disabled pilot only to the approved account,
does not restore stored payment links while disabled, and never writes
production wallet data. It remains in the draft branch.

Authenticated enabled requests use atomic per-pilot sandboxRateLimits
documents: create 1/minute and 5/day; verify 6/minute and 120/day; balance
15/minute and 300/day (fixed UTC windows). Counters are tested in memory;
actual Firestore write capability is not exercised while disabled.
These limits protect downstream authenticated operations; configure separate
Cloudflare edge limits against unauthenticated traffic before activation.
Run node --test payment-sandbox/*.test.mjs. Keep SANDBOX_ENABLED=false until
the real pilot status, provider subscription, and deployment checks pass.

## v1.1.4 gated activation and edge protection
Keep the existing Worker disabled. Do not merge the draft into the public
app as a way to test the payment backend. The Worker now also requires
PAYMENT_EDGE_LIMITER and EZONE_TEST_PHONE_APPROVED=true before enabled
requests can proceed. The phone flag is an operator's documented confirmation,
not provider verification. Set it only after Ezone Pay confirms the configured
test phone is allowed; reset it before changing that phone. No phone value
is exposed by diagnostics. Preflight's activationConfigReady describes
configuration only, not actual pilot eligibility or a successful settlement.
The existing successful connection and Webhook checks remain unchanged.

The optional-while-disabled rate limiter uses the official Cloudflare Workers
Rate Limiting binding (30 calls per 60 seconds, per location; global route
bucket and per-IP bucket). It runs before Firebase or Ezone upstream calls;
on failure the request stops. The existing Firestore per-driver atomic limits
remain the strict authenticated operation caps. The binding is declared in
wrangler.toml; use a unique namespace in the Cloudflare account. An account
operator must deploy with current Wrangler, preserving existing dashboard
variables and secrets (keep_vars=true), or configure the binding via the
Cloudflare Workers API. Dashboard code-only deployment does not establish
the binding. Do not print or export credentials. Do not enable access gates
that prevent the signed provider callback from reaching the Worker.
Cloudflare docs: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/

### Actual pilot identity (read-only, no deployment of app changes needed)
While signed in as the intended approved driver at the existing official
JAYEK GitHub Pages app, use the browser console to run the following reviewed
snippet. It does not print token, UID, phone, balance, or credentials; the
existing Firebase token only goes to the known JAYEK Worker over HTTPS:

```js
(async () => {
 const u = firebase.auth().currentUser;
 if (!u) return console.log({success:false,error:"LOGIN_REQUIRED"});
 const r = await fetch("https://jayek-payment.oohdfgf537.workers.dev/sandbox/status", {
   method:"POST",
   headers:{Authorization:"Bearer "+await u.getIdToken(),"Content-Type":"application/json"},
   body:"{}",cache:"no-store",redirect:"error"
 });
 const j=await r.json();
 console.log({httpStatus:r.status,success:j.success===true,driverEligible:j.driverEligible===true,
   sandboxEnabled:j.sandboxEnabled===true,livePaymentsEnabled:j.livePaymentsEnabled===true,
   error:j.error||null});
})().catch(()=>console.log({success:false,error:"STATUS_UNAVAILABLE"}));
```

Expected: HTTP 200, driverEligible=true, sandboxEnabled=false,
livePaymentsEnabled=false. A non-pilot, unapproved, or staff account must be
denied. Never copy a Firebase ID token into the chat. No actual balance or
payment is touched. Only after the pilot check, provider-approved test phone,
edge binding verification, and explicit authorization are confirmed should a
controlled sandbox-only credit test be planned.

## v1.1.5 pilot eligibility diagnostics
The read-only status page forces a current Firebase ID token and displays a
fixed, non-sensitive error code. The Worker distinguishes rejected tokens,
API key restrictions, UID mismatch, approval/profile read failure, staff
presence, and staff read failure. It does not return upstream error bodies,
tokens, UID, personal data or balances. Production Firestore rules remain
unchanged. A missing staff document must return 404; permission denied is
NOT proof of absence. No service-account fallback or rule weakening is used.
If AUTH_KEY_CONFIGURATION appears, verify the server's Firebase Web API key
and intended Identity Toolkit permissions with the owner; do not spoof a
referrer or remove restrictions globally. If DRIVER_PROFILE_READ_FAILED or
STAFF_CHECK_FAILED appears, review the deployed (not just repository) rules
and token provider. The actual failure must be observed after deployment;
the diagnostic changes and token refresh alone do not establish the cause.

## Controlled 30 LYD pilot checklist (after real driver status passes)

Operator state: the selected driver has passed the read-only status check.
The configured phone has NOT yet been confirmed by Ezone Pay. Keep
EZONE_TEST_PHONE_APPROVED=false and SANDBOX_ENABLED=false. Do not assume that
a personal phone, a phone from a historical test transaction, or a successful
API response proves authorization for this test. Ask the provider to confirm
the configured phone is authorized for its test environment (or supply a
synthetic test phone); share no credentials in chat or source control.

Edge binding: use Wrangler >=4.36.0 with the reviewed wrangler.toml. Before
deploying, verify the signed-in Cloudflare account, worker name jayek-payment,
and that namespace 580103 is reserved exclusively for this Worker. The
manifest keeps dashboard variables and fixes both activation flags to false.
Do not use a different worker or a production environment. After deployment
recheck the flags and run the read-only preflight:
```powershell
$s = Read-Host "Enter PAYMENT_TEST_SECRET" -AsSecureString
$k = [System.Net.NetworkCredential]::new("",$s).Password
Invoke-RestMethod -Uri "https://jayek-payment.oohdfgf537.workers.dev/sandbox/preflight" -Method Post -Headers @{"X-Test-Secret"=$k} | ConvertTo-Json -Depth 10
Remove-Variable k,s -ErrorAction SilentlyContinue
```
Require success=true, testMethodId=103, both webhook checks true, and
activationChecks.edgeRateLimiterConfigured=true. The phone approval should
remain false until provider confirmation. The edge counter is approximate
and per Cloudflare location; do not represent it as an exact global limit.
The sandbox Firestore per-driver counters provide the strict operation caps.

Local rehearsal (safe, no credentials or external calls):
```sh
node --test payment-sandbox/*.test.mjs
```
pilot-flow.test.mjs exercises the full Worker HTTP routes with generated
credentials, mocked Google/Ezone transport, and in-memory conditional writes.
It checks the disabled preflight and blocked payment routes, one 30 LYD
sandbox-only link (method 103), second creation rate limit, pending state,
invalid signature, blocked signed callback while disabled, simultaneous
signed callback and authenticated verification, one receipt, one credit of
3000 minor units, and replay without any additional credit. Production
identity/profile requests are read-only, all commits go to fake sandbox
documents, and no network request is performed.

Future live sandbox-only rehearsal (NOT authorized by this checklist):
1. Record provider phone approval and rerun the read-only preflight with
   activationConfigReady=true and sandboxEnabled=false. Confirm actual
   driver eligibility, deployed edge binding, dedicated Firebase IAM
   separation, and the signed webhook. Obtain explicit permission before
   enabling the sandbox flag. Keep live payment paths permanently disabled.
2. Use the isolated pilot UI in the draft branch, not production wallet
   controls. Read the initial sandbox balance B. Create exactly one 30 LYD
   order; verify the checkout visibly offers only the provider test method.
   Stop if it offers a real payment method or requests real funds.
3. Pay with provider-approved test credentials only. Wait for signed callback
   or manual verification. Confirm exactly one receipt and a balance of
   B + 3000 minor units in the sandbox project. Verify again and confirm
   duplicate=true and identical balance. If a creation result is ambiguous,
   inspect the existing sandbox order; do not blindly create another link.
4. Disable SANDBOX_ENABLED after the controlled run. Confirm no production
   write, no unexpected orders, and no live payment activation. Keep PR 58
   draft until all evidence is reviewed. Record only non-sensitive outcomes,
   never provider keys, Firebase tokens, phone numbers or checkout links.

## v1.1.6 historical test link audit (read-only)

The operator reported a successful manual sandbox checkout for link 26982,
30 LYD, using the test method only. This is not a JAYEK-created wallet order
and must never be imported or credited. The actual server-side result remains
unverified until the following diagnostic is run against the deployed Worker.
Keep SANDBOX_ENABLED=false and EZONE_TEST_PHONE_APPROVED=false.
The supplied Ezone v1.4.0 document specifies Customer.PhoneNumber but does not
specify whether it has a trunk zero. The checkout observation supports
comparison of 09xxxxxxxx and 9xxxxxxxx (also +2189xxxxxxxx), without changing
the outbound API payload or recording formal provider approval. The diagnostic
compares the returned transaction phone against the configured phone, but never
returns either value. An absent number is not a match.

Deploy only worker.mjs to the existing jayek-payment Worker, preserving all
existing secrets, variables and the deployed PAYMENT_EDGE_LIMITER binding.
Do not merge this draft. Then check the public root version 1.1.6-sandbox
and sandboxEnabled=false, and run the existing authenticated preflight again.
Audit with the same local PowerShell secret variable:
```powershell
Invoke-RestMethod -Uri "https://jayek-payment.oohdfgf537.workers.dev/sandbox/audit-26982" -Method Post -Headers @{"X-Test-Secret"=$k} | ConvertTo-Json -Depth 10
```
Only three provider GET requests are performed: link detail, successful
transactions, and available-method lookup. No Firebase call or write occurs.
The route accepts no caller-selected link ID and is available only with
payments disabled, the test secret and deployed edge binding. Success
requires exactly one online transaction of 30 LYD, test-only method ID 103
and matching name, matching link detail, and matching normalized phone.
walletCreditEligible, walletCredited, sandboxEnabled and livePaymentsEnabled
remain false. If the API key cannot access the dashboard-created link (e.g.
isolation to own transactions), report the failure and ask Ezone about read
access. Do not broaden key permissions or rotate secrets automatically.
If the link detail does not return restricted methods or phone information,
do not relax verification. The earlier manual link should be disabled by its
operator after use. Remove this fixed historical audit route before launch.

Local verification: node --test payment-sandbox/*.test.mjs (30 tests).
No provider or Firebase network traffic is generated by these tests.

### v1.1.7 provider HTTP diagnostics
The historical audit reports individual HTTP statuses for link detail,
transactions, and payment-method lookup in providerChecks, even when one
request fails. Null status means network/invalid response; only allowlisted
error labels are returned. No raw response, identifiers other than the fixed
link, credentials or phone numbers are returned. A 403/404 on the manually
created link while payment method lookup succeeds is consistent with missing
access or isolation, but the status alone does not establish the cause.
Never broaden credentials, credit the historical link, or enable payments
to resolve this diagnostic. Repeat the same audit command after deploying.

### v1.1.8 comparison with the API-created control link

EzonePay v1.4.0 PaymentLinkController documents GET
/payment-link/{paymentLinkId} and GET /payment-link/{paymentLinkId}/transactions
with PageNumber and PageSize. The existing audit used those exact paths.
The operator observed 404 for the manual link detail (26982), 200 for
transactions, and 200 for the method list. HTTP 200 alone does not establish
a paid transaction, and the documentation does not establish that the
manual link is outside this key's scope. The previously API-created link
26976 is a known historical control (its successful transaction was observed
in the earlier test). Both links may now be expired. Do not create another
or modify the links merely to debug their reads.

The same /sandbox/audit-26982 diagnostic now reads both fixed IDs, the
two corresponding successful-transaction pages and the payment-method
lookup (five GETs only). It reports sanitized manual/control summaries:
status, exact ID match, pagination validity, item count, total count,
hasNext, and whether a single transaction matches the expected test amount,
currency and method. No customer values or raw provider payloads are returned.
The control is comparison evidence only; even a positive control never
substitutes for missing manual details or grants wallet credit.

Interpret comparisonResult:
- manual-detail-not-found-control-readable: the documented detail route works
  for the API-created control; manual link visibility differs. Ask Ezone
  to identify the cause (scope, deletion, account or other visibility).
- both-details-not-found: inconclusive; Ezone must verify the historical IDs
  and access. Do not substitute another undocumented endpoint.
- both-details-readable: evaluate the manual transaction and phone checks.
- control-detail-not-found-manual-readable or inconclusive: inspect the
  per-request status and shape indicators; no conclusion about permissions.
A valid page with zero items means no successful transactions were returned
to this key, not proof that an observed checkout was unpaid.
Keep all activation flags false and do not modify permissions.

## Driver wallet local rehearsal (UI only, payment flags unchanged)

The draft branch wallet-ui.js now offers an explicitly labelled local
simulation to the selected driver after a successful read-only status check
returns sandboxEnabled=false. The real payment controls stay hidden and
disabled. The simulated balance and ledger live only in memory in the
open dialog; no localStorage, network, Firebase write, provider link, or
actual sandbox balance is used. Closing the dialog, signing out, switching
account, or resetting the simulation discards its data.

To rehearse, select 30, 50, 100 or 200 LYD, create a fictional order, confirm
the simulation, then repeat the confirmation using the dedicated replay
button. Exactly one ledger entry appears per fictional order, and replay
does not change the amount. The amount is zero until confirmation; invalid
amounts, ineligible driver, and inactive dialog cannot credit the simulation.
This is a UI rehearsal, not evidence of real provider settlement or production
readiness. Tests exercise the UI with fake DOM/session/network and retain the
existing full Worker route and duplicate-credit mock tests:
    node --test payment-sandbox/*.test.mjs

Do not publish or merge the full draft solely to expose this rehearsal.
No Worker deployment is needed for this UI-only change. Keep
SANDBOX_ENABLED=false and EZONE_TEST_PHONE_APPROVED=false until the provider
responds and all required operational checks are confirmed.

## v1.1.9 display-only payment-method logos

The simulation can obtain the merchant's online payment-method catalog
from the documented sandbox GET /LookUp/paymentMethods, using the approved
pilot's read-only authenticated POST /sandbox/methods. The edge binding
is mandatory; SANDBOX_ENABLED must still be false. This only reads the
provider catalog and driver identity/profile; no settlement or balance
operation is possible. All cards are explicitly display-only and disabled.
No method selector can change the existing restriction to test method 103.
Only logo URLs on the previously observed official provider CDN
https://cdn.ezone.ly/assets/icons/payment/ with approved image extensions
and no credentials/query/fragment are rendered. Unrecognized URLs show
the method name without an image; no fabricated logos. Browser image loads
are read-only and omit the referrer. The local simulation itself remains
memory-only and does not issue create, verify, or balance requests.
The actual catalog contents and images must be checked after deployment;
mock tests verify only the structure and safety. Keep PR 58 draft and
activation flags false. Deploy the Worker only if the operator wants to
test this read-only catalog; the UI is still in the draft branch.


### 30 LYD pilot wallet UI (branch only; no deployment)
The existing driver's wallet dialog uses the v1.1.9-sandbox routes. When disabled it remains simulation-only. When enabled after separate approval, it checks the authenticated driver's eligibility, reads only the isolated balance, requests exactly 3000 LYD minor units, and validates the checkout origin, amount, currency and order ID. An explicit confirmation is required. A browser Web Lock and per-driver persisted intent prevent creating a second link on the same browser; an ambiguous create response or corrupted/legacy record blocks further creation. No token is persisted. The known order is retained after credit so repeated verification shows the server's duplicate result and the isolated balance. Do not clear the stored intent to retry an ambiguous request; reconcile server-side first. Browser storage is not a substitute for server-side receipt/transaction uniqueness; this pilot is limited to a single driver and one device for the approved test.

Run locally: `node --test payment-sandbox/*.test.mjs`. The route-level test uses generated credentials, in-memory Firestore and mocked Ezone responses, including simultaneous signed webhook and manual verification; no real provider or Firebase requests occur. UI tests exercise disabled mode, 30 LYD creation, pending verification, 0→30→30 balance, reopening, duplicate creation, ambiguous response, invalid link and shared browser storage. Keep SANDBOX_ENABLED=false in deployment during review. Live payments remain disabled; do not merge or deploy until explicitly approved.

### v1.1.10-sandbox recovery review — not deployed
Evidence: a 503 was observed after the provider created a link, and the isolated order remained creating. v1.1.9's post-create detail check returns TEST_METHOD_UNVERIFIED (503) if the exact reference/id/amount/currency or method list is not confirmed. Firebase storage failures are also 503. The invocation log alone does not establish which condition failed. Do not claim a timezone bug is proven: the supplied Ezone v1.4.0 document declares ExpiresAt as DateTime? on creation and a string in detail, without a timezone convention. Keep the original UTC ISO submission and original one-hour deadline. Explicit offsets must match; an unzoned provider wall-clock string is accepted only if it exactly matches the requested UTC wall clock (within 2 seconds). This is a comparison, not proof of the provider's timezone. A mismatch or expired order is never reopened by guessing offsets.

Keep SANDBOX_ENABLED=false; set SANDBOX_NEW_PILOT_APPROVED=false. For the observed legacy orphan, set SANDBOX_RECOVERY_ORDER_ID to its exact order reference before any subsequent activation. Never remove the migration guard or approve a new pilot until the existing provider link is reconciled and explicitly approved. The create route now uses a permanent pilot-level atomic intent document in addition to the random order ID, blocking concurrent or subsequent creation across devices. The candidate provider link ID is saved before the detail check; no URL is exposed until verified.

After separate approval to deploy the Worker in disabled mode, use POST /sandbox/audit-order with X-Test-Secret and JSON { "orderId": "<existing reference>", "linkId": <optional dashboard numeric link ID> }. Without linkId it uses the saved candidate ID or up to five bounded pages of the documented exact-amount list, requiring a unique exact reference. The response contains only sanitized check results, no checkout URL, secret, phone, or balance writes. Review method list cardinality/ID/name, reference, amount and currency, usage and expiry. A method object with only ID is acceptable solely when it equals the single active named sandbox method in the independently fetched catalog; conflicting name, missing ID or extra methods fail closed. If provider returns null/empty methods, request provider clarification rather than defaulting to unrestricted payment.

POST /sandbox/recover is available only with active sandbox gates, authenticated approved pilot, matching order reference, ready webhook, and unexpired, unpaid, single-use, enabled provider link of the exact amount/currency and verified sandbox method. It reads the existing link and conditionally saves pending state; it never sends a new payment-link POST or credits a wallet. Expired link returns expired without URL or writes to the order. Verification of a successfully recovered pending order still runs normal receipt/transaction checks. The diagnostic route is read-only and runs while disabled. Current public UI v2 does not expose this recovery route; optional v3 UI mode check must recognize 1.1.10 in a separately reviewed coordinated release. Do not clear a browser's existing creating intent or navigate to a found link before reconciliation.

Run node --test payment-sandbox/*.test.mjs (44 passing in this review, all upstream mock fixtures and no real provider/Firestore actions).

### Expired-order reconciliation (v1.1.13-sandbox; read-only)

After separately approved deployment, keep SANDBOX_ENABLED=false and use the
operator-authenticated POST /sandbox/audit-expired-order with orderId and
linkId. Example existing pilot order:
```json
{"orderId":"JAYEK-SBX-<existing-order-id>","linkId":27018}
```
Requires X-Test-Secret and the configured edge limiter. Verifies the stored
pilot order and matched provider detail/expiry; reads documented first-page
successful transactions and rechecks detail and order revision. Never calls
payment-link/new, writes Firestore, releases a lock or settles a transaction.
An empty consistent response is only "no-successful-transactions-observed",
not proof that no pending or future transaction exists. All outcomes require
manual review; pagination inconsistencies and provider failures are never
treated as zero. Does not return transaction or customer identity details.
EZONE_INCLUDED_FLAGS_CONFIRMED remains false until the provider confirms the
meaning of isIncluded. This diagnostic does not require that flag to run.

### Expired-order archival (v1.1.14-sandbox; NOT activation)

Only after Ezone explicitly confirms that no pending or late payment can
settle on that exact expired link, and the operator separately approves the
archive, configure SANDBOX_EXPIRED_ORDER_CONFIRMED with the exact old order
reference. Keep SANDBOX_ENABLED=false and SANDBOX_NEW_PILOT_APPROVED=false.
The protected POST /sandbox/archive-expired-order requires orderId, linkId,
and confirmArchive=true. It rechecks the provider, checks the current pilot
lock points to that order, and atomically archives the isolated sandbox order
with its lock retained. It does not unlock the pilot, create links, or credit
wallets. If the lock is absent or different, stop and investigate manually.
Repeated requests cannot archive twice. Any successful transaction, inconsistent
pagination, upstream failure or state change prevents archival. The subsequent
new-pilot rollover is a separate operation requiring separately reviewed code
and authorization; do not manually remove the lock.

### Approved one-time rollover (v1.1.15-sandbox; default disabled)

Do not activate until the old order was actually archived, Ezone confirmed
no pending/late payment and the effective meaning of isIncluded, and the
operator separately approved exactly one 30 LYD test.
The exact prior order reference must match SANDBOX_RECOVERY_ORDER_ID,
SANDBOX_EXPIRED_ORDER_CONFIRMED and SANDBOX_ROLLOVER_ORDER_ID. The existing
sandbox, new-pilot, phone, method-confirmation, driver and webhook checks
remain mandatory. An additional fresh successful-transaction audit precedes
an atomic old-order/lock precondition and reservation of the new order.
A repeat request or missing/mismatched lock fails before provider creation.
Do not clear or delete locks by hand. No production integration is enabled.

### Independent one-time proof (v1.1.16-sandbox)

Operator-approved independent test uses the documented IncludedPaymentMethods
request and verifies the observed returned method flags. It makes no claim
that undocumented flags were confirmed by the provider, and never enables
the normal wallet routes. Keep SANDBOX_ENABLED=false. Only after operator
approval, set SANDBOX_INDEPENDENT_PROOF_APPROVED=true; test-phone approval
and edge limiting remain required. POST /sandbox/proof-create with
X-Test-Secret and {"confirmIndependentProof":true}. It reserves a separate
one-time lock before provider creation. Inspect the checkout: only the
named test method may be used; do not use live payment methods or real funds.
POST /sandbox/proof-verify with X-Test-Secret and the returned proofOrderId.
Successful verification records a separate proof receipt only, never a
driver wallet credit. Do not retry creation after an ambiguous failure.
The existing expired order, pilot lock, and original approval flags are
unchanged. The independent proof does not authorize production or normal
sandbox activation.

### Independent proof wallet display (v1.1.17-sandbox)

With the existing independent proof flag enabled and SANDBOX_ENABLED=false,
the selected approved driver can read /sandbox/proof-wallet using Firebase
authentication. The displayed balance is derived from the already verified
independent proof receipt, not from a new transfer, a client-side counter
or the actual driver wallet. A matching receipt displays exactly 30 LYD,
and any mismatch is rejected. No new payment or balance write occurs.
The browser hides the local simulation when this verified proof view is
available. It has no payment or withdrawal controls.
