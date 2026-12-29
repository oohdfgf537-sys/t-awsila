# JAYEK commission settlement backend — staging only
This is a candidate implementation for Firebase Cloud Functions, not deployed or activated.
- Existing project: tawsila-53870; proposed region us-central1.
- Never deploy on Spark plan; Functions deployment requires Blaze. No billing change is authorized by this branch.
- Settings document commissionCardSettings/live must exist with explicitly enabled booleans enabled, issueEnabled, activationEnabled, redeemEnabled; missing settings fail closed. Do not set them true until production deployment is reviewed and tested.
- Separate production collections commissionCardsLive, commissionCardAuditLive, commissionCardRequestsLive, commissionCardCashReceiptsLive, commissionCardRateLive, commissionCardDailyLive; no client access permitted by current repository rules. Confirm deployed rules before any live activation.
- Main admins only issue inactive codes. Each card needs a unique cash receipt acknowledged by the main administrator. Unsold cards may be voided; paid-card refunds need separate workflow. Server keeps no plaintext code. Lost issue response can be reconciled with serials; never recreate codes. No credit beyond debt.
- Initial cap: 1,000 LYD total issued daily; 20 cards per batch; durable rate limits. Auth revocation checked by Admin SDK.
- Local unit tests: npm test --prefix commission-cards-live (6 pass using transaction mock). Real emulator/browser integration and live UI/operational reconciliation still pending. Prior isolated PR #60 is not production code.
- Current demo preview remains unchanged. No live UI, deployment, billing changes, real card creation, receipt recording or wallet modification.
- Do not deploy until integration tests pass, dependencies are reviewed, region/IAM/accounting reporting and deployment plan are confirmed; consider Cloudflare Worker alternative if remaining on Spark.
