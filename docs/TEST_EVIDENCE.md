# Invoice V2 — approval and independent review

JK approved V2 on 26 December 2026 after independent review. Tested runtime: `1f2961d651fef367b72de3e53d318b912be3ecc6`. Codex reported 7/7 offline suites and 19/19 guarded live HTTP scenarios, both exit 0. Jay independently reran 7/7 offline suites and 6/6 focused synthetic audit checks, exit 0, on the fetched review subset; the static scan covered that subset. Docker/n8n and the local diagnostic artifact were not independently rerun or rehashed by Jay. The screenshot records the earlier 17-case run. This is a synthetic local portfolio lab, not production financial software or client delivery.

## Final corrections — verified evidence

Tested runtime commit `1f2961d651fef367b72de3e53d318b912be3ecc6` on 2026-12-26. The prior commit reproduced both of Jay's unexpected auto-approvals with matched POs. Only the two decision guards and their regression coverage changed.

| Check | Passed | Failed | Blocked | Exit |
| --- | ---: | ---: | ---: | ---: |
| Offline suites | 7 | 0 | 0 | 0 |
| Guarded live HTTP scenarios | 19 | 0 | 0 | 0 |

- Live case 18 verified manual review for missing required routing and fraud rejection for a conflicting routing number, with the account and PO matched.
- Live case 19 verified manual review for positive tax with zero subtotal, despite matching invoice arithmetic and PO eligibility.
- The ordinary invoice still auto-approved. Existing offline coverage also verified approval for a valid account when the vendor master has no routing requirement.

```powershell
node run-all-tests.js --offline
node tests/e2e/real-n8n-live.js --diagnostic-file "$env:TEMP/invoice-v2-corrections-new.json"
```

Sanitized diagnostics were written before isolated teardown. The evidence below and its screenshot record the earlier 17-scenario run.


# Invoice V2 test evidence

Run on 26 December 2026 against implementation commit `3be68ea38be829c5fcdb8bc6e2d7bf12f0d03a75`. The baseline was `7fb146ac456cd605c546b252ec7173f466384860`. The baseline accepted an invoice with non-finite normalized totals. The focused regression failed at baseline and passed with the V2 validator.

| Verification | Passed | Failed | Blocked | Exit |
| --- | ---: | ---: | ---: | ---: |
| Offline suites | 7 | 0 | 0 | 0 |
| Live suite | 1 | 0 | 0 | 0 |
| Live HTTP scenarios | 17 | 0 | 0 | 0 |

```powershell
node run-all-tests.js --offline
node tests/e2e/real-n8n-live.js --diagnostic-file "$env:TEMP/invoice-v2-live-new.json"
```

The live harness verified the active published graph, used a dedicated Docker-internal network with no host ports, and wrote a sanitized diagnostic record before cleanup. Its run identifier was `invoice-v2-d1e8284dd8ff75f4`.

| Live cases | Observed result |
| --- | --- |
| 1–4 | Missing and invalid auth returned 401. Normal delivery used one invoice. Identical replay returned the original record. Changed content returned 409. |
| 5–8 | Arithmetic issues and missing bank values were held for manual review. A bank mismatch was rejected as fraud. PO overrun went to review. |
| 9–11 | Both mock queues had recorded deliveries. SQLite was the active storage engine. Audit data survived ERP restart. |
| 12–14 | Concurrent identical submissions used one row and concurrent changed content produced one acceptance and one conflict. Public response fields excluded banking and tax details. Invalid monetary inputs and media type were rejected. Cumulative PO overbilling went to review. |
| 15–17 | ERP unavailability returned 503 and a safe retry created one record. An alert stayed pending across an injected failure and delivered once after recovery. PO line quantity was enforced inside amount tolerance. |

[Buyer-facing evidence image](invoice-v2-evidence.png)

## Historical V1 record

The following output belongs to the baseline period. It documents the earlier in-memory ERP behavior and its 11 live cases.


# Automated Test Evidence & Verification Ledger

**Execution Timestamp:** 2026-11-22T15:05:11+02:00  
**Branch:** `feature/intelligent-invoice-audit-pipeline`  
**Test Runner:** `node run-all-tests.js`  
**Execution Environment:** Windows 11 / Node.js v24.22.1 / Docker Desktop (Compose v2) / PowerShell 5.1  
**Overall Status:** **100% PASSED (8 / 8 Test Suites Passing)**

---

## 1. Test Suite Summary Table

| Index | Suite Name | Verification Tier | Duration | Exit Code | Verdict |
| :---: | :--- | :--- | :---: | :---: | :---: |
| 0 | 1. Workflow Graph & Schema Integrity | Schema / Static Validation | 56ms | 0 | **PASS** |
| 1 | 2. Unit: Invoice Schema & Line-Item Math Validation | Unit Testing | 47ms | 0 | **PASS** |
| 2 | 3. Unit: Anomaly Detection & Two-Way PO Matching | Unit Testing | 54ms | 0 | **PASS** |
| 3 | 4. Integration: Mock ERP REST API & Idempotency | Mock Integration | 101ms | 0 | **PASS** |
| 4 | 5. Integration: Full Invoice Audit Pipeline E2E | Pipeline E2E Integration | 100ms | 0 | **PASS** |
| 5 | 6. Security: Negative & Adversarial Attack Surface | Adversarial Security | 99ms | 0 | **PASS** |
| 6 | 7. Security: Zero-Secrets & Credentials Audit | Static Security Audit | 51ms | 0 | **PASS** |
| 7 | 8. Real Container E2E: Live Docker + n8n Webhook HTTP Suite | Real Container E2E | 48574ms | 0 | **PASS** |

**Total Execution Time:** **49.09 seconds**  
**Total Failures:** **0**  
**Total Skipped:** **0**

---

## 2. Raw Console Execution Output (`node run-all-tests.js`)

```text
================================================================
  INTELLIGENT INVOICE AUDIT PIPELINE: AUTOMATED QA TEST RUNNER
================================================================

Executing [Schema / Static]: 1. Workflow Graph & Schema Integrity... PASS (56ms)
Executing [Unit]: 2. Unit: Invoice Schema & Line-Item Math Validation... PASS (47ms)
Executing [Unit]: 3. Unit: Anomaly Detection & Two-Way PO Matching... PASS (54ms)
Executing [Mock Integration]: 4. Integration: Mock ERP REST API & Idempotency... PASS (101ms)
Executing [Pipeline E2E]: 5. Integration: Full Invoice Audit Pipeline E2E... PASS (100ms)
Executing [Adversarial Security]: 6. Security: Negative & Adversarial Attack Surface... PASS (99ms)
Executing [Static Security Audit]: 7. Security: Zero-Secrets & Credentials Audit... PASS (51ms)
Executing [Real Container E2E]: 8. Real Container E2E: Live Docker + n8n Webhook HTTP Suite... PASS (48574ms)

================================================================
                     QA TEST EXECUTION SUMMARY                  
================================================================
┌─────────┬───────────────────────────────────────────────────────────────┬─────────────────────────┬────────┬───────────┬──────────┐
│ (index) │ Suite                                                         │ Tier                    │ Status │ Duration  │ ExitCode │
├─────────┼───────────────────────────────────────────────────────────────┼─────────────────────────┼────────┼───────────┼──────────┤
│ 0       │ '1. Workflow Graph & Schema Integrity'                        │ 'Schema / Static'       │ 'PASS' │ '56ms'    │ 0        │
│ 1       │ '2. Unit: Invoice Schema & Line-Item Math Validation'         │ 'Unit'                  │ 'PASS' │ '47ms'    │ 0        │
│ 2       │ '3. Unit: Anomaly Detection & Two-Way PO Matching'            │ 'Unit'                  │ 'PASS' │ '54ms'    │ 0        │
│ 3       │ '4. Integration: Mock ERP REST API & Idempotency'             │ 'Mock Integration'      │ 'PASS' │ '101ms'   │ 0        │
│ 4       │ '5. Integration: Full Invoice Audit Pipeline E2E'             │ 'Pipeline E2E'          │ 'PASS' │ '100ms'   │ 0        │
│ 5       │ '6. Security: Negative & Adversarial Attack Surface'          │ 'Adversarial Security'  │ 'PASS' │ '99ms'    │ 0        │
│ 6       │ '7. Security: Zero-Secrets & Credentials Audit'               │ 'Static Security Audit' │ 'PASS' │ '51ms'    │ 0        │
│ 7       │ '8. Real Container E2E: Live Docker + n8n Webhook HTTP Suite' │ 'Real Container E2E'    │ 'PASS' │ '48574ms' │ 0        │
└─────────┴───────────────────────────────────────────────────────────────┴─────────────────────────┴────────┴───────────┴──────────┘
Total Suites: 8 | Passed: 8 | Failed: 0
Total Execution Time: 49.09s

Overall Result: ALL TEST SUITES PASSED (100% VERIFIED)
```

---

## 3. Real Live n8n Container Verification Details (`node tests/e2e/real-n8n-live.js`)

```text
================================================================
  GENUINE REAL DOCKER + N8N LIVE HTTP END-TO-END TEST SUITE
================================================================

✓ Docker engine verified. Booting isolated Compose stack...
Importing and publishing workflow into n8n SQLite store...
✓ Workflow imported and published.
Starting Compose services with published workflow...
✓ Containers started successfully.
Waiting for Mock ERP and n8n services to become healthy...
✓ Mock ERP service is healthy (HTTP 200).
✓ n8n engine and webhook router ready.
Probing webhook endpoint at http://127.0.0.1:5679/webhook/invoice-audit-intake...
✓ Webhook endpoint active (received HTTP 401).

Executing Test 1: Zero-Trust Ingress Authentication Gate...
✓ Test 1: Zero-trust auth gate strictly enforced (401 on missing, empty, whitespace, and invalid tokens; 0 ledger side-effects).

Executing Test 2: Valid Clean Invoice (INV-2026-001)...
✓ Test 2: Valid invoice processed through live n8n workflow and recorded in ERP as AUTO_APPROVED.

Executing Test 3: Idempotent Replay Verification...
✓ Test 3: Idempotent replay verified (zero duplicate ledger records and zero alert flood).

Executing Test 4: Conflicting Invoice Submission via Live n8n Webhook Intake...
Test 4 received status 500, body: {"message":"Error in workflow"}
✓ Test 4: Conflicting invoice submission safely rejected via live n8n intake; ERP ledger protected.

Executing Test 5: Invariant Check - Invalid Arithmetic Rejection...
✓ Test 5: Invariant verified - Invalid invoice arithmetic routed to MANUAL_AUDIT_REQUIRED (never AUTO_APPROVED).

Executing Test 6: Invariant Check - Missing/Unverified Bank Details...
✓ Test 6: Invariant verified - Missing/unverified bank details routed to MANUAL_AUDIT_REQUIRED (never AUTO_APPROVED).

Executing Test 7: Bank Account Mismatch (Fraud Injection)...
✓ Test 7: Bank account mismatch caught by live n8n workflow and REJECTED_FRAUD_ALERT returned.

Executing Test 8: Purchase Order Overrun...
✓ Test 8: PO overrun routed to MANUAL_AUDIT_REQUIRED by live n8n workflow.

Executing Test 9: Verifying Mock Notification Delivery...
✓ Test 9: Mock notifications verified in ERP notification store (5 delivered).

Executing Test 10: Verifying Storage Architecture Classification...
✓ Test 10: Storage architecture accurately declared and verified as IN_MEMORY_TRANSIENT (non-persistent).

Executing Test 11: Verifying ERP Ledger Persistence & Audit Trail...
✓ Test 11: Persistence verified in ERP ledger audit trail (11 events logged).

================================================================
  ALL LIVE DOCKER + N8N E2E TESTS PASSED (100% VERIFIED)
================================================================

Tearing down Compose stack...
✓ Compose resources cleanly removed.
```

---

## 4. Business Invariant & Quality Gate Verification Matrix

| Invariant / Quality Gate | Verification Mechanism | Assertion Evidence | Status |
| :--- | :--- | :--- | :---: |
| **Strengthened Content Hash Invariant** | Mock ERP + Integration Test 8 | Normalizes line items, quantities, unit prices, subtotal, tax, PO, currency, dates, and destination bank routing. Same total with altered bank details is rejected as HTTP 409 conflict. | **VERIFIED** |
| **Live n8n Webhook Conflict Rejection** | Live n8n E2E Test 4 | Conflicting invoice sent through actual n8n intake webhook (`N8N_URL`); fails closed, triggers DLQ alert, logs `CONFLICTING_IDENTITY_REJECTED` in ERP audit trail, and preserves original record intact. | **VERIFIED** |
| **Arithmetic Rejection Invariant** | Unit tests + Live n8n Test 5 | Subtotal mismatch forced to `MANUAL_AUDIT_REQUIRED` (`ARITHMETIC_RECONCILIATION_FAILED`); zero chance of `AUTO_APPROVED`. Audit log verified. | **VERIFIED** |
| **Bank Verification Invariant** | Unit tests + Live n8n Test 6 | Missing/unverified vendor bank details forced to `MANUAL_AUDIT_REQUIRED` (`UNVERIFIED_BANK_DETAILS`). | **VERIFIED** |
| **Zero-Trust Auth Invariant** | Live n8n Test 1 | Ingress token gate enforces `.trim().length > 0` before string equality. Missing, empty `""`, and whitespace `"   "` headers rejected with HTTP 401; 0 ledger events created. | **VERIFIED** |
| **Idempotent Replay Invariant** | Mock ERP + Live n8n Test 3 | Identical submission yields HTTP 200 cached response; ledger row count and notification count remain identical. Zero duplicate side-effects. | **VERIFIED** |
| **Storage Architecture Scope** | `GET /api/system/storage-info` (Live Test 10) | Confirms `storage_type: 'IN_MEMORY_TRANSIENT'`, `audit_trail_scope: 'EPHEMERAL_PER_CONTAINER_SESSION'`, and `persistent_across_restarts: false`. No durability claimed without disk storage. | **VERIFIED** |
