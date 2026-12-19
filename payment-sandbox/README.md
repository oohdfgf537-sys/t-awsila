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
