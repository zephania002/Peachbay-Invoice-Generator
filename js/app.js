/* ==========================================================
   PeachBay Furnitures · Invoice Generator
   Vanilla JS, no dependencies.

   Sections:
   1. Constants & helpers      5. Invoice template (preview/PDF)
   2. Formatting               6. Form rendering & binding
   3. Calculation engine       7. Saved invoices
   4. Storage                  8. PDF/print, logo, navigation, boot
   ========================================================== */
(function () {
  'use strict';

  /* ---------- 1. Constants & helpers ---------- */
  const TZ = 'Africa/Nairobi';
  const KEYS = {
    invoices: 'pbf.invoices.v1',
    counter: 'pbf.counter.v1',
    working: 'pbf.working.v1',
    logo: 'pbf.logo.v1',
  };
  const BUSINESS = {
    name: 'PeachBay Furnitures',
    location: 'Mombasa, Kenya',
    category: 'Furniture · Interior Design · Home Décor',
  };
  const DEFAULT_LOGO = window.PBF_DEFAULT_LOGO || 'assets/peachbay-logo.png';
  const MM_TO_PX = 96 / 25.4;
  /* Content height (mm) that one printed page can hold with the 12mm top/bottom
     margins, minus a small safety gap, used to pin the footer to the page bottom. */
  const PAGE_FILL_MM = 262;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const uid = () => 'inv_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const itemId = () => 'it_' + Math.random().toString(36).slice(2, 9);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const toNum = (v) => {
    const n = parseFloat(String(v ?? '').replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  };
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }
  function setPath(obj, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    const target = keys.reduce((o, k) => o[k], obj);
    target[last] = value;
  }

  /* ---------- 2. Formatting ---------- */
  const isoFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const longFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' });
  const shortFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' });
  const nf0 = new Intl.NumberFormat('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const nf2 = new Intl.NumberFormat('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const todayISO = () => isoFormatter.format(new Date());
  function dateFromISO(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return null;
    const d = new Date(iso + 'T12:00:00Z');
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const longDate = (iso) => { const d = dateFromISO(iso); return d ? longFormatter.format(d) : ''; };
  const shortDate = (iso) => { const d = dateFromISO(iso); return d ? shortFormatter.format(d) : '—'; };

  function money(n) {
    const v = round2(n);
    return 'KSh ' + (Number.isInteger(v) ? nf0 : nf2).format(v);
  }

  /* ---------- 3. Calculation engine ---------- */
  /** Reads the numeric part of a quantity: "2", "1.5", "1/4", "1 1/2", "3 sets", "1.5 meters". */
  function parseQty(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return { num: 0, rest: '', valid: true, empty: true };
    if (s.startsWith('-')) return { num: 0, rest: '', valid: false, negative: true };

    let m = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)(?!\d)\s*(.*)$/); // mixed fraction
    if (m) {
      const den = Number(m[3]);
      if (den === 0) return { num: 0, rest: '', valid: false };
      return { num: Number(m[1]) + Number(m[2]) / den, rest: m[4].trim(), valid: true };
    }
    m = s.match(/^(\d+)\s*\/\s*(\d+)(?!\d)\s*(.*)$/); // simple fraction
    if (m) {
      const den = Number(m[2]);
      if (den === 0) return { num: 0, rest: '', valid: false };
      return { num: Number(m[1]) / den, rest: m[3].trim(), valid: true };
    }
    m = s.match(/^(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d*\.?\d+)\s*(.*)$/); // decimal / thousands
    if (m) return { num: Number(m[1].replace(/,/g, '')), rest: m[2].trim(), valid: true };

    return { num: 0, rest: '', valid: false };
  }

  /** Quantity text exactly as typed, plus the unit when the unit isn't already part of it. */
  function qtyDisplay(item) {
    const raw = String(item.qty ?? '').trim();
    if (!raw) return '';
    const p = parseQty(raw);
    const unit = String(item.unit ?? '').trim();
    if (p.rest) return raw;
    return unit ? `${raw} ${unit}` : raw;
  }

  function calc(inv) {
    const lines = inv.items.map((it) => {
      const p = parseQty(it.qty);
      const price = Math.max(0, toNum(it.price));
      const num = p.valid ? p.num : 0;
      return { num, price, amount: round2(num * price), valid: p.valid };
    });
    const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));

    const dv = Math.max(0, toNum(inv.discount.value));
    let discount = inv.discount.type === 'percent' ? subtotal * Math.min(dv, 100) / 100 : Math.min(dv, subtotal);
    discount = round2(discount);

    const taxable = round2(subtotal - discount);
    const vatRate = inv.vat.enabled ? Math.max(0, toNum(inv.vat.rate)) : 0;
    const vat = round2(taxable * vatRate / 100);
    const total = round2(taxable + vat);

    return { lines, subtotal, discount, vat, vatRate, total, hasDiscount: discount > 0, hasVat: inv.vat.enabled && vatRate > 0 };
  }

  /* ---------- 4. Storage ---------- */
  const store = {
    read(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (e) { return fallback; }
    },
    write(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); return true; }
      catch (e) { return false; }
    },
    remove(key) { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } },
  };

  const getInvoices = () => store.read(KEYS.invoices, []);
  const setInvoices = (list) => store.write(KEYS.invoices, list);

  const NUMBER_RE = /^PBF-(\d{4})-(\d+)$/i;
  function nextNumber() {
    const year = todayISO().slice(0, 4);
    const counter = store.read(KEYS.counter, {});
    let max = Number(counter[year]) || 0;
    getInvoices().forEach((inv) => {
      const m = NUMBER_RE.exec(inv.number || '');
      if (m && m[1] === year) max = Math.max(max, Number(m[2]));
    });
    return `PBF-${year}-${String(max + 1).padStart(4, '0')}`;
  }
  function commitCounter(number) {
    const m = NUMBER_RE.exec(number || '');
    if (!m) return;
    const counter = store.read(KEYS.counter, {});
    counter[m[1]] = Math.max(Number(counter[m[1]]) || 0, Number(m[2]));
    store.write(KEYS.counter, counter);
  }

  /* ---------- State ---------- */
  const blankItem = () => ({ id: itemId(), desc: '', qty: '1', unit: 'pcs', price: '' });

  function newInvoice() {
    return {
      id: uid(),
      number: nextNumber(),
      date: todayISO(),
      dueDate: '',
      status: 'Draft',
      client: { name: '', company: '', phone: '', email: '', location: '' },
      project: '',
      items: [blankItem()],
      discount: { type: 'fixed', value: '' },
      vat: { enabled: false, rate: '16' },
      createdAt: null,
      updatedAt: null,
    };
  }

  /** Fills any missing fields so older or partial data never breaks the UI. */
  function hydrate(src) {
    const base = newInvoice();
    const inv = Object.assign(base, src || {});
    inv.client = Object.assign(base.client, (src && src.client) || {});
    inv.discount = Object.assign({ type: 'fixed', value: '' }, (src && src.discount) || {});
    inv.vat = Object.assign({ enabled: false, rate: '16' }, (src && src.vat) || {});
    inv.items = Array.isArray(src && src.items) && src.items.length
      ? src.items.map((it) => Object.assign(blankItem(), it, { id: it.id || itemId() }))
      : [blankItem()];
    return inv;
  }

  const state = {
    invoice: null,
    snapshot: '',
    logo: store.read(KEYS.logo, null),
    view: 'editor',
  };

  const snapshotOf = (inv) => JSON.stringify(inv);
  const isDirty = () => snapshotOf(state.invoice) !== state.snapshot;
  const isSaved = () => getInvoices().some((i) => i.id === state.invoice.id);

  /* ---------- Toasts & confirm dialog ---------- */
  function toast(message, type = 'info', ms = 3600) {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.textContent = message;
    $('#toasts').appendChild(el);
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 220);
    }, ms);
  }

  function confirmAction({ title, message, confirmText = 'Confirm', danger = false }) {
    const dlg = $('#confirmDialog');
    if (!dlg || typeof dlg.showModal !== 'function') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = message;
    const ok = $('#confirmOk');
    ok.textContent = confirmText;
    ok.classList.toggle('btn-danger-solid', danger);
    ok.classList.toggle('btn-primary', !danger);
    return new Promise((resolve) => {
      dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
      dlg.returnValue = 'cancel';
      dlg.showModal();
      $('#confirmCancel').focus();
    });
  }

  /* ---------- 5. Invoice template ---------- */
  const activeLogo = () => state.logo || DEFAULT_LOGO;

  function invoiceHTML(inv) {
    const c = calc(inv);
    const client = inv.client;
    const rows = inv.items
      .map((it, i) => ({ it, line: c.lines[i] }))
      .filter(({ it, line }) => String(it.desc).trim() || line.amount > 0);

    const partyLines = [client.company, client.phone, client.email, client.location]
      .map((v) => String(v || '').trim())
      .filter(Boolean)
      .map((v) => `<div class="inv-party-line">${esc(v)}</div>`)
      .join('');

    const meta = [
      `<div><dt>Invoice No.</dt><dd>${esc(inv.number || '—')}</dd></div>`,
      `<div><dt>Date</dt><dd>${esc(longDate(inv.date) || '—')}</dd></div>`,
      inv.dueDate ? `<div><dt>Due date</dt><dd>${esc(longDate(inv.dueDate))}</dd></div>` : '',
    ].join('');

    const body = rows.length
      ? rows.map(({ it, line }, i) => `
          <tr>
            <td class="no">${i + 1}</td>
            <td class="desc">${esc(String(it.desc).trim() || '—')}</td>
            <td class="c qty">${esc(qtyDisplay(it) || '—')}</td>
            <td class="r">${money(line.price)}</td>
            <td class="r amt">${money(line.amount)}</td>
          </tr>`).join('')
      : `<tr class="inv-empty"><td colspan="5">Items you add will appear here.</td></tr>`;

    const discountLabel = inv.discount.type === 'percent' ? `Discount (${round2(Math.min(Math.max(0, toNum(inv.discount.value)), 100))}%)` : 'Discount';

    return `
      <div class="inv-main">
        <header class="inv-head">
          <div class="inv-brand">
            <img class="inv-logo" src="${esc(activeLogo())}" alt="${esc(BUSINESS.name)} logo">
            <div>
              <div class="inv-company">${esc(BUSINESS.name)}</div>
              <div class="inv-company-meta">${esc(BUSINESS.location)}</div>
              <div class="inv-company-meta">${esc(BUSINESS.category)}</div>
            </div>
          </div>
          <div class="inv-title-block">
            <div class="inv-title">INVOICE</div>
            <div class="inv-title-rule"></div>
            <dl class="inv-meta">${meta}</dl>
            ${inv.status === 'Paid' ? '<div class="inv-paid">PAID</div>' : ''}
          </div>
        </header>
        <div class="inv-rule"></div>

        ${String(inv.project).trim() ? `
        <div class="inv-project">
          <span class="inv-project-label">Project</span>
          <span class="inv-project-title">${esc(String(inv.project).trim())}</span>
        </div>` : ''}

        <section class="inv-parties">
          <div class="inv-party">
            <div class="inv-party-label">BILLED TO</div>
            <div class="inv-party-name ${String(client.name).trim() ? '' : 'ph'}">${esc(String(client.name).trim() || 'Client name')}</div>
            ${partyLines}
          </div>
          <div class="inv-party">
            <div class="inv-party-label">ISSUED BY</div>
            <div class="inv-party-name">${esc(BUSINESS.name)}</div>
            <div class="inv-party-line">${esc(BUSINESS.location)}</div>
          </div>
        </section>

        <table class="inv-table">
          <colgroup><col class="col-no"><col><col class="col-qty"><col class="col-price"><col class="col-amt"></colgroup>
          <thead>
            <tr>
              <th>No.</th><th>Description</th><th class="c">Quantity</th><th class="r">Unit Price</th><th class="r">Amount</th>
            </tr>
          </thead>
          <tbody>${body}</tbody>
        </table>

        <section class="inv-summary">
          <div class="inv-sum-row"><span>Subtotal</span><span>${money(c.subtotal)}</span></div>
          ${c.hasDiscount ? `<div class="inv-sum-row"><span>${esc(discountLabel)}</span><span>− ${money(c.discount)}</span></div>` : ''}
          ${c.hasVat ? `<div class="inv-sum-row"><span>VAT (${round2(c.vatRate)}%)</span><span>${money(c.vat)}</span></div>` : ''}
          <div class="inv-total">
            <span class="inv-total-label">TOTAL AMOUNT</span>
            <span class="inv-total-value${money(c.total).length > 13 ? ' long' : ''}">${money(c.total)}</span>
          </div>
        </section>
      </div>
      <div class="inv-spacer"></div>
      <footer class="inv-footer">
        <div class="inv-footer-rule"></div>
        <div class="inv-thanks">Thank you for choosing PeachBay Furnitures!</div>
        <div class="inv-footer-loc">Mombasa, Kenya</div>
      </footer>`;
  }

  const paper = () => $('#invoicePaper');

  function renderPreview() {
    paper().innerHTML = invoiceHTML(state.invoice);
    balancePage();
    fitPreview();
  }

  /** Pushes the footer to the bottom of the first page when the invoice is short. */
  function balancePage() {
    const p = paper();
    const spacer = $('.inv-spacer', p);
    const main = $('.inv-main', p);
    const foot = $('.inv-footer', p);
    if (!spacer || !main || !foot) return;
    spacer.style.height = '0px';
    const free = PAGE_FILL_MM * MM_TO_PX - main.offsetHeight - foot.offsetHeight;
    spacer.style.height = Math.max(0, Math.floor(free)) + 'px';
  }

  /** Scales the A4 sheet down on narrow screens so the whole page stays visible. */
  function fitPreview() {
    const stage = $('#previewStage');
    const p = paper();
    p.style.transform = 'none';
    const scale = Math.min(1, stage.clientWidth / p.offsetWidth);
    p.style.transform = scale < 1 ? `scale(${scale})` : 'none';
    stage.style.height = Math.ceil(p.offsetHeight * scale) + 'px';
  }

  /* ---------- 6. Form rendering & binding ---------- */
  function renderBoundFields() {
    $$('[data-path]').forEach((el) => {
      const val = getPath(state.invoice, el.dataset.path);
      if (el.type === 'checkbox') el.checked = !!val;
      else el.value = val ?? '';
    });
    syncDiscountUI();
    syncVatUI();
  }

  function syncDiscountUI() {
    const pct = state.invoice.discount.type === 'percent';
    $('#discountValueLabel').textContent = pct ? 'Discount (%)' : 'Discount (KSh)';
    const input = $('#f-discount-value');
    if (pct) input.max = '100'; else input.removeAttribute('max');
  }
  function syncVatUI() {
    $('#f-vat-rate').disabled = !state.invoice.vat.enabled;
  }

  function itemRowHTML(it, index, total) {
    return `
      <div class="item-row" data-id="${esc(it.id)}">
        <div class="field item-desc">
          <label for="d-${esc(it.id)}">Item ${index + 1} description</label>
          <textarea id="d-${esc(it.id)}" rows="1" data-field="desc" placeholder="e.g. Recliner seat revamp, leather upholstery"></textarea>
        </div>
        <div class="field item-qty">
          <label for="q-${esc(it.id)}">Quantity</label>
          <input id="q-${esc(it.id)}" type="text" inputmode="decimal" data-field="qty" placeholder="1" aria-describedby="qty-hint">
        </div>
        <div class="field item-unit">
          <label for="u-${esc(it.id)}">Unit</label>
          <input id="u-${esc(it.id)}" type="text" list="unitList" data-field="unit" placeholder="pcs">
        </div>
        <div class="field item-price">
          <label for="p-${esc(it.id)}">Unit price (KSh)</label>
          <input id="p-${esc(it.id)}" type="number" min="0" step="0.01" inputmode="decimal" data-field="price" placeholder="0">
        </div>
        <div class="field item-amount">
          <span class="label-like">Amount (KSh)</span>
          <output data-amount>KSh 0</output>
        </div>
        <div class="item-remove">
          <button type="button" class="icon-btn" data-remove aria-label="Remove item ${index + 1}" ${total <= 1 ? 'disabled title="At least one item is required"' : 'title="Remove item"'}>×</button>
        </div>
      </div>`;
  }

  function renderItems(focusLast = false) {
    const list = $('#itemsList');
    const items = state.invoice.items;
    list.innerHTML = items.map((it, i) => itemRowHTML(it, i, items.length)).join('');
    items.forEach((it) => {
      const row = $(`.item-row[data-id="${it.id}"]`, list);
      $('[data-field="desc"]', row).value = it.desc;
      $('[data-field="qty"]', row).value = it.qty;
      $('[data-field="unit"]', row).value = it.unit;
      $('[data-field="price"]', row).value = it.price;
      autosize($('[data-field="desc"]', row));
      validateQtyField($('[data-field="qty"]', row));
    });
    if (focusLast) {
      const last = $$('.item-row', list).pop();
      if (last) $('[data-field="desc"]', last).focus();
    }
    updateComputed();
  }

  function autosize(ta) {
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 2 + 'px';
  }

  function validateQtyField(input) {
    const raw = input.value.trim();
    const p = parseQty(raw);
    input.classList.toggle('is-invalid', !!raw && !p.valid);
    input.title = !!raw && !p.valid ? (p.negative ? 'Quantity cannot be negative' : 'Enter a number, decimal or fraction such as 2, 1.5 or 1/4') : '';
  }

  function updateComputed() {
    const inv = state.invoice;
    const c = calc(inv);

    $$('.item-row', $('#itemsList')).forEach((row, i) => {
      const out = $('[data-amount]', row);
      if (out && c.lines[i]) out.textContent = money(c.lines[i].amount);
    });

    const rows = [
      ['Subtotal', money(c.subtotal)],
      c.hasDiscount ? ['Discount', '− ' + money(c.discount)] : null,
      c.hasVat ? [`VAT (${round2(c.vatRate)}%)`, money(c.vat)] : null,
    ].filter(Boolean);
    $('#miniSummary').innerHTML =
      rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('') +
      `<div class="total"><dt>Total amount</dt><dd>${esc(money(c.total))}</dd></div>`;

    renderPreview();
    updateSaveState();
  }

  function updateSaveState() {
    const el = $('#saveState');
    const saved = isSaved();
    const dirty = isDirty();
    el.classList.toggle('is-dirty', dirty);
    el.classList.toggle('is-saved', !dirty && saved);
    el.textContent = dirty ? 'Unsaved changes' : saved ? 'All changes saved' : 'Not saved yet';
    $('#btnDuplicate').hidden = !saved;
  }

  let workingTimer = null;
  function persistWorking() {
    clearTimeout(workingTimer);
    workingTimer = setTimeout(() => {
      store.write(KEYS.working, { invoice: state.invoice, snapshot: state.snapshot });
    }, 250);
  }
  function flushWorking() {
    clearTimeout(workingTimer);
    store.write(KEYS.working, { invoice: state.invoice, snapshot: state.snapshot });
  }

  function onChange() {
    updateComputed();
    persistWorking();
  }

  function bindForm() {
    // Simple fields (invoice, client, project, discount, VAT)
    $('#invoiceForm').addEventListener('input', (e) => {
      const el = e.target;
      if (el.matches('[data-field]')) return; // item fields handled below
      const path = el.dataset.path;
      if (!path) return;

      let value = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'number') {
        el.classList.toggle('is-invalid', toNum(value) < 0);
      }
      setPath(state.invoice, path, value);
      if (path === 'discount.type') syncDiscountUI();
      if (path === 'vat.enabled') syncVatUI();
      onChange();
    });

    // Clamp negatives once the user leaves a numeric field
    $('#invoiceForm').addEventListener('change', (e) => {
      const el = e.target;
      if (el.type !== 'number') return;
      let v = toNum(el.value);
      let corrected = false;
      if (v < 0) { v = 0; corrected = true; }
      if (el.dataset.path === 'discount.value' && state.invoice.discount.type === 'percent' && v > 100) { v = 100; corrected = true; }
      if (el.dataset.path === 'vat.rate' && v > 100) { v = 100; corrected = true; }
      if (corrected) {
        el.value = v;
        el.classList.remove('is-invalid');
        if (el.dataset.field === 'price') updateItemField(el, v);
        else if (el.dataset.path) setPath(state.invoice, el.dataset.path, String(v));
        toast('Negative values and values above 100% are not allowed. The value was corrected.', 'error');
        onChange();
      }
    });

    // Item rows
    const list = $('#itemsList');
    list.addEventListener('input', (e) => {
      const el = e.target;
      const field = el.dataset.field;
      if (!field) return;
      if (field === 'desc') autosize(el);
      if (field === 'qty') validateQtyField(el);
      if (field === 'price') el.classList.toggle('is-invalid', toNum(el.value) < 0);
      updateItemField(el, el.value);
      onChange();
    });
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove]');
      if (!btn) return;
      removeItem(btn.closest('.item-row').dataset.id);
    });

    $('#btnAddItem').addEventListener('click', () => {
      state.invoice.items.push(blankItem());
      renderItems(true);
      persistWorking();
    });

    $('#btnRefreshDate').addEventListener('click', () => {
      state.invoice.date = todayISO();
      $('#f-date').value = state.invoice.date;
      onChange();
      toast('Invoice date set to today.', 'success', 2200);
    });
  }

  function updateItemField(el, value) {
    const row = el.closest('.item-row');
    const it = state.invoice.items.find((x) => x.id === row.dataset.id);
    if (it) it[el.dataset.field] = value;
  }

  function removeItem(id) {
    if (state.invoice.items.length <= 1) return;
    state.invoice.items = state.invoice.items.filter((x) => x.id !== id);
    renderItems();
    persistWorking();
  }

  function renderAll() {
    renderBoundFields();
    renderItems();
    renderLogoControls();
  }

  /* ---------- 7. Saved invoices ---------- */
  function validateForSave(inv, { requireClient }) {
    if (!String(inv.number).trim()) return { field: '#f-number', msg: 'Enter an invoice number before saving.' };
    if (requireClient && !String(inv.client.name).trim()) return { field: '#f-client-name', msg: 'Enter the client name before saving.' };
    const email = String(inv.client.email).trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { field: '#f-client-email', msg: 'The email address does not look right. Check it and try again.' };
    const clash = getInvoices().find((i) => i.id !== inv.id && String(i.number).trim().toLowerCase() === String(inv.number).trim().toLowerCase());
    if (clash) return { field: '#f-number', msg: `Invoice number ${inv.number} is already used by another saved invoice.` };
    return null;
  }

  function showFieldError(problem) {
    const el = $(problem.field);
    toast(problem.msg, 'error', 4800);
    if (el) {
      el.classList.add('is-invalid');
      el.focus();
      el.addEventListener('input', () => el.classList.remove('is-invalid'), { once: true });
    }
  }

  function saveCurrent({ asDraft = false } = {}) {
    const inv = state.invoice;
    if (asDraft) { inv.status = 'Draft'; $('#f-status').value = 'Draft'; }
    const problem = validateForSave(inv, { requireClient: !asDraft });
    if (problem) { showFieldError(problem); return false; }

    const now = new Date().toISOString();
    inv.createdAt = inv.createdAt || now;
    inv.updatedAt = now;
    const list = getInvoices();
    const idx = list.findIndex((i) => i.id === inv.id);
    const copy = clone(inv);
    if (idx >= 0) list[idx] = copy; else list.push(copy);

    if (!setInvoices(list)) { toast('Could not save. Browser storage is full or blocked.', 'error', 5000); return false; }
    commitCounter(inv.number);
    state.snapshot = snapshotOf(inv);
    flushWorking();
    updateSaveCount();
    updateSaveState();
    toast(asDraft ? `Draft ${inv.number} saved.` : `Invoice ${inv.number} saved.`, 'success');
    return true;
  }

  async function startNewInvoice() {
    if (isDirty() && hasContent(state.invoice)) {
      const ok = await confirmAction({
        title: 'Start a new invoice?',
        message: 'You have unsaved changes on this invoice. They will be lost.',
        confirmText: 'Discard and start new',
        danger: true,
      });
      if (!ok) return;
    }
    state.invoice = newInvoice();
    state.snapshot = snapshotOf(state.invoice);
    renderAll();
    flushWorking();
    setView('editor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast(`New invoice ${state.invoice.number} ready.`, 'success', 2400);
  }

  function hasContent(inv) {
    return !!(String(inv.client.name).trim() || String(inv.project).trim() ||
      inv.items.some((i) => String(i.desc).trim() || toNum(i.price) > 0));
  }

  async function openInvoice(id, { quiet = false } = {}) {
    const found = getInvoices().find((i) => i.id === id);
    if (!found) return false;
    if (state.invoice.id !== id && isDirty() && hasContent(state.invoice)) {
      const ok = await confirmAction({
        title: 'Open another invoice?',
        message: 'You have unsaved changes on the current invoice. They will be lost.',
        confirmText: 'Discard and open',
        danger: true,
      });
      if (!ok) return false;
    }
    state.invoice = hydrate(clone(found));
    state.snapshot = snapshotOf(state.invoice);
    renderAll();
    flushWorking();
    setView('editor');
    window.scrollTo({ top: 0 });
    if (!quiet) toast(`Editing ${state.invoice.number}.`, 'info', 2200);
    return true;
  }

  function duplicateInvoice(id) {
    const list = getInvoices();
    const src = id ? list.find((i) => i.id === id) : state.invoice;
    if (!src) return;
    const copy = hydrate(clone(src));
    copy.id = uid();
    copy.number = nextNumber();
    copy.date = todayISO();
    copy.dueDate = '';
    copy.status = 'Draft';
    copy.items = copy.items.map((it) => Object.assign({}, it, { id: itemId() }));
    copy.createdAt = new Date().toISOString();
    copy.updatedAt = copy.createdAt;
    list.push(clone(copy));
    setInvoices(list);
    commitCounter(copy.number);
    state.invoice = copy;
    state.snapshot = snapshotOf(copy);
    renderAll();
    flushWorking();
    updateSaveCount();
    setView('editor');
    window.scrollTo({ top: 0 });
    toast(`Duplicated as ${copy.number}. Update the client details and save.`, 'success', 4800);
  }

  async function deleteInvoice(id) {
    const inv = getInvoices().find((i) => i.id === id);
    if (!inv) return;
    const ok = await confirmAction({
      title: 'Delete this invoice?',
      message: `${inv.number}${inv.client && inv.client.name ? ' for ' + inv.client.name : ''} will be permanently removed. This cannot be undone.`,
      confirmText: 'Delete invoice',
      danger: true,
    });
    if (!ok) return;
    setInvoices(getInvoices().filter((i) => i.id !== id));
    updateSaveCount();
    renderSaved();
    updateSaveState();
    toast(`Invoice ${inv.number} deleted.`, 'success');
  }

  function setStatus(id, status) {
    const list = getInvoices();
    const inv = list.find((i) => i.id === id);
    if (!inv) return;
    inv.status = status;
    inv.updatedAt = new Date().toISOString();
    setInvoices(list);
    if (state.invoice.id === id) {
      state.invoice.status = status;
      state.snapshot = snapshotOf(state.invoice);
      $('#f-status').value = status;
      flushWorking();
    }
    toast(`${inv.number} marked as ${status}.`, 'success', 2400);
    renderSaved();
  }

  function updateSaveCount() {
    $('#savedCount').textContent = String(getInvoices().length);
  }

  function renderSaved() {
    const all = getInvoices().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    const q = $('#searchInput').value.trim().toLowerCase();
    const list = q
      ? all.filter((i) => [i.number, i.client && i.client.name, i.client && i.client.company, i.project]
          .some((v) => String(v || '').toLowerCase().includes(q)))
      : all;

    const wrap = $('#savedTableWrap');
    const empty = $('#emptyState');
    wrap.hidden = list.length === 0;
    empty.hidden = list.length !== 0;

    if (!list.length) {
      const searching = all.length > 0;
      $('#emptyTitle').textContent = searching ? 'No matching invoices' : 'No invoices saved yet';
      $('#emptyText').textContent = searching
        ? 'Try a different invoice number or client name.'
        : 'Create an invoice and choose Save invoice. It will appear here.';
      $('#btnEmptyNew').hidden = searching;
    }

    $('#savedSummary').textContent = all.length
      ? `${all.length} invoice${all.length === 1 ? '' : 's'}${q ? `, ${list.length} matching` : ''}. Everything stays in this browser.`
      : 'Everything you save stays in this browser.';

    $('#savedBody').innerHTML = list.map((raw) => {
      const inv = hydrate(raw);
      const total = calc(inv).total;
      const name = String(inv.client.name).trim();
      return `
        <tr data-id="${esc(inv.id)}">
          <td data-label="Invoice" class="cell-number">${esc(inv.number)}</td>
          <td data-label="Client" class="cell-client">${name ? esc(name) : '<span style="color:var(--grey)">No client name</span>'}${inv.project ? `<small>${esc(inv.project)}</small>` : ''}</td>
          <td data-label="Date">${esc(shortDate(inv.date))}</td>
          <td data-label="Total" class="num">${esc(money(total))}</td>
          <td data-label="Status">
            <select class="status-select" data-status="${esc(inv.status)}" data-action="status" aria-label="Status for ${esc(inv.number)}">
              ${['Draft', 'Sent', 'Paid'].map((s) => `<option${s === inv.status ? ' selected' : ''}>${s}</option>`).join('')}
            </select>
          </td>
          <td class="cell-actions">
            <div class="row-actions">
              <button type="button" class="btn btn-quiet btn-sm" data-action="edit">Edit</button>
              <button type="button" class="btn btn-quiet btn-sm" data-action="duplicate">Duplicate</button>
              <button type="button" class="btn btn-quiet btn-sm" data-action="pdf">PDF</button>
              <button type="button" class="btn btn-danger btn-sm" data-action="delete">Delete</button>
            </div>
          </td>
        </tr>`;
    }).join('');
  }

  function bindSaved() {
    $('#searchInput').addEventListener('input', renderSaved);
    $('#savedBody').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const id = btn.closest('tr').dataset.id;
      const action = btn.dataset.action;
      if (action === 'edit') openInvoice(id);
      else if (action === 'duplicate') duplicateInvoice(id);
      else if (action === 'delete') deleteInvoice(id);
      else if (action === 'pdf') {
        if (await openInvoice(id, { quiet: true })) downloadPdf();
      }
    });
    $('#savedBody').addEventListener('change', (e) => {
      const sel = e.target.closest('select[data-action="status"]');
      if (sel) setStatus(sel.closest('tr').dataset.id, sel.value);
    });
    $('#btnEmptyNew').addEventListener('click', startNewInvoice);
  }

  /* ---------- 8. PDF / print, logo, navigation, boot ---------- */
  function safeFilePart(s) {
    return String(s || '').trim().replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_').replace(/_+/g, '_').slice(0, 60);
  }
  function pdfFileName(inv) {
    return `${safeFilePart(inv.number) || 'Invoice'}_${safeFilePart(inv.client.name) || 'Client'}`;
  }

  let originalTitle = document.title;
  async function downloadPdf() {
    if (state.view !== 'editor') setView('editor');
    const inv = state.invoice;
    if (!String(inv.client.name).trim()) {
      setView('editor');
      showFieldError({ field: '#f-client-name', msg: 'Enter the client name before creating the PDF.' });
      return;
    }
    const c = calc(inv);
    const hasItems = inv.items.some((it, i) => String(it.desc).trim() || c.lines[i].amount > 0);
    if (!hasItems) {
      setView('editor');
      toast('Add at least one item with a description before creating the PDF.', 'error', 4800);
      const d = $('#itemsList [data-field="desc"]');
      if (d) d.focus();
      return;
    }
    if (c.lines.some((l) => !l.valid)) {
      toast('One of the quantities is not a valid number. Fix it before creating the PDF.', 'error', 4800);
      return;
    }

    const buttons = [$('#btnPdf'), $('#btnPdfTop')];
    buttons.forEach((b) => { b.disabled = true; });
    const spinner = $('#btnPdf .spinner');
    spinner.hidden = false;
    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const logo = $('.inv-logo', paper());
      if (logo && !logo.complete) await new Promise((r) => { logo.onload = logo.onerror = r; });
      renderPreview();
      balancePage();
      originalTitle = document.title;
      document.title = pdfFileName(inv); // browsers use the page title as the PDF file name
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      toast('In the print window, choose Save as PDF.', 'info', 4200);
      window.print();
    } finally {
      spinner.hidden = true;
      buttons.forEach((b) => { b.disabled = false; });
      setTimeout(() => { document.title = originalTitle; }, 1500);
    }
  }

  window.addEventListener('beforeprint', () => {
    // Also covers Ctrl/Cmd+P: keep the file name and layout consistent.
    if (document.title === originalTitle || !document.title.startsWith('PBF')) {
      originalTitle = document.title.startsWith('PBF') ? originalTitle : document.title;
      document.title = pdfFileName(state.invoice);
    }
    paper().style.transform = 'none';
    balancePage();
  });
  window.addEventListener('afterprint', () => {
    document.title = originalTitle;
    fitPreview();
  });

  /* ----- Logo ----- */
  function renderLogoControls() {
    $('#logoThumb').src = activeLogo();
    $('#btnLogoReset').hidden = !state.logo;
  }

  function fileToDataURL(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('read'));
      r.readAsDataURL(file);
    });
  }
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('decode'));
      img.src = src;
    });
  }

  async function handleLogoFile(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) {
      toast('Please choose a PNG, JPG, WebP or SVG image.', 'error', 4500);
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      toast('That image is larger than 3 MB. Choose a smaller file.', 'error', 4500);
      return;
    }
    const btn = $('#btnLogoUpload');
    btn.disabled = true;
    $('.spinner', btn).hidden = false;
    $('.btn-label', btn).textContent = 'Processing';
    try {
      let dataUrl = await fileToDataURL(file);
      if (file.type !== 'image/svg+xml') {
        // Downscale large images (keeps aspect ratio) so they stay light in storage and print crisply
        const img = await loadImage(dataUrl);
        const maxSide = 800;
        const ratio = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * ratio));
        const h = Math.max(1, Math.round(img.naturalHeight * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (file.type === 'image/jpeg') { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, w, h); }
        ctx.drawImage(img, 0, 0, w, h);
        dataUrl = canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92);
      } else {
        await loadImage(dataUrl); // make sure the SVG actually renders
      }
      if (!store.write(KEYS.logo, dataUrl)) {
        toast('The logo could not be stored in this browser. It will only last until you refresh.', 'error', 5000);
      }
      state.logo = dataUrl;
      renderLogoControls();
      renderPreview();
      toast('Logo updated.', 'success');
    } catch (err) {
      toast('That image could not be read. Try a different file.', 'error', 4500);
    } finally {
      btn.disabled = false;
      $('.spinner', btn).hidden = true;
      $('.btn-label', btn).textContent = 'Upload logo';
      $('#logoFile').value = '';
    }
  }

  function bindLogo() {
    $('#btnLogoUpload').addEventListener('click', () => $('#logoFile').click());
    $('#logoFile').addEventListener('change', (e) => handleLogoFile(e.target.files[0]));
    $('#btnLogoReset').addEventListener('click', () => {
      state.logo = null;
      store.remove(KEYS.logo);
      renderLogoControls();
      renderPreview();
      toast('PeachBay logo restored.', 'success', 2400);
    });
  }

  /* ----- Navigation ----- */
  function setView(view) {
    state.view = view;
    $('#editorView').hidden = view !== 'editor';
    $('#savedView').hidden = view !== 'saved';
    $('#btnSaved').setAttribute('aria-pressed', String(view === 'saved'));
    if (view === 'saved') renderSaved();
    if (view === 'editor') requestAnimationFrame(() => { balancePage(); fitPreview(); });
  }

  function bindNav() {
    $('#btnNew').addEventListener('click', startNewInvoice);
    $('#btnSaved').addEventListener('click', () => {
      setView(state.view === 'saved' ? 'editor' : 'saved');
      window.scrollTo({ top: 0 });
    });
    $('#btnPdf').addEventListener('click', downloadPdf);
    $('#btnPdfTop').addEventListener('click', downloadPdf);
    $('#btnSave').addEventListener('click', () => saveCurrent());
    $('#btnSaveDraft').addEventListener('click', () => saveCurrent({ asDraft: true }));
    $('#btnDuplicate').addEventListener('click', () => {
      if (isDirty()) saveCurrent();
      duplicateInvoice(state.invoice.id);
    });
    $('#invoiceForm').addEventListener('submit', (e) => e.preventDefault());

    window.addEventListener('beforeunload', (e) => {
      flushWorking();
      if (isDirty() && hasContent(state.invoice)) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  /* ----- Boot ----- */
  function boot() {
    const working = store.read(KEYS.working, null);
    if (working && working.invoice) {
      state.invoice = hydrate(working.invoice);
      state.snapshot = typeof working.snapshot === 'string' ? working.snapshot : snapshotOf(state.invoice);
    } else {
      state.invoice = newInvoice();
      state.snapshot = snapshotOf(state.invoice);
    }

    bindForm();
    bindSaved();
    bindLogo();
    bindNav();
    renderAll();
    updateSaveCount();

    if (window.ResizeObserver) new ResizeObserver(fitPreview).observe($('#previewStage'));
    window.addEventListener('resize', fitPreview);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => { balancePage(); fitPreview(); });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
