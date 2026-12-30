/** Loopback-first HTTP boundary for the synthetic invoice lab. */
const http = require('node:http');
const { timingSafeEqual, createHash } = require('node:crypto');
const { db } = require('./database');
const { ValidationError, validateInvoice } = require('../lib/invoice-validator');

const MAX_PAYLOAD_BYTES = 256 * 1024;
const DEFAULT_PORT = 3002;
const DEFAULT_HOST = process.env.HOST || '127.0.0.1';

const getRequiredApiKey = () => (process.env.ERP_API_KEY || '').trim();

function authorized(input) {
  const expected = Buffer.from(getRequiredApiKey());
  const received = Buffer.from(typeof input === 'string' ? input.trim() : '');
  return expected.length > 0 && expected.length === received.length && timingSafeEqual(expected, received);
}

class RequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
      req.resume();
      return reject(new RequestError(415, 'UnsupportedMediaType', 'Content-Type must be application/json.'));
    }
    let bytes = 0;
    const chunks = [];
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes <= MAX_PAYLOAD_BYTES) chunks.push(chunk);
      else reject(new RequestError(413, 'PayloadTooLarge', 'JSON exceeds the 256 KiB limit.'));
    });
    req.on('error', reject);
    req.on('end', () => {
      if (bytes > MAX_PAYLOAD_BYTES) return;
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected object');
        resolve(data);
      } catch {
        reject(new RequestError(400, 'BadRequest', 'Expected a valid JSON object.'));
      }
    });
  });
}

function createServer(store = db) {
  return http.createServer(async (req, res) => {
    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json',
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
    };
    try {
      if (!req.url.startsWith('/')) throw new RequestError(400, 'BadRequest', 'Expected a local route.');
      const route = new URL('http://127.0.0.1' + req.url).pathname;
      if (req.method === 'GET' && route === '/health') return send(200, { status: 'UP' });
      if (!authorized(req.headers['x-erp-api-key'])) {
        req.resume();
        return send(401, { error: 'Unauthorized' });
      }

      if (req.method === 'GET') {
        const vendor = route.match(/^\/api\/vendors\/([a-zA-Z0-9_-]+)$/);
        if (vendor) {
          const record = store.getVendor(vendor[1].toUpperCase());
          if (!record) return send(404, { error: 'NotFound' });
          const { bank_account_number, routing_number, tax_id, ...summary } = record;
          return send(200, summary);
        }
        const po = route.match(/^\/api\/purchase-orders\/([a-zA-Z0-9_-]+)$/);
        if (po) {
          const record = store.getPurchaseOrder(po[1].toUpperCase());
          return record ? send(200, record) : send(404, { error: 'NotFound' });
        }
        if (route === '/api/system/storage-info') return send(200, store.getStorageInfo());
        if (route === '/api/invoices') {
          const invoices = store.getInvoices();
          return send(200, { count: invoices.length, invoices });
        }
        if (route === '/api/invoices/audit-log') {
          const audit_logs = store.getAuditLogs();
          return send(200, { count: audit_logs.length, audit_logs });
        }
        if (route === '/api/notifications') {
          const notifications = store.getNotifications();
          return send(200, { count: notifications.length, notifications });
        }
      }

      if (req.method === 'POST' && ['/api/audit', '/api/invoices', '/api/audit/documentops'].includes(route)) {
        const input = await readJson(req);
        if (route === '/api/invoices' && (typeof input.fingerprint !== 'string' || !input.fingerprint)) {
          return send(400, { error: 'BadRequest', message: 'fingerprint is required on the legacy invoice route.' });
        }
        const documentOps = route === '/api/audit/documentops';
        if (documentOps) {
          const { normalized } = validateInvoice(input);
          const vendor = store.getVendor(normalized.vendor_id);
          const name = value => value.trim().replace(/ +/g, ' ').toUpperCase();
          if (typeof input.issuer !== 'string' || !vendor || name(input.issuer) !== name(vendor.name)) {
            return send(422, { error: 'ISSUER_NOT_VERIFIED' });
          }
        }
        const result = store.auditInvoice(input);
        if (documentOps && result.is_conflict) return send(409, { error: result.status });
        if (result.is_conflict) return send(409, { ...result, decision: 'REJECTED_FRAUD_ALERT' });
        // Accounting acceptance is already committed. A delivery failure leaves retryable work.
        try { store.dispatchNotifications(); } catch { /* Keep pending notifications for replay or restart. */ }
        const { record } = result;
        if (documentOps) {
          return send(result.is_duplicate ? 200 : 201, {
            decision: record.decision, is_duplicate: result.is_duplicate,
            invoice_number: record.invoice_number, po_matched: record.po_match.matched,
            math_valid: record.math_valid, currency: record.currency, total_amount: record.total_amount,
          });
        }
        return send(result.is_duplicate ? 200 : 201, { ...result, decision: record.decision,
          flags: record.flags, po_matching: record.po_match, invoice_number: record.invoice_number,
          notification_status: store.notificationStatus(record.fingerprint) });
      }

      if (req.method === 'POST' && route === '/api/notifications') {
        const input = await readJson(req);
        const { channel, type, message } = input;
        if (![channel, type, message].every(value => typeof value === 'string' && value.trim() && value.length <= 250)) {
          return send(400, { error: 'BadRequest' });
        }
        const key = 'direct:' + createHash('sha256').update(JSON.stringify([channel, type, message])).digest('hex');
        const { inserted, record } = store.queueNotification(key, { channel, type, message });
        store.dispatchNotifications();
        const pending = store.notificationStatus(key) === 'PENDING';
        return send(pending ? 202 : inserted ? 201 : 200,
          { status: pending ? 'NOTIFICATION_PENDING' : inserted ? 'NOTIFICATION_DELIVERED' : 'NOTIFICATION_ALREADY_DELIVERED',
            notification: inserted ? record : undefined });
      }

      req.resume();
      return send(404, { error: 'NotFound' });
    } catch (error) {
      if (error instanceof ValidationError) return send(400, { error: error.code, field: error.field });
      if (error instanceof RequestError) return send(error.status, { error: error.code, message: error.message });
      return send(503, { error: 'ERP_UNAVAILABLE' });
    }
  });
}

function start(port = DEFAULT_PORT, host = DEFAULT_HOST) {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

if (require.main === module) {
  start(Number(process.env.ERP_PORT) || DEFAULT_PORT, DEFAULT_HOST)
    .then(() => { try { db.dispatchNotifications(); } catch { /* Retry on next accepted call. */ } })
    .catch(() => { process.exitCode = 1; db.close(); });
}

module.exports = { createServer, start, DEFAULT_PORT, DEFAULT_HOST, getRequiredApiKey };
