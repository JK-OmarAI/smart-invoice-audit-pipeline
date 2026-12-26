/** Live synthetic n8n/ERP matrix in a new internal-only Docker project. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');

const root = path.resolve(__dirname, '../..');
const N8N_URL = 'http://n8n:5678/webhook/invoice-audit-intake';
const ERP_BASE_URL = 'http://mock-erp:3002';
const TEST_WEBHOOK_SECRET = crypto.randomBytes(24).toString('hex');
const TEST_ERP_KEY = crypto.randomBytes(24).toString('hex');
const project = 'invoice-v2-' + crypto.randomBytes(8).toString('hex');
const launch = { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
const run = promisify(execFile);

const probe = `
const [url, method, headers, payload] = process.argv.slice(1);
(async () => {
  const response = await fetch(url, {method, headers: JSON.parse(headers), body: payload || undefined,
    redirect: 'error', signal: AbortSignal.timeout(9000)});
  let json = null;
  try { json = await response.json(); } catch {}
  console.log(JSON.stringify({ statusCode: response.status, json }));
})().catch(() => { process.exitCode = 1; });
`;

function docker(args, timeout = 10000, env = process.env) {
  return execFileSync('docker', args, { ...launch, timeout, env });
}

async function runLiveN8nE2E() {
  const diagnosticIndex = process.argv.indexOf('--diagnostic-file');
  if (diagnosticIndex !== -1 && !process.argv[diagnosticIndex + 1]) {
    throw new Error('Supply a new diagnostic file path');
  }
  const diagnostic = path.resolve(process.argv[diagnosticIndex + 1] && diagnosticIndex !== -1
    ? process.argv[diagnosticIndex + 1] : path.join(os.tmpdir(), project + '.json'));
  const artifact = fs.openSync(diagnostic, 'wx');
  const passed = [];
  let currentCase = 0;
  let ready = false;
  let owned = false;
  let temporary;
  let compose;
  let failure;
  let status = 'FAIL';
  const safeMessage = error => String(error?.message || error?.name || 'Unknown error')
    .replaceAll(TEST_ERP_KEY, '[redacted]').replaceAll(TEST_WEBHOOK_SECRET, '[redacted]')
    .split('\n')[0].slice(0, 200);

  try {
    const context = process.env.DOCKER_HOST || docker(['context', 'inspect', '-f', '{{.Endpoints.docker.Host}}']).trim();
    if (!/^(npipe:\/\/\/\/\.\/pipe\/|unix:\/\/\/)/.test(context)) throw new Error('Local Docker context required');
    docker(['version', '--format', '{{.Server.Version}}']);
    for (const args of [['ps','-aq'], ['volume','ls','-q'], ['network','ls','-q']]) {
      assert.equal(docker([...args, '--filter', 'label=com.docker.compose.project=' + project]).trim(), '');
    }

    temporary = fs.mkdtempSync(path.join(os.tmpdir(), project + '-'));
    const override = path.join(temporary, 'lab.yml');
    fs.writeFileSync(override, `
services:
  mock-erp:
    ports: !reset []
    restart: "no"
    environment:
      ERP_NOTIFICATION_PAUSE_FILE: /tmp/invoice-lab-notification-paused
  n8n:
    ports: !reset []
    restart: "no"
    environment:
      WEBHOOK_URL: http://n8n:5678/
  probe:
    image: node:22-alpine
    entrypoint: ["node", "-e", "setInterval(() => {}, 1000)"]
    networks: [invoice-audit-net]
networks:
  invoice-audit-net:
    internal: true
`);
    const envFile = path.join(temporary, 'empty.env');
    fs.writeFileSync(envFile, '');
    const env = { ...process.env, ERP_API_KEY: TEST_ERP_KEY, INVOICE_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET };
    const flags = ['compose', '--project-directory', root, '--env-file', envFile, '-p', project,
      '-f', path.join(root, 'docker-compose.yml'), '-f', override];
    compose = (...args) => docker([...flags, ...args], 60000, env);
    const config = JSON.parse(compose('config', '--format', 'json'));
    assert.equal(config.name, project);
    assert.equal(config.networks['invoice-audit-net'].internal, true);
    assert(Object.values(config.services).every(service =>
      !service.container_name && !service.ports?.length && !service.network_mode &&
      Object.keys(service.networks).join() === 'invoice-audit-net'));
    assert(Object.values(config.volumes).every(volume => !volume.external && volume.name.startsWith(project + '_')));
    owned = true;

    const makeRequest = async (url, options = {}, payload) => {
      assert(['mock-erp:3002', 'n8n:5678'].includes(new URL(url).host));
      const body = payload === undefined ? '' : typeof payload === 'string' ? payload : JSON.stringify(payload);
      const args = [...flags, 'exec', '-T', 'probe', 'node', '-e', probe, url, options.method || 'GET',
        JSON.stringify(options.headers || {}), body];
      const result = await run('docker', args, { env, timeout: 20000, windowsHide: true });
      return JSON.parse(result.stdout);
    };

    const waitForService = async url => {
      for (let attempt = 0; attempt < 20; attempt++) {
        try {
          if ((await makeRequest(url)).statusCode === 200) return;
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      throw new Error('Internal service readiness timeout');
    };

    compose('up','-d','--no-build','--pull','never','mock-erp','probe');
    for (const command of [
      ['import:workflow','--input=/workflows/workflow.json'],
      ['publish:workflow','--id=invoice-audit-pipeline'],
    ]) compose('run','--rm','--no-deps','--pull','never','-T','n8n',...command);
    compose('up','-d','--no-build','--pull','never','n8n');
    const network = JSON.parse(docker(['network', 'inspect', '--format', '{{json .Internal}}', config.networks['invoice-audit-net'].name]));
    assert.equal(network, true);
    for (const service of ['mock-erp', 'n8n', 'probe']) {
      const id = compose('ps','-q',service).trim();
      const metadata = JSON.parse(docker(['inspect','-f','{{json .NetworkSettings.Networks}}',id]));
      assert.deepEqual(Object.keys(metadata), [config.networks['invoice-audit-net'].name]);
      assert.equal(docker(['port',id]).trim(),'');
    }
    await waitForService(ERP_BASE_URL + '/health');
    await waitForService('http://n8n:5678/healthz/readiness');
    const verifyPublished = `
const fs=require('node:fs'), {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync('/home/node/.n8n/database.sqlite',{readOnly:true});
const published=db.prepare('SELECT h.nodes,h.connections FROM workflow_entity e JOIN workflow_history h ON e.activeVersionId=h.versionId WHERE e.active=1').all();
const expected=JSON.parse(fs.readFileSync('/workflows/workflow.json','utf8'));
const normalize=value => Array.isArray(value) ? value.map(normalize) : value && typeof value==='object'
  ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,normalize(value[k])])) : value;
const shape=nodes=>nodes.map(({name,type,typeVersion,parameters,disabled})=>[name,type,typeVersion,parameters,!!disabled]);
const same=(a,b)=>JSON.stringify(normalize(a))===JSON.stringify(normalize(b));
if(published.length!==1 || !same(shape(JSON.parse(published[0].nodes)),shape(expected.nodes)) ||
   !same(JSON.parse(published[0].connections),expected.connections)) process.exitCode=1;
`;
    compose('exec','-T','n8n','node','-e',verifyPublished);
    ready = true;
    console.log('Internal-only routes verified; published workflow ready.');
    // -------------------------------------------------------------------------
    // TEST 1: Zero-Trust Webhook Ingress Authentication Gate (Missing, Blank, Whitespace, Invalid)
    // -------------------------------------------------------------------------
    currentCase = 1;
    console.log('\nExecuting Test 1: Zero-Trust Ingress Authentication Gate...');
    
    // 1a. Missing token header
    const resNoToken = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { invoice_number: 'ATTACK-100', vendor_id: 'VEND-001' });
    assert.strictEqual(resNoToken.statusCode, 401, `Expected HTTP 401 on missing auth token, got ${resNoToken.statusCode}`);

    // 1b. Empty string token
    const resEmptyToken = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-token': '' }
    }, { invoice_number: 'ATTACK-101', vendor_id: 'VEND-001' });
    assert.strictEqual(resEmptyToken.statusCode, 401, `Expected HTTP 401 on empty string auth token, got ${resEmptyToken.statusCode}`);

    // 1c. Whitespace-only token
    const resWhitespaceToken = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-token': '   \t  ' }
    }, { invoice_number: 'ATTACK-102', vendor_id: 'VEND-001' });
    assert.strictEqual(resWhitespaceToken.statusCode, 401, `Expected HTTP 401 on whitespace auth token, got ${resWhitespaceToken.statusCode}`);

    // 1d. Invalid token
    const resBadToken = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-token': 'invalid-spoofed-token-xyz' }
    }, { invoice_number: 'ATTACK-103', vendor_id: 'VEND-001' });
    assert.strictEqual(resBadToken.statusCode, 401, `Expected HTTP 401 on invalid auth token, got ${resBadToken.statusCode}`);

    // Verify zero invoices in Mock ERP ledger
    const auditAfterUnauth = await makeRequest(`${ERP_BASE_URL}/api/invoices/audit-log`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    });
    assert.strictEqual(auditAfterUnauth.json.count, 0, 'No ledger entries must be created on 401 rejections');
    passed.push(1);
    console.log('✓ Test 1: Zero-trust auth gate strictly enforced (401 on missing, empty, whitespace, and invalid tokens; 0 ledger side-effects).');

    // -------------------------------------------------------------------------
    // TEST 2: Valid Clean Invoice -> Processed & AUTO_APPROVED
    // -------------------------------------------------------------------------
    const cleanInvoice = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../../sample-data/valid-clean-invoice.json'), 'utf8')
    );
    const intake = (payload, contentType = 'application/json') => makeRequest(N8N_URL, {
      method: 'POST', headers: { 'Content-Type': contentType, 'x-webhook-token': TEST_WEBHOOK_SECRET },
    }, payload);
    // Exercise these guards before any invoice reserves PO funds.
    const line = { ...cleanInvoice.line_items[0], quantity: 1 };
    const partial = { ...cleanInvoice, line_items: [line], subtotal: 120, tax_amount: 0, total_amount: 120 };

    currentCase = 18;
    const { routing_number, ...accountOnly } = partial.bank_details;
    const missingRoute = await intake({
      ...partial, invoice_number: 'INV-LAB-ROUTING-MISSING', bank_details: accountOnly,
    });
    assert.equal(missingRoute.statusCode, 200);
    assert.equal(missingRoute.json.po_matching.matched, true);
    assert.equal(missingRoute.json.decision, 'MANUAL_AUDIT_REQUIRED');
    assert(missingRoute.json.flags.includes('UNVERIFIED_BANK_DETAILS'));
    const wrongRoute = await intake({
      ...partial, invoice_number: 'INV-LAB-ROUTING-MISMATCH',
      bank_details: { ...accountOnly, routing_number: '099999999' },
    });
    assert.equal(wrongRoute.statusCode, 200);
    assert.equal(wrongRoute.json.po_matching.matched, true);
    assert.equal(wrongRoute.json.decision, 'REJECTED_FRAUD_ALERT');
    assert(wrongRoute.json.flags.includes('VENDOR_BANK_ACCOUNT_MISMATCH'));
    passed.push(18);
    console.log('PASS 18 required routing omission goes to review and mismatch is rejected');

    currentCase = 19;
    const taxOnly = await intake({
      ...partial, invoice_number: 'INV-LAB-TAX-ONLY', line_items: [{ ...line, unit_price: 0 }],
      subtotal: 0, tax_amount: 120,
    });
    assert.equal(taxOnly.statusCode, 200);
    assert.equal(taxOnly.json.po_matching.matched, true);
    assert.equal(taxOnly.json.decision, 'MANUAL_AUDIT_REQUIRED');
    assert(taxOnly.json.flags.includes('TAX_WITHOUT_SUBTOTAL'));
    passed.push(19);
    console.log('PASS 19 positive tax on zero subtotal goes to manual review');

    currentCase = 2;
    console.log('\nExecuting Test 2: Valid Clean Invoice (INV-2026-001)...');
    const resClean = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-token': TEST_WEBHOOK_SECRET
      }
    }, cleanInvoice);

    assert.strictEqual(resClean.statusCode, 200, `Expected HTTP 200, got ${resClean.statusCode}`);
    assert.strictEqual(resClean.json.decision, 'AUTO_APPROVED', `Expected AUTO_APPROVED, got ${resClean.json.decision}`);
    
    // Verify invoice is recorded in ERP
    const erpInvoicesRes = await makeRequest(`${ERP_BASE_URL}/api/invoices`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    });
    assert.strictEqual(erpInvoicesRes.statusCode, 200);
    assert.strictEqual(erpInvoicesRes.json.count, 4, 'Expected three held or rejected cases and one clean invoice');
    assert.strictEqual(erpInvoicesRes.json.invoices.find(row => row.invoice_number === cleanInvoice.invoice_number).decision, 'AUTO_APPROVED');
    passed.push(2);
    console.log('✓ Test 2: Valid invoice processed through live n8n workflow and recorded in ERP as AUTO_APPROVED.');

    // -------------------------------------------------------------------------
    // TEST 3: Idempotent Replay (Zero Duplicate Ledger Records & Zero Duplicate Notifications)
    // -------------------------------------------------------------------------
    currentCase = 3;
    console.log('\nExecuting Test 3: Idempotent Replay Verification...');
    const notifsBeforeReplay = (await makeRequest(`${ERP_BASE_URL}/api/notifications`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    })).json.count;

    const resDuplicate = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-token': TEST_WEBHOOK_SECRET
      }
    }, cleanInvoice);

    assert.strictEqual(resDuplicate.statusCode, 200, `Expected HTTP 200 on replay, got ${resDuplicate.statusCode}`);

    // Verify invoice count did NOT increase
    const erpInvoicesAfterReplay = await makeRequest(`${ERP_BASE_URL}/api/invoices`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    });
    assert.strictEqual(erpInvoicesAfterReplay.json.count, erpInvoicesRes.json.count, 'Invoice count must NOT increase on idempotent replay');

    // Verify notification count did NOT increase
    const notifsAfterReplay = (await makeRequest(`${ERP_BASE_URL}/api/notifications`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    })).json.count;
    assert.strictEqual(notifsAfterReplay, notifsBeforeReplay, 'Notification count must NOT increase on idempotent replay');
    passed.push(3);
    console.log('✓ Test 3: Idempotent replay verified (zero duplicate ledger records and zero alert flood).');

    // -------------------------------------------------------------------------
    // TEST 4: Conflicting Invoice Submission via Live n8n Webhook Path
    // -------------------------------------------------------------------------
    currentCase = 4;
    console.log('\nExecuting Test 4: Conflicting Invoice Submission via Live n8n Webhook Intake...');
    const conflictingInvoice = {
      ...cleanInvoice,
      // Same identity (VEND-001 / INV-2026-001)
      // Financially material change: altered total and line items ($9,999 vs $1,850)
      line_items: [
        { description: 'Tampered Scope Expansion Deliverable', quantity: 1, unit_price: 9999.00 }
      ],
      subtotal: 9999.00,
      tax_amount: 0.00,
      total_amount: 9999.00
    };

    const conflictRes = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-token': TEST_WEBHOOK_SECRET
      }
    }, conflictingInvoice);

    assert.strictEqual(conflictRes.statusCode, 409, 'Changed-content conflict must return HTTP 409');

    // Verify in Mock ERP audit log that CONFLICTING_IDENTITY_REJECTED was recorded
    const auditLogsAfterConflict = (await makeRequest(`${ERP_BASE_URL}/api/invoices/audit-log`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    })).json.audit_logs;
    const conflictLog = auditLogsAfterConflict.find(l => l.action === 'CONFLICTING_IDENTITY_REJECTED' && l.invoice_number === 'INV-2026-001');
    assert.ok(conflictLog, 'Audit log entry CONFLICTING_IDENTITY_REJECTED must be recorded in ERP ledger');
    assert.strictEqual(conflictLog.existing_total, 1850.00, 'Audit log must record existing total of 1850.00');
    assert.strictEqual(conflictLog.attempted_total, 9999.00, 'Audit log must record attempted total of 9999.00');
    assert.strictEqual(conflictLog.decision, 'REJECTED_FRAUD_ALERT', 'Decision in audit log must be REJECTED_FRAUD_ALERT');

    // Verify original invoice in ERP ledger remains intact with original total ($1,850.00)
    const checkOriginal = await makeRequest(`${ERP_BASE_URL}/api/invoices`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    });
    const origRecord = checkOriginal.json.invoices.find(i => i.invoice_number === 'INV-2026-001');
    assert.strictEqual(origRecord.total_amount, 1850.00, 'Original record total must remain intact and uncorrupted');
    passed.push(4);
    console.log('✓ Test 4: Conflicting invoice submission safely rejected via live n8n intake; ERP ledger protected.');

    // -------------------------------------------------------------------------
    // TEST 5: Business Invariant: Invalid Arithmetic Cannot Reach AUTO_APPROVED
    // -------------------------------------------------------------------------
    currentCase = 5;
    console.log('\nExecuting Test 5: Invariant Check - Invalid Arithmetic Rejection...');
    const mathErrorInvoice = {
      ...cleanInvoice,
      invoice_number: 'INV-ARITH-FAIL-001',
      subtotal: 1000.00,
      tax_amount: 100.00,
      total_amount: 500.00 // Mismatch: 1000 + 100 != 500
    };

    const resMath = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-token': TEST_WEBHOOK_SECRET
      }
    }, mathErrorInvoice);

    assert.strictEqual(resMath.statusCode, 200, `Expected HTTP 200, got ${resMath.statusCode}`);
    assert.notStrictEqual(resMath.json.decision, 'AUTO_APPROVED', 'Invoice with invalid arithmetic MUST NOT be AUTO_APPROVED');
    assert.strictEqual(resMath.json.decision, 'MANUAL_AUDIT_REQUIRED', `Expected MANUAL_AUDIT_REQUIRED, got ${resMath.json.decision}`);
    assert(resMath.json.flags.includes('ARITHMETIC_RECONCILIATION_FAILED'), 'Flags must contain ARITHMETIC_RECONCILIATION_FAILED');

    // Verify in ERP audit log that it was recorded with decision MANUAL_AUDIT_REQUIRED
    const auditLogsAfterMath = (await makeRequest(`${ERP_BASE_URL}/api/invoices/audit-log`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    })).json.audit_logs;
    const mathLog = auditLogsAfterMath.find(l => l.invoice_number === 'INV-ARITH-FAIL-001');
    assert.ok(mathLog, 'Audit log entry must exist for INV-ARITH-FAIL-001');
    assert.strictEqual(mathLog.decision, 'MANUAL_AUDIT_REQUIRED', 'Audit log must record MANUAL_AUDIT_REQUIRED');
    passed.push(5);
    console.log('✓ Test 5: Invariant verified - Invalid invoice arithmetic routed to MANUAL_AUDIT_REQUIRED (never AUTO_APPROVED).');

    // -------------------------------------------------------------------------
    // TEST 6: Business Invariant: Missing / Unverified Bank Details Cannot Reach AUTO_APPROVED
    // -------------------------------------------------------------------------
    currentCase = 6;
    console.log('\nExecuting Test 6: Invariant Check - Missing/Unverified Bank Details...');
    const unverifiedBankInvoice = {
      ...cleanInvoice,
      invoice_number: 'INV-NO-BANK-001',
      bank_details: {
        bank_name: 'Unknown Offshore Bank',
        account_number: '' // Missing bank account
      }
    };

    const resBankMissing = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-token': TEST_WEBHOOK_SECRET
      }
    }, unverifiedBankInvoice);

    assert.strictEqual(resBankMissing.statusCode, 200, `Expected HTTP 200, got ${resBankMissing.statusCode}`);
    assert.notStrictEqual(resBankMissing.json.decision, 'AUTO_APPROVED', 'Invoice with missing bank details MUST NOT be AUTO_APPROVED');
    assert.strictEqual(resBankMissing.json.decision, 'MANUAL_AUDIT_REQUIRED', `Expected MANUAL_AUDIT_REQUIRED, got ${resBankMissing.json.decision}`);
    assert(resBankMissing.json.flags.includes('UNVERIFIED_BANK_DETAILS'), 'Flags must contain UNVERIFIED_BANK_DETAILS');

    // Verify in ERP audit log
    const auditLogsAfterBank = (await makeRequest(`${ERP_BASE_URL}/api/invoices/audit-log`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    })).json.audit_logs;
    const bankLog = auditLogsAfterBank.find(l => l.invoice_number === 'INV-NO-BANK-001');
    assert.ok(bankLog, 'Audit log entry must exist for INV-NO-BANK-001');
    assert.strictEqual(bankLog.decision, 'MANUAL_AUDIT_REQUIRED');
    passed.push(6);
    console.log('✓ Test 6: Invariant verified - Missing/unverified bank details routed to MANUAL_AUDIT_REQUIRED (never AUTO_APPROVED).');

    // -------------------------------------------------------------------------
    // TEST 7: Bank Account Mismatch (BEC Fraud Defense) -> REJECTED_FRAUD_ALERT
    // -------------------------------------------------------------------------
    currentCase = 7;
    console.log('\nExecuting Test 7: Bank Account Mismatch (Fraud Injection)...');
    const fraudInvoice = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../../sample-data/bank-mismatch-fraud-invoice.json'), 'utf8')
    );

    const resFraud = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-token': TEST_WEBHOOK_SECRET
      }
    }, fraudInvoice);

    assert.strictEqual(resFraud.statusCode, 200, `Expected HTTP 200, got ${resFraud.statusCode}`);
    assert.strictEqual(resFraud.json.decision, 'REJECTED_FRAUD_ALERT', `Expected REJECTED_FRAUD_ALERT, got ${resFraud.json.decision}`);
    passed.push(7);
    console.log('✓ Test 7: Bank account mismatch caught by live n8n workflow and REJECTED_FRAUD_ALERT returned.');

    // -------------------------------------------------------------------------
    // TEST 8: Purchase Order Overrun -> MANUAL_AUDIT_REQUIRED
    // -------------------------------------------------------------------------
    currentCase = 8;
    console.log('\nExecuting Test 8: Purchase Order Overrun...');
    const overrunInvoice = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../../sample-data/budget-overrun-invoice.json'), 'utf8')
    );

    const resOverrun = await makeRequest(N8N_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-token': TEST_WEBHOOK_SECRET
      }
    }, overrunInvoice);

    assert.strictEqual(resOverrun.statusCode, 200, `Expected HTTP 200, got ${resOverrun.statusCode}`);
    assert.strictEqual(resOverrun.json.decision, 'MANUAL_AUDIT_REQUIRED', `Expected MANUAL_AUDIT_REQUIRED, got ${resOverrun.json.decision}`);
    passed.push(8);
    console.log('✓ Test 8: PO overrun routed to MANUAL_AUDIT_REQUIRED by live n8n workflow.');

    // -------------------------------------------------------------------------
    // TEST 9: Mock Notification Delivery to Dedicated Queues
    // -------------------------------------------------------------------------
    currentCase = 9;
    console.log('\nExecuting Test 9: Verifying Mock Notification Delivery...');
    const notifRes = await makeRequest(`${ERP_BASE_URL}/api/notifications`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    });
    assert.strictEqual(notifRes.statusCode, 200);
    assert(notifRes.json.count >= 2, `Expected at least 2 notifications, got ${notifRes.json.count}`);
    assert(notifRes.json.notifications.some(n => n.channel === '#sec-fraud-alerts'), 'Expected notification to #sec-fraud-alerts');
    assert(notifRes.json.notifications.some(n => n.channel === '#ap-audit-queue'), 'Expected notification to #ap-audit-queue');
    passed.push(9);
    console.log(`✓ Test 9: Mock notifications verified in ERP notification store (${notifRes.json.count} delivered).`);

    // -------------------------------------------------------------------------
    // TEST 10: Storage & Persistence Classification
    // -------------------------------------------------------------------------
    currentCase = 10;
    console.log('\nExecuting Test 10: Verifying Storage Architecture Classification...');
    const storageRes = await makeRequest(`${ERP_BASE_URL}/api/system/storage-info`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    });
    assert.strictEqual(storageRes.statusCode, 200);
    assert.strictEqual(storageRes.json.storage_type, 'SQLITE_LOCAL');
    assert.strictEqual(storageRes.json.persistent_across_restarts, true);
    assert.strictEqual(storageRes.json.audit_trail_scope, 'LOCAL_DATABASE');
    passed.push(10);
    console.log('✓ Test 10: Storage architecture accurately declared and verified as SQLITE_LOCAL (persistent).');

    // -------------------------------------------------------------------------
    // TEST 11: Correct Persistence & Audit Trail Behavior
    // -------------------------------------------------------------------------
    currentCase = 11;
    console.log('\nExecuting Test 11: Verifying ERP Ledger Persistence & Audit Trail...');
    const auditCountBeforeRestart = (await makeRequest(`${ERP_BASE_URL}/api/invoices/audit-log`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    })).json.count;
    compose('restart', 'mock-erp');
    await waitForService(`${ERP_BASE_URL}/health`);
    const auditRes = await makeRequest(`${ERP_BASE_URL}/api/invoices/audit-log`, {
      headers: { 'x-erp-api-key': TEST_ERP_KEY }
    });
    assert.strictEqual(auditRes.statusCode, 200);
    assert.strictEqual(auditRes.json.count, auditCountBeforeRestart);
    assert(auditRes.json.audit_logs.some(row => row.invoice_number === cleanInvoice.invoice_number));
    passed.push(11);
    console.log(`✓ Test 11: Persistence verified in ERP ledger audit trail (${auditRes.json.count} events logged).`);


    const erp = route => makeRequest(ERP_BASE_URL + route, { headers: { 'x-erp-api-key': TEST_ERP_KEY } });

    currentCase = 12;
    const disputed = { ...cleanInvoice, invoice_number: 'INV-LAB-CONCURRENT', po_number: null };
    const beforeConcurrent = (await erp('/api/invoices')).json.count;
    const parallel = await Promise.all([intake(disputed), intake(disputed), intake(disputed)]);
    assert(parallel.every(res => res.statusCode === 200));
    assert.equal(parallel.filter(res => res.json.is_duplicate === false).length, 1);
    assert.equal((await erp('/api/invoices')).json.count, beforeConcurrent + 1);
    const ledger = (await erp('/api/invoices')).json.invoices.find(invoice => invoice.invoice_number === disputed.invoice_number);
    assert(!('bank_details' in ledger) && !('vendor_tax_id' in ledger));
    const competing = { ...disputed, invoice_number: 'INV-LAB-CONFLICT-RACE' };
    const changed = { ...competing, due_date: '2026-12-25T00:00:00Z' };
    const race = await Promise.all([intake(competing), intake(changed)]);
    assert.deepEqual(race.map(result => result.statusCode).sort(), [200, 409]);
    assert.equal((await erp('/api/invoices')).json.count, beforeConcurrent + 2);
    passed.push(12);
    console.log('PASS 12 concurrent replay and sensitive-field exclusion');

    currentCase = 13;
    const invalid = { ...cleanInvoice, invoice_number: 'INV-LAB-LIMIT', subtotal: 2801337 };
    const beforeInvalid = (await erp('/api/invoices')).json.count;
    assert.equal((await intake(JSON.stringify(invalid).replace('2801337', '1e309'))).statusCode, 400);
    assert.equal((await intake({ ...invalid, subtotal: 1.001 })).statusCode, 400);
    assert.equal((await intake({ ...invalid, subtotal: true })).statusCode, 400);
    assert.equal((await intake('not json', 'text/plain')).statusCode, 415);
    assert.equal((await erp('/api/invoices')).json.count, beforeInvalid);
    passed.push(13);
    console.log('PASS 13 non-finite, precision, boolean and malformed-media boundaries');

    currentCase = 14;
    const extra = { ...cleanInvoice, invoice_number: 'INV-LAB-PO-OVERBILLED',
      line_items: [{ sku: 'CLOUD-COMPUTE', description: 'Synthetic extra line', quantity: 1, unit_price: 120 }],
      subtotal: 120, tax_amount: 0, total_amount: 120 };
    const cumulative = await intake(extra);
    assert.equal(cumulative.statusCode, 200);
    assert.equal(cumulative.json.decision, 'MANUAL_AUDIT_REQUIRED');
    assert(cumulative.json.flags.includes('PO_BUDGET_OVERRUN'));
    passed.push(14);
    console.log('PASS 14 cumulative PO overbilling requires review');

    currentCase = 15;
    const beforeOutage = (await erp('/api/invoices')).json.count;
    const duringOutage = { ...disputed, invoice_number: 'INV-LAB-ERP-RETRY' };
    try {
      compose('stop','-t','5','mock-erp');
      assert.equal((await intake(duringOutage)).statusCode, 503);
    } finally {
      compose('start','mock-erp');
      await waitForService(ERP_BASE_URL + '/health');
    }
    assert.equal((await erp('/api/invoices')).json.count, beforeOutage);
    assert.equal((await intake(duringOutage)).statusCode, 200);
    assert.equal((await intake(duringOutage)).json.is_duplicate, true);
    assert.equal((await erp('/api/invoices')).json.count, beforeOutage + 1);
    passed.push(15);
    console.log('PASS 15 ERP outage rejects intake; safe client retry after restart');

    currentCase = 16;
    const notification = { ...disputed, invoice_number: 'INV-LAB-NOTIFICATION-RETRY' };
    const noticeCount = (await erp('/api/notifications')).json.count;
    const pause = '/tmp/invoice-lab-notification-paused';
    try {
      compose('exec','-T','mock-erp','touch',pause);
      const result = await intake(notification);
      assert.equal(result.statusCode, 200);
      assert.equal(result.json.notification_status, 'PENDING');
      assert.equal((await erp('/api/notifications')).json.count, noticeCount);
      assert.equal((await erp('/api/system/storage-info')).json.pending_notifications, 1);
    } finally {
      compose('exec','-T','mock-erp','rm',pause);
    }
    compose('restart','mock-erp');
    await waitForService(ERP_BASE_URL + '/health');
    const restored = await intake(notification);
    assert.equal(restored.json.is_duplicate, true);
    assert.equal(restored.json.notification_status, 'DELIVERED');
    assert.equal((await erp('/api/notifications')).json.count, noticeCount + 1);
    await intake(notification);
    assert.equal((await erp('/api/notifications')).json.count, noticeCount + 1);
    passed.push(16);
    console.log('PASS 16 notification outage preserves pending work; restart delivers once');

    currentCase = 17;
    const expensive = { ...extra, invoice_number: 'INV-LAB-TOLERANCE', subtotal: 1, tax_amount: 0, total_amount: 1,
      line_items: [{ sku: 'CLOUD-COMPUTE', description: 'Synthetic over-quantity', quantity: 1, unit_price: 1 }] };
    const quantity = await intake(expensive);
    assert.equal(quantity.statusCode, 200);
    assert.equal(quantity.json.decision, 'MANUAL_AUDIT_REQUIRED');
    assert(quantity.json.flags.includes('PO_QUANTITY_OVERRUN'));
    passed.push(17);
    console.log('PASS 17 PO line quantity stays enforced inside amount tolerance');

    status = 'PASS';
  } catch (error) {
    failure = safeMessage(error);
    status = ready ? 'FAIL' : 'BLOCKED';
  } finally {
    const diagnostics = { project, status, passed, failed: status === 'FAIL' ? [currentCase] : [],
      blocked: Array.from({ length: 19 }, (_, i) => i + 1).filter(id => !passed.includes(id) &&
        !(status === 'FAIL' && id === currentCase)),
      ...(failure ? { reason: failure } : {}) };
    try {
      fs.writeFileSync(artifact, JSON.stringify(diagnostics, null, 2) + '\n');
      fs.fsyncSync(artifact);
      console.log('LIVE_EVIDENCE ' + JSON.stringify(diagnostics));
    } finally {
      fs.closeSync(artifact);
      if (owned) {
        try { compose('down','--volumes'); }
        catch { status = 'FAIL'; console.error('Disposable project cleanup failed: ' + project); }
      }
      if (temporary) {
        fs.unlinkSync(path.join(temporary,'lab.yml'));
        fs.unlinkSync(path.join(temporary,'empty.env'));
        fs.rmdirSync(temporary);
      }
    }
  }
  return status === 'PASS' ? 0 : status === 'BLOCKED' ? 2 : 1;
}

if (require.main === module) {
  runLiveN8nE2E().then(code => { process.exitCode = code; }).catch(error => {
    console.error(error.name);
    process.exitCode = 1;
  });
}

module.exports = { runLiveN8nE2E };
