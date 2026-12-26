# Smart Invoice Audit Pipeline

A portfolio lab for accounts-payable screening with synthetic invoices. n8n authenticates webhook requests and calls a local Mock ERP. The ERP checks invoice arithmetic, vendor payment details and purchase-order limits, then records the decision and any mock notification. Use the lab to review decision evidence and retry behavior. It is a reference demonstration with no payment processing or previous client delivery.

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
