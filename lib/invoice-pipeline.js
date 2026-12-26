/** Standalone client for the same audited transaction called by the n8n workflow. */
const http = require('node:http');
const { ValidationError } = require('./invoice-validator');

class InvoiceAuditPipeline {
  constructor(options = {}) {
    this.erpHost = options.erpHost || '127.0.0.1';
    this.erpPort = options.erpPort || 3002;
    this.erpApiKey = (options.erpApiKey || process.env.ERP_API_KEY || '').trim();
  }

  async processInvoice(rawInvoice) {
    const started = Date.now();
    const payload = JSON.stringify(rawInvoice);
    const response = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: this.erpHost, port: this.erpPort, path: '/api/audit', method: 'POST',
        headers: { 'x-erp-api-key': this.erpApiKey, 'Content-Type': 'application/json' },
        timeout: 5000,
      }, res => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('error', reject);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, data: JSON.parse(body) }); }
          catch { reject(new Error('Invalid ERP response')); }
        });
      });
      req.on('timeout', () => req.destroy(new Error('ERP request timed out')));
      req.on('error', reject);
      req.end(payload);
    });
    if (response.status === 400) throw new ValidationError('Invoice rejected', response.data.field, response.data.error);
    if (![200, 201, 409].includes(response.status)) throw new Error('ERP did not accept the invoice');
    const { record, ...result } = response.data;
    return { ...result, fingerprint: record.fingerprint, risk_score: record.risk_score,
      risk_tier: record.risk_tier, approval_tier: record.approval_tier, po_matching: record.po_match,
      anomalies: record.flags.map(code => ({ code })), ledger_status: response.status,
      ledger_response: response.data, execution_time_ms: Date.now() - started };
  }
}

module.exports = { InvoiceAuditPipeline };
