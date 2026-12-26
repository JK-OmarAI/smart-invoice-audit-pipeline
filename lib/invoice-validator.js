/** Shared validation for synthetic AP invoices. All accounting math uses integer units. */
class ValidationError extends Error {
  constructor(message, field, code = 'INVALID_INPUT') {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
    this.code = code;
  }
}

const MAX_CENTS = 1_000_000_000;
const MAX_QUANTITY_MILLI = 1_000_000_000;

function scaledNumber(value, scale, limit, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ValidationError(field + ' must be a finite non-negative JSON number', field, 'INVALID_NUMBER');
  }
  const [whole, fraction = ''] = String(value).split('.');
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(fraction) || fraction.length > scale) {
    throw new ValidationError(field + ' exceeds supported decimal precision', field, 'INVALID_NUMBER');
  }
  const units = Number(whole + fraction.padEnd(scale, '0'));
  if (!Number.isSafeInteger(units) || units > limit) {
    throw new ValidationError(field + ' exceeds the supported range', field, 'INVALID_NUMBER');
  }
  return units;
}

const cents = (value, field) => scaledNumber(value, 2, MAX_CENTS, field);
const quantityMilli = (value, field) => scaledNumber(value, 3, MAX_QUANTITY_MILLI, field);

function text(value, field, required = true) {
  if (!required && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > 250 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new ValidationError(field + ' must be bounded text', field);
  }
  return value.trim();
}

function identifier(value, field, required = true) {
  const id = text(value, field, required).toUpperCase();
  if (id && !/^[A-Z0-9][A-Z0-9_-]{0,79}$/.test(id)) throw new ValidationError('Invalid identifier', field);
  return id;
}

function date(value, field) {
  const input = text(value, field);
  const utc = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/;
  const parsed = new Date(input);
  if (!utc.test(input) || !Number.isFinite(parsed.valueOf()) ||
      parsed.toISOString().slice(0, 10) !== input.slice(0, 10)) {
    throw new ValidationError('Expected a calendar date or UTC timestamp', field);
  }
  return parsed.toISOString();
}

function validateInvoice(invoice, { allowReview = false } = {}) {
  if (!invoice || typeof invoice !== 'object' || Array.isArray(invoice)) {
    throw new ValidationError('Invoice must be a JSON object', 'payload');
  }
  const invoiceNumber = identifier(invoice.invoice_number, 'invoice_number');
  const vendor = identifier(invoice.vendor_id, 'vendor_id');
  const po = identifier(invoice.po_number, 'po_number', false);
  const invoiceDate = date(invoice.invoice_date, 'invoice_date');
  const dueDate = date(invoice.due_date, 'due_date');
  if (dueDate < invoiceDate) throw new ValidationError('Due date precedes invoice date', 'due_date');
  const currency = text(invoice.currency, 'currency').toUpperCase();
  if (!['USD', 'EUR', 'GBP', 'CAD'].includes(currency)) throw new ValidationError('Unsupported currency', 'currency');

  if (!Array.isArray(invoice.line_items) || !invoice.line_items.length || invoice.line_items.length > 100) {
    throw new ValidationError('Supply 1 to 100 line items', 'line_items');
  }
  let calculated = 0;
  const lines = invoice.line_items.map((item, index) => {
    const field = 'line_items[' + index + ']';
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ValidationError('Expected a line object', field);
    const quantity = quantityMilli(item.quantity, field + '.quantity');
    const price = cents(item.unit_price, field + '.unit_price');
    if (!quantity) throw new ValidationError('Quantity must be positive', field + '.quantity', 'INVALID_NUMBER');
    // Round each extended line once, half-up, before summing.
    const lineCents = Number((BigInt(quantity) * BigInt(price) + 500n) / 1000n);
    calculated += lineCents;
    if (calculated > MAX_CENTS) throw new ValidationError('Calculated subtotal exceeds the supported range', 'subtotal', 'INVALID_NUMBER');
    return { description: text(item.description, field + '.description'),
      sku: identifier(item.sku, field + '.sku', false), quantity: quantity / 1000,
      unit_price: price / 100, amount: lineCents / 100 };
  });
  const subtotal = cents(invoice.subtotal, 'subtotal');
  const tax = cents(invoice.tax_amount, 'tax_amount');
  const total = cents(invoice.total_amount, 'total_amount');
  if (!total || subtotal + tax > MAX_CENTS) throw new ValidationError('Total is outside the supported range', 'total_amount', 'INVALID_NUMBER');
  const mismatch = calculated !== subtotal ? 'subtotal' : subtotal + tax !== total ? 'total_amount' : null;
  if (mismatch && !allowReview) throw new ValidationError('Invoice arithmetic does not reconcile', mismatch, 'ARITHMETIC_RECONCILIATION_FAILED');

  const bank = invoice.bank_details ?? (allowReview ? {} : null);
  if (!bank || typeof bank !== 'object' || Array.isArray(bank)) throw new ValidationError('Expected bank details object', 'bank_details');
  const account = text(bank.account_number, 'bank_details.account_number', false);
  if (!allowReview && !account) throw new ValidationError('Missing bank account', 'bank_details.account_number');
  return { valid: !mismatch, normalized: {
    invoice_number: invoiceNumber, vendor_id: vendor, po_number: po || null,
    invoice_date: invoiceDate, due_date: dueDate, currency,
    line_items: lines, subtotal: subtotal / 100, tax_amount: tax / 100, total_amount: total / 100,
    math_valid: !mismatch, vendor_tax_id: text(invoice.vendor_tax_id, 'vendor_tax_id', false),
    bank_details: { account_number: account, routing_number: text(bank.routing_number, 'bank_details.routing_number', false) },
  } };
}

module.exports = { validateInvoice, ValidationError, cents, quantityMilli };
