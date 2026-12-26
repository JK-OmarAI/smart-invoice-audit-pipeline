/** Durable synthetic invoice, audit and notification store. */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { validateInvoice, cents } = require('../lib/invoice-validator');
const { AnomalyDetector } = require('../lib/anomaly-detector');
const { POMatcher } = require('../lib/po-matcher');

const parseRows = rows => rows.map(row => JSON.parse(row.payload));

class MockERPDatabase {
  constructor(file = ':memory:') {
    this.file = file;
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.store = new DatabaseSync(file);
    this.store.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS invoices (
        fingerprint TEXT PRIMARY KEY, content_hash TEXT NOT NULL, po_number TEXT,
        reserved_cents INTEGER NOT NULL, payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS invoices_po ON invoices(po_number);
      CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notifications (
        notification_key TEXT PRIMARY KEY, delivered INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL
      );
    `);
    this.vendors = new Map([
      [
        'VEND-001',
        {
          vendor_id: 'VEND-001',
          name: 'Acme Cloud Infrastructure Inc',
          tax_id: 'US-EIN-123456789',
          bank_account_number: 'US-BANK-99887711',
          routing_number: '021000021',
          status: 'ACTIVE',
          payment_terms: 'NET_30'
        }
      ],
      [
        'VEND-002',
        {
          vendor_id: 'VEND-002',
          name: 'Global Logistics & Supply Chain LLC',
          tax_id: 'US-EIN-987654321',
          bank_account_number: 'US-BANK-44332211',
          routing_number: '121000358',
          status: 'ACTIVE',
          payment_terms: 'NET_60'
        }
      ],
      [
        'VEND-003',
        {
          vendor_id: 'VEND-003',
          name: 'Apex Strategic Enterprise Systems',
          tax_id: 'US-EIN-554433221',
          bank_account_number: 'US-BANK-11223344',
          routing_number: '071000013',
          status: 'ACTIVE',
          payment_terms: 'NET_15'
        }
      ]
    ]);

    this.purchaseOrders = new Map([
      [
        'PO-2026-101',
        {
          po_number: 'PO-2026-101',
          vendor_id: 'VEND-001',
          currency: 'USD',
          total_amount: 1850.00,
          items: [
            { sku: 'CLOUD-COMPUTE', quantity: 10, unit_price: 120 },
            { sku: 'CLOUD-STORAGE', quantity: 5, unit_price: 100 }
          ],
          status: 'APPROVED',
          description: 'Q4 Cloud Compute & Hosting Allocation',
          created_at: '2026-10-01T00:00:00Z'
        }
      ],
      [
        'PO-2026-102',
        {
          po_number: 'PO-2026-102',
          vendor_id: 'VEND-002',
          currency: 'USD',
          total_amount: 12500.00,
          status: 'APPROVED',
          description: 'Regional Warehousing and Fulfillment Retainer',
          created_at: '2026-10-15T00:00:00Z'
        }
      ],
      [
        'PO-2026-103',
        {
          po_number: 'PO-2026-103',
          vendor_id: 'VEND-003',
          currency: 'USD',
          total_amount: 55000.00,
          status: 'APPROVED',
          description: 'Enterprise ERP Architecture Migration Milestone 1',
          created_at: '2026-11-01T00:00:00Z'
        }
      ],
      [
        'PO-2026-EXHAUSTED',
        {
          po_number: 'PO-2026-EXHAUSTED',
          vendor_id: 'VEND-001',
          currency: 'USD',
          total_amount: 5000.00,
          status: 'CLOSED',
          description: 'Legacy Expired PO',
          created_at: '2026-01-01T00:00:00Z'
        }
      ]
    ]);

  }

  close() { this.store.close(); }

  reset() {
    if (this.file !== ':memory:') throw new Error('Reset is restricted to in-memory fixtures');
    this.store.exec('DELETE FROM invoices; DELETE FROM audit; DELETE FROM notifications;');
  }

  transaction(callback) {
    this.store.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      this.store.exec('COMMIT');
      return result;
    } catch (error) {
      this.store.exec('ROLLBACK');
      throw error;
    }
  }

  getVendor(id) { return this.vendors.get(id) || null; }
  getPurchaseOrder(id) { return this.purchaseOrders.get(id) || null; }
  getInvoices() { return parseRows(this.store.prepare('SELECT payload FROM invoices ORDER BY rowid').all()); }
  getAuditLogs() { return parseRows(this.store.prepare('SELECT payload FROM audit ORDER BY id').all()); }
  getNotifications() {
    return parseRows(this.store.prepare('SELECT payload FROM notifications WHERE delivered = 1 ORDER BY rowid').all());
  }

  addAuditLog(entry) {
    this.store.prepare('INSERT INTO audit(payload) VALUES(?)').run(JSON.stringify({
      timestamp: new Date().toISOString(), ...entry,
    }));
  }

  auditInvoice(rawInvoice) {
    const { normalized: invoice } = validateInvoice(rawInvoice, { allowReview: true });
    const fingerprint = AnomalyDetector.generateFingerprint(invoice.vendor_id, invoice.invoice_number);
    // Normalize ordering for replay. Hash the input rather than the evolving audit decision.
    const material = { ...invoice, line_items: invoice.line_items.map(line => JSON.stringify(line)).sort() };
    const contentHash = crypto.createHash('sha256').update(JSON.stringify(material)).digest('hex');
    return this.transaction(() => {
      const existing = this.store.prepare('SELECT content_hash, payload FROM invoices WHERE fingerprint = ?').get(fingerprint);
      if (existing) {
        const record = JSON.parse(existing.payload);
        if (existing.content_hash === contentHash) {
          return { status: 'IDEMPOTENT_DUPLICATE_ACCEPTED', is_duplicate: true, is_conflict: false, record };
        }
        this.addAuditLog({
          action: 'CONFLICTING_IDENTITY_REJECTED', invoice_number: invoice.invoice_number,
          vendor_id: invoice.vendor_id, existing_total: record.total_amount, attempted_total: invoice.total_amount,
          decision: 'REJECTED_FRAUD_ALERT',
        });
        return { status: 'CONFLICTING_IDENTITY_REJECTED', is_duplicate: false, is_conflict: true, record };
      }

      const vendor = this.getVendor(invoice.vendor_id);
      const order = this.getPurchaseOrder(invoice.po_number);
      const approved = this.store.prepare('SELECT payload, reserved_cents FROM invoices WHERE po_number = ? AND reserved_cents > 0')
        .all(invoice.po_number);
      const match = POMatcher.match(invoice, order, {
        linesRequired: true,
        approvedCents: approved.reduce((sum, row) => sum + row.reserved_cents, 0),
        approvedLines: parseRows(approved).flatMap(record => record.line_items),
      });
      const risk = AnomalyDetector.evaluate(invoice, vendor?.status === 'ACTIVE' ? vendor : null);
      const flags = risk.anomalies.map(flag => flag.code);
      let decision = risk.decision;
      if (!match.matched || match.requires_review) {
        flags.push('PO_' + match.status);
        if (decision === 'AUTO_APPROVED') decision = 'MANUAL_AUDIT_REQUIRED';
      }
      const { bank_details, vendor_tax_id, ...publicInvoice } = invoice;
      const record = { ...publicInvoice, fingerprint, decision, risk_score: risk.risk_score,
        risk_tier: risk.risk_tier, approval_tier: risk.approval_tier,
        flags, po_match: match, recorded_at: new Date().toISOString() };
      const reserved = decision === 'AUTO_APPROVED' ? cents(invoice.total_amount, 'total_amount') : 0;
      this.store.prepare('INSERT INTO invoices VALUES (?, ?, ?, ?, ?)').run(
        fingerprint, contentHash, invoice.po_number, reserved, JSON.stringify(record),
      );
      this.addAuditLog({ action: 'INVOICE_RECORDED', invoice_number: invoice.invoice_number, vendor_id: invoice.vendor_id,
        decision, total_amount: invoice.total_amount, fingerprint, flags });
      if (decision !== 'AUTO_APPROVED') {
        const fraud = decision === 'REJECTED_FRAUD_ALERT';
        this.queueNotification(fingerprint, {
          channel: fraud ? '#sec-fraud-alerts' : '#ap-audit-queue',
          type: fraud ? 'CRITICAL_FRAUD' : 'MANUAL_AUDIT',
          message: decision,
          metadata: { invoice_number: invoice.invoice_number, vendor_id: invoice.vendor_id },
        });
      }
      return { status: 'INVOICE_RECORDED', is_duplicate: false, is_conflict: false, record };
    });
  }

  queueNotification(key, notification) {
    const record = { notification_id: crypto.randomUUID(), timestamp: new Date().toISOString(), ...notification };
    const inserted = this.store.prepare('INSERT OR IGNORE INTO notifications(notification_key, payload) VALUES(?, ?)')
      .run(key, JSON.stringify(record)).changes === 1;
    return { inserted, record };
  }

  dispatchNotifications() {
    if (process.env.ERP_NOTIFICATION_PAUSE_FILE && fs.existsSync(process.env.ERP_NOTIFICATION_PAUSE_FILE)) return;
    this.transaction(() => {
      const pending = this.store.prepare('SELECT notification_key, payload FROM notifications WHERE delivered = 0 LIMIT 100').all();
      for (const row of pending) {
        const record = JSON.parse(row.payload);
        this.store.prepare('UPDATE notifications SET delivered = 1 WHERE notification_key = ?').run(row.notification_key);
        this.addAuditLog({ action: 'NOTIFICATION_DISPATCHED', notification_id: record.notification_id,
          channel: record.channel, type: record.type });
      }
    });
  }

  notificationStatus(key) {
    const row = this.store.prepare('SELECT delivered FROM notifications WHERE notification_key = ?').get(key);
    return row ? (row.delivered ? 'DELIVERED' : 'PENDING') : 'NOT_REQUIRED';
  }

  getStorageInfo() {
    const durable = this.file !== ':memory:';
    return { storage_type: durable ? 'SQLITE_LOCAL' : 'IN_MEMORY_TRANSIENT',
      persistent_across_restarts: durable, audit_trail_scope: durable ? 'LOCAL_DATABASE' : 'EPHEMERAL_PER_CONTAINER_SESSION',
      invoices_count: this.store.prepare('SELECT count(*) AS total FROM invoices').get().total,
      audit_logs_count: this.store.prepare('SELECT count(*) AS total FROM audit').get().total,
      notifications_count: this.store.prepare('SELECT count(*) AS total FROM notifications WHERE delivered=1').get().total,
      pending_notifications: this.store.prepare('SELECT count(*) AS total FROM notifications WHERE delivered=0').get().total,
    };
  }
}

const db = new MockERPDatabase(process.env.ERP_DB_PATH || ':memory:');
module.exports = { MockERPDatabase, db };
