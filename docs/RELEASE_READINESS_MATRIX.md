# Invoice V2 readiness

**V2 APPROVED — SYNTHETIC PORTFOLIO LAB.** The implementation passed seven offline suites and all 19 live HTTP scenarios in a disposable, internal-only Docker lab. The baseline's 11 live scenarios were retained and extended, including the two cases raised by Jay. See [test evidence](TEST_EVIDENCE.md).

| Gate | Observed scope |
| --- | --- |
| Financial integrity | Finite JSON numbers, bounded precision and exact integer-cent reconciliation. Invalid amounts are rejected before accounting writes. |
| Validation parity | The standalone client and published n8n workflow use one authoritative ERP audit endpoint. |
| Durability and idempotency | SQLite retained audit state across restart. Concurrent replay committed one invoice. Changed content returned HTTP 409. |
| Purchase orders | Vendor, currency, status, cumulative amount and ordered SKU quantities controlled auto-approval. Overruns and insufficient line evidence went to review. |
| Recovery and privacy | ERP outage rejected unaccepted intake for a safe retry. A pending mock alert survived and delivered once. Banking and tax fields stay out of ledger responses. |
| Test isolation | The test run used its own Docker project, published no host ports, and preserved sanitized diagnostics before teardown. |

The lab uses synthetic fixtures, a single local SQLite volume and mock notifications. It does not initiate payments or provide external notification guarantees, multi-host recovery, or production access controls. If the ERP is unavailable before acceptance, delivery depends on the sender retrying the same invoice identity.

JK approved V2 on 26 December 2026 after independent review. Tested runtime: `1f2961d651fef367b72de3e53d318b912be3ecc6`. Codex reported 7/7 offline suites and 19/19 guarded live HTTP scenarios, both exit 0. Jay independently reran 7/7 offline suites and 6/6 focused synthetic audit checks, exit 0, on the fetched review subset; the static scan covered that subset. Docker/n8n and the local diagnostic artifact were not independently rerun or rehashed by Jay. The screenshot records the earlier 17-case run. This is a synthetic local portfolio lab, not production financial software or client delivery.

JK authorized merge via [PR #2](https://github.com/JK-OmarAI/smart-invoice-audit-pipeline/pull/2).
