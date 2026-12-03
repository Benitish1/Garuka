/* Garuka admin dashboard (FR-32, FR-35, FR-36, FR-39). Plain JavaScript, no build step.
 * Security: user-written text (reports, messages, names) is only ever inserted with textContent
 * (see el()), never as HTML. The session lives in this browser tab only (sessionStorage). */
'use strict';

const $ = (sel) => document.querySelector(sel);
const main = $('#main');
let lang = localStorage.getItem('garuka.admin.lang') || (navigator.language || 'en').slice(0, 2);
if (!I18N[lang]) lang = 'en';

/** Translate a key like "tabs.flags", with {name} placeholders. Missing keys fall back to English. */
function t(key, vars = {}) {
  const pick = (d) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), d);
  let s = pick(I18N[lang]) ?? pick(I18N.en) ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** Build an element. Strings and numbers become text nodes, so they can never inject HTML. */
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
}

/** A small inline SVG icon (built with DOM calls, no HTML strings). */
const ICONS = {
  alert: 'M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z',
  system: 'M3 4h18v12H3zM8 20h8M12 16v4',
  light: 'M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6L7 7m10 10l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4M12 8a4 4 0 100 8 4 4 0 000-8z',
  dark: 'M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z',
};
function icon(name, cls) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return cls ? el('span', { class: cls }, svg) : svg;
}

function toast(msg) {
  const box = $('#toast');
  box.textContent = msg;
  box.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove('show'), 3000);
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString(lang === 'rw' ? 'rw-RW' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const category = (c, other) => (c === 'other' && other ? other : t(`categories.${c}`));

// ---------- API ----------

let accessToken = null;
const REFRESH = 'garuka.admin.refresh';

class ApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

async function refresh() {
  const token = sessionStorage.getItem(REFRESH);
  if (!token) return false;
  const res = await fetch('/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: token }) });
  if (!res.ok) { sessionStorage.removeItem(REFRESH); return false; }
  const data = await res.json();
  accessToken = data.accessToken;
  sessionStorage.setItem(REFRESH, data.refreshToken);
  return true;
}

async function api(path, { method = 'GET', body } = {}) {
  const send = () => fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let res = await send();
  if (res.status === 401 && (await refresh())) res = await send();
  if (res.status === 401) { signOut(); throw new ApiError(401, 'unauthenticated'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'generic');
  return data;
}

const errText = (e) => t(`errors.${e.code}`) === `errors.${e.code}` ? t('errors.generic') : t(`errors.${e.code}`);

/** Protected photo: fetched with the token, shown through a blob: URL. */
function photo(path) {
  const img = el('img', { alt: '', loading: 'lazy' });
  fetch(path, { headers: { Authorization: `Bearer ${accessToken}` } })
    .then((r) => (r.ok ? r.blob() : null))
    .then((b) => { if (b) img.src = URL.createObjectURL(b); });
  return img;
}

// ---------- Sign-in ----------

function signOut() {
  const token = sessionStorage.getItem(REFRESH);
  if (token) fetch('/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: token }) }).catch(() => {});
  sessionStorage.removeItem(REFRESH);
  accessToken = null;
  me = null;
  renderLogin();
}

let me = null;

function renderLogin(message) {
  $('#tabs').hidden = true;
  $('#logout').hidden = true;
  let phone = '';
  const msg = el('p', { class: 'muted', role: 'alert' }, message || '');
  const phoneInput = el('input', { type: 'tel', autocomplete: 'tel', required: true, placeholder: '07X XXX XXXX' });
  const codeInput = el('input', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, required: true });
  const devBox = el('div', { class: 'dev-code', hidden: true });
  const codeStep = el('div', { hidden: true, class: 'login-step' },
    el('label', {}, t('login.code'), codeInput),
    el('button', { class: 'primary', onclick: verify }, t('login.signIn')));
  const phoneStep = el('div', { class: 'login-step' },
    el('label', {}, t('login.phone'), phoneInput),
    el('button', { class: 'primary', onclick: request }, t('login.sendCode')));

  async function request() {
    phone = phoneInput.value.trim();
    try {
      const r = await api('/auth/otp/request', { method: 'POST', body: { phone } });
      phoneStep.hidden = true;
      codeStep.hidden = false;
      msg.textContent = r.devCode ? '' : t('login.codeSent');
      // Only on a test server without real SMS; a real server never sends the code to the page.
      devBox.hidden = !r.devCode;
      if (r.devCode) devBox.replaceChildren(el('div', {}, el('strong', {}, t('login.devOnly')), t('login.devCode', { code: r.devCode })));
      codeInput.focus();
    } catch (e) { msg.textContent = errText(e); }
  }
  async function verify() {
    try {
      // mode "login": the admin page never creates new accounts.
      const r = await api('/auth/otp/verify', { method: 'POST', body: { phone, code: codeInput.value.trim(), mode: 'login' } });
      if (r.user.role !== 'admin') {
        accessToken = r.accessToken;
        sessionStorage.setItem(REFRESH, r.refreshToken);
        signOut();
        renderLogin(t('login.notAdmin'));
        return;
      }
      accessToken = r.accessToken;
      sessionStorage.setItem(REFRESH, r.refreshToken);
      me = r.user;
      start();
    } catch (e) { msg.textContent = e.code === 'no_account' ? t('login.notAdmin') : errText(e); }
  }
  main.replaceChildren(el('div', { class: 'login' }, el('h1', {}, t('login.title')), el('p', { class: 'muted', style: 'margin:0' }, t('login.hint')), msg, devBox, phoneStep, codeStep));
  phoneInput.focus();
}

// ---------- Layout ----------

const TABS = ['dashboard', 'flags', 'reports', 'users', 'stations', 'audit'];
let current = 'dashboard';
let openFlags = 0;

function renderTabs() {
  const nav = $('#tabs');
  nav.hidden = false;
  nav.replaceChildren(...TABS.map((k) =>
    el('button', { 'aria-current': k === current ? 'page' : null, onclick: () => go(k) },
      t(`tabs.${k}`), k === 'flags' && openFlags ? el('span', { class: 'badge' }, openFlags) : null)));
  const out = $('#logout');
  out.hidden = false;
  out.textContent = t('logout');
}

function go(tab, arg) {
  current = tab;
  renderTabs();
  main.replaceChildren(el('p', { class: 'muted' }, t('loading')));
  main.focus();
  const view = { dashboard, flags, reports, users, stations, audit, report: reportDetail, user: userDetail }[tab];
  view(arg).catch((e) => { if (e.status !== 401) main.replaceChildren(el('p', { role: 'alert' }, errText(e))); });
}

async function start() {
  go('dashboard');
}

/** A small modal form. Resolves with the form values, or null when cancelled. */
function ask(title, fields, confirmLabel, danger) {
  return new Promise((resolve) => {
    const inputs = fields.map((f) => {
      const input = f.type === 'checkbox'
        ? el('input', { type: 'checkbox', name: f.name, checked: f.value || null })
        : f.type === 'select'
          ? el('select', { name: f.name }, f.options.map(([v, l]) => el('option', { value: v, selected: v === f.value || null }, l)))
          : f.type === 'textarea'
            ? el('textarea', { name: f.name, required: f.required || null, maxlength: 500 }, f.value || '')
            : el('input', { name: f.name, type: f.type || 'text', value: f.value ?? '', required: f.required || null, step: f.step || null });
      return f.type === 'checkbox'
        ? el('label', { style: 'display:flex;gap:8px;align-items:center' }, input, f.label)
        : el('label', {}, f.label, input);
    });
    const dlg = el('dialog', { class: danger ? 'danger' : null },
      el('form', { method: 'dialog' },
        el('div', { class: 'dialog-head' }, icon(danger ? 'alert' : 'edit', 'dialog-icon'), el('h2', { style: 'margin:0' }, title)),
        inputs,
        el('div', { class: 'actions' },
          el('button', { class: 'secondary', value: 'cancel', formnovalidate: true }, t('cancel')),
          el('button', { class: danger ? 'danger' : 'primary', value: 'ok' }, confirmLabel))));
    dlg.addEventListener('close', () => {
      if (dlg.returnValue !== 'ok') { dlg.remove(); return resolve(null); }
      const values = {};
      for (const f of fields) {
        const input = dlg.querySelector(`[name="${f.name}"]`);
        values[f.name] = f.type === 'checkbox' ? input.checked : input.value.trim();
      }
      dlg.remove();
      resolve(values);
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}

function table(headers, rows, onRow) {
  return el('table', {},
    el('thead', {}, el('tr', {}, headers.map((h) => el('th', { class: h.num ? 'num' : null }, h.label ?? h)))),
    el('tbody', {}, rows.length
      ? rows.map((r) => el('tr', {
          class: onRow ? 'clickable' : null,
          tabindex: onRow ? 0 : null,
          onclick: onRow ? () => onRow(r) : null,
          onkeydown: onRow ? (e) => { if (e.key === 'Enter') onRow(r); } : null,
        }, r.cells.map((c, i) => el('td', { class: headers[i].num ? 'num' : headers[i].bar ? 'bar-cell' : null }, c))))
      : el('tr', {}, el('td', { colspan: headers.length, class: 'muted' }, t('none')))));
}

const statusPill = (s) => el('span', { class: `pill ${['removed', 'locked', 'rejected'].includes(s) ? 'bad' : ''}` }, t(`status.${s}`));

// ---------- Dashboard (FR-39) ----------

async function dashboard(days = 30) {
  const s = await api(`/admin/api/stats?days=${days}`);
  openFlags = s.totals.openFlags;
  renderTabs();
  const period = el('select', { onchange: (e) => go('dashboard', e.target.value) },
    [7, 30, 90, 365].map((d) => el('option', { value: d, selected: d === s.days || null }, t('dash.lastDays', { n: d }))));
  const tile = (label, value, alert) => el('div', { class: `tile ${alert ? 'alert' : ''}` }, el('div', { class: 'value' }, value), el('div', { class: 'label' }, label));
  const T = s.totals;
  const maxRoute = Math.max(1, ...s.busiestRoutes.map((r) => r.reports));
  const maxCat = Math.max(1, ...s.categories.map((c) => c.lost));
  const bar = (n, max, label) => el('span', { class: 'bar', style: `width:${(n / max) * 100}%`, title: label, 'aria-hidden': 'true' });
  main.replaceChildren(
    el('div', { class: 'row' }, el('h1', { style: 'margin:0;flex:1' }, t('tabs.dashboard')), el('label', {}, t('dash.period'), period)),
    el('div', { class: 'tiles' },
      tile(t('dash.lost'), T.lost),
      tile(t('dash.found'), T.found),
      tile(t('dash.returned'), T.returned),
      tile(t('dash.recovery'), T.recoveryRate == null ? '—' : `${T.recoveryRate}%`),
      tile(t('dash.openFlags'), T.openFlags, T.openFlags > 0),
      tile(t('dash.lockedClaims'), T.lockedClaims, T.lockedClaims > 0),
      tile(t('dash.unclaimed', { n: s.unclaimedDays }), T.unclaimed, T.unclaimed > 0),
      tile(t('dash.newUsers'), T.newUsers)),
    el('p', { class: 'muted' }, t('dash.recoveryHint'), ' ', t('dash.openNow', { lost: T.openLost, found: T.openFound })),
    el('h2', {}, t('dash.routes')),
    table(
      [t('dash.route'), t('dash.transport'), { label: t('dash.lostShort'), num: true }, { label: t('dash.foundShort'), num: true }, { label: t('dash.reports'), num: true }, { label: '', bar: true }],
      s.busiestRoutes.map((r) => ({ cells: [r.route, t(`trip.${r.tripType}`), r.lost, r.found, r.reports, bar(r.reports, maxRoute)] }))),
    el('h2', {}, t('dash.categories')),
    table(
      [t('dash.category'), { label: t('dash.lostShort'), num: true }, { label: t('dash.returned'), num: true }, { label: '', bar: true }],
      s.categories.map((c) => ({ cells: [category(c.category), c.lost, c.returned, bar(c.lost, maxCat)] }))),
  );
}

// ---------- Flags (FR-35) ----------

async function flags(status = 'open') {
  const { flags: list } = await api(`/admin/api/flags?status=${status}`);
  if (status === 'open') { openFlags = list.length; renderTabs(); }
  const pick = el('select', { onchange: (e) => go('flags', e.target.value) },
    ['open', 'resolved', 'dismissed'].map((s) => el('option', { value: s, selected: s === status || null }, t(`flagStatus.${s}`))));

  const card = (f) => {
    const target = f.target;
    const links = [];
    if (target?.userId) links.push(el('button', { class: 'link', onclick: () => go('user', target.userId) }, t('flags.openUser')));
    if (f.targetType === 'lost' || f.targetType === 'found') links.push(el('button', { class: 'link', onclick: () => go('report', { kind: f.targetType, id: f.targetId }) }, t('flags.openReport')));
    if (f.targetType === 'claim' && target?.foundId) links.push(el('button', { class: 'link', onclick: () => go('report', { kind: 'found', id: target.foundId }) }, t('flags.openItem')));
    const close = async (action) => {
      const v = await ask(t(`flags.${action}Title`), [{ name: 'note', label: t('flags.note'), type: 'textarea' }], t(`flags.${action}`));
      if (!v) return;
      try {
        await api(`/admin/api/flags/${f.id}`, { method: 'POST', body: { action, note: v.note || undefined } });
        toast(t('saved'));
        go('flags', status);
      } catch (e) { toast(errText(e)); }
    };
    return el('div', { class: 'card' },
      el('div', { class: 'row', style: 'margin:0' },
        el('strong', {}, t(`target.${f.targetType}`)),
        el('span', { class: 'pill' }, f.bySystem ? t('flags.bySystem') : t('flags.reports', { n: f.reports })),
        el('span', { class: 'muted' }, fmtDate(f.createdAt))),
      el('p', {}, el('span', { class: 'muted' }, t('flags.reason'), ': '), f.reason),
      target ? el('p', { class: 'quote' }, target.summary) : el('p', { class: 'muted' }, t('flags.targetGone')),
      f.resolutionNote ? el('p', { class: 'muted' }, t('flags.note'), ': ', f.resolutionNote) : null,
      el('div', { class: 'actions' }, links,
        f.status === 'open' ? [
          el('button', { class: 'primary', onclick: () => close('resolve') }, t('flags.resolve')),
          el('button', { class: 'secondary', onclick: () => close('dismiss') }, t('flags.dismiss')),
        ] : null));
  };
  main.replaceChildren(
    el('div', { class: 'row' }, el('h1', { style: 'margin:0;flex:1' }, t('tabs.flags')), el('label', {}, t('flags.show'), pick)),
    status === 'open' ? el('p', { class: 'muted' }, t('flags.hint')) : null,
    list.length ? list.map(card) : el('p', { class: 'muted' }, t('none')),
  );
}

// ---------- Reports (FR-36) ----------

let reportFilter = { kind: 'found', status: '', q: '' };

async function reports() {
  const f = reportFilter;
  const params = new URLSearchParams({ kind: f.kind, ...(f.status ? { status: f.status } : {}), ...(f.q.length >= 2 ? { q: f.q } : {}) });
  const { reports: list } = await api(`/admin/api/reports?${params}`);
  const kind = el('select', { onchange: (e) => { f.kind = e.target.value; go('reports'); } },
    ['found', 'lost'].map((k) => el('option', { value: k, selected: k === f.kind || null }, t(`kind.${k}`))));
  const status = el('select', { onchange: (e) => { f.status = e.target.value; go('reports'); } },
    ['', 'open', 'returned', 'closed', 'removed'].map((s) => el('option', { value: s, selected: s === f.status || null }, s ? t(`status.${s}`) : t('all'))));
  const q = el('input', { type: 'search', value: f.q, placeholder: t('reports.searchHint'), onkeydown: (e) => { if (e.key === 'Enter') { f.q = e.target.value.trim(); go('reports'); } } });
  main.replaceChildren(
    el('h1', {}, t('tabs.reports')),
    el('div', { class: 'row' }, el('label', {}, t('reports.kind'), kind), el('label', {}, t('reports.status'), status), el('label', { style: 'flex:1' }, t('reports.search'), q)),
    table(
      [t('dash.category'), t('reports.description'), t('dash.route'), t('reports.status'), t('reports.flags'), t('reports.date')],
      list.map((r) => ({
        id: r.id,
        cells: [category(r.category, r.categoryOther), r.description || '—', r.route, statusPill(r.status),
          r.openFlags ? el('span', { class: 'pill bad' }, r.openFlags) : '', fmtDate(r.createdAt)],
      })),
      (r) => go('report', { kind: f.kind, id: r.id })),
  );
}

async function reportDetail({ kind, id }) {
  const { report: r, claims, flags: fl } = await api(`/admin/api/reports/${kind}/${id}`);
  const remove = async () => {
    const v = await ask(t('reports.removeTitle'), [{ name: 'reason', label: t('reports.removeReason'), type: 'textarea', required: true }], t('reports.remove'), true);
    if (!v) return;
    try {
      await api(`/admin/api/reports/${kind}/${id}/remove`, { method: 'POST', body: { reason: v.reason } });
      toast(t('reports.removed'));
      go('report', { kind, id });
    } catch (e) { toast(errText(e)); }
  };
  const field = (label, value) => (value == null || value === '' ? null : [el('dt', {}, label), el('dd', {}, value)]);
  main.replaceChildren(
    el('button', { class: 'link', onclick: () => go('reports') }, '← ', t('tabs.reports')),
    el('h1', {}, t(`kind.${kind}`), ': ', category(r.category, r.categoryOther), ' ', statusPill(r.status)),
    r.status === 'removed' ? el('p', { class: 'notice' }, t('reports.removedBecause'), ': ', r.removedReason) : null,
    r.photos.length ? el('div', { class: 'photos' }, r.photos.map((p) => photo(p.thumbUrl))) : null,
    el('dl', {},
      field(t('reports.description'), r.description), field(t('reports.color'), r.color), field(t('reports.brand'), r.brand),
      field(t('reports.marks'), r.marks), field(t('dash.transport'), t(`trip.${r.tripType}`)), field(t('reports.plate'), r.plate),
      field(t('dash.route'), r.route), field(t('reports.when'), fmtDate(r.when)),
      field(t('reports.itemAt'), r.itemLocation ? t(`itemLocation.${r.itemLocation}`) : null),
      field(t('reports.inventory'), r.inventoryStatus ? t(`inventory.${r.inventoryStatus}`) : null),
      field(t('reports.secret'), r.hasSecretDetail ? t('reports.secretHidden') : null),
      field(t('reports.by'), r.user ? el('button', { class: 'link', onclick: () => go('user', r.user.id) }, r.user.name || t('users.noName')) : t('users.deleted')),
      field(t('reports.date'), fmtDate(r.createdAt))),
    el('h2', {}, t('reports.claims')),
    table([t('reports.status'), { label: t('reports.wrong'), num: true }, t('reports.date')], claims.map((c) => ({ cells: [statusPill(c.status), c.attempts, fmtDate(c.createdAt)] }))),
    el('h2', {}, t('tabs.flags')),
    table([t('flags.reason'), t('reports.status'), t('reports.date')], fl.map((f) => ({ cells: [f.bySystem ? `${f.reason} (${t('flags.bySystem')})` : f.reason, t(`flagStatus.${f.status}`), fmtDate(f.createdAt)] }))),
    r.status !== 'removed' ? el('div', { class: 'card', style: 'margin-top:24px' }, el('p', {}, t('reports.removeHint')), el('button', { class: 'danger', onclick: remove }, t('reports.remove'))) : null,
  );
}

// ---------- Users (FR-36, FR-2) ----------

let userFilter = { q: '', role: '', suspended: '' };

async function users() {
  const f = userFilter;
  const params = new URLSearchParams({ ...(f.q.length >= 2 ? { q: f.q } : {}), ...(f.role ? { role: f.role } : {}), ...(f.suspended ? { suspended: f.suspended } : {}) });
  const { users: list } = await api(`/admin/api/users?${params}`);
  const q = el('input', { type: 'search', value: f.q, placeholder: t('users.searchHint'), onkeydown: (e) => { if (e.key === 'Enter') { f.q = e.target.value.trim(); go('users'); } } });
  const role = el('select', { onchange: (e) => { f.role = e.target.value; go('users'); } },
    ['', 'passenger', 'driver', 'staff', 'admin'].map((r) => el('option', { value: r, selected: r === f.role || null }, r ? t(`roles.${r}`) : t('all'))));
  const susp = el('select', { onchange: (e) => { f.suspended = e.target.value; go('users'); } },
    [['', t('all')], ['true', t('users.suspendedOnly')], ['false', t('users.activeOnly')]].map(([v, l]) => el('option', { value: v, selected: v === f.suspended || null }, l)));
  main.replaceChildren(
    el('h1', {}, t('tabs.users')),
    el('div', { class: 'row' }, el('label', { style: 'flex:1' }, t('users.search'), q), el('label', {}, t('users.role'), role), el('label', {}, t('users.state'), susp)),
    table(
      [t('users.name'), t('users.phone'), t('users.role'), t('users.station'), { label: t('users.trust'), num: true }, t('reports.flags'), t('users.state'), t('users.joined')],
      list.map((u) => ({
        id: u.id,
        cells: [u.name || t('users.noName'), u.phone, u.role ? t(`roles.${u.role}`) : '—', u.station || '', u.trustScore,
          u.openFlags ? el('span', { class: 'pill bad' }, u.openFlags) : '', u.suspended ? el('span', { class: 'pill bad' }, t('users.suspended')) : t('users.active'), fmtDate(u.createdAt)],
      })),
      (u) => go('user', u.id)),
  );
}

async function userDetail(id) {
  const [{ user: u }, { stations: st }] = await Promise.all([api(`/admin/api/users/${id}`), api('/admin/api/stations')]);
  const suspend = async () => {
    const v = await ask(t('users.suspendTitle'), [
      { name: 'reason', label: t('users.suspendReason'), type: 'textarea', required: true },
      { name: 'removeReports', label: t('users.removeReports'), type: 'checkbox' },
    ], t('users.suspend'), true);
    if (!v) return;
    try {
      await api(`/admin/api/users/${id}/suspend`, { method: 'POST', body: v });
      toast(t('saved'));
      go('user', id);
    } catch (e) { toast(errText(e)); }
  };
  const unsuspend = async () => {
    try {
      await api(`/admin/api/users/${id}/unsuspend`, { method: 'POST' });
      toast(t('saved'));
      go('user', id);
    } catch (e) { toast(errText(e)); }
  };
  const setRole = async () => {
    const active = st.filter((s) => s.active);
    const v = await ask(t('users.roleTitle'), [
      { name: 'role', label: t('users.role'), type: 'select', value: u.role || 'passenger', options: ['passenger', 'driver', 'staff', 'admin'].map((r) => [r, t(`roles.${r}`)]) },
      { name: 'stationId', label: t('users.stationForStaff'), type: 'select', value: u.station?.id || '', options: [['', '—'], ...active.map((s) => [s.id, s.name])] },
    ], t('save'));
    if (!v) return;
    try {
      await api(`/admin/api/users/${id}/role`, { method: 'PUT', body: { role: v.role, stationId: v.stationId || null } });
      toast(t('saved'));
      go('user', id);
    } catch (e) { toast(errText(e)); }
  };
  const C = u.counts;
  main.replaceChildren(
    el('button', { class: 'link', onclick: () => go('users') }, '← ', t('tabs.users')),
    el('h1', {}, u.name || t('users.noName'), ' ', u.suspended ? el('span', { class: 'pill bad' }, t('users.suspended')) : null),
    u.suspended ? el('p', { class: 'notice' }, t('users.suspendedBecause', { date: fmtDate(u.suspendedAt) }), ': ', u.suspendedReason) : null,
    el('dl', {},
      el('dt', {}, t('users.phone')), el('dd', {}, u.phone),
      el('dt', {}, t('users.role')), el('dd', {}, u.role ? t(`roles.${u.role}`) : '—', u.station ? ` · ${u.station.name}` : ''),
      el('dt', {}, t('users.trust')), el('dd', {}, u.trustScore),
      el('dt', {}, t('users.joined')), el('dd', {}, fmtDate(u.createdAt)),
      el('dt', {}, t('users.activity')), el('dd', {}, t('users.counts', C)),
      el('dt', {}, t('reports.flags')), el('dd', {}, C.openFlags ? el('span', { class: 'pill bad' }, C.openFlags) : '0')),
    el('div', { class: 'card', style: 'margin-top:24px' },
      el('div', { class: 'actions', style: 'margin:0' },
        el('button', { class: 'secondary', onclick: setRole }, t('users.changeRole')),
        el('button', { class: 'secondary', onclick: () => { auditFilter = { targetId: id, action: '' }; go('audit'); } }, t('users.history')),
        me && u.id === me.id ? null : u.suspended
          ? el('button', { class: 'primary', onclick: unsuspend }, t('users.unsuspend'))
          : el('button', { class: 'danger', onclick: suspend }, t('users.suspend')))),
    el('p', { class: 'muted' }, t('users.privacy')),
  );
}

// ---------- Handover points (FR-32) ----------

async function stations() {
  const { stations: list } = await api('/admin/api/stations');
  const edit = async (s) => {
    const v = await ask(s ? t('stations.editTitle') : t('stations.addTitle'), [
      { name: 'name', label: t('stations.name'), required: true, value: s?.name },
      { name: 'kind', label: t('stations.kind'), type: 'select', value: s?.kind || 'station', options: ['station', 'partner_shop', 'police_post'].map((k) => [k, t(`stationKind.${k}`)]) },
      { name: 'lat', label: t('stations.lat'), type: 'number', step: 'any', required: true, value: s?.lat },
      { name: 'lng', label: t('stations.lng'), type: 'number', step: 'any', required: true, value: s?.lng },
      { name: 'hours', label: t('stations.hours'), value: s?.hours, },
      { name: 'contact', label: t('stations.contact'), value: s?.contact },
      { name: 'active', label: t('stations.active'), type: 'checkbox', value: s ? s.active : true },
    ], t('save'));
    if (!v) return;
    const body = { ...v, lat: Number(v.lat), lng: Number(v.lng), hours: v.hours || null, contact: v.contact || null };
    try {
      if (s) await api(`/admin/api/stations/${s.id}`, { method: 'PATCH', body });
      else await api('/admin/api/stations', { method: 'POST', body });
      toast(t('saved'));
      go('stations');
    } catch (e) { toast(errText(e)); }
  };
  const osm = (s) => el('a', { href: `https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lng}#map=17/${s.lat}/${s.lng}`, target: '_blank', rel: 'noopener noreferrer' }, t('stations.map'));
  main.replaceChildren(
    el('div', { class: 'row' }, el('h1', { style: 'margin:0;flex:1' }, t('tabs.stations')), el('button', { class: 'primary', onclick: () => edit(null) }, t('stations.add'))),
    el('p', { class: 'muted' }, t('stations.hint')),
    table(
      [t('stations.name'), t('stations.kind'), t('stations.hours'), t('stations.contact'), { label: t('stations.staff'), num: true }, { label: t('stations.items'), num: true }, t('users.state'), ''],
      list.map((s) => ({
        cells: [s.name, t(`stationKind.${s.kind}`), s.hours || '—', s.contact || '—', s.staff, s.items,
          s.active ? t('stations.isActive') : el('span', { class: 'pill bad' }, t('stations.inactive')), osm(s)],
        s,
      })),
      (r) => edit(r.s)),
  );
}

// ---------- Audit log (FR-36) ----------

let auditFilter = { action: '', targetId: '' };

async function audit(before) {
  const f = auditFilter;
  const params = new URLSearchParams({ ...(f.action ? { action: f.action } : {}), ...(f.targetId ? { targetId: f.targetId } : {}), ...(before ? { before } : {}) });
  const { entries, nextBefore } = await api(`/admin/api/audit?${params}`);
  const action = el('input', { type: 'search', value: f.action, placeholder: 'claim. / user.suspended', onkeydown: (e) => { if (e.key === 'Enter') { f.action = e.target.value.trim(); go('audit'); } } });
  const target = el('input', { type: 'search', value: f.targetId, placeholder: 'id', onkeydown: (e) => { if (e.key === 'Enter') { f.targetId = e.target.value.trim(); go('audit'); } } });
  main.replaceChildren(
    el('h1', {}, t('tabs.audit')),
    el('div', { class: 'row' },
      el('label', {}, t('audit.action'), action), el('label', { style: 'flex:1' }, t('audit.target'), target),
      f.action || f.targetId ? el('button', { class: 'secondary', onclick: () => { auditFilter = { action: '', targetId: '' }; go('audit'); } }, t('audit.clear')) : null),
    table(
      [t('reports.date'), t('audit.who'), t('audit.action'), t('audit.target'), t('audit.details')],
      entries.map((a) => ({
        cells: [fmtDate(a.createdAt),
          a.actor ? `${a.actor.name || t('users.noName')}${a.actor.role ? ` (${t(`roles.${a.actor.role}`)})` : ''}` : t('audit.system'),
          a.action, a.targetType ? `${a.targetType} ${a.targetId.slice(0, 8)}…` : '',
          Object.keys(a.meta || {}).length ? JSON.stringify(a.meta) : ''],
      }))),
    nextBefore ? el('button', { class: 'secondary more', onclick: () => go('audit', nextBefore) }, t('audit.older')) : null,
  );
}

// ---------- Start ----------

$('#lang').value = lang;
$('#lang').addEventListener('change', (e) => {
  lang = e.target.value;
  localStorage.setItem('garuka.admin.lang', lang);
  document.documentElement.lang = lang;
  renderThemeSwitch();
  if (me) go(current === 'report' || current === 'user' ? 'dashboard' : current); else renderLogin();
});
$('#logout').addEventListener('click', signOut);
document.documentElement.lang = lang;

// Light / dark switch. theme.js already applied the saved choice before the page drew.
function renderThemeSwitch() {
  const pref = localStorage.getItem('garuka.admin.theme') || 'system';
  $('#theme').setAttribute('aria-label', t('theme.label'));
  $('#theme').replaceChildren(...['system', 'light', 'dark'].map((m) =>
    el('button', {
      type: 'button',
      'aria-pressed': String(pref === m),
      title: t(`theme.${m}`),
      onclick: () => {
        localStorage.setItem('garuka.admin.theme', m);
        applyTheme(m); // from theme.js
        renderThemeSwitch();
      },
    }, icon(m), el('span', {}, t(`theme.${m}`)))));
}
renderThemeSwitch();

(async () => {
  try {
    if (await refresh()) {
      const { user } = await api('/me');
      if (user.role === 'admin') { me = user; return start(); }
    }
  } catch { /* fall through to sign-in */ }
  renderLogin();
})();
