{
const C = window.Core;
const $ = id => document.getElementById(id);
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const hm = ts => { const d = new Date(ts); return C.pad(d.getHours()) + ':' + C.pad(d.getMinutes()); };
const dmy = s => { const [y, m, d] = String(s).split('-'); return d + '.' + m + '.' + y; };
const DOW = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb'];
const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
const normCard = s => String(s || '').trim().toLowerCase().replace(/[^0-9a-z]/g, '');

const store = {
  get(k, d) { try { const v = localStorage.getItem('cp_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('cp_' + k, JSON.stringify(v)); } catch (e) {} }
};
let cfg = store.get('cfg', null);
let conf = store.get('conf', { pracownicy: [], budowy: [] });
function normConf() { conf.pracownicy = conf.pracownicy || []; conf.budowy = conf.budowy || []; conf.urlopy = conf.urlopy || []; conf.zadania = conf.zadania || []; const w = conf.wlz || {}; conf.wlz = { bud: w.bud || [], rows: w.rows || [], plan: w.plan || [] }; }
normConf();
let queue = store.get('queue', []);
let lastBy = store.get('last', {});
let adminPw = store.get('adm', null);
let D = null; // dane panelu

function toast(t, ms) {
  const el = $('toast'); el.textContent = t; el.classList.remove('hide');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hide'), ms || 3500);
}

async function api(body) {
  let j;
  try {
    const r = await fetch(cfg.url, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' });
    j = await r.json();
  } catch (e) {
    const err = new Error(navigator.onLine === false ? 'Brak internetu' : 'Brak odpowiedzi serwera – sprawdź adres aplikacji Google (/exec)');
    err.net = navigator.onLine === false; err.addr = navigator.onLine !== false; throw err;
  }
  if (!j.ok) { const e = new Error(j.error || 'Błąd serwera'); e.server = true; throw e; }
  return j;
}

function show(id) {
  ['setup', 'term', 'panel', 'emp'].forEach(x => $(x).classList.toggle('hide', x !== id));
}

/* ================= KONFIGURACJA ================= */
$('sSave').onclick = async () => {
  const url = $('sUrl').value.trim(), key = $('sKey').value.trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { $('sMsg').textContent = 'Adres powinien zaczynać się od https://script.google.com/'; return; }
  const prev = cfg; cfg = { url, key };
  $('sMsg').textContent = 'Sprawdzam…';
  try { await loadConf(); store.set('cfg', cfg); $('sMsg').textContent = ''; online = true; startTerm(); }
  catch (e) { cfg = prev; $('sMsg').textContent = 'Nie udało się: ' + e.message; }
};

async function loadConf() {
  const j = await api({ action: 'config', key: cfg.key });
  conf = { pracownicy: j.pracownicy, budowy: j.budowy, urlopy: j.urlopy || [], types: j.types || '[]', last: j.last || {}, wlz: j.wlz || { bud: [], rows: [], plan: [] }, zadania: j.zadania || [], at: Date.now() };
  normConf();
  wlzOverlay();
  store.set('conf', conf);
  S.types = conf.types; applyTypes();
}

/* ================= KOLEJKA / SYNCHRONIZACJA ================= */
let syncing = false;
async function sync() {
  if (syncing || !cfg) return;
  syncing = true;
  try {
    if (queue.length && navigator.onLine !== false) {
      const batch = queue.filter(p => !p.kind).slice(0, 40), reqs = queue.filter(p => p.kind === 'req');
      const ok = new Set();
      if (batch.length) { const r = await api({ action: 'punch', key: cfg.key, punches: batch }); r.saved.forEach(id => ok.add(id)); if (r.refused && r.refused.length) toast('Odbicie odrzucone: ten komputer nie jest stanowiskiem tego pracownika. Poproś szefa o ustawienie.', 8000); }
      if (reqs.length) (await api({ action: 'request', key: cfg.key, requests: reqs })).saved.forEach(id => ok.add(id));
      const wl = queue.filter(p => p.kind === 'wlz').slice(0, 4), td = queue.filter(p => p.kind === 'task');
      if (wl.length) (await api({ action: 'wlz_save', key: cfg.key, rows: wl.map(r => { const o = Object.assign({}, r); delete o.kind; o.qid = r.id; o.id = r.rowId; return o; }) })).saved.forEach(id => ok.add(id));
      if (td.length) (await api({ action: 'task_done', key: cfg.key, done: td.map(d => ({ qid: d.id, id: d.task, emp: d.emp, ts: d.ts, undo: d.undo })) })).saved.forEach(id => ok.add(id));
      queue = queue.filter(p => !ok.has(p.id));
      store.set('queue', queue);
    }
    if (!conf.at || Date.now() - conf.at > 10 * 60e3) await loadConf();
    netState(true);
  } catch (e) { netState(e.net ? false : e.message); }
  syncing = false;
  status();
  if (queue.length && navigator.onLine !== false && !sync.again) { sync.again = 1; setTimeout(() => { sync.again = 0; sync(); }, 15000); }
}
let online = navigator.onLine;
function netState(v) { online = v; status(); }
window.addEventListener('online', () => sync());
window.addEventListener('offline', () => netState(false));
setInterval(sync, 60e3);

function status() {
  const n = $('stNet');
  if (typeof online === 'string') { n.textContent = '⚠ ' + online + ' – kliknij'; n.className = 'pill bad'; n.style.cursor = 'pointer'; n.onclick = () => fixConn(online); }
  else { n.textContent = online ? 'Online' : 'Bez zasięgu – zapisuję w telefonie'; n.className = 'pill ' + (online ? 'ok' : 'warn'); n.onclick = null; }
  const q = $('stQ'); q.textContent = queue.length ? queue.length + ' do wysłania' : 'Wszystko wysłane'; q.className = 'pill ' + (queue.length ? 'warn' : 'ok');
}

function fixConn(msg) {
  modal(`<h2>Odbicia nie wysyłają się</h2><p style="color:var(--r)">${esc(msg)}</p>
    <p>${/klucz/i.test(msg) ? 'Klucz terminala w telefonie jest inny niż w kodzie Google (linijka TERMINAL_KEY). Wpisz aktualny klucz.' : 'Sprawdź adres aplikacji Google – musi kończyć się na /exec i być z aktualnego wdrożenia.'}</p>
    <p class="sm mut">Odbicia czekające w telefonie (${queue.length}) zostaną zachowane i wyślą się po poprawce.</p>
    <div class="row"><button id="fcC">Zamknij</button><button class="pri" id="fcO">Zmień adres / klucz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  $('fcC').onclick = closeMod;
  $('fcO').onclick = () => { closeMod(); openSetup(); };
}
function openSetup() { $('sUrl').value = cfg ? cfg.url : ''; $('sKey').value = cfg ? cfg.key : ''; $('sMsg').textContent = queue.length ? 'Odbicia w kolejce (' + queue.length + ') zostaną zachowane.' : ''; show('setup'); }

/* ================= NFC + CZYTNIK USB ================= */
let nfcOn = false, cardHandler = null, nfcReader = null;
async function startNfc(fromClick) {
  if (!('NDEFReader' in window)) {
    $('stNfc').textContent = 'Brak NFC w przeglądarce'; $('stNfc').className = 'pill bad';
    if (fromClick) toast('Ta przeglądarka nie obsługuje NFC. Użyj Chrome na Androidzie i włącz NFC w ustawieniach.', 6000);
    return;
  }
  try {
    nfcReader = new NDEFReader();
    await nfcReader.scan();
    nfcReader.onreading = e => onCard(e.serialNumber);
    nfcReader.onreadingerror = () => toast('Nie odczytano karty – przyłóż jeszcze raz');
    nfcOn = true; store.set('nfc', 1);
    $('stNfc').textContent = 'Czytnik włączony'; $('stNfc').className = 'pill ok';
    $('nfcBtn').classList.add('hide');
  } catch (e) {
    $('stNfc').textContent = 'Czytnik wył.'; $('stNfc').className = 'pill bad';
    if (fromClick) toast('Nie udało się włączyć NFC: ' + e.message, 6000);
  }
}
$('nfcBtn').onclick = () => startNfc(true);
function pinLabel() { $('pinBtn').innerHTML = (firmDev() ? '✍️ Podpisy WLZ · zadania · urlop' : '🗓️ Urlop · zadania') + ' <small>– bez karty, sam PIN</small>'; }
$('pinBtn').onclick = () => { if (!conf || !conf.pracownicy) return toast('Brak danych – poczekaj na połączenie'); pinOnly(); };

// czytnik USB w trybie klawiatury: szybkie znaki zakończone Enterem
let kb = '', kbT = 0;
document.addEventListener('keydown', e => {
  const tag = (e.target && e.target.tagName) || '';
  if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
  const now = Date.now();
  if (now - kbT > 120) kb = '';
  kbT = now;
  if (e.key === 'Enter') { if (kb.length >= 4) onCard(kb); kb = ''; }
  else if (e.key.length === 1) kb += e.key;
});

function onCard(serial) {
  const c = normCard(serial);
  if (!c) { toast('Karta bez numeru – spróbuj innej'); return; }
  if (cardHandler) { cardHandler(c); return; }
  if ($('term').classList.contains('hide') || !$('mod').classList.contains('hide')) return;
  const emp = conf.pracownicy.find(p => Number(p.active) !== 0 && String(p.cards || '').split(/\s+/).map(normCard).includes(c));
  if (!emp) { flash(false, 'Nieznana karta', 'Ta karta nie jest przypisana do pracownika.'); return; }
  punchFlow(emp, c);
}


/* ================= PODPISY WLZ + ZADANIA NA DZIŚ (terminal) ================= */
const firmDev = () => !!store.get('firm', 0) && !pcSt;
const wlzOk = emp => crewOk(emp) && firmDev();
const crewOk = emp => !!emp && !C.empSettings(emp).quiet && !emp.device && !C.jp(emp.cfg).noWlz;
function wlzFlats(b) {
  const out = [];
  String(b.flats || '').split(/\n/).forEach(line => {
    let kl = '', t = line.trim(); if (!t) return;
    const m = t.match(/^([^:]+):(.*)$/); if (m) { kl = m[1].trim(); t = m[2]; }
    t.split(/[,;]+/).forEach(x => { x = x.trim(); if (!x) return;
      const r = x.match(/^(\d+)\s*[-–]\s*(\d+)$/);
      if (r) { for (let i = +r[1]; i <= +r[2]; i++) out.push({ n: String(i), kl }); } else out.push({ n: x, kl }); });
  });
  return out;
}
const WLZ_COLS_DEF = 'Dzwonek (dzwonek)\nTablica mieszkaniowa\nPrzewód zasilający\nNumer klucza do skrzynki elektrycznej (nr)\nPrzewód do dzwonka\nPrzewód do kuchni indukcyjnej';
// pozycje: zwykła = TAK / NIE / ISTN., „(nr)” = pole do wpisania, „(dzwonek)” = DZIAŁA / NIE DZIAŁA / BRAK (sprawdzić przed pracami)
function wlzCols(b) { return String(b.cols || WLZ_COLS_DEF).split(/\n/).map(x => x.trim()).filter(Boolean).map((x, i) => {
  const t = /\((nr|tekst)\)\s*$/i.test(x) ? 'txt' : /\(dzwonek\)\s*$/i.test(x) ? 'dzw' : 'yn';
  return { id: 'c' + i, n: x.replace(/\s*\((nr|tekst|dzwonek)\)\s*$/i, ''), t, txt: t === 'txt' }; }); }
const WLZ_DZW = [['ok', 'DZIAŁA', 'yes', 'DZIAŁAŁ'], ['bad', 'NIE DZIAŁA', 'no', 'NIE DZIAŁAŁ'], ['none', 'BRAK', 'ist', 'BRAK']];
const WLZ_QN = ['Lokator nieobecny', 'Odmowa podpisu', 'Istniejąca inst. 3-fazowa', 'Bez zmian w mieszkaniu'];
const WLZ_NA = ['Nikogo nie zastaliśmy', 'Lokator zadzwoni w celu ustalenia nowego terminu', 'Lokator poprosił o inny termin'];
const sigOf = r => { const g = C.jp(r && r.sig); return g && g.s && g.s.length ? g : null; };
const ynSet = v => v === true || v === false || v === 'ist';
function wlzMissing(d, b) {
  const m = []; wlzCols(b).forEach(c => { if (c.t === 'dzw' && !d.v[c.id]) m.push({ k: c.id, n: c.n }); if (c.t === 'yn' && !ynSet(d.v[c.id])) m.push({ k: c.id, n: c.n }); });
  if (!(d.sig && d.sig.s && d.sig.s.length) && !(d.note || '').trim()) m.push({ k: 'sig', n: 'Podpis lokatora (albo uwaga, dlaczego go nie ma)' });
  return m;
}
function wlzState(r, b) { // signed | partial | inc | na | empty
  if (!r) return 'empty'; const d = { v: C.jp(r.vals) || {}, note: r.note || '', sig: sigOf(r) };
  const hasV = Object.values(d.v).some(x => x !== null && x !== '' && x !== undefined);
  if (r.na && !d.sig) return 'na';
  if (!hasV && !d.sig && !d.note) return 'empty';
  if (wlzMissing(d, b).length) return 'inc';
  return d.sig ? 'signed' : 'partial';
}
const parseStroke = s => String(s).split(' ').map(p => p.split(',').map(Number));
function drawStroke(g, st) { if (!st.length) return; g.beginPath(); g.moveTo(st[0][0], st[0][1]);
  for (let i = 1; i < st.length - 1; i++) { const mx = (st[i][0] + st[i + 1][0]) / 2, my = (st[i][1] + st[i + 1][1]) / 2; g.quadraticCurveTo(st[i][0], st[i][1], mx, my); }
  const l = st[st.length - 1]; g.lineTo(l[0], l[1]); g.stroke(); }
function sigSvg(sig, h) { // podpis do tabeli / wydruku
  if (!sig || !sig.s || !sig.s.length) return '';
  const st = sig.s.map(parseStroke); let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  st.forEach(s => s.forEach(p => { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); }));
  const pad = 8, path = st.map(s => 'M' + s.map(p => (p[0] - a + pad) + ' ' + (p[1] - b + pad)).join(' L')).join(' ');
  return `<svg viewBox="0 0 ${c - a + 2 * pad} ${d - b + 2 * pad}" height="${h || 34}" style="max-width:100%;vertical-align:middle"><path d="${path}" fill="none" stroke="#1b2a7a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function sigPreview(cv, sig) {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
  const has = sig && sig.s && sig.s.length; const ph = document.getElementById('wPh'); if (ph) ph.style.display = has ? 'none' : '';
  if (!has) return;
  const st = sig.s.map(parseStroke); let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  st.forEach(s => s.forEach(p => { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); }));
  const bw = Math.max(c - a, 20), bh = Math.max(d - b, 20), pd = 14 * dpr, aw = cv.width - 2 * pd, ah = cv.height - 2 * pd, k = Math.min(aw / bw, ah / bh, cv.width / 1000 * 1.6);
  g.setTransform(k, 0, 0, k, pd + (aw - bw * k) / 2 - a * k, pd + (ah - bh * k) / 2 - b * k);
  g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#1b2a7a'; g.lineWidth = Math.max(2.5 * dpr / k, 3); st.forEach(s => drawStroke(g, s));
}
function sigEditor(title, sig0, done) { // pełny ekran, obrót w poziomie
  const tmp = { w: 1000, h: 0, s: sig0 && sig0.s ? sig0.s.slice() : [] };
  const ov = document.createElement('div'); ov.className = 'sig-ov';
  ov.innerHTML = `<div class="sig-top"><div style="flex:1"><b>Podpis lokatora</b><div class="sm mut">${esc(title)}</div></div><button id="sgRot">↻ Obróć</button><button id="sgClr">Wyczyść</button></div>
    <div class="sig-area"><canvas id="sigCv"></canvas><div class="sig-line" id="sigPh">podpisz się tutaj</div></div>
    <div class="sig-bot"><button id="sgCancel">Anuluj</button><button class="pri" id="sgOk" style="flex:2">Zatwierdź podpis</button></div>`;
  document.body.appendChild(ov); clearTimeout(modTimer);
  const cv = ov.querySelector('#sigCv'); let rot = 0, flip = Number(store.get('wlz_rot', 1)), drawing = false, cur = null, cw = 1;
  const pt = e => { const b = cv.getBoundingClientRect(); let x, y;
    if (rot === 90) { x = e.clientY - b.top; y = b.right - e.clientX; } else if (rot === -90) { x = b.bottom - e.clientY; y = e.clientX - b.left; } else { x = e.clientX - b.left; y = e.clientY - b.top; }
    return [Math.round(x / cw * 1000), Math.round(y / cw * 1000)]; };
  const redraw = () => { const g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); const k = cv.width / 1000; g.setTransform(k, 0, 0, k, 0, 0);
    g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#1b2a7a'; g.lineWidth = 4; const st = tmp.s.map(parseStroke); if (cur) st.push(cur); st.forEach(s => drawStroke(g, s));
    ov.querySelector('#sigPh').style.display = st.length ? 'none' : ''; };
  const attach = () => { const dpr = window.devicePixelRatio || 1; cw = cv.offsetWidth; cv.width = Math.round(cw * dpr); cv.height = Math.round(cv.offsetHeight * dpr); if (!tmp.s.length) tmp.h = Math.round(1000 * cv.offsetHeight / Math.max(1, cw)); redraw(); };
  const layout = () => { const W = window.innerWidth, H = window.innerHeight;
    if (H > W) { ov.classList.add('rot'); ov.style.width = H + 'px'; ov.style.height = W + 'px'; ov.style.transform = flip > 0 ? 'rotate(90deg) translateY(-100%)' : 'rotate(-90deg) translateX(-100%)'; rot = flip > 0 ? 90 : -90; }
    else { ov.classList.remove('rot'); ov.style.width = ov.style.height = ov.style.transform = ''; rot = 0; }
    ov.querySelector('#sgRot').style.display = H > W ? '' : 'none'; requestAnimationFrame(attach); };
  cv.onpointerdown = e => { e.preventDefault(); cv.setPointerCapture(e.pointerId); drawing = true; cur = [pt(e)]; redraw(); };
  cv.onpointermove = e => { if (!drawing) return; e.preventDefault(); (e.getCoalescedEvents ? e.getCoalescedEvents() : [e]).forEach(ev => { const p = pt(ev), l = cur[cur.length - 1]; if (Math.abs(p[0] - l[0]) + Math.abs(p[1] - l[1]) >= 2) cur.push(p); }); redraw(); };
  cv.onpointerup = cv.onpointercancel = () => { if (!drawing) return; drawing = false; if (cur && cur.length) { if (cur.length === 1) cur.push([cur[0][0] + 1, cur[0][1] + 1]); tmp.s.push(cur.map(p => p.join(',')).join(' ')); } cur = null; redraw(); };
  const onRs = () => layout(); window.addEventListener('resize', onRs); layout();
  const close = () => { window.removeEventListener('resize', onRs); ov.remove(); };
  ov.querySelector('#sgRot').onclick = () => { flip = -flip; store.set('wlz_rot', flip); layout(); };
  ov.querySelector('#sgClr').onclick = () => { tmp.s = []; redraw(); };
  ov.querySelector('#sgCancel').onclick = close;
  ov.querySelector('#sgOk').onclick = () => { close(); done(tmp.s.length ? tmp : null); };
}
function wlzOverlay() { // dopisz do danych z serwera wpisy jeszcze niewysłane
  if (!conf.wlz) return;
  queue.filter(q => q.kind === 'wlz').forEach(q => { const r = Object.assign({}, q, { id: q.rowId }); const i = conf.wlz.rows.findIndex(x => x.id === q.rowId); if (i >= 0) conf.wlz.rows[i] = r; else conf.wlz.rows.push(r); });
  queue.filter(q => q.kind === 'task').forEach(q => { const t = (conf.zadania || []).find(x => String(x.id) === String(q.task)); if (t) { t.doneBy = q.undo ? '' : q.emp; t.doneTs = q.undo ? '' : q.ts; } });
}
const wlzRow = (bud, flat) => (conf.wlz.rows || []).find(r => r.bud === bud && String(r.flat) === String(flat));
function todayPlan() { const d = C.ymd(new Date()), ids = new Set((conf.wlz && conf.wlz.bud || []).map(b => b.id)); return (conf.wlz && conf.wlz.plan || []).filter(x => String(x.date) === d && ids.has(x.bud)).sort((a, b) => String(a.time) < String(b.time) ? -1 : 1); }
function myTasks(emp) {
  const d = C.ymd(new Date());
  return (conf.zadania || []).filter(t => String(t.date || '') <= d && (String(t.emps || 'all') === 'all' || String(t.emps).split(',').includes(emp.id)) && (!t.doneTs || C.ymd(new Date(Number(t.doneTs))) === d));
}
function screen(html) { modal(html); clearTimeout(modTimer); $('mod').onclick = null; $('mod').scrollTop = 0; }
const budName = id => ((conf.wlz.bud || []).find(b => b.id === id) || {}).name || '?';
function planHtml() {
  const pl = todayPlan(); if (!pl.length) return '';
  const by = {}; pl.forEach(x => (by[x.bud] = by[x.bud] || []).push(x));
  return Object.keys(by).map(b => `<h3>🗓️ Dziś w harmonogramie – ${esc(budName(b))}</h3><div class="card">${by[b].map(x => `<div style="padding:3px 0"><b>${esc(x.time || '')}</b> m. ${esc(x.flats)}${x.note ? ` <span class="sm mut">· ${esc(x.note)}</span>` : ''}</div>`).join('')}</div>`).join('');
}
function tasksHtml(emp) {
  const ts = myTasks(emp); if (!ts.length) return '';
  const nm = id => ((conf.pracownicy.find(p => p.id === id) || {}).name || '').split(' ')[0];
  return `<h3>📌 Zadania na dziś</h3><div class="card tlist">${ts.map(t => `<button class="tk${t.doneTs ? ' on' : ''}" data-task="${esc(t.id)}"><span class="box">${t.doneTs ? '✓' : ''}</span><span style="flex:1;text-align:left"><b>${esc(t.text)}</b>${t.doneTs ? `<br><span class="sm">zrobione ${hm(Number(t.doneTs))} · ${esc(nm(t.doneBy))}</span>` : ''}</span></button>`).join('')}</div>`;
}
function bindTasks(emp, redraw) {
  $('mod').querySelectorAll('[data-task]').forEach(b => b.onclick = () => {
    const t = conf.zadania.find(x => String(x.id) === b.dataset.task); if (!t) return;
    const undo = !!t.doneTs; t.doneBy = undo ? '' : emp.id; t.doneTs = undo ? '' : Date.now();
    queue.push({ id: uid(), kind: 'task', task: t.id, emp: emp.id, ts: t.doneTs || Date.now(), undo }); store.set('queue', queue); store.set('conf', conf); sync();
    redraw();
  });
}
function dayScreen(emp, title, sub) {
  const draw = () => {
    screen(`<div class="card" style="text-align:center;background:var(--gs);border-color:var(--g)"><div style="font-size:40px;line-height:1;color:var(--g)">✓</div><h2 style="margin:6px 0 0">${esc(title)}</h2><p class="mut" style="margin:2px 0 0">${esc(sub)}</p></div>
      ${tasksHtml(emp)}${firmDev() ? planHtml() : ''}<div class="big"><button class="pri" id="dsOk">OK, zaczynam</button></div>`);
    bindTasks(emp, draw); $('dsOk').onclick = closeMod;
  };
  draw(); modTimer = setTimeout(closeMod, 120000);
}
// wejście samym PIN-em (bez karty): podpisy WLZ, zadania, urlop – bez odbijania
async function pinOnly() {
  const emps = conf.pracownicy.filter(p => Number(p.active) !== 0 && p.pin && !p.device);
  const emp = await new Promise(res => {
    modal(`<h2>Kim jesteś?</h2><p class="mut">Sam PIN – ${firmDev() ? 'podpisy WLZ, ' : ''}zadania i urlop. Do odbicia wejścia/wyjścia potrzebna jest karta.</p>
      <div class="list">${emps.map(p => `<button data-e="${esc(p.id)}"><b>${esc(p.name)}</b></button>`).join('')}<button data-e="">Anuluj</button></div>`);
    $('mod').onclick = e => { const b = e.target.closest('button[data-e]'); if (!b) return; res(b.dataset.e ? emps.find(p => p.id === b.dataset.e) : null); };
  });
  if (!emp) return closeMod();
  if (!(await askPin(emp, 'Bez karty – sam PIN'))) return;
  empMenu(emp);
}
function empMenu(emp) {
  const draw = () => {
    screen(`<p class="mut">${esc(emp.name)} · ${hm(Date.now())}</p><h2>Co chcesz zrobić?</h2>${crewOk(emp) ? tasksHtml(emp) + (firmDev() ? planHtml() : '') : ''}
      <div class="big">${wlzOk(emp) && conf.wlz.bud.length ? '<button class="pri" data-m="wlz">✍️ Podpisy WLZ</button>' : ''}
      <div class="row"><button data-m="req" style="min-height:56px;font-size:17px">Wniosek o urlop</button><button data-m="bal" style="min-height:56px;font-size:17px">Mój urlop</button></div>
      <button data-m="x" style="min-height:52px;font-size:17px;font-weight:400">Zamknij</button></div>`);
    bindTasks(emp, draw);
    $('mod').querySelectorAll('[data-m]').forEach(b => b.onclick = () => { const m = b.dataset.m; if (m === 'x') closeMod(); else if (m === 'wlz') wlzStart(emp); else if (m === 'req') requestFlow(emp); else showBalance(emp); });
  };
  draw();
}
function wlzStart(emp) {
  const buds = conf.wlz.bud || [];
  if (!buds.length) return flash(false, 'Podpisy WLZ', 'Brak aktywnych budynków – szef dodaje je w Panelu.');
  if (buds.length === 1) return wlzList(emp, buds[0], 'all');
  screen(`<h2>Podpisy WLZ</h2><p class="mut">Wybierz budynek</p><div class="list">${buds.map(b => { const f = wlzFlats(b), ok = f.filter(x => wlzState(wlzRow(b.id, x.n), b) === 'signed').length;
    return `<button data-b="${esc(b.id)}"><b>${esc(b.name)}</b><br><span class="sm mut">podpisane ${ok} z ${f.length}</span></button>`; }).join('')}<button data-b="">Wróć</button></div>`);
  $('mod').onclick = e => { const x = e.target.closest('button[data-b]'); if (!x) return; if (!x.dataset.b) return empMenu(emp); wlzList(emp, buds.find(b => b.id === x.dataset.b), 'all'); };
}
const WLZ_ST = { signed: ['g', 'podpisane'], partial: ['y', 'bez podpisu'], inc: ['r', 'niekompletne'], na: ['r', 'brak dostępu'], empty: ['', '—'] };
function wlzList(emp, b, filter) {
  const flats = wlzFlats(b), today = todayPlan().filter(x => x.bud === b.id);
  const todaySet = new Set(); today.forEach(x => wlzFlats({ flats: x.flats }).forEach(f => todaySet.add(f.n)));
  const st = f => wlzState(wlzRow(b.id, f.n), b);
  const signed = flats.filter(f => st(f) === 'signed').length, part = flats.filter(f => st(f) === 'partial').length;
  const ok = x => filter === 'todo' ? st(x) !== 'signed' : filter === 'today' ? todaySet.has(x.n) : filter === 'partial' ? st(x) === 'partial' : filter === 'inc' ? st(x) === 'inc' : filter === 'signed' ? st(x) === 'signed' : true;
  const na = flats.filter(f => st(f) === 'na');
  const groups = []; flats.forEach(f => { let g = groups.find(x => x.kl === f.kl); if (!g) groups.push(g = { kl: f.kl, a: [] }); g.a.push(f); });
  const pl = today.slice().sort((x, y) => String(x.time) < String(y.time) ? -1 : 1);
  screen(`<div class="wh"><button id="wBack" aria-label="Wróć">‹</button><div style="flex:1;text-align:center"><b>${esc(b.name)}</b><div class="sm mut">${esc(b.coop || '')}</div></div><span style="width:48px"></span></div>
    <div class="wfil">${[['all', 'Wszystkie'], ['today', 'Dziś'], ['todo', 'Do zrobienia'], ['partial', 'Bez podpisu'], ['inc', 'Niekompletne'], ['signed', 'Podpisane']].map(([k, n]) => `<button data-fl="${k}" class="${filter === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    ${na.length ? `<div class="wred"><b>⛔ Do ustalenia nowego terminu</b>${na.map(f => { const r = wlzRow(b.id, f.n); return `<div class="r" data-flat="${esc(f.n)}"><b>M ${esc(f.n)}</b> <span>${esc(r.na || '')}${r.note ? ' · ' + esc(r.note) : ''}</span></div>`; }).join('')}</div>` : ''}
    ${pl.length ? `<div class="wnext"><div class="sm" style="font-weight:700;text-transform:uppercase;color:var(--mut)">Dziś wg harmonogramu</div>${pl.map(x => `<div class="slot"><b>${esc(x.time || '')}</b>${wlzFlats({ flats: x.flats }).map(f => `<button data-flat="${esc(f.n)}">M ${esc(f.n)}</button>`).join('')}</div>`).join('')}</div>` : ''}
    <div class="card"><div style="display:flex;align-items:flex-end;gap:12px"><div style="font-size:28px;font-weight:800">${signed}<span class="mut" style="font-size:18px">/${flats.length}</span></div><div class="sm mut">podpisanych${part ? ` · <span style="color:var(--y)">${part} bez podpisu</span>` : ''}</div><b style="margin-left:auto">${flats.length ? Math.round(signed / flats.length * 100) : 0}%</b></div><div class="wbar" style="margin-top:8px"><i style="width:${flats.length ? signed / flats.length * 100 : 0}%"></i></div></div>
    ${groups.map(g => { const a = g.a.filter(ok); if (!a.length) return ''; return `${g.kl || groups.length > 1 ? `<div class="wkl">${g.kl ? 'Klatka ' + esc(g.kl) : 'Mieszkania'}</div>` : ''}<div class="wgrid">${a.map(f => { const s2 = st(f), r = wlzRow(b.id, f.n);
      return `<button class="wapt ${s2}${r && r.note ? ' note' : ''}" data-flat="${esc(f.n)}"><b>${esc(f.n)}</b><span>${WLZ_ST[s2][1]}</span>${todaySet.has(f.n) && s2 !== 'signed' ? '<em>dziś</em>' : ''}</button>`; }).join('')}</div>`; }).join('') || '<p class="mut">Brak mieszkań dla tego filtra.</p>'}`);
  $('wBack').onclick = () => (emp.boss ? bossBack() : conf.wlz.bud.length > 1 ? wlzStart(emp) : empMenu(emp));
  $('mod').querySelectorAll('[data-fl]').forEach(x => x.onclick = () => wlzList(emp, b, x.dataset.fl));
  $('mod').querySelectorAll('[data-flat]').forEach(x => x.onclick = () => wlzFlat(emp, b, x.dataset.flat, filter));
}
function wlzFlat(emp, b, flat, filter) {
  const cols = wlzCols(b), flats = wlzFlats(b), i = flats.findIndex(f => f.n === flat), r = wlzRow(b.id, flat);
  const d = { v: C.jp(r && r.vals) || {}, note: (r && r.note) || '', signer: (r && r.signer) || '', sig: sigOf(r), doneAt: r && r.doneAt ? Number(r.doneAt) : 0, na: (r && r.na) || '', contact: C.jp(r && r.contact) || {} };
  let dirty = false, showMiss = false;
  const kl = (flats[i] || {}).kl, plan = todayPlan().find(x => x.bud === b.id && wlzFlats({ flats: x.flats }).some(f => f.n === flat));
  const touch = () => { dirty = true; const has = Object.values(d.v).some(x => x !== null && x !== '' && x !== undefined) || d.sig || d.note; if (has && !d.doneAt) d.doneAt = Date.now(); when(); if (showMiss) markMiss(); };
  const when = () => { const el = document.getElementById('wWhen'); if (el) el.innerHTML = d.doneAt ? `Wykonano: <b>${esc(new Date(d.doneAt).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}</b>` : 'Data zapisze się przy pierwszym zaznaczeniu'; };
  const save = () => { if (!dirty) return;
    const hasAny = Object.values(d.v).some(x => x !== null && x !== '' && x !== undefined) || d.sig || d.note || d.signer || d.na || d.contact.name || d.contact.phone;
    if (!hasAny && !r) return;
    const st = d.sig ? 'ok' : d.na ? 'brak' : 'bez';
    const row = { id: uid(), kind: 'wlz', rowId: b.id + '_' + flat, bud: b.id, flat, status: st, vals: JSON.stringify(d.v), sig: d.sig ? JSON.stringify(d.sig) : '', signer: d.signer, who: emp.id, ts: Date.now(), note: d.note, na: d.na, doneAt: d.doneAt || '', contact: JSON.stringify(d.contact) };
    if (emp.boss) { const srv = Object.assign({}, row, { id: row.rowId }); delete srv.kind; delete srv.rowId;
      adminSave('wlz_rows', srv).then(() => toast('Zapisano w arkuszu')).catch(() => { queue.push(row); store.set('queue', queue); sync(); toast('Brak sieci – zapisze się później'); }); }
    else queue.push(row);
    store.set('queue', queue);
    const loc = Object.assign({}, row, { id: row.rowId }); const k = conf.wlz.rows.findIndex(x => x.id === row.rowId); if (k >= 0) conf.wlz.rows[k] = loc; else conf.wlz.rows.push(loc);
    store.set('conf', conf); dirty = false; status_(); sync(); };
  const markMiss = () => { const keys = new Set(wlzMissing(d, b).map(x => x.k)); $('mod').querySelectorAll('[data-req]').forEach(el => el.classList.toggle('miss', keys.has(el.dataset.req))); };
  const leave = cb => { const empty = !Object.values(d.v).some(x => x !== null && x !== '' && x !== undefined) && !d.sig && !d.note && !d.signer;
    if (empty || d.na) { save(); return cb(); }
    const m = wlzMissing(d, b); if (!m.length) { save(); return cb(); }
    showMiss = true; markMiss();
    const sh = document.createElement('div'); sh.className = 'wsheet'; sh.innerHTML = `<div class="in"><h3>⚠️ Coś zostało pominięte</h3><p>W mieszkaniu <b>M ${esc(flat)}</b> brakuje:</p><ul>${m.map(x => `<li><b>${esc(x.n)}</b></li>`).join('')}</ul>
      <button class="pri" id="wsBack" style="width:100%;margin-bottom:8px">Wróć i uzupełnij</button><button id="wsGo" style="width:100%">Wyjdź mimo to (mieszkanie zostanie niekompletne)</button></div>`;
    document.body.appendChild(sh); sh.querySelector('#wsBack').onclick = () => { sh.remove(); const f = $('mod').querySelector('.miss'); if (f) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
    sh.querySelector('#wsGo').onclick = () => { sh.remove(); save(); cb(); }; };
  const draw = () => {
    const c = d.contact || {};
    screen(`<div class="wh"><button id="wBack" aria-label="Wróć">‹</button><div style="flex:1"><b style="font-size:22px;font-family:ui-monospace,monospace">M ${esc(flat)}</b><div class="sm mut">${esc(b.name)}${kl ? ' · kl. ' + esc(kl) : ''}</div></div></div>
      ${d.na ? `<div class="wtm mv"><div style="flex:1"><b style="color:var(--r)">⛔ Brak dostępu — termin do ustalenia</b><div class="sm" style="color:var(--r)">${esc(d.na)}</div></div><button id="wNaX">Jest dostęp</button></div>`
        : `<div class="wtm"><div style="flex:1">${plan ? `<b>Termin: dziś ${esc(plan.time || '')}</b>` : '<span class="sm mut">Brak terminu na dziś</span>'}</div></div>
           <button class="wna" id="wNa">⛔ Nie zastaliśmy / brak dostępu — nowy termin</button>`}
      <div class="wtm">${c.name || c.phone ? `<div style="flex:1"><b>${esc(c.name || '')}</b>${c.phone ? `<div><a class="wtel" href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ''))}">📞 ${esc(c.phone)}</a></div>` : ''}${c.info ? `<div class="sm mut">${esc(c.info)}</div>` : ''}</div><button id="wCt">Edytuj</button>` : '<div style="flex:1" class="sm mut">Brak kontaktu do lokatora</div><button id="wCt">+ Kontakt</button>'}</div>
      ${cols.map(it => { const v = d.v[it.id];
        if (it.t === 'dzw') return `<div class="witem dzw" data-req="${it.id}"><div class="lab">${esc(it.n)}<small>sprawdzić przed rozpoczęciem prac</small></div><div class="wseg">${WLZ_DZW.map(([val, lab, cls]) => `<button class="${cls}${v === val ? ' on' : ''}" data-dz="${it.id}" data-val="${val}">${lab}</button>`).join('')}</div></div>`;
        if (it.t === 'txt') return `<div class="witem"><div class="lab">${esc(it.n)}</div><input data-tx="${it.id}" value="${esc(v || '')}" placeholder="—" inputmode="numeric"></div>`;
        return `<div class="witem" data-req="${it.id}"><div class="lab">${esc(it.n)}</div><div class="wseg"><button class="yes${v === true ? ' on' : ''}" data-yn="${it.id}" data-val="1">TAK</button><button class="no${v === false ? ' on' : ''}" data-yn="${it.id}" data-val="0">NIE</button><button class="ist${v === 'ist' ? ' on' : ''}" data-yn="${it.id}" data-val="ist">ISTN.</button></div></div>`; }).join('')}
      <div class="row"><button id="wAll">Wszystko TAK</button><button id="wClrV" style="background:none;border-color:transparent;color:var(--mut)">Wyczyść zaznaczenia</button></div>
      <div class="card"><label class="sm mut">Uwagi</label><input id="wNote" value="${esc(d.note)}" placeholder="np. istniejąca instalacja 3-fazowa"><div class="wq">${WLZ_QN.map(n => `<button data-qn="${esc(n)}">${esc(n)}</button>`).join('')}</div></div>
      <div class="card" data-req="sig"><div style="display:flex;align-items:center"><b style="flex:1">Podpis lokatora</b><button id="wClrSig" style="background:none;border-color:transparent;color:var(--mut)">Wyczyść</button></div>
        <div class="wpad"><canvas id="wPad"></canvas><div id="wPh">✍️ Dotknij, aby złożyć podpis</div></div>
        <label class="sm mut" style="margin-top:10px">Imię i nazwisko (opcjonalnie)</label><input id="wName" value="${esc(d.signer)}" autocomplete="off"></div>
      <div class="card"><div style="display:flex;align-items:center;gap:10px"><div id="wWhen" class="sm mut" style="flex:1"></div><button id="wChg" style="min-height:38px;padding:4px 12px">Zmień</button></div>
        <div id="wWhenEd" hidden style="margin-top:8px"><div class="row"><input type="datetime-local" id="wWhenIn"><button class="pri" id="wWhenOk" style="flex:0 0 auto">OK</button></div></div></div>
      <div style="height:84px"></div>
      <div style="height:100px"></div>
      <div class="wbot"><button id="wPrev" ${i <= 0 ? 'disabled' : ''}>‹ ${i > 0 ? esc(flats[i - 1].n) : ''}</button><button class="pri" id="wDone" style="flex:2">✓ Zapisz i wróć</button><button id="wNext" ${i >= flats.length - 1 ? 'disabled' : ''}>${i < flats.length - 1 ? esc(flats[i + 1].n) : ''} ›</button></div>`);
    when(); sigPreview($('wPad'), d.sig); if (showMiss) markMiss();
    const M = $('mod');
    M.querySelectorAll('[data-yn]').forEach(x => x.onclick = () => { const k = x.dataset.yn, val = x.dataset.val === '1' ? true : x.dataset.val === '0' ? false : 'ist'; d.v[k] = d.v[k] === val ? null : val;
      x.parentNode.querySelectorAll('button').forEach(y => y.classList.toggle('on', d.v[k] === (y.dataset.val === '1' ? true : y.dataset.val === '0' ? false : 'ist'))); touch(); });
    M.querySelectorAll('[data-dz]').forEach(x => x.onclick = () => { const k = x.dataset.dz; d.v[k] = d.v[k] === x.dataset.val ? null : x.dataset.val; x.parentNode.querySelectorAll('button').forEach(y => y.classList.toggle('on', d.v[k] === y.dataset.val)); touch(); });
    M.querySelectorAll('[data-tx]').forEach(x => x.oninput = () => { d.v[x.dataset.tx] = x.value.trim(); touch(); });
    $('wAll').onclick = () => { cols.forEach(c2 => { if (c2.t === 'yn' && !ynSet(d.v[c2.id])) d.v[c2.id] = true; }); touch(); draw(); };
    $('wClrV').onclick = () => { cols.forEach(c2 => { if (c2.t !== 'txt') d.v[c2.id] = null; }); touch(); draw(); };
    $('wNote').oninput = e => { d.note = e.target.value; touch(); };
    M.querySelectorAll('[data-qn]').forEach(x => x.onclick = () => { const n = x.dataset.qn; d.note = d.note ? (d.note.includes(n) ? d.note : d.note + '; ' + n) : n; $('wNote').value = d.note; touch(); });
    $('wName').oninput = e => { d.signer = e.target.value; touch(); };
    $('wPad').onclick = () => sigEditor('M ' + flat + ' · ' + b.name, d.sig, s2 => { d.sig = s2; touch(); sigPreview($('wPad'), d.sig); });
    $('wClrSig').onclick = () => { d.sig = null; sigPreview($('wPad'), null); touch(); };
    $('wChg').onclick = () => { const e = $('wWhenEd'); e.hidden = !e.hidden; const t = new Date(d.doneAt || Date.now()); $('wWhenIn').value = C.ymd(t) + 'T' + hm(t.getTime()); };
    $('wWhenOk').onclick = () => { const v = $('wWhenIn').value; if (v) { d.doneAt = new Date(v).getTime(); dirty = true; when(); $('wWhenEd').hidden = true; } };
    $('wCt').onclick = () => { const sh = document.createElement('div'); sh.className = 'wsheet'; const cc = d.contact || {};
      sh.innerHTML = `<div class="in"><h3>Kontakt do lokatora — M ${esc(flat)}</h3><label class="sm mut">Imię i nazwisko</label><input id="cN" value="${esc(cc.name || '')}"><label class="sm mut">Telefon</label><input id="cP" value="${esc(cc.phone || '')}" inputmode="tel"><label class="sm mut">Uwaga</label><input id="cI" value="${esc(cc.info || '')}" placeholder="np. dzwonić po 16">
        <div class="row" style="margin-top:12px"><button id="cX">Anuluj</button><button class="pri" id="cOk">Zapisz</button></div></div>`;
      document.body.appendChild(sh); sh.querySelector('#cX').onclick = () => sh.remove();
      sh.querySelector('#cOk').onclick = () => { d.contact = { name: sh.querySelector('#cN').value.trim(), phone: sh.querySelector('#cP').value.trim(), info: sh.querySelector('#cI').value.trim() }; dirty = true; sh.remove(); draw(); }; };
    if ($('wNa')) $('wNa').onclick = () => { const sh = document.createElement('div'); sh.className = 'wsheet';
      sh.innerHTML = `<div class="in"><h3>Brak dostępu — M ${esc(flat)}</h3><p class="sm mut">Mieszkanie trafi na listę „Do ustalenia nowego terminu”. Szef zobaczy to w panelu i w mailu.</p>
        ${WLZ_NA.map((x, k) => `<label class="wrad"><input type="radio" name="naR" value="${esc(x)}" ${k === 1 ? 'checked' : ''}> ${esc(x)}</label>`).join('')}
        <label class="sm mut">Uwaga (opcjonalnie)</label><input id="naN" placeholder="np. dzwonić wieczorem"><button class="pri" id="naOk" style="width:100%;margin-top:12px">Zapisz i wróć do listy</button><button id="naX" style="width:100%;margin-top:8px">Anuluj</button></div>`;
      document.body.appendChild(sh); sh.querySelector('#naX').onclick = () => sh.remove();
      sh.querySelector('#naOk').onclick = () => { const rr = (sh.querySelector('input[name="naR"]:checked') || {}).value || WLZ_NA[0], nn = sh.querySelector('#naN').value.trim();
        d.na = rr + (nn ? ' · ' + nn : '') + ' · ' + new Date().toLocaleString('pl-PL', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); dirty = true; sh.remove(); save(); toast('M ' + flat + ': do ustalenia nowego terminu'); wlzOut(emp, b, filter); }; };
    if ($('wNaX')) $('wNaX').onclick = () => { d.na = ''; dirty = true; draw(); };
    $('wBack').onclick = () => leave(() => wlzOut(emp, b, filter));
    $('wDone').onclick = () => leave(() => { toast('Zapisano – M ' + flat); wlzOut(emp, b, filter); });
    $('wPrev').onclick = () => { if (i > 0) leave(() => wlzFlat(emp, b, flats[i - 1].n, filter)); };
    $('wNext').onclick = () => { if (i < flats.length - 1) leave(() => wlzFlat(emp, b, flats[i + 1].n, filter)); };
  };
  draw();
}
const status_ = () => { try { status(); } catch (e) {} };

/* ================= GPS ================= */
function getPos() {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) }),
      () => res(null), { enableHighAccuracy: true, timeout: 15000, maximumAge: 90000 });
  });
}

/* ================= ODBICIE ================= */
async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const pinHash = (empId, pin) => sha('cp|' + empId + '|' + pin);

let modTimer = 0;
function modal(html) {
  const m = $('mod'); m.innerHTML = html; m.classList.remove('hide');
  clearTimeout(modTimer); modTimer = setTimeout(closeMod, 45000);
}
function closeMod() { clearTimeout(modTimer); $('mod').classList.add('hide'); $('mod').innerHTML = ''; }

function flash(ok, title, sub) {
  modal(`<div class="done ${ok ? '' : 'err'}"><div class="ic">${ok ? '✓' : '!'}</div><h2>${esc(title)}</h2><p class="mut" style="font-size:18px">${esc(sub || '')}</p></div>`);
  clearTimeout(modTimer); modTimer = setTimeout(closeMod, ok ? 4000 : 5000);
  $('mod').onclick = closeMod;
}

function askPin(emp, sub) {
  return new Promise(res => {
    let pin = '', tries = 0;
    const draw = msg => {
      modal(`<p class="mut">${esc(sub || 'Karta rozpoznana')}</p><h2>${esc(emp.name)}</h2><p>Wpisz swój PIN</p>
        <div class="dots">${[0, 1, 2, 3].map(i => `<i class="${i < pin.length ? 'f' : ''}"></i>`).join('')}</div>
        <p style="text-align:center;color:var(--r);min-height:24px">${esc(msg || '')}</p>
        <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join('')}<button data-k="x">Anuluj</button><button data-k="0">0</button><button data-k="b">⌫</button></div>`);
      $('mod').onclick = async e => {
        const k = e.target.closest('button') && e.target.closest('button').dataset.k;
        if (!k) return;
        if (k === 'x') { closeMod(); return res(null); }
        if (k === 'b') { pin = pin.slice(0, -1); return draw(); }
        if (pin.length < 4) pin += k;
        if (pin.length < 4) return draw();
        draw('Sprawdzam…');
        let h = ''; try { h = await pinHash(emp.id, pin); } catch (err) { pin = ''; return draw('Błąd sprawdzania PIN-u – odśwież stronę'); }
        if (h === String(emp.pin)) return res(true);
        tries++; pin = '';
        if (tries >= 3) { flash(false, 'Błędny PIN', 'Trzy nieudane próby.'); return res(null); }
        draw('Zły PIN, spróbuj jeszcze raz');
      };
    };
    draw();
  });
}

function chooseType(emp) {
  return new Promise(res => {
    const lLoc = lastBy[emp.id], lSrv = (conf.last || {})[emp.id];
    const l = lSrv && (!lLoc || lSrv.ts > lLoc.ts) ? lSrv : lLoc;
    const afterAuto = l && l.src === 'auto' && Date.now() - l.ts < 8 * 3600e3 && C.ymd(new Date(l.ts)) === C.ymd(new Date());
    const sugOut = afterAuto || (l && l.type === 'in' && Date.now() - l.ts < 10 * 3600e3);
    const bIn = `<button class="${sugOut ? '' : 'pri'}" data-t="in">WEJŚCIE<br><small style="font-weight:400;font-size:15px">zaczynam pracę</small></button>`;
    const bOut = `<button class="${sugOut ? 'pri' : ''}" data-t="out">WYJŚCIE<br><small style="font-weight:400;font-size:15px">kończę pracę</small></button>`;
    modal(`<p class="mut">${esc(emp.name)} · ${hm(Date.now())}</p><h2>Co zapisać?</h2>
      ${afterAuto ? `<div class="card" style="border-color:var(--y);background:var(--ys)"><b>Dziś system zakończył Twoją pracę automatycznie o ${hm(l.ts)}.</b> Jeśli dopiero teraz kończysz – odbij <b>WYJŚCIE</b>, zapiszemy faktyczną godzinę.</div>` : ''}
      ${l && l.src === 'auto' && !afterAuto && !C.empSettings(emp).quiet ? `<div class="card" style="border-color:var(--y);background:var(--ys)"><b>Poprzedni dzień zakończył się automatycznie</b> o ${hm(l.ts)} (${esc(new Date(l.ts).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'numeric' }))}), bo nie było odbicia wyjścia. Pamiętaj o odbiciu przy wyjściu.</div>` : ''}
      ${l ? `<p class="mut">Ostatnio: ${l.type === 'in' ? 'wejście' : 'wyjście'} ${esc(new Date(l.ts).toLocaleString('pl-PL', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</p>` : ''}
      <div class="big">${sugOut ? bOut + bIn : bIn + bOut}
      ${l && l.type === 'in' && !afterAuto && Date.now() - l.ts < 12 * 3600e3 ? `<button data-t="chg" style="min-height:64px;font-size:19px">ZMIANA BUDOWY<br><small style="font-weight:400;font-size:15px">przejechałem na inną budowę</small></button>` : ''}
      <div class="row"><button data-t="req" style="min-height:56px;font-size:17px">Wniosek o urlop</button><button data-t="bal" style="min-height:56px;font-size:17px">Mój urlop</button></div>
      ${wlzOk(emp) && conf.wlz && conf.wlz.bud.length ? `<button data-t="wlz" style="min-height:56px;font-size:17px">✍️ Podpisy WLZ</button>` : ''}
      <button data-t="x" style="min-height:52px;font-size:17px;font-weight:400">Anuluj</button></div>`);
    $('mod').onclick = e => {
      const t = e.target.closest('button') && e.target.closest('button').dataset.t;
      if (!t) return;
      if (t === 'x') { closeMod(); return res(null); }
      res(t);
    };
  });
}

function chooseSite(pos, near) {
  return new Promise(res => {
    const act = near || conf.budowy.filter(b => Number(b.active) !== 0);
    modal(`<h2>Gdzie jesteś?</h2><p class="mut">${near ? 'Jesteś przy kilku budowach naraz. Wybierz, na której pracujesz:' : (pos ? 'Lokalizacja nie pasuje do żadnej budowy (dokładność ' + pos.acc + ' m).' : 'Nie udało się ustalić lokalizacji GPS.') + ' Wybierz budowę:'}</p>
      <div class="list">${act.map(b => `<button data-s="${esc(b.id)}"><b>${esc(b.name)}</b><br><span class="sm mut">${esc(b.address || '')}</span></button>`).join('')}
      <button data-s="">Inne miejsce / bez budowy</button></div>`);
    $('mod').onclick = e => {
      const b = e.target.closest('button');
      if (!b || b.dataset.s === undefined) return;
      res(b.dataset.s);
    };
  });
}

async function punchFlow(emp, card, pc) {
  const posP = pc ? Promise.resolve(null) : getPos();
  if (!emp.pin) { flash(false, emp.name, 'Brak ustawionego PIN-u. Poproś szefa o ustawienie.'); return; }
  const ok = await askPin(emp);
  if (!ok) return;
  const type = await chooseType(emp);
  if (!type) return;
  if (type === 'req') return requestFlow(emp);
  if (type === 'bal') return showBalance(emp);
  if (type === 'wlz') return wlzStart(emp);
  const ts = Date.now();
  const prev = (() => { const a = lastBy[emp.id], b = (conf.last || {})[emp.id]; return b && (!a || b.ts > a.ts) ? b : a; })();
  if (type === 'chg' && pc) { flash(false, 'Zmiana budowy', 'Na stanowisku stałym nie można zmienić budowy – poproś szefa.'); return; }
  if (pc) {
    const p = { id: uid(), ts, emp: emp.id, type, card: '', lat: '', lng: '', acc: '', site: pc.site, siteMode: 'stale', src: 'pc', device: pc.device, note: '', dist: '' };
    queue.push(p); store.set('queue', queue);
    lastBy[emp.id] = { type, ts, site: pc.site }; store.set('last', lastBy);
    flash(true, (type === 'in' ? 'Wejście ' : 'Wyjście ') + hm(ts), emp.name + ' · ' + ((conf.budowy.find(b => b.id === pc.site) || {}).name || 'stanowisko'));
    status(); sync(); return;
  }
  modal(`<div class="done"><h2>Ustalam lokalizację…</h2><p class="mut">chwileczkę</p></div>`);
  const pos = await posP;
  let site = '', mode = 'brak';
  let dist = '';
  const cands = pos ? C.matchSites(pos.lat, pos.lng, pos.acc, conf.budowy) : [];
  if (cands.length === 1) { site = cands[0].site.id; mode = 'gps'; dist = Math.round(cands[0].dist); }
  else if (cands.length > 1) {
    // kilka budów blisko siebie – pracownik wybiera spośród pobliskich
    site = await chooseSite(pos, cands.map(c => c.site));
    const c = cands.find(x => x.site.id === site);
    if (c) { mode = 'gps'; dist = Math.round(c.dist); }
  }
  if (!site && !cands.length && conf.budowy.some(b => Number(b.active) !== 0)) {
    site = await chooseSite(pos);
    mode = site ? 'reka' : 'brak';
    const b = conf.budowy.find(x => x.id === site);
    if (pos && b) { const d = C.siteDist(pos.lat, pos.lng, b); if (d !== null) dist = Math.round(d); }
  }
  if (!site && cands.length > 1) mode = 'brak';
  if (type === 'chg') {
    const oldSite = prev && prev.site || '';
    if (site && site === oldSite) { flash(false, 'Ta sama budowa', 'Jesteś już zapisany na: ' + ((conf.budowy.find(b => b.id === site) || {}).name || '')); return; }
    const base = { emp: emp.id, card, lat: pos ? pos.lat : '', lng: pos ? pos.lng : '', acc: pos ? pos.acc : '', src: 'terminal', note: 'zmiana budowy', dist: '' };
    const o1 = Object.assign({ id: uid(), ts, type: 'out', site: oldSite, siteMode: oldSite ? 'reka' : 'brak' }, base, { lat: '', lng: '', acc: '' });
    const o2 = Object.assign({ id: uid(), ts: ts + 1000, type: 'in', site, siteMode: mode }, base, { dist });
    queue.push(o1, o2); store.set('queue', queue);
    lastBy[emp.id] = { type: 'in', ts: ts + 1000, site }; store.set('last', lastBy);
    const nm = id => id ? (conf.budowy.find(b => b.id === id) || {}).name || '?' : 'bez budowy';
    flash(true, 'Zmiana budowy ' + hm(ts), emp.name + ' · ' + nm(oldSite) + ' → ' + nm(site));
    $('lastInfo').textContent = 'Ostatnie: ' + emp.name + ' – zmiana budowy ' + hm(ts);
    status(); sync(); return;
  }
  const p = { id: uid(), ts, emp: emp.id, type, card, lat: pos ? pos.lat : '', lng: pos ? pos.lng : '', acc: pos ? pos.acc : '', site, siteMode: mode, src: 'terminal', note: '', dist };
  queue.push(p); store.set('queue', queue);
  lastBy[emp.id] = { type, ts, site }; store.set('last', lastBy);
  const sname = site ? (conf.budowy.find(b => b.id === site) || {}).name : 'bez budowy';
  const sub = emp.name + ' · ' + sname + (mode === 'gps' ? ' (GPS)' : mode === 'reka' ? ' (wybrana ręcznie)' : '');
  if (type === 'in' && crewOk(emp) && (myTasks(emp).length || (firmDev() && todayPlan().length))) dayScreen(emp, 'Wejście ' + hm(ts), sub);
  else flash(true, (type === 'in' ? 'Wejście ' : 'Wyjście ') + hm(ts), sub);
  $('lastInfo').textContent = 'Ostatnie: ' + emp.name + ' – ' + (type === 'in' ? 'wejście ' : 'wyjście ') + hm(ts);
  status(); sync();
}

/* ================= URLOP – PRACOWNIK NA TERMINALU ================= */
const confEmp = emp => conf.pracownicy.find(p => p.id === emp.id) || emp;
const myLeaves = emp => (conf.urlopy || []).concat(queue.filter(q => q.kind === 'req').map(q => Object.assign({}, q, { status: 'wniosek' })))
  .filter((l, i, a) => a.findIndex(x => x.id === l.id) === i);
const stTag = l => l.status === 'wniosek' ? '<span class="tag y">czeka na akceptację</span>' : l.status === 'odrzucony' ? '<span class="tag r">odrzucony</span>' : '<span class="tag g">zatwierdzony</span>';

/* ---- kalendarz urlopów pracownika (terminal „Mój urlop” i portal) ---- */
function empCalHtml(leaves, ym) {
  const [y, m] = ym.split('-').map(Number), first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate(), today = C.ymd(new Date());
  const lead = (first.getDay() + 6) % 7, cells = [];
  for (let i = 0; i < lead; i++) cells.push('<i></i>');
  for (let d = 1; d <= days; d++) {
    const k = y + '-' + C.pad(m) + '-' + C.pad(d), dt = new Date(y, m - 1, d), hol = C.holidayName(k), we = dt.getDay() === 0 || dt.getDay() === 6;
    const l = leaves.find(x => x.status !== 'odrzucony' && String(x.from) <= k && String(x.to) >= k);
    const col = l ? (LV_COL[l.type] || '#d6d0c4') : '';
    const cls = ['cd', we ? 'we' : '', hol ? 'hol' : '', k === today ? 'td' : '', l && l.status === 'wniosek' ? 'pend' : ''].filter(Boolean).join(' ');
    cells.push(`<span class="${cls}" style="${l && !we && !hol ? (l.status === 'wniosek' ? '--c:' + col : 'background:' + col) : ''}" title="${esc(hol || (l ? (C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type) + (l.status === 'wniosek' ? ' – czeka' : '') : ''))}">${d}${l && !we && !hol ? `<small>${esc((C.LEAVE[l.type] || {}).c || '')}</small>` : ''}</span>`);
  }
  const used = [...new Set(leaves.filter(x => x.status !== 'odrzucony' && String(x.from).slice(0, 7) <= ym && String(x.to).slice(0, 7) >= ym).map(x => x.type))];
  return `<div class="ecal"><div class="ecalh"><button data-cal="-1" aria-label="Poprzedni miesiąc">‹</button><b>${esc(monthTitle(ym))}</b><button data-cal="1" aria-label="Następny miesiąc">›</button></div>
    <div class="ecalg"><em>pn</em><em>wt</em><em>śr</em><em>cz</em><em>pt</em><em>sb</em><em>nd</em>${cells.join('')}</div>
    <div class="ecall">${used.map(t => `<span><i style="background:${LV_COL[t] || '#d6d0c4'}"></i>${esc(C.LEAVE[t] ? C.LEAVE[t].n : t)}</span>`).join('')}<span><i class="p"></i>czeka na akceptację</span><span><i style="background:#fde8e8;border:1px solid var(--r)"></i>święto</span></div></div>`;
}
const yrShift = (ym, d) => { const y = Number(ym.slice(0, 4)) + d, now = C.ymd(new Date()).slice(0, 7); return y === Number(now.slice(0, 4)) ? now : y + '-01'; };
const calShift = (ym, d) => { const [y, m] = ym.split('-').map(Number), x = new Date(y, m - 1 + d, 1); return x.getFullYear() + '-' + C.pad(x.getMonth() + 1); };
let balMon = '';
function showBalance(emp, keep) {
  const today = C.ymd(new Date());
  if (!keep) balMon = today.slice(0, 7);
  const p = confEmp(emp), Y = Number(balMon.slice(0, 4));
  const all = myLeaves(emp), led = C.leaveLedger(p, all, Y)[Y], sp = C.usedSplit(p, all, Y, today);
  const mine = all.filter(l => l.emp === emp.id && (String(l.to) >= today || l.status)).sort((a, b) => a.from < b.from ? -1 : 1).slice(-12);
  modal(`<p class="mut">${esc(p.name)}</p><h2>Mój urlop</h2><div style="display:flex;align-items:center;gap:8px;margin:4px 0 10px"><button data-yr="-1" aria-label="Poprzedni rok" style="min-height:40px;width:44px;padding:0;font-size:22px">‹</button><b style="flex:1;text-align:center;font-size:20px">Rok ${Y}</b><button data-yr="1" aria-label="Następny rok" style="min-height:40px;width:44px;padding:0;font-size:22px">›</button></div>
    <div class="kpis"><div class="kpi"><b>${led.left}</b><span>zostało dni</span></div><div class="kpi"><b>${sp.plan}</b><span>zaplanowane</span></div><div class="kpi"><b>${sp.done}</b><span>wykorzystane</span></div><div class="kpi"><b>${led.naz} / 4</b><span>na żądanie</span></div></div>
    <p class="sm mut">Przysługuje ${led.entitled} dni${led.carryIn ? ' + ' + led.carryIn + ' zaległego z poprzednich lat (do wykorzystania do 30 września)' : ''}.${led.leftOld > 0 ? ' Z zaległego zostało ' + led.leftOld + '.' : ''}</p>
    ${empCalHtml(all.filter(l => l.emp === emp.id), balMon)}
    <h3>Moje urlopy i wnioski</h3>
    ${mine.length ? mine.map(l => `<div class="card" style="margin:6px 0"><b>${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''}</b> · ${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type)} (${esc(l.days)} dni) ${stTag(l)}${l.reply ? `<div class="sm">Szef: ${esc(l.reply)}</div>` : ''}</div>`).join('') : '<p class="mut">Brak zaplanowanych urlopów.</p>'}
    <div class="big"><button class="pri" data-b="req">Złóż wniosek o urlop</button><button data-b="x" style="min-height:52px;font-size:17px;font-weight:400">Zamknij</button></div>`);
  $('mod').onclick = e => { const yb = e.target.closest('button[data-yr]'); if (yb) { balMon = yrShift(balMon, Number(yb.dataset.yr)); clearTimeout(modTimer); return showBalance(emp, true); }
    const c = e.target.closest('button[data-cal]'); if (c) { balMon = calShift(balMon, Number(c.dataset.cal)); clearTimeout(modTimer); return showBalance(emp, true); }
    const b = e.target.closest('button[data-b]'); if (!b) return; if (b.dataset.b === 'req') requestFlow(emp); else closeMod(); };
}
function requestFlow(emp) {
  const p = confEmp(emp), today = C.ymd(new Date());
  const types = Object.entries(C.LEAVE).filter(([k]) => k !== 'l4');
  modal(`<p class="mut">${esc(p.name)}</p><h2>Wniosek o urlop</h2>
    <label for="rT">Rodzaj</label><select id="rT">${types.map(([k, v]) => `<option value="${k}">${esc(v.n)}</option>`).join('')}</select>
    <div class="row"><div><label for="rF">Od</label><input type="date" id="rF" value="${today}" min="${today}"></div><div><label for="rTo">Do</label><input type="date" id="rTo" value="${today}" min="${today}"></div></div>
    <div id="rInfo" class="sm" style="margin:8px 0"></div>
    <label for="rN">Uwagi (opcjonalnie)</label><input id="rN" placeholder="np. wyjazd, ślub w rodzinie">
    <div class="big"><button class="pri" id="rOk">Wyślij wniosek do szefa</button><button id="rCan" style="min-height:52px;font-size:17px;font-weight:400">Anuluj</button></div>`);
  clearTimeout(modTimer); modTimer = setTimeout(closeMod, 180000);
  $('mod').onclick = null;
  let n = 0;
  const info = () => {
    const f = $('rF').value, t = $('rTo').value, type = $('rT').value;
    if (!f || !t || t < f) { $('rInfo').textContent = 'Sprawdź daty'; n = 0; return; }
    n = C.workdaysBetween(f, t);
    let h = `<p style="margin:2px 0"><b>${n} dni roboczych</b> (bez weekendów i świąt)</p>`;
    if (type === 'wyp' || type === 'naz') {
      const al = C.allocate(p, myLeaves(emp).filter(l => !l.status), { id: 'tmp', emp: p.id, type, from: f, to: t });
      h += `<p style="margin:2px 0">Po akceptacji zostanie Ci: <b>${al.left}</b> dni${al.left < 0 ? ' – <span style="color:var(--r)">za mało urlopu</span>' : ''}</p>`;
    }
    $('rInfo').innerHTML = h;
  };
  ['rT', 'rF', 'rTo'].forEach(i => $(i).onchange = () => { if ($('rTo').value < $('rF').value) $('rTo').value = $('rF').value; info(); });
  info();
  $('rCan').onclick = closeMod;
  $('rOk').onclick = () => {
    if (!n) return toast('Wybrany okres nie ma dni roboczych');
    const r = { kind: 'req', id: 'w' + uid(), emp: emp.id, type: $('rT').value, from: $('rF').value, to: $('rTo').value, days: n, note: $('rN').value.trim() };
    queue.push(r); store.set('queue', queue); status(); sync();
    flash(true, 'Wniosek wysłany', `${dmy(r.from)}${r.to !== r.from ? ' – ' + dmy(r.to) : ''} · ${n} dni. Szef dostanie powiadomienie, a status zobaczysz w „Mój urlop”.`);
  };
}

/* ================= TERMINAL ================= */
let wl = null;
async function wake() { try { if ('wakeLock' in navigator && !wl) { wl = await navigator.wakeLock.request('screen'); wl.onrelease = () => { wl = null; }; } } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !$('term').classList.contains('hide')) wake(); });

function tick() {
  const d = new Date();
  $('ck').textContent = hm(d);
  const h = d.getHours(); if ($('ckg')) $('ckg').textContent = h < 5 ? 'Dobranoc' : h < 18 ? 'Dzień dobry' : 'Dobry wieczór';
  const hol = C.holidayName(C.ymd(d));
  $('ckd').textContent = d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + (hol ? ' · ' + hol : '');
}
setInterval(tick, 5000);

let pcSt = store.get('pc', null);
function pcView() {
  const on = !!pcSt;
  $('term').classList.toggle('pcmode', on);
  $('tapBox').classList.toggle('hide', on); $('nfcBtn').classList.toggle('hide', on || nfcOn); $('stNfc').classList.toggle('hide', on);
  let box = $('pcBox');
  if (!on) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement('div'); box.id = 'pcBox'; $('tapBox').after(box); }
  const emp = conf.pracownicy.find(p => p.id === pcSt.emp);
  const site = conf.budowy.find(b => b.id === pcSt.site);
  box.innerHTML = emp ? `<button id="pcGo" class="pcring" aria-label="${esc(emp.name)} – kliknij i wpisz PIN"><i></i><i></i>
      <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><rect x="12" y="8" width="40" height="48" rx="7"/><circle cx="23" cy="21" r="2.2" fill="currentColor"/><circle cx="32" cy="21" r="2.2" fill="currentColor"/><circle cx="41" cy="21" r="2.2" fill="currentColor"/><circle cx="23" cy="31" r="2.2" fill="currentColor"/><circle cx="32" cy="31" r="2.2" fill="currentColor"/><circle cx="41" cy="31" r="2.2" fill="currentColor"/><circle cx="23" cy="41" r="2.2" fill="currentColor"/><circle cx="32" cy="41" r="2.2" fill="currentColor"/><circle cx="41" cy="41" r="2.2" fill="currentColor"/><path d="M27 49h10"/></svg></button>
    <div class="pcname">${esc(emp.name)}</div><div class="pcsub">kliknij i wpisz PIN</div>
    <p class="pcsite">Stanowisko komputerowe · ${esc(site ? site.name : 'bez oddziału')}</p>` : '<p class="mut">Stanowisko nieaktualne – ustaw je ponownie w Panelu.</p>';
  if ($('pcGo')) $('pcGo').onclick = () => punchFlow(emp, '', pcSt);
}
async function startTerm() {
  show('term'); tick(); status(); wake(); sync(); pcView(); pinLabel();
  if (!pcSt && !nfcOn && store.get('nfc', 0)) {
    try { const st = await navigator.permissions.query({ name: 'nfc' }); if (st.state === 'granted') startNfc(false); } catch (e) {}
  }
}
$('toPanel').onclick = () => openPanel();

/* ================= PANEL ================= */
const TABS = [['dzis', 'Dziś'], ['ewid', 'Ewidencja'], ['budowy', 'Budowy'], ['urlopy', 'Urlopy'], ['odbicia', 'Odbicia'], ['mapa', 'Mapa'], ['prac', 'Pracownicy'], ['koszty', 'Koszty'], ['sprzet', 'Sprzęt i auta'], ['wlz', 'Podpisy WLZ'], ['zad', 'Zadania'], ['ust', 'Ustawienia']];
let S = {};
const roundMin = p => C.empSettings(p, S).round;
const roundLabel = r => typeof r === 'string' ? 'do pełnej godziny przy różnicy do ' + r.slice(1) + ' min' : 'do ' + r + ' min';
const clampStart = p => C.empSettings(p, S).clamp;
const dailyMode = p => C.empSettings(p, S).daily;
const quietOf = p => C.empSettings(p, S).quiet;
const docsOf = p => { try { const a = JSON.parse(p.docs || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const daysLeft = d => Math.round((C.parseYmd(d) - C.parseYmd(C.ymd(new Date()))) / 864e5);
const contractTag = p => p.contract === 'okr' && p.cEnd ? ` <span class="tag ${daysLeft(p.cEnd) < 0 ? 'r' : daysLeft(p.cEnd) <= 30 ? 'y' : ''}">umowa do ${dmy(p.cEnd)}</span>` : '';
const DOC_PRESETS = ['Uprawnienia SEP E (eksploatacja)', 'Uprawnienia SEP D (dozór)', 'Badania okresowe (lekarz medycyny pracy)', 'Szkolenie okresowe BHP', 'Prawo jazdy', 'Badania wysokościowe'];
let tab = 'dzis';
const now0 = new Date();
let selMonth = now0.getFullYear() + '-' + C.pad(now0.getMonth() + 1);
let selEmp = '';
let calMonth = selMonth;

async function openPanel() {
  if (!adminPw) return loginForm();
  show('panel'); renderTabs();
  $('pm').innerHTML = '<p class="mut">Wczytuję dane…</p>';
  try { await loadAll(); render(); }
  catch (e) {
    if (/hasło|uprawnień/i.test(e.message)) { adminPw = null; store.set('adm', null); return loginForm('Hasło nieaktualne'); }
    $('pm').innerHTML = `<div class="card"><b>Brak połączenia z serwerem.</b><p class="mut">${esc(e.message)}</p><button id="rt">Spróbuj ponownie</button></div>`;
    $('rt').onclick = openPanel;
  }
}

function loginForm(msg) {
  modal(`<h2>Panel szefa</h2><p class="mut">Wpisz hasło administratora</p>
    <label for="aPw">Hasło</label><input id="aPw" type="password" autocomplete="current-password">
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="aRem" type="checkbox" style="width:22px;min-height:22px" checked> Zapamiętaj na tym telefonie</label>
    <p id="aMsg" style="color:var(--r)">${esc(msg || '')}</p>
    <div class="row"><button id="aCan">Anuluj</button><button class="pri" id="aOk">Zaloguj</button></div>
    <p style="margin-top:18px"><a href="#" id="aFix" class="sm">Zmień adres serwera / klucz terminala</a></p>`);
  clearTimeout(modTimer);
  $('mod').onclick = null;
  $('aCan').onclick = closeMod;
  $('aFix').onclick = e => { e.preventDefault(); closeMod(); openSetup(); };
  $('aOk').onclick = async () => {
    const pw = $('aPw').value;
    $('aMsg').textContent = 'Sprawdzam…';
    try {
      await api({ action: 'login', admin: pw });
      adminPw = pw; if ($('aRem').checked) store.set('adm', pw);
      closeMod(); openPanel();
    } catch (e) { $('aMsg').textContent = e.message; }
  };
  setTimeout(() => $('aPw') && $('aPw').focus(), 50);
}

$('pBack').onclick = () => { cardHandler = null; startTerm(); };
$('pRef').onclick = () => openPanel();

async function loadAll() {
  const j = await api({ action: 'all', admin: adminPw });
  D = { pracownicy: j.pracownicy, budowy: j.budowy, odbicia: j.odbicia.map(p => Object.assign(p, { ts: Number(p.ts) })), urlopy: j.urlopy, ustawienia: j.ustawienia || [], sprzet: j.sprzet || [], pojazdy: j.pojazdy || [], stale: j.stale || [], koszty: j.koszty || [], podjazdy: j.podjazdy || [], historia: j.historia || [], wlz_bud: j.wlz_bud || [], wlz_rows: j.wlz_rows || [], wlz_plan: j.wlz_plan || [], zadania: j.zadania || [] };
  S = Object.fromEntries(D.ustawienia.map(r => [r.id, r.value]));
  applyTypes();
  conf = { pracownicy: D.pracownicy.map(p => ({ id: p.id, name: p.name, pin: p.pin, cards: p.cards, active: p.active, leaveDays: p.leaveDays, contract: p.contract, cStart: p.cStart, cEnd: p.cEnd, limits: p.limits, cfg: p.cfg, device: p.device, pcSite: p.pcSite })), budowy: D.budowy, urlopy: D.urlopy, types: S.types || '[]', last: conf.last || {}, wlz: { bud: D.wlz_bud.filter(b => Number(b.active) !== 0), rows: D.wlz_rows, plan: D.wlz_plan }, zadania: D.zadania, at: Date.now() };
  normConf(); store.set('conf', conf);
}
const HIST_T = { odbicia: 1, urlopy: 1 };
const histPick = (t, r) => !r ? '' : JSON.stringify(t === 'odbicia' ? { ts: Number(r.ts), type: r.type, site: r.site, note: r.note, src: r.src } : { type: r.type, from: r.from, to: r.to, days: r.days, status: r.status, note: r.note });
function histLocal(t, action, before, after) {
  if (!HIST_T[t] || !D.historia) return;
  const r = after || before;
  D.historia.push({ id: 'hl' + uid(), ts: Date.now(), who: 'szef', tbl: t, rowId: r.id, emp: r.emp, day: t === 'odbicia' ? C.ymd(new Date(Number(r.ts))) : r.from, action, before: histPick(t, before), after: histPick(t, after) });
}
async function save(table, row) {
  const r = await api({ action: 'save', admin: adminPw, table, row });
  const arr = D[table], i = arr.findIndex(r => r.id === row.id);
  if (HIST_T[table] && (i < 0 || histPick(table, arr[i]) !== histPick(table, row))) histLocal(table, i >= 0 ? 'zmieniono' : 'utworzono', i >= 0 ? Object.assign({}, arr[i]) : null, row);
  if (i >= 0) arr[i] = row; else arr.push(row);
  return r || {};
}
const smsInfo = r => r && r.sms ? (r.sms.ok ? ' · SMS do pracownika wysłany' : ' · SMS nie wysłany (' + (r.sms.error || 'błąd') + ')') : '';
async function del(table, id) {
  await api({ action: 'delete', admin: adminPw, table, id });
  const b = D[table].find(r => r.id === id); if (b) histLocal(table, 'usunięto', b, null);
  D[table] = D[table].filter(r => r.id !== id);
}

const ICO = {
  dzis: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  odbicia: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  urlopy: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  koszty: '<path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/>',
  wiecej: '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>'
};
const BNAV = [['dzis', 'Dziś'], ['odbicia', 'Odbicia'], ['urlopy', 'Urlopy'], ['koszty', 'Koszty'], ['wiecej', 'Więcej']];
function goTab(t) { tab = t; cardHandler = null; if (lmap) { lmap.remove(); lmap = null; } closeMore(); renderTabs(); render(); window.scrollTo(0, 0); }
function closeMore() { const m = $('moreSheet'); if (m) m.remove(); }
function renderTabs() {
  $('tabs').innerHTML = TABS.map(([k, n]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${n}</button>`).join('');
  $('tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; goTab(b.dataset.t); };
  const inMain = BNAV.some(([k]) => k === tab);
  $('bnav').innerHTML = BNAV.map(([k, n]) => `<button data-b="${k}" class="${k === tab || (k === 'wiecej' && !inMain) ? 'on' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICO[k]}</svg><span>${n}</span></button>`).join('');
  $('bnav').onclick = e => { const b = e.target.closest('button'); if (b) goTab(b.dataset.b); };
  const cur = TABS.find(([k]) => k === tab); if ($('pTitle')) $('pTitle').textContent = cur ? cur[1] : tab === 'wiecej' ? 'Więcej' : 'Panel';
}
const ini = n => String(n).split(/\s+/).map(w => /^\d+$/.test(w) ? w : w[0]).join('').toUpperCase();
const AVC = ['#7d6644', '#4f7a5a', '#4a6b8a', '#8a5a4a', '#6b5a8a', '#5a7f80'];
const av = n => { const t = String(n || '?').trim(), h = [...t].reduce((a, c) => a + c.charCodeAt(0), 0); const i = t.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase(); return `<span class="av" style="background:${AVC[h % AVC.length]}">${esc(i || '?')}</span>`; };
const empName = id => id === 'szef' ? 'Szef' : (D.pracownicy.find(p => p.id === id) || {}).name || '?';
const adminSave = (t, r) => save(t, r);
const BOSS = { id: 'szef', name: 'Szef', boss: 1 };
function bossBack() { closeMod(); rWlz(); }
function bossFlat(b, n) { bossWlz(b, true); wlzFlat(Object.assign({}, BOSS, { tile: 1 }), b, n, 'all'); }
function wlzOut(emp, b, filter) { if (emp.tile) bossBack(); else wlzList(emp, b, filter); }
function bossWlz(b, quiet) { conf.wlz = { bud: D.wlz_bud.filter(x => Number(x.active) !== 0), rows: D.wlz_rows.map(r => Object.assign({}, r)), plan: D.wlz_plan }; if (!quiet) wlzList(BOSS, b, 'all'); }
const siteName = id => id ? ((D.budowy.find(b => b.id === id) || {}).name || '?') : '—';
const sitesById = () => Object.fromEntries(D.budowy.map(b => [b.id, b]));
const activeEmps = () => D.pracownicy.filter(p => Number(p.active) !== 0);
const empOptions = (sel, all) => (all ? `<option value="">Wszyscy</option>` : '') + D.pracownicy.map(p => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}${Number(p.active) === 0 ? ' (nieaktywny)' : ''}</option>`).join('');
const siteOptions = sel => `<option value="">— bez budowy —</option>` + D.budowy.map(b => `<option value="${esc(b.id)}" ${b.id === sel ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
const ym = s => s.split('-').map(Number);
const monthTitle = s => { const [y, m] = ym(s); return MONTHS[m - 1] + ' ' + y; };
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast('Błąd: ' + e.message, 6000); } };

function render() {
  cardHandler = null;
  ({ wiecej: rWiecej, dzis: rDzis, ewid: rEwid, budowy: rBud, urlopy: rUrl, odbicia: rOdb, mapa: rMapa, prac: rPrac, koszty: rKoszty, sprzet: rSprz, wlz: rWlz, zad: rZad, ust: rUst })[tab]();
}

/* ---- Dziś ---- */
function rDzis() {
  const today = C.ymd(new Date()), stat = [];
  const rows = activeEmps().map(p => {
    const ps = D.odbicia.filter(o => o.emp === p.id).sort((a, b) => a.ts - b.ts);
    const last = ps[ps.length - 1];
    const tod = ps.filter(o => C.ymd(new Date(o.ts)) === today);
    const ss = C.sessions(tod, Date.now());
    const h = ss.reduce((s, x) => s + (x.hours || (x.active ? (Date.now() - x.in.ts) / 3600e3 : 0)), 0);
    const inNow = last && last.type === 'in' && Date.now() - last.ts < 18 * 3600e3;
    const lv = C.leaveOn(D.urlopy, p.id, today);
    const firstIn = tod.find(o => o.type === 'in'), lastOut = [...tod].reverse().find(o => o.type === 'out');
    const chip = inNow ? `<span class="tchp g">🕐 ${hm((firstIn || last).ts)} – trwa</span>` : tod.length ? `<span class="tchp">${firstIn ? hm(firstIn.ts) : '?'} – ${lastOut ? hm(lastOut.ts) : '?'}</span>` : lv ? `<span class="tag y">${esc(C.LEAVE[lv.type] ? C.LEAVE[lv.type].n : lv.type)}</span>` : '<span class="tag">brak odbić</span>';
    stat.push({ p, inNow, lv, none: !inNow && !lv && !tod.length });
    return `<div class="prow" data-day="${esc(p.id)}" role="button" tabindex="0">${av(p.name)}<div class="pmid"><b>${esc(p.name)}</b><div class="sm">${inNow && last.site ? '<span class="mut">' + esc(siteName(last.site)) + '</span>' : ''}</div></div><div class="pright">${chip}<span class="sm mut">${h ? C.fmtH(h) + ' h' : ''}</span></div></div>`;
  }).join('');
  const tp = D.odbicia.filter(o => C.ymd(new Date(o.ts)) === today).sort((a, b) => b.ts - a.ts);
  const in30 = C.ymd(new Date(Date.now() + 30 * 864e5));
  const soon = D.urlopy.filter(l => !l.status && String(l.to) >= today && String(l.from) <= in30).sort((a, b) => a.from < b.from ? -1 : 1);
  const expDocs = activeEmps().flatMap(p => docsOf(p).concat(p.contract === 'okr' && p.cEnd ? [{ n: 'Umowa na czas określony', d: String(p.cEnd) }] : []).filter(d => d.d && daysLeft(d.d) <= Math.max(30, Number(d.r) || 30)).map(d => ({ p, d, left: daysLeft(d.d) })))
    .concat((D.pojazdy || []).filter(v => Number(v.active) !== 0 && v.to && daysLeft(String(v.to)) <= 30).map(v => ({ p: { name: v.car + (v.reg ? ' ' + v.reg : '') }, d: { n: v.kind, d: String(v.to) }, left: daysLeft(String(v.to)) })))
    .concat((D.sprzet || []).filter(e => Number(e.active) !== 0 && e.validTo && daysLeft(String(e.validTo)) <= 30).map(e => ({ p: { name: e.name + (e.serial ? ' nr ' + e.serial : '') }, d: { n: 'wzorcowanie', d: String(e.validTo) }, left: daysLeft(String(e.validTo)) })))
    .sort((a, b) => a.left - b.left);
  const flagged = D.odbicia.filter(o => o.ts > Date.now() - 7 * 864e5 && flagOf(o)).sort((a, b) => b.ts - a.ts);
  const openOld = activeEmps().map(p => { const ps = D.odbicia.filter(o => o.emp === p.id); return C.sessions(ps, Date.now()).filter(x => x.missing && x.day > C.ymd(new Date(Date.now() - 31 * 864e5))).map(x => ({ p, x })); }).flat();
  const inW = stat.filter(x => x.inNow), onL = stat.filter(x => x.lv), none = stat.filter(x => x.none && C.isWorkday(new Date()));
  $('pm').innerHTML = `<div class="hello">👋 Cześć, ${esc(S.bossName || 'Mateusz')}</div><p class="mut" style="margin:0 0 12px">${esc(new Date().toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</p>
    ${(() => { const md = today.slice(5), bd = activeEmps().filter(p => String(p.birth || '').slice(5, 10) === md); return bd.length ? `<div class="card" style="background:#fff4d6;border-color:#e8c46a;font-size:18px">🎂 Dziś urodziny: ${bd.map(p => { const a = new Date().getFullYear() - Number(String(p.birth).slice(0, 4)), r = a % 10 === 0 || a === 18 || a === 25; return `<b>${esc(p.name)}</b> – ${a}. urodziny${r ? ' <span class="tag r">🎉 okrągłe</span>' : ''}`; }).join('; ')}</div>` : ''; })()}
    <div class="card team"><div class="th"><b>Zespół dzisiaj</b></div>
      <div class="tw"><div><span class="dot g"></span> W pracy<div class="bign">${inW.length} <span class="mut" style="display:inline;font-size:18px;font-weight:500">z ${stat.length}</span></div></div><div class="stack">${inW.map(x => av(x.p.name)).join('')}</div></div>
      <div class="tiles"><div class="tile"><span class="dot y"></span> Na urlopie / L4<b>${onL.length}</b><div class="sm mut">${onL.map(x => esc(x.p.name.split(' ')[0])).join(', ')}</div></div>
        <div class="tile"><span class="dot r"></span> Bez odbicia<b>${none.length}</b><div class="sm mut">${none.map(x => esc(x.p.name.split(' ')[0])).join(', ')}</div></div></div></div>
    ${queue.length ? `<div class="card"><b>${queue.length} odbić czeka w tym telefonie na wysłanie.</b> <button id="syncNow">Wyślij teraz</button></div>` : ''}
    <div class="card plist">${rows}</div>
    ${D.urlopy.some(l => l.status === 'wniosek') ? `<div class="card" style="border-color:var(--y);background:var(--ys)"><b>Wnioski urlopowe do rozpatrzenia: ${D.urlopy.filter(l => l.status === 'wniosek').length}</b> <button id="goUrl">Rozpatrz</button></div>` : ''}
    ${soon.length ? `<h3>Zaplanowane nieobecności (30 dni)</h3>${absWeeks(soon, today, in30)}` : ''}
    ${expDocs.length ? `<h3>Terminy: umowy, uprawnienia, badania, wzorcowanie, OC</h3><div class="card">${expDocs.map(x => `<div>• <b>${esc(x.p.name)}</b> – ${esc(x.d.n)}: <span class="tag ${x.left < 0 ? 'r' : 'y'}">${x.left < 0 ? 'nieważne od ' + dmy(x.d.d) : x.left === 0 ? 'kończy się dziś' : 'jeszcze ' + x.left + ' dni (do ' + dmy(x.d.d) + ')'}</span></div>`).join('')}</div>` : ''}
    ${D.pracownicy.some(p => Number(p.fails) >= 3) ? `<div class="card" style="border-color:var(--r);background:var(--rs)"><b>Zablokowane konta (3 błędne PIN-y):</b> ${D.pracownicy.filter(p => Number(p.fails) >= 3).map(p => esc(p.name)).join(', ')} – odblokuj w zakładce Pracownicy.</div>` : ''}
    ${openOld.length || flagged.length ? `<h3>Do sprawdzenia</h3><div class="card">
      ${openOld.map(({ p, x }) => `<div>• <b>${esc(p.name)}</b> ${dmy(x.day)}: <span class="tag r">${x.missing === 'out' ? 'brak wyjścia' : 'brak wejścia'}</span></div>`).join('')}
      ${flagged.map(o => `<div>• <b>${esc(empName(o.emp))}</b> ${dmy(C.ymd(new Date(o.ts)))} ${hm(o.ts)} ${o.type === 'in' ? 'wejście' : 'wyjście'} – ${esc(siteName(o.site))} <span class="tag r">${esc(flagOf(o))}</span></div>`).join('')}
      <p class="sm mut">Braki z ostatniego miesiąca i nietypowe lokalizacje z ostatnich 7 dni. Poprawki w zakładce Odbicia.</p></div>` : ''}
    <h3>Dzisiejsze odbicia</h3>
    ${tp.length ? `<div class="scroll"><table><tbody>${tp.map(o => `<tr><td class="nowrap">${hm(o.ts)}</td><td>${esc(empName(o.emp))}</td><td>${o.type === 'in' ? 'wejście' : 'wyjście'}</td><td>${esc(siteName(o.site))} ${modeTag(o)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Jeszcze nikt się dziś nie odbił.</p>'}`;
  $('pm').querySelectorAll('[data-day]').forEach(r => r.onclick = () => dayCard(r.dataset.day, today));
  if ($('goUrl')) $('goUrl').onclick = () => { tab = 'urlopy'; renderTabs(); render(); };
  if ($('syncNow')) $('syncNow').onclick = async () => { await sync(); await loadAll(); render(); };
}
const flagOf = o => {
  if (o.src === 'auto') return 'zakończono automatycznie';
  if (o.src === 'admin' || o.siteMode === 'stale') return '';
  if (o.siteMode === 'reka' && (o.lat === '' || o.lat == null)) return 'bez GPS, budowa wybrana ręcznie';
  if (o.siteMode === 'reka' && Number(o.dist) > 0) return 'poza budową – ok. ' + (Number(o.dist) >= 1000 ? (Number(o.dist) / 1000).toFixed(1) + ' km' : Math.round(Number(o.dist)) + ' m');
  if (o.siteMode === 'reka') return 'budowa wybrana ręcznie';
  if (o.siteMode === 'brak') return 'bez przypisanej budowy';
  return '';
};
const modeTag = o => o.src === 'auto' ? '<span class="tag y">zakończono automatycznie</span>' : o.siteMode === 'stale' ? '<span class="tag g">komputer</span>' : o.src === 'admin' ? '<span class="tag y">ręcznie (szef)</span>' : o.siteMode === 'gps' ? '<span class="tag g">GPS</span>' : `<span class="tag r">${esc(flagOf(o))}</span>`;

/* ---- Ewidencja ---- */
function empReportHtml(p, forPrint) {
  const [y, m] = ym(selMonth);
  const R = C.monthReport(p.id, y, m, D.odbicia, D.urlopy, sitesById(), Date.now(), roundMin(p), dailyMode(p), clampStart(p));
  const s = R.sum;
  const rows = R.rows.map(r => `<tr class="${r.hol ? 'hol' : r.free ? 'free' : ''}">
    <td class="nowrap">${r.d} ${DOW[r.dow]}</td>
    <td class="n">${r.first ? hm(r.first) : ''}</td><td class="n">${r.last ? hm(r.last) : ''}</td>
    <td class="n">${r.hours ? C.fmtH(r.hours) : ''}</td><td class="n">${r.over ? C.fmtH(r.over) : ''}</td><td class="n">${r.night ? C.fmtH(r.night) : ''}</td>
    <td>${r.leave ? `<b>${esc(C.LEAVE[r.leave.type] ? C.LEAVE[r.leave.type].c : '')}</b> ` : ''}${r.hol ? esc(r.hol) + ' ' : ''}${!r.hol && r.free && !r.hours ? 'wolne' : ''}${r.missing ? ' <span class="tag r">brak odbicia</span>' : ''}${r.auto && !forPrint ? (forPrint ? '' : ` <span class="tag ${quietOf(p) ? '' : 'y'}">zakończono automatycznie</span>`) : ''}${r.late && !forPrint && !quietOf(p) ? ` <span class="tag ${r.late > 15 ? 'r' : 'y'}">spóźnienie ${r.late} min (${hm(r.rawIn)})</span>` : ''}${r.after && !forPrint ? ` <span class="tag">wyjście ${hm(r.rawAfter)} · +${C.fmtH(r.after / 60)} po godz. (do wglądu)</span>` : ''}${r.early && !forPrint && !quietOf(p) ? ` <span class="tag ${r.early > 15 ? 'r' : 'y'}">wyjście ${r.early} min przed końcem (${hm(r.rawOut)})</span>` : ''}</td>
    ${forPrint ? '' : `<td class="sm">${esc(r.sites.join(', '))}</td>`}</tr>`).join('');
  return `<h2>Ewidencja czasu pracy – ${esc(monthTitle(selMonth))}</h2>
    <p>${forPrint ? 'FHU „Ele-and” s.c., ul. Reduta 48/90, 31-241 Kraków · ' : ''}Pracownik: <b>${esc(p.name)}</b> · Wymiar: ${R.norm.hours} h (${R.norm.days} dni)${dailyMode(p) ? ' · dniówki 8 h (' + esc(dailyMode(p)) + '–' + hm(C.parseYmd('2000-01-01').getTime() + (Number(dailyMode(p).split(':')[0]) + 8) * 3600e3 + Number(dailyMode(p).split(':')[1]) * 60e3) + ')' : roundMin(p) ? ' · godziny zaokrąglone ' + roundLabel(roundMin(p)) : ''}</p>
    ${forPrint ? '' : `<div class="kpis"><div class="kpi"><b>${C.fmtH(s.worked)}</b><span>przepracowane / wymiar ${R.norm.hours} h</span></div>${dailyMode(p) ? `<div class="kpi"><b>${s.days}</b><span>dni obecności</span></div>` : `<div class="kpi"><b>${C.fmtH(s.over)}</b><span>nadgodziny (ponad 8 h/dzień)</span></div>`}<div class="kpi"><b>${s.wyp + s.naz}</b><span>dni urlopu (w tym ${s.naz} na żądanie)</span></div><div class="kpi"><b>${s.l4}</b><span>dni L4</span></div></div>
      ${s.auto && !quietOf(p) ? `<p class="tag y">Dni zakończone automatycznie: ${s.auto}</p> ` : ''}${s.after ? `<p class="tag">Po godzinach (do wglądu, nie wlicza się): ${C.fmtH(s.after / 60)} h</p> ` : ''}${s.missing ? `<p class="tag r">Dni z brakującym odbiciem: ${s.missing} – popraw w zakładce Odbicia</p>` : ''}`}
    <div class="scroll"><table><thead><tr><th>Dzień</th><th class="n">Od</th><th class="n">Do</th><th class="n">Godz.</th><th class="n">Nadg.</th><th class="n">Noc</th><th>Nieobecność / uwagi</th>${forPrint ? '' : '<th>Budowa</th>'}</tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><th>Razem</th><th></th><th></th><th class="n">${C.fmtH(s.worked)}</th><th class="n">${C.fmtH(s.over)}</th><th class="n">${C.fmtH(s.night)}</th><th colspan="${forPrint ? 1 : 2}">UW ${s.wyp} · UŻ ${s.naz} · CH ${s.l4} · inne ${s.other}${s.holi ? ' · w niedziele/święta ' + C.fmtH(s.holi) + ' h' : ''}</th></tr></tfoot></table></div>
    ${forPrint ? `<p style="font-size:8.5pt">UW – urlop wypoczynkowy, UŻ – na żądanie, CH – zwolnienie lekarskie, UO – okolicznościowy, UB – bezpłatny, IN – inna nieobecność${customTypes().map(t => ', ' + esc(t.c) + ' – ' + esc(t.n)).join('')}. Pora nocna 22:00–6:00.</p>
      <div class="sig"><div>podpis pracownika</div><div>podpis pracodawcy</div></div>` : `<p class="sm mut">Skróty: UW – urlop wypoczynkowy, UŻ – na żądanie, CH – zwolnienie lekarskie, UO – okolicznościowy, UB – bezpłatny, IN – inna nieobecność${customTypes().map(t => ', ' + esc(t.c) + ' – ' + esc(t.n)).join('')}.</p>`}`;
}
function rEwid() {
  $('pm').innerHTML = `<div class="row"><div><label for="eM">Miesiąc</label><input type="month" id="eM" value="${selMonth}"></div>
    <div><label for="eE">Pracownik</label><select id="eE">${empOptions(selEmp, true)}</select></div>
    <div><button class="pri" id="eGr">Zestawienie obecności (1 strona)</button></div><div><button id="ePr">Drukuj szczegóły z godzinami</button></div><div><button id="eCsv">Eksport do Excela</button></div><div><button id="eMail">Wyślij mailem</button></div></div><div id="eOut"></div>`;
  const emps = selEmp ? D.pracownicy.filter(p => p.id === selEmp) : activeEmps();
  const [ey, em] = ym(selMonth), nrm = C.monthNorm(ey, em), norm = typeof nrm === 'object' ? (nrm.hours ?? nrm.h ?? (nrm.days * 8)) : nrm;
  const sumCards = emps.map(p => { const R = C.monthReport(p.id, ey, em, D.odbicia, D.urlopy, sitesById(), Date.now(), roundMin(p), dailyMode(p), clampStart(p)), sm = R.sum;
    return `<div class="card ecard"><div class="who">${av(p.name)}<b>${esc(p.name)}</b></div><div class="e3"><div><span class="sm mut">Łączny czas</span><b>${C.fmtH(sm.worked)} h</b></div><div><span class="sm mut">Norma</span><b>${norm} h</b></div><div><span class="sm mut">Dni / urlop / L4</span><b>${sm.days} / ${sm.wyp + sm.naz + sm.other} / ${sm.l4}</b></div></div></div>`; }).join('');
  $('eOut').innerHTML = `<div class="ecards">${sumCards}</div>` + (emps.length > 1 ? `<div class="card"><div class="scroll">${gridHtml(emps, true)}</div></div>` : '') + (emps.map(p => `<div class="card">${empReportHtml(p, false)}</div>`).join('') || '<p class="mut">Brak pracowników.</p>');
  $('eGr').onclick = () => { $('print').innerHTML = `<div class="pg land"><img class="logo" src="logo.png" alt="" onerror="this.remove()">${gridHtml(emps)}</div>`; setTimeout(() => window.print(), 100); };
  $('eM').onchange = e => { selMonth = e.target.value || selMonth; rEwid(); };
  $('eE').onchange = e => { selEmp = e.target.value; rEwid(); };
  $('eCsv').onclick = () => exportCsv(emps);
  $('eMail').onclick = guard(async () => { $('eMail').textContent = 'Wysyłam…'; try { const r = await api({ action: 'sendmonthly', admin: adminPw, month: selMonth }); toast('Ewidencja wysłana do: ' + r.to, 6000); } finally { $('eMail').textContent = 'Wyślij mailem'; } });
  $('ePr').onclick = () => printHtml(emps.map(p => `<div class="pg">${empReportHtml(p, true)}</div>`).join(''));
}
function gridHtml(emps, screen) {
  const [y, m] = ym(selMonth);
  const list = emps.map(p => ({ id: p.id, name: p.name, quiet: quietOf(p), R: C.monthReport(p.id, y, m, D.odbicia, D.urlopy, sitesById(), Date.now(), roundMin(p), dailyMode(p), clampStart(p)) }));
  return C.monthGrid(list, y, m, D.odbicia, 'FHU „Ele-and” s.c., ul. Reduta 48/90, 31-241 Kraków', screen);
}
function exportCsv(emps) {
  const [y, m] = ym(selMonth);
  const q = v => { const t = String(v == null ? '' : v); return /[;"\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const num = h => String(Math.round(h * 100) / 100).replace('.', ',');
  const L = [['Ewidencja czasu pracy', monthTitle(selMonth), dailyMode() ? 'dniówki 8 h' : 'rzeczywiste godziny'], [],
    ['Pracownik', 'Wymiar (h)', 'Przepracowane (h)', 'Nadgodziny (h)', 'Pora nocna (h)', 'W niedziele/święta (h)', 'Dni obecności', 'Urlop wypoczynkowy (dni)', 'Na żądanie (dni)', 'L4 (dni)', 'Inne nieobecności (dni)', 'Dni z brakiem odbicia']];
  const reps = emps.map(p => [p, C.monthReport(p.id, y, m, D.odbicia, D.urlopy, sitesById(), Date.now(), roundMin(p), dailyMode(p), clampStart(p))]);
  reps.forEach(([p, R]) => { const s = R.sum; L.push([p.name, R.norm.hours, num(s.worked), num(s.over), num(s.night), num(s.holi), s.days, s.wyp, s.naz, s.l4, s.other, s.missing]); });
  L.push([], ['Szczegóły dzienne'], ['Pracownik', 'Data', 'Dzień', 'Od', 'Do', 'Godziny', 'Nadgodziny', 'Nieobecność', 'Święto', 'Budowa']);
  reps.forEach(([p, R]) => R.rows.forEach(r => { if (r.hours || r.leave || r.first || r.hol) L.push([p.name, dmy(r.key), DOW[r.dow], r.first ? hm(r.first) : '', r.last ? hm(r.last) : '', r.hours ? num(r.hours) : '', r.over ? num(r.over) : '', r.leave ? (C.LEAVE[r.leave.type] || {}).n || '' : '', r.hol, r.sites.join(', ')]); }));
  const csv = '\ufeff' + L.map(r => r.map(q).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'ewidencja-' + selMonth + '.csv';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Pobrano plik ewidencja-' + selMonth + '.csv – otwiera się w Excelu');
}
function printHtml(h) { $('print').innerHTML = h.replace(/<div class="pg">/g, '<div class="pg"><img class="logo" src="logo.png" alt="" onerror="this.remove()">'); setTimeout(() => window.print(), 100); }

/* ---- Budowy ---- */
function rBud() {
  const [y, m] = ym(selMonth);
  const from = selMonth + '-01', to = selMonth + '-' + C.pad(new Date(y, m, 0).getDate());
  const rep = C.siteReport(D.odbicia, D.pracownicy, from, to, Date.now(), roundMin());
  const tot = rep.reduce((a, r) => a + r.hours, 0);
  const repRows = rep.map(r => `<tr><td><b>${esc(r.site ? siteName(r.site) : 'Bez budowy')}</b><div class="sm mut">${Object.entries(r.people).map(([e, h]) => esc(empName(e)) + ' ' + C.fmtH(h)).join(' · ')}</div></td>
    <td class="n">${r.nPeople}</td><td class="n">${r.nMandays}</td><td class="n">${C.fmtH(r.hours)}</td><td class="n">${r.cost ? Math.round(r.cost).toLocaleString('pl-PL') + ' zł' : '—'}</td></tr>`).join('');
  $('pm').innerHTML = `<h2>Godziny na budowach</h2>
    <div class="row"><div><label for="bM">Miesiąc</label><input type="month" id="bM" value="${selMonth}"></div><div><button id="bPr">Drukuj / PDF</button></div></div>
    <div id="bRep"><div class="scroll"><table><thead><tr><th>Budowa · kto i ile</th><th class="n">Osób</th><th class="n">Dniówek</th><th class="n">Godzin</th><th class="n">Koszt robocizny</th></tr></thead>
    <tbody>${repRows || '<tr><td colspan="5" class="mut">Brak przepracowanych godzin w tym miesiącu.</td></tr>'}</tbody>
    <tfoot><tr><th>Razem</th><th></th><th></th><th class="n">${C.fmtH(tot)}</th><th class="n">${Math.round(rep.reduce((a, r) => a + r.cost, 0)).toLocaleString('pl-PL')} zł</th></tr></tfoot></table></div>
    <p class="sm mut">Koszt = godziny × stawka godzinowa pracownika (ustawiasz w zakładce Pracownicy).</p></div>
    <h3>Lista budów</h3><div class="row"><div><button class="pri" id="bAdd">+ Dodaj budowę</button></div></div>
    <div id="bList">${D.budowy.map(b => `<div class="card"><div class="row" style="align-items:center"><div style="flex:3 1 220px"><b>${esc(b.name)}</b> ${Number(b.active) === 0 ? '<span class="tag">zakończona</span>' : ''}<div class="sm mut">${esc(b.address || '')}</div>
      <div class="sm">${C.parsePoly(b.poly) ? `<span class="tag g">obszar: ${C.parsePoly(b.poly).length} punktów</span> · <a href="https://www.google.com/maps?q=${encodeURIComponent(b.lat + ',' + b.lng)}" target="_blank" rel="noopener">mapa</a>` : b.lat !== '' && b.lat != null ? `${esc(b.lat)}, ${esc(b.lng)} · promień ${esc(b.radius || 200)} m · <a href="https://www.google.com/maps?q=${encodeURIComponent(b.lat + ',' + b.lng)}" target="_blank" rel="noopener">mapa</a>` : '<span class="tag r">brak obszaru – GPS nie przypisze</span>'}</div></div>
      <div style="flex:0 0 auto"><button data-e="${esc(b.id)}">Edytuj</button></div></div></div>`).join('') || '<p class="mut">Nie dodano jeszcze żadnej budowy.</p>'}</div>`;
  $('bM').onchange = e => { selMonth = e.target.value || selMonth; rBud(); };
  $('bPr').onclick = () => printHtml(`<div class="pg"><h2>Godziny na budowach – ${esc(monthTitle(selMonth))}</h2><p>FHU „Ele-and” s.c.</p>${$('bRep').innerHTML}</div>`);
  $('bAdd').onclick = () => siteForm({ id: 'b' + uid(), name: '', address: '', lat: '', lng: '', radius: 100, active: 1, poly: '' }, true);
  $('bList').onclick = e => { const b = e.target.closest('button[data-e]'); if (b) siteForm(Object.assign({}, D.budowy.find(x => x.id === b.dataset.e))); };
}
let emap = null;
function siteForm(b, isNew) {
  let poly = C.parsePoly(b.poly) || [];
  const hist = [];
  const setPoly = np => { hist.push(poly); poly = np; };
  let shape = poly.length || isNew ? 'poly' : 'circle';
  let center = b.lat !== '' && b.lat != null ? [Number(b.lat), Number(b.lng)] : null;
  modal(`<h2>${isNew ? 'Nowa budowa' : 'Edytuj budowę'}</h2>
    <label for="fN">Nazwa</label><input id="fN" value="${esc(b.name)}" placeholder="np. Jagodowa 13 kl. 1–2">
    <label for="fA">Adres</label><div class="row" style="flex-wrap:nowrap"><input id="fA" value="${esc(b.address)}" placeholder="Jagodowa 13, Kraków" style="flex:1 1 auto"><button id="fFind" style="flex:0 0 auto">Szukaj</button></div>
    <div class="seg" style="display:flex;gap:4px;margin:14px 0 8px;background:var(--soft);border-radius:12px;padding:4px">
      <button id="sPoly" style="flex:1;border:0">Obszar (wielokąt)</button><button id="sCirc" style="flex:1;border:0">Promień</button></div>
    <div id="emap" style="height:min(55vh,440px);border-radius:14px;border:1px solid var(--line);touch-action:none"></div>
    <p id="fHint" class="sm mut" style="margin:6px 0"></p>
    <div class="row" id="polyBtns"><button id="fUndo">Cofnij</button><button id="fClr" class="dan">Wyczyść obszar</button></div>
    <div id="circBox"><label for="fR">Promień (m)</label><input id="fR" type="number" inputmode="numeric" value="${esc(b.radius || 100)}"></div>
    <button id="fG" style="margin-top:8px">📍 Pokaż moją lokalizację</button>
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="fAct" type="checkbox" style="width:22px;min-height:22px" ${Number(b.active) !== 0 ? 'checked' : ''}> Budowa aktywna</label>
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="fGrp" type="checkbox" style="width:22px;min-height:22px" ${b.grp === 'kons' ? 'checked' : ''}> Należy do Konserwacji Oświecenia (osobne rozliczenie)</label>
    <div class="row" style="margin-top:16px">${isNew ? '' : '<button class="dan" id="fDel">Usuń</button>'}<button id="fCan">Anuluj</button><button class="pri" id="fOk">Zapisz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  let layer = null, me = null;
  const draw = () => {
    if (!emap) return;
    if (layer) layer.remove();
    layer = L.layerGroup().addTo(emap);
    $('sPoly').style.background = shape === 'poly' ? 'var(--bg)' : 'transparent';
    $('sCirc').style.background = shape === 'circle' ? 'var(--bg)' : 'transparent';
    $('sPoly').style.fontWeight = shape === 'poly' ? '700' : '400'; $('sCirc').style.fontWeight = shape === 'circle' ? '700' : '400';
    $('polyBtns').classList.toggle('hide', shape !== 'poly'); $('circBox').classList.toggle('hide', shape !== 'circle');
    if (shape === 'poly') {
      $('fHint').textContent = poly.length < 3 ? `Stukaj w rogi budynku lub klatek – potrzeba min. 3 punktów (jest ${poly.length}).` : `Obszar: ${poly.length} punktów. Stuknij, żeby dodać punkt · przeciągnij punkt, żeby przesunąć · przytrzymaj punkt, żeby usunąć.`;
      if (poly.length >= 2) L.polygon(poly, { color: '#00a862', weight: 2, fillOpacity: .2 }).addTo(layer);
      poly.forEach((v, i) => {
        const m = L.marker(v, { draggable: true, icon: L.divIcon({ className: '', html: '<div style="width:22px;height:22px;border-radius:50%;background:#00a862;border:3px solid #fff;box-shadow:0 1px 4px #0006"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(layer);
        m.on('dragend', e => { const ll = e.target.getLatLng(); const np = poly.slice(); np[i] = [+ll.lat.toFixed(6), +ll.lng.toFixed(6)]; setPoly(np); draw(); });
        m.on('contextmenu', () => { const np = poly.slice(); np.splice(i, 1); setPoly(np); draw(); });
      });
    } else {
      $('fHint').textContent = center ? 'Stuknij w mapę, żeby przesunąć środek. Promień zmienisz poniżej.' : 'Stuknij w mapę w miejscu budowy.';
      if (center) L.circle(center, { radius: Number($('fR').value) || 100, color: '#00a862', weight: 2, fillOpacity: .15 }).addTo(layer);
    }
  };
  $('sPoly').onclick = () => { shape = 'poly'; draw(); };
  $('sCirc').onclick = () => { shape = 'circle'; if (!center && poly.length) center = C.centroid(poly); draw(); };
  $('fR').oninput = draw;
  $('fUndo').onclick = () => { if (hist.length) poly = hist.pop(); draw(); };
  $('fClr').onclick = () => { setPoly([]); draw(); };
  $('fFind').onclick = guard(async () => {
    const q = $('fA').value.trim(); if (!q) return toast('Wpisz adres');
    $('fFind').textContent = '…';
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=pl&q=' + encodeURIComponent(/krak|wielicz|skaw|niepoł/i.test(q) ? q : q + ', Kraków'));
      const j = await r.json();
      if (!j.length) toast('Nie znaleziono adresu – przesuń mapę ręcznie');
      else { emap.setView([+j[0].lat, +j[0].lon], 18); if (shape === 'circle' && !center) { center = [+(+j[0].lat).toFixed(6), +(+j[0].lon).toFixed(6)]; draw(); } }
    } finally { $('fFind').textContent = 'Szukaj'; }
  });
  $('fG').onclick = async () => {
    $('fG').textContent = 'Ustalam…'; const p = await getPos(); $('fG').textContent = '📍 Pokaż moją lokalizację';
    if (!p) return toast('Brak lokalizacji – włącz GPS i zezwól przeglądarce');
    emap.setView([p.lat, p.lng], 18);
    if (me) me.remove(); me = L.circleMarker([p.lat, p.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2a6df4', fillOpacity: 1 }).addTo(emap).bindTooltip('Tu jesteś (±' + p.acc + ' m)');
    if (shape === 'circle') { center = [p.lat, p.lng]; draw(); }
  };
  loadLeaflet().then(() => {
    if (!$('emap')) return;
    if (emap) { emap.remove(); emap = null; }
    emap = L.map('emap', { tap: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, attribution: '© OpenStreetMap' }).addTo(emap);
    // inne budowy jako tło, żeby nie nachodzić na sąsiednie obszary
    D.budowy.filter(x => x.id !== b.id).forEach(x => { const pp = C.parsePoly(x.poly); if (pp) L.polygon(pp, { color: '#888', weight: 1, dashArray: '4', fillOpacity: .05, interactive: false }).addTo(emap).bindTooltip(esc(x.name)); else if (x.lat !== '' && x.lat != null) L.circle([+x.lat, +x.lng], { radius: +x.radius || 100, color: '#888', weight: 1, dashArray: '4', fillOpacity: .05, interactive: false }).addTo(emap); });
    if (poly.length >= 3) emap.fitBounds(poly, { padding: [30, 30], maxZoom: 19 });
    else if (center) emap.setView(center, 18);
    else emap.setView([50.06, 19.94], 12);
    emap.on('click', e => {
      const pt = [+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)];
      if (shape === 'poly') setPoly(C.insertVertex(poly, pt)); else center = pt;
      draw();
    });
    setTimeout(() => emap && emap.invalidateSize(), 200);
    draw();
  }).catch(e => { $('emap').innerHTML = `<p style="padding:16px">${esc(e.message)}</p>`; });
  const closeEd = () => { if (emap) { emap.remove(); emap = null; } closeMod(); };
  $('fCan').onclick = closeEd;
  if ($('fDel')) $('fDel').onclick = guard(async () => { if (!confirmIn('fDel')) return; await del('budowy', b.id); closeEd(); rBud(); });
  $('fOk').onclick = guard(async () => {
    if (!$('fN').value.trim()) return toast('Podaj nazwę');
    if (shape === 'poly' && poly.length && poly.length < 3) return toast('Obszar musi mieć co najmniej 3 punkty');
    const usePoly = shape === 'poly' && poly.length >= 3;
    const c = usePoly ? C.centroid(poly) : center;
    Object.assign(b, { name: $('fN').value.trim(), address: $('fA').value.trim(), poly: usePoly ? JSON.stringify(poly) : '',
      lat: c ? +c[0].toFixed(6) : '', lng: c ? +c[1].toFixed(6) : '', radius: Number($('fR').value) || 100, active: $('fAct').checked ? 1 : 0, grp: $('fGrp').checked ? 'kons' : '' });
    $('fOk').textContent = 'Zapisuję…';
    await save('budowy', b);
    conf.budowy = D.budowy; store.set('conf', conf);
    closeEd(); rBud(); toast('Zapisano');
  });
}
function confirmIn(id) { const b = $(id); if (b.dataset.c) return true; b.dataset.c = 1; b.textContent = 'Na pewno? Kliknij ponownie'; return false; }

const TILE_ICO = {
  wlz: '<path d="M4 20h16"/><path d="M6 16c3-6 5-9 7-8s-2 6 0 6 3-4 5-4"/>',
  zad: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12l3 3 5-6"/>',
  ewid: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4v-1h6v1M9 12l2 2 4-4"/>',
  budowy: '<path d="M4 21V8l8-5 8 5v13"/><path d="M9 21v-6h6v6"/>',
  mapa: '<circle cx="12" cy="11" r="3"/><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/>',
  prac: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14c2.8 0 5 2.2 5 5"/>',
  sprzet: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.6-.4-.4-2.6z"/>',
  ust: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'
};
function rWiecej() {
  const svg = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${TILE_ICO[k] || ''}</svg>`;
  const tiles = [['ewid', 'Ewidencja'], ['prac', 'Pracownicy'], ['wlz', 'Podpisy WLZ'], ['zad', 'Zadania'], ['budowy', 'Budowy'], ['mapa', 'Mapa'], ['sprzet', 'Sprzęt i auta']];
  $('pm').innerHTML = `<div class="tgrid">${tiles.map(([k, n]) => `<button class="tl" data-go="${k}">${svg(k)}<b>${n}</b></button>`).join('')}</div>
    <div class="card mlist">
      <div class="who" style="padding:8px 0 12px">${av(S.bossName || 'Mateusz')}<div><b>${esc(S.bossName || 'Mateusz')}</b><div class="sm mut">${esc(S.email || 'biuro.eleand@gmail.com')}</div></div></div>
      <button data-go="ust">${svg('ust')}<span>Ustawienia</span><i>→</i></button>
      <button id="wTerm"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="6" y="2" width="12" height="20" rx="2"/><circle cx="12" cy="17" r="1"/></svg><span>Tryb terminala (odbijanie)</span><i>→</i></button>
      <button id="wRef"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg><span>Odśwież dane</span><i>→</i></button>
    </div>`;
  $('pm').querySelectorAll('[data-go]').forEach(b => b.onclick = () => goTab(b.dataset.go));
  $('wTerm').onclick = () => $('pBack').click(); $('wRef').onclick = () => $('pRef').click();
}


/* ---- Panel: Podpisy WLZ ---- */
let wlzSel = '', wlzView = 'lista', wlzPrDate = true;

/* ---- import z narzędzia „WLZ podpisy” (plik .json z przycisku „Eksport do Czas pracy”) ---- */
function wlzWho(inst) {
  const t = String(inst || '').trim().toLowerCase(); if (!t) return '';
  if (t.startsWith('mat')) return 'szef';
  const p = D.pracownicy.find(x => String(x.name || '').toLowerCase().slice(0, 3) === t.slice(0, 3));
  return p ? p.id : '';
}
function wlzFromExport(x) {
  if (!x || x.kind !== 'wlz-podpisy-export' || !x.z || !x.z.id) throw new Error('To nie jest plik eksportu z „WLZ podpisy”.');
  const z = x.z, items = z.items || [], key = {};
  items.forEach((it, i) => key[it.k] = 'c' + i);
  const bud = { id: String(z.id), name: String(z.name || '').replace(/^ul\.\s*/i, ''), site: '', addr: z.adres2 || '', coop: z.inwestor || '', flats: z.aptsText || '',
    cols: items.map(it => it.label + (it.t === 'dzw' ? ' (dzwonek)' : it.t === 'txt' ? ' (nr)' : '')).join('\n'), active: z.closed ? 0 : 1, created: Date.parse(z.createdAt) || Date.now() };
  const nm = q => String(q || '').toLowerCase().replace(/^ul\.\s*/, '').replace(/\s+/g, ' ').trim();
  const same = D.wlz_bud.find(b => b.id !== bud.id && nm(b.name) === nm(bud.name) && !D.wlz_rows.some(r => r.bud === b.id));
  if (same && !D.wlz_bud.some(b => b.id === bud.id)) bud.id = same.id; // ręcznie założony, pusty budynek o tej nazwie – import do niego
  const old = D.wlz_bud.find(b => b.id === bud.id); if (old) { bud.site = old.site || ''; if (old.name) bud.name = old.name; }
  const wp = x.wp || {}, tm = x.tm || {}, rows = [], plan = {};
  let skip = 0;
  Object.keys(Object.assign({}, wp, tm)).forEach(apt => {
    const w = wp[apt], t = tm[apt] || {};
    if (t.at) { const dt = new Date(t.at), date = C.ymd(dt), time = C.pad(dt.getHours()) + ':' + C.pad(dt.getMinutes()), k = date + ' ' + time;
      (plan[k] = plan[k] || { id: 'wp_' + bud.id + '_' + date.replace(/-/g, '') + time.replace(':', ''), bud: bud.id, date, time, flats: [], note: '' }).flats.push(apt); }
    const na = t.noAccess && !t.at ? (t.note || WLZ_NA[0]) : '';
    if (!w && !na) return;
    const v = {}; Object.entries((w && w.v) || {}).forEach(([k, val]) => { if (key[k]) v[key[k]] = val; });
    const sig = w && w.sig && w.sig.s && w.sig.s.length ? w.sig : null;
    const row = { id: bud.id + '_' + apt, bud: bud.id, flat: String(apt), status: sig ? 'ok' : na ? 'brak' : 'bez', vals: JSON.stringify(v), sig: sig ? JSON.stringify(sig) : '', signer: (w && w.signer) || '',
      who: wlzWho(w && w.inst), ts: Date.parse((w && w.updatedAt) || t.updatedAt) || Date.now(), note: (w && w.note) || '', na, doneAt: w && w.doneAt ? Date.parse(w.doneAt) || '' : '', contact: '{}' };
    const ex = D.wlz_rows.find(r => r.id === row.id);
    if (ex && Number(ex.ts) > row.ts) { skip++; return; } // w nowym narzędziu jest nowszy wpis – zostawiamy
    rows.push(row);
  });
  return { bud, rows, plan: Object.values(plan).map(p => Object.assign(p, { flats: p.flats.sort((a, b) => a - b).join(', ') })), skip };
}
async function wlzImportFile(file) {
  let x; try { x = JSON.parse(await file.text()); } catch (e) { return toast('Nie mogę odczytać pliku'); }
  let r; try { r = wlzFromExport(x); } catch (e) { return toast(e.message); }
  const signed = r.rows.filter(q => q.sig).length;
  if (!confirm(`Import: ${r.bud.name}\n${r.rows.length} mieszkań (podpisanych ${signed})${r.plan.length ? ', terminów w harmonogramie: ' + r.plan.length : ''}${r.skip ? '\nPominięte (nowsze w tym narzędziu): ' + r.skip : ''}\n\nTe same mieszkania zostaną nadpisane, nic się nie zdubluje. Importować?`)) return;
  toast('Importuję…', 60000);
  try {
    for (let i = 0; i < r.rows.length || i === 0; i += 40)
      await api({ action: 'wlz_import', admin: adminPw, bud: i === 0 ? r.bud : null, plan: i === 0 ? r.plan : [], rows: r.rows.slice(i, i + 40) });
  } catch (e) { return toast('Import przerwany – spróbuj ponownie (nic się nie zdubluje)'); }
  const bi = D.wlz_bud.findIndex(b => b.id === r.bud.id); if (bi >= 0) D.wlz_bud[bi] = r.bud; else D.wlz_bud.push(r.bud);
  r.rows.forEach(q => { const k = D.wlz_rows.findIndex(o => o.id === q.id); if (k >= 0) D.wlz_rows[k] = q; else D.wlz_rows.push(q); });
  r.plan.forEach(q => { const k = D.wlz_plan.findIndex(o => o.id === q.id); if (k >= 0) D.wlz_plan[k] = q; else D.wlz_plan.push(q); });
  wlzSel = r.bud.id; wlzOpen = true; wlzView = 'lista'; rWlz(); toast(`Zaimportowano ${r.rows.length} mieszkań – ${r.bud.name}`);
}
let wlzOpen = false;
function rWlz() {
  const buds = D.wlz_bud.slice().sort((a, b) => (Number(b.active) !== 0) - (Number(a.active) !== 0) || String(b.created || '').localeCompare(String(a.created || '')));
  if (wlzSel && !buds.find(b => b.id === wlzSel)) { wlzSel = ''; wlzOpen = false; }
  const row = (b, f) => D.wlz_rows.find(r => r.bud === b && String(r.flat) === String(f));
  const stats = b => { const f = wlzFlats(b), S0 = x => wlzState(row(b.id, x.n), b);
    return { f, ok: f.filter(x => S0(x) === 'signed').length, br: f.filter(x => S0(x) === 'na' || S0(x) === 'inc').length, bz: f.filter(x => S0(x) === 'partial').length }; };
  const card = b => { const t = stats(b), st = Number(b.active) === 0 ? ['tag g', 'zakończona'] : t.ok ? ['tag y', 'w trakcie'] : ['tag', 'planowana'];
    return `<button class="card wcard" data-wb="${esc(b.id)}"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(b.name)}</b><span class="${st[0]}">${st[1]}</span></div><div class="sm mut">${t.ok} z ${t.f.length} podpisanych${t.br ? ' · do ustalenia ' + t.br : ''}</div><div class="wbar" style="margin-top:8px"><i style="width:${t.f.length ? t.ok / t.f.length * 100 : 0}%"></i></div></button>`; };
  const b = wlzOpen ? buds.find(x => x.id === wlzSel) : null;
  if (!b) {
    $('pm').innerHTML = `<div style="display:flex;align-items:center;gap:8px;margin:4px 0 10px"><h3 style="margin:0;flex:1">Budynki</h3><button id="wImp" class="sm">⇪ Import</button><button id="wNew" class="sm">+ Budynek</button><input type="file" id="wImpF" accept=".json,application/json" hidden></div>
      ${buds.length ? `<div class="wcards" style="margin-top:0">${buds.map(card).join('')}</div>` : '<div class="card"><b>Dodaj pierwszy budynek</b><p class="sm mut">Pracownicy zbierają podpisy na telefonie firmowym (sam PIN), Ty – w budynku przyciskiem „Zbieraj podpisy”.</p></div>'}`;
    $('wNew').onclick = () => { wlzSel = ''; wlzOpen = true; wlzView = 'ust'; $('pm').innerHTML = '<div id="wBody"></div>'; wlzEdit(null); };
    $('wImp').onclick = () => $('wImpF').click();
    $('wImpF').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) wlzImportFile(f); };
    $('pm').querySelectorAll('[data-wb]').forEach(x => x.onclick = () => { wlzSel = x.dataset.wb; wlzOpen = true; wlzView = 'lista'; rWlz(); });
    return;
  }
  const t = stats(b), act = Number(b.active) !== 0;
  const subs = [['lista', 'Mieszkania'], ['plan', 'Terminy'], ['tab', 'Tabela'], ['druk', 'Druk'], ['ust', 'Ustawienia']];
  const head = `<div style="display:flex;align-items:center;gap:10px;margin:4px 0 12px"><button id="wUp" aria-label="Wróć do listy budynków" style="flex:0 0 48px;font-size:20px">←</button><div style="flex:1;min-width:0"><h3 style="margin:0">${esc(b.name)}</h3><div class="sm mut">${esc(b.addr || b.coop || '')}</div></div></div>`;
  let top = '';
  if (wlzView === 'lista') {
    const today = new Set(); D.wlz_plan.filter(x => x.bud === b.id && x.date === C.ymd(new Date())).forEach(x => wlzFlats({ flats: x.flats }).forEach(f => today.add(f.n)));
    const planned = new Set(); D.wlz_plan.filter(x => x.bud === b.id && x.date >= C.ymd(new Date())).forEach(x => wlzFlats({ flats: x.flats }).forEach(f => planned.add(f.n)));
    top = `<div class="wkpi"><div><span>Podpisane</span><b>${t.ok} / ${t.f.length}</b></div><div><span>Do ustalenia</span><b style="${t.br ? 'color:var(--r)' : ''}">${t.br}</b></div></div>
      ${act ? '<button class="pri" id="wSign" style="width:100%;min-height:52px;font-size:17px;margin-bottom:12px">✍️ Zbieraj podpisy</button>' : ''}
      <div class="wgrid wpgrid">${t.f.map(f => { const r = row(b.id, f.n), s2 = wlzState(r, b); return `<button class="wapt ${s2}${planned.has(f.n) && (s2 === 'empty' || s2 === 'partial') ? ' plan' : ''}${r && r.note ? ' note' : ''}" data-pf="${esc(f.n)}"><b>${esc(f.n)}</b>${today.has(f.n) && s2 !== 'signed' ? '<em>dziś</em>' : ''}</button>`; }).join('')}</div>
      <div class="ecall" style="margin:8px 0 12px"><span><i style="background:#dceee1;border:1px solid #2f7d4f"></i>podpisane</span><span><i style="background:#f1e6cf;border:1px solid #8a5a0b"></i>bez podpisu</span><span><i style="background:#fff;border:2px solid var(--r)"></i>do ustalenia</span><span><i style="background:#fff;border:2px dashed #b4630f"></i>ma termin</span></div>
      <div class="wsub">${subs.slice(1).map(([k, n]) => `<button data-wv="${k}">${n}</button>`).join('')}</div>`;
  } else top = `<div style="display:flex;align-items:center;gap:10px;margin:0 0 10px"><button data-wv="lista" class="sm">← Mieszkania</button><b style="font-size:17px">${esc((subs.find(x => x[0] === wlzView) || [])[1] || '')}</b></div>`;
  $('pm').innerHTML = head + top + '<div id="wBody"></div>';
  $('wUp').onclick = () => { wlzOpen = false; rWlz(); };
  $('pm').querySelectorAll('[data-wv]').forEach(x => x.onclick = () => { wlzView = x.dataset.wv; rWlz(); });
  if ($('wSign')) $('wSign').onclick = () => bossWlz(b);
  $('pm').querySelectorAll('[data-pf]').forEach(x => x.onclick = () => { if (!act) return toast('Budynek zakończony – włącz „Aktywny” w Ustawieniach'); bossFlat(b, x.dataset.pf); });
  if (wlzView === 'lista') return;
  if (wlzView === 'ust') return wlzEdit(b);
  if (wlzView === 'plan') return wlzPlanView(b);
  if (wlzView === 'druk') return wlzPrintView(b);
  const cols = wlzCols(b), flats = wlzFlats(b);
  $('wBody').innerHTML = `<div class="scroll"><table class="wtab"><thead><tr><th>Nr</th>${cols.map(c => `<th>${esc(c.n)}</th>`).join('')}<th>Status</th><th>Kiedy · kto</th><th>Podpis</th><th></th></tr></thead><tbody>
    ${flats.map(f => { const r = row(b.id, f.n), v = C.jp(r && r.vals) || {}, s0 = wlzState(r, b), st = r && s0 !== 'empty' && WLZ_ST[s0];
      return `<tr><td><b>${esc(f.n)}</b>${f.kl ? `<div class="sm mut">kl. ${esc(f.kl)}</div>` : ''}</td>${cols.map(c => `<td>${wlzVal(c, v[c.id])}</td>`).join('')}
        <td>${st ? `<span class="tag ${st[0]}">${st[1]}</span>` : ''}${r && r.na ? `<div class="sm" style="color:var(--r)">${esc(r.na)}</div>` : ''}${r && r.note ? `<div class="sm mut">${esc(r.note)}</div>` : ''}</td>
        <td class="sm">${r ? esc(new Date(Number(r.ts)).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })) + '<br>' + esc(empName(r.who) || '') : ''}</td>
        <td>${sigSvg(sigOf(r), 36)}${r && r.signer ? `<div class="sm mut">${esc(r.signer)}</div>` : ''}</td>
        <td>${r ? `<button data-wdel="${esc(r.id)}" class="sm">Usuń wpis</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
  $('wBody').querySelectorAll('[data-wdel]').forEach(x => x.onclick = guard(async () => { if (!confirmIn2(x)) return; await del('wlz_rows', x.dataset.wdel); rWlz(); }));
}
function wlzEdit(b) {
  const nb = !b; b = b || { id: 'w' + uid(), name: '', site: '', addr: '', coop: '', flats: '', cols: WLZ_COLS_DEF, active: 1, created: Date.now() };
  const html = `<div class="card"><h3 style="margin-top:0">${nb ? 'Nowy budynek' : 'Ustawienia budynku'}</h3>
    <div class="row"><div><label for="wbN">Nazwa (np. Jagodowa 11)</label><input id="wbN" value="${esc(b.name)}"></div><div><label for="wbS">Budowa (do kosztów i odbić)</label><select id="wbS">${siteOptions(b.site)}</select></div></div>
    <div class="row"><div><label for="wbA">Adres na wydruku</label><input id="wbA" value="${esc(b.addr || '')}" placeholder="ul. Jagodowa 11, Kraków"></div><div><label for="wbC">Spółdzielnia / zarządca</label><input id="wbC" value="${esc(b.coop || '')}" placeholder="SM Ruczaj-Zaborze"></div></div>
    <label for="wbF">Mieszkania – jedna klatka w linii, zakresy z myślnikiem</label><textarea id="wbF" rows="4" placeholder="1: 1-8&#10;2: 9-16">${esc(b.flats || '')}</textarea>
    <p class="sm mut">Np. „1: 1-8” = klatka 1, mieszkania 1–8. Bez klatek wystarczy „1-16”. Pojedyncze numery po przecinku: „1-10, 12, 12A”.</p>
    <label for="wbK">Co wykonano – kolumny tabeli (jedna w linii)</label><textarea id="wbK" rows="6">${esc(b.cols || WLZ_COLS_DEF)}</textarea>
    <p class="sm mut">Dopisek „(nr)” na końcu = pole do wpisania (np. numer klucza), reszta to kratki do odhaczenia.</p>
    <label class="chk"><input type="checkbox" id="wbAct" ${Number(b.active) !== 0 ? 'checked' : ''}> Aktywny – widoczny na telefonie firmowym</label>
    <div class="row" style="margin-top:10px"><div><button class="pri" id="wbOk">Zapisz</button></div>${nb ? '<div><button id="wbX">Anuluj</button></div>' : `<div><button class="dan" id="wbDel">Usuń budynek</button></div>`}</div></div>`;
  if (nb) $('pm').innerHTML = html; else $('wBody').innerHTML = html;
  $('wbOk').onclick = guard(async () => {
    if (!$('wbN').value.trim()) return toast('Podaj nazwę');
    if (!wlzFlats({ flats: $('wbF').value }).length) return toast('Wpisz mieszkania');
    Object.assign(b, { name: $('wbN').value.trim(), site: $('wbS').value, addr: $('wbA').value.trim(), coop: $('wbC').value.trim(), flats: $('wbF').value.trim(), cols: $('wbK').value.trim() || WLZ_COLS_DEF, active: $('wbAct').checked ? 1 : 0 });
    await save('wlz_bud', b); wlzSel = b.id; wlzView = 'lista'; toast('Zapisano'); rWlz();
  });
  if ($('wbX')) $('wbX').onclick = () => { wlzView = 'lista'; rWlz(); };
  if ($('wbDel')) $('wbDel').onclick = guard(async () => { if (!confirmIn2($('wbDel'))) return; await del('wlz_bud', b.id); wlzSel = ''; wlzView = 'lista'; rWlz(); });
}
function wlzPlanView(b) {
  const list = D.wlz_plan.filter(x => x.bud === b.id).sort((x, y) => (x.date + x.time) < (y.date + y.time) ? -1 : 1);
  const today = C.ymd(new Date());
  $('wBody').innerHTML = `<div class="card"><b>Dodaj do harmonogramu</b><div class="row"><div><label for="wpD">Dzień</label><input type="date" id="wpD" value="${today}"></div><div><label for="wpT">Godzina</label><input type="time" id="wpT" value="08:00"></div><div><label for="wpF">Mieszkania</label><input id="wpF" placeholder="1, 2"></div></div>
    <label for="wpN">Uwaga (opcjonalnie)</label><input id="wpN"><div class="row" style="margin-top:8px"><div><button class="pri" id="wpOk">Dodaj</button></div></div>
    <p class="sm mut">Pracownicy widzą dzisiejszy harmonogram na telefonie firmowym po odbiciu wejścia i w „Podpisy WLZ”.</p></div>
    ${list.length ? `<div class="scroll"><table><tbody>${list.map(x => `<tr class="${String(x.date) < today ? 'mut' : ''}"><td class="nowrap">${dmy(x.date)}</td><td>${esc(x.time || '')}</td><td><b>m. ${esc(x.flats)}</b>${x.note ? ` <span class="sm mut">${esc(x.note)}</span>` : ''}</td><td><button data-wpdel="${esc(x.id)}">Usuń</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Harmonogram pusty.</p>'}`;
  $('wpOk').onclick = guard(async () => { if (!$('wpD').value || !$('wpF').value.trim()) return toast('Podaj dzień i mieszkania');
    await save('wlz_plan', { id: 'wp' + uid(), bud: b.id, date: $('wpD').value, time: $('wpT').value, flats: $('wpF').value.trim(), note: $('wpN').value.trim() }); toast('Dodano'); rWlz(); });
  $('wBody').querySelectorAll('[data-wpdel]').forEach(x => x.onclick = guard(async () => { await del('wlz_plan', x.dataset.wpdel); rWlz(); }));
}
function wlzVal(c, v, pr) {
  if (c.t === 'txt') return esc(v || '');
  if (c.t === 'dzw') { const x = WLZ_DZW.find(z => z[0] === v); return x ? esc(x[3]) : ''; }
  if (v === true) return pr ? 'TAK' : '<span style="color:var(--g);font-weight:700">TAK</span>';
  if (v === false) return pr ? 'NIE' : '<span style="color:var(--r);font-weight:700">NIE</span>';
  if (v === 'ist') { const w = String(c.n).trim().split(/\s+/)[0].toLowerCase(); return /(a|i)$/.test(w) ? 'istniejąca' : /(o|e|um|ę)$/.test(w) ? 'istniejące' : 'istniejący'; }
  return '';
}
function wlzTableHtml(b, withDate) {
  const cols = wlzCols(b), flats = wlzFlats(b);
  const row = f => D.wlz_rows.find(r => r.bud === b.id && String(r.flat) === String(f));
  return `<div class="wpr"><div class="wprh"><img src="logo.png" alt=""><div><b>${esc(b.addr || b.name)}</b><span>Potwierdzenie wykonania prac – remont WLZ${b.coop ? ' · ' + esc(b.coop) : ''}</span></div></div>
    <table><thead><tr><th>Nr</th>${cols.map(c => `<th>${esc(c.n)}</th>`).join('')}${withDate ? '<th>Data</th>' : ''}<th style="width:30%">Podpis lokatora / uwagi</th></tr></thead><tbody>
    ${flats.map(f => { const r = row(f.n), v = C.jp(r && r.vals) || {};
      const sg = sigOf(r), sig = sg ? sigSvg(sg, 34) + (r.note ? `<div class="wg">${esc(r.note)}</div>` : '') : r && r.na ? '<span class="wr">pomimo prób nie udostępniono mieszkania</span>' : r && r.note ? `<span class="wg">${esc(r.note)}</span>` : '';
      const dt = r && !r.na && (r.doneAt || r.ts) ? new Date(Number(r.doneAt || r.ts)) : null;
      return `<tr><td><b>${esc(f.n)}</b></td>${cols.map(c => `<td>${wlzVal(c, v[c.id], true)}</td>`).join('')}${withDate ? `<td class="nowrap">${dt ? esc(dt.toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })) : ''}</td>` : ''}<td>${sig}</td></tr>`; }).join('')}</tbody></table>
    <p class="wprf">FHU „Ele-and” s.c. • ul. Reduta 48/90, 31-241 Kraków • NIP 6831003406 • tel. 793 244 955 • biuro.eleand@gmail.com</p></div>`;
}
function wlzPrintView(b) {
  $('wBody').innerHTML = `<label class="chk"><input type="checkbox" id="wpDate" ${wlzPrDate ? 'checked' : ''}> Pokaż datę i godzinę wykonania</label>
    <div class="row"><div><button class="pri" id="wPr">Drukuj / zapisz PDF</button></div></div><div class="card" style="overflow:auto">${wlzTableHtml(b, wlzPrDate)}</div>`;
  $('wpDate').onchange = () => { wlzPrDate = $('wpDate').checked; wlzPrintView(b); };
  $('wPr').onclick = () => { $('print').innerHTML = `<div class="pg land">${wlzTableHtml(b, wlzPrDate)}</div>`; setTimeout(() => window.print(), 150); };
}

/* ---- Panel: Zadania na dziś ---- */
function rZad() {
  const emps = D.pracownicy.filter(p => Number(p.active) !== 0 && crewOk(p));
  const tmr = C.ymd(new Date(Date.now() + 864e5)), today = C.ymd(new Date());
  const who = t => String(t.emps || 'all') === 'all' ? 'wszyscy' : String(t.emps).split(',').map(i => (empName(i) || '?').split(' ')[0]).join(', ');
  const open = D.zadania.filter(t => !t.doneTs).sort((a, b) => String(a.date) < String(b.date) ? -1 : 1);
  const done = D.zadania.filter(t => t.doneTs && Date.now() - Number(t.doneTs) < 14 * 864e5).sort((a, b) => b.doneTs - a.doneTs);
  $('pm').innerHTML = `<div class="card"><b>Nowe zadanie</b><textarea id="zT" rows="2" placeholder="np. Zabrać drabinę 3 m z magazynu" style="margin-top:8px"></textarea>
    <label>Dla kogo</label><div class="zchips">${emps.map(p => `<button data-ze="${esc(p.id)}">${esc(p.name.split(' ')[0])}</button>`).join('')}<button data-ze="all" class="on">Wszyscy</button></div>
    <div class="row"><div><label for="zD">Pokaż od dnia</label><input type="date" id="zD" value="${tmr}"></div><div style="flex:0 0 auto"><button class="pri" id="zOk">Dodaj zadanie</button></div></div>
    <p class="sm mut">Pracownik zobaczy zadanie na telefonie firmowym po odbiciu wejścia (i po wpisaniu samego PIN-u) i odhaczy „zrobione”. Niezrobione zostają na kolejne dni. Andrzej tego nie widzi.</p></div>
    <h3>Otwarte (${open.length})</h3>${open.length ? `<div class="card plist">${open.map(t => `<div class="prow"><div class="pmid"><b>${esc(t.text)}</b><div class="sm mut">${esc(who(t))} · od ${dmy(t.date)}${String(t.date) > today ? ' (jeszcze nie widać)' : ''}</div></div><button data-zdel="${esc(t.id)}">Usuń</button></div>`).join('')}</div>` : '<p class="mut">Brak otwartych zadań.</p>'}
    <h3>Zrobione (14 dni)</h3>${done.length ? `<div class="card plist">${done.map(t => `<div class="prow"><div class="pmid"><b style="text-decoration:line-through;color:var(--mut)">${esc(t.text)}</b><div class="sm"><span class="tag g">✓ ${esc((empName(t.doneBy) || '').split(' ')[0])} · ${esc(new Date(Number(t.doneTs)).toLocaleString('pl-PL', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</span></div></div><button data-zdel="${esc(t.id)}">Usuń</button></div>`).join('')}</div>` : '<p class="mut">—</p>'}`;
  $('pm').querySelectorAll('[data-ze]').forEach(b => b.onclick = () => {
    if (b.dataset.ze === 'all') { $('pm').querySelectorAll('[data-ze]').forEach(x => x.classList.toggle('on', x === b)); return; }
    b.classList.toggle('on'); const any = [...$('pm').querySelectorAll('[data-ze]:not([data-ze="all"]).on')].length; $('pm').querySelector('[data-ze="all"]').classList.toggle('on', !any);
  });
  $('zOk').onclick = guard(async () => {
    const t = $('zT').value.trim(); if (!t) return toast('Wpisz treść zadania');
    const sel = [...$('pm').querySelectorAll('[data-ze]:not([data-ze="all"]).on')].map(x => x.dataset.ze);
    await save('zadania', { id: 'z' + uid(), text: t, emps: sel.length ? sel.join(',') : 'all', date: $('zD').value || today, doneBy: '', doneTs: '', created: Date.now() });
    toast('Dodano zadanie'); rZad();
  });
  $('pm').querySelectorAll('[data-zdel]').forEach(b => b.onclick = guard(async () => { if (!confirmIn2(b)) return; await del('zadania', b.dataset.zdel); rZad(); }));
}

/* ---- Koszty: rozliczenie budów, Konserwacja Oświecenia, podjazdy ---- */
const numIn = v => { const n = Number(String(v || '').replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const zl = v => C.zl(v) + ' zł';
let kView = 'rozl', kMonth = (() => { const d = new Date(); return d.getFullYear() + '-' + C.pad(d.getMonth() + 1); })(), kSite = '';
function carRules() { try { return JSON.parse(S.carRules || '{}') || {}; } catch (e) { return {}; } }
function costCtx() { return { emps: D.pracownicy, sites: D.budowy, punches: D.odbicia, stale: D.stale, koszty: D.koszty, podjazdy: D.podjazdy, pojazdy: D.pojazdy, carRules: carRules(), now: Date.now() }; }
const KCOLS = [['dni', 'Dni ekipy'], ['praca', 'Praca'], ['opel', 'Opel'], ['ford', 'Ford'], ['ogolne', 'Ogólne'], ['material', 'Materiały'], ['gruz', 'Gruz'], ['sprz', 'Sprzątanie'], ['stale', 'Konserw. własne'], ['podjazdy', 'Podjazdy'], ['koszt', 'Koszty'], ['przychod', 'Przychód'], ['zysk', 'Zysk przed pod.'], ['podatek', 'Podatek'], ['netto', 'Zysk na czysto']];
function costTable(rows, tot, first) {
  const cell = (r, c) => c === 'dni' ? (r.dni ? Math.round(r.dni * 10) / 10 : '') : (r[c] ? C.zl(r[c]) : '–');
  const col = (r, c) => c === 'netto' || c === 'zysk' ? `color:${r[c] < 0 ? 'var(--r)' : r[c] > 0 ? 'var(--g)' : 'inherit'};font-weight:700` : c === 'koszt' ? 'font-weight:700' : '';
  return `<div class="scroll"><table><thead><tr><th>${first || 'Budowa'}</th>${KCOLS.map(c => `<th class="n">${c[1]}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(r => `<tr><td>${r.link ? `<a href="#" data-ksite="${esc(r.id)}">${esc(r.name)}</a>` : esc(r.name)}</td>${KCOLS.map(c => `<td class="n" style="${col(r, c[0])}">${cell(r, c[0])}</td>`).join('')}</tr>`).join('')}
    ${tot ? `<tr><th>${esc(tot.name || 'Razem')}</th>${KCOLS.map(c => `<th class="n" style="${col(tot, c[0])}">${cell(tot, c[0])}</th>`).join('')}</tr>` : ''}</tbody></table></div>`;
}
const kMonths = (a, b) => { const out = []; let [y, m] = ym(a); const [y2, m2] = ym(b); while (y < y2 || (y === y2 && m <= m2)) { out.push(y + '-' + C.pad(m)); m++; if (m > 12) { m = 1; y++; } } return out; };
function sumRows(list, name) { const t = { name }; list.forEach(r => KCOLS.forEach(([c]) => { t[c] = (t[c] || 0) + (r[c] || 0); })); return t; }
function rKoszty() {
  const views = [['rozl', 'Rozliczenie miesiąca'], ['wpisy', 'Wpisy miesiąca'], ['kons', 'Konserwacja Oświecenia'], ['bud', 'Budowa – całość'], ['pod', 'Podjazdy awaryjne'], ['stale', 'Koszty stałe']];
  const head = `<div class="row" style="flex-wrap:wrap;gap:6px">${views.map(([k, n]) => `<div style="flex:0 0 auto"><button data-kv="${k}" class="${kView === k ? 'pri' : ''}">${n}</button></div>`).join('')}</div>`;
  const monthPick = kView === 'rozl' || kView === 'wpisy' ? `<div class="row"><div><label for="kM">Miesiąc</label><input id="kM" type="month" value="${kMonth}"></div></div>` : '';
  $('pm').innerHTML = head + monthPick + '<div id="kBody"></div>';
  $('pm').querySelectorAll('[data-kv]').forEach(b => b.onclick = () => { kView = b.dataset.kv; rKoszty(); });
  if ($('kM')) $('kM').onchange = () => { kMonth = $('kM').value || kMonth; rKoszty(); };
  ({ rozl: kRozl, wpisy: kWpisy, kons: kKons, bud: kBud, pod: kPod, stale: kStale })[kView]();
}
function kRozl() {
  const R = C.costReport(kMonth, costCtx());
  const zm = D.pracownicy.filter(p => Number(p.active) !== 0 && D.stale.some(x => x.kind === 'pensja' && x.target === p.id));
  const brakZm = zm.filter(p => !D.koszty.some(x => x.kind === 'pensja_zm' && x.target === p.id && x.month === kMonth));
  const autoN = D.koszty.filter(x => x.kind === 'auto' && String(x.date).slice(0, 7) === kMonth).length;
  const sent = S['costSent_' + kMonth];
  $('kBody').innerHTML = `${brakZm.length || !autoN ? `<div class="card" style="border-color:var(--y);background:var(--ys)"><b>Brakuje danych za ten miesiąc:</b><ul style="margin:6px 0 0 18px">
      ${brakZm.length ? `<li>zmienne części pensji: ${brakZm.map(p => esc(p.name)).join(', ')}</li>` : ''}${!autoN ? '<li>koszty aut (import z „Kosztów samochodowych”)</li>' : ''}</ul>
      <p class="sm">Uzupełnij w „Wpisy miesiąca”. Rozliczenie liczy się na bieżąco z tego, co jest.</p></div>` : ''}
    <h2>Rozliczenie – ${esc(monthTitle(kMonth))}</h2>
    ${R.rows.length ? costTable(R.rows.map(r => Object.assign({ link: r.id !== C.KONS && !/^__/.test(r.id) }, r)), R.tot) : '<p class="mut">Brak danych w tym miesiącu.</p>'}
    <p class="sm mut">Kliknij budowę, żeby zobaczyć ją w całości (wszystkie miesiące). Kwoty netto.</p>
    <div class="row"><div><button class="pri" id="kMail">Wyślij mailem${sent ? ' ponownie' : ''}</button></div><div><button id="kPr">Drukuj</button></div></div>
    <h3>Skąd te kwoty</h3>
    <div class="card"><b>Praca</b>${R.det.praca.length ? `<div class="scroll"><table><tbody>${R.det.praca.map(x => `<tr><td>${esc(x.name)}</td><td class="n">stała ${C.zl(x.fix)}</td><td class="n">zmienna ${C.zl(x.vr)}</td><td class="n"><b>${C.zl(x.tot)}</b></td><td class="n">${Math.round(x.days * 10) / 10} dni</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut sm">brak</p>'}
      <b>Auta</b>${R.det.auta.length ? `<div class="scroll"><table><tbody>${R.det.auta.map(x => `<tr><td>${esc(x.car)}</td><td class="n">paliwo ${C.zl(x.fuel)}</td><td class="n">inne (1/12) ${C.zl(x.other)}</td><td class="n">polisy ${C.zl(x.ins)}</td><td class="n"><b>${C.zl(x.tot)}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="mut sm">brak</p>'}
      <b>Koszty ogólne</b>${R.det.ogolne.length ? `<div class="scroll"><table><tbody>${R.det.ogolne.map(x => `<tr><td>${esc(x.name)}${x.once ? ' <span class="tag">jednorazowy</span>' : ''}</td><td class="n">${C.zl(x.amt)}</td><td class="sm">${x.split === 'heads' ? 'część na Konserwację wg liczby osób, reszta wg dni ekipy' : 'wg dni ekipy na budowach'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut sm">brak</p>'}</div>`;
  $('kBody').querySelectorAll('[data-ksite]').forEach(a => a.onclick = e => { e.preventDefault(); kSite = a.dataset.ksite; kView = 'bud'; rKoszty(); });
  $('kMail').onclick = guard(async () => { $('kMail').textContent = 'Wysyłam…'; const r = await api({ action: 'costmail', admin: adminPw, month: kMonth }); S['costSent_' + kMonth] = '1'; toast('Wysłano na ' + r.to, 5000); $('kMail').textContent = 'Wyślij mailem ponownie'; });
  $('kPr').onclick = () => { $('print').innerHTML = `<div class="pg land"><h2>Rozliczenie kosztów – ${esc(monthTitle(kMonth))}</h2>${costTable(R.rows, R.tot)}</div>`; setTimeout(() => window.print(), 100); };
}
const BUD_CAT = [['budowa', 'Materiały / inne'], ['gruz', 'Gruz'], ['sprz', 'Sprzątanie'], ['podb', 'Podatek']];
function kEntryList(kind, title, hint, withSite, withTax) {
  const cats = kind === 'budowa' ? BUD_CAT.map(c => c[0]) : [kind];
  const list = D.koszty.filter(x => cats.indexOf(x.kind) >= 0 && x.month === kMonth);
  const catN = k => (BUD_CAT.find(c => c[0] === k) || [0, ''])[1];
  return `<h3>${title}</h3><p class="sm mut">${hint}</p>
    ${list.length ? `<div class="scroll"><table><tbody>${list.map(x => `<tr><td>${withSite ? esc(x.target === C.KONS ? 'Konserwacja Oświecenia' : siteName(x.target)) + ' · ' : ''}${kind === 'budowa' ? `<span class="tag${x.kind === 'budowa' ? '' : ' y'}">${esc(catN(x.kind))}</span> ` : ''}${esc(x.name)}</td><td class="n">${C.zl(x.amount)}</td>${withTax ? `<td class="n">podatek ${C.zl(x.tax)}</td>` : ''}<td><button data-kdel="${esc(x.id)}">Usuń</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="mut sm">brak wpisów</p>'}
    <div class="row" style="align-items:flex-end">${withSite ? `<div><label>Budowa</label><select data-kf="site" data-kk="${kind}"><option value="${C.KONS}">Konserwacja Oświecenia</option>${D.budowy.filter(b => b.grp !== 'kons').map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</select></div>` : ''}
      ${kind === 'budowa' ? `<div><label>Rodzaj</label><select data-kf="cat" data-kk="${kind}">${BUD_CAT.map(c => `<option value="${c[0]}">${c[1]}</option>`).join('')}</select></div>` : ''}
      <div><label>Opis</label><input data-kf="name" data-kk="${kind}" placeholder="np. faktura nr…"></div><div><label>Kwota netto</label><input data-kf="amount" data-kk="${kind}" inputmode="decimal"></div>
      ${withTax ? `<div><label>Podatek dochodowy</label><input data-kf="tax" data-kk="${kind}" inputmode="decimal"></div>` : ''}<div style="flex:0 0 auto"><button class="pri" data-kadd="${kind}">Dodaj</button></div></div>`;
}
function kWpisy() {
  const emps = D.pracownicy.filter(p => Number(p.active) !== 0 && D.stale.some(x => x.kind === 'pensja' && x.target === p.id));
  const zmOf = (p, n) => D.koszty.find(x => x.id === 'pz_' + kMonth + '_' + p.id + '_' + n);
  const prevM = (() => { const [y, m] = ym(kMonth); const d = new Date(y, m - 2, 1); return d.getFullYear() + '-' + C.pad(d.getMonth() + 1); })();
  const isK = p => C.jp(p.cfg).costTo === 'kons';
  const autoAll = D.koszty.filter(x => x.kind === 'auto');
  $('kBody').innerHTML = `<h3>Zmienne części pensji – ${esc(monthTitle(kMonth))}</h3>
    <p class="sm mut">Pełny koszt firmy. Szara liczba w pustym polu to kwota z poprzedniego miesiąca. Wpisz 0, jeśli w tym miesiącu nie ma części zmiennej.</p>
    ${emps.map(p => [1].concat(isK(p) ? [2] : []).map(n => { const v = zmOf(p, n), pv = D.koszty.find(x => x.id === 'pz_' + prevM + '_' + p.id + '_' + n);
      return `<div class="row" style="align-items:center"><div style="flex:2 1 160px">${esc(p.name)}${isK(p) ? ` – zmienna ${n}` : ''}</div><div style="flex:1 1 120px"><input data-zm="${esc(p.id)}|${n}" inputmode="decimal" value="${v ? esc(String(v.amount).replace('.', ',')) : ''}" placeholder="${pv ? esc(String(pv.amount).replace('.', ',')) : '0'}"></div></div>`; }).join('')).join('')}
    <div class="row"><div><button class="pri" id="kZmSave">Zapisz pensje</button></div></div>
    <h3>Koszty aut – import z „Kosztów samochodowych”</h3>
    <p class="sm mut">W „Kosztach samochodowych”: Statystyki → Wszystkie samochody, Wszystkie kategorie → Pobierz Excel (.xlsx). Tutaj wskaż ten plik. Import zastępuje wcześniej zaimportowane wpisy Opla i Forda (cała historia), więc możesz go powtarzać.</p>
    <div class="row" style="align-items:center"><div><input type="file" id="kAuto" accept=".xlsx,.xls,.csv"></div></div>
    <p class="sm">Zaimportowanych wpisów aut: <b>${autoAll.length}</b>${autoAll.length ? ` · w tym miesiącu: ${autoAll.filter(x => String(x.date).slice(0, 7) === kMonth).length}` : ''}</p>
    ${kEntryList('ogolne', 'Koszty ogólne jednorazowe', 'Np. narzędzia, coś do biura – idą na budowy wg dni ekipy. Stałe miesięczne (księgowa, ZUS) są w „Koszty stałe”.', false, false)}
    ${kEntryList('budowa', 'Koszty bezpośrednie budów: materiały, gruz, sprzątanie, podatek', 'Faktury przypisane do konkretnej budowy (np. Eliot z literą budowy). Wybierz rodzaj – gruz i sprzątanie mają w rozliczeniu własne kolumny, podatek idzie do kolumny „Podatek” (odejmowany od zysku).', true, false)}
    ${kEntryList('kons', 'Konserwacja Oświecenia – koszty zmienne', 'Koszty tylko Konserwacji (poza stałymi: internet, telefon, pomieszczenie).', false, false)}
    ${kEntryList('przychod', 'Przychody', 'Faktura netto i podatek dochodowy od niej.', true, true)}`;
  $('kZmSave').onclick = guard(async () => {
    $('kZmSave').textContent = 'Zapisuję…';
    for (const inp of $('kBody').querySelectorAll('[data-zm]')) {
      const [emp, n] = inp.dataset.zm.split('|'), id = 'pz_' + kMonth + '_' + emp + '_' + n, v = String(inp.value).trim();
      const old = D.koszty.find(x => x.id === id);
      if (v === '') { if (old) await del('koszty', id); continue; }
      if (old && Number(old.amount) === numIn(v)) continue;
      await save('koszty', { id, month: kMonth, date: '', kind: 'pensja_zm', target: emp, name: 'Pensja – część zmienna ' + n, amount: numIn(v), tax: '', note: '', created: Date.now() });
    }
    toast('Zapisano pensje'); rKoszty();
  });
  $('kBody').querySelectorAll('[data-kadd]').forEach(b => b.onclick = guard(async () => {
    const k = b.dataset.kadd, f = n => $('kBody').querySelector(`[data-kk="${k}"][data-kf="${n}"]`);
    if (!numIn(f('amount').value)) return toast('Podaj kwotę');
    await save('koszty', { id: 'k' + uid(), month: kMonth, date: '', kind: f('cat') ? f('cat').value : k, target: f('site') ? f('site').value : '', name: f('name').value.trim() || '(bez opisu)', amount: numIn(f('amount').value), tax: f('tax') ? numIn(f('tax').value) : '', note: '', created: Date.now() });
    toast('Dodano'); rKoszty();
  }));
  $('kBody').querySelectorAll('[data-kdel]').forEach(b => b.onclick = guard(async () => { if (!confirmIn2(b)) return; await del('koszty', b.dataset.kdel); rKoszty(); }));
  $('kAuto').onchange = guard(async () => {
    const file = $('kAuto').files[0]; if (!file) return;
    toast('Czytam plik…');
    await loadXlsx();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const rules = carRules(), cars = Object.keys(rules), rows = [], found = [];
    wb.SheetNames.forEach(sn => {
      const car = cars.find(c => c.toLowerCase() === sn.toLowerCase().trim()); if (!car) return;
      found.push(car);
      XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true }).slice(1).forEach(r => {
        const d = String(r[0] || '').trim(), m = d.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/); if (!m) return;
        const iso = m[3] + '-' + C.pad(+m[2]) + '-' + C.pad(+m[1]);
        const amt = typeof r[7] === 'number' ? r[7] : numIn(r[7]); if (!amt) return;
        rows.push({ month: iso.slice(0, 7), date: iso, target: car, name: String(r[2] || 'Inne'), amount: amt, tax: '', note: [r[3], r[4], r[5] ? r[5] + ' l' : ''].filter(Boolean).join(' · ').slice(0, 200) });
      });
    });
    if (!found.length) return toast('W pliku nie ma arkuszy „' + cars.join('”, „') + '”. Sprawdź, czy eksport był dla wszystkich samochodów.', 7000);
    const r = await api({ action: 'importAuto', admin: adminPw, cars: found, rows });
    D.koszty = D.koszty.filter(x => !(x.kind === 'auto' && found.includes(x.target))).concat(rows.map((x, i) => Object.assign({ id: 'au' + i, kind: 'auto' }, x)));
    toast('Zaimportowano ' + r.n + ' wpisów (' + found.join(', ') + ')', 6000); rKoszty();
  });
}
function confirmIn2(b) { if (b.dataset.c) return true; b.dataset.c = 1; b.textContent = 'Na pewno?'; return false; }
function loadXlsx() {
  if (window.XLSX) return Promise.resolve();
  return new Promise((res, rej) => { const js = document.createElement('script'); js.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'; js.onload = res; js.onerror = () => rej(new Error('Brak internetu – nie wczytano czytnika Excela')); document.head.appendChild(js); });
}
function kKons() {
  const Y = +kMonth.slice(0, 4), ctx = costCtx();
  const rows = kMonths(Y + '-01', Y + '-12').map(m => { const r = C.costReport(m, ctx).rows.find(x => x.id === C.KONS) || {}; return Object.assign({ name: monthTitle(m) }, r, { name: monthTitle(m), id: m }); });
  const pod = D.podjazdy.filter(x => String(x.date).slice(0, 4) === String(Y));
  $('kBody').innerHTML = `<div class="row" style="align-items:center"><div style="flex:0 0 auto"><button id="kyP">‹ ${Y - 1}</button></div><h2 style="flex:1;text-align:center;margin:0">Konserwacja Oświecenia – ${Y}</h2><div style="flex:0 0 auto"><button id="kyN">${Y + 1} ›</button></div></div>
    ${costTable(rows, sumRows(rows, 'Rok ' + Y), 'Miesiąc')}
    <p class="sm mut">Praca = Andrzej + dni pomocy ekipy na budowach Konserwacji. Ogólne = część księgowej i ZUS wg liczby osób. Własne = internet, telefon, pomieszczenie i koszty zmienne Konserwacji. Podjazdy awaryjne w ${Y}: ${pod.length} (${zl(pod.reduce((a, x) => a + (Number(x.amount) || 0), 0))}).</p>
    <div class="row"><div><button id="kKPr">Drukuj</button></div></div>`;
  $('kyP').onclick = () => { kMonth = (Y - 1) + kMonth.slice(4); rKoszty(); }; $('kyN').onclick = () => { kMonth = (Y + 1) + kMonth.slice(4); rKoszty(); };
  $('kKPr').onclick = () => { $('print').innerHTML = `<div class="pg land"><h2>Konserwacja Oświecenia – ${Y}</h2>${costTable(rows, sumRows(rows, 'Rok ' + Y), 'Miesiąc')}</div>`; setTimeout(() => window.print(), 100); };
}
function kBud() {
  const sites = D.budowy.filter(b => b.grp !== 'kons');
  if (!kSite && sites.length) kSite = sites[0].id;
  const ctx = costCtx();
  const ms = [].concat(D.odbicia.filter(o => o.site === kSite).map(o => C.ymd(new Date(Number(o.ts))).slice(0, 7)), D.koszty.filter(x => x.target === kSite).map(x => x.month)).filter(Boolean).sort();
  const rows = ms.length ? kMonths(ms[0], ms[ms.length - 1]).map(m => { const r = C.costReport(m, ctx).rows.find(x => x.id === kSite); return r ? Object.assign({}, r, { name: monthTitle(m), id: m }) : null; }).filter(Boolean) : [];
  $('kBody').innerHTML = `<div class="row"><div><label for="kS">Budowa</label><select id="kS">${sites.map(b => `<option value="${esc(b.id)}" ${b.id === kSite ? 'selected' : ''}>${esc(b.name)}${Number(b.active) === 0 ? ' (zakończona)' : ''}</option>`).join('')}</select></div></div>
    ${rows.length ? costTable(rows, sumRows(rows, 'Razem – cała budowa'), 'Miesiąc') : '<p class="mut">Brak danych dla tej budowy.</p>'}
    <div class="row"><div><button id="kBPr">Drukuj</button></div></div>`;
  $('kS').onchange = () => { kSite = $('kS').value; rKoszty(); };
  $('kBPr').onclick = () => { $('print').innerHTML = `<div class="pg land"><h2>Rozliczenie budowy – ${esc(siteName(kSite))}</h2>${costTable(rows, sumRows(rows, 'Razem – cała budowa'), 'Miesiąc')}</div>`; setTimeout(() => window.print(), 100); };
}
function kPod() {
  const Y = +kMonth.slice(0, 4), rate = numIn(S.podjazdRate) || 200;
  const list = D.podjazdy.filter(x => String(x.date).slice(0, 4) === String(Y)).sort((a, b) => (a.date + a.time) < (b.date + b.time) ? 1 : -1);
  const byM = {}; list.forEach(x => { const m = String(x.date).slice(0, 7); (byM[m] = byM[m] || { n: 0, s: 0 }); byM[m].n++; byM[m].s += Number(x.amount) || 0; });
  const who = ['Mateusz'].concat(D.pracownicy.filter(p => Number(p.active) !== 0).map(p => p.name));
  $('kBody').innerHTML = `<div class="row" style="align-items:center"><div style="flex:0 0 auto"><button id="kpP">‹ ${Y - 1}</button></div><h2 style="flex:1;text-align:center;margin:0">Podjazdy awaryjne – ${Y}</h2><div style="flex:0 0 auto"><button id="kpN">${Y + 1} ›</button></div></div>
    <div class="card"><b>Nowy podjazd</b><div class="row"><div><label for="pdD">Data</label><input id="pdD" type="date" value="${C.ymd(new Date())}"></div><div><label for="pdT">Godzina (ok.)</label><input id="pdT" type="time"></div></div>
      <div class="row"><div><label for="pdW">Kto jechał</label><select id="pdW">${who.map(w => `<option>${esc(w)}</option>`).join('')}</select></div><div><label for="pdA">Kwota netto</label><input id="pdA" inputmode="decimal" value="${String(rate).replace('.', ',')}"></div></div>
      <label for="pdN">Notatka (adres, co się stało)</label><input id="pdN">
      <div class="row" style="margin-top:8px"><div><button class="pri" id="pdOk">Dodaj podjazd</button></div></div></div>
    <h3>Podsumowanie ${Y}: ${list.length} podjazdów · ${zl(list.reduce((a, x) => a + (Number(x.amount) || 0), 0))}</h3>
    <div class="scroll"><table><tbody>${kMonths(Y + '-01', Y + '-12').filter(m => byM[m]).map(m => `<tr><td>${esc(monthTitle(m))}</td><td class="n">${byM[m].n}</td><td class="n">${zl(byM[m].s)}</td></tr>`).join('') || '<tr><td class="mut">brak</td></tr>'}</tbody></table></div>
    <h3>Lista</h3>${list.length ? `<div class="scroll"><table><tbody>${list.map(x => `<tr><td class="nowrap">${dmy(x.date)} ${esc(x.time || '')}</td><td>${esc(x.who)}</td><td>${esc(x.note || '')}</td><td class="n">${zl(x.amount)}</td><td><button data-pdel="${esc(x.id)}">Usuń</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">brak</p>'}`;
  $('kpP').onclick = () => { kMonth = (Y - 1) + kMonth.slice(4); rKoszty(); }; $('kpN').onclick = () => { kMonth = (Y + 1) + kMonth.slice(4); rKoszty(); };
  $('pdOk').onclick = guard(async () => {
    if (!$('pdD').value) return toast('Podaj datę');
    await save('podjazdy', { id: 'pd' + uid(), date: $('pdD').value, time: $('pdT').value, who: $('pdW').value, note: $('pdN').value.trim(), amount: numIn($('pdA').value) || rate });
    toast('Dodano podjazd'); rKoszty();
  });
  $('kBody').querySelectorAll('[data-pdel]').forEach(b => b.onclick = guard(async () => { if (!confirmIn2(b)) return; await del('podjazdy', b.dataset.pdel); rKoszty(); }));
}
function kStale() {
  const KIND = { pensja: 'Pensje – części stałe', ogolne: 'Koszty ogólne firmy (miesięcznie)', kons: 'Konserwacja Oświecenia – koszty stałe' };
  const rules = carRules();
  $('kBody').innerHTML = Object.keys(KIND).map(k => `<h3>${KIND[k]}</h3>${(D.stale.filter(x => x.kind === k)).map(x => `<div class="card"><div class="row" style="align-items:center"><div style="flex:3 1 200px"><b>${esc(k === 'pensja' ? empName(x.target) : x.name)}</b>${Number(x.active) === 0 ? ' <span class="tag">wyłączone</span>' : ''}
      ${k === 'ogolne' ? `<div class="sm mut">${x.split === 'heads' ? 'część na Konserwację wg liczby osób, reszta na budowy wg dni' : 'na budowy wg dni ekipy'}</div>` : ''}</div><div style="flex:1 1 100px;text-align:right"><b>${zl(x.amount)}</b></div><div style="flex:0 0 auto"><button data-st="${esc(x.id)}">Edytuj</button></div></div></div>`).join('') || '<p class="mut sm">brak</p>'}
      <div class="row"><div><button data-stadd="${k}">+ Dodaj</button></div></div>`).join('') +
    `<h3>Samochody w rozliczeniu</h3><p class="sm mut">Koszty auta idą na budowy wg dni kierowcy (gdy go nie ma w danym miesiącu – wg dni ekipy) albo wg dni całej ekipy.</p>
    ${Object.keys(rules).map(car => `<div class="row" style="align-items:center"><div style="flex:2 1 140px"><b>${esc(car)}</b></div><div style="flex:2 1 160px"><select data-car="${esc(car)}"><option value="crew">cała ekipa</option>${D.pracownicy.filter(p => Number(p.active) !== 0).map(p => `<option value="${esc(p.id)}" ${rules[car].driver === p.id ? 'selected' : ''}>kierowca: ${esc(p.name)}</option>`).join('')}</select></div></div>`).join('')}
    <div class="row"><div><button id="kCarSave">Zapisz samochody</button></div></div>
    <h3>Podjazd awaryjny – stawka</h3><div class="row"><div><input id="kRate" inputmode="decimal" value="${esc(String(S.podjazdRate || 200).replace('.', ','))}"></div><div><button id="kRateSave">Zapisz</button></div></div>`;
  $('kBody').querySelectorAll('[data-st]').forEach(b => b.onclick = () => staleForm(Object.assign({}, D.stale.find(x => x.id === b.dataset.st))));
  $('kBody').querySelectorAll('[data-stadd]').forEach(b => b.onclick = () => staleForm({ id: 'st' + uid(), kind: b.dataset.stadd, target: '', name: '', amount: '', split: b.dataset.stadd === 'ogolne' ? 'days' : '', active: 1 }, true));
  $('kCarSave').onclick = guard(async () => { const r = {}; $('kBody').querySelectorAll('[data-car]').forEach(s => { r[s.dataset.car] = { driver: s.value }; }); await save('ustawienia', { id: 'carRules', value: JSON.stringify(r) }); S.carRules = JSON.stringify(r); toast('Zapisano'); });
  $('kRateSave').onclick = guard(async () => { const v = String(numIn($('kRate').value) || 200); await save('ustawienia', { id: 'podjazdRate', value: v }); S.podjazdRate = v; toast('Zapisano stawkę'); });
}
function staleForm(x, isNew) {
  modal(`<h2>${isNew ? 'Nowy koszt stały' : 'Koszt stały'}</h2>
    ${x.kind === 'pensja' ? `<label for="sE">Pracownik</label><select id="sE">${empOptions(x.target, false)}</select>` : `<label for="sN">Nazwa</label><input id="sN" value="${esc(x.name)}">`}
    <label for="sA">Kwota miesięcznie (netto / pełny koszt firmy)</label><input id="sA" inputmode="decimal" value="${esc(String(x.amount).replace('.', ','))}">
    ${x.kind === 'ogolne' ? `<label for="sP">Podział</label><select id="sP"><option value="days" ${x.split !== 'heads' ? 'selected' : ''}>na budowy wg dni ekipy</option><option value="heads" ${x.split === 'heads' ? 'selected' : ''}>część na Konserwację wg liczby osób (np. księgowa, ZUS)</option></select>` : ''}
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="sAc" type="checkbox" style="width:22px;min-height:22px" ${Number(x.active) !== 0 ? 'checked' : ''}> Liczy się</label>
    <div class="row" style="margin-top:16px">${isNew ? '' : '<button class="dan" id="sDel">Usuń</button>'}<button id="sCan">Anuluj</button><button class="pri" id="sOk">Zapisz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  $('sCan').onclick = closeMod;
  if ($('sDel')) $('sDel').onclick = guard(async () => { if (!confirmIn('sDel')) return; await del('stale', x.id); closeMod(); rKoszty(); });
  $('sOk').onclick = guard(async () => {
    if (!numIn($('sA').value)) return toast('Podaj kwotę');
    Object.assign(x, { amount: numIn($('sA').value), active: $('sAc').checked ? 1 : 0 });
    if ($('sE')) { x.target = $('sE').value; x.name = 'Pensja – część stała'; } else { if (!$('sN').value.trim()) return toast('Podaj nazwę'); x.name = $('sN').value.trim(); }
    if ($('sP')) x.split = $('sP').value;
    await save('stale', x); closeMod(); rKoszty(); toast('Zapisano');
  });
}

/* nieobecności na najbliższe dni: tygodnie jako mini-kalendarz (pn–nd), wiersz = osoba */
function absWeeks(list, from, to) {
  const wkS = k => { const d = C.parseYmd(k); return C.ymd(C.addDays(d, -((d.getDay() + 6) % 7))); };
  const curW = wkS(from), nextW = C.ymd(C.addDays(C.parseYmd(curW), 7));
  const DL = ['pn', 'wt', 'śr', 'cz', 'pt', 'sb', 'nd'];
  let html = '';
  for (let w = curW; w <= to; w = C.ymd(C.addDays(C.parseYmd(w), 7))) {
    const days = [0, 1, 2, 3, 4, 5, 6].map(i => { const d = C.addDays(C.parseYmd(w), i), k = C.ymd(d); return { k, d, work: C.isWorkday(d), hol: C.holidayName(k), past: k < from }; });
    const on = (l, x) => l.from <= x.k && l.to >= x.k && (x.work || l.type === 'l4');
    const emps = [...new Set(list.filter(l => days.some(x => on(l, x))).map(l => l.emp))].sort((a, b) => empName(a).localeCompare(empName(b)));
    if (!emps.length) continue;
    const cnt = days.map(x => list.filter(l => on(l, x)).length);
    const label = w === curW ? 'Ten tydzień' : w === nextW ? 'Przyszły tydzień' : 'Tydzień';
    const bg = x => x.hol ? '#f2c4c4' : !x.work ? '#e4e4e4' : '';
    html += `<div class="card" style="padding:10px 12px"><div style="margin-bottom:6px"><b>${label}</b> · <span class="sm">${dmy(w)} – ${dmy(days[6].k)}</span></div>
      <div class="scroll"><table class="absw"><thead><tr><th></th>${days.map((x, i) => `<th style="${bg(x) ? 'background:' + bg(x) : ''}${x.k === from ? ';outline:2px solid var(--b);outline-offset:-2px' : ''}">${DL[i]}<br><b>${Number(x.k.slice(8))}</b></th>`).join('')}</tr></thead><tbody>
      ${emps.map(e => `<tr><td class="nm">${esc(empName(e))}</td>${days.map(x => { const l = list.find(l => l.emp === e && on(l, x)); const t = l ? (C.LEAVE[l.type] || {}) : null;
        return `<td style="${l ? 'background:' + (LV_COL[l.type] || '#a9cbef') : bg(x) ? 'background:' + bg(x) : ''}${x.past ? ';opacity:.45' : ''}" ${l ? `title="${esc(t.n || l.type)}: ${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''}"` : ''}>${l ? `<b>${esc(t.c || l.type)}</b>` : ''}</td>`; }).join('')}</tr>`).join('')}
      ${cnt.some(c => c >= 2) ? `<tr><td class="nm mut sm">nieobecnych</td>${cnt.map(c => `<td class="sm" style="${c >= 2 ? 'background:#ffe08a;font-weight:700' : 'color:#999'}">${c || ''}</td>`).join('')}</tr>` : ''}
      </tbody></table></div></div>`;
  }
  const used = [...new Set(list.map(l => l.type))];
  return html + `<p class="sm mut">${used.map(t => `<span class="lchip" style="background:${LV_COL[t] || '#a9cbef'};min-width:0;padding:1px 6px">${esc((C.LEAVE[t] || {}).c || t)}</span> ${esc(((C.LEAVE[t] || {}).n || t).toLowerCase())}`).join(' &nbsp; ')} &nbsp; · szare – weekend, czerwone – święto, żółte – 2+ osoby nieobecne. Najedź / przytrzymaj kratkę, żeby zobaczyć cały okres.</p>`;
}

/* ---- Plan urlopów na cały rok ---- */
const LV_COL = { wyp: '#9fd39f', naz: '#f4bf73', l4: '#ec9a9a', oko: '#c3b8e6', bezp: '#d6d0c4', inne: '#d6d0c4' };
function yearPlanHtml(Y, emps) {
  const MON = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
  const DL = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb'];
  const B = 'border:1px solid #bbb;';
  const lvs = D.urlopy.filter(l => l.status !== 'odrzucony' && String(l.from) <= Y + '-12-31' && String(l.to) >= Y + '-01-01');
  let h = '';
  for (let m = 1; m <= 12; m++) {
    const n = new Date(Y, m, 0).getDate(), days = [];
    for (let d = 1; d <= n; d++) { const dt = new Date(Y, m - 1, d), k = C.ymd(dt); days.push({ d, k, dow: dt.getDay(), hol: C.holidayName(k), free: !C.isWorkday(dt) }); }
    const bg = x => x.hol ? '#f2c4c4' : x.free ? '#d9d9d9' : '#fff';
    let rows = '', cnt = days.map(() => 0);
    emps.forEach(p => {
      rows += `<tr><td style="${B}padding:2px 6px;white-space:nowrap;font-weight:600;font-size:12px">${esc(p.name)}</td>` + days.map((x, i) => {
        const l = lvs.find(l => l.emp === p.id && l.from <= x.k && l.to >= x.k && (l.type === 'l4' || !x.free));
        if (!l) return `<td style="${B}background:${bg(x)}"></td>`;
        if (!x.free) cnt[i]++;
        const code = (C.LEAVE[l.type] || {}).c || '?', pend = l.status === 'wniosek';
        const col = LV_COL[l.type] || '#a9cbef';
        return `<td title="${esc(p.name + ': ' + ((C.LEAVE[l.type] || {}).n || l.type) + (pend ? ' – wniosek czeka' : ''))}" style="${B}text-align:center;font-size:9px;font-weight:700;background:${pend ? '#fff' : col};${pend ? 'outline:2px dashed ' + col + ';outline-offset:-3px' : ''}">${esc(code)}${pend ? '?' : ''}</td>`;
      }).join('') + '</tr>';
    });
    rows += `<tr><td style="${B}padding:2px 6px;font-size:11px;color:#666">nieobecnych</td>` + cnt.map(c => `<td style="${B}text-align:center;font-size:10px;font-weight:700;${c >= 2 ? 'background:#ffe08a;color:#7a4b00' : 'color:#999'}">${c || ''}</td>`).join('') + '</tr>';
    h += `<div style="margin:0 0 14px;break-inside:avoid;page-break-inside:avoid"><div style="font-weight:700;margin:4px 0">${MON[m - 1]} ${Y}</div>
      <table style="border-collapse:collapse;width:100%;min-width:720px;table-layout:fixed"><colgroup><col style="width:130px">${days.map(() => '<col>').join('')}</colgroup>
      <tr><td style="${B}"></td>${days.map(x => `<td style="${B}text-align:center;font-size:9px;line-height:1.1;padding:1px 0;background:${x.hol ? '#f2c4c4' : x.free ? '#d9d9d9' : '#f3efe6'}${x.hol ? ';color:#a00' : ''}"><b>${x.d}</b><br>${DL[x.dow]}</td>`).join('')}</tr>${rows}</table></div>`;
  }
  const cust = customTypes().map(t => `<span style="display:inline-block;padding:1px 6px;background:#a9cbef;margin-right:6px"><b>${esc(t.c)}</b> ${esc(t.n.toLowerCase())}</span>`).join('');
  return `<div style="font-family:Arial,sans-serif"><div style="font-size:18px;font-weight:700">Plan urlopów ${Y}</div>
    <div style="font-size:11px;margin:4px 0 10px;line-height:1.8">
      <span style="display:inline-block;padding:1px 6px;background:${LV_COL.wyp};margin-right:6px"><b>UW</b> wypoczynkowy</span><span style="display:inline-block;padding:1px 6px;background:${LV_COL.naz};margin-right:6px"><b>UŻ</b> na żądanie</span><span style="display:inline-block;padding:1px 6px;background:${LV_COL.l4};margin-right:6px"><b>CH</b> L4</span><span style="display:inline-block;padding:1px 6px;background:${LV_COL.oko};margin-right:6px"><b>UO</b> okolicznościowy</span>${cust}
      <span style="display:inline-block;padding:1px 6px;outline:2px dashed #888;outline-offset:-2px;margin-right:6px"><b>?</b> wniosek czeka</span><span style="display:inline-block;padding:1px 6px;background:#ffe08a;margin-right:6px">2+ osoby nieobecne</span>
      <span style="display:inline-block;padding:1px 6px;background:#d9d9d9;margin-right:6px">weekend</span><span style="display:inline-block;padding:1px 6px;background:#f2c4c4">święto</span></div>${h}</div>`;
}
function rYearPlan(Y) {
  const emps = activeEmps();
  $('pm').innerHTML = `<div class="row" style="align-items:center"><div style="flex:0 0 auto"><button id="ypBack">← Urlopy</button></div>
      <div style="flex:0 0 auto"><button id="ypPrev">‹ ${Y - 1}</button></div><div style="flex:0 0 auto"><button id="ypNext">${Y + 1} ›</button></div><div style="flex:0 0 auto"><button class="pri" id="ypPrint">Drukuj</button></div></div>
    <p class="sm mut">Wszyscy pracownicy, cały rok. Żółte pole w wierszu „nieobecnych” = tego dnia nie ma 2 lub więcej osób – uważaj przy planowaniu robót i kolejnych urlopów.</p>
    <div class="card"><div class="scroll">${yearPlanHtml(Y, emps)}</div></div>`;
  $('ypBack').onclick = rUrl; $('ypPrev').onclick = () => rYearPlan(Y - 1); $('ypNext').onclick = () => rYearPlan(Y + 1);
  $('ypPrint').onclick = () => { $('print').innerHTML = `<div class="pg land yp">${yearPlanHtml(Y, emps)}</div>`; setTimeout(() => window.print(), 100); };
}

/* ---- Urlopy ---- */
let urlSec = '';
function segBar(items, cur) { return `<div class="seg" role="tablist">${items.map(([k, n]) => `<button role="tab" data-seg="${k}" class="${k === cur ? 'on' : ''}">${n}</button>`).join('')}</div>`; }
function segWire(cur, set) {
  const apply = v => { $('pm').querySelectorAll('[data-sec]').forEach(d => d.classList.toggle('hide', d.dataset.sec !== v)); $('pm').querySelectorAll('[data-seg]').forEach(b => b.classList.toggle('on', b.dataset.seg === v)); };
  apply(cur); $('pm').querySelectorAll('[data-seg]').forEach(b => b.onclick = () => { set(b.dataset.seg); apply(b.dataset.seg); });
}
function rUrl() {
  const [y, m] = ym(calMonth);
  const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
  const off = (first.getDay() + 6) % 7, today = C.ymd(new Date());
  let cells = ['pn', 'wt', 'śr', 'cz', 'pt', 'sb', 'nd'].map(d => `<div class="h">${d}</div>`).join('') + '<div></div>'.repeat(off);
  for (let i = 1; i <= days; i++) {
    const d = new Date(y, m - 1, i), k = C.ymd(d), hol = C.holidayName(k), we = d.getDay() === 0 || d.getDay() === 6;
    const lv = D.urlopy.filter(l => l.status !== 'odrzucony' && l.from <= k && l.to >= k);
    cells += `<button class="d ${hol ? 'hol' : we ? 'we' : ''} ${k === today ? 'today' : ''}" data-d="${k}"><b>${i}</b>${hol ? `<span class="hn">${esc(hol)}</span>` : ''}${lv.map(l => `<span class="lv ${l.type === 'l4' ? 'l4' : ''}" style="${l.status ? 'background:transparent;border:1px dashed currentColor' : ''}">${l.status ? '? ' : ''}${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].c : '')} ${esc(ini(empName(l.emp)))}</span>`).join('')}</button>`;
  }
  const yr = y, hols = Object.entries(C.holidays(yr)), curY = new Date().getFullYear();
  const custom = customTypes();
  const bal = activeEmps().map(p => {
    const led = C.leaveLedger(p, D.urlopy, yr)[yr], ent = C.entitlement(p, yr), sp = C.usedSplit(p, D.urlopy, yr, today);
    const cust = custom.filter(t => t.lim).map(t => `<td class="n">${C.typeUsed(p, D.urlopy, t.id, yr)} / ${Number(C.limitsFor(p, yr)[t.id] != null ? C.limitsFor(p, yr)[t.id] : t.lim)}</td>`).join('');
    return `<tr><td>${esc(p.name)}${contractTag(p)}${C.yearConfirmed(p, yr) ? '' : ' <span class="tag y">limity niepotwierdzone</span>'}</td>
      <td class="n">${ent.days}${ent.months < 12 ? `<div class="sm mut">${ent.base} × ${ent.months}/12</div>` : ''}</td><td class="n">${led.carryIn}</td>
      <td class="n">${sp.done}</td><td class="n">${sp.plan ? `<b style="color:var(--y)">${sp.plan}</b>` : 0}</td>
      <td class="n"><b style="color:${led.left < 0 ? 'var(--r)' : 'inherit'}">${led.left}</b>${led.leftOld > 0 ? `<div class="sm mut">w tym zaległy ${led.leftOld}</div>` : ''}${led.fromOld ? `<div class="sm mut">${led.fromOld} wzięte z zaległego</div>` : ''}</td>
      <td class="n">${led.naz} / 4</td>${cust}</tr>`;
  }).join('');
  const needYears = [curY].concat(new Date().getMonth() === 11 || yr > curY ? [curY + 1] : []).filter(Y => activeEmps().some(p => !C.yearConfirmed(p, Y)));
  const list = D.urlopy.filter(l => String(l.from).slice(0, 4) === String(yr) || String(l.to).slice(0, 4) === String(yr)).sort((a, b) => a.from < b.from ? -1 : 1);
  const pend = D.urlopy.filter(l => l.status === 'wniosek').sort((a, b) => a.from < b.from ? -1 : 1);
  if (!urlSec) urlSec = pend.length ? 'wnioski' : 'kal';
  $('pm').innerHTML = `${segBar([['wnioski', 'Wnioski' + (pend.length ? ' (' + pend.length + ')' : '')], ['kal', 'Kalendarz'], ['stan', 'Stan i limity'], ['wpisy', 'Wpisy ' + yr], ['swieta', 'Święta']], urlSec)}<div data-sec="wnioski">${pend.length ? `<h2>Wnioski do rozpatrzenia (${pend.length})</h2>${pend.map(l => { const p = D.pracownicy.find(x => x.id === l.emp) || {}; const al = (l.type === 'wyp' || l.type === 'naz') ? C.allocate(p, D.urlopy, l) : null; return `<div class="card" style="border-color:var(--y)"><b>${esc(empName(l.emp))}</b> – ${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type)}<div>${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''} · <b>${esc(l.days)} dni</b></div>${l.note ? `<div class="sm mut">„${esc(l.note)}”</div>` : ''}${al ? `<div class="sm">Po akceptacji zostanie: <b style="color:${al.left < 0 ? 'var(--r)' : 'inherit'}">${al.left}</b> dni (${al.map(a => a.days + ' – ' + a.pool).join(', ')})</div>` : ''}
      <div class="row" style="margin-top:8px"><button class="pri" data-acc="${esc(l.id)}">Akceptuj</button><button class="dan" data-rej="${esc(l.id)}">Odrzuć</button></div></div>`; }).join('')}` : ''}
    ${needYears.map(Y => `<div class="card" style="border-color:var(--y);background:var(--ys)"><b>Potwierdź limity urlopów na ${Y}</b><p class="sm">Sprawdź, czy wymiar urlopu (20/26 dni) i inne limity są dalej aktualne. Niewykorzystany urlop przejdzie automatycznie jako zaległy.</p><button class="pri" data-cy="${Y}">Sprawdź i potwierdź ${Y}</button></div>`).join('')}
    ${!pend.length && !needYears.length ? '<p class="mut">Brak wniosków do rozpatrzenia.</p>' : ''}</div><div data-sec="kal">
    <div class="row" style="align-items:center"><div style="flex:0 0 auto"><button id="cPrev" aria-label="Poprzedni miesiąc">‹</button></div><h2 style="margin:0;flex:1;text-align:center">${esc(monthTitle(calMonth))}</h2><div style="flex:0 0 auto"><button id="cNext" aria-label="Następny miesiąc">›</button></div></div>
    <p class="sm mut">Dotknij dnia, żeby dodać urlop. Czerwone – święta ustawowe, szare – weekend, przerywana ramka „?” – wniosek czeka na akceptację. Wymiar w tym miesiącu: ${C.monthNorm(y, m).hours} h.</p>
    <div class="cal">${cells}</div>
    <div class="row" style="margin-top:12px"><div><button class="pri" id="lAdd">+ Dodaj urlop / nieobecność</button></div><div><button id="yPlan">Plan urlopów – cały rok ${yr}</button></div></div>
    </div><div data-sec="stan">
    <div class="row" style="align-items:center;margin:6px 0 4px"><div style="flex:0 0 auto"><button data-yr="-1" aria-label="Poprzedni rok">‹</button></div><h3 style="margin:0;flex:1;text-align:center">Stan urlopów ${yr}</h3><div style="flex:0 0 auto"><button data-yr="1" aria-label="Następny rok">›</button></div></div>
    <div class="scroll"><table><thead><tr><th>Pracownik</th><th class="n">Przysł. ${yr}</th><th class="n">Zaległy</th><th class="n">Wykorz.</th><th class="n">Zaplan.</th><th class="n">Zostało</th><th class="n">Na żąd.</th>${custom.filter(t => t.lim).map(t => `<th class="n">${esc(t.c)}</th>`).join('')}</tr></thead><tbody>${bal}</tbody></table></div>
    <p class="sm mut"><b>Każdy wpisany (zatwierdzony) urlop od razu pomniejsza „Zostało”</b> – także ten w przyszłości. „Wykorz.” to dni już za nami, „Zaplan.” – wpisane na kolejne dni. Urlop wypoczynkowy i na żądanie są odliczane najpierw z zaległego (z poprzednich lat), potem z bieżącego roku. Zaległy urlop trzeba wykorzystać do 30 września. Przy umowie na czas określony wymiar liczony jest proporcjonalnie do końca umowy (niepełny miesiąc = pełny, zaokrąglenie w górę).</p>
    <div class="row"><button data-cy="${yr}">Limity ${yr}</button><button id="tEdit">Rodzaje urlopów</button></div>
    </div><div data-sec="wpisy">
    <div class="row" style="align-items:center;margin:6px 0 4px"><div style="flex:0 0 auto"><button data-yr="-1" aria-label="Poprzedni rok">‹</button></div><h3 style="margin:0;flex:1;text-align:center">Wpisy ${yr}</h3><div style="flex:0 0 auto"><button data-yr="1" aria-label="Następny rok">›</button></div></div>
    ${list.length ? `<div class="scroll"><table><tbody>${list.map(l => `<tr><td class="nowrap">${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''}</td><td>${esc(empName(l.emp))}</td><td>${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type)} ${l.status ? stTag(l) : ''}${l.note ? `<div class="sm mut">${esc(l.note)}</div>` : ''}${l.reply ? `<div class="sm mut">Odp.: ${esc(l.reply)}</div>` : ''}</td><td class="n">${esc(l.days)} dni</td><td><button data-l="${esc(l.id)}">Edytuj</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Brak wpisów.</p>'}
    </div><div data-sec="swieta">
    <div class="row" style="align-items:center;margin:6px 0 4px"><div style="flex:0 0 auto"><button data-yr="-1" aria-label="Poprzedni rok">‹</button></div><h3 style="margin:0;flex:1;text-align:center">Święta ustawowe ${yr}</h3><div style="flex:0 0 auto"><button data-yr="1" aria-label="Następny rok">›</button></div></div>
    <div class="scroll"><table><tbody>${hols.map(([k, n]) => `<tr><td class="nowrap">${dmy(k)}</td><td>${DOW[C.parseYmd(k).getDay()]}</td><td>${esc(n)}</td></tr>`).join('')}</tbody></table></div></div>`;
  segWire(urlSec, v => { urlSec = v; });
  const mv = n => { const d = new Date(y, m - 1 + n, 1); calMonth = d.getFullYear() + '-' + C.pad(d.getMonth() + 1); rUrl(); };
  $('cPrev').onclick = () => mv(-1); $('cNext').onclick = () => mv(1);
  $('pm').querySelectorAll('[data-yr]').forEach(b => b.onclick = () => mv(12 * Number(b.dataset.yr)));
  $('lAdd').onclick = () => leaveForm({ id: 'u' + uid(), emp: (activeEmps()[0] || {}).id, type: 'wyp', from: today, to: today, note: '' }, true);
  $('pm').querySelector('.cal').onclick = e => { const b = e.target.closest('button[data-d]'); if (b) leaveForm({ id: 'u' + uid(), emp: (activeEmps()[0] || {}).id, type: 'wyp', from: b.dataset.d, to: b.dataset.d, note: '' }, true); };
  $('pm').querySelectorAll('button[data-l]').forEach(b => b.onclick = () => leaveForm(Object.assign({}, D.urlopy.find(l => l.id === b.dataset.l))));
  $('pm').querySelectorAll('button[data-cy]').forEach(b => b.onclick = () => limitsForm(+b.dataset.cy));
  $('tEdit').onclick = typesForm;
  $('yPlan').onclick = () => rYearPlan(yr);
  const accept = guard(async id => {
    const l = D.urlopy.find(x => x.id === id), emp = D.pracownicy.find(x => x.id === l.emp);
    if (l.type !== 'l4') for (let Y = +String(l.from).slice(0, 4); Y <= +String(l.to).slice(0, 4); Y++) if (!C.yearConfirmed(emp, Y)) { toast('Najpierw potwierdź limity urlopów na ' + Y + ' – potem wniosek zaakceptuje się sam', 5000); return limitsForm(Y, () => accept(id)); }
    const r = await save('urlopy', Object.assign({}, l, { status: '', reply: '' })); rUrl(); toast('Wniosek zaakceptowany – dni odjęte z puli' + smsInfo(r), 5000);
  });
  $('pm').querySelectorAll('button[data-acc]').forEach(b => b.onclick = () => { b.textContent = 'Zapisuję…'; accept(b.dataset.acc); });
  $('pm').querySelectorAll('button[data-rej]').forEach(b => b.onclick = () => {
    const l = D.urlopy.find(x => x.id === b.dataset.rej);
    modal(`<h2>Odrzuć wniosek</h2><p>${esc(empName(l.emp))}: ${dmy(l.from)} – ${dmy(l.to)}</p><label for="rjR">Powód (pracownik zobaczy go na terminalu i w SMS-ie)</label><input id="rjR" placeholder="np. termin koliduje z budową">
      <div class="row" style="margin-top:16px"><button id="rjC">Anuluj</button><button class="dan" id="rjO">Odrzuć wniosek</button></div>`);
    clearTimeout(modTimer); $('mod').onclick = null;
    $('rjC').onclick = closeMod;
    $('rjO').onclick = guard(async () => { const r = await save('urlopy', Object.assign({}, l, { status: 'odrzucony', reply: $('rjR').value.trim() })); closeMod(); rUrl(); toast('Wniosek odrzucony' + smsInfo(r), 5000); });
  });
}

/* limity roczne – potwierdzenie przed nowym rokiem */
function limitsForm(Y, then) {
  const custom = customTypes().filter(t => t.lim);
  const emps = activeEmps();
  modal(`<h2>Limity urlopów ${Y}</h2>
    <p class="sm mut">Wartości podpowiedziane z poprzedniego roku. Sprawdź i zatwierdź. Wymiar 20 dni – staż poniżej 10 lat (z nauką), 26 dni – 10 lat i więcej.</p>
    ${emps.map(p => { const L = C.limitsFor(p, Y); const ent = C.entitlement(Object.assign({}, p), Y); return `<div class="card" data-e="${esc(p.id)}"><b>${esc(p.name)}</b>${contractTag(p)}
      <div class="row"><div><label>Urlop wypoczynkowy (dni/rok)</label><input type="number" inputmode="numeric" data-k="wyp" value="${esc(L.wyp != null ? L.wyp : (p.leaveDays || 26))}"></div></div>
      ${custom.length ? `<div class="row">${custom.map(t => `<div><label>${esc(t.n)} (dni)</label><input type="number" inputmode="numeric" data-k="${esc(t.id)}" value="${esc(L[t.id] != null ? L[t.id] : t.lim)}"></div>`).join('')}</div>` : ''}
      ${ent.months < 12 ? `<p class="sm" style="color:var(--y)">Umowa obejmuje ${ent.months} mies. w ${Y} r. – przysługuje proporcjonalnie ${ent.days} dni.</p>` : ''}</div>`; }).join('')}
    <div class="row" style="margin-top:12px"><button id="yCan">Anuluj</button><button class="pri" id="yOk">Potwierdź limity ${Y}</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  $('yCan').onclick = closeMod;
  $('yOk').onclick = guard(async () => {
    $('yOk').textContent = 'Zapisuję…';
    for (const card of $('mod').querySelectorAll('.card[data-e]')) {
      const p = D.pracownicy.find(x => x.id === card.dataset.e);
      const L = C.jp(p.limits), cur = L[Y] || {};
      const v = { carry: cur.carry || 0, ok: 1 };
      card.querySelectorAll('input[data-k]').forEach(i => { v[i.dataset.k] = Number(i.value) || 0; });
      L[Y] = v;
      await save('pracownicy', Object.assign({}, p, { limits: JSON.stringify(L) }));
    }
    closeMod(); toast('Limity ' + Y + ' potwierdzone');
    if (then) then(); else rUrl();
  });
}

/* własne rodzaje urlopów */
function customTypes() { try { const a = JSON.parse(S.types || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function applyTypes() {
  for (const k in C.LEAVE) if (C.LEAVE[k].custom) delete C.LEAVE[k];
  customTypes().forEach(t => { C.LEAVE[t.id] = { n: t.n, c: t.c, lim: t.lim, custom: 1 }; });
}
function typesForm() {
  let types = customTypes();
  const draw = () => {
    $('tList').innerHTML = types.map((t, i) => `<div class="drow" style="grid-template-columns:70px minmax(0,1fr) 80px 48px"><input data-f="c" data-i="${i}" value="${esc(t.c)}" placeholder="Kod" maxlength="4"><input data-f="n" data-i="${i}" value="${esc(t.n)}" placeholder="Nazwa"><input data-f="lim" data-i="${i}" type="number" inputmode="numeric" value="${esc(t.lim || '')}" placeholder="limit"><button class="dan" data-x="${i}">✕</button></div>`).join('') || '<p class="sm mut">Brak własnych rodzajów.</p>';
    $('tList').querySelectorAll('input').forEach(inp => inp.oninput = () => { const t = types[+inp.dataset.i]; t[inp.dataset.f] = inp.dataset.f === 'lim' ? (Number(inp.value) || 0) : inp.value; });
    $('tList').querySelectorAll('button[data-x]').forEach(b => b.onclick = () => { types.splice(+b.dataset.x, 1); draw(); });
  };
  modal(`<h2>Rodzaje urlopów</h2>
    <p class="sm mut">Wbudowane: ${Object.entries(C.LEAVE).filter(([, v]) => !v.custom).map(([, v]) => esc(v.c + ' – ' + v.n)).join(', ')}.</p>
    <h3>Własne rodzaje</h3><p class="sm mut">Kod (np. KR), nazwa (np. Krwiodawstwo) i opcjonalny limit dni w roku – limit można potem zmienić każdemu pracownikowi w „Limity”.</p>
    <div id="tList"></div><button id="tAdd">+ Dodaj rodzaj</button>
    <div class="row" style="margin-top:16px"><button id="tCan">Anuluj</button><button class="pri" id="tOk">Zapisz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  draw();
  $('tAdd').onclick = () => { types.push({ id: 't' + uid(), c: '', n: '', lim: 0 }); draw(); };
  $('tCan').onclick = closeMod;
  $('tOk').onclick = guard(async () => {
    types = types.filter(t => t.n.trim()).map(t => ({ id: t.id, c: (t.c || t.n.slice(0, 2)).toUpperCase().trim(), n: t.n.trim(), lim: Number(t.lim) || 0 }));
    await save('ustawienia', { id: 'types', value: JSON.stringify(types) });
    S.types = JSON.stringify(types); applyTypes(); closeMod(); rUrl(); toast('Zapisano rodzaje urlopów');
  });
}

function leaveForm(l, isNew) {
  modal(`<h2>${isNew ? 'Nowy urlop / nieobecność' : 'Edytuj wpis'}</h2>
    <label for="lE">Pracownik</label><select id="lE">${empOptions(l.emp, false)}</select>
    <label for="lT">Rodzaj</label><select id="lT">${Object.entries(C.LEAVE).map(([k, v]) => `<option value="${k}" ${k === l.type ? 'selected' : ''}>${esc(v.c)} – ${esc(v.n)}</option>`).join('')}</select>
    <div class="row"><div><label for="lF">Od</label><input type="date" id="lF" value="${esc(l.from)}"></div><div><label for="lTo">Do</label><input type="date" id="lTo" value="${esc(l.to)}"></div></div>
    <p id="lInfo" class="mut"></p><div id="lBal" class="sm"></div>
    <label for="lN">Uwagi (np. nr zwolnienia e-ZLA)</label><input id="lN" value="${esc(l.note || '')}">
    <div class="row" style="margin-top:16px">${isNew ? '' : '<button class="dan" id="lDel">Usuń</button>'}<button id="lCan">Anuluj</button><button class="pri" id="lOk">Zapisz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  let warn = '';
  const info = () => {
    const f = $('lF').value, t = $('lTo').value, type = $('lT').value;
    warn = '';
    if (!f || !t || t < f) { $('lInfo').textContent = 'Sprawdź daty'; $('lBal').innerHTML = ''; return 0; }
    const n = type === 'l4' ? Math.round((C.parseYmd(t) - C.parseYmd(f)) / 864e5) + 1 : C.workdaysBetween(f, t);
    const hs = Object.entries(C.holidays(+f.slice(0, 4))).concat(Object.entries(C.holidays(+t.slice(0, 4)))).filter(([k]) => k >= f && k <= t).map(([, v]) => v);
    $('lInfo').textContent = (type === 'l4' ? n + ' dni kalendarzowych zwolnienia' : n + ' dni roboczych (' + n * 8 + ' h)') + (hs.length ? ' · święta w tym okresie: ' + [...new Set(hs)].join(', ') : '');
    const p = D.pracownicy.find(x => x.id === $('lE').value) || {};
    const tmp = { id: l.id, emp: p.id, type, from: f, to: t };
    const lines = [];
    if (type === 'wyp' || type === 'naz') {
      const al = C.allocate(p, D.urlopy, tmp);
      if (al.length) lines.push('Zostanie odliczone: ' + al.map(a => a.days + ' dni – ' + a.pool).join(', ') + '.');
      lines.push('Po tym wpisie zostanie: <b>' + al.left + '</b> dni.');
      if (al.left < 0) warn = 'Brakuje ' + (-al.left) + ' dni urlopu wypoczynkowego.';
      if (type === 'naz') { const u = C.typeUsed(p, D.urlopy.filter(x => x.id !== l.id), 'naz', +f.slice(0, 4)) + n; if (u > 4) warn += ' Przekroczony limit 4 dni urlopu na żądanie (' + u + ').'; }
    } else if (C.LEAVE[type] && C.LEAVE[type].lim) {
      const Y = +f.slice(0, 4), L = C.limitsFor(p, Y), lim = Number(L[type] != null ? L[type] : C.LEAVE[type].lim);
      const u = C.typeUsed(p, D.urlopy.filter(x => x.id !== l.id), type, Y) + n;
      lines.push('Wykorzystane w ' + Y + ' r. po tym wpisie: ' + u + ' / ' + lim + ' dni.');
      if (u > lim) warn = 'Przekroczony limit (' + u + ' / ' + lim + ').';
    }
    if (C.LEAVE[type] && (type === 'ws' || /święt/i.test(C.LEAVE[type].n))) {
      // dzień wolny za święto w sobotę – w tym samym okresie rozliczeniowym (u nas: miesiąc)
      const sobHol = ym => Object.entries(C.holidays(+ym.slice(0, 4))).filter(([k]) => k.slice(0, 7) === ym && C.parseYmd(k).getDay() === 6);
      const months = [...new Set([f.slice(0, 7), t.slice(0, 7)])];
      const found = months.map(sobHol).flat();
      if (found.length) lines.push('Za święto w sobotę: ' + found.map(([k, v]) => v + ' (' + dmy(k) + ')').join(', ') + '.');
      months.forEach(m => { if (!sobHol(m).length) warn += ' W miesiącu ' + m.slice(5) + '.' + m.slice(0, 4) + ' nie ma święta w sobotę – dzień wolny za święto trzeba dać w tym samym miesiącu, w którym jest to święto.'; });
    }
    if (p.contract === 'okr' && p.cEnd && t > String(p.cEnd)) warn += ' Umowa kończy się ' + dmy(p.cEnd) + ' – wpis wychodzi poza umowę.';
    $('lBal').innerHTML = lines.map(x => `<p style="margin:4px 0">${x}</p>`).join('') + (warn ? `<p style="color:var(--r);font-weight:600;margin:4px 0">⚠ ${esc(warn.trim())}</p>` : '');
    $('lOk').textContent = warn ? 'Zapisz mimo to' : 'Zapisz';
    return n;
  };
  $('lT').onchange = $('lE').onchange = () => info();
  ['lF', 'lTo'].forEach(i => $(i).onchange = () => { if (i === 'lF' && $('lTo').value < $('lF').value) $('lTo').value = $('lF').value; info(); });
  info();
  $('lCan').onclick = closeMod;
  if ($('lDel')) $('lDel').onclick = guard(async () => { if (!confirmIn('lDel')) return; await del('urlopy', l.id); closeMod(); rUrl(); });
  $('lOk').onclick = guard(async () => {
    const n = info(); if (!$('lF').value || $('lTo').value < $('lF').value) return;
    const type = $('lT').value, emp = D.pracownicy.find(x => x.id === $('lE').value);
    const values = { emp: $('lE').value, type, from: $('lF').value, to: $('lTo').value, days: n, note: $('lN').value.trim() };
    // rok bez potwierdzonych limitów – najpierw potwierdź
    if (type !== 'l4') for (let Y = +values.from.slice(0, 4); Y <= +values.to.slice(0, 4); Y++) {
      if (!C.yearConfirmed(emp, Y)) { toast('Najpierw potwierdź limity urlopów na ' + Y, 5000); return limitsForm(Y, () => leaveForm(Object.assign(l, values), isNew)); }
    }
    Object.assign(l, values);
    $('lOk').textContent = 'Zapisuję…';
    await save('urlopy', l); closeMod(); rUrl(); toast('Zapisano');
  });
}

/* ---- Odbicia ---- */
let odbView = 'tyg';
function rOdb() {
  const [y, m] = ym(selMonth);
  const list = D.odbicia.filter(o => { const d = new Date(Number(o.ts)); return d.getFullYear() === y && d.getMonth() + 1 === m && (!selEmp || o.emp === selEmp); }).sort((a, b) => b.ts - a.ts);
  const top = `<div class="row"><div><label for="oM">Miesiąc</label><input type="month" id="oM" value="${selMonth}"></div>
    <div><label for="oE">Pracownik</label><select id="oE">${empOptions(selEmp, true)}</select></div>
    <div><button class="pri" id="oAdd">+ Dopisz odbicie</button></div></div>
    <div class="row" style="gap:6px"><div style="flex:0 0 auto"><button id="oV1" class="${odbView === 'tyg' ? 'pri' : ''}">Tygodnie i dni</button></div><div style="flex:0 0 auto"><button id="oV2" class="${odbView === 'lista' ? 'pri' : ''}">Lista odbić</button></div><div style="flex:0 0 auto"><button id="oV3" class="${odbView === 'hist' ? 'pri' : ''}">Historia zmian</button></div></div>
    <p class="sm mut">Kliknij godzinę, żeby ją poprawić. Jeśli ktoś zapomniał się odbić, dopisz odbicie ręcznie z uwagą – w ewidencji będzie oznaczone jako „ręcznie (szef)”.</p>`;
  let body = '';
  if (odbView === 'hist') body = `<div class="card">${histHtml((D.historia || []).filter(h => String(h.day || '').slice(0, 7) === selMonth && (!selEmp || h.emp === selEmp)).map(h => Object.assign({}, h, { _for: h.emp ? empName(h.emp) : '' })))}</div>`;
  else if (!list.length) body = '<p class="mut">Brak odbić w tym okresie.</p>';
  else if (odbView === 'lista') {
    body = `<div class="scroll"><table><thead><tr><th>Data</th><th>Godz.</th><th>Pracownik</th><th>Typ</th><th>Budowa</th><th></th></tr></thead><tbody>${list.map(o => `<tr><td class="nowrap">${dmy(C.ymd(new Date(Number(o.ts))))} ${DOW[new Date(Number(o.ts)).getDay()]}</td><td class="nowrap">${hm(o.ts)}</td><td>${esc(empName(o.emp))}</td><td>${o.type === 'in' ? 'wejście' : 'wyjście'}</td>
      <td>${esc(siteName(o.site))} ${modeTag(o)}${o.note ? `<div class="sm mut">${esc(o.note)}</div>` : ''}${o.lat !== '' && o.lat != null ? ` <a class="sm" href="https://www.google.com/maps?q=${encodeURIComponent(o.lat + ',' + o.lng)}" target="_blank" rel="noopener">mapa</a>` : ''}</td>
      <td><button data-o="${esc(o.id)}">Edytuj</button></td></tr>`).join('')}</tbody></table></div>`;
  } else {
    // sesje (wejście–wyjście) pracownika w dniu, pogrupowane: tydzień → dzień → osoba
    const byEmp = {};
    list.forEach(o => { (byEmp[o.emp] = byEmp[o.emp] || []).push(Object.assign({}, o, { ts: Number(o.ts) })); });
    const days = {};
    Object.keys(byEmp).forEach(emp => C.sessions(byEmp[emp], Date.now(), 0, null).forEach(se => {
      const d = days[se.day] = days[se.day] || {}; (d[emp] = d[emp] || []).push(se);
    }));
    const weekStart = k => { const d = C.parseYmd(k), w = (d.getDay() + 6) % 7; return C.ymd(C.addDays(d, -w)); };
    const weeks = {};
    Object.keys(days).forEach(k => { (weeks[weekStart(k)] = weeks[weekStart(k)] || []).push(k); });
    const isoWeek = k => { const d = C.parseYmd(k); const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - (d.getDay() + 6) % 7); const w1 = new Date(t.getFullYear(), 0, 4); return 1 + Math.round(((t - w1) / 864e5 - 3 + (w1.getDay() + 6) % 7) / 7); };
    const curW = weekStart(C.ymd(new Date()));
    const chip = o => o ? `<button class="tchip" data-o="${esc(o.id)}" title="${o.type === 'in' ? 'wejście' : 'wyjście'} – kliknij, żeby poprawić">${hm(o.ts)}</button>` : '<span class="tag r">brak</span>';
    const flags = se => [se.in && se.in.src === 'admin' || se.out && se.out.src === 'admin' ? '<span class="tag y">ręcznie</span>' : '', se.auto ? '<span class="tag y">zakończono automatycznie</span>' : '',
      se.in && se.in.siteMode === 'reka' && Number(se.in.dist) > 0 ? '<span class="tag r">poza budową</span>' : '', se.in && se.in.siteMode === 'stale' ? '<span class="tag g">komputer</span>' : '', se.active ? '<span class="tag g">w pracy</span>' : ''].join(' ');
    body = Object.keys(weeks).sort().reverse().map(w => {
      const wEnd = C.ymd(C.addDays(C.parseYmd(w), 6)), dl = weeks[w].sort().reverse();
      const ppl = new Set(); dl.forEach(k => Object.keys(days[k]).forEach(e => ppl.add(e)));
      return `<details class="wk" ${w === curW || w === Object.keys(weeks).sort().reverse()[0] ? 'open' : ''}><summary><b>Tydzień ${isoWeek(w)}</b> · ${dmy(w)} – ${dmy(wEnd)} <span class="mut sm">· ${dl.length} dni z odbiciami</span></summary>
        ${dl.map(k => { const dd = C.parseYmd(k), hol = C.holidayName(k);
          return `<div class="dayb"><div class="dayh"><b>${DOW[dd.getDay()]} ${dmy(k)}</b>${hol ? ` <span class="tag r">${esc(hol)}</span>` : !C.isWorkday(dd) ? ' <span class="tag">weekend</span>' : ''} <span class="mut sm">· ${Object.keys(days[k]).length} os.</span></div>
          ${Object.keys(days[k]).sort((a, b) => empName(a).localeCompare(empName(b))).map(e => days[k][e].map(se => `<div class="sess"><div class="sn"><button class="lnk" data-dc="${esc(e)}|${k}">${esc(empName(e))} ›</button></div>
            <div class="st">${chip(se.in)} → ${chip(se.out)}${se.hours ? ` <span class="mut sm">${C.fmtH(se.hours)}</span>` : ''}</div>
            <div class="ss">${esc(siteName(se.site))} ${flags(se)}${[se.in, se.out].filter(x => x && x.note).map(x => `<div class="sm mut">${esc(x.note)}</div>`).join('')}</div></div>`).join('')).join('')}</div>`; }).join('')}</details>`;
    }).join('');
  }
  $('pm').innerHTML = top + body;
  $('oM').onchange = e => { selMonth = e.target.value || selMonth; rOdb(); };
  $('oE').onchange = e => { selEmp = e.target.value; rOdb(); };
  $('oV1').onclick = () => { odbView = 'tyg'; rOdb(); }; $('oV2').onclick = () => { odbView = 'lista'; rOdb(); }; $('oV3').onclick = () => { odbView = 'hist'; rOdb(); };
  $('oAdd').onclick = () => punchForm({ id: 'r' + uid(), ts: Date.now(), emp: selEmp || (activeEmps()[0] || {}).id, type: 'in', card: '', lat: '', lng: '', acc: '', site: '', siteMode: 'reka', src: 'admin', note: '' }, true);
  $('pm').querySelectorAll('[data-o]').forEach(b => b.onclick = () => punchForm(Object.assign({}, D.odbicia.find(o => o.id === b.dataset.o))));
  $('pm').querySelectorAll('[data-dc]').forEach(b => b.onclick = () => { const [e, k] = b.dataset.dc.split('|'); dayCard(e, k); });
}

/* ---- Historia zmian ---- */
const WHO_L = h => { const w = String(h.who || ''); if (w === 'szef') return { n: S.bossName || 'Mateusz', l: '(szef)' };
  if (w.indexOf('pracownik') === 0) return { n: empName(h.emp) || 'Pracownik', l: w.replace('pracownik', '').trim() };
  return { n: w.indexOf('system') === 0 ? 'System' : w || '?', l: w.indexOf('system') === 0 ? '(automat)' : '' }; };
function histHtml(list) {
  if (!list.length) return '<p class="sm mut">Brak zapisanych zmian (historia działa od wersji v34).</p>';
  const P = x => { try { return x ? JSON.parse(x) : null; } catch (e) { return null; } };
  const fld = (b, a, key, lab, f) => { const vb = b ? b[key] : undefined, va = a ? a[key] : undefined; if (b && a && String(vb) === String(va)) return ''; return `<div class="hrow">${lab}: <span class="mut">${vb !== undefined && vb !== '' ? esc(f(vb)) : '—'}</span> → <b>${va !== undefined && va !== '' ? esc(f(va)) : '—'}</b></div>`; };
  const tsF = v => { const d = new Date(Number(v)); return dmy(C.ymd(d)) + ' ' + hm(d.getTime()); };
  return list.slice().sort((a, b) => b.ts - a.ts).map(h => { const b = P(h.before), a = P(h.after);
    const what = h.tbl === 'odbicia' ? ((a || b || {}).type === 'out' ? 'Wyjście' : 'Wejście') : 'Wniosek / urlop';
    const body = h.tbl === 'odbicia' ? fld(b, a, 'ts', 'Godzina', tsF) + fld(b, a, 'type', 'Typ', v => v === 'in' ? 'wejście' : 'wyjście') + fld(b, a, 'site', 'Budowa', v => siteName(v)) + fld(b, a, 'note', 'Uwaga', v => v)
      : fld(b, a, 'from', 'Od', v => v) + fld(b, a, 'to', 'Do', v => v) + fld(b, a, 'status', 'Status', v => v || 'zatwierdzony') + fld(b, a, 'note', 'Uwaga', v => v);
    const W = WHO_L(h);
    return `<div class="hist"><div class="who">${av(W.n)}<div><b>${esc(W.n)}</b> <span class="mut">${esc(W.l)}</span>${h._for && h._for !== W.n ? ` <span class="mut">→ ${esc(h._for)}</span>` : ''}<div class="sm mut">${tsF(h.ts)}</div></div></div>
      <div class="hact"><b>${what}</b> <span class="${h.action === 'usunięto' ? 'hr' : h.action === 'utworzono' ? 'hg' : 'hy'}">(${esc(h.action)})</span></div>${body}</div>`; }).join('');
}

/* ---- Karta dnia pracownika (jak „Dzień” w Moniti): dopisz wejście/wyjście, zmień godziny i budowę ---- */
function dayCard(empId, day) {
  const p = D.pracownicy.find(x => x.id === empId); if (!p) return;
  const isToday = day === C.ymd(new Date());
  const ps = D.odbicia.filter(o => o.emp === empId && C.ymd(new Date(Number(o.ts))) === day).map(o => Object.assign({}, o, { ts: Number(o.ts) }));
  const ss = C.sessions(ps, Date.now(), roundMin(p), clampStart(p));
  const live = s => s.active ? Math.max(0, Date.now() - s.inT) / 3600e3 : s.hours;
  const tot = ss.reduce((a, s) => a + live(s), 0);
  const lv = C.leaveOn(D.urlopy, empId, day);
  const tm = ts => ts ? hm(ts) : '';
  const hl = (D.historia || []).filter(h => h.tbl === 'odbicia' && h.emp === empId && (h.day === day || [h.before, h.after].some(x => x && C.ymd(new Date((JSON.parse(x) || {}).ts || 0)) === day)));
  const cl = clampStart(p), endT = cl ? (() => { const [ch, cm] = String(cl).split(':').map(Number), [Y, M, Dd] = day.split('-').map(Number); return new Date(Y, M - 1, Dd, ch + 8, cm || 0).getTime(); })() : 0;
  const afterOf = s => endT && s.out && s.out.src !== 'auto' && s.out.ts >= endT + 15 * 60000 ? (s.out.ts - endT) / 3600e3 : 0;
  const chip = (o, lab) => o ? `<button class="tchp${lab === 'in' ? ' g' : ''}" data-po="${esc(o.id)}">${hm(o.ts)}</button>` : `<span class="tag r">brak</span>`;
  const sess = ss.map((s, i) => `<div class="dsess">
      <div class="dsh"><b>${s.active ? 'W pracy od ' + tm(s.in.ts) : s.in && s.out ? 'Praca' : 'Niepełne odbicie'}</b><span class="mut">${C.fmtH(live(s))} h${afterOf(s) ? ` <span class="tag">+${C.fmtH(afterOf(s))} po godz. (do wglądu)</span>` : ''}</span></div>
      <div class="dst"><div><span class="sm mut">Wejście</span>${s.in ? chip(s.in, 'in') : `<span class="tadd"><input type="time" id="dcI${i}" value="07:00"><button class="pri" data-addin="${i}">Dopisz</button></span>`}</div><span class="mut">→</span>
        <div><span class="sm mut">Wyjście</span>${s.out ? chip(s.out, 'out') + (s.auto ? ' <span class="tag y">auto</span>' : '') : `<span class="tadd"><input type="time" id="dcO${i}" value="${isToday ? hm(Date.now()) : '15:00'}"><button class="pri" data-addout="${i}">${s.active ? 'Zakończ pracę' : 'Dopisz'}</button></span>`}</div></div>
      <label class="sm mut">Budowa / oddział</label><select data-ssite="${i}">${siteOptions(s.site)}</select>
      ${s.in && (s.out || s.active) ? `<details class="chg"><summary class="sm"><b>⇄ Zmiana budowy w trakcie dnia</b></summary><div class="row"><div><label class="sm mut">O godzinie</label><input type="time" id="dcCT${i}" value="12:00"></div><div><label class="sm mut">Nowa budowa</label><select id="dcCS${i}">${siteOptions('')}</select></div></div><button class="pri" data-chg="${i}" style="width:100%;margin-top:6px">Zapisz zmianę budowy</button></details>` : ''}
      ${[...new Set([s.in, s.out].filter(x => x && x.note).map(x => x.note))].map(n => `<div class="sm mut">${esc(n)}</div>`).join('')}
    </div>`).join('');
  modal(`<div class="dch"><div class="who">${av(p.name)}<div><b>${esc(p.name)}</b><div class="sm mut">${esc(C.parseYmd(day).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</div></div></div>
      <div style="text-align:right"><span class="sm mut">Razem</span><div class="bign" style="font-size:32px">${C.fmtH(tot)} h</div></div></div>
    <div class="row" style="margin:8px 0"><div><label for="dcD">Dzień</label><input type="date" id="dcD" value="${day}"></div></div>
    ${lv ? `<div class="card" style="background:var(--ys);border-color:var(--y)"><b>${esc(C.LEAVE[lv.type] ? C.LEAVE[lv.type].n : lv.type)}</b></div>` : ''}
    ${sess || '<p class="mut">Brak odbić w tym dniu.</p>'}
    <div class="card dadd"><b>+ Dodaj wejście</b>
      <div class="row"><div><label for="dcF">Od</label><input type="time" id="dcF" value="${isToday && !ss.length ? hm(Date.now()) : '07:00'}"></div><div><label for="dcT">Do (puste = trwa)</label><input type="time" id="dcT" value="${isToday ? '' : '15:00'}"></div></div>
      <label for="dcS">Budowa / oddział</label><select id="dcS">${siteOptions(ss.length ? ss[ss.length - 1].site : (p.defSite || ''))}</select>
      <label for="dcN">Uwaga</label><input id="dcN" placeholder="np. telefon do odbijania był na innej budowie">
      <button class="pri" id="dcAdd" style="margin-top:10px;width:100%">Dodaj</button></div>
    ${ss.length > 1 ? `<label for="dcAll">Zmień budowę dla całego dnia</label><div class="row"><div><select id="dcAll">${siteOptions('')}</select></div><div style="flex:0 0 auto"><button id="dcAllOk">Zmień</button></div></div>` : ''}
    <details class="card"><summary><b>Historia zmian</b> <span class="sm mut">(${hl.length})</span></summary>${histHtml(hl)}</details>
    <div class="row" style="margin-top:14px"><button id="dcClose">Zamknij</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  const again = () => dayCard(empId, day);
  const ts = (hhmm) => { const [Y, M, Dd] = day.split('-').map(Number), [h, mi] = hhmm.split(':').map(Number); return new Date(Y, M - 1, Dd, h, mi).getTime(); };
  const mk = (type, t, site, note) => ({ id: 'r' + uid(), ts: t, emp: empId, type, card: '', lat: '', lng: '', acc: '', site, siteMode: site ? 'reka' : 'brak', src: 'admin', note: note || 'dopisane przez szefa' });
  $('dcClose').onclick = () => { closeMod(); render(); };
  $('dcD').onchange = e => e.target.value && dayCard(empId, e.target.value);
  $('mod').querySelectorAll('[data-po]').forEach(b => b.onclick = () => { const o = Object.assign({}, D.odbicia.find(x => x.id === b.dataset.po)); o.ts = Number(o.ts); o._back = again; punchForm(o); });
  $('mod').querySelectorAll('[data-ssite]').forEach(sel => sel.onchange = guard(async () => {
    const s = ss[Number(sel.dataset.ssite)];
    for (const o of [s.in, s.out].filter(Boolean)) {
      const r = Object.assign({}, D.odbicia.find(x => x.id === o.id)); r.site = sel.value; r.siteMode = sel.value ? 'reka' : 'brak';
      if (!/budowa zmieniona/.test(r.note || '')) r.note = (r.note ? r.note + ' · ' : '') + 'budowa zmieniona przez szefa';
      await save('odbicia', r);
    }
    toast('Zmieniono budowę'); again();
  }));
  if ($('dcAllOk')) $('dcAllOk').onclick = guard(async () => {
    for (const o of ps) { const r = Object.assign({}, D.odbicia.find(x => x.id === o.id)); r.site = $('dcAll').value; r.siteMode = r.site ? 'reka' : 'brak';
      if (!/budowa zmieniona/.test(r.note || '')) r.note = (r.note ? r.note + ' · ' : '') + 'budowa zmieniona przez szefa'; await save('odbicia', r); }
    toast('Zmieniono budowę dla całego dnia'); again();
  });
  $('mod').querySelectorAll('[data-chg]').forEach(b => b.onclick = guard(async () => {
    const i = Number(b.dataset.chg), s = ss[i], t = $('dcCT' + i).value, ns = $('dcCS' + i).value;
    if (!t) return toast('Wpisz godzinę zmiany');
    if (ns === s.site) return toast('Wybierz inną budowę niż obecna');
    const v = ts(t), end = s.out ? s.out.ts : Date.now();
    if (!(v > s.in.ts && v < end)) return toast('Godzina zmiany musi być między wejściem (' + hm(s.in.ts) + ') a ' + (s.out ? 'wyjściem (' + hm(s.out.ts) + ')' : 'teraz'));
    b.textContent = 'Zapisuję…';
    await save('odbicia', mk('out', v, s.site, 'zmiana budowy'));
    await save('odbicia', mk('in', v + 1000, ns, 'zmiana budowy'));
    if (s.out) { const r = Object.assign({}, D.odbicia.find(x => x.id === s.out.id)); r.site = ns; r.siteMode = ns ? 'reka' : 'brak'; await save('odbicia', r); }
    toast('Zapisano zmianę budowy'); again();
  }));
  $('mod').querySelectorAll('[data-addout]').forEach(b => b.onclick = guard(async () => {
    const s = ss[Number(b.dataset.addout)];
    const t = $('dcO' + b.dataset.addout).value; if (!t) return toast('Wpisz godzinę wyjścia');
    const v = ts(t); if (s.in && v <= s.in.ts) return toast('Wyjście musi być po wejściu');
    await save('odbicia', mk('out', v, s.site, 'wyjście dopisane przez szefa')); toast('Zapisano'); again();
  }));
  $('mod').querySelectorAll('[data-addin]').forEach(b => b.onclick = guard(async () => {
    const s = ss[Number(b.dataset.addin)];
    const t = $('dcI' + b.dataset.addin).value; if (!t) return toast('Wpisz godzinę wejścia');
    const v = ts(t); if (s.out && v >= s.out.ts) return toast('Wejście musi być przed wyjściem');
    await save('odbicia', mk('in', v, s.site, 'wejście dopisane przez szefa')); toast('Zapisano'); again();
  }));
  $('dcAdd').onclick = guard(async () => {
    const f = $('dcF').value, t = $('dcT').value, site = $('dcS').value, note = $('dcN').value.trim() || 'dopisane przez szefa';
    if (!f) return toast('Wpisz godzinę wejścia');
    const a = ts(f), b = t ? ts(t) : 0;
    if (b && b <= a) return toast('Godzina „do” musi być po „od”');
    if (!b && !isToday) return toast('Wpisz też godzinę „do” – to nie jest dzisiejszy dzień');
    if (ss.some(s => s.in && (s.out || s.active) && a < (s.out ? s.out.ts : Date.now()) && (b || Date.now()) > s.in.ts)) return toast('Ten czas nachodzi na istniejące odbicie – popraw godziny');
    $('dcAdd').textContent = 'Zapisuję…';
    await save('odbicia', mk('in', a, site, note));
    if (b) await save('odbicia', mk('out', b, site, note));
    toast('Dodano'); again();
  });
}
function punchForm(o, isNew) {
  const d = new Date(o.ts);
  modal(`<h2>${isNew ? 'Dopisz odbicie' : 'Popraw odbicie'}</h2>
    <label for="qE">Pracownik</label><select id="qE">${empOptions(o.emp, false)}</select>
    <div class="row"><div><label for="qD">Data</label><input type="date" id="qD" value="${C.ymd(d)}"></div><div><label for="qH">Godzina</label><input type="time" id="qH" value="${hm(o.ts)}"></div></div>
    <label for="qT">Typ</label><select id="qT"><option value="in" ${o.type === 'in' ? 'selected' : ''}>Wejście</option><option value="out" ${o.type === 'out' ? 'selected' : ''}>Wyjście</option></select>
    <label for="qS">Budowa</label><select id="qS">${siteOptions(o.site)}</select>
    <label for="qN">Uwaga (wymagana)</label><input id="qN" value="${esc(o.note || '')}" placeholder="np. zapomniał karty">
    <div class="row" style="margin-top:16px">${isNew ? '' : '<button class="dan" id="qDel">Usuń</button>'}<button id="qCan">Anuluj</button><button class="pri" id="qOk">Zapisz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  $('qCan').onclick = closeMod;
  if ($('qDel')) $('qDel').onclick = guard(async () => { if (!confirmIn('qDel')) return; await del('odbicia', o.id); closeMod(); render(); if (o._back) o._back(); });
  $('qOk').onclick = guard(async () => {
    const note = $('qN').value.trim(); if (!note) return toast('Wpisz uwagę – dlaczego poprawiasz');
    const [Y, M, Dd] = $('qD').value.split('-').map(Number), [h, mi] = $('qH').value.split(':').map(Number);
    const newTs = new Date(Y, M - 1, Dd, h, mi).getTime();
    const changed = !isNew && (newTs !== o.ts || o.site !== $('qS').value || o.type !== $('qT').value);
    Object.assign(o, { emp: $('qE').value, ts: newTs, type: $('qT').value, site: $('qS').value, note });
    if (isNew) o.siteMode = o.site ? 'reka' : 'brak';
    if (changed) { o.src = 'admin'; if (o.site) o.siteMode = 'reka'; }
    $('qOk').textContent = 'Zapisuję…';
    const back = o._back; delete o._back; await save('odbicia', o); closeMod(); render(); toast('Zapisano'); if (back) back();
  });
}

/* ---- Mapa ---- */
let mapDay = C.ymd(new Date()), mapWhole = false, lmap = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  if (loadLeaflet.p) return loadLeaflet.p;
  return (loadLeaflet.p = new Promise((res, rej) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.appendChild(css);
    const js = document.createElement('script'); js.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
    js.onload = res; js.onerror = () => { loadLeaflet.p = null; rej(new Error('Brak internetu – mapa się nie wczytała')); }; document.head.appendChild(js);
  }));
}
async function rMapa() {
  $('pm').innerHTML = `<div class="row"><div><label for="mD">Dzień</label><input type="date" id="mD" value="${mapDay}"></div>
    <div><label for="mE">Pracownik</label><select id="mE">${empOptions(selEmp, true)}</select></div>
    <div><label style="display:flex;gap:8px;align-items:center;color:var(--ink);margin-top:34px"><input id="mW" type="checkbox" style="width:22px;min-height:22px" ${mapWhole ? 'checked' : ''}> cały miesiąc</label></div></div>
    <p class="sm"><span class="tag g">● wejście</span> <span class="tag">● wyjście</span> <span class="tag r">● do sprawdzenia</span> · zielone pola = obszary budów</p>
    <div id="map" style="height:min(70vh,560px);border-radius:14px;border:1px solid var(--line);margin-top:8px"></div><div id="mList"></div>`;
  $('mD').onchange = e => { mapDay = e.target.value || mapDay; rMapa(); };
  $('mE').onchange = e => { selEmp = e.target.value; rMapa(); };
  $('mW').onchange = e => { mapWhole = e.target.checked; rMapa(); };
  const pts = D.odbicia.filter(o => {
    const k = C.ymd(new Date(o.ts));
    return (mapWhole ? k.slice(0, 7) === mapDay.slice(0, 7) : k === mapDay) && (!selEmp || o.emp === selEmp) && o.lat !== '' && o.lat != null;
  }).sort((a, b) => a.ts - b.ts);
  const noGps = D.odbicia.filter(o => { const k = C.ymd(new Date(o.ts)); return (mapWhole ? k.slice(0, 7) === mapDay.slice(0, 7) : k === mapDay) && (!selEmp || o.emp === selEmp) && (o.lat === '' || o.lat == null); }).length;
  $('mList').innerHTML = `<p class="sm mut">Odbić na mapie: ${pts.length}${noGps ? ` · bez lokalizacji (niewidoczne): ${noGps}` : ''}</p>`;
  try { await loadLeaflet(); } catch (e) { $('map').innerHTML = `<p style="padding:16px">${esc(e.message)}</p>`; return; }
  if (lmap) { lmap.remove(); lmap = null; }
  if (!$('map')) return;
  lmap = L.map('map');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(lmap);
  const bounds = [];
  D.budowy.filter(b => b.lat !== '' && b.lat != null).forEach(b => {
    const ll = [Number(b.lat), Number(b.lng)], pp = C.parsePoly(b.poly);
    (pp ? L.polygon(pp, { color: '#00a862', weight: 1, fillOpacity: .1 }) : L.circle(ll, { radius: Number(b.radius) || 200, color: '#00a862', weight: 1, fillOpacity: .08 })).addTo(lmap).bindTooltip(esc(b.name));
    if (!pts.length) bounds.push(ll);
  });
  pts.forEach(o => {
    const ll = [Number(o.lat), Number(o.lng)], fl = flagOf(o);
    L.circleMarker(ll, { radius: 9, weight: 2, color: '#fff', fillColor: fl ? '#d93a2b' : o.type === 'in' ? '#00a862' : '#0b0b10', fillOpacity: 1 }).addTo(lmap)
      .bindPopup(`<b>${esc(empName(o.emp))}</b><br>${dmy(C.ymd(new Date(o.ts)))} ${hm(o.ts)} – ${o.type === 'in' ? 'wejście' : 'wyjście'}<br>${esc(siteName(o.site))}${fl ? '<br><b style="color:#d93a2b">' + esc(fl) + '</b>' : ''}<br>dokładność GPS ±${esc(o.acc)} m`);
    bounds.push(ll);
  });
  if (bounds.length) lmap.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 }); else lmap.setView([50.06, 19.94], 11);
}

/* ---- Pracownicy ---- */
function rPrac() {
  $('pm').innerHTML = `<h2>Pracownicy</h2><div class="row"><div><button class="pri" id="pAdd">+ Dodaj pracownika</button></div><div><button id="pSms">✉ Wyślij SMS</button></div></div>
    ${D.pracownicy.map(p => { const cards = String(p.cards || '').split(/\s+/).filter(Boolean); return `<div class="card"><div class="row" style="align-items:center"><div style="flex:3 1 220px"><div class="who">${av(p.name)}<b>${esc(p.name)}</b></div> ${Number(p.active) === 0 ? '<span class="tag">nieaktywny</span>' : ''}
      <div class="sm">${p.pin ? '<span class="tag g">PIN ustawiony</span>' : '<span class="tag r">brak PIN-u</span>'} ${cards.length ? `<span class="tag g">kart: ${cards.length}</span>` : '<span class="tag r">brak karty</span>'} ${Number(p.fails) >= 3 ? ` <span class="tag r">konto zablokowane</span> <button data-unl="${esc(p.id)}" style="min-height:32px;padding:2px 10px">Odblokuj</button>` : ''}${contractTag(p)} ${p.phone ? '' : ' <span class="tag">brak telefonu</span>'} <span class="mut">urlop ${esc(C.limitsFor(p, new Date().getFullYear()).wyp)} dni${Number(p.rate) ? ' · ' + esc(p.rate) + ' zł/h' : ''}</span></div>
      ${C.empSettings(p, S).own || C.empSettings(p, S).quiet ? `<div class="sm">${C.empSettings(p, S).quiet ? '<span class="tag">wejście + 8 h</span> ' : `<span class="tag">start ${esc(C.empSettings(p, S).start)}</span> `}<span class="tag">${esc(String(C.empSettings(p, S).round)[0] === 'h' ? '±' + String(C.empSettings(p, S).round).slice(1) + ' min' : C.empSettings(p, S).round ? 'co ' + C.empSettings(p, S).round + ' min' : 'bez zaokr.')}</span>${C.empSettings(p, S).quiet ? ' <span class="tag">bez ostrzeżeń</span>' : ''}</div>` : ''}
      ${docsOf(p).length ? `<div class="sm">${docsOf(p).map(d => { const l = d.d ? daysLeft(d.d) : null; return `<span class="tag ${l === null ? '' : l < 0 ? 'r' : l <= 30 ? 'y' : 'g'}">${esc(d.n)}${d.d ? ' do ' + dmy(d.d) : ''}</span>`; }).join(' ')}</div>` : ''}</div>
      <div style="flex:0 0 auto"><button data-p="${esc(p.id)}">Edytuj</button></div></div></div>`; }).join('')}`;
  $('pSms').onclick = smsForm;
  $('pAdd').onclick = () => empForm({ id: 'p' + uid(), name: '', pin: '', cards: '', active: 1, leaveDays: 26, rate: 0, note: '' }, true);
  $('pm').querySelectorAll('button[data-unl]').forEach(b => b.onclick = guard(async () => { await save('pracownicy', Object.assign({}, D.pracownicy.find(x => x.id === b.dataset.unl), { fails: 0 })); rPrac(); toast('Odblokowano'); }));
  $('pm').querySelectorAll('button[data-p]').forEach(b => b.onclick = () => empForm(Object.assign({}, D.pracownicy.find(p => p.id === b.dataset.p))));
}
function smsForm() {
  const emps = activeEmps();
  modal(`<h2>SMS do pracowników</h2><p class="sm mut">Wysyłany z telefonu firmowego (musi być włączony i mieć zasięg).</p>
    ${emps.map(p => `<label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" data-s="${esc(p.id)}" style="width:22px;min-height:22px" ${p.phone ? 'checked' : 'disabled'}> ${esc(p.name)} <span class="sm mut">${esc(p.phone || 'brak telefonu')}</span></label>`).join('')}
    <label for="smT">Treść</label><textarea id="smT" rows="4" maxlength="600" placeholder="np. Jutro zbiórka 6:45 na Jagodowej 11."></textarea>
    <button id="smL" style="margin-top:6px">+ Wstaw link do urlopów</button>
    <p class="sm mut" id="smC">0 znaków</p>
    <div class="row" style="margin-top:12px"><button id="smX">Anuluj</button><button class="pri" id="smO">Wyślij</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  $('smT').oninput = () => { const n = $('smT').value.length; const pl = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test($('smT').value), per = pl ? 67 : 153, one = pl ? 70 : 160; $('smC').textContent = n + ' znaków' + (n > one ? ' – ' + Math.ceil(n / per) + ' SMS-y' + (pl ? ' (polskie znaki skracają SMS)' : '') : ''); };
  $('smL').onclick = () => { const t = $('smT'); t.value = (t.value ? t.value.trim() + '\n' : '') + 'Urlopy i wnioski (zaloguj sie swoim PIN-em): ' + location.origin + location.pathname + '?api=' + encodeURIComponent(cfg.url); t.oninput(); };
  $('smX').onclick = closeMod;
  $('smO').onclick = guard(async () => {
    const ids = [...$('mod').querySelectorAll('input[data-s]:checked')].map(i => i.dataset.s);
    if (!ids.length) return toast('Zaznacz odbiorców');
    if (!$('smT').value.trim()) return toast('Wpisz treść');
    $('smO').textContent = 'Wysyłam…';
    const r = await api({ action: 'sms', admin: adminPw, emps: ids, text: $('smT').value.trim() });
    closeMod(); toast('Wysłano do ' + r.sent + ' os.');
  });
}
function firstCarry(p) { const L = C.jp(p.limits), ks = Object.keys(L).map(Number); return ks.length ? Number(L[Math.min(...ks)].carry || 0) : 0; }
function empForm(p, isNew) {
  let cards = String(p.cards || '').split(/\s+/).filter(Boolean);
  let docs = docsOf(p);
  const readDocs = () => { docs = [...$('dList').querySelectorAll('.drow')].map(r => ({ n: r.querySelector('.dn').value.trim(), d: r.querySelector('.dd').value, r: Number(r.querySelector('.dr').value) || 30 })).filter(d => d.n || d.d); };
  const drawDocs = () => {
    $('dList').innerHTML = docs.map((d, i) => `<div class="drow"><input class="dn" list="docPre" value="${esc(d.n)}" placeholder="np. Uprawnienia SEP E"><input class="dd" type="date" value="${esc(d.d || '')}"><select class="dr" aria-label="Przypomnij wcześniej" title="Pierwsze przypomnienie">${[30, 60, 90, 180].map(v => `<option value="${v}" ${(Number(d.r) || 30) === v ? 'selected' : ''}>${v === 30 ? '30 dni' : v === 60 ? '2 mies.' : v === 90 ? '3 mies.' : '6 mies.'}</option>`).join('')}</select><button class="dan" data-di="${i}" aria-label="Usuń">✕</button></div>`).join('') || '<p class="sm mut">Brak wpisów.</p>';
    $('dList').querySelectorAll('button[data-di]').forEach(b => b.onclick = () => { readDocs(); docs.splice(+b.dataset.di, 1); drawDocs(); });
  };
  const drawCards = () => {
    $('cList').innerHTML = cards.length ? cards.map(c => `<div class="row" style="align-items:center"><div class="sm" style="flex:3 1 160px">Karta ${esc(c)}</div><div style="flex:0 0 auto"><button class="dan" data-c="${esc(c)}">Usuń</button></div></div>`).join('') : '<p class="sm mut">Brak przypisanych kart.</p>';
    $('cList').querySelectorAll('button[data-c]').forEach(b => b.onclick = () => { cards = cards.filter(c => c !== b.dataset.c); drawCards(); });
  };
  modal(`<h2>${isNew ? 'Nowy pracownik' : esc(p.name)}</h2>
    <label for="eN">Imię i nazwisko</label><input id="eN" value="${esc(p.name)}">
    <label for="ePh">Telefon (do SMS)</label><input id="ePh" type="tel" inputmode="tel" value="${esc(p.phone || '')}" placeholder="np. 600 100 200">
    <label for="eP">${p.pin ? 'Nowy PIN (zostaw puste, żeby nie zmieniać)' : 'PIN (4 cyfry)'}</label><input id="eP" inputmode="numeric" maxlength="4" pattern="[0-9]*" autocomplete="off">
    <h3>Karty</h3><div id="cList"></div>
    <button id="cScan">Dodaj kartę – przyłóż do telefonu</button>
    <p id="cMsg" class="sm mut"></p>
    <h3>Uprawnienia, badania, szkolenia</h3>
    <p class="sm mut">Data = do kiedy ważne. Lista obok = kiedy pierwsze przypomnienie (30 dni, 2, 3 lub 6 miesięcy przed); potem mailem jeszcze 30, 14 i 7 dni przed końcem.</p>
    <div id="dList"></div><datalist id="docPre">${DOC_PRESETS.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <button id="dAdd">+ Dodaj uprawnienie / badanie</button>
    <h3>Umowa</h3>
    <div class="row"><div><label for="eCt">Rodzaj umowy</label><select id="eCt"><option value="nieokr" ${p.contract !== 'okr' ? 'selected' : ''}>Na czas nieokreślony</option><option value="okr" ${p.contract === 'okr' ? 'selected' : ''}>Na czas określony</option></select></div>
    <div><label for="eCs">Od</label><input id="eCs" type="date" value="${esc(p.cStart || '')}"></div>
    <div id="eCeBox"><label for="eCe">Do (koniec umowy)</label><input id="eCe" type="date" value="${esc(p.cEnd || '')}"></div></div>
    <p class="sm mut">Przy umowie na czas określony urlop liczy się tylko do końca umowy. Po przedłużeniu wpisz nową datę – urlop przeliczy się sam. Przypomnienie o końcu umowy przyjdzie mailem miesiąc wcześniej.</p>
    <h3>Urodziny</h3>
    <div class="row"><div><label for="eBd">Data urodzenia</label><input id="eBd" type="date" value="${esc(p.birth || '')}"></div></div>
    <p class="sm mut">Przypomnienie w codziennym mailu 14 dni wcześniej (codziennie aż do dnia urodzin); w dniu urodzin – na ekranie Dziś.</p>
    <h3>Urlop</h3>
    <div class="row"><div><label for="eL">Wymiar urlopu ${new Date().getFullYear()} (20 lub 26 dni)</label><input id="eL" type="number" inputmode="numeric" value="${esc(C.limitsFor(p, new Date().getFullYear()).wyp)}"></div>
    <div><label for="eCar">Zaległy urlop na start (dni)</label><input id="eCar" type="number" inputmode="numeric" value="${esc(firstCarry(p))}"></div>
    <div><label for="eUb">Wykorzystane w ${new Date().getFullYear()} przed aplikacją (dni)</label><input id="eUb" type="number" inputmode="numeric" value="${esc(C.jp(p.limits)[new Date().getFullYear()] ? (C.jp(p.limits)[new Date().getFullYear()].usedBefore || 0) : 0)}"></div></div>
    <p class="sm mut">„Zaległy na start” – niewykorzystane dni sprzed rozpoczęcia korzystania z aplikacji. Później zaległy liczy się sam.</p>
    <h3>Godziny pracy – ustawienia indywidualne</h3>
    <p class="sm mut">Puste = tak jak w Ustawieniach dla wszystkich (${esc(S.start || '07:00')}, ${esc(roundLabel(roundMin()))}).</p>
    <div class="row"><div><label for="eSt">Rozpoczęcie pracy</label><input id="eSt" type="time" value="${esc(C.jp(p.cfg).start || '')}"></div>
    <div><label for="eRo">Zaokrąglanie</label><select id="eRo"><option value="">jak dla wszystkich</option>${[['h15', 'do pełnej godziny ±15 min'], ['h30', 'do pełnej godziny ±30 min'], [0, 'bez zaokrąglania']].map(([v, n]) => `<option value="${v}" ${C.jp(p.cfg).round != null && C.jp(p.cfg).round !== '' && String(C.jp(p.cfg).round) === String(v) ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="eQ" type="checkbox" style="width:22px;min-height:22px" ${C.empSettings(p).quiet ? 'checked' : ''}> Godzina obojętna – dzień liczy się od odbicia wejścia przez 8 h (koniec automatyczny), bez ostrzeżeń o spóźnieniach (np. biuro)</label>
    <div class="row">
    <div><label for="eR">Stawka (zł/h, do kosztów budów)</label><input id="eR" type="number" inputmode="decimal" step="0.01" value="${esc(p.rate || '')}"></div></div>
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="eA" type="checkbox" style="width:22px;min-height:22px" ${Number(p.active) !== 0 ? 'checked' : ''}> Pracownik aktywny (może się odbijać)</label>
    <div class="row" style="margin-top:16px">${isNew ? '' : '<button class="dan" id="eDel">Usuń</button>'}<button id="eCan">Anuluj</button><button class="pri" id="eOk">Zapisz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  drawCards(); drawDocs();
  const ctShow = () => $('eCeBox').classList.toggle('hide', $('eCt').value !== 'okr');
  $('eCt').onchange = ctShow; ctShow();
  $('dAdd').onclick = () => { readDocs(); docs.push({ n: '', d: '' }); drawDocs(); const ins = $('dList').querySelectorAll('.dn'); ins[ins.length - 1].focus(); };
  const stop = () => { cardHandler = null; };
  $('cScan').onclick = async () => {
    if (!nfcOn) await startNfc(true);
    $('cMsg').textContent = nfcOn ? 'Przyłóż kartę do tyłu telefonu…' : 'NFC niedostępne. Możesz użyć czytnika USB – przyłóż kartę teraz.';
    cardHandler = c => {
      const other = D.pracownicy.find(x => x.id !== p.id && String(x.cards || '').split(/\s+/).map(normCard).includes(c));
      if (other) { $('cMsg').textContent = 'Ta karta jest już przypisana: ' + other.name; return; }
      if (!cards.includes(c)) cards.push(c);
      $('cMsg').textContent = 'Dodano kartę ' + c + '. Pamiętaj, żeby zapisać.'; stop(); drawCards();
    };
  };
  $('eCan').onclick = () => { stop(); closeMod(); };
  if ($('eDel')) $('eDel').onclick = guard(async () => { if (!confirmIn('eDel')) return; stop(); await del('pracownicy', p.id); closeMod(); rPrac(); });
  $('eOk').onclick = guard(async () => {
    const name = $('eN').value.trim(), pin = $('eP').value.trim();
    if (!name) return toast('Podaj imię');
    if (pin && !/^\d{4}$/.test(pin)) return toast('PIN musi mieć 4 cyfry');
    const newPin = pin ? await pinHash(p.id, pin) : p.pin;
    readDocs();
    if ($('eCt').value === 'okr' && !$('eCe').value) return toast('Podaj datę końca umowy');
    const Y = new Date().getFullYear(), L = C.jp(p.limits);
    const y0 = Object.keys(L).length ? Math.min(...Object.keys(L).map(Number)) : Y;
    L[Y] = Object.assign({}, C.limitsFor(p, Y), L[Y] || {}, { wyp: Number($('eL').value) || 26, usedBefore: Number($('eUb').value) || 0, ok: 1 }); delete L[Y].inherited;
    if (L[Y].carry == null) L[Y].carry = 0;
    L[Math.min(y0, Y)] = Object.assign(L[Math.min(y0, Y)] || {}, { carry: Number($('eCar').value) || 0 });
    p.phone = $('ePh').value.trim();
    { const c = C.jp(p.cfg); c.start = $('eSt').value || ''; c.round = $('eRo').value; c.quiet = $('eQ').checked ? 1 : 0;
      if (!c.start) delete c.start; if (c.round === '') delete c.round; if (!c.quiet) delete c.quiet;
      p.cfg = Object.keys(c).length ? JSON.stringify(c) : ''; }
    Object.assign(p, { birth: $('eBd').value, contract: $('eCt').value, cStart: $('eCs').value, cEnd: $('eCt').value === 'okr' ? $('eCe').value : '', limits: JSON.stringify(L) });
    Object.assign(p, { name, pin: newPin, cards: cards.join(' '), docs: JSON.stringify(docs), leaveDays: Number($('eL').value) || 26, rate: Number($('eR').value) || 0, active: $('eA').checked ? 1 : 0 });
    stop(); $('eOk').textContent = 'Zapisuję…';
    await save('pracownicy', p);
    conf.pracownicy = D.pracownicy.map(x => ({ id: x.id, name: x.name, pin: x.pin, cards: x.cards, active: x.active, leaveDays: x.leaveDays, contract: x.contract, cStart: x.cStart, cEnd: x.cEnd, limits: x.limits, cfg: x.cfg, device: x.device, pcSite: x.pcSite })); store.set('conf', conf);
    closeMod(); rPrac(); toast('Zapisano');
  });
}

/* ---- Sprzęt (wzorcowanie mierników) ---- */
const EQ_KINDS = ['Miernik wielofunkcyjny', 'Miernik izolacji', 'Miernik impedancji pętli', 'Miernik RCD', 'Miernik rezystancji uziemień', 'Miernik rezystancji niskich', 'Luksomierz', 'Kamera termowizyjna', 'Inny'];
function rSprz() {
  const list = (D.sprzet || []).slice().sort((a, b) => String(a.validTo || '9') < String(b.validTo || '9') ? -1 : 1);
  $('pm').innerHTML = `<h2>Sprzęt pomiarowy</h2>
    <p class="sm mut">Daty ważności wzorcowania. Przypomnienie mailem 30, 14 i 7 dni przed końcem, w dniu końca i dzień po. Protokoły pomiarów rób tylko miernikami z ważnym świadectwem.</p>
    <div class="row"><div><button class="pri" id="eqAdd">+ Dodaj miernik / sprzęt</button></div></div>
    ${list.length ? list.map(e => { const l = e.validTo ? daysLeft(String(e.validTo)) : null; return `<div class="card"><div class="row" style="align-items:center"><div style="flex:3 1 220px">
      <b>${esc(e.name)}</b>${e.serial ? ` <span class="mut sm">nr ${esc(e.serial)}</span>` : ''}${Number(e.active) === 0 ? ' <span class="tag">wycofany</span>' : ''}
      <div class="sm">${e.kind ? esc(e.kind) + ' · ' : ''}${l === null ? '<span class="tag">brak daty</span>' : `<span class="tag ${l < 0 ? 'r' : l <= 30 ? 'y' : 'g'}">${l < 0 ? 'NIEWAŻNE od ' + dmy(e.validTo) : 'ważne do ' + dmy(e.validTo) + (l <= 30 ? ' (' + l + ' dni)' : '')}</span>`}
      ${e.certNo ? ` · świadectwo ${esc(e.certNo)}` : ''}${e.holder ? ` · u: ${esc(e.holder)}` : ''}</div>${e.note ? `<div class="sm mut">${esc(e.note)}</div>` : ''}</div>
      <div style="flex:0 0 auto"><button data-eq="${esc(e.id)}">Edytuj</button></div></div></div>`; }).join('') : '<p class="mut">Nie dodano jeszcze sprzętu.</p>'}`;
  const vl = (D.pojazdy || []).slice().sort((a, b) => (a.car + a.kind) < (b.car + b.kind) ? -1 : 1);
  $('pm').insertAdjacentHTML('beforeend', `<h2 style="margin-top:28px">Samochody – OC, AC, przegląd</h2>
    <p class="sm mut">Przypomnienie mailem 30, 14 i 7 dni przed końcem, w dniu końca i dzień po. Po odnowieniu wpisz nowe daty.</p>
    <div class="row"><div><button class="pri" id="vAdd">+ Dodaj polisę / przegląd</button></div></div>
    ${vl.length ? vl.map(v => { const l = v.to ? daysLeft(String(v.to)) : null; return `<div class="card"><div class="row" style="align-items:center"><div style="flex:3 1 220px">
      <b>${esc(v.car)}</b>${v.reg ? ` <span class="mut sm">${esc(v.reg)}</span>` : ''} · <b>${esc(v.kind)}</b>${Number(v.active) === 0 ? ' <span class="tag">nieaktywne</span>' : ''}
      <div class="sm">${v.company ? esc(v.company) + ' · ' : ''}${v.number ? 'nr ' + esc(v.number) + ' · ' : ''}${l === null ? '<span class="tag">brak daty</span>' : `<span class="tag ${l < 0 ? 'r' : l <= 30 ? 'y' : 'g'}">${l < 0 ? 'NIEWAŻNE od ' + dmy(v.to) : 'ważne do ' + dmy(v.to) + (l <= 30 ? ' (' + l + ' dni)' : '')}</span>`}</div>
      ${v.note ? `<div class="sm mut">${esc(v.note)}</div>` : ''}</div><div style="flex:0 0 auto"><button data-veh="${esc(v.id)}">Edytuj</button></div></div></div>`; }).join('') : '<p class="mut">Brak wpisów.</p>'}`);
  $('vAdd').onclick = () => vehForm({ id: 'v' + uid(), car: '', reg: '', kind: 'OC', company: '', number: '', from: '', to: '', note: '', active: 1 }, true);
  $('pm').querySelectorAll('button[data-veh]').forEach(b => b.onclick = () => vehForm(Object.assign({}, D.pojazdy.find(x => x.id === b.dataset.veh))));
  $('eqAdd').onclick = () => eqForm({ id: 's' + uid(), name: '', serial: '', kind: EQ_KINDS[0], calDate: '', validTo: '', certNo: '', holder: '', note: '', active: 1 }, true);
  $('pm').querySelectorAll('button[data-eq]').forEach(b => b.onclick = () => eqForm(Object.assign({}, D.sprzet.find(x => x.id === b.dataset.eq))));
}
function eqForm(e, isNew) {
  modal(`<h2>${isNew ? 'Nowy sprzęt' : esc(e.name)}</h2>
    <label for="qN">Nazwa / model</label><input id="qN" value="${esc(e.name)}" placeholder="np. Sonel MPI-540">
    <div class="row"><div><label for="qS">Numer seryjny</label><input id="qS" value="${esc(e.serial)}"></div>
    <div><label for="qK">Rodzaj</label><select id="qK">${EQ_KINDS.map(k => `<option ${k === e.kind ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></div></div>
    <div class="row"><div><label for="qC">Data wzorcowania</label><input id="qC" type="date" value="${esc(e.calDate || '')}"></div>
    <div><label for="qV">Ważne do</label><input id="qV" type="date" value="${esc(e.validTo || '')}"></div></div>
    <div class="row"><button id="q12">+12 mies.</button><button id="q13">+13 mies.</button></div>
    <p class="sm mut">Wpisz datę wzorcowania i kliknij +12 lub +13 mies., albo wpisz „ważne do” ze świadectwa.</p>
    <div class="row"><div><label for="qNo">Nr świadectwa</label><input id="qNo" value="${esc(e.certNo || '')}"></div><div><label for="qH">U kogo jest</label><input id="qH" value="${esc(e.holder || '')}" list="eqHold"><datalist id="eqHold">${D.pracownicy.map(p => `<option value="${esc(p.name)}">`).join('')}</datalist></div></div>
    <label for="qNt">Uwagi</label><input id="qNt" value="${esc(e.note || '')}" placeholder="np. laboratorium, koszt wzorcowania">
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="qA" type="checkbox" style="width:22px;min-height:22px" ${Number(e.active) !== 0 ? 'checked' : ''}> W użyciu (przypominaj o wzorcowaniu)</label>
    <div class="row" style="margin-top:16px">${isNew ? '' : '<button class="dan" id="qDel">Usuń</button>'}<button id="qCan">Anuluj</button><button class="pri" id="qOk">Zapisz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  const addM = n => { if (!$('qC').value) return toast('Najpierw wpisz datę wzorcowania'); const d = C.parseYmd($('qC').value); $('qV').value = C.ymd(new Date(d.getFullYear(), d.getMonth() + n, d.getDate())); };
  $('q12').onclick = () => addM(12); $('q13').onclick = () => addM(13);
  $('qCan').onclick = closeMod;
  if ($('qDel')) $('qDel').onclick = guard(async () => { if (!confirmIn('qDel')) return; await del('sprzet', e.id); closeMod(); rSprz(); });
  $('qOk').onclick = guard(async () => {
    if (!$('qN').value.trim()) return toast('Podaj nazwę');
    Object.assign(e, { name: $('qN').value.trim(), serial: $('qS').value.trim(), kind: $('qK').value, calDate: $('qC').value, validTo: $('qV').value, certNo: $('qNo').value.trim(), holder: $('qH').value.trim(), note: $('qNt').value.trim(), active: $('qA').checked ? 1 : 0 });
    $('qOk').textContent = 'Zapisuję…';
    if (!D.sprzet) D.sprzet = [];
    await save('sprzet', e); closeMod(); rSprz(); toast('Zapisano');
  });
}

function vehForm(v, isNew) {
  const cars = [...new Set((D.pojazdy || []).map(x => x.car).concat(['Ford Tourneo', 'Opel Movano']))];
  modal(`<h2>${isNew ? 'Nowa polisa / przegląd' : esc(v.car + ' – ' + v.kind)}</h2>
    <div class="row"><div><label for="vC">Samochód</label><input id="vC" value="${esc(v.car)}" list="vCars"><datalist id="vCars">${cars.map(c => `<option value="${esc(c)}">`).join('')}</datalist></div>
    <div><label for="vR">Nr rejestracyjny</label><input id="vR" value="${esc(v.reg)}"></div></div>
    <div class="row"><div><label for="vK">Rodzaj</label><select id="vK">${['OC', 'AC', 'Przegląd techniczny', 'Inne'].map(k => `<option ${k === v.kind ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
    <div><label for="vCo">Ubezpieczyciel / stacja</label><input id="vCo" value="${esc(v.company)}"></div></div>
    <label for="vN">Numer polisy</label><input id="vN" value="${esc(v.number)}">
    <div class="row"><div><label for="vF">Ważne od</label><input id="vF" type="date" value="${esc(v.from || '')}"></div><div><label for="vT">Ważne do</label><input id="vT" type="date" value="${esc(v.to || '')}"></div></div>
    <label for="vPr">Składka za cały okres (zł netto) – do rozliczenia kosztów aut</label><input id="vPr" type="text" inputmode="decimal" value="${esc(v.premium || '')}">
    <label for="vNt">Uwagi</label><input id="vNt" value="${esc(v.note || '')}">
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="vA" type="checkbox" style="width:22px;min-height:22px" ${Number(v.active) !== 0 ? 'checked' : ''}> Przypominaj mailem</label>
    <div class="row" style="margin-top:16px">${isNew ? '' : '<button class="dan" id="vDel">Usuń</button>'}<button id="vCan">Anuluj</button><button class="pri" id="vOk">Zapisz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  $('vCan').onclick = closeMod;
  if ($('vDel')) $('vDel').onclick = guard(async () => { if (!confirmIn('vDel')) return; await del('pojazdy', v.id); closeMod(); rSprz(); });
  $('vOk').onclick = guard(async () => {
    if (!$('vC').value.trim()) return toast('Podaj samochód');
    if (!$('vT').value) return toast('Podaj datę „ważne do”');
    Object.assign(v, { car: $('vC').value.trim(), reg: $('vR').value.trim(), kind: $('vK').value, company: $('vCo').value.trim(), number: $('vN').value.trim(), from: $('vF').value, to: $('vT').value, note: $('vNt').value.trim(), active: $('vA').checked ? 1 : 0, premium: numIn($('vPr').value) || '' });
    $('vOk').textContent = 'Zapisuję…';
    if (!D.pojazdy) D.pojazdy = [];
    await save('pojazdy', v); closeMod(); rSprz(); toast('Zapisano');
  });
}

/* ---- Ustawienia ---- */
function rUst() {
  $('pm').innerHTML = `<h2>Ustawienia</h2>
    <div class="card"><b>Ten telefon</b><p class="sm">Odbić w kolejce: ${queue.length} · Dane pracowników z: ${conf.at ? new Date(conf.at).toLocaleString('pl-PL') : '—'}<br>NFC: ${nfcOn ? 'włączone' : ('NDEFReader' in window ? 'wyłączone' : 'niedostępne w tej przeglądarce')}</p>
    <div class="row"><button id="uSync">Wyślij kolejkę teraz</button><button id="uOut">Wyloguj panel szefa</button></div></div>
    <div class="card"><b>Link dla pracowników (urlopy na prywatnym telefonie)</b>
      <p class="sm mut">Wyślij ten link pracownikom SMS-em lub WhatsAppem. Otwiera się w zwykłej przeglądarce – logowanie swoim PIN-em, podgląd urlopu i wnioski. Odbijać się przez ten link nie da. 3 błędne PIN-y blokują konto (odblokujesz w zakładce Pracownicy).</p>
      <input id="uLink" readonly value="${esc(location.origin + location.pathname + '?api=' + encodeURIComponent(cfg.url))}" style="font-size:13px">
      <div class="row" style="margin-top:8px"><button class="pri" id="uLinkC">Kopiuj link</button></div></div>
    <div class="card"><b>Miesięczna ewidencja mailem</b>
      <p class="sm mut">W ostatni dzień roboczy miesiąca ok. 16:00 przychodzi mail z ewidencją wszystkich pracowników: PDF do podpisu i plik do Excela. Zawsze do Ciebie, a jeśli wpiszesz adres poniżej – także do księgowej.</p>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="uMo" type="checkbox" style="width:22px;min-height:22px" ${String(S.monthlyOn) === '0' ? '' : 'checked'}> Wysyłaj automatycznie</label>
      <label for="uAcc">E-mail księgowej (opcjonalnie, kilka adresów rozdziel przecinkiem)</label><input id="uAcc" type="email" value="${esc(S.accEmail || '')}" placeholder="puste = tylko do Ciebie">
      <div class="row" style="margin-top:8px"><button class="pri" id="uMoSave">Zapisz</button></div>
      <div class="row"><div><label for="uMoM">Wyślij teraz ewidencję za</label><input id="uMoM" type="month" value="${selMonth}"></div><div><button id="uMoSend">Wyślij ewidencję teraz</button></div></div></div>
    <div class="card"><b>SMS z telefonu firmowego</b>
      <p class="sm mut">Dane z aplikacji „SMS Gateway for Android” na telefonie firmowym (sekcja Cloud Server: Username i Password).</p>
      <div class="row"><div><label for="uSu">Username</label><input id="uSu" value="${esc(S.smsUser || '')}" autocomplete="off"></div><div><label for="uSp">Password</label><input id="uSp" value="${esc(S.smsPass || '')}" autocomplete="off"></div></div>
      <div class="row" style="margin-top:8px"><button class="pri" id="uSmsSave">Zapisz</button></div>
      <h3 style="margin-top:18px">Automatyczny SMS: brak odbicia wejścia</h3>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="uLOn" type="checkbox" style="width:22px;min-height:22px" ${String(S.smsLateOn) === '1' ? 'checked' : ''}> Włączony</label>
      <p class="sm mut">W dni robocze (bez weekendów i świąt), o wybranej godzinie, SMS idzie do każdego, kto nie ma odbicia wejścia i nie ma zatwierdzonego urlopu ani L4. Wysyła się raz dziennie.</p>
      <div class="row"><div><label for="uLT">Godzina</label><input id="uLT" type="time" value="${esc(S.smsLateTime || '07:05')}"></div><div><label for="uLB">Kopia do Ciebie – Twój numer (opcjonalnie)</label><input id="uLB" type="tel" inputmode="tel" value="${esc(S.smsBoss || '')}" placeholder="lista spóźnionych na Twój telefon"></div></div>
      <label for="uLX">Treść ({imie} = imię pracownika)</label><textarea id="uLX" rows="3" maxlength="300">${esc(S.smsLateText || 'Dzień dobry {imie}, nie widzę dziś Twojego odbicia wejścia. Odbij się kartą albo daj znać szefowi. Ele-and')}</textarea>
      <div class="row" style="margin-top:8px"><button class="pri" id="uLSave">Zapisz regułę</button></div>
      <h3 style="margin-top:18px">Automatyczny SMS: decyzja o wniosku urlopowym</h3>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="uDOn" type="checkbox" style="width:22px;min-height:22px" ${String(S.smsDecisionOn) !== '0' ? 'checked' : ''}> Wysyłaj pracownikowi SMS, gdy zaakceptuję albo odrzucę jego wniosek (z powodem odrzucenia)</label>
      <div class="row"><div><label for="uSt">Testowy SMS na numer</label><input id="uSt" type="tel" inputmode="tel" placeholder="Twój numer"></div><div><button id="uSmsTest">Wyślij test</button></div></div></div>
    <div class="card"><b>Kopia zapasowa</b>
      <p class="sm mut">1. dnia każdego miesiąca o 3:00 cały arkusz kopiuje się na Twój Dysk Google do folderu „Czas pracy – kopie zapasowe” (trzymane są 24 ostatnie kopie). Żeby przywrócić dane, otwórz kopię i skopiuj z niej potrzebne wiersze.</p>
      <div class="row"><div><button id="uBak">Zrób kopię teraz</button></div></div></div>
    <div class="card"><b>Telefon firmowy</b>
      <p class="sm mut">Podpisy WLZ i harmonogram mieszkań pokazują się tylko na urządzeniu oznaczonym jako telefon firmowy. Na innych telefonach i komputerach ich nie widać (szef dalej ma je w Panelu).</p>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="uFirm" type="checkbox" style="width:22px;min-height:22px" ${store.get('firm', 0) ? 'checked' : ''}> To urządzenie jest telefonem firmowym – pokazuj Podpisy WLZ</label></div>
    <div class="card"><b>Stanowisko komputerowe (dla osoby bez karty)</b>
      ${pcSt ? `<p>Ten komputer jest stanowiskiem dla: <b>${esc(empName(pcSt.emp))}</b> · oddział: <b>${esc(siteName(pcSt.site))}</b></p><button class="dan" id="pcOff">Wyłącz stanowisko na tym komputerze</button>` : `
      <p class="sm mut">Otwórz panel <b>na komputerze tej osoby</b> i ustaw stanowisko tutaj. Odbijać się będzie PIN-em, bez karty i GPS, a odbicia przypiszą się do wybranego oddziału. Z innych urządzeń jej odbicia z komputera nie zostaną przyjęte.</p>
      <div class="row"><div><label for="pcE">Pracownik</label><select id="pcE">${empOptions('', false)}</select></div><div><label for="pcS">Oddział / budowa</label><select id="pcS">${siteOptions('')}</select></div></div>
      <button class="pri" id="pcOn" style="margin-top:10px">Ustaw ten komputer jako stanowisko</button>`}</div>
    <div class="card"><b>Sposób liczenia w ewidencji</b>
      <label for="uM">Tryb</label>
      <select id="uM"><option value="dniowki" ${dailyMode() ? 'selected' : ''}>Dniówki – każdy dzień obecności = 8 h</option><option value="godziny" ${dailyMode() ? '' : 'selected'}>Rzeczywiste godziny z odbić</option></select>
      <label for="uS">Godzina rozpoczęcia dniówki</label><input id="uS" type="time" value="${esc(S.start || '07:00')}">
      <p class="sm mut">W trybie dniówek ewidencja pokazuje stałe godziny (np. 7:00–15:00) i 8 h za każdy dzień z odbiciem, bez nadgodzin. Rzeczywiste godziny nadal są zapisane – raport budów, mapa i mail tygodniowy liczą je zawsze. Przełączyć można w każdej chwili, także wstecz.</p></div>
    <div class="card"><b>Przyjście przed czasem i wyjście po czasie</b> <span class="sm mut">(tryb rzeczywistych godzin)</span>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="uC" type="checkbox" style="width:22px;min-height:22px" ${clampStart() ? 'checked' : ''}> Licz tylko w godzinach dniówki (od godziny rozpoczęcia przez 8 h)</label>
      <p class="sm mut">Np. przy 7:00–15:00: odbicie o 6:46 liczy się od 7:00, wyjście o 15:20 – do 15:00. Spóźnienie albo wcześniejsze wyjście liczy się według zaokrąglania poniżej. Raport budów liczy zawsze prawdziwy czas.</p></div>
    <div class="card"><b>Zaokrąglanie czasu</b> <span class="sm mut">(tylko w trybie rzeczywistych godzin)</span>
      <label for="uR">Godziny wejścia i wyjścia w ewidencji i raportach budów</label>
      <select id="uR">${[[0, 'bez zaokrąglania'], ['h', 'do pełnej godziny z tolerancją ±'], [5, 'do 5 minut'], [10, 'do 10 minut'], [15, 'do 15 minut'], [30, 'do 30 minut']].map(([v, n]) => `<option value="${v}" ${String(roundMin())[0] === 'h' ? (v === 'h' ? 'selected' : '') : String(roundMin()) === String(v) ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <div id="uTolBox"><label for="uTol">Tolerancja ± (minuty)</label><input id="uTol" type="number" inputmode="numeric" min="1" max="59" value="${String(roundMin())[0] === 'h' ? esc(String(roundMin()).slice(1)) : 15}"></div>
      <p class="sm mut">„Do pełnej godziny ±15”: 6:45 → 7:00, 7:03 → 7:00, 14:52 → 15:00, ale 7:20 zostaje 7:20. Spóźnienia i wcześniejsze wyjścia są zawsze oznaczone w ewidencji z prawdziwą godziną odbicia. „Do 15 minut”: 7:07 → 7:00, 7:08 → 7:15. W zakładce Odbicia zawsze widać dokładne godziny.</p></div>
    <div class="card"><b>Codzienny mail z brakami</b>
      <label for="uE">Adres e-mail (puste = konto Google, na którym jest arkusz)</label>
      <input id="uE" type="email" value="${esc(S.email || '')}" placeholder="biuro.eleand@gmail.com">
      <p class="sm mut">Wysyłany codziennie ok. 19:00, tylko gdy coś się nie zgadza: brak wyjścia, odbicie poza budową, brak odbić w dzień roboczy bez urlopu.</p>
      <p class="sm mut">W poniedziałek ok. 7:00 przychodzi też podsumowanie poprzedniego tygodnia: godziny każdego pracownika i każdej budowy.</p>
      <div class="row"><button class="pri" id="uSave">Zapisz ustawienia</button><button id="uTest">Testowy mail dzienny</button><button id="uTestW">Testowy mail tygodniowy</button></div></div>
    <div class="card"><b>Połączenie</b><p class="sm mut" style="overflow-wrap:anywhere">${esc(cfg.url)}</p><button class="dan" id="uReset">Zmień adres / klucz</button></div>
    <div class="card sm"><b>Jak liczone są godziny</b><p>W trybie dniówek każdy dzień z odbiciem to 8 h. W trybie godzin czas pracy to suma par wejście → wyjście, przypisana do dnia wejścia. Nadgodziny = ponad 8 h w danym dniu. Pora nocna 22:00–6:00. Wymiar miesiąca = 8 h × dni robocze, minus 8 h za święto w sobotę (art. 130 KP). Budowa przypisywana jest na podstawie GPS w chwili odbicia (promień budowy + dokładność GPS); gdy GPS nie trafi, pracownik wybiera budowę z listy – takie odbicie nie jest blokowane, ale trafia do „Do sprawdzenia” i do maila z odległością od budowy.</p></div>`;
  $('uSave').onclick = guard(async () => {
    $('uSave').textContent = 'Zapisuję…';
    const rv = $('uR').value === 'h' ? 'h' + Math.min(59, Math.max(1, Number($('uTol').value) || 15)) : (Number($('uR').value) || 0);
    await save('ustawienia', { id: 'round', value: rv });
    await save('ustawienia', { id: 'email', value: $('uE').value.trim() });
    await save('ustawienia', { id: 'mode', value: $('uM').value });
    await save('ustawienia', { id: 'start', value: $('uS').value || '07:00' });
    await save('ustawienia', { id: 'clamp', value: $('uC').checked ? '1' : '0' }); S.clamp = $('uC').checked ? '1' : '0';
    S.round = rv; S.email = $('uE').value.trim(); S.mode = $('uM').value; S.start = $('uS').value || '07:00';
    toast('Zapisano'); rUst();
  });
  $('uTest').onclick = guard(async () => { $('uTest').textContent = 'Wysyłam…'; await api({ action: 'testmail', admin: adminPw }); toast('Mail wysłany – sprawdź skrzynkę'); $('uTest').textContent = 'Testowy mail dzienny'; });
  $('uTestW').onclick = guard(async () => { $('uTestW').textContent = 'Wysyłam…'; await api({ action: 'testweekly', admin: adminPw }); toast('Mail tygodniowy wysłany'); $('uTestW').textContent = 'Testowy mail tygodniowy'; });
  $('uMoSave').onclick = guard(async () => {
    await save('ustawienia', { id: 'monthlyOn', value: $('uMo').checked ? '1' : '0' });
    await save('ustawienia', { id: 'accEmail', value: $('uAcc').value.trim() });
    S.monthlyOn = $('uMo').checked ? '1' : '0'; S.accEmail = $('uAcc').value.trim(); toast('Zapisano');
  });
  $('uMoSend').onclick = guard(async () => {
    $('uMoSend').textContent = 'Wysyłam…';
    try { const r = await api({ action: 'sendmonthly', admin: adminPw, month: $('uMoM').value || selMonth }); toast('Wysłano do: ' + r.to, 6000); }
    finally { $('uMoSend').textContent = 'Wyślij ewidencję teraz'; }
  });
  $('uSmsSave').onclick = guard(async () => {
    await save('ustawienia', { id: 'smsUser', value: $('uSu').value.trim() });
    await save('ustawienia', { id: 'smsPass', value: $('uSp').value.trim() });
    S.smsUser = $('uSu').value.trim(); S.smsPass = $('uSp').value.trim(); toast('Zapisano dane bramki SMS');
  });
  $('uBak').onclick = guard(async () => { $('uBak').textContent = 'Kopiuję…'; try { const r = await api({ action: 'backup', admin: adminPw }); toast('Kopia zapisana na Dysku Google: ' + r.name, 7000); } finally { $('uBak').textContent = 'Zrób kopię teraz'; } });
  $('uDOn').onchange = guard(async () => { const v = $('uDOn').checked ? '1' : '0'; await save('ustawienia', { id: 'smsDecisionOn', value: v }); S.smsDecisionOn = v; toast(v === '1' ? 'SMS po decyzji: włączony' : 'SMS po decyzji: wyłączony'); });
  $('uLSave').onclick = guard(async () => {
    const v = { smsLateOn: $('uLOn').checked ? '1' : '0', smsLateTime: $('uLT').value || '07:05', smsBoss: $('uLB').value.trim(), smsLateText: $('uLX').value.trim() };
    for (const k in v) { await save('ustawienia', { id: k, value: v[k] }); S[k] = v[k]; }
    toast(v.smsLateOn === '1' ? 'Reguła włączona – SMS-y od najbliższego dnia roboczego o ' + v.smsLateTime : 'Zapisano (reguła wyłączona)', 5000);
  });
  $('uSmsTest').onclick = guard(async () => {
    if (!$('uSt').value.trim()) return toast('Wpisz numer');
    $('uSmsTest').textContent = 'Wysyłam…';
    try { await api({ action: 'sms', admin: adminPw, numbers: [$('uSt').value.trim()], text: 'Test SMS z aplikacji Czas pracy Ele-and.' }); toast('Wysłano – sprawdź telefon'); }
    finally { $('uSmsTest').textContent = 'Wyślij test'; }
  });
  $('uLinkC').onclick = async () => { try { await navigator.clipboard.writeText($('uLink').value); toast('Skopiowano link'); } catch (e) { $('uLink').select(); toast('Zaznaczono – skopiuj ręcznie'); } };
  const tolShow = () => $('uTolBox').classList.toggle('hide', $('uR').value !== 'h');
  $('uR').onchange = tolShow; tolShow();
  $('uFirm').onchange = () => { store.set('firm', $('uFirm').checked ? 1 : 0); pinLabel(); toast($('uFirm').checked ? 'To urządzenie to telefon firmowy – Podpisy WLZ widoczne' : 'Podpisy WLZ ukryte na tym urządzeniu'); };
  if ($('pcOn')) $('pcOn').onclick = guard(async () => {
    const emp = D.pracownicy.find(p => p.id === $('pcE').value);
    if (!$('pcS').value) return toast('Wybierz oddział');
    const device = 'pc' + uid() + uid();
    await save('pracownicy', Object.assign({}, emp, { device, pcSite: $('pcS').value }));
    pcSt = { emp: emp.id, site: $('pcS').value, device }; store.set('pc', pcSt);
    await loadAll(); toast('Ustawiono stanowisko dla ' + emp.name); rUst();
  });
  if ($('pcOff')) $('pcOff').onclick = guard(async () => {
    if (!confirmIn('pcOff')) return;
    const emp = D.pracownicy.find(p => p.id === pcSt.emp);
    if (emp) await save('pracownicy', Object.assign({}, emp, { device: '', pcSite: '' }));
    pcSt = null; store.set('pc', null); toast('Stanowisko wyłączone'); rUst();
  });
  $('uSync').onclick = async () => { await sync(); toast(queue.length ? 'Nadal ' + queue.length + ' w kolejce – brak połączenia?' : 'Wysłane'); rUst(); };
  $('uOut').onclick = () => { adminPw = null; store.set('adm', null); startTerm(); };
  $('uReset').onclick = () => { if (!confirmIn('uReset')) return; openSetup(); };
}

/* ================= PORTAL PRACOWNIKA (link na prywatny telefon) ================= */
const portalApi = (() => { const q = new URLSearchParams(location.search).get('api');
  if (q) { store.set('portal_api', q); return q; }
  return !cfg ? store.get('portal_api', null) : null; })(); // ikonka na ekranie telefonu może otworzyć stronę bez ?api=
let E = null; // { id, ph, data }
async function eapi(body) {
  const r = await fetch(portalApi, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' });
  const j = await r.json();
  if (!j.ok) { const e = new Error(j.error || 'Błąd'); e.locked = j.locked; throw e; }
  return j;
}
function ePage(html) { $('emp').innerHTML = `<div style="display:flex;gap:10px;align-items:center;margin:4px 0 14px"><img class="logo" src="logo.png" alt="" onerror="this.remove()"><h1 style="font-size:22px;margin:0">Urlopy – Ele-and</h1></div>` + html; }
async function portalStart() {
  show('emp');
  const saved = store.get('emp_login', null);
  if (saved) { E = saved; return portalLoad(); }
  ePage('<p class="mut">Wczytuję…</p>');
  try {
    const j = await eapi({ action: 'emp_list' });
    ePage(`<h2>Kim jesteś?</h2><div class="list">${j.list.map(p => `<button data-e="${esc(p.id)}" data-n="${esc(p.name)}" style="min-height:60px;font-size:18px">${esc(p.name)}</button>`).join('')}</div>`);
    $('emp').querySelectorAll('button[data-e]').forEach(b => b.onclick = () => portalPin(b.dataset.e, b.dataset.n));
  } catch (e) { ePage(`<p>Brak połączenia z serwerem. Sprawdź internet i odśwież stronę.</p><p class="sm mut">${esc(e.message)}</p>`); }
}
function portalPin(id, name, msg) {
  let pin = '';
  const draw = m => {
    ePage(`<button id="eBack">‹ Wróć</button><h2 style="margin-top:14px">${esc(name)}</h2><p>Wpisz swój PIN</p>
      <div class="dots">${[0, 1, 2, 3].map(i => `<i class="${i < pin.length ? 'f' : ''}"></i>`).join('')}</div>
      <p style="text-align:center;color:var(--r);min-height:24px">${esc(m || '')}</p>
      <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join('')}<span></span><button data-k="0">0</button><button data-k="b">⌫</button></div>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink);justify-content:center;margin-top:14px"><input id="eRem" type="checkbox" style="width:22px;min-height:22px" ${store.get('emp_rem', 1) ? 'checked' : ''}> Zapamiętaj na tym telefonie</label>`);
    $('eBack').onclick = () => { store.set('emp_login', null); portalStart(); };
    $('emp').querySelector('.pad').onclick = async e => {
      const k = e.target.closest('button') && e.target.closest('button').dataset.k;
      if (!k) return;
      if (k === 'b') { pin = pin.slice(0, -1); return draw(); }
      if (pin.length < 4) pin += k;
      if (pin.length < 4) return draw();
      const ph = await pinHash(id, pin); pin = '';
      const rem = $('eRem').checked; store.set('emp_rem', rem ? 1 : 0);
      try {
        const j = await eapi({ action: 'emp_data', emp: id, ph });
        E = { id, ph, name }; if (rem) store.set('emp_login', E);
        portalShow(j);
      } catch (err) { draw(err.message); }
    };
  };
  draw(msg);
}
async function portalLoad() {
  ePage('<p class="mut">Wczytuję…</p>');
  try { portalShow(await eapi({ action: 'emp_data', emp: E.id, ph: E.ph })); }
  catch (e) {
    if (/PIN|zablok|Nie znaleziono/i.test(e.message)) { store.set('emp_login', null); return e.locked ? ePage(`<p style="color:var(--r)">${esc(e.message)}</p>`) : portalPin(E.id, E.name, e.message); }
    ePage(`<p>Brak połączenia z serwerem. Sprawdź internet.</p><button id="eRe">Spróbuj ponownie</button>`); $('eRe').onclick = portalLoad;
  }
}
let eTab = 'pulpit', eMon = C.ymd(new Date()).slice(0, 7), eCalMon = C.ymd(new Date()).slice(0, 7), eTimer = 0;
const E_ICO = {
  pulpit: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  pow: '<path d="M18 16v-5a6 6 0 0 0-12 0v5l-2 2h16z"/><path d="M10 21h4"/>',
  obec: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  url: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  konto: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>'
};
const hmF = h => { const t = Math.round(h * 60); return Math.floor(t / 60) + 'h ' + (t % 60) + 'm'; };
function ePortalNotes(j) {
  const P = x => { try { return x ? JSON.parse(x) : null; } catch (e) { return null; } };
  const out = [], seen = {};
  (j.notes || []).forEach(n => { const b = P(n.before), a = P(n.after); if (!a || !b || b.status !== 'wniosek' || a.status === 'wniosek') return;
    seen[n.id] = 1; out.push({ ts: n.ts, ok: a.status !== 'odrzucony', from: a.from, to: a.to }); });
  j.urlopy.filter(l => l.created && l.status !== 'wniosek' && !seen[l.id]).forEach(l => out.push({ ts: 0, ok: l.status !== 'odrzucony', from: l.from, to: l.to, reply: l.reply }));
  j.urlopy.forEach(l => { const o = out.find(x => x.from === l.from && x.to === l.to); if (o && l.reply) o.reply = l.reply; });
  return out.sort((x, y) => (y.ts || 0) - (x.ts || 0) || (x.from < y.from ? 1 : -1));
}
function agoTxt(ts) { if (!ts) return ''; const d = Math.floor((Date.now() - ts) / 864e5); return d <= 0 ? 'dziś' : d === 1 ? 'wczoraj' : d + ' dni temu'; }
function portalShow(j) {
  E.data = j; S.types = j.types; applyTypes();
  clearInterval(eTimer);
  const p = j.emp, first = String(p.name).split(' ')[0], Y = new Date().getFullYear(), today = C.ymd(new Date());
  const notes = ePortalNotes(j), seenTs = Number(store.get('emp_seen_' + p.id, 0)), unread = notes.filter(n => n.ts > seenTs).length;
  const set = C.empSettings(p, j.sets || {}), sites = Object.fromEntries((j.budowy || []).map(b => [b.id, b]));
  const ps = (j.odbicia || []).map(o => Object.assign({}, o, { ts: Number(o.ts) }));
  let body = '', eStart = 0;
  if (eTab === 'pulpit') {
    const tod = ps.filter(o => C.ymd(new Date(o.ts)) === today), ss = C.sessions(tod, Date.now(), set.round, set.clamp);
    const act = ss.find(x => x.active), done = ss.reduce((a, x) => a + (x.active ? 0 : x.hours), 0);
    const R = C.monthReport(p.id, Y, new Date().getMonth() + 1, ps, j.urlopy, sites, Date.now(), set.round, set.daily, set.clamp);
    const led = C.leaveLedger(p, j.urlopy, Y)[Y];
    body = `<h2 class="ehello">Cześć, ${esc(first)}</h2>
      <div class="ecard ework">${act ? `<div class="sm" style="color:#178a33;font-weight:700">● W pracy od ${hm(act.in.ts)}${act.site && sites[act.site] ? ' · ' + esc(sites[act.site].name) : ''}</div><div class="etimer" id="eTimer">--:--:--</div>`
        : tod.length ? `<div class="sm mut">Dziś przepracowane</div><div class="etimer">${hmF(done)}</div>` : `<div class="sm mut">Dziś</div><div class="etimer" style="font-size:34px;color:var(--mut)">Brak odbicia</div>`}
        <p class="sm mut" style="margin:10px 0 0">Odbijasz się kartą na telefonie firmowym albo PIN-em na stanowisku. Tutaj tylko podgląd.</p></div>
      <div class="etiles"><button class="ecard" data-go="obec"><span class="sm mut">Ten miesiąc</span><b>${hmF(R.sum.worked)}</b></button><button class="ecard" data-go="url"><span class="sm mut">Urlop – zostało</span><b>${led.left} dni</b></button></div>
      ${unread ? `<button class="ecard enote" data-go="pow">🔔 Masz ${unread} ${unread === 1 ? 'nowe powiadomienie' : 'nowe powiadomienia'}</button>` : ''}`;
    if (act) eStart = act.in.ts;
  } else if (eTab === 'pow') {
    store.set('emp_seen_' + p.id, Date.now());
    body = `<h2>Powiadomienia</h2>${notes.length ? `<div class="ecard elist">${notes.map(n => `<div class="erow"><span class="eic ${n.ok ? 'ok' : 'no'}">${n.ok ? '✓' : '✕'}</span><div><div>Twój wniosek o urlop <b>${dmy(n.from)}${n.to !== n.from ? ' – ' + dmy(n.to) : ''}</b> ${n.ok ? 'został zaakceptowany' : 'został odrzucony'}.</div>${n.reply ? `<div class="sm">Szef: ${esc(n.reply)}</div>` : ''}<div class="sm mut">${agoTxt(n.ts)}</div></div></div>`).join('')}</div>` : '<div class="ecard eempty">🔔<p><b>Nie masz jeszcze żadnych powiadomień</b></p><p class="sm mut">Tu pojawią się decyzje o Twoich wnioskach urlopowych.</p></div>'}`;
  } else if (eTab === 'obec') {
    const [y, m] = eMon.split('-').map(Number);
    const R = C.monthReport(p.id, y, m, ps, j.urlopy, sites, Date.now(), set.round, set.daily, set.clamp);
    const actNow = C.sessions(ps.filter(o => C.ymd(new Date(o.ts)) === today), Date.now(), set.round, set.clamp).find(x => x.active);
    const DN = ['Niedz.', 'Pon.', 'Wt.', 'Śr.', 'Czw.', 'Pt.', 'Sob.'];
    body = `<div class="emon"><button id="eMp" aria-label="Poprzedni miesiąc">‹</button><b>${esc(monthTitle(eMon))}</b><button id="eMn" aria-label="Następny miesiąc" ${eMon >= today.slice(0, 7) ? 'disabled' : ''}>›</button></div>
      <div class="ecard" style="text-align:center"><div class="sm mut">Czas łączny</div><div class="etimer">${hmF(R.sum.worked)}</div></div>
      <div class="ecard elist">${R.rows.filter(r => eMon < today.slice(0, 7) || C.ymd(new Date(y, m - 1, r.d)) <= today).reverse().map(r => { const red = r.dow === 0 || r.hol;
        const live = C.ymd(new Date(y, m - 1, r.d)) === today && actNow;
        return `<div class="erow eday"><div class="edn${red ? ' red' : ''}"><b>${r.d}</b><span>${DN[r.dow]}</span></div><div style="flex:1">${live ? `<span class="tchp g">🕐 ${hm(actNow.in.ts)} – trwa</span>${actNow.site && sites[actNow.site] ? `<div class="sm mut">${esc(sites[actNow.site].name)}</div>` : ''}` : r.hours ? `<span class="tchp g">🕐 ${hmF(r.hours)}</span> <span class="sm mut">${r.first ? hm(r.first) : ''}–${r.last ? hm(r.last) : ''}</span>${r.sites.length ? `<div class="sm mut">${esc(r.sites.join(', '))}</div>` : ''}` : r.leave ? `<span class="tag y">${esc(C.LEAVE[r.leave.type] ? C.LEAVE[r.leave.type].n : r.leave.type)}</span>` : r.hol ? `<span class="sm" style="color:var(--r)">${esc(r.hol)}</span>` : '<span class="mut">Brak obecności</span>'}</div></div>`; }).join('')}</div>`;
  } else if (eTab === 'url') {
    const Y = Number(eCalMon.slice(0, 4)), led = C.leaveLedger(p, j.urlopy, Y)[Y];
    const tiles = [`<div class="ecard etile"><b>Wypoczynkowy</b><span class="sm mut">Pozostało</span><div><big>${led.left}</big> <span class="sm mut">z ${led.entitled + led.carryIn} dni</span></div><i style="--w:${Math.max(0, Math.min(100, (led.entitled + led.carryIn) ? led.left / (led.entitled + led.carryIn) * 100 : 0))}%"></i></div>`,
      `<div class="ecard etile"><b>Na żądanie</b><span class="sm mut">Pozostało</span><div><big>${Math.max(0, 4 - led.naz)}</big> <span class="sm mut">z 4 dni</span></div><i style="--w:${(4 - led.naz) / 4 * 100}%"></i></div>`]
      .concat(customTypes().filter(t => Number(t.lim) > 0).map(t => { const u = C.typeUsed(p, j.urlopy, t.id, Y), l = Number(t.lim); return `<div class="ecard etile"><b>${esc(t.n)}</b><span class="sm mut">Pozostało</span><div><big>${Math.max(0, l - u)}</big> <span class="sm mut">z ${l} ${l === 1 ? 'dnia' : 'dni'}</span></div><i style="--w:${Math.max(0, (l - u) / l * 100)}%"></i></div>`; }))
      .concat([`<div class="ecard etile"><b>L4</b><span class="sm mut">Pozostało</span><div><big>∞</big></div></div>`]);
    const mine = j.urlopy.slice().sort((a, b) => a.from < b.from ? -1 : 1);
    const st = l => l.status === 'wniosek' ? '<span class="tag y">Czeka na akceptację</span>' : l.status === 'odrzucony' ? '<span class="tag r">Odrzucony</span>' : '<span class="tag g">Zaakceptowany</span>';
    const item = l => `<div class="erow"><div style="flex:1"><b>${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''}</b><div class="sm" style="color:var(--b)">${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type)}${l.days ? ' · ' + esc(l.days) + (Number(l.days) === 1 ? ' dzień' : ' dni') : ''}</div>${l.reply ? `<div class="sm">Szef: ${esc(l.reply)}</div>` : ''}</div>${st(l)}</div>`;
    const up = mine.filter(l => String(l.to) >= today), past = mine.filter(l => String(l.to) < today).reverse().slice(0, 30);
    body = `<div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0">Urlopy</h2><button class="pri" id="eReq">+ Dodaj wniosek</button></div>
      <div style="display:flex;align-items:center;gap:8px;margin:4px 0 10px"><button data-yr="-1" aria-label="Poprzedni rok" style="min-height:40px;width:44px;padding:0;font-size:22px">‹</button><b style="flex:1;text-align:center;font-size:20px">Rok ${Y}</b><button data-yr="1" aria-label="Następny rok" style="min-height:40px;width:44px;padding:0;font-size:22px">›</button></div>
      ${led.carryIn ? `<p class="sm mut" style="margin:0 0 8px">W tym ${led.carryIn} dni zaległego z poprzedniego roku (do 30 września)${led.leftOld > 0 ? ', zostało z niego ' + led.leftOld : ''}.</p>` : ''}
      <div class="etiles4">${tiles.join('')}</div>
      <div class="ecard">${empCalHtml(j.urlopy, eCalMon)}</div>
      <h3>Nadchodzące</h3><div class="ecard elist">${up.length ? up.map(item).join('') : '<p class="mut" style="margin:0">Brak zaplanowanych urlopów.</p>'}</div>
      <h3>Minione</h3><div class="ecard elist">${past.length ? past.map(item).join('') : '<p class="mut" style="margin:0">Brak.</p>'}</div>`;
  } else {
    body = `<h2>Konto</h2><div class="ecard" style="text-align:center"><div style="display:flex;justify-content:center;margin-bottom:8px">${av(p.name).replace('class="av"', 'class="av" style="width:72px;height:72px;font-size:26px"')}</div><b style="font-size:20px">${esc(p.name)}</b><p class="sm mut">FHU „Ele-and” s.c.</p>
      <button id="eOut" style="width:100%;margin-top:10px">Wyloguj</button></div>
      <p class="sm mut">PIN zmienia szef. Jeśli coś się nie zgadza w godzinach lub urlopach – powiedz szefowi.</p>`;
  }
  const tabs = [['pulpit', 'Pulpit'], ['pow', 'Powiadomienia'], ['obec', 'Obecności'], ['url', 'Urlopy'], ['konto', 'Konto']];
  $('emp').innerHTML = `<div class="ehead"><img class="logo" src="logo.png" alt="" onerror="this.remove()"><button id="eRef" aria-label="Odśwież">↻</button></div>${body}
    <nav class="enav">${tabs.map(([k, n]) => `<button data-et="${k}" class="${k === eTab ? 'on' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${E_ICO[k]}</svg>${k === 'pow' && unread && eTab !== 'pow' ? '<em></em>' : ''}<span>${n}</span></button>`).join('')}</nav>`;
  $('emp').querySelectorAll('[data-et]').forEach(b => b.onclick = () => { eTab = b.dataset.et; portalShow(E.data); window.scrollTo(0, 0); });
  $('emp').querySelectorAll('[data-go]').forEach(b => b.onclick = () => { eTab = b.dataset.go; portalShow(E.data); window.scrollTo(0, 0); });
  $('eRef').onclick = portalLoad;
  if (eStart) { const f = () => { const el = document.getElementById('eTimer'); if (!el) return clearInterval(eTimer); const t = Math.max(0, Math.floor((Date.now() - eStart) / 1000)); el.textContent = [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(C.pad).join(':'); }; f(); eTimer = setInterval(f, 1000); }
  if ($('eOut')) $('eOut').onclick = () => { clearInterval(eTimer); store.set('emp_login', null); E = null; eTab = 'pulpit'; portalStart(); };
  if ($('eReq')) $('eReq').onclick = portalRequest;
  $('emp').querySelectorAll('[data-cal]').forEach(b => b.onclick = () => { eCalMon = calShift(eCalMon, Number(b.dataset.cal)); portalShow(E.data); });
  $('emp').querySelectorAll('[data-yr]').forEach(b => b.onclick = () => { eCalMon = yrShift(eCalMon, Number(b.dataset.yr)); portalShow(E.data); });
  if ($('eMp')) $('eMp').onclick = () => { const [y, m] = eMon.split('-').map(Number), d = new Date(y, m - 2, 1); eMon = d.getFullYear() + '-' + C.pad(d.getMonth() + 1); portalShow(E.data); };
  if ($('eMn') && !$('eMn').disabled) $('eMn').onclick = () => { const [y, m] = eMon.split('-').map(Number), d = new Date(y, m, 1); eMon = d.getFullYear() + '-' + C.pad(d.getMonth() + 1); portalShow(E.data); };
}
function portalRequest() {
  const p = E.data.emp, today = C.ymd(new Date());
  const types = Object.entries(C.LEAVE).filter(([k]) => k !== 'l4');
  ePage(`<button id="eBack">‹ Wróć</button><h2 style="margin-top:14px">Wniosek o urlop</h2>
    <label for="rT">Rodzaj</label><select id="rT">${types.map(([k, v]) => `<option value="${k}">${esc(v.n)}</option>`).join('')}</select>
    <div class="row"><div><label for="rF">Od</label><input type="date" id="rF" value="${today}" min="${today}"></div><div><label for="rTo">Do</label><input type="date" id="rTo" value="${today}" min="${today}"></div></div>
    <div id="rInfo" class="sm" style="margin:8px 0"></div>
    <label for="rN">Uwagi (opcjonalnie)</label><input id="rN">
    <button class="pri" id="rOk" style="width:100%;min-height:56px;font-size:18px;margin-top:14px">Wyślij wniosek do szefa</button>`);
  $('eBack').onclick = () => portalShow(E.data);
  let n = 0;
  const info = () => {
    const f = $('rF').value, t = $('rTo').value, type = $('rT').value;
    if (!f || !t || t < f) { $('rInfo').textContent = 'Sprawdź daty'; n = 0; return; }
    n = C.workdaysBetween(f, t);
    let h = `<p style="margin:2px 0"><b>${n} dni roboczych</b> (bez weekendów i świąt)</p>`;
    if (type === 'wyp' || type === 'naz') {
      const al = C.allocate(p, E.data.urlopy.filter(l => !l.status), { id: 'tmp', emp: p.id, type, from: f, to: t });
      h += `<p style="margin:2px 0">Po akceptacji zostanie Ci: <b>${al.left}</b> dni${al.left < 0 ? ' – <span style="color:var(--r)">za mało urlopu</span>' : ''}</p>`;
    }
    $('rInfo').innerHTML = h;
  };
  ['rT', 'rF', 'rTo'].forEach(i => $(i).onchange = () => { if ($('rTo').value < $('rF').value) $('rTo').value = $('rF').value; info(); });
  info();
  $('rOk').onclick = guard(async () => {
    if (!n) return toast('Wybrany okres nie ma dni roboczych');
    $('rOk').textContent = 'Wysyłam…';
    await eapi({ action: 'emp_request', emp: E.id, ph: E.ph, request: { id: 'w' + uid(), type: $('rT').value, from: $('rF').value, to: $('rTo').value, days: n, note: $('rN').value.trim() } });
    toast('Wniosek wysłany – szef dostał powiadomienie', 5000);
    eTab = 'url'; portalLoad();
  });
}

/* ================= START ================= */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (conf.types) { S.types = conf.types; applyTypes(); }
if (portalApi) portalStart();
else if (!cfg) show('setup'); else startTerm();
}
