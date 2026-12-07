'use strict';

/* ============================================================
   Core helpers
   ============================================================ */
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let settings = { business_name: 'My Business', business_address: '', currency: 'USD' };
let currentUser = null;

const money = (n) => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: settings.currency }).format(n || 0); }
  catch { return (n || 0).toFixed(2); }
};
const compact = (n) => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const qtyFmt = (n) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDate(new Date());
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoDate(d); };
const fmtDate = (iso) => iso ? new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const monthLabel = (ym, withYear) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, withYear ? { month: 'short', year: '2-digit' } : { month: 'short' });
};

async function api(method, url, body) {
  const res = await fetch('/api' + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/auth/') && currentUser) {
    showAuth('login', 'Your session has expired. Please sign in again.');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toast(msg, type = 'ok') {
  const t = document.createElement('div');
  t.className = 'toast' + (type === 'error' ? ' error' : '');
  t.textContent = msg;
  $('#toast-root').appendChild(t);
  setTimeout(() => t.remove(), type === 'error' ? 5000 : 2800);
}

/** Opens a modal. onSubmit(form) may throw; its message is shown inline. Returns { el, form, close }. */
function openModal({ title, body, submitLabel = 'Save', wide = false, footer = true, onSubmit, onOpen }) {
  const wrap = document.createElement('div');
  wrap.className = 'overlay';
  wrap.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="icon-btn" data-close aria-label="Close">&times;</button></div>
      <form class="modal-body">${body}<div class="err" role="alert" hidden></div>
        ${footer ? `<div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${esc(submitLabel)}</button></div>` : ''}
      </form>
    </div>`;
  $('#modal-root').appendChild(wrap);
  const form = $('form', wrap);
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  const showError = (m) => { const el = $('.err', form); el.textContent = m; el.hidden = false; };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onSubmit) return;
    const btn = $('.btn.primary', form);
    $('.err', form).hidden = true;
    const problem = findBlankField(form);
    if (problem) { showError(problem.message); problem.el.focus(); return; }
    if (btn) btn.disabled = true;
    try { await onSubmit(form); close(); }
    catch (err) { showError(err.message); if (btn) btn.disabled = false; }
  });
  if (onOpen) onOpen(form, close, showError);
  const first = $('input:not([type=hidden]):not([readonly]), select, textarea', form);
  if (first) first.focus();
  return { el: wrap, form, close };
}

const PHONE_RE = /^\+?[0-9][0-9\s().-]{5,24}$/;

/** Browser validation lets whitespace-only values through; catch those and bad phone numbers too. */
function findBlankField(form) {
  const nameOf = (el) => el.getAttribute('aria-label') || el.closest('label')?.childNodes[0]?.textContent?.replace(/[*(].*$/, '').trim() || 'This field';
  for (const el of $$('input, textarea', form)) {
    if (el.type === 'hidden' || el.type === 'password' || el.type === 'checkbox' || el.readOnly || !el.required) continue;
    const v = el.value.trim();
    if (!v) return { el, message: `${nameOf(el)} cannot be empty` };
    if (el.type === 'tel') {
      const digits = v.replace(/\D/g, '').length;
      if (!PHONE_RE.test(v) || digits < 7 || digits > 15) return { el, message: 'Enter a valid phone number (7–15 digits)' };
    }
  }
  return null;
}

const refresh = () => renderRoute();

const STATUS_LABEL = { paid: 'Paid', pending: 'Pending', partial: 'Partial', overdue: 'Overdue', draft: 'Draft' };
const statusBadge = (s) => `<span class="badge b-${s}">${STATUS_LABEL[s] || s}</span>`;

function fieldHtml(f, row) {
  const def = typeof f.default === 'function' ? f.default() : f.default;
  const val = row ? row[f.name] : def;
  const v = val ?? '';
  const cls = 'field' + (f.full ? ' full' : '');
  let input;
  if (f.type === 'select') {
    input = `<select name="${f.name}" required>${f.options.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    input = `<textarea name="${f.name}" required ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}>${esc(v)}</textarea>`;
  } else {
    const extra = f.type === 'number' ? 'step="any" min="0"' : '';
    input = `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${extra} required ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}>`;
  }
  // every field in this app is required
  return `<label class="${cls}">${esc(f.label)} *${input}</label>`;
}

/* ============================================================
   Generic list page (customers, expenses, inventory)
   ============================================================ */
function crudPage(cfg) {
  const st = { q: '', f: '' };
  return async (el) => {
    const rows = await api('GET', cfg.endpoint);
    el.innerHTML = `
      <div class="page-head">
        <div><h1>${cfg.title}</h1><div class="sub">${cfg.sub}</div></div>
        <div class="toolbar">
          <input class="search" type="search" id="q" placeholder="Search…" value="${esc(st.q)}" aria-label="Search">
          ${cfg.filter ? `<select id="f" aria-label="Filter"><option value="">${cfg.filter.all}</option>${cfg.filter.options.map((o) => `<option ${o === st.f ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>` : ''}
          <button class="btn primary" id="add">+ ${cfg.addLabel}</button>
        </div>
      </div>
      <div id="summary"></div>
      <div class="card"><div class="table-wrap" id="tbl"></div></div>`;

    const draw = () => {
      const q = st.q.toLowerCase();
      const shown = rows.filter((r) => (!st.f || r[cfg.filter.key] === st.f) && (!q || cfg.search.some((k) => String(r[k] ?? '').toLowerCase().includes(q))));
      $('#summary', el).innerHTML = cfg.summary ? `<div class="chips">${cfg.summary(shown, rows)}</div>` : '';
      $('#tbl', el).innerHTML = shown.length ? `
        <table>
          <thead><tr>${cfg.columns.map((c) => `<th class="${c.num ? 'num' : ''}">${c.h}</th>`).join('')}<th></th></tr></thead>
          <tbody>${shown.map((r) => `<tr>${cfg.columns.map((c) => `<td class="${c.num ? 'num' : ''}">${c.cell(r)}</td>`).join('')}
            <td class="actions">
              ${(cfg.actions || []).map((a) => `<button class="btn sm" data-act="${a.key}" data-id="${r.id}">${a.label}</button>`).join(' ')}
              <button class="btn sm" data-act="edit" data-id="${r.id}">Edit</button>
              <button class="btn sm danger" data-act="del" data-id="${r.id}">Delete</button>
            </td></tr>`).join('')}</tbody>
        </table>` : `<div class="empty">${rows.length ? 'Nothing matches your search.' : cfg.empty}</div>`;
    };
    draw();

    const form = (row) => openModal({
      title: row ? `Edit ${cfg.noun}` : `New ${cfg.noun}`,
      body: `<div class="form-grid">${cfg.fields.map((f) => fieldHtml(f, row)).join('')}</div>`,
      onSubmit: async (fm) => {
        await api(row ? 'PUT' : 'POST', `${cfg.endpoint}${row ? '/' + row.id : ''}`, Object.fromEntries(new FormData(fm)));
        toast(`${cfg.noun[0].toUpperCase() + cfg.noun.slice(1)} saved`);
        refresh();
      },
    });

    $('#q', el).addEventListener('input', (e) => { st.q = e.target.value; draw(); });
    $('#f', el)?.addEventListener('change', (e) => { st.f = e.target.value; draw(); });
    $('#add', el).addEventListener('click', () => form(null));
    $('#tbl', el).addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const row = rows.find((r) => r.id === Number(b.dataset.id));
      if (b.dataset.act === 'edit') return form(row);
      if (b.dataset.act === 'del') {
        if (!confirm(`Delete this ${cfg.noun}? This cannot be undone.`)) return;
        try { await api('DELETE', `${cfg.endpoint}/${row.id}`); toast('Deleted'); refresh(); }
        catch (err) { toast(err.message, 'error'); }
        return;
      }
      cfg.actions.find((a) => a.key === b.dataset.act).run(row);
    });
  };
}

const EXPENSE_CATEGORIES = ['Rent', 'Utilities', 'Salaries', 'Supplies', 'Marketing', 'Travel', 'Software', 'Taxes', 'Inventory', 'Insurance', 'Maintenance', 'Other'];

const customersPage = crudPage({
  endpoint: '/customers', title: 'Customers', sub: 'Everyone you invoice, with what they owe.', noun: 'customer', addLabel: 'New customer',
  empty: 'No customers yet. Add your first customer to start invoicing.',
  search: ['name', 'email', 'phone', 'address'],
  columns: [
    { h: 'Customer', cell: (r) => `<strong>${esc(r.name)}</strong><div class="sub">${esc(r.email)}</div>` },
    { h: 'Phone', cell: (r) => esc(r.phone) },
    { h: 'Invoices', num: true, cell: (r) => r.invoices },
    { h: 'Invoiced', num: true, cell: (r) => money(r.invoiced) },
    { h: 'Paid', num: true, cell: (r) => money(r.paid) },
    { h: 'Outstanding', num: true, cell: (r) => `<span class="${r.balance > 0.005 ? 'neg' : ''}">${money(r.balance)}</span>` },
  ],
  fields: [
    { name: 'name', label: 'Name', required: true, full: true },
    { name: 'email', label: 'Email', type: 'email' },
    { name: 'phone', label: 'Phone', type: 'tel' },
    { name: 'address', label: 'Address', type: 'textarea', full: true },
  ],
  summary: (shown, all) => `<span class="chip static">${all.length} customers</span><span class="chip static">Outstanding: ${money(all.reduce((s, r) => s + r.balance, 0))}</span>`,
});

const expensesPage = crudPage({
  endpoint: '/expenses', title: 'Expenses', sub: 'Record and categorize everything the business spends.', noun: 'expense', addLabel: 'New expense',
  empty: 'No expenses recorded yet.',
  search: ['vendor', 'description', 'category'],
  filter: { key: 'category', all: 'All categories', options: EXPENSE_CATEGORIES },
  columns: [
    { h: 'Date', cell: (r) => fmtDate(r.date) },
    { h: 'Category', cell: (r) => `<span class="badge b-pending">${esc(r.category)}</span>` },
    { h: 'Vendor', cell: (r) => esc(r.vendor) },
    { h: 'Description', cell: (r) => esc(r.description) },
    { h: 'Amount', num: true, cell: (r) => money(r.amount) },
  ],
  fields: [
    { name: 'date', label: 'Date', type: 'date', required: true, default: today },
    { name: 'category', label: 'Category', type: 'select', options: EXPENSE_CATEGORIES, required: true },
    { name: 'amount', label: 'Amount', type: 'number', required: true },
    { name: 'vendor', label: 'Vendor / paid to' },
    { name: 'description', label: 'Description', type: 'textarea', full: true },
  ],
  summary: (shown) => `<span class="chip static">${shown.length} expenses</span><span class="chip static">Total: ${money(shown.reduce((s, r) => s + r.amount, 0))}</span>`,
});

const inventoryPage = crudPage({
  endpoint: '/products', title: 'Inventory', sub: 'Products and stock levels. Stock is deducted automatically when invoices are issued.', noun: 'product', addLabel: 'New product',
  empty: 'No products yet. Add products to track stock and speed up invoicing.',
  search: ['name', 'sku'],
  columns: [
    { h: 'Product', cell: (r) => `<strong>${esc(r.name)}</strong><div class="sub">${esc(r.sku)}</div>` },
    { h: 'Price', num: true, cell: (r) => money(r.price) },
    { h: 'Cost', num: true, cell: (r) => money(r.cost) },
    { h: 'In stock', num: true, cell: (r) => `${r.stock <= r.reorder_level ? '<span class="badge b-low">Low</span> ' : ''}${qtyFmt(r.stock)}` },
    { h: 'Reorder at', num: true, cell: (r) => qtyFmt(r.reorder_level) },
    { h: 'Stock value', num: true, cell: (r) => money(r.stock * r.cost) },
  ],
  fields: [
    { name: 'name', label: 'Product name', required: true, full: true },
    { name: 'sku', label: 'SKU' },
    { name: 'price', label: 'Selling price', type: 'number', default: 0 },
    { name: 'cost', label: 'Unit cost', type: 'number', default: 0 },
    { name: 'stock', label: 'Stock on hand', type: 'number', default: 0 },
    { name: 'reorder_level', label: 'Reorder level', type: 'number', default: 0 },
  ],
  actions: [{
    key: 'restock', label: 'Adjust stock',
    run: (row) => openModal({
      title: `Adjust stock — ${row.name}`,
      body: `<p class="muted">Currently ${qtyFmt(row.stock)} in stock. Enter a positive number to add stock, negative to remove.</p>
             <label class="field">Quantity change<input name="qty" type="number" step="any" required></label>`,
      submitLabel: 'Update',
      onSubmit: async (fm) => { await api('POST', `/products/${row.id}/restock`, { qty: new FormData(fm).get('qty') }); toast('Stock updated'); refresh(); },
    }),
  }],
  summary: (shown, all) => {
    const low = all.filter((p) => p.stock <= p.reorder_level).length;
    return `<span class="chip static">${all.length} products</span><span class="chip static">Stock value: ${money(all.reduce((s, p) => s + p.stock * p.cost, 0))}</span><span class="chip static ${low ? 'neg' : ''}">${low} low on stock</span>`;
  },
});

/* ============================================================
   Charts
   ============================================================ */
function niceMax(v) {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

function barChart(series) {
  if (!series.length) return '<div class="empty">No data for this period.</div>';
  const W = 640, H = 240, L = 50, R = 8, T = 10, B = 28;
  const max = niceMax(Math.max(0, ...series.flatMap((s) => [s.income, s.expenses])));
  const iw = W - L - R, ih = H - T - B, band = iw / series.length, bw = Math.max(3, Math.min(24, band / 3));
  const y = (v) => T + ih - (v / max) * ih;
  const withYear = series.length > 12;
  const step = Math.ceil(series.length / 12);
  let out = '';
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    out += `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`;
  }
  series.forEach((s, i) => {
    const cx = L + band * i + band / 2;
    const h1 = ih - (y(s.income) - T), h2 = ih - (y(s.expenses) - T);
    out += `<rect x="${cx - bw - 1}" y="${y(s.income)}" width="${bw}" height="${h1}" rx="2" fill="var(--income)"><title>${monthLabel(s.month, true)} income: ${money(s.income)}</title></rect>`;
    out += `<rect x="${cx + 1}" y="${y(s.expenses)}" width="${bw}" height="${h2}" rx="2" fill="var(--expense)"><title>${monthLabel(s.month, true)} expenses: ${money(s.expenses)}</title></rect>`;
    if (i % step === 0) out += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${monthLabel(s.month, withYear)}</text>`;
  });
  return `<div class="legend"><span><i style="background:var(--income)"></i>Income</span><span><i style="background:var(--expense)"></i>Expenses</span></div>
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Income versus expenses by month">${out}</svg>`;
}

/* ============================================================
   Dashboard
   ============================================================ */
async function dashboardPage(el) {
  const d = await api('GET', '/dashboard');
  const empty = !d.counts.customers && !d.counts.invoices && !d.counts.expenses && !d.counts.products;
  el.innerHTML = `
    <div class="page-head"><div><h1>Dashboard</h1><div class="sub">How ${esc(settings.business_name)} is doing right now.</div></div>
      <div class="toolbar"><button class="btn" data-go="expenses">+ Expense</button><button class="btn primary" id="new-inv">+ New invoice</button></div></div>
    ${empty ? `<div class="card welcome"><h2>Welcome 👋</h2><p class="muted">Start by adding customers and products${currentUser?.role === 'owner' ? ', or load sample data to explore the app' : ''}.</p>
      ${currentUser?.role === 'owner' ? '<button class="btn primary" id="seed">Load sample data</button>' : ''}</div>` : ''}
    <div class="grid cols-4">
      <div class="card stat"><div class="label">Total income</div><div class="value pos">${money(d.income)}</div><div class="hint">${money(d.month.income)} this month</div></div>
      <div class="card stat"><div class="label">Total expenses</div><div class="value neg">${money(d.expenses)}</div><div class="hint">${money(d.month.expenses)} this month</div></div>
      <div class="card stat"><div class="label">Net profit</div><div class="value ${d.profit < 0 ? 'neg' : ''}">${money(d.profit)}</div><div class="hint">${money(d.month.profit)} this month</div></div>
      <div class="card stat"><div class="label">Outstanding</div><div class="value">${money(d.outstanding)}</div>
        <div class="hint ${d.overdue > 0 ? 'neg' : ''}">${d.overdue > 0 ? `${money(d.overdue)} overdue (${d.overdueCount})` : `${d.openCount} unpaid invoices`}</div></div>
    </div>
    <div class="grid cols-2 mt" style="grid-template-columns: 2fr 1fr">
      <div class="card card-pad"><h2>Income vs expenses — last 6 months</h2>${barChart(d.series)}</div>
      <div class="card card-pad"><h2>Low stock</h2>
        ${d.lowStock.length ? d.lowStock.map((p) => `<div class="bar-row" style="grid-template-columns:1fr auto"><span>${esc(p.name)}<div class="sub muted">Reorder at ${qtyFmt(p.reorder_level)}</div></span><span class="badge b-low">${qtyFmt(p.stock)} left</span></div>`).join('')
          : '<div class="muted">All products are well stocked.</div>'}
      </div>
    </div>
    <div class="card mt"><div class="card-pad" style="padding-bottom:0"><h2>Recent invoices</h2></div><div class="table-wrap">${invoiceTable(d.recentInvoices, true)}</div></div>`;
  $('#new-inv', el).addEventListener('click', () => openInvoiceForm());
  $('[data-go]', el).addEventListener('click', () => (location.hash = '#/expenses'));
  $('#seed', el)?.addEventListener('click', async () => {
    try { await api('POST', '/seed'); toast('Sample data loaded'); refresh(); } catch (e) { toast(e.message, 'error'); }
  });
  bindInvoiceRows(el);
}

/* ============================================================
   Invoices
   ============================================================ */
function invoiceTable(rows, compactMode) {
  if (!rows.length) return '<div class="empty">No invoices to show.</div>';
  return `<table><thead><tr><th>Invoice</th><th>Customer</th><th>Issued</th><th>Due</th><th class="num">Total</th>${compactMode ? '' : '<th class="num">Paid</th>'}<th class="num">Balance</th><th>Status</th></tr></thead>
    <tbody>${rows.map((i) => `<tr class="clickable" data-inv="${i.id}"><td><strong>${esc(i.number)}</strong></td><td>${esc(i.customer_name)}</td><td>${fmtDate(i.issue_date)}</td><td>${fmtDate(i.due_date)}</td>
      <td class="num">${money(i.total)}</td>${compactMode ? '' : `<td class="num">${money(i.paid)}</td>`}<td class="num">${money(i.balance)}</td><td>${statusBadge(i.payment_status)}</td></tr>`).join('')}</tbody></table>`;
}
const bindInvoiceRows = (el) => el.addEventListener('click', (e) => {
  const tr = e.target.closest('[data-inv]');
  if (tr) viewInvoice(Number(tr.dataset.inv));
});

const invState = { tab: 'all', q: '' };
async function invoicesPage(el) {
  const rows = await api('GET', '/invoices');
  const tabs = ['all', 'draft', 'pending', 'partial', 'overdue', 'paid'];
  el.innerHTML = `
    <div class="page-head"><div><h1>Invoices</h1><div class="sub">Create, send and track invoices.</div></div>
      <div class="toolbar"><input class="search" type="search" id="q" placeholder="Search invoice or customer…" value="${esc(invState.q)}" aria-label="Search"><button class="btn primary" id="add">+ New invoice</button></div></div>
    <div class="chips" id="tabs"></div>
    <div class="card"><div class="table-wrap" id="tbl"></div></div>`;
  const draw = () => {
    const q = invState.q.toLowerCase();
    $('#tabs', el).innerHTML = tabs.map((t) => {
      const n = t === 'all' ? rows.length : rows.filter((r) => r.payment_status === t).length;
      return `<button class="chip ${invState.tab === t ? 'active' : ''}" data-tab="${t}">${t === 'all' ? 'All' : STATUS_LABEL[t]} (${n})</button>`;
    }).join('');
    const shown = rows.filter((r) => (invState.tab === 'all' || r.payment_status === invState.tab) && (!q || r.number.toLowerCase().includes(q) || r.customer_name.toLowerCase().includes(q)));
    $('#tbl', el).innerHTML = rows.length ? invoiceTable(shown, false) : '<div class="empty">No invoices yet. Create your first invoice.</div>';
  };
  draw();
  $('#q', el).addEventListener('input', (e) => { invState.q = e.target.value; draw(); });
  $('#tabs', el).addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { invState.tab = b.dataset.tab; draw(); } });
  $('#add', el).addEventListener('click', () => openInvoiceForm());
  bindInvoiceRows(el);
}

async function openInvoiceForm(inv) {
  let customers, products, next;
  try {
    [customers, products, next] = await Promise.all([api('GET', '/customers'), api('GET', '/products'), inv ? null : api('GET', '/invoices/next-number')]);
  } catch (e) { return toast(e.message, 'error'); }
  if (!customers.length) { toast('Add a customer before creating an invoice', 'error'); location.hash = '#/customers'; return; }

  const prodOptions = (sel) => `<option value="">Custom item</option>${products.map((p) => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)} (${qtyFmt(p.stock)} in stock)</option>`).join('')}`;
  const row = (it = {}) => `<tr class="item">
      <td style="width:26%"><select class="it-product" aria-label="Product">${prodOptions(it.product_id)}</select></td>
      <td><input class="it-desc" placeholder="Description" value="${esc(it.description || '')}" aria-label="Line description" required></td>
      <td style="width:12%"><input class="it-qty" type="number" min="0" step="any" value="${it.qty ?? 1}" aria-label="Line quantity" required></td>
      <td style="width:15%"><input class="it-price" type="number" min="0" step="any" value="${it.unit_price ?? ''}" placeholder="0.00" aria-label="Line unit price" required></td>
      <td class="num it-total" style="width:12%"></td>
      <td style="width:4%"><button type="button" class="icon-btn it-del" aria-label="Remove line">&times;</button></td></tr>`;
  const issue = inv?.issue_date || today();

  openModal({
    title: inv ? `Edit ${inv.number}` : `New invoice ${next.number}`, wide: true, submitLabel: inv ? 'Save changes' : 'Create invoice',
    body: `
      <div class="form-grid" style="grid-template-columns:repeat(4,1fr)">
        <label class="field" style="grid-column: span 2">Customer *<select name="customer_id" required>${customers.map((c) => `<option value="${c.id}" ${c.id === inv?.customer_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label class="field">Issue date *<input type="date" name="issue_date" value="${issue}" required></label>
        <label class="field">Due date *<input type="date" name="due_date" value="${inv?.due_date || addDays(issue, 30)}" required></label>
        <label class="field">Status<select name="status"><option value="sent" ${inv?.status !== 'draft' ? 'selected' : ''}>Sent (issued)</option><option value="draft" ${inv?.status === 'draft' ? 'selected' : ''}>Draft</option></select></label>
        <label class="field">Tax rate (%) *<input type="number" name="tax_rate" min="0" step="any" value="${inv?.tax_rate ?? 0}" required></label>
      </div>
      <h3 style="margin:16px 0 6px;font-size:14px">Line items</h3>
      <table class="items-table"><thead><tr><th>Product</th><th>Description</th><th>Qty</th><th>Unit price</th><th class="num">Amount</th><th></th></tr></thead>
        <tbody id="items">${(inv?.items?.length ? inv.items : [{}]).map(row).join('')}</tbody></table>
      <button type="button" class="btn sm" id="add-line">+ Add line</button>
      <div class="totals"><div><span>Subtotal</span><span id="t-sub"></span></div><div><span>Tax</span><span id="t-tax"></span></div><div class="grand"><span>Total</span><span id="t-total"></span></div></div>
      <label class="field" style="margin-top:12px">Notes *<textarea name="notes" required placeholder="Payment terms, thank-you message…">${esc(inv ? inv.notes : 'Thank you for your business.')}</textarea></label>
      <p class="muted" style="margin:8px 0 0">Stock for linked products is deducted when the invoice is issued (not for drafts).</p>`,
    onOpen: (form) => {
      const tbody = $('#items', form);
      const recalc = () => {
        let sub = 0;
        $$('tr.item', form).forEach((tr) => {
          const amt = (Number($('.it-qty', tr).value) || 0) * (Number($('.it-price', tr).value) || 0);
          $('.it-total', tr).textContent = money(amt);
          sub += amt;
        });
        const tax = sub * ((Number(form.tax_rate.value) || 0) / 100);
        $('#t-sub', form).textContent = money(sub); $('#t-tax', form).textContent = money(tax); $('#t-total', form).textContent = money(sub + tax);
      };
      recalc();
      tbody.addEventListener('input', recalc);
      form.tax_rate.addEventListener('input', recalc);
      tbody.addEventListener('change', (e) => {
        if (!e.target.classList.contains('it-product')) return;
        const p = products.find((x) => x.id === Number(e.target.value));
        const tr = e.target.closest('tr');
        if (p) { $('.it-desc', tr).value = p.name; $('.it-price', tr).value = p.price; recalc(); }
      });
      tbody.addEventListener('click', (e) => {
        if (!e.target.closest('.it-del')) return;
        if ($$('tr.item', form).length > 1) e.target.closest('tr').remove(); else toast('An invoice needs at least one line', 'error');
        recalc();
      });
      $('#add-line', form).addEventListener('click', () => { tbody.insertAdjacentHTML('beforeend', row()); recalc(); $$('.it-desc', form).at(-1).focus(); });
      if (!inv) form.issue_date.addEventListener('change', () => { if (form.issue_date.value) form.due_date.value = addDays(form.issue_date.value, 30); });
    },
    onSubmit: async (form) => {
      const items = $$('tr.item', form).map((tr) => ({
        product_id: $('.it-product', tr).value || null, description: $('.it-desc', tr).value,
        qty: $('.it-qty', tr).value, unit_price: $('.it-price', tr).value,
      }));
      const fd = Object.fromEntries(new FormData(form));
      const saved = await api(inv ? 'PUT' : 'POST', inv ? `/invoices/${inv.id}` : '/invoices', { ...fd, items });
      toast(inv ? 'Invoice updated' : `Invoice ${saved.number} created`);
      refresh();
    },
  });
}

async function viewInvoice(id) {
  let inv;
  try { inv = await api('GET', `/invoices/${id}`); } catch (e) { return toast(e.message, 'error'); }
  const canPay = inv.status !== 'draft' && inv.balance > 0.005;
  const { el, close } = openModal({
    title: `Invoice ${inv.number}`, wide: true, footer: false,
    body: `
      <div class="detail-head">
        <div><div class="muted">Billed to</div><strong>${esc(inv.customer_name)}</strong><div class="sub muted">${esc(inv.customer_email)}</div><div class="sub muted" style="white-space:pre-line">${esc(inv.customer_address)}</div></div>
        <div style="text-align:right">${statusBadge(inv.payment_status)}<div class="muted mt" style="margin-top:8px">Issued ${fmtDate(inv.issue_date)}</div><div class="muted">Due ${fmtDate(inv.due_date)}</div></div>
      </div>
      <div class="table-wrap"><table><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead>
        <tbody>${inv.items.map((it) => `<tr><td>${esc(it.description)}</td><td class="num">${qtyFmt(it.qty)}</td><td class="num">${money(it.unit_price)}</td><td class="num">${money(it.qty * it.unit_price)}</td></tr>`).join('')}</tbody></table></div>
      <div class="totals"><div><span>Subtotal</span><span>${money(inv.subtotal)}</span></div>${inv.tax_rate ? `<div><span>Tax (${qtyFmt(inv.tax_rate)}%)</span><span>${money(inv.tax)}</span></div>` : ''}
        <div class="grand"><span>Total</span><span>${money(inv.total)}</span></div><div><span>Paid</span><span class="pos">${money(inv.paid)}</span></div><div><strong>Balance due</strong><strong>${money(inv.balance)}</strong></div></div>
      ${inv.notes ? `<p class="muted" style="white-space:pre-line">${esc(inv.notes)}</p>` : ''}
      <h3 style="margin:16px 0 6px;font-size:14px">Payments</h3>
      ${inv.payments.length ? `<table><tbody>${inv.payments.map((p) => `<tr><td>${fmtDate(p.date)}</td><td>${esc(p.method)}${p.reference ? ` <span class="muted">· ${esc(p.reference)}</span>` : ''}</td><td class="num">${money(p.amount)}</td><td class="actions"><button type="button" class="btn sm danger" data-a="delpay" data-pid="${p.id}">Remove</button></td></tr>`).join('')}</tbody></table>` : '<div class="muted">No payments recorded.</div>'}
      <div class="detail-actions">
        ${canPay ? '<button type="button" class="btn primary" data-a="pay">Record payment</button>' : ''}
        ${inv.status === 'draft' ? '<button type="button" class="btn primary" data-a="send">Mark as sent</button>' : ''}
        <button type="button" class="btn" data-a="edit">Edit</button>
        <button type="button" class="btn" data-a="print">Print / PDF</button>
        <button type="button" class="btn danger" data-a="delete" style="margin-left:auto">Delete</button>
      </div>`,
  });
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    try {
      if (a === 'print') return printInvoice(inv);
      if (a === 'edit') { close(); return openInvoiceForm(inv); }
      if (a === 'pay') { close(); return openPaymentForm(inv); }
      if (a === 'send') {
        await api('PUT', `/invoices/${id}`, { ...inv, status: 'sent' });
        toast('Invoice marked as sent'); close(); refresh(); return viewInvoice(id);
      }
      if (a === 'delpay') {
        if (!confirm('Remove this payment?')) return;
        await api('DELETE', `/payments/${b.dataset.pid}`); toast('Payment removed'); close(); refresh(); return viewInvoice(id);
      }
      if (a === 'delete') {
        if (!confirm(`Delete invoice ${inv.number}${inv.payments.length ? ' and its payments' : ''}? Stock will be returned. This cannot be undone.`)) return;
        await api('DELETE', `/invoices/${id}`); toast('Invoice deleted'); close(); refresh();
      }
    } catch (err) { toast(err.message, 'error'); }
  });
}

function printInvoice(inv) {
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to print the invoice', 'error');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(inv.number)}</title><style>
    body{font:14px/1.5 system-ui,Segoe UI,sans-serif;color:#1c2333;max-width:780px;margin:32px auto;padding:0 24px}
    h1{margin:0;font-size:28px;letter-spacing:.04em} .row{display:flex;justify-content:space-between;gap:24px;margin:24px 0}
    table{width:100%;border-collapse:collapse} th{text-align:left;border-bottom:2px solid #1c2333;padding:8px 6px;font-size:12px;text-transform:uppercase}
    td{padding:8px 6px;border-bottom:1px solid #e3e7ef} .r{text-align:right} .tot{margin:16px 0 0 auto;width:260px}
    .tot div{display:flex;justify-content:space-between;padding:3px 0} .g{font-weight:700;font-size:17px;border-top:2px solid #1c2333;margin-top:6px;padding-top:8px}
    .m{color:#6b7489} </style></head><body>
    <div class="row"><div><strong style="font-size:18px">${esc(settings.business_name)}</strong><div class="m" style="white-space:pre-line">${esc(settings.business_address)}</div></div>
      <div style="text-align:right"><h1>INVOICE</h1><div>${esc(inv.number)}</div></div></div>
    <div class="row"><div><div class="m">Bill to</div><strong>${esc(inv.customer_name)}</strong><div class="m" style="white-space:pre-line">${esc(inv.customer_address)}</div></div>
      <div style="text-align:right"><div><span class="m">Issued:</span> ${fmtDate(inv.issue_date)}</div><div><span class="m">Due:</span> ${fmtDate(inv.due_date)}</div></div></div>
    <table><thead><tr><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Amount</th></tr></thead><tbody>
    ${inv.items.map((it) => `<tr><td>${esc(it.description)}</td><td class="r">${qtyFmt(it.qty)}</td><td class="r">${money(it.unit_price)}</td><td class="r">${money(it.qty * it.unit_price)}</td></tr>`).join('')}</tbody></table>
    <div class="tot"><div><span>Subtotal</span><span>${money(inv.subtotal)}</span></div>${inv.tax_rate ? `<div><span>Tax (${qtyFmt(inv.tax_rate)}%)</span><span>${money(inv.tax)}</span></div>` : ''}
      <div class="g"><span>Total</span><span>${money(inv.total)}</span></div><div><span>Paid</span><span>${money(inv.paid)}</span></div><div><strong>Balance due</strong><strong>${money(inv.balance)}</strong></div></div>
    ${inv.notes ? `<p class="m" style="margin-top:32px;white-space:pre-line">${esc(inv.notes)}</p>` : ''}
    </body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
}

/* ============================================================
   Payments
   ============================================================ */
const PAY_METHODS = ['Bank transfer', 'Cash', 'Card', 'UPI', 'Cheque', 'Other'];

async function openPaymentForm(invoice) {
  let open = [];
  if (!invoice) {
    try { open = (await api('GET', '/invoices')).filter((i) => i.status !== 'draft' && i.balance > 0.005); } catch (e) { return toast(e.message, 'error'); }
    if (!open.length) return toast('There are no unpaid invoices', 'error');
  }
  const balanceOf = (id) => (invoice || open.find((i) => i.id === Number(id))).balance;
  openModal({
    title: invoice ? `Record payment — ${invoice.number}` : 'Record payment', submitLabel: 'Save payment',
    body: `<div class="form-grid">
      ${invoice ? `<input type="hidden" name="invoice_id" value="${invoice.id}">` : `<label class="field full">Invoice *<select name="invoice_id" required>${open.map((i) => `<option value="${i.id}">${esc(i.number)} — ${esc(i.customer_name)} (${money(i.balance)} due)</option>`).join('')}</select></label>`}
      <label class="field">Amount *<input name="amount" type="number" step="any" min="0" required value="${balanceOf(invoice ? invoice.id : open[0].id)}"></label>
      <label class="field">Date *<input name="date" type="date" required value="${today()}"></label>
      <label class="field">Method *<select name="method" required>${PAY_METHODS.map((m) => `<option>${m}</option>`).join('')}</select></label>
      <label class="field">Reference *<input name="reference" required placeholder="Txn / cheque no., or N/A for cash"></label></div>`,
    onOpen: (form) => { if (!invoice) form.invoice_id.addEventListener('change', () => { form.amount.value = balanceOf(form.invoice_id.value); }); },
    onSubmit: async (form) => {
      await api('POST', '/payments', Object.fromEntries(new FormData(form)));
      toast('Payment recorded');
      refresh();
      if (invoice) viewInvoice(invoice.id);
    },
  });
}

async function paymentsPage(el) {
  const [invoices, payments] = await Promise.all([api('GET', '/invoices'), api('GET', '/payments')]);
  const pending = invoices.filter((i) => i.status !== 'draft' && i.balance > 0.005).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const received = payments.reduce((s, p) => s + p.amount, 0);
  const overdue = pending.filter((i) => i.payment_status === 'overdue');
  el.innerHTML = `
    <div class="page-head"><div><h1>Payments</h1><div class="sub">Track what has been paid and what is still pending.</div></div>
      <button class="btn primary" id="add">+ Record payment</button></div>
    <div class="grid cols-3">
      <div class="card stat"><div class="label">Received</div><div class="value pos">${money(received)}</div><div class="hint">${payments.length} payments</div></div>
      <div class="card stat"><div class="label">Pending</div><div class="value">${money(pending.reduce((s, i) => s + i.balance, 0))}</div><div class="hint">${pending.length} unpaid invoices</div></div>
      <div class="card stat"><div class="label">Overdue</div><div class="value ${overdue.length ? 'neg' : ''}">${money(overdue.reduce((s, i) => s + i.balance, 0))}</div><div class="hint">${overdue.length} invoices past due</div></div>
    </div>
    <div class="card mt"><div class="card-pad" style="padding-bottom:0"><h2>Pending payments</h2></div><div class="table-wrap">
      ${pending.length ? `<table><thead><tr><th>Invoice</th><th>Customer</th><th>Due</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th><th></th></tr></thead><tbody>
        ${pending.map((i) => `<tr><td><strong>${esc(i.number)}</strong></td><td>${esc(i.customer_name)}</td><td>${fmtDate(i.due_date)}</td><td class="num">${money(i.total)}</td><td class="num">${money(i.paid)}</td><td class="num">${money(i.balance)}</td><td>${statusBadge(i.payment_status)}</td>
        <td class="actions"><button class="btn sm primary" data-pay="${i.id}">Record payment</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nothing pending. All invoices are paid. 🎉</div>'}
    </div></div>
    <div class="card mt"><div class="card-pad" style="padding-bottom:0"><h2>Payment history</h2></div><div class="table-wrap">
      ${payments.length ? `<table><thead><tr><th>Date</th><th>Invoice</th><th>Customer</th><th>Method</th><th>Reference</th><th class="num">Amount</th><th></th></tr></thead><tbody>
        ${payments.map((p) => `<tr><td>${fmtDate(p.date)}</td><td>${esc(p.invoice_number)}</td><td>${esc(p.customer_name)}</td><td>${esc(p.method)}</td><td>${esc(p.reference)}</td><td class="num pos">${money(p.amount)}</td>
        <td class="actions"><button class="btn sm danger" data-delpay="${p.id}">Remove</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No payments recorded yet.</div>'}
    </div></div>`;
  $('#add', el).addEventListener('click', () => openPaymentForm());
  el.addEventListener('click', async (e) => {
    const pay = e.target.closest('[data-pay]');
    if (pay) return openPaymentForm(invoices.find((i) => i.id === Number(pay.dataset.pay)));
    const del = e.target.closest('[data-delpay]');
    if (del && confirm('Remove this payment? The invoice balance will increase.')) {
      try { await api('DELETE', `/payments/${del.dataset.delpay}`); toast('Payment removed'); refresh(); } catch (err) { toast(err.message, 'error'); }
    }
  });
}

/* ============================================================
   Financial reports
   ============================================================ */
const rangeFor = (key) => {
  const t = new Date(), end = isoDate(t);
  if (key === 'month') return { from: isoDate(new Date(t.getFullYear(), t.getMonth(), 1)), to: end };
  if (key === '3m') return { from: isoDate(new Date(t.getFullYear(), t.getMonth() - 2, 1)), to: end };
  if (key === '6m') return { from: isoDate(new Date(t.getFullYear(), t.getMonth() - 5, 1)), to: end };
  if (key === 'year') return { from: `${t.getFullYear()}-01-01`, to: end };
  return { from: '', to: '' };
};
const repState = { key: '6m', ...rangeFor('6m') };

async function reportsPage(el) {
  const r = await api('GET', `/reports?from=${repState.from}&to=${repState.to}`);
  const presets = [['month', 'This month'], ['3m', 'Last 3 months'], ['6m', 'Last 6 months'], ['year', 'This year'], ['all', 'All time']];
  const maxCat = Math.max(1, ...r.expenseByCategory.map((c) => c.total));
  const maxCust = Math.max(1, ...r.topCustomers.map((c) => c.total));
  el.innerHTML = `
    <div class="page-head"><div><h1>Financial reports</h1><div class="sub">Income (payments received) and expenses for a period.</div></div>
      <button class="btn" id="csv">Export CSV</button></div>
    <div class="toolbar" style="margin-bottom:12px">
      ${presets.map(([k, l]) => `<button class="chip ${repState.key === k ? 'active' : ''}" data-preset="${k}">${l}</button>`).join('')}
      <span class="muted" style="margin-left:8px">From</span><input type="date" id="from" value="${repState.from}" aria-label="From date">
      <span class="muted">to</span><input type="date" id="to" value="${repState.to}" aria-label="To date">
    </div>
    <div class="grid cols-4">
      <div class="card stat"><div class="label">Invoiced</div><div class="value">${money(r.invoiced)}</div><div class="hint">Issued in period</div></div>
      <div class="card stat"><div class="label">Income received</div><div class="value pos">${money(r.income)}</div><div class="hint">Payments collected</div></div>
      <div class="card stat"><div class="label">Expenses</div><div class="value neg">${money(r.expenses)}</div><div class="hint">${r.expenseByCategory.reduce((s, c) => s + c.count, 0)} entries</div></div>
      <div class="card stat"><div class="label">Net profit</div><div class="value ${r.profit < 0 ? 'neg' : ''}">${money(r.profit)}</div><div class="hint">${r.income ? Math.round((r.profit / r.income) * 100) + '% margin' : '—'}</div></div>
    </div>
    <div class="card card-pad mt"><h2>Income vs expenses by month</h2>${barChart(r.monthly)}</div>
    <div class="grid cols-2 mt">
      <div class="card card-pad"><h2>Expenses by category</h2>${r.expenseByCategory.length ? r.expenseByCategory.map((c) => `<div class="bar-row"><span>${esc(c.category)}</span><div class="bar-track"><div class="bar-fill" style="width:${(c.total / maxCat) * 100}%;background:var(--expense)"></div></div><span class="num">${money(c.total)}</span></div>`).join('') : '<div class="muted">No expenses in this period.</div>'}</div>
      <div class="card card-pad"><h2>Top customers (by payments)</h2>${r.topCustomers.length ? r.topCustomers.map((c) => `<div class="bar-row"><span>${esc(c.name)}</span><div class="bar-track"><div class="bar-fill" style="width:${(c.total / maxCust) * 100}%;background:var(--income)"></div></div><span class="num">${money(c.total)}</span></div>`).join('') : '<div class="muted">No payments in this period.</div>'}</div>
    </div>
    <div class="card mt"><div class="card-pad" style="padding-bottom:0"><h2>Monthly summary</h2></div><div class="table-wrap"><table>
      <thead><tr><th>Month</th><th class="num">Income</th><th class="num">Expenses</th><th class="num">Profit</th></tr></thead>
      <tbody>${r.monthly.map((m) => `<tr><td>${monthLabel(m.month, true)}</td><td class="num">${money(m.income)}</td><td class="num">${money(m.expenses)}</td><td class="num ${m.profit < 0 ? 'neg' : 'pos'}">${money(m.profit)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td><td class="num">${money(r.income)}</td><td class="num">${money(r.expenses)}</td><td class="num ${r.profit < 0 ? 'neg' : 'pos'}">${money(r.profit)}</td></tr></tfoot></table></div></div>`;

  const apply = (key, from, to) => { Object.assign(repState, { key, from, to }); refresh(); };
  $$('[data-preset]', el).forEach((b) => b.addEventListener('click', () => apply(b.dataset.preset, ...Object.values(rangeFor(b.dataset.preset)))));
  $('#from', el).addEventListener('change', (e) => apply('custom', e.target.value, repState.to));
  $('#to', el).addEventListener('change', (e) => apply('custom', repState.from, e.target.value));
  $('#csv', el).addEventListener('click', () => {
    const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [['Month', 'Income', 'Expenses', 'Profit'], ...r.monthly.map((m) => [m.month, m.income, m.expenses, m.profit]),
      ['Total', r.income, r.expenses, r.profit], [], ['Expense category', 'Total', 'Entries'], ...r.expenseByCategory.map((c) => [c.category, c.total, c.count])];
    const blob = new Blob([lines.map((l) => l.map(q).join(',')).join('\n')], { type: 'text/csv' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `report-${r.from || 'all'}-${r.to || 'time'}.csv` });
    a.click(); URL.revokeObjectURL(a.href);
  });
}

/* ============================================================
   Settings
   ============================================================ */
const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'SGD', 'AED', 'JPY', 'CNY', 'ZAR', 'NZD'];
function openSettings() {
  const list = CURRENCIES.includes(settings.currency) ? CURRENCIES : [settings.currency, ...CURRENCIES];
  const { el, close } = openModal({
    title: 'Settings', submitLabel: 'Save settings',
    body: `<div class="form-grid">
      <label class="field full">Business name *<input name="business_name" required value="${esc(settings.business_name)}"></label>
      <label class="field full">Address (shown on invoices) *<textarea name="business_address" required>${esc(settings.business_address)}</textarea></label>
      <label class="field">Currency *<select name="currency" required>${list.map((c) => `<option ${c === settings.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div>
      <h3 style="margin:20px 0 6px;font-size:14px">Team</h3>
      <div class="toolbar"><button type="button" class="btn" data-a="users">Manage users…</button></div>
      <h3 style="margin:20px 0 6px;font-size:14px">Data</h3>
      <div class="toolbar"><button type="button" class="btn" data-a="seed">Load sample data</button><button type="button" class="btn danger" data-a="reset">Delete all data…</button></div>
      <p class="muted" style="margin:6px 0 0">Data is stored locally in <code>data/business.db</code>.</p>`,
    onSubmit: async (form) => {
      settings = await api('PUT', '/settings', Object.fromEntries(new FormData(form)));
      applyBrand(); toast('Settings saved'); refresh();
    },
  });
  el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    try {
      if (a === 'users') { close(); return openUsers(); }
      if (a === 'seed') { await api('POST', '/seed'); toast('Sample data loaded'); close(); refresh(); }
      if (a === 'reset' && confirm('Permanently delete ALL customers, invoices, payments, expenses and products?') && prompt('Type DELETE to confirm') === 'DELETE') {
        await api('POST', '/reset'); toast('All data deleted'); close(); refresh();
      }
    } catch (err) { toast(err.message, 'error'); }
  });
}

/* ============================================================
   Router
   ============================================================ */
const pages = { dashboard: dashboardPage, invoices: invoicesPage, expenses: expensesPage, customers: customersPage, payments: paymentsPage, inventory: inventoryPage, reports: reportsPage };
const titles = { dashboard: 'Dashboard', invoices: 'Invoices', expenses: 'Expenses', customers: 'Customers', payments: 'Payments', inventory: 'Inventory', reports: 'Reports' };
let renderToken = 0;

async function renderRoute() {
  const name = pages[location.hash.replace(/^#\//, '')] ? location.hash.replace(/^#\//, '') : 'dashboard';
  const token = ++renderToken;
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === name));
  $('#page-title').textContent = titles[name];
  document.title = `${titles[name]} · ${settings.business_name}`;
  const el = document.createElement('div');
  try { await pages[name](el); }
  catch (e) { el.innerHTML = `<div class="card card-pad"><h2>Something went wrong</h2><p class="neg">${esc(e.message)}</p></div>`; }
  if (token !== renderToken) return;
  const view = $('#view');
  view.replaceChildren(el);
}

function applyBrand() { $('#brand-name').textContent = settings.business_name; }

/* ============================================================
   Authentication
   ============================================================ */
function showAuth(mode, notice = '') {
  currentUser = null;
  renderToken++;
  $('#modal-root').replaceChildren();
  $('#app').hidden = true;
  const root = $('#auth-root');
  root.hidden = false;
  const setup = mode === 'setup';
  root.innerHTML = `
    <div class="card auth-card">
      <div class="logo">&#9638;</div>
      <h1>${setup ? 'Welcome to Business Manager' : esc(settings.business_name)}</h1>
      <div class="sub">${setup ? 'Create the owner account to get started.' : 'Sign in to continue.'}</div>
      <form id="auth-form">
        <label class="field">Username<input name="username" autocomplete="username" required autofocus></label>
        <label class="field">Password${setup ? ' (min 8 characters)' : ''}<input name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required></label>
        ${setup ? '<label class="field">Confirm password<input name="confirm" type="password" autocomplete="new-password" required></label>' : ''}
        <div class="err" role="alert" ${notice ? '' : 'hidden'}>${esc(notice)}</div>
        <button class="btn primary">${setup ? 'Create account' : 'Sign in'}</button>
      </form>
    </div>`;
  const form = $('#auth-form', root), err = $('.err', form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    err.hidden = true;
    if (setup && fd.password !== fd.confirm) { err.textContent = 'Passwords do not match'; err.hidden = false; return; }
    const btn = $('.btn.primary', form);
    btn.disabled = true;
    try {
      const r = await api('POST', setup ? '/auth/setup' : '/auth/login', { username: fd.username, password: fd.password });
      await startApp(r.user);
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false; btn.disabled = false;
      form.password.value = ''; if (form.confirm) form.confirm.value = ''; form.password.focus();
    }
  });
}

async function startApp(user) {
  currentUser = user;
  $('#auth-root').hidden = true;
  $('#auth-root').replaceChildren();
  $('#app').hidden = false;
  $('#user-name').textContent = user.username;
  $('#user-role').textContent = user.role === 'owner' ? 'Owner' : 'Staff';
  $('#user-avatar').textContent = user.username[0];
  $('#settings-btn').hidden = user.role !== 'owner';
  try { settings = await api('GET', '/settings'); } catch { /* defaults */ }
  applyBrand();
  if (!location.hash) location.hash = '#/dashboard';
  renderRoute();
}

async function logout() {
  try { await api('POST', '/auth/logout'); } catch { /* ignore */ }
  showAuth('login');
}

function openAccount() {
  openModal({
    title: `Account — ${currentUser.username}`, submitLabel: 'Change password',
    body: `<p class="muted" style="margin-top:0">Changing your password signs you out on other devices.</p>
      <div class="form-grid">
        <label class="field full">Current password<input type="password" name="current_password" autocomplete="current-password" required></label>
        <label class="field">New password (min 8)<input type="password" name="new_password" autocomplete="new-password" required></label>
        <label class="field">Confirm new password<input type="password" name="confirm" autocomplete="new-password" required></label></div>`,
    onSubmit: async (form) => {
      const fd = Object.fromEntries(new FormData(form));
      if (fd.new_password !== fd.confirm) throw new Error('New passwords do not match');
      await api('POST', '/auth/password', { current_password: fd.current_password, new_password: fd.new_password });
      toast('Password changed');
    },
  });
}

async function openUsers() {
  let users;
  try { users = await api('GET', '/users'); } catch (e) { return toast(e.message, 'error'); }
  const { el, close } = openModal({
    title: 'Users', submitLabel: 'Add user',
    body: `<table class="userlist"><tbody>${users.map((u) => `<tr><td><strong>${esc(u.username)}</strong> <span class="badge ${u.role === 'owner' ? 'b-pending' : 'b-draft'}">${u.role}</span></td>
        <td class="actions"><button type="button" class="btn sm" data-reset="${u.id}" data-name="${esc(u.username)}">Reset password</button>
        ${u.id === currentUser.id ? '' : `<button type="button" class="btn sm danger" data-del="${u.id}" data-name="${esc(u.username)}">Remove</button>`}</td></tr>`).join('')}</tbody></table>
      <h3 style="margin:16px 0 8px;font-size:14px">Add a staff user</h3>
      <p class="muted" style="margin:0 0 10px">Staff can use every module but cannot change settings or manage users.</p>
      <div class="form-grid"><label class="field">Username<input name="username" autocomplete="off" required></label>
      <label class="field">Password (min 8)<input name="password" type="password" autocomplete="new-password" required></label></div>`,
    onSubmit: async (form) => {
      await api('POST', '/users', Object.fromEntries(new FormData(form)));
      toast('User added');
      setTimeout(openUsers, 0);
    },
  });
  el.addEventListener('click', async (e) => {
    const reset = e.target.closest('[data-reset]'), del = e.target.closest('[data-del]');
    try {
      if (reset) {
        const pw = prompt(`New password for ${reset.dataset.name} (min 8 characters):`);
        if (!pw) return;
        await api('PUT', `/users/${reset.dataset.reset}/password`, { password: pw });
        toast('Password reset; that user was signed out');
      } else if (del && confirm(`Remove user "${del.dataset.name}"?`)) {
        await api('DELETE', `/users/${del.dataset.del}`);
        toast('User removed'); close(); openUsers();
      }
    } catch (err) { toast(err.message, 'error'); }
  });
}

window.addEventListener('hashchange', () => { $('#sidebar').classList.remove('open'); if (currentUser) renderRoute(); });
$('#menu-btn').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
$('#settings-btn').addEventListener('click', openSettings);
$('#account-btn').addEventListener('click', openAccount);
$('#logout-btn').addEventListener('click', logout);

(async () => {
  try {
    const s = await api('GET', '/auth/status');
    settings.business_name = s.business_name || settings.business_name;
    if (s.setup_needed) showAuth('setup');
    else if (!s.user) showAuth('login');
    else await startApp(s.user);
  } catch (e) {
    $('#auth-root').hidden = false;
    $('#auth-root').innerHTML = `<div class="card auth-card"><h1>Can't reach the server</h1><p class="sub">${esc(e.message)}</p></div>`;
  }
})();
