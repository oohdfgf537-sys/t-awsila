# JAYEK security hardening (not deployed)

Production writes, rules deployments, payments and merges are prohibited until explicit approval. No production credentials in tests.

## P0
- Server-generated route quote: bind authenticated rider, coordinates, category, expiry and integer minor-unit fare; consume quote once in an atomic transaction. Fail closed if routing unavailable. Open rides require separate server metering design.
- Atomic assignment: transaction reads ride and driver active-ride lock; verifies eligibility, ban, balance and availability; writes assignment and lock together. Release only on matching terminal ride. Reconcile existing active rides before migration. Disable legacy client assignment only after compatible clients and emulator tests.
- Admin: enforce step-up authentication, least privilege, immutable audit, dual approval for sensitive wallet changes and recovery procedure. No direct production changes.
- Emergency flags: server-enforced freeze new rides and financial mutations independently; preserve active trip safety and support. Audit all toggles.

## Acceptance tests
Use synthetic accounts in Firebase emulator and mocked routing/payment services. Test concurrent accept (same ride and same driver across rides), stale quote, replay, altered fare, unauthorized admin, ledger invariants, emergency freeze, active trip completion and rollback. No live load or real payment tests.

## Release gates
Inspect deployed Firebase rules, IAM, App Check, Cloudflare rate limits and secrets metadata read-only; verify backup restoration in isolation; review test evidence and migration/rollback plan. Obtain explicit owner approval before any production deployment. This document is a plan, not implemented enforcement.
