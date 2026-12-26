# Architecture

## Request path

The n8n workflow accepts an authenticated JSON webhook and forwards the body to `http://mock-erp:3002/api/audit` with a separate ERP key. It maps a newly recorded invoice to HTTP 200 for webhook callers, forwards explicit 400/409 responses, and returns 503 when the ERP connection fails. The standalone `InvoiceAuditPipeline` client calls the same audit endpoint.

The Mock ERP uses the existing validation, anomaly and PO modules. Direct ledger submissions also enter this evaluation path. Caller-supplied outcomes cannot choose the decision or accounting identity. The authenticated output lists exclude bank account, routing number, tax identity and free-form notes. The n8n workflow disables persistence of successful and failed execution payloads.

## Financial rules

- Accept finite, non-negative JSON numbers. Monetary fields have at most two decimal places and a maximum of 10,000,000 in the invoice currency. Quantities are positive with up to three decimal places and a maximum of 1,000,000 units. An invoice contains 1–100 lines.
- Multiply integer milli-units by integer unit-price cents using exact arithmetic. Round each line half-up to cents, sum rounded lines, and reconcile both subtotal and subtotal plus tax exactly. Malformed values return HTTP 400. A finite arithmetic mismatch is recorded for review or fraud rejection.
- Positive tax on a zero subtotal goes to manual review with `TAX_WITHOUT_SUBTOTAL`, even when the amounts reconcile and the PO matches.
- When the vendor master supplies a routing number, a missing invoice routing number is held with `UNVERIFIED_BANK_DETAILS`. A supplied routing number that differs from the master triggers fraud rejection. For masters without a routing number, account verification still applies.
- Match the PO vendor, currency, status, amounts, SKU unit prices and remaining quantities. Existing auto-approved invoices consume both amount and quantity. Missing or unrecognized PO lines go to review. The amount tolerance is 1% capped at 25 currency units, and tolerance cases are held for review.

## Persistence and failure handling

SQLite stores invoice records, audit events and mock notifications on a named local Docker volume. A write transaction reads existing identity and PO usage, evaluates the invoice, and commits the invoice, audit event and notification row together. Identical replay returns the original decision. A changed normalized identity payload produces an HTTP 409 and a rejection audit event. Review and fraud rows are retained for audit and do not reserve PO funds.

Mock delivery atomically marks a pending notification delivered and saves the delivery event in SQLite. During simulated delivery failure, the invoice remains accepted and the pending notification is retried on replay or ERP startup. This is a local notification queue with no external message sender. If the ERP cannot accept a request, n8n returns 503 and the sender retries the same invoice ID. There is no upstream intake queue while the ERP is unavailable.

## Isolation and limits

The interactive Compose setup binds host ports to loopback. The live verification harness removes host publications and uses a dedicated Docker-internal network with an in-network probe. A new random Compose project owns the isolated test resources. Results are retained outside its teardown.

SQLite durability here covers the local lab and process restart. The demo has no high availability, real ERP or payment integration, or production operation controls. Use a fresh synthetic dataset and keep the lab off a public network.
