# Local demo guide

## Reproduce the evidence

Use Node.js 22.13+ and Docker Compose v2. The automated demo uses the pinned Compose images `node:22-alpine` and `n8nio/n8n:2.46.6`. Have the images available locally before running the guarded matrix.

```powershell
node run-all-tests.js --offline
node tests/e2e/real-n8n-live.js --diagnostic-file "$env:TEMP/invoice-v2-demo.json"
```

Use a new diagnostic path each run. The harness creates a disposable internal network and fresh volumes, imports and publishes the reviewed workflow, checks the published graph and routes, and runs the synthetic scenarios. It records which cases passed or stopped before resource teardown. See [current evidence](TEST_EVIDENCE.md).

## Interactive local setup

Start with a dedicated local Docker project. Supply unique synthetic keys in your terminal and publish the bundled workflow before starting the long-running n8n service.

```powershell
$env:ERP_API_KEY = [Guid]::NewGuid().ToString('N')
$env:INVOICE_WEBHOOK_SECRET = [Guid]::NewGuid().ToString('N')
docker compose run --rm --no-deps -T n8n import:workflow --input=/workflows/workflow.json
docker compose run --rm --no-deps -T n8n publish:workflow --id=invoice-audit-pipeline
docker compose up -d
curl.exe --fail -H "Content-Type: application/json" -H "x-webhook-token: $env:INVOICE_WEBHOOK_SECRET" --data-binary "@sample-data/valid-clean-invoice.json" "http://127.0.0.1:5679/webhook/invoice-audit-intake"
curl.exe --fail -H "x-erp-api-key: $env:ERP_API_KEY" "http://127.0.0.1:3002/api/invoices"
```

Submit the same file twice to see the cached result. For a separate conflicting submission, keep the invoice identity and change a material field in a copy of the synthetic fixture. Stop the demo with `docker compose stop` to retain the database volume. Keep the same local configuration when starting it again.
