# Invoice V2 readiness

**READY FOR INDEPENDENT RE-REVIEW.** The implementation passed seven offline suites and all 19 live HTTP scenarios in a disposable, internal-only Docker lab. The baseline's 11 live scenarios were retained and extended, including the two cases raised by Jay. See [test evidence](TEST_EVIDENCE.md).

| Gate | Observed scope |
| --- | --- |
| Financial integrity | Finite JSON numbers, bounded precision and exact integer-cent reconciliation. Invalid amounts are rejected before accounting writes. |
| Validation parity | The standalone client and published n8n workflow use one authoritative ERP audit endpoint. |
| Durability and idempotency | SQLite retained audit state across restart. Concurrent replay committed one invoice. Changed content returned HTTP 409. |
| Purchase orders | Vendor, currency, status, cumulative amount and ordered SKU quantities controlled auto-approval. Overruns and insufficient line evidence went to review. |
| Recovery and privacy | ERP outage rejected unaccepted intake for a safe retry. A pending mock alert survived and delivered once. Banking and tax fields stay out of ledger responses. |
| Test isolation | The test run used its own Docker project, published no host ports, and preserved sanitized diagnostics before teardown. |

The lab uses synthetic fixtures, a single local SQLite volume and mock notifications. It does not initiate payments or provide external notification guarantees, multi-host recovery, or production access controls. If the ERP is unavailable before acceptance, delivery depends on the sender retrying the same invoice identity.

Changes are prepared on `review/invoice-v2`. Draft PR #2 awaits Jay's re-review. JK retains V2 approval and merge authority.
