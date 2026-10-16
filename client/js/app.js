/* Life Track client. Vanilla JS, no build step. All user data goes through textContent (never innerHTML). */
const $ = (s, r = document) => r.querySelector(s);
const rand = (a, b) => Math.random() * (b - a) + a;

function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}

async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch('/api/v1' + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error('Cannot reach the server. Check your connection and try again.'), { status: 0 });
  }
  if (res.status === 401 && !path.startsWith('/auth/') && state.user) sessionExpired();
  if (res.ok && method !== 'GET' && !path.startsWith('/auth/')) schedulePanel(); // a write happened, so the desktop side panel is stale
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error?.message || (res.status === 429 ? 'Too many requests. Wait a moment and try again.' : 'Something went wrong. Try again.'));
    err.details = data.error?.details;
    err.status = res.status;
    throw err;
  }
  return data;
}

const METRICS = {
  HEART_RATE: { label: 'Heart rate', unit: 'bpm' },
  BLOOD_PRESSURE: { label: 'Blood pressure', unit: 'mmHg' },
  SPO2: { label: 'Oxygen', unit: '%' },
  TEMPERATURE: { label: 'Temperature', unit: '°C' },
  WEIGHT: { label: 'Weight', unit: 'kg' },
};
const fmt = (r) => (r.metricType === 'BLOOD_PRESSURE' ? `${r.value}/${r.value2}` : String(r.value));
const STATUS_TEXT = { NORMAL: 'Normal', ELEVATED: 'Elevated', CRITICAL: 'Critical' };
const statusBadge = (s) => h('span', { class: `badge-s s-${s}` }, STATUS_TEXT[s] || s);

function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
}

/* ---------- icons (constant strings only) ---------- */
const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10',
  measure: 'M3 12h4l3-8 4 16 3-8h4',
  history: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  reports: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  sos: 'M12 3l10 18H2zM12 10v5M12 18v.1',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name]);
  s.append(p);
  return s;
}

/* ---------- state, theme, navigation ---------- */
const state = { user: null, view: 'home', notice: null };
const NAV = [
  ['home', 'Home'], ['measure', 'Measure'], ['history', 'History'], ['reports', 'Reports'], ['sos', 'SOS'],
];

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('lt_theme', t); } catch { /* storage blocked, fine */ }
}
function toggleTheme() {
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  if (state.view === 'measure') drawScope(); // canvas reads the accent colour
  if (state.view === 'history') render();   // charts bake colours in, so redraw
}
async function logout() {
  try { await api('/auth/logout', { method: 'POST' }); } catch { /* cookie may already be gone */ }
  state.user = null;
  state.view = 'home';
  render();
}
const TITLES = { home: 'Home', measure: 'Measure', history: 'History', reports: 'Reports', sos: 'Emergency alerts' };
function announce(text) {
  const a = $('#announcer');
  a.textContent = '';
  setTimeout(() => { a.textContent = text; }, 60); // clearing first makes screen readers re-read repeated text
}
// After a screen change, move focus to the content so keyboard and screen reader users start at the top of it.
function go(view) {
  state.view = view;
  render();
  announce(`${TITLES[view]} screen`);
  $('#screen').focus({ preventScroll: true });
}
function sessionExpired() {
  state.user = null;
  state.view = 'home';
  state.notice = { text: 'Your session expired. Please log in again.', tone: 'err' };
  render();
}

function renderNav() {
  const tabbar = $('#tabbar'), side = $('#sidebar');
  tabbar.replaceChildren();
  side.replaceChildren();
  if (!state.user) return;
  for (const [id, label] of NAV) {
    const cur = state.view === id ? 'page' : null;
    tabbar.append(h('button', { class: 'tab' + (id === 'sos' ? ' sos' : ''), 'aria-current': cur, onclick: () => go(id) }, icon(id), label));
  }
  side.append(h('div', { class: 'brand' }, 'Life Track'));
  for (const [id, label] of NAV) {
    const cur = state.view === id ? 'page' : null;
    side.append(h('button', { class: 'side-link', 'aria-current': cur, onclick: () => go(id) }, icon(id), label));
  }
  side.append(
    h('div', { class: 'side-sep' }),
    h('button', { class: 'side-link', onclick: toggleTheme }, 'Switch theme'),
    h('button', { class: 'side-link', onclick: logout }, 'Log out')
  );
}

function render() {
  stopMeasure();
  destroyChart();
  stopSos();
  $('#print-root').replaceChildren();
  renderNav();
  const screen = $('#screen');
  screen.replaceChildren();
  if (!state.user) screen.append(authView());
  else {
    const views = {
      home: homeView,
      measure: measureView,
      history: historyView,
      reports: reportsView,
      sos: sosView,
    };
    screen.append(views[state.view]());
  }
  screen.scrollTop = 0;
  renderPanel();
}

const soon = (title, text) => h('div', { class: 'empty' }, h('h2', {}, title), h('p', { class: 'muted' }, text));

function showError(box, err) {
  box.replaceChildren(...(err.details?.length ? err.details.map((d) => h('p', { class: 'err' }, d.message)) : [h('p', { class: 'err' }, err.message)]));
}

/* ---------- auth ---------- */
function field(label, name, type, extra = {}) {
  const id = extra.id || 'f-' + name;
  return h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: id }, label), h('input', { class: 'form-control', name, type, required: true, ...extra, id }));
}

function authView() {
  let mode = 'login';
  const notice = state.notice; state.notice = null;
  const wrap = h('div');
  const draw = () => {
    const errBox = h('div', { 'aria-live': 'polite' });
    const form = h('form', {
      novalidate: false,
      onsubmit: async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        try {
          const { user } = await api(mode === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', body: f });
          state.user = user;
          go('home');
        } catch (err) { showError(errBox, err); }
      },
    },
      mode === 'register' && field('Full name', 'fullName', 'text', { autocomplete: 'name' }),
      field('Email', 'email', 'email', { autocomplete: 'email' }),
      field('Password', 'password', 'password', { autocomplete: mode === 'login' ? 'current-password' : 'new-password', minlength: 8 }),
      errBox,
      h('button', { class: 'btn-lt mt-2', type: 'submit' }, mode === 'login' ? 'Log in' : 'Create account')
    );
    const demoErr = h('div');
    wrap.replaceChildren(
      h('div', { style: 'padding-top:6vh' }),
      h('h1', {}, 'Life Track'),
      h('p', { class: 'muted mb-4' }, 'Log your vitals and keep them ready for your doctor.'),
      notice ? h('p', { class: `${notice.tone === 'ok' ? 'ok-note' : 'err'} mb-3`, role: 'status' }, notice.text) : '', // '' not null: the browser's replaceChildren() would print "null"
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Log in or sign up' },
        h('button', { type: 'button', 'aria-pressed': String(mode === 'login'), onclick: () => { mode = 'login'; draw(); } }, 'Log in'),
        h('button', { type: 'button', 'aria-pressed': String(mode === 'register'), onclick: () => { mode = 'register'; draw(); } }, 'Sign up')),
      form,
      h('div', { class: 'side-sep', style: 'height:1px;background:var(--line);margin:20px 0' }),
      h('button', { class: 'btn-soft', onclick: async () => {
        try { state.user = (await api('/auth/demo', { method: 'POST' })).user; go('home'); } catch (err) { showError(demoErr, err); }
      } }, 'Try the demo'),
      demoErr,
      h('p', { class: 'fine' }, 'The demo comes with 30 days of sample readings.')
    );
  };
  draw();
  return wrap;
}

/* ---------- home ---------- */
// "You haven't logged anything today": only for people who already track, once a day, and dismissible.
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked, fine */ } };
function showReminder(box, latest) {
  const readings = Object.values(latest).filter(Boolean);
  const today = ymd(new Date());
  const key = `lt_reminder_off_${state.user.id}`;
  if (!readings.length || readings.some((r) => ymd(new Date(r.recordedAt)) === today) || lsGet(key) === today) return;
  box.replaceChildren(h('section', { class: 'reminder', 'aria-label': 'Reminder' },
    h('div', {}, h('b', {}, "You haven't logged a reading today"), h('p', { class: 'muted mb-0' }, 'A quick reading keeps your trends and reports accurate.')),
    h('div', { class: 'reminder-actions' },
      h('button', { class: 'btn-lt', type: 'button', onclick: () => go('measure') }, 'Measure now'),
      h('button', { class: 'link-btn', type: 'button', onclick: () => { lsSet(key, today); box.replaceChildren(); } }, 'Not today'))));
}

function homeView() {
  const first = (state.user.profile?.fullName || 'there').split(' ')[0];
  const hero = h('div', { class: 'hero' }, h('p', { class: 'mb-1', style: 'opacity:.92' }, 'Heart rate'), h('div', { class: 'big' }, '--'));
  const tiles = h('div', { class: 'tiles', 'aria-busy': 'true' }, [0, 1, 2, 3].map(() => h('div', { class: 'tile' }, h('div', { class: 'skeleton', style: 'height:12px;width:60%' }), h('div', { class: 'skeleton', style: 'height:22px;width:45%;margin-top:10px' }))));
  const reminder = h('div');
  const root = h('div', {},
    h('div', { class: 'head' },
      h('div', {}, h('p', { class: 'muted mb-1' }, 'Welcome back'), h('h1', {}, `Hi, ${first}`)),
      h('div', { class: 'd-flex gap-2' }, h('button', { class: 'icon-btn', 'aria-label': 'Switch between light and dark theme', onclick: toggleTheme }, 'Theme'), h('button', { class: 'icon-btn', onclick: logout }, 'Log out'))),
    state.user.isDemo && h('p', { class: 'muted' }, 'Demo account: sample data, cleared after a day.'),
    reminder, hero, tiles);

  api('/readings/latest').then(({ latest }) => {
    tiles.replaceChildren(); tiles.removeAttribute('aria-busy');
    showReminder(reminder, latest);
    const hr = latest.HEART_RATE;
    hero.replaceChildren(
      h('p', { class: 'mb-1', style: 'opacity:.92' }, 'Heart rate'),
      h('div', {}, h('span', { class: 'big' }, hr ? fmt(hr) : '--'), h('span', { class: 'unit' }, 'bpm')),
      hr && h('div', { class: 'mt-2 d-flex align-items-center gap-2' }, statusBadge(hr.status), h('span', { style: 'opacity:.92;font-size:.82rem' }, ago(hr.recordedAt))),
      h('button', { class: 'btn-soft', onclick: () => go('measure') }, hr ? 'Measure now' : 'Take your first reading'));
    for (const t of ['BLOOD_PRESSURE', 'SPO2', 'TEMPERATURE', 'WEIGHT']) {
      const r = latest[t];
      tiles.append(h('div', { class: 'tile' },
        h('span', { class: 'muted' }, METRICS[t].label),
        h('b', {}, r ? `${fmt(r)} ` : '--', r && h('span', { class: 'muted', style: 'font-weight:500;font-size:.75rem' }, METRICS[t].unit)),
        r && statusBadge(r.status)));
    }
  }).catch((e) => {
    tiles.replaceChildren(); tiles.removeAttribute('aria-busy');
    hero.replaceChildren(h('p', { class: 'mb-2' }, e.message), h('button', { class: 'btn-soft', onclick: () => go('home') }, 'Try again'));
  });
  return root;
}

/* ---------- measure: live waveform + manual entry ---------- */
const SPEED = 110, DURATION = 12000;
let run = null;       // { raf } while a simulated measurement is running
let scope = null;     // { canvas, bpm, active } shared with the draw loop

function stopMeasure() { if (run) cancelAnimationFrame(run.raf); run = null; scope = null; }

const g = (x, m, s) => Math.exp(-((x - m) ** 2) / (2 * s * s));
// one heartbeat, p = 0..1: P wave, QRS spike, T wave
const beat = (p) => 0.12 * g(p, 0.18, 0.03) - 0.14 * g(p, 0.285, 0.008) + g(p, 0.30, 0.01) - 0.22 * g(p, 0.318, 0.01) + 0.26 * g(p, 0.56, 0.05);

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function drawScope(now = performance.now()) {
  if (!scope) return;
  const { canvas } = scope, dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
  const ctx = canvas.getContext('2d'), still = reducedMotion();
  const css = getComputedStyle(document.documentElement);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = css.getPropertyValue('--line').trim();
  ctx.lineWidth = 1;
  for (let y = 0.2 * H; y < H; y += 0.2 * H) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.strokeStyle = css.getPropertyValue('--accent').trim();
  ctx.lineWidth = 2.6; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  for (let x = 0; x <= W; x += 2) {
    const t = (still ? 0 : now / 1000) - (W - x) / SPEED; // reduced motion: a frozen trace instead of a scrolling one
    const y = scope.active ? beat((((t * scope.bpm) / 60) % 1 + 1) % 1) : 0;
    const py = H * 0.65 - y * H * 0.55;
    x === 0 ? ctx.moveTo(x, py) : ctx.lineTo(x, py);
  }
  ctx.stroke();
}

function simulate(type, lastWeight) {
  const r = (a, b, d = 0) => Number(rand(a, b).toFixed(d));
  return {
    HEART_RATE: () => ({ value: r(62, 94) }),
    BLOOD_PRESSURE: () => ({ value: r(108, 136), value2: r(68, 86) }),
    SPO2: () => ({ value: r(95, 99) }),
    TEMPERATURE: () => ({ value: r(36.3, 37.2, 1) }),
  }[type]();
}

function measureView() {
  let metric = 'HEART_RATE', mode = 'sensor', busy = false;
  const root = h('div');
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Choose a metric' });
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Live pulse waveform' });
  const readoutNum = h('b', {}, '--'), readoutUnit = h('span', { class: 'muted' }, 'bpm');
  const bar = h('i'), status = h('p', { class: 'muted text-center mb-0 mt-2', 'aria-live': 'polite' }, 'Ready when you are');
  const controls = h('div'), result = h('div', { 'aria-live': 'polite' });
  scope = { canvas, bpm: 72, active: false };

  const frame = (now) => { drawScope(now); if (scope) (run = run || {}).raf = requestAnimationFrame(frame); };
  run = { raf: 0 };
  setTimeout(() => { if (scope && scope.canvas === canvas) run.raf = requestAnimationFrame(frame); }, 0);

  function drawChips() {
    chips.replaceChildren(...Object.entries(METRICS).map(([id, m]) =>
      h('button', { class: 'chip', type: 'button', disabled: busy, 'aria-pressed': String(id === metric), onclick: () => {
        metric = id; if (id === 'WEIGHT') mode = 'manual'; result.replaceChildren(); resetReadout(); drawChips(); drawControls();
      } }, m.label)));
  }
  function resetReadout() { readoutNum.textContent = '--'; readoutUnit.textContent = METRICS[metric].unit; bar.style.width = '0'; status.textContent = 'Ready when you are'; }

  async function save(payload) {
    const { reading } = await api('/readings', { method: 'POST', body: payload });
    result.replaceChildren(h('div', { class: 'lt-card' },
      h('div', { class: 'd-flex justify-content-between align-items-center' }, h('h2', {}, `${fmt(reading)} ${reading.unit}`), statusBadge(reading.status)),
      h('p', { class: 'muted mt-2 mb-0' }, `${METRICS[reading.metricType].label} saved.`),
      reading.status === 'CRITICAL' && h('div', { class: 'mt-3' },
        h('p', { class: 'err' }, 'This reading looks unusual. If you feel unwell, contact your doctor or emergency services.'),
        h('button', { class: 'btn-soft', onclick: () => go('sos') }, 'Open emergency alerts'))));
  }

  function startSim() {
    busy = true; result.replaceChildren(); drawChips(); drawControls();
    const final = simulate(metric), t0 = performance.now();
    scope.active = true; scope.bpm = metric === 'HEART_RATE' ? final.value : rand(68, 80);
    readoutUnit.textContent = METRICS[metric].unit;
    const tick = () => {
      if (!scope || scope.canvas !== canvas) return;
      const p = Math.min(1, (performance.now() - t0) / DURATION);
      bar.style.width = `${p * 100}%`;
      status.textContent = p < 1 ? 'Hold still, reading in progress' : 'Saving';
      readoutNum.textContent = p < 0.2 ? '--' : metric === 'HEART_RATE' ? String(Math.round(final.value + Math.sin(p * 40) * 2)) : '...';
      if (p < 1) return setTimeout(tick, 120);
      scope.active = false; busy = false;
      readoutNum.textContent = metric === 'BLOOD_PRESSURE' ? `${final.value}/${final.value2}` : String(final.value);
      save({ metricType: metric, ...final, source: 'SIMULATED' })
        .then(() => { status.textContent = 'Done'; })
        .catch((e) => { status.textContent = ''; showError(result, e); })
        .finally(() => { drawChips(); drawControls(); });
    };
    tick();
  }

  function drawControls() {
    const manualOnly = metric === 'WEIGHT';
    const modeSeg = manualOnly ? h('p', { class: 'muted' }, 'Weight is entered by hand.') : h('div', { class: 'seg', role: 'group', 'aria-label': 'Input method' },
      h('button', { type: 'button', disabled: busy, 'aria-pressed': String(mode === 'sensor'), onclick: () => { mode = 'sensor'; drawControls(); } }, 'Measure'),
      h('button', { type: 'button', disabled: busy, 'aria-pressed': String(mode === 'manual'), onclick: () => { mode = 'manual'; drawControls(); } }, 'Enter manually'));
    if (mode === 'sensor' && !manualOnly) {
      controls.replaceChildren(modeSeg, h('button', { class: 'btn-lt', disabled: busy, onclick: startSim }, busy ? 'Measuring...' : 'Start measuring'),
        h('p', { class: 'fine' }, 'Simulated sensor for demo purposes. Not a medical device.'));
      return;
    }
    const isBP = metric === 'BLOOD_PRESSURE', errBox = h('div');
    controls.replaceChildren(modeSeg, h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const f = new FormData(e.target), value = Number(f.get('value')), value2 = f.get('value2') ? Number(f.get('value2')) : undefined;
      errBox.replaceChildren();
      try { await save({ metricType: metric, value, ...(isBP ? { value2 } : {}), source: 'MANUAL' }); e.target.reset(); } catch (err) { showError(errBox, err); }
    } },
      field(isBP ? 'Systolic (upper)' : `${METRICS[metric].label} (${METRICS[metric].unit})`, 'value', 'number', { step: 'any', inputmode: 'decimal' }),
      isBP && field('Diastolic (lower)', 'value2', 'number', { step: 'any', inputmode: 'decimal' }),
      errBox, h('button', { class: 'btn-lt', type: 'submit' }, 'Save reading')));
  }

  root.append(
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Measure'), h('p', { class: 'muted mb-0' }, 'Take a reading or log one by hand'))),
    chips,
    h('div', { class: 'scope' }, canvas, h('div', { class: 'readout' }, readoutNum, readoutUnit), h('div', { class: 'bar' }, bar), status, reducedMotion() && h('p', { class: 'fine' }, 'Your device asks for less motion, so the pulse trace is shown still.')),
    controls, result);
  drawChips(); drawControls();
  return root;
}

/* ---------- history: trends + log ---------- */
const hist = { tab: 'trends', metric: 'HEART_RATE', range: 'week', from: '', to: '', log: { metric: '', status: '', from: '', to: '', trash: false } };
let chart = null;
function destroyChart() { if (chart) { chart.destroy(); chart = null; } }
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function historyView() {
  const root = h('div');
  const draw = () => {
    destroyChart();
    const tabBtn = (id, label) => h('button', { type: 'button', 'aria-pressed': String(hist.tab === id), onclick: () => { hist.tab = id; draw(); } }, label);
    root.replaceChildren(
      h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'History'), h('p', { class: 'muted mb-0' }, 'Trends and every reading you have logged'))),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'History view' }, tabBtn('trends', 'Trends'), tabBtn('log', 'Log')),
      hist.tab === 'trends' ? trendsPane() : logPane());
  };
  draw();
  return root;
}

function trendsPane() {
  const pane = h('div');
  const build = () => {
    destroyChart();
    const custom = Boolean(hist.from && hist.to);
    const kpiBox = h('div', { class: 'kpis', 'aria-busy': 'true' }, [0, 1, 2, 3].map(() => h('div', { class: 'kpi' }, h('div', { class: 'skeleton', style: 'height:12px;width:50%' }), h('div', { class: 'skeleton', style: 'height:20px;width:70%;margin-top:8px' }))));
    const canvas = h('canvas', { role: 'img', 'aria-label': `${METRICS[hist.metric].label} trend chart` });
    const msg = h('p', { class: 'muted text-center', 'aria-live': 'polite' }, 'Loading...');
    const fromIn = h('input', { type: 'date', class: 'form-control', 'aria-label': 'From date', value: hist.from });
    const toIn = h('input', { type: 'date', class: 'form-control', 'aria-label': 'To date', value: hist.to });
    const rangeBtn = (id, label) => h('button', { type: 'button', 'aria-pressed': String(!custom && hist.range === id), onclick: () => { hist.range = id; hist.from = hist.to = ''; build(); } }, label);

    pane.replaceChildren(
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Choose a metric' }, Object.entries(METRICS).map(([id, m]) =>
        h('button', { class: 'chip', type: 'button', 'aria-pressed': String(id === hist.metric), onclick: () => { hist.metric = id; build(); } }, m.label))),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Time range' }, rangeBtn('day', 'Day'), rangeBtn('week', 'Week'), rangeBtn('month', 'Month')),
      h('div', { class: 'desk-only mb-3' }, h('div', { class: 'flex-fill' }, fromIn), h('div', { class: 'flex-fill' }, toIn),
        h('button', { class: 'icon-btn', type: 'button', onclick: () => {
          if (!fromIn.value || !toIn.value) { msg.textContent = 'Pick both dates'; return; }
          hist.from = fromIn.value; hist.to = toIn.value; build();
        } }, 'Apply')),
      kpiBox, h('div', { class: 'lt-card' }, h('div', { class: 'chart-box' }, canvas)), msg);

    const qs = new URLSearchParams({ metric: hist.metric, tz: String(new Date().getTimezoneOffset()), ...(custom ? { from: hist.from, to: hist.to } : { range: hist.range }) });
    api('/readings/stats?' + qs).then((d) => {
      if (!canvas.isConnected) return; // user moved on before the response arrived
      kpiBox.removeAttribute('aria-busy');
      renderKpis(kpiBox, d);
      if (d.kpis.count) {
        const k = d.kpis, bp = d.metric === 'BLOOD_PRESSURE';
        canvas.setAttribute('aria-label', `${METRICS[d.metric].label} trend chart. ${k.count} readings, average ${bp ? `${k.avg} over ${k.avg2}` : k.avg} ${METRICS[d.metric].unit}, ${k.flagged} flagged, trend ${{ up: 'rising', down: 'falling', flat: 'steady' }[k.trend]}.`);
      }
      msg.textContent = d.kpis.count ? '' : 'No readings in this range yet. Take one on the Measure tab.';
      if (d.kpis.count) drawChart(canvas, d);
    }).catch((e) => { kpiBox.replaceChildren(); kpiBox.removeAttribute('aria-busy'); msg.textContent = e.message; });
  };
  build();
  return pane;
}

function renderKpis(box, d) {
  const k = d.kpis, unit = METRICS[d.metric].unit, isBP = d.metric === 'BLOOD_PRESSURE';
  if (!k.count) return box.replaceChildren();
  const kpi = (label, value, u, extra) => h('div', { class: 'kpi' }, h('span', { class: 'muted' }, label),
    h('b', {}, value, ' ', h('span', { class: 'muted', style: 'font-size:.75rem;font-weight:500' }, u)), extra);
  box.replaceChildren(
    kpi('Latest', fmt({ metricType: d.metric, value: k.latest.value, value2: k.latest.value2 }), unit, statusBadge(k.latest.status)),
    kpi('Average', isBP ? `${k.avg}/${k.avg2}` : String(k.avg), unit, h('span', { class: 'muted' }, { up: 'Rising', down: 'Falling', flat: 'Steady' }[k.trend])),
    kpi(isBP ? 'Systolic range' : 'Range', `${k.min} to ${k.max}`, unit),
    kpi('Flagged', String(k.flagged), `of ${k.count}`));
}

function drawChart(canvas, d) {
  if (typeof Chart === 'undefined') {
    canvas.replaceWith(h('p', { class: 'muted' }, 'The chart library did not load. Check your internet connection and refresh.'));
    return;
  }
  const css = getComputedStyle(document.documentElement), c = (n) => css.getPropertyValue(n).trim();
  const accent = c('--accent'), muted = c('--muted'), line = c('--line');
  const grad = canvas.getContext('2d').createLinearGradient(0, 0, 0, 230);
  grad.addColorStop(0, accent + '55'); grad.addColorStop(1, accent + '00');

  const raw = d.mode === 'raw', isBP = d.metric === 'BLOOD_PRESSURE', P = d.points;
  const labels = P.map((p) => raw ? new Date(p.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : new Date(p.date + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' }));
  const statusColor = { CRITICAL: c('--crit'), ELEVATED: c('--warn') };
  const base = { tension: 0.4, borderWidth: 3, pointRadius: raw ? 4 : 3, pointHoverRadius: 6 };

  const datasets = [{ ...base, label: isBP ? 'Systolic' : METRICS[d.metric].label, data: P.map((p) => raw ? p.v : p.avg),
    borderColor: accent, backgroundColor: grad, fill: !isBP,
    pointBackgroundColor: P.map((p) => (raw && statusColor[p.status]) || accent) }];
  if (isBP) datasets.push({ ...base, label: 'Diastolic', data: P.map((p) => raw ? p.v2 : p.avg2), borderColor: c('--muted'), pointBackgroundColor: c('--muted') });

  chart = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, ...(reducedMotion() && { animation: false }),
      plugins: {
        legend: { display: isBP, labels: { color: muted, usePointStyle: true } },
        tooltip: { callbacks: { afterLabel: (ctx) => (!raw && !isBP && P[ctx.dataIndex] ? `Range ${P[ctx.dataIndex].min} to ${P[ctx.dataIndex].max}, ${P[ctx.dataIndex].n} readings` : '') } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: muted, maxTicksLimit: 6, maxRotation: 0 } },
        y: { grid: { color: line }, border: { display: false }, ticks: { color: muted }, title: { display: true, text: METRICS[d.metric].unit, color: muted } },
      },
    },
  });
}

function logPane() {
  const f = hist.log, pane = h('div');
  const build = () => {
    let page = 1;
    const list = h('div'), count = h('p', { class: 'muted', 'aria-live': 'polite' });
    const more = h('button', { class: 'btn-soft mb-3', type: 'button', onclick: () => load(false) }, 'Load more');
    more.hidden = true;
    const qs = (extra = {}) => new URLSearchParams({ ...(f.metric && { metric: f.metric }), ...(f.status && { status: f.status }), ...(f.from && { from: f.from }), ...(f.to && { to: f.to }), ...extra });

    async function load(reset) {
      if (reset) { page = 1; list.replaceChildren(...[0, 1, 2].map(() => h('div', { class: 'row-r' }, h('div', { class: 'skeleton', style: 'height:16px;width:40%' }), h('div', { class: 'skeleton', style: 'height:12px;width:65%;margin-top:10px' })))); }
      try {
        const d = await api('/readings?' + qs({ page, pageSize: 20, ...(f.trash && { deleted: 1 }) }));
        if (reset) list.replaceChildren();
        d.readings.forEach((r) => list.append(rowEl(r)));
        count.textContent = d.total ? `Showing ${Math.min(page * 20, d.total)} of ${d.total}` : (f.trash ? 'Nothing deleted recently.' : 'No readings match these filters.');
        more.hidden = page * 20 >= d.total;
        page += 1;
      } catch (e) { if (reset) list.replaceChildren(); count.textContent = e.message; }
    }

    function rowEl(r) {
      const row = h('div', { class: 'row-r' });
      const show = () => row.replaceChildren(
        h('div', { class: 'top' },
          h('div', {}, h('b', {}, `${fmt(r)} `, h('span', { class: 'muted', style: 'font-weight:500;font-size:.8rem' }, r.unit)), h('div', { class: 'muted' }, METRICS[r.metricType].label)),
          statusBadge(r.status)),
        h('div', { class: 'muted mt-1' }, when(r.recordedAt), r.source === 'SIMULATED' && ' (simulated)'),
        r.note && h('div', { class: 'mt-1' }, r.note),
        h('div', { class: 'acts' }, f.trash
          ? h('button', { class: 'link-btn', onclick: restore }, 'Restore')
          : [h('button', { class: 'link-btn', onclick: edit }, 'Edit'), h('button', { class: 'link-btn danger', onclick: del }, 'Delete')]));

      const restore = async () => {
        try { await api(`/readings/${r.id}/restore`, { method: 'POST' }); row.remove(); } catch (e) { count.textContent = e.message; }
      };
      const del = async () => {
        try {
          await api(`/readings/${r.id}`, { method: 'DELETE' });
          row.replaceChildren(h('div', { class: 'd-flex justify-content-between align-items-center' }, h('span', { class: 'muted' }, 'Reading deleted.'),
            h('button', { class: 'link-btn', onclick: async () => { try { await api(`/readings/${r.id}/restore`, { method: 'POST' }); show(); } catch (e) { count.textContent = e.message; } } }, 'Undo')));
        } catch (e) { count.textContent = e.message; }
      };
      const edit = () => {
        const isBP = r.metricType === 'BLOOD_PRESSURE', err = h('div');
        row.replaceChildren(h('form', { onsubmit: async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target), body = { value: Number(fd.get('value')), note: fd.get('note') || null };
          if (isBP) body.value2 = Number(fd.get('value2'));
          try { r = (await api(`/readings/${r.id}`, { method: 'PATCH', body })).reading; show(); } catch (er) { showError(err, er); }
        } },
          field(isBP ? 'Systolic (upper)' : `${METRICS[r.metricType].label} (${r.unit})`, 'value', 'number', { step: 'any', value: r.value, id: `ev-${r.id}` }),
          isBP && field('Diastolic (lower)', 'value2', 'number', { step: 'any', value: r.value2, id: `ev2-${r.id}` }),
          h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: `en-${r.id}` }, 'Note'), h('input', { class: 'form-control', id: `en-${r.id}`, name: 'note', maxlength: 300, value: r.note || '' })),
          err,
          h('div', { class: 'd-flex gap-2' }, h('button', { class: 'btn-lt', type: 'submit' }, 'Save changes'), h('button', { class: 'btn-soft', type: 'button', onclick: show }, 'Cancel'))));
      };
      show();
      return row;
    }

    const sel = (label, key, opts) => h('div', {}, h('label', { class: 'form-label', for: 'lf-' + key }, label),
      h('select', { class: 'form-select', id: 'lf-' + key, onchange: (e) => { f[key] = e.target.value; load(true); } },
        opts.map(([v, t]) => h('option', { value: v, selected: f[key] === v }, t))));
    const dateIn = (label, key) => h('div', {}, h('label', { class: 'form-label', for: 'lf-' + key }, label),
      h('input', { class: 'form-control', type: 'date', id: 'lf-' + key, value: f[key], onchange: (e) => { f[key] = e.target.value; load(true); } }));
    const exportLink = (format, label) => {
      const a = h('a', { class: 'btn-soft', href: '/api/v1/readings/export?' + qs({ format }), download: '' }, label);
      a.addEventListener('click', () => { a.href = '/api/v1/readings/export?' + qs({ format }); }); // pick up the current filters
      return a;
    };

    pane.replaceChildren(
      h('div', { class: 'filters' },
        sel('Metric', 'metric', [['', 'All metrics'], ...Object.entries(METRICS).map(([id, m]) => [id, m.label])]),
        sel('Status', 'status', [['', 'Any status'], ['NORMAL', 'Normal'], ['ELEVATED', 'Elevated'], ['CRITICAL', 'Critical']]),
        dateIn('From', 'from'), dateIn('To', 'to')),
      h('div', { class: 'exports' }, exportLink('csv', 'Export CSV'), exportLink('json', 'Export JSON')),
      h('div', { class: 'd-flex justify-content-between align-items-center mb-2' }, count,
        h('button', { class: 'link-btn', type: 'button', onclick: () => { f.trash = !f.trash; build(); } }, f.trash ? 'Back to readings' : 'Recently deleted')),
      list, more);
    load(true);
  };
  build();
  return pane;
}

/* ---------- SOS: contacts, hold-to-alert, simulated outbox ---------- */
const HOLD_MS = 3000, COUNTDOWN_S = 10;
let sosCleanup = null;
function stopSos() { if (sosCleanup) sosCleanup(); sosCleanup = null; }
function svgEl(tag, attrs) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function sosView() {
  let contacts = [], max = 5, holdRaf = 0, tick = 0, overlay = null;
  const R = 74, C = 2 * Math.PI * R;
  const msg = h('div', { 'aria-live': 'polite' }), contactsBox = h('div'), outbox = h('div');
  const track = svgEl('circle', { cx: 80, cy: 80, r: R, fill: 'none', 'stroke-width': 6 });
  const prog = svgEl('circle', { cx: 80, cy: 80, r: R, fill: 'none', 'stroke-width': 6, 'stroke-linecap': 'round', 'stroke-dasharray': C, 'stroke-dashoffset': C });
  track.style.stroke = 'var(--crit-bg)'; prog.style.stroke = 'var(--crit)';
  const ring = svgEl('svg', { viewBox: '0 0 160 160', class: 'sos-ring', 'aria-hidden': 'true' });
  ring.append(track, prog);
  const idle = 'Press and hold for 3 seconds';
  const label = h('p', { class: 'muted mt-3 mb-0' }, idle);
  const btn = h('button', { class: 'sos-btn', type: 'button', 'aria-label': 'Emergency alert. Press and hold for 3 seconds.' }, ring, 'SOS');

  const endHold = () => { cancelAnimationFrame(holdRaf); holdRaf = 0; prog.setAttribute('stroke-dashoffset', C); label.textContent = idle; };
  function close() { clearInterval(tick); tick = 0; if (overlay) overlay.remove(); overlay = null; }

  const startHold = () => {
    if (holdRaf || overlay) return;
    if (!contacts.length) { showError(msg, new Error('Add at least one emergency contact below first.')); return; }
    msg.replaceChildren();
    label.textContent = 'Keep holding...';
    const t0 = performance.now();
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / HOLD_MS);
      prog.setAttribute('stroke-dashoffset', C * (1 - p));
      if (p >= 1) { endHold(); countdown(); } else holdRaf = requestAnimationFrame(step);
    };
    holdRaf = requestAnimationFrame(step);
  };
  btn.addEventListener('pointerdown', startHold);
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, endHold);
  btn.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); startHold(); } });
  btn.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') endHold(); });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());

  function countdown() {
    let left = COUNTDOWN_S;
    const num = h('div', { class: 'count', 'aria-hidden': 'true' }, String(left));
    const cancel = h('button', { class: 'btn-cancel', type: 'button', onclick: () => {
      close(); btn.focus();
      msg.replaceChildren(h('p', { class: 'muted text-center' }, 'Alert cancelled. Nothing was sent.'));
    } }, 'Cancel');
    overlay = h('div', { class: 'overlay', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Sending emergency alert' },
      h('h2', {}, 'Sending alert'), num,
      h('p', {}, `Your ${contacts.length} contact${contacts.length > 1 ? 's' : ''} will be alerted when the timer ends. Press cancel to stop it.`), cancel);
    const spoken = h('p', { class: 'visually-hidden', 'aria-live': 'assertive' });
    overlay.append(spoken);
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') { e.preventDefault(); cancel.focus(); }   // keep focus inside the dialog
      if (e.key === 'Escape') cancel.click();
    });
    $('.phone').append(overlay);
    cancel.focus();
    tick = setInterval(() => { left -= 1; num.textContent = String(left); if (left === 5) spoken.textContent = 'Alert will be sent in 5 seconds. Press cancel to stop it.'; if (left <= 0) { close(); send(); } }, 1000);
  }

  async function send() {
    msg.replaceChildren(h('p', { class: 'muted text-center' }, 'Sending...'));
    const pos = await new Promise((res) => {
      if (!navigator.geolocation) return res(null);
      navigator.geolocation.getCurrentPosition(
        (p) => res({ latitude: Number(p.coords.latitude.toFixed(5)), longitude: Number(p.coords.longitude.toFixed(5)) }), () => res(null), { timeout: 4000 });
    });
    try {
      const { alert } = await api('/alerts/sos', { method: 'POST', body: pos || {} });
      msg.replaceChildren(h('div', { class: 'lt-card' }, h('h2', {}, 'Alert sent (simulated)'),
        h('p', { class: 'muted mb-0' }, `To ${alert.recipients.map((r) => r.name).join(', ')}. The message is in the list below.`)));
      loadOutbox();
    } catch (e) { showError(msg, e); }
  }

  async function loadOutbox() {
    try {
      const { alerts } = await api('/alerts');
      outbox.replaceChildren(...(alerts.length ? alerts.map((a) => h('div', { class: 'lt-card' },
        h('div', { class: 'd-flex justify-content-between align-items-center mb-2' }, h('b', {}, when(a.createdAt)), h('span', { class: 'badge-s s-ELEVATED' }, 'Simulated')),
        h('p', { class: 'muted mb-2' }, 'To: ' + a.recipients.map((r) => `${r.name} (${r.phone})`).join(', ')),
        h('p', { class: 'mb-0', style: 'white-space:pre-wrap;font-size:.85rem' }, a.message))) : [h('p', { class: 'muted' }, 'No alerts sent yet.')]));
    } catch (e) { showError(outbox, e); }
  }

  async function loadContacts() {
    try { const d = await api('/contacts'); contacts = d.contacts; max = d.max; drawContacts(); } catch (e) { showError(contactsBox, e); }
  }

  function drawContacts(editing = null, adding = false) {
    contactsBox.replaceChildren(...[
      ...contacts.map((c) => (c.id === editing ? contactForm(c) : contactRow(c))),
      adding ? contactForm(null) : contacts.length < max && h('button', { class: 'btn-soft mb-3', type: 'button', onclick: () => drawContacts(null, true) }, 'Add a contact'),
      !contacts.length && !adding && h('p', { class: 'muted' }, 'No contacts yet. Add someone who should be alerted.'),
    ].filter(Boolean));
  }

  function contactRow(c) {
    const row = h('div', { class: 'row-r' });
    const show = () => row.replaceChildren(
      h('div', { class: 'top' }, h('div', {}, h('b', {}, c.name), h('div', { class: 'muted' }, [c.relationship, c.phone].filter(Boolean).join(', '))), h('span', { class: 'muted' }, `Priority ${c.priority}`)),
      c.email && h('div', { class: 'muted' }, c.email),
      h('div', { class: 'acts' }, h('button', { class: 'link-btn', onclick: () => drawContacts(c.id) }, 'Edit'), h('button', { class: 'link-btn danger', onclick: ask }, 'Remove')));
    const ask = () => row.replaceChildren(h('p', { class: 'mb-2' }, `Remove ${c.name}?`), h('div', { class: 'acts' },
      h('button', { class: 'link-btn danger', onclick: async () => { try { await api(`/contacts/${c.id}`, { method: 'DELETE' }); loadContacts(); } catch (e) { showError(row, e); } } }, 'Yes, remove'),
      h('button', { class: 'link-btn', onclick: show }, 'Keep')));
    show();
    return row;
  }

  function contactForm(c) {
    const err = h('div'), k = c ? c.id : 'new';
    return h('form', { class: 'lt-card', onsubmit: async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const body = { name: f.name, relationship: f.relationship, phone: f.phone, email: f.email, priority: Number(f.priority) };
      try { await api(c ? `/contacts/${c.id}` : '/contacts', { method: c ? 'PUT' : 'POST', body }); await loadContacts(); } catch (er) { showError(err, er); }
    } },
      field('Name', 'name', 'text', { value: c?.name || '', id: `cn-${k}` }),
      field('Relationship', 'relationship', 'text', { required: false, value: c?.relationship || '', id: `cr-${k}` }),
      field('Phone', 'phone', 'tel', { value: c?.phone || '', placeholder: '+234...', id: `cp-${k}` }),
      field('Email (optional)', 'email', 'email', { required: false, value: c?.email || '', id: `ce-${k}` }),
      field('Priority (1 is alerted first)', 'priority', 'number', { min: 1, max: 5, value: c?.priority ?? 1, id: `cq-${k}` }),
      err, h('div', { class: 'd-flex gap-2' }, h('button', { class: 'btn-lt', type: 'submit' }, 'Save contact'), h('button', { class: 'btn-soft', type: 'button', onclick: () => drawContacts() }, 'Cancel')));
  }

  sosCleanup = () => { cancelAnimationFrame(holdRaf); clearInterval(tick); if (overlay) overlay.remove(); };
  loadContacts(); loadOutbox();
  return h('div', {},
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Emergency'), h('p', { class: 'muted mb-0' }, 'In a real emergency, call for help first.'))),
    h('a', { class: 'call-btn', href: 'tel:112', 'aria-label': 'Call emergency services on 112' }, 'Call emergency services (112)'),
    h('p', { class: 'fine text-center' }, '112 is the emergency number in Nigeria and across Europe. Elsewhere, dial your local number. The SOS button below only alerts your saved contacts, and it is simulated.'),
    h('div', { class: 'sos-wrap' }, btn, label), msg,
    h('h2', { class: 'mb-2' }, 'Emergency contacts'), contactsBox,
    h('h2', { class: 'mt-3 mb-1' }, 'Sent alerts'), h('p', { class: 'muted' }, 'Simulated: messages show up here and are never actually sent.'), outbox);
}

/* ---------- reports ---------- */
const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const dateOnly = (s) => new Date(s.slice(0, 10) + 'T00:00:00').toLocaleDateString([], { dateStyle: 'medium' });
const TREND = { up: 'Rising', down: 'Falling', flat: 'Steady' };

function reportSheet(s) {
  const p = s.patient;
  const row = (k, v) => h('tr', {}, h('th', { scope: 'row' }, k), h('td', {}, v ?? 'Not provided'));
  const table = (head, rows) => h('div', { style: 'overflow-x:auto' }, h('table', { class: 'rep-table' },
    h('thead', {}, h('tr', {}, head.map((x) => h('th', { scope: 'col' }, x)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))))));
  const metricRow = (m) => !m.count ? [m.label, '0', '-', '-', '-', '-', '-'] : [
    m.label, String(m.count), `${m.avg2 != null ? `${m.avg}/${m.avg2}` : m.avg} ${m.unit}`, `${m.min} to ${m.max}`,
    `${fmt({ metricType: m.metric, value: m.latest.value, value2: m.latest.value2 })} ${m.unit}`, String(m.flagged), TREND[m.trend]];
  return h('article', { class: 'report-sheet' },
    h('h1', {}, 'Life Track health summary'),
    h('p', { class: 'rep-meta' }, `Period ${dateOnly(s.period.from)} to ${dateOnly(s.period.to)}. Generated ${when(s.generatedAt)}.`),
    h('h2', {}, 'Patient'),
    h('table', { class: 'rep-table' }, h('tbody', {}, row('Name', p.fullName), row('Age', p.age != null ? `${p.age} years` : null), row('Sex', p.sex),
      row('Height', p.heightCm != null ? `${p.heightCm} cm` : null), row('Weight', p.weightKg != null ? `${p.weightKg} kg` : null),
      row('Blood group', p.bloodGroup), row('Allergies', p.allergies), row('Conditions', p.conditions), row('Medications', p.medications))),
    h('h2', {}, 'Readings summary'),
    table(['Metric', 'Readings', 'Average', 'Range', 'Latest', 'Flagged', 'Trend'], s.metrics.map(metricRow)),
    s.flagged.length > 0 && [h('h2', {}, 'Flagged readings'),
      table(['Date', 'Metric', 'Value', 'Status'], s.flagged.map((f) => [when(f.recordedAt), METRICS[f.metric].label, `${fmt({ metricType: f.metric, value: f.value, value2: f.value2 })} ${f.unit}`, STATUS_TEXT[f.status]]))],
    h('h2', {}, 'Automatic notes'), h('ul', {}, s.autoNotes.map((n) => h('li', {}, n))),
    s.patientNotes && [h('h2', {}, 'Notes from the patient'), h('p', {}, s.patientNotes)],
    h('p', { class: 'rep-disclaimer' }, s.disclaimer));
}

function reportsView() {
  const root = h('div');
  const show = (report) => {
    $('#print-root').replaceChildren(reportSheet(report.summary)); // separate copy so printing ignores the app chrome
    root.replaceChildren(
      h('div', { class: 'rep-actions' }, h('button', { class: 'btn-soft', onclick: () => { $('#print-root').replaceChildren(); home(); } }, 'Back'),
        h('a', { class: 'btn-lt', href: `/api/v1/reports/${report.id}/pdf?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')}`, download: '' }, 'Download PDF'),
        h('button', { class: 'btn-soft', onclick: () => window.print() }, 'Print')),
      reportSheet(report.summary));
    $('#screen').scrollTop = 0;
  };
  const home = () => {
    const saved = h('div');
    root.replaceChildren(
      h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Reports'), h('p', { class: 'muted mb-0' }, 'A summary to print or show your doctor'))),
      reportBuilder(show), profileCard(), activityCard(), accountCard(), installCard(), h('h2', { class: 'mt-3 mb-2' }, 'Saved reports'), saved);
    api('/reports').then(({ reports }) => saved.replaceChildren(...(reports.length ? reports.map((r) => h('div', { class: 'row-r' },
      h('div', { class: 'top' }, h('div', {}, h('b', {}, `${dateOnly(r.fromDate)} to ${dateOnly(r.toDate)}`), h('div', { class: 'muted' }, `${r.metrics.length} metrics, made ${when(r.createdAt)}`)),
        h('button', { class: 'link-btn', onclick: async () => { try { show((await api(`/reports/${r.id}`)).report); } catch (e) { showError(saved, e); } } }, 'Open')))) : [h('p', { class: 'muted' }, 'Nothing saved yet.')])))
      .catch((e) => showError(saved, e));
  };
  home();
  return root;
}

function reportBuilder(onDone) {
  const err = h('div', { 'aria-live': 'polite' }), now = new Date();
  const date = (label, name, d) => h('div', { class: 'col-6' }, h('label', { class: 'form-label', for: 'rp-' + name }, label),
    h('input', { class: 'form-control', type: 'date', id: 'rp-' + name, name, required: true, value: ymd(d) }));
  return h('form', { class: 'lt-card', onsubmit: async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target), notes = fd.get('notes');
    try {
      const { report } = await api('/reports', { method: 'POST', body: { from: fd.get('from'), to: fd.get('to'), metrics: fd.getAll('metrics'), ...(notes && { notes }) } });
      onDone(report);
    } catch (er) { showError(err, er); }
  } },
    h('h2', { class: 'mb-3' }, 'New report'),
    h('div', { class: 'row g-2 mb-3' }, date('From', 'from', new Date(now.getTime() - 30 * 864e5)), date('To', 'to', now)),
    h('fieldset', { class: 'mb-3' }, h('legend', { class: 'form-label fs-6' }, 'Include'),
      Object.entries(METRICS).map(([id, m]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'metrics', value: id, checked: true }), ' ' + m.label))),
    h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: 'rp-notes' }, 'Notes for your doctor (optional)'), h('textarea', { class: 'form-control', id: 'rp-notes', name: 'notes', rows: 3, maxlength: 1000 })),
    err, h('button', { class: 'btn-lt', type: 'submit' }, 'Generate report'));
}

function profileCard() {
  const body = h('div', { class: 'mt-3' }, h('p', { class: 'muted' }, 'Loading...'));
  const card = h('details', { class: 'lt-card' }, h('summary', { class: 'fw-bold' }, 'Patient details used in reports'), body);
  api('/profile').then(({ profile: p }) => {
    const note = h('div', { 'aria-live': 'polite' });
    const area = (label, name) => h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: 'pf-' + name }, label),
      h('textarea', { class: 'form-control', id: 'pf-' + name, name, rows: 2, maxlength: 500 }, p[name] || ''));
    const f = (label, name, type, extra = {}) => field(label, name, type, { required: false, value: p[name] ?? '', id: 'pf-' + name, ...extra });
    const num = (v) => (v === '' ? null : Number(v));
    body.replaceChildren(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.target));
      const out = { fullName: d.fullName, dob: d.dob || null, sex: d.sex || null, heightCm: num(d.heightCm), weightKg: num(d.weightKg),
        bloodGroup: d.bloodGroup || null, allergies: d.allergies || null, conditions: d.conditions || null, medications: d.medications || null };
      try { await api('/profile', { method: 'PUT', body: out }); state.user.profile = { ...state.user.profile, fullName: d.fullName }; note.replaceChildren(h('p', { class: 'muted' }, 'Saved.')); } catch (er) { showError(note, er); }
    } },
      f('Full name', 'fullName', 'text', { required: true }),
      f('Date of birth', 'dob', 'date', { value: p.dob ? p.dob.slice(0, 10) : '' }),
      h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: 'pf-sex' }, 'Sex'),
        h('select', { class: 'form-select', id: 'pf-sex', name: 'sex' }, ['', 'Female', 'Male', 'Other'].map((o) => h('option', { value: o, selected: (p.sex || '') === o }, o || 'Not set')))),
      f('Height (cm)', 'heightCm', 'number', { step: 'any' }), f('Weight (kg)', 'weightKg', 'number', { step: 'any' }), f('Blood group', 'bloodGroup', 'text', { maxlength: 5 }),
      area('Allergies', 'allergies'), area('Conditions', 'conditions'), area('Medications', 'medications'),
      note, h('button', { class: 'btn-lt', type: 'submit' }, 'Save details')));
  }).catch((e) => showError(body, e));
  return card;
}

/* ---------- install on a phone ---------- */
let installEvt = null; // Chrome/Edge/Android hand us this when the app can be installed
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; document.querySelectorAll('.install-btn').forEach((b) => { b.hidden = false; }); });
window.addEventListener('appinstalled', () => { installEvt = null; document.querySelectorAll('.install-btn').forEach((b) => { b.hidden = true; }); });

function installCard() {
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const btn = h('button', { class: 'btn-lt install-btn', type: 'button', hidden: !installEvt, onclick: async () => {
    if (!installEvt) return;
    installEvt.prompt();
    await installEvt.userChoice;
    installEvt = null; btn.hidden = true;
  } }, 'Install Life Track');
  return h('details', { class: 'lt-card' }, h('summary', { class: 'fw-bold' }, 'Install on your phone'),
    h('div', { class: 'mt-3' }, installed
      ? h('p', { class: 'muted mb-0' }, 'Life Track is already installed on this device.')
      : [btn,
        h('p', { class: 'muted mt-2' }, 'iPhone or iPad (Safari): tap the Share button, then Add to Home Screen.'),
        h('p', { class: 'muted mb-0' }, 'Android (Chrome): tap the menu with the three dots, then Install app or Add to Home screen.')]));
}

/* ---------- account and privacy ---------- */
function accountCard() {
  const demo = state.user.isDemo;

  // 1. download everything
  const download = h('section', { class: 'mt-3', 'aria-labelledby': 'ac-dl' },
    h('h3', { id: 'ac-dl', class: 'mb-1' }, 'Download my data'),
    h('p', { class: 'muted' }, 'One file with your profile, readings, contacts, reports and activity.'),
    h('a', { class: 'btn-soft', href: '/api/v1/account/export', download: '' }, 'Download my data (JSON)'));

  // 2. change password
  const pwNote = h('div', { 'aria-live': 'polite' });
  const pwForm = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (f.newPassword !== f.confirmPassword) { showError(pwNote, new Error('The two new passwords do not match')); return; }
    try {
      await api('/account/password', { method: 'POST', body: { currentPassword: f.currentPassword, newPassword: f.newPassword } });
      e.target.reset();
      pwNote.replaceChildren(h('p', { class: 'ok-note' }, 'Password changed. Your other devices have been logged out.'));
    } catch (er) { showError(pwNote, er); }
  } },
    field('Current password', 'currentPassword', 'password', { id: 'ac-cur', autocomplete: 'current-password' }),
    field('New password (8 or more characters)', 'newPassword', 'password', { id: 'ac-new', autocomplete: 'new-password', minlength: 8 }),
    field('Repeat new password', 'confirmPassword', 'password', { id: 'ac-new2', autocomplete: 'new-password', minlength: 8 }),
    pwNote, h('button', { class: 'btn-lt', type: 'submit' }, 'Change password'));
  const password = h('section', { class: 'mt-4', 'aria-labelledby': 'ac-pw' },
    h('h3', { id: 'ac-pw', class: 'mb-2' }, 'Change password'),
    demo ? h('p', { class: 'muted' }, 'Demo accounts have no password to change.') : pwForm);

  // 3. delete everything
  const delNote = h('div', { 'aria-live': 'polite' });
  const delForm = h('form', { hidden: true, onsubmit: async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      await api('/account/delete', { method: 'POST', body: { password: f.password, confirm: f.confirm } });
      state.user = null; state.view = 'home';
      state.notice = { text: 'Your account and all its data have been permanently deleted.', tone: 'ok' };
      render();
      announce('Your account was deleted');
    } catch (er) { showError(delNote, er); }
  } },
    !demo && field('Your password', 'password', 'password', { id: 'ac-delpw', autocomplete: 'current-password' }),
    field('Type DELETE to confirm', 'confirm', 'text', { id: 'ac-delword', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' }),
    delNote,
    h('button', { class: 'btn-danger-lt', type: 'submit' }, 'Permanently delete my account'),
    h('button', { class: 'link-btn', type: 'button', onclick: () => { delForm.hidden = true; reveal.hidden = false; reveal.focus(); } }, 'Keep my account'));
  const reveal = h('button', { class: 'btn-outline-danger', type: 'button', onclick: () => { delForm.hidden = false; reveal.hidden = true; $('#ac-delword').focus(); } }, 'Delete my account...');
  const danger = h('section', { class: 'danger-zone mt-4', 'aria-labelledby': 'ac-del' },
    h('h3', { id: 'ac-del', class: 'mb-1' }, 'Delete my account'),
    h('p', { class: 'muted' }, 'This permanently erases your profile, readings, contacts, reports, alerts and activity. It cannot be undone. Download your data first if you want a copy.'),
    reveal, delForm);

  return h('details', { class: 'lt-card' }, h('summary', { class: 'fw-bold' }, 'Account and privacy'), download, password, danger);
}

/* ---------- activity log + desktop side panel ---------- */
const EVENT_TEXT = { REGISTER: 'Account created', LOGIN: 'Logged in', EXPORT: 'Readings exported', REPORT: 'Report generated', SOS: 'Emergency alert sent', DATA_EXPORT: 'Downloaded a copy of your data', PASSWORD_CHANGE: 'Password changed', REPORT_PDF: 'Report downloaded as PDF' };
const eventText = (a) => {
  const base = EVENT_TEXT[a.event] || a.event;
  if (a.event === 'EXPORT' && a.meta?.format) return `${base} (${a.meta.format.toUpperCase()})`;
  return base;
};

function activityCard() {
  const body = h('div', { class: 'mt-3' }, h('div', { class: 'skeleton', style: 'height:14px;width:70%' }));
  const card = h('details', { class: 'lt-card' }, h('summary', { class: 'fw-bold' }, 'Account activity'), body);
  api('/activity').then(({ activity }) => {
    body.replaceChildren(activity.length
      ? h('ul', { class: 'plain-list' }, activity.map((a) => h('li', {}, h('span', {}, eventText(a)), h('span', { class: 'muted' }, when(a.createdAt)))))
      : h('p', { class: 'muted' }, 'Nothing recorded yet.'));
  }).catch((e) => showError(body, e));
  return card;
}

const wideScreen = matchMedia('(min-width: 1200px)');
let panelTimer = 0;
function schedulePanel() { clearTimeout(panelTimer); panelTimer = setTimeout(renderPanel, 250); }
wideScreen.addEventListener('change', renderPanel);

// Right-hand panel on wide desktops: recent readings, export shortcuts and the account's recent activity.
function renderPanel() {
  const panel = $('#panel');
  if (!state.user || !wideScreen.matches) { panel.replaceChildren(); return; } // no requests on phones
  const table = h('div', { 'aria-busy': 'true' }, [0, 1, 2].map(() => h('div', { class: 'skeleton', style: 'height:14px;margin-bottom:10px' })));
  const acts = h('div', { 'aria-busy': 'true' }, h('div', { class: 'skeleton', style: 'height:14px;width:70%' }));
  panel.replaceChildren(
    h('h2', { class: 'mb-3' }, 'At a glance'),
    h('section', { class: 'lt-card', 'aria-labelledby': 'pn-recent' }, h('h3', { id: 'pn-recent', class: 'mb-2' }, 'Recent readings'), table),
    h('section', { class: 'lt-card', 'aria-labelledby': 'pn-export' }, h('h3', { id: 'pn-export', class: 'mb-2' }, 'Export and reports'),
      h('div', { class: 'exports' },
        h('a', { class: 'btn-soft', href: '/api/v1/readings/export?format=csv', download: '' }, 'Export CSV'),
        h('a', { class: 'btn-soft', href: '/api/v1/readings/export?format=json', download: '' }, 'Export JSON')),
      h('button', { class: 'btn-lt', type: 'button', onclick: () => go('reports') }, 'Build a doctor report')),
    h('section', { class: 'lt-card', 'aria-labelledby': 'pn-act' }, h('h3', { id: 'pn-act', class: 'mb-2' }, 'Recent activity'), acts));

  api('/readings?pageSize=8').then(({ readings }) => {
    table.removeAttribute('aria-busy');
    table.replaceChildren(readings.length
      ? h('table', { class: 'panel-table' },
        h('caption', { class: 'visually-hidden' }, 'Your most recent readings'),
        h('thead', {}, h('tr', {}, ['Metric', 'Value', 'Status', 'When'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, readings.map((r) => h('tr', {},
          h('th', { scope: 'row' }, METRICS[r.metricType].label), h('td', {}, `${fmt(r)} ${r.unit}`), h('td', {}, statusBadge(r.status)), h('td', { class: 'muted' }, ago(r.recordedAt))))))
      : h('p', { class: 'muted mb-0' }, 'No readings yet. Take one on the Measure tab.'));
  }).catch((e) => { table.removeAttribute('aria-busy'); showError(table, e); });

  api('/activity').then(({ activity }) => {
    acts.removeAttribute('aria-busy');
    acts.replaceChildren(activity.length
      ? h('ul', { class: 'plain-list' }, activity.slice(0, 5).map((a) => h('li', {}, h('span', {}, eventText(a)), h('span', { class: 'muted' }, ago(a.createdAt)))))
      : h('p', { class: 'muted mb-0' }, 'Nothing recorded yet.'));
  }).catch((e) => { acts.removeAttribute('aria-busy'); showError(acts, e); });
}

/* ---------- boot ---------- */
(async function boot() {
  let saved = null;
  try { saved = localStorage.getItem('lt_theme'); } catch { /* ignore */ }
  setTheme(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  try { state.user = (await api('/auth/me')).user; } catch { /* not logged in */ }
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* installing is optional */ });
})();
