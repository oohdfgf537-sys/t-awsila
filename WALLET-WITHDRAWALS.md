# JAYEK wallet refunds

This feature requests a refund of actual paid credit from an approved driver's positive wallet balance. It does not integrate payments.

1. Driver selects a positive amount and submits a request. Only one pending/reserved request per driver is permitted.
2. Admin verifies receipts and determines whether the requested amount is refundable (not promotional or complimentary credit, not already reversed/refunded). Legacy wallet data does not distinguish paid from complimentary balance. This verification is manual, not automated.
3. Admin reserves the amount in a Firestore transaction. The wallet debit and immutable request details are linked by rules.
4. The same admin delivers the funds manually and records the actual payment reference. Do not initiate payment before successful reservation; use the request ID as a unique external reconciliation reference.
5. A pending request can be rejected without changing the balance. A reserved request must be reconciled manually if payout fails; there is no automatic refund or reversal mechanism for reserved funds. Do not use the existing top-up reversal to settle a withdrawal.

Before production:
- Run Firestore emulator tests and verify the UI with a test-only driver and admin.
- Review the currently deployed Firebase rules against this branch; deploy the updated rules to the correct project BEFORE deploying the new web UI.
- Do not enable real cash payouts without a verified paid-credit ledger or manual receipt reconciliation, operator procedures and backups.
- The new script has a versioned URL. The app must be refreshed to obtain the new UI.
