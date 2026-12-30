# Smart Invoice Audit Pipeline

<picture>
  <source media="(max-width: 950px)" srcset="docs/visual-architecture/overview-mobile.png">
  <img src="docs/overview.png" alt="An identical retry returns the original record. Changed content under the same key gives HTTP 409. ERP outage before acceptance gives HTTP 503.">
</picture>

A portfolio lab for accounts-payable screening with synthetic invoices. n8n authenticates webhook requests and calls a local Mock ERP. The ERP checks invoice arithmetic, vendor payment details and purchase-order limits, then records the decision and any mock notification. Use the lab to review decision evidence and retry behavior. It is a reference demonstration with no payment processing or previous client delivery.

<!-- BW-VA1 -->
## Workflow map

The mock ERP records its decision before dispatching local notifications. No funds move.

<picture>
  <source media="(max-width: 950px)" srcset="docs/visual-architecture/workflow-mobile.png">
  <img src="docs/visual-architecture/workflow-dark.png" alt="Smart Invoice Audit · Invoice → JSON request → Mock ERP → Ledger result">
</picture>

[BLACKWALL SVG](docs/visual-architecture/workflow-dark.svg) · [Source references](docs/visual-architecture/SOURCES.md) · [Editable data](docs/visual-architecture/diagram.json)

<details>
<summary>System architecture</summary>

<picture>
  <source media="(max-width: 950px)" srcset="docs/visual-architecture/architecture-mobile.png">
  <img src="docs/visual-architecture/architecture.png" alt="Smart Invoice Audit components and boundaries">
</picture>

[Open architecture SVG](docs/visual-architecture/architecture.svg)

</details>

<!-- /BW-VA1 -->

## Follow the sample invoice

<picture>
  <source media="(max-width: 950px)" srcset="docs/visual-architecture/amount-check-mobile.png">
  <img src="docs/amount-check.png" alt="Ten units at $120 and five at $100 add to $1,700. Adding $150 tax gives $1,850.">
</picture>

The [example invoice](sample-data/valid-clean-invoice.json) has two line items. The arithmetic check adds their extensions and tax. Vendor and purchase-order checks still apply. Compare the [bank mismatch](sample-data/bank-mismatch-fraud-invoice.json) and [budget overrun](sample-data/budget-overrun-invoice.json) fixtures.

## V2 — approved portfolio lab

JK approved V2 on 26 December 2026 after independent review. Tested runtime: `1f2961d651fef367b72de3e53d318b912be3ecc6`. Codex reported 7/7 offline suites and 19/19 guarded live HTTP scenarios, both exit 0. Jay independently reran 7/7 offline suites and 6/6 focused synthetic audit checks, exit 0, on the fetched review subset; the static scan covered that subset. Docker/n8n and the local diagnostic artifact were not independently rerun or rehashed by Jay. The screenshot records the earlier 17-case run. This is a synthetic local portfolio lab, not production financial software or client delivery.

[Latest test evidence](docs/TEST_EVIDENCE.md) · [Review and approval](https://github.com/JK-OmarAI/smart-invoice-audit-pipeline/pull/2).

## Run the demo

Use Node.js 22.13+ and Docker Compose v2. From the repository root:

```powershell
node run-all-tests.js --offline
node tests/e2e/real-n8n-live.js --diagnostic-file "$env:TEMP/invoice-v2-demo.json"
```

Choose a new diagnostic filename each run. The live harness publishes the workflow into a fresh internal-only Docker project, runs synthetic HTTP scenarios, saves a sanitized result before teardown, and removes only that project's resources. Exit codes are 0 for pass, 1 for failure and 2 for a blocked setup.

For an interactive local demo, use the [setup guide](docs/DEMO-GUIDE.md). See [test evidence](docs/TEST_EVIDENCE.md), [architecture](docs/ARCHITECTURE.md) and [readiness](docs/RELEASE_READINESS_MATRIX.md).

## Decision and retry contract

| Case | Result |
| --- | --- |
| Bad type, amount outside bounds or unsupported precision | HTTP 400, no accounting record |
| Line arithmetic, vendor verification or PO limits need review | Recorded audit decision and a durable mock notification |
| Same vendor and invoice ID with the same normalized content | HTTP 200, original record and no additional ledger row or notification |
| Same identity with different material content | HTTP 409, separate rejection audit event and original record preserved |
| ERP unavailable before acceptance | HTTP 503. The sender retries the same invoice ID |
| Mock alert unavailable after commit | Invoice and pending notification stay stored. Replay or ERP startup resumes delivery |

Amounts are reconciled in integer cents, with each extension rounded half-up to cents before summation. Only auto-approved invoices consume the remaining PO amount and SKU quantities. The matching tolerance can send a variance to review. It cannot auto-approve an overrun. See [validation and storage details](docs/ARCHITECTURE.md).

## DocumentOps handoff

[العربية](README.ar.md) · [Existing DocumentOps repository](https://github.com/JK-OmarAI/blackwall-documentops)

An optional authenticated POST `/api/audit/documentops` adds the approved issuer to the standard invoice input. Vendor lookup and normalized name matching must succeed before writing. A mismatch returns 422. Existing routes remain compatible and do not enforce the DocumentOps-specific check. Restrict access to trusted local clients. The mock does not attest to the reviewer's identity.

Run `node run-all-tests.js --offline`. Seven suites passed on Node 24, including cross-route replay, rejection without insertion, conflict and receipt minimization. To exercise both services, install the paired DocumentOps test requirements and run `python scripts/audit_demo.py --audit-root ../smart-invoice-audit-pipeline` from that checkout. Its `docs/audit-demo.mp4` shows real local receipts and a scripted approval. This test bypasses n8n and uses only synthetic records.

The USD 1,850 fixture matched its purchase order. First submission returned 201. Replay returned 200 with one ledger record. Changing the due date returned 409. The receipt exposes decision, invoice number, currency, amount, math, PO match and duplicate status only. Reconcile any ambiguous outcome before retrying. To roll back, pause the paired adapter before reverting the mock. No schema changes.

<picture>
  <source media="(max-width: 950px)" srcset="docs/visual-architecture/handoff-mobile.png">
  <img src="docs/visual-architecture/handoff.png" alt="Two independent outcomes after reviewer approval">
</picture>

[Editable workflow](docs/visual-architecture/handoff.svg) · [Code references](docs/visual-architecture/SOURCES.md)

## Review checks

[Read-only CI](.github/workflows/ci.yml) uses Node 24 and the two pinned mock images. Run **node run-all-tests.js** with Docker and the tags used by docker-compose.yml available locally. The temporary in-memory ledger receives a fresh test key per suite. On Windows, eight suites passed including 19 synthetic HTTP scenarios against isolated n8n. This local result does not establish a GitHub Actions run. An earlier static test value remains in Git history. No production credentials are required.
