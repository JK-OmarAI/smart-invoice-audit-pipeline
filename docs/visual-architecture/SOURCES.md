# Smart Invoice Audit · implementation map

The mock ERP records its decision before dispatching local notifications. No funds move.

Based on `085e417c1c8f957e682c53e92d8e72da9a7440c2`. These diagrams summarize selected source paths. They do not certify a deployed environment.

| Diagram | PNG | Editable SVG |
| --- | --- | --- |
| BLACKWALL workflow | [Open](workflow-dark.png) | [Edit](workflow-dark.svg) |
| Architecture | [Open](architecture.png) | [Edit](architecture.svg) |
| Linkedin | [Open](linkedin.png) | [Edit](linkedin.svg) |

[Shared diagram data](diagram.json) defines the labels, order, branches and source keys for the BLACKWALL workflow. The SVGs retain text. The PNGs preserve the intended typography.

## Reading the arrows

The rows below pair each transition with its implementation references. Numbers refer to the source table. Dashed connectors show conditional paths or related outcomes.

| View | From | To | Condition or operation | Sources |
| --- | --- | --- | --- | --- |
| Workflow | Invoice | JSON request | Check type | 1, 2 |
| Workflow | JSON request | Mock ERP | Validate and audit | 1, 2, 3, 4 |
| Workflow | Mock ERP | Ledger result | Return decision | 1, 2, 3, 4 |
| Branch | Invoice | Reject request | Bad token · HTTP 401 | 1 |
| Branch | JSON request | Reject body | Wrong type · HTTP 415 | 1, 2 |
| Branch | Mock ERP | Bad invoice 400 | Audit failure · Unavailable 503 | 1, 2, 3, 4 |
| Branch | Ledger result | Compare input | Replay · Same 200, edit 409 | 1, 2, 3 |
| Request boundary | n8n webhook | Mock ERP API | Parse invoice | 1, 2 |
| Request boundary | Mock ERP API | Field checks | Normalize amounts | 1, 2 |
| New identity | Identity check | PO + risk rules | Flag discrepancies | 3, 4 |
| New identity | PO + risk rules | SQLite transaction | Decision and audit log | 3, 4 |
| Review notifications | Non-approval | Notification table | Track delivery | 2, 3 |
| Review notifications | Notification table | Local dispatch | Mark delivered | 2, 3 |
| Overview | Check the request | Compare the order | Rules flag mismatches and risk signals. | 1, 2, 3, 4 |
| Overview | Compare the order | Keep the decision | The mock ledger recognizes repeat invoices. | 1, 2, 3, 4 |

## Source references

| Key | Responsibility | Files at the reviewed revision |
| --- | --- | --- |
| 1 | Ingress | [workflow/invoice-audit-workflow.json L1–248](../../workflow/invoice-audit-workflow.json#L1-L248) |
| 2 | ERP API | [mock-erp/server.js L98–134](../../mock-erp/server.js#L98-L134) |
| 3 | Ledger | [mock-erp/database.js L133–238](../../mock-erp/database.js#L133-L238) |
| 4 | Rules | [lib/invoice-validator.js L1–108](../../lib/invoice-validator.js#L1-L108) · [lib/anomaly-detector.js L160–193](../../lib/anomaly-detector.js#L160-L193) · [lib/po-matcher.js L1–153](../../lib/po-matcher.js#L1-L153) |

## Boundaries

- **Request boundary** — The webhook maps a new ERP record from 201 to 200. Transport errors use the 503 branch.
- **New identity** — Approve, request manual audit or raise a fraud alert. Only auto approval reserves the amount.
- **Review notifications** — A dispatch failure leaves work pending. A replay can dispatch again without a new invoice.

## DocumentOps paired flow

[Editable source](handoff.svg) · [High-resolution render](handoff.png). DocumentOps main.py events and decision routes use store.py for replay and approval. output.py exports approved rows or builds a checked invoice. scripts/send_audit.py calls Smart Invoice Audit mock-erp/server.js, which checks vendor identity before mock-erp/database.js commits an audit decision. scripts/audit_demo.py in DocumentOps verifies both sides without a live ERP.

## Narrow screens

The README selects a vertical diagram up to 950 CSS pixels. The editable SVGs below follow the same service boundaries. Render each at 3× with a browser using the SVG viewBox. Keep the desktop version above that breakpoint.

[overview](overview-mobile.svg) · [workflow](workflow-mobile.svg) · [architecture](architecture-mobile.svg) · [amount-check](amount-check-mobile.svg) · [handoff](handoff-mobile.svg)
