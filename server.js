// Business Manager — zero-dependency server (Node >= 22.13: built-in node:sqlite + node:http)
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
// Listens on this computer only by default. Use HOST=0.0.0.0 to allow other devices (put HTTPS in front and set COOKIE_SECURE=1).
const HOST = process.env.HOST || '127.0.0.1';
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const ALLOW_REMOTE_SETUP = process.env.ALLOW_REMOTE_SETUP === '1';
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'business.db');
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new DatabaseSync(DB_FILE);
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, email TEXT DEFAULT '', phone TEXT DEFAULT '', address TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, sku TEXT DEFAULT '',
  price REAL NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0,
  stock REAL NOT NULL DEFAULT 0, reorder_level REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  issue_date TEXT NOT NULL, due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent',          -- draft | sent  (paid/overdue are derived)
  tax_rate REAL NOT NULL DEFAULT 0, notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  description TEXT NOT NULL, qty REAL NOT NULL, unit_price REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount REAL NOT NULL, date TEXT NOT NULL,
  method TEXT DEFAULT 'Bank transfer', reference TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Other',
  vendor TEXT DEFAULT '', description TEXT DEFAULT '', amount REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_items_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_pay_invoice ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_pay_date ON payments(date);
CREATE INDEX IF NOT EXISTS idx_exp_date ON expenses(date);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff',            -- owner | staff
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
`);

// ---------- helpers ----------
const all = (sql, ...p) => db.prepare(sql).all(...p);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);
const notFound = (what = 'Record') => new HttpError(404, `${what} not found`);

function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

const todayStr = () => localDate(new Date());
function localDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const offsetDate = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return localDate(d); };

const LABELS = {
  name: 'Name', email: 'Email', phone: 'Phone', address: 'Address', sku: 'SKU', price: 'Selling price', cost: 'Unit cost',
  stock: 'Stock on hand', reorder_level: 'Reorder level', date: 'Date', amount: 'Amount', category: 'Category',
  vendor: 'Vendor', description: 'Description', issue_date: 'Issue date', due_date: 'Due date', tax_rate: 'Tax rate',
  notes: 'Notes', customer_id: 'Customer', invoice_id: 'Invoice', method: 'Payment method', reference: 'Payment reference',
  business_name: 'Business name', business_address: 'Business address', currency: 'Currency',
};
const label = (k) => LABELS[k] || k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9][0-9\s().-]{5,24}$/;
const MAX_TEXT = 2000;

// Every field is required. spec: 'str' | 'email' | 'phone' | 'num' | 'date'. (Legacy '!' suffix is accepted and ignored.)
// Numbers must be entered explicitly (0 is fine) and cannot be negative.
function clean(b, spec) {
  const o = {};
  for (const [k, t] of Object.entries(spec)) {
    const type = t.replace('!', '');
    let v = b?.[k];
    if (type === 'num') {
      if (v == null || String(v).trim() === '') throw bad(`${label(k)} is required`);
      v = Number(v);
      if (!Number.isFinite(v) || v < 0) throw bad(`${label(k)} must be a non-negative number`);
    } else if (type === 'date') {
      if (v == null || String(v).trim() === '') throw bad(`${label(k)} is required`);
      v = String(v);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw bad(`${label(k)} must be a valid date`);
    } else {
      v = v == null ? '' : String(v).trim();
      if (!v) throw bad(`${label(k)} is required`);
      if (v.length > MAX_TEXT) throw bad(`${label(k)} is too long`);
      if (type === 'email' && !EMAIL_RE.test(v)) throw bad('Enter a valid email address');
      if (type === 'phone' && (!PHONE_RE.test(v) || v.replace(/\D/g, '').length < 7 || v.replace(/\D/g, '').length > 15))
        throw bad('Enter a valid phone number (7–15 digits)');
    }
    o[k] = v;
  }
  return o;
}

// ---------- settings ----------
const DEFAULT_SETTINGS = { business_name: 'My Business', business_address: '', currency: 'USD' };
const getSettings = () => {
  const s = { ...DEFAULT_SETTINGS };
  for (const r of all('SELECT key, value FROM settings')) s[r.key] = r.value;
  return s;
};

// ---------- invoices ----------
const INV_SQL = `
  SELECT i.*, c.name AS customer_name, c.email AS customer_email, c.address AS customer_address,
    COALESCE((SELECT SUM(qty * unit_price) FROM invoice_items WHERE invoice_id = i.id), 0) AS subtotal,
    COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id), 0) AS paid
  FROM invoices i JOIN customers c ON c.id = i.customer_id`;

function decorate(r) {
  const subtotal = round2(r.subtotal);
  const total = round2(subtotal * (1 + r.tax_rate / 100));
  const paid = round2(r.paid);
  const balance = round2(total - paid);
  let payment_status;
  if (r.status === 'draft') payment_status = 'draft';
  else if (balance <= 0.005) payment_status = 'paid';
  else if (r.due_date < todayStr()) payment_status = 'overdue';
  else if (paid > 0) payment_status = 'partial';
  else payment_status = 'pending';
  return { ...r, subtotal, tax: round2(total - subtotal), total, paid, balance, payment_status };
}
const invoiceRows = () => all(`${INV_SQL} ORDER BY i.issue_date DESC, i.id DESC`).map(decorate);
const getInvoice = (id) => {
  const r = get(`${INV_SQL} WHERE i.id = ?`, id);
  if (!r) return null;
  const inv = decorate(r);
  inv.items = all('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id', id);
  inv.payments = all('SELECT * FROM payments WHERE invoice_id = ? ORDER BY date, id', id);
  return inv;
};

function nextInvoiceNumber() {
  const row = get(`SELECT MAX(CAST(SUBSTR(number, 5) AS INTEGER)) AS n FROM invoices WHERE number LIKE 'INV-%'`);
  return 'INV-' + String((row?.n || 0) + 1).padStart(4, '0');
}

function cleanItems(items) {
  if (!Array.isArray(items) || !items.length) throw bad('Add at least one line item');
  return items.map((it, i) => {
    const blank = (v) => v == null || String(v).trim() === '';
    const description = String(it.description ?? '').trim();
    if (!description) throw bad(`Line ${i + 1}: description is required`);
    if (blank(it.qty)) throw bad(`Line ${i + 1}: quantity is required`);
    if (blank(it.unit_price)) throw bad(`Line ${i + 1}: unit price is required`);
    const qty = Number(it.qty);
    const unit_price = Number(it.unit_price);
    if (!(qty > 0)) throw bad(`Line ${i + 1}: quantity must be greater than 0`);
    if (!(unit_price >= 0)) throw bad(`Line ${i + 1}: price must be 0 or more`);
    let product_id = it.product_id ? Number(it.product_id) : null;
    if (product_id && !get('SELECT id FROM products WHERE id = ?', product_id)) product_id = null;
    return { product_id, description, qty, unit_price };
  });
}

// sign = -1 deducts stock (invoice issued), +1 returns it
function adjustStock(items, sign) {
  for (const it of items) {
    if (!it.product_id) continue;
    run('UPDATE products SET stock = stock + ? WHERE id = ?', sign * it.qty, it.product_id);
    if (sign < 0) {
      const p = get('SELECT name, stock FROM products WHERE id = ?', it.product_id);
      if (p.stock < 0) throw bad(`Insufficient stock for "${p.name}" (short by ${-p.stock})`);
    }
  }
}

function invoiceFields(b) {
  const f = clean(b, { customer_id: 'num!', issue_date: 'date!', due_date: 'date!', tax_rate: 'num', notes: 'str' });
  if (!get('SELECT id FROM customers WHERE id = ?', f.customer_id)) throw bad('Select a valid customer');
  if (f.due_date < f.issue_date) throw bad('Due date cannot be before the issue date');
  f.status = b.status === 'draft' ? 'draft' : 'sent';
  return f;
}

function insertInvoice(b, touchStock = true) {
  const f = invoiceFields(b);
  const items = cleanItems(b.items);
  const number = String(b.number || '').trim() || nextInvoiceNumber();
  if (get('SELECT id FROM invoices WHERE number = ?', number)) throw bad(`Invoice number ${number} already exists`);
  const r = run(
    'INSERT INTO invoices (number, customer_id, issue_date, due_date, status, tax_rate, notes) VALUES (?,?,?,?,?,?,?)',
    number, f.customer_id, f.issue_date, f.due_date, f.status, f.tax_rate, f.notes);
  const id = Number(r.lastInsertRowid);
  for (const it of items)
    run('INSERT INTO invoice_items (invoice_id, product_id, description, qty, unit_price) VALUES (?,?,?,?,?)',
      id, it.product_id, it.description, it.qty, it.unit_price);
  if (touchStock && f.status !== 'draft') adjustStock(items, -1);
  return id;
}

function updateInvoice(id, b) {
  const old = get('SELECT * FROM invoices WHERE id = ?', id);
  if (!old) throw notFound('Invoice');
  const f = invoiceFields(b);
  const items = cleanItems(b.items);
  if (old.status !== 'draft') adjustStock(all('SELECT * FROM invoice_items WHERE invoice_id = ?', id), +1);
  run('UPDATE invoices SET customer_id=?, issue_date=?, due_date=?, status=?, tax_rate=?, notes=? WHERE id=?',
    f.customer_id, f.issue_date, f.due_date, f.status, f.tax_rate, f.notes, id);
  run('DELETE FROM invoice_items WHERE invoice_id = ?', id);
  for (const it of items)
    run('INSERT INTO invoice_items (invoice_id, product_id, description, qty, unit_price) VALUES (?,?,?,?,?)',
      id, it.product_id, it.description, it.qty, it.unit_price);
  if (f.status !== 'draft') adjustStock(items, -1);
  const inv = getInvoice(id);
  if (f.status === 'draft' && inv.paid > 0) throw bad('Cannot set an invoice with payments back to draft');
  if (inv.total < inv.paid - 0.005) throw bad('Invoice total cannot be lower than the amount already paid');
}

// ---------- reporting ----------
const monthOf = (d) => d.slice(0, 7);
function monthsBetween(a, b) {
  const out = [];
  let [y, m] = a.split('-').map(Number);
  const [ey, em] = b.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

function monthly(from, to, monthFrom, monthTo) {
  const inc = Object.fromEntries(all(
    `SELECT SUBSTR(date,1,7) m, SUM(amount) s FROM payments WHERE date BETWEEN ? AND ? GROUP BY m`, from, to).map((r) => [r.m, r.s]));
  const exp = Object.fromEntries(all(
    `SELECT SUBSTR(date,1,7) m, SUM(amount) s FROM expenses WHERE date BETWEEN ? AND ? GROUP BY m`, from, to).map((r) => [r.m, r.s]));
  return monthsBetween(monthFrom, monthTo).map((m) => {
    const income = round2(inc[m] || 0), expenses = round2(exp[m] || 0);
    return { month: m, income, expenses, profit: round2(income - expenses) };
  });
}

function dashboard() {
  const today = todayStr();
  const invs = invoiceRows().filter((i) => i.status !== 'draft');
  const income = round2(get('SELECT COALESCE(SUM(amount),0) s FROM payments').s);
  const expenses = round2(get('SELECT COALESCE(SUM(amount),0) s FROM expenses').s);
  const curMonth = monthOf(today);
  const start = new Date(); start.setDate(1); start.setMonth(start.getMonth() - 5);
  const series = monthly('0000-01-01', '9999-12-31', monthOf(localDate(start)), curMonth);
  const cur = series[series.length - 1];
  const open = invs.filter((i) => i.balance > 0.005);
  return {
    income, expenses, profit: round2(income - expenses),
    outstanding: round2(open.reduce((s, i) => s + i.balance, 0)),
    overdue: round2(open.filter((i) => i.payment_status === 'overdue').reduce((s, i) => s + i.balance, 0)),
    overdueCount: open.filter((i) => i.payment_status === 'overdue').length,
    openCount: open.length,
    month: { income: cur.income, expenses: cur.expenses, profit: cur.profit },
    series,
    lowStock: all('SELECT * FROM products WHERE stock <= reorder_level ORDER BY stock - reorder_level LIMIT 8'),
    recentInvoices: invoiceRows().slice(0, 6),
    counts: {
      customers: get('SELECT COUNT(*) n FROM customers').n,
      products: get('SELECT COUNT(*) n FROM products').n,
      invoices: get('SELECT COUNT(*) n FROM invoices').n,
      expenses: get('SELECT COUNT(*) n FROM expenses').n,
    },
  };
}

function report(q) {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from || '') ? q.from : '0000-01-01';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to || '') ? q.to : '9999-12-31';
  const income = round2(get('SELECT COALESCE(SUM(amount),0) s FROM payments WHERE date BETWEEN ? AND ?', from, to).s);
  const expenses = round2(get('SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE date BETWEEN ? AND ?', from, to).s);
  const invoiced = round2(invoiceRows()
    .filter((i) => i.status !== 'draft' && i.issue_date >= from && i.issue_date <= to)
    .reduce((s, i) => s + i.total, 0));
  let mFrom = from, mTo = to;
  if (from === '0000-01-01') {
    mFrom = get(`SELECT MIN(d) d FROM (SELECT MIN(date) d FROM payments UNION ALL SELECT MIN(date) FROM expenses)`).d || todayStr();
  }
  if (to === '9999-12-31') mTo = todayStr();
  mFrom = monthOf(mFrom); mTo = monthOf(mTo);
  if (mFrom > mTo) mTo = mFrom;
  return {
    from: q.from || '', to: q.to || '',
    invoiced, income, expenses, profit: round2(income - expenses),
    monthly: monthly(from, to, mFrom, mTo),
    expenseByCategory: all(
      `SELECT category, ROUND(SUM(amount),2) total, COUNT(*) count FROM expenses WHERE date BETWEEN ? AND ? GROUP BY category ORDER BY total DESC`, from, to),
    topCustomers: all(
      `SELECT c.id, c.name, ROUND(SUM(p.amount),2) total FROM payments p
       JOIN invoices i ON i.id = p.invoice_id JOIN customers c ON c.id = i.customer_id
       WHERE p.date BETWEEN ? AND ? GROUP BY c.id ORDER BY total DESC LIMIT 5`, from, to),
  };
}

// ---------- sample data ----------
function seed() {
  const customers = [
    ['Acme Retail Ltd', 'accounts@acmeretail.example', '+1 555 0101', '12 Market Street, Springfield'],
    ['Bright Offices Co', 'finance@brightoffices.example', '+1 555 0102', '88 Harbor Road, Rivertown'],
    ['Greenleaf Cafe', 'hello@greenleaf.example', '+1 555 0103', '4 Garden Lane, Maple City'],
    ['Northwind Traders', 'ap@northwind.example', '+1 555 0104', '230 Industrial Ave, Lakeside'],
    ['Sunrise Clinic', 'admin@sunriseclinic.example', '+1 555 0105', '19 Park Blvd, Hillview'],
    ['Pixel Studio', 'billing@pixelstudio.example', '+1 555 0106', '7 Creative Court, Eastport'],
  ];
  const cid = customers.map((c) => Number(run('INSERT INTO customers (name,email,phone,address) VALUES (?,?,?,?)', ...c).lastInsertRowid));

  const products = [
    ['Laptop Stand', 'LS-100', 45, 28, 40, 10], ['Wireless Mouse', 'WM-210', 25, 12, 8, 15],
    ['Mechanical Keyboard', 'KB-330', 89, 52, 22, 8], ['USB-C Hub', 'UH-440', 39, 19, 60, 20],
    ['Monitor 24"', 'MN-550', 169, 110, 14, 5], ['HD Webcam', 'WC-660', 59, 31, 4, 6],
    ['Desk Lamp', 'DL-770', 29, 14, 35, 10], ['Notebook Pack (5)', 'NB-880', 12, 5, 90, 30],
  ];
  const pid = products.map((p) => Number(run('INSERT INTO products (name,sku,price,cost,stock,reorder_level) VALUES (?,?,?,?,?,?)', ...p).lastInsertRowid));

  for (let i = 0; i < 36; i++) {
    const issue = offsetDate(-(150 - i * 4));
    const due = (() => { const d = new Date(issue + 'T00:00:00'); d.setDate(d.getDate() + 30); return localDate(d); })();
    const items = [0, 1, 2].slice(0, 1 + (i % 3)).map((k) => {
      const pi = (i + k * 3) % products.length;
      return { product_id: pid[pi], description: products[pi][0], qty: 2 + ((i + k) % 5) * 2, unit_price: products[pi][2] };
    });
    items.push({ product_id: null, description: 'Setup & delivery', qty: 1, unit_price: 20 + (i % 4) * 10 });
    const id = insertInvoice({
      customer_id: cid[i % cid.length], issue_date: issue, due_date: due,
      status: i === 35 ? 'draft' : 'sent', tax_rate: 8, notes: 'Thank you for your business.', items,
    }, false);
    if (i === 35) continue;
    const total = getInvoice(id).total;
    const payDate = (() => { const d = new Date(issue + 'T00:00:00'); d.setDate(d.getDate() + 12); return localDate(d); })();
    if (payDate > todayStr()) continue;
    if (i % 3 !== 0 && i % 5 !== 0) run('INSERT INTO payments (invoice_id, amount, date, method, reference) VALUES (?,?,?,?,?)', id, total, payDate, i % 2 ? 'Bank transfer' : 'Card', `REF-${1000 + i}`);
    else if (i % 5 === 0 && i % 3 !== 0) run('INSERT INTO payments (invoice_id, amount, date, method, reference) VALUES (?,?,?,?,?)', id, round2(total / 2), payDate, 'Bank transfer', `REF-${1000 + i}`);
  }

  const exp = [
    ['Rent', 'Harbor Properties', 'Office rent', 700], ['Utilities', 'City Power & Water', 'Electricity and water', 210],
    ['Salaries', 'Payroll', 'Staff salaries', 900], ['Software', 'CloudSuite', 'Team subscriptions', 95],
    ['Marketing', 'AdWorks', 'Online advertising', 350], ['Supplies', 'OfficeMart', 'Stationery & supplies', 78],
    ['Travel', 'FastCabs', 'Client visits', 64], ['Inventory', 'Global Distributors', 'Stock purchase', 400],
  ];
  for (let m = 0; m < 6; m++) {
    exp.forEach((e, k) => {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - m); d.setDate(Math.min(1 + k * 3, 28));
      if (localDate(d) > todayStr()) return;
      const amount = round2(e[3] * (1 + ((m * 7 + k * 3) % 9 - 4) / 40));
      run('INSERT INTO expenses (date, category, vendor, description, amount) VALUES (?,?,?,?,?)', localDate(d), e[0], e[1], e[2], amount);
    });
  }
}

function resetAll() {
  for (const t of ['payments', 'invoice_items', 'invoices', 'expenses', 'products', 'customers'])
    run(`DELETE FROM ${t}`);
  run(`DELETE FROM sqlite_sequence`);
}

// ---------- routes ----------
const routes = [];
// route(method, pattern, [opts], handler) — opts: { public: true } skips login, { owner: true } needs the owner role
const route = (method, pattern, a, b) => {
  const [opts, fn] = typeof a === 'function' ? [{}, a] : [a, b];
  routes.push({ method, opts, fn, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$') });
};
const idOf = (p) => { const n = Number(p.id); if (!Number.isInteger(n)) throw notFound(); return n; };

// ---------- authentication ----------
const SESSION_DAYS = 7;
const MIN_PASSWORD = 8;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt:${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
function verifyPassword(password, stored) {
  const [alg, salt, hash] = String(stored).split(':');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const a = Buffer.from(hash, 'hex');
  const b = crypto.scryptSync(password, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const DUMMY_HASH = hashPassword('not-a-real-password'); // keeps login timing similar for unknown users

function cleanUsername(v) {
  const u = String(v ?? '').trim();
  if (!/^[A-Za-z0-9._@-]{3,40}$/.test(u)) throw bad('Username must be 3–40 characters: letters, numbers, . _ - @');
  return u;
}
function cleanPassword(v) {
  const p = String(v ?? '');
  if (p.length < MIN_PASSWORD) throw bad(`Password must be at least ${MIN_PASSWORD} characters`);
  if (p.length > 200) throw bad('Password is too long');
  return p;
}

const parseCookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split(/=(.*)/s).slice(0, 2)).filter(([k]) => k));
function authenticate(req) {
  const sid = parseCookies(req).sid;
  if (!sid) return null;
  return get(
    `SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`, sha256(sid), Date.now()) || null;
}
function startSession(res, userId) {
  run('DELETE FROM sessions WHERE expires_at <= ?', Date.now());
  const token = crypto.randomBytes(32).toString('base64url');
  run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)', sha256(token), userId, Date.now() + SESSION_DAYS * 864e5);
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${COOKIE_SECURE ? '; Secure' : ''}`);
}
const clearCookie = (res) => res.setHeader('Set-Cookie', `sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${COOKIE_SECURE ? '; Secure' : ''}`);

// brute-force throttle: max 8 failed logins per IP+username per 10 minutes
const failures = new Map();
function checkThrottle(key) {
  const f = failures.get(key);
  if (f && f.until > Date.now() && f.count >= 8) throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
}
function noteFailure(key) {
  const now = Date.now();
  const f = failures.get(key);
  if (!f || f.until <= now) failures.set(key, { count: 1, until: now + 10 * 60e3 });
  else f.count++;
  if (failures.size > 5000) for (const [k, v] of failures) if (v.until <= now) failures.delete(k);
}

const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role });
const userCount = () => get('SELECT COUNT(*) n FROM users').n;
const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

route('GET', '/api/auth/status', { public: true }, ({ user }) => ({
  setup_needed: userCount() === 0,
  user: user ? publicUser(user) : null,
  business_name: getSettings().business_name,
}));

route('POST', '/api/auth/setup', { public: true }, ({ body, req, res }) => {
  if (userCount() > 0) throw new HttpError(409, 'An account already exists. Please sign in.');
  if (!isLoopback(req) && !ALLOW_REMOTE_SETUP)
    throw new HttpError(403, 'First-time setup must be done from the computer running the server (or start it with ALLOW_REMOTE_SETUP=1).');
  const username = cleanUsername(body.username), password = cleanPassword(body.password);
  const id = Number(run('INSERT INTO users (username, password_hash, role) VALUES (?,?,?)', username, hashPassword(password), 'owner').lastInsertRowid);
  startSession(res, id);
  return { user: { id, username, role: 'owner' } };
});

route('POST', '/api/auth/login', { public: true }, ({ body, req, res }) => {
  const username = String(body.username ?? '').trim(), password = String(body.password ?? '');
  const key = `${req.socket.remoteAddress}|${username.toLowerCase()}`;
  checkThrottle(key);
  const u = get('SELECT * FROM users WHERE username = ?', username);
  const ok = verifyPassword(password, u ? u.password_hash : DUMMY_HASH) && !!u;
  if (!ok) { noteFailure(key); throw new HttpError(401, 'Incorrect username or password'); }
  failures.delete(key);
  startSession(res, u.id);
  return { user: publicUser(u) };
});

route('POST', '/api/auth/logout', { public: true }, ({ req, res }) => {
  const sid = parseCookies(req).sid;
  if (sid) run('DELETE FROM sessions WHERE token_hash = ?', sha256(sid));
  clearCookie(res);
  return { ok: true };
});

route('POST', '/api/auth/password', ({ body, user, req }) => {
  const u = get('SELECT * FROM users WHERE id = ?', user.id);
  if (!verifyPassword(String(body.current_password ?? ''), u.password_hash)) throw bad('Current password is incorrect');
  const password = cleanPassword(body.new_password);
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), user.id);
  // sign out every other device
  run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', user.id, sha256(parseCookies(req).sid));
  return { ok: true };
});

// user management (owner only)
route('GET', '/api/users', { owner: true }, () => all('SELECT id, username, role, created_at FROM users ORDER BY id'));
route('POST', '/api/users', { owner: true }, ({ body }) => {
  const username = cleanUsername(body.username), password = cleanPassword(body.password);
  if (get('SELECT 1 FROM users WHERE username = ?', username)) throw new HttpError(409, 'That username is already taken');
  const id = Number(run('INSERT INTO users (username, password_hash, role) VALUES (?,?,?)', username, hashPassword(password), 'staff').lastInsertRowid);
  return get('SELECT id, username, role, created_at FROM users WHERE id = ?', id);
});
route('PUT', '/api/users/:id/password', { owner: true }, ({ params, body }) => {
  const id = idOf(params), password = cleanPassword(body.password);
  if (!run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), id).changes) throw notFound('User');
  run('DELETE FROM sessions WHERE user_id = ?', id);
  return { ok: true };
});
route('DELETE', '/api/users/:id', { owner: true }, ({ params, user }) => {
  const id = idOf(params);
  if (id === user.id) throw bad('You cannot delete your own account');
  if (!run('DELETE FROM users WHERE id = ?', id).changes) throw notFound('User');
  return { ok: true };
});

route('GET', '/api/settings', () => getSettings());
route('PUT', '/api/settings', { owner: true }, ({ body }) => {
  const f = clean(body, { business_name: 'str', business_address: 'str', currency: 'str' });
  if (!/^[A-Z]{3}$/.test(f.currency)) throw bad('Currency must be a 3-letter code, e.g. USD');
  for (const [k, v] of Object.entries(f))
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
  return getSettings();
});

route('GET', '/api/dashboard', () => dashboard());
route('GET', '/api/reports', ({ query }) => report(query));

// customers
route('GET', '/api/customers', () => {
  const stats = {};
  for (const i of invoiceRows().filter((x) => x.status !== 'draft')) {
    const s = (stats[i.customer_id] ||= { invoiced: 0, paid: 0, balance: 0, invoices: 0 });
    s.invoiced += i.total; s.paid += i.paid; s.balance += i.balance; s.invoices++;
  }
  return all('SELECT * FROM customers ORDER BY name COLLATE NOCASE').map((c) => {
    const s = stats[c.id] || { invoiced: 0, paid: 0, balance: 0, invoices: 0 };
    return { ...c, invoiced: round2(s.invoiced), paid: round2(s.paid), balance: round2(s.balance), invoices: s.invoices };
  });
});
const CUSTOMER = { name: 'str', email: 'email', phone: 'phone', address: 'str' };
route('POST', '/api/customers', ({ body }) => {
  const f = clean(body, CUSTOMER);
  const id = Number(run('INSERT INTO customers (name,email,phone,address) VALUES (?,?,?,?)', f.name, f.email, f.phone, f.address).lastInsertRowid);
  return get('SELECT * FROM customers WHERE id = ?', id);
});
route('PUT', '/api/customers/:id', ({ params, body }) => {
  const id = idOf(params), f = clean(body, CUSTOMER);
  if (!run('UPDATE customers SET name=?, email=?, phone=?, address=? WHERE id=?', f.name, f.email, f.phone, f.address, id).changes) throw notFound('Customer');
  return get('SELECT * FROM customers WHERE id = ?', id);
});
route('DELETE', '/api/customers/:id', ({ params }) => {
  const id = idOf(params);
  if (get('SELECT 1 FROM invoices WHERE customer_id = ?', id)) throw new HttpError(409, 'This customer has invoices. Delete those invoices first.');
  if (!run('DELETE FROM customers WHERE id = ?', id).changes) throw notFound('Customer');
  return { ok: true };
});

// products / inventory
route('GET', '/api/products', () => all('SELECT * FROM products ORDER BY name COLLATE NOCASE'));
const PRODUCT = { name: 'str', sku: 'str', price: 'num', cost: 'num', stock: 'num', reorder_level: 'num' };
const productFields = (b) => {
  const f = clean(b, PRODUCT);
  if (!(f.price > 0)) throw bad('Selling price must be greater than 0');
  return f;
};
route('POST', '/api/products', ({ body }) => {
  const f = productFields(body);
  const id = Number(run('INSERT INTO products (name,sku,price,cost,stock,reorder_level) VALUES (?,?,?,?,?,?)', f.name, f.sku, f.price, f.cost, f.stock, f.reorder_level).lastInsertRowid);
  return get('SELECT * FROM products WHERE id = ?', id);
});
route('PUT', '/api/products/:id', ({ params, body }) => {
  const id = idOf(params), f = productFields(body);
  if (!run('UPDATE products SET name=?, sku=?, price=?, cost=?, stock=?, reorder_level=? WHERE id=?', f.name, f.sku, f.price, f.cost, f.stock, f.reorder_level, id).changes) throw notFound('Product');
  return get('SELECT * FROM products WHERE id = ?', id);
});
route('POST', '/api/products/:id/restock', ({ params, body }) => {
  const id = idOf(params), qty = Number(body?.qty);
  if (!Number.isFinite(qty) || qty === 0) throw bad('Enter a quantity (negative to remove stock)');
  const p = get('SELECT * FROM products WHERE id = ?', id);
  if (!p) throw notFound('Product');
  if (p.stock + qty < 0) throw bad('Stock cannot go below zero');
  run('UPDATE products SET stock = stock + ? WHERE id = ?', qty, id);
  return get('SELECT * FROM products WHERE id = ?', id);
});
route('DELETE', '/api/products/:id', ({ params }) => {
  if (!run('DELETE FROM products WHERE id = ?', idOf(params)).changes) throw notFound('Product');
  return { ok: true };
});

// expenses
route('GET', '/api/expenses', () => all('SELECT * FROM expenses ORDER BY date DESC, id DESC'));
const EXPENSE = { date: 'date!', category: 'str!', vendor: 'str', description: 'str', amount: 'num!' };
const expenseFields = (b) => {
  const f = clean(b, EXPENSE);
  if (!(f.amount > 0)) throw bad('Amount must be greater than 0');
  return f;
};
route('POST', '/api/expenses', ({ body }) => {
  const f = expenseFields(body);
  const id = Number(run('INSERT INTO expenses (date,category,vendor,description,amount) VALUES (?,?,?,?,?)', f.date, f.category, f.vendor, f.description, f.amount).lastInsertRowid);
  return get('SELECT * FROM expenses WHERE id = ?', id);
});
route('PUT', '/api/expenses/:id', ({ params, body }) => {
  const id = idOf(params), f = expenseFields(body);
  if (!run('UPDATE expenses SET date=?, category=?, vendor=?, description=?, amount=? WHERE id=?', f.date, f.category, f.vendor, f.description, f.amount, id).changes) throw notFound('Expense');
  return get('SELECT * FROM expenses WHERE id = ?', id);
});
route('DELETE', '/api/expenses/:id', ({ params }) => {
  if (!run('DELETE FROM expenses WHERE id = ?', idOf(params)).changes) throw notFound('Expense');
  return { ok: true };
});

// invoices
route('GET', '/api/invoices', () => invoiceRows());
route('GET', '/api/invoices/next-number', () => ({ number: nextInvoiceNumber() }));
route('GET', '/api/invoices/:id', ({ params }) => getInvoice(idOf(params)) || (() => { throw notFound('Invoice'); })());
route('POST', '/api/invoices', ({ body }) => tx(() => getInvoice(insertInvoice(body))));
route('PUT', '/api/invoices/:id', ({ params, body }) => tx(() => { const id = idOf(params); updateInvoice(id, body); return getInvoice(id); }));
route('DELETE', '/api/invoices/:id', ({ params }) => tx(() => {
  const id = idOf(params);
  const inv = get('SELECT * FROM invoices WHERE id = ?', id);
  if (!inv) throw notFound('Invoice');
  if (inv.status !== 'draft') adjustStock(all('SELECT * FROM invoice_items WHERE invoice_id = ?', id), +1);
  run('DELETE FROM invoices WHERE id = ?', id);
  return { ok: true };
}));

// payments
route('GET', '/api/payments', () => all(
  `SELECT p.*, i.number AS invoice_number, c.name AS customer_name
   FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN customers c ON c.id = i.customer_id
   ORDER BY p.date DESC, p.id DESC`));
route('POST', '/api/payments', ({ body }) => tx(() => {
  const f = clean(body, { invoice_id: 'num!', amount: 'num!', date: 'date!', method: 'str', reference: 'str' });
  const inv = getInvoice(f.invoice_id);
  if (!inv) throw bad('Select a valid invoice');
  if (inv.status === 'draft') throw bad('Draft invoices cannot receive payments. Mark the invoice as sent first.');
  if (!(f.amount > 0)) throw bad('Amount must be greater than 0');
  if (f.amount > inv.balance + 0.005) throw bad(`Amount exceeds the outstanding balance (${inv.balance.toFixed(2)})`);
  const id = Number(run('INSERT INTO payments (invoice_id, amount, date, method, reference) VALUES (?,?,?,?,?)', f.invoice_id, f.amount, f.date, f.method || 'Other', f.reference).lastInsertRowid);
  return get('SELECT * FROM payments WHERE id = ?', id);
}));
route('DELETE', '/api/payments/:id', ({ params }) => {
  if (!run('DELETE FROM payments WHERE id = ?', idOf(params)).changes) throw notFound('Payment');
  return { ok: true };
});

// data management
route('POST', '/api/seed', { owner: true }, () => {
  if (get('SELECT COUNT(*) n FROM customers').n || get('SELECT COUNT(*) n FROM invoices').n)
    throw new HttpError(409, 'Sample data can only be loaded into an empty database.');
  tx(seed);
  return { ok: true };
});
route('POST', '/api/reset', { owner: true }, () => { tx(resetAll); return { ok: true }; });

// ---------- http server ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
const PUBLIC = path.join(__dirname, 'public');

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 2e6) { reject(bad('Request too large')); req.destroy(); } });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(bad('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function send(res, status, payload, headers = {}) {
  const isJson = typeof payload !== 'string' && !Buffer.isBuffer(payload);
  res.writeHead(status, { 'Content-Type': isJson ? 'application/json' : 'text/plain', ...headers });
  res.end(isJson ? JSON.stringify(payload) : payload);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  try {
    if (url.pathname.startsWith('/api/')) {
      // CSRF defence in depth (cookie is also SameSite=Strict): reject cross-origin writes
      if (req.method !== 'GET' && req.headers.origin) {
        let originHost = '';
        try { originHost = new URL(req.headers.origin).host; } catch { /* invalid */ }
        if (originHost !== req.headers.host) throw new HttpError(403, 'Cross-origin request blocked');
      }
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(url.pathname);
        if (!m) continue;
        const user = authenticate(req);
        if (!r.opts.public && !user) throw new HttpError(401, 'Please sign in');
        if (r.opts.owner && user?.role !== 'owner') throw new HttpError(403, 'Only the account owner can do this');
        const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req);
        const result = r.fn({ params: { ...m.groups }, query: Object.fromEntries(url.searchParams), body, user, req, res });
        return send(res, req.method === 'POST' ? 201 : 200, result);
      }
      throw notFound('Endpoint');
    }
    // static files
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
      return send(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    if (/UNIQUE constraint/.test(e.message)) return send(res, 409, { error: 'That value already exists' });
    console.error(e);
    send(res, 500, { error: 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => console.log(`Business Manager running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
