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
  conf = { pracownicy: j.pracownicy, budowy: j.budowy, urlopy: j.urlopy || [], types: j.types || '[]', last: j.last || {}, at: Date.now() };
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

function askPin(emp) {
  return new Promise(res => {
    let pin = '', tries = 0;
    const draw = msg => {
      modal(`<p class="mut">Karta rozpoznana</p><h2>${esc(emp.name)}</h2><p>Wpisz swój PIN</p>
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
        const h = await pinHash(emp.id, pin);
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
    const sugOut = l && l.type === 'in' && Date.now() - l.ts < 10 * 3600e3;
    const bIn = `<button class="${sugOut ? '' : 'pri'}" data-t="in">WEJŚCIE<br><small style="font-weight:400;font-size:15px">zaczynam pracę</small></button>`;
    const bOut = `<button class="${sugOut ? 'pri' : ''}" data-t="out">WYJŚCIE<br><small style="font-weight:400;font-size:15px">kończę pracę</small></button>`;
    modal(`<p class="mut">${esc(emp.name)} · ${hm(Date.now())}</p><h2>Co zapisać?</h2>
      ${l && l.src === 'auto' && !C.empSettings(emp).quiet ? `<div class="card" style="border-color:var(--y);background:var(--ys)"><b>Poprzedni dzień zakończył się automatycznie</b> o ${hm(l.ts)} (${esc(new Date(l.ts).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'numeric' }))}), bo nie było odbicia wyjścia. Pamiętaj o odbiciu przy wyjściu.</div>` : ''}
      ${l ? `<p class="mut">Ostatnio: ${l.type === 'in' ? 'wejście' : 'wyjście'} ${esc(new Date(l.ts).toLocaleString('pl-PL', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</p>` : ''}
      <div class="big">${sugOut ? bOut + bIn : bIn + bOut}
      <div class="row"><button data-t="req" style="min-height:56px;font-size:17px">Wniosek o urlop</button><button data-t="bal" style="min-height:56px;font-size:17px">Mój urlop</button></div>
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
  const ts = Date.now();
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
  const p = { id: uid(), ts, emp: emp.id, type, card, lat: pos ? pos.lat : '', lng: pos ? pos.lng : '', acc: pos ? pos.acc : '', site, siteMode: mode, src: 'terminal', note: '', dist };
  queue.push(p); store.set('queue', queue);
  lastBy[emp.id] = { type, ts, site }; store.set('last', lastBy);
  const sname = site ? (conf.budowy.find(b => b.id === site) || {}).name : 'bez budowy';
  flash(true, (type === 'in' ? 'Wejście ' : 'Wyjście ') + hm(ts), emp.name + ' · ' + sname + (mode === 'gps' ? ' (GPS)' : mode === 'reka' ? ' (wybrana ręcznie)' : ''));
  $('lastInfo').textContent = 'Ostatnie: ' + emp.name + ' – ' + (type === 'in' ? 'wejście ' : 'wyjście ') + hm(ts);
  status(); sync();
}

/* ================= URLOP – PRACOWNIK NA TERMINALU ================= */
const confEmp = emp => conf.pracownicy.find(p => p.id === emp.id) || emp;
const myLeaves = emp => (conf.urlopy || []).concat(queue.filter(q => q.kind === 'req').map(q => Object.assign({}, q, { status: 'wniosek' })))
  .filter((l, i, a) => a.findIndex(x => x.id === l.id) === i);
const stTag = l => l.status === 'wniosek' ? '<span class="tag y">czeka na akceptację</span>' : l.status === 'odrzucony' ? '<span class="tag r">odrzucony</span>' : '<span class="tag g">zatwierdzony</span>';
function showBalance(emp) {
  const p = confEmp(emp), Y = new Date().getFullYear(), today = C.ymd(new Date());
  const all = myLeaves(emp), led = C.leaveLedger(p, all, Y)[Y], sp = C.usedSplit(p, all, Y, today);
  const mine = all.filter(l => l.emp === emp.id && (String(l.to) >= today || l.status)).sort((a, b) => a.from < b.from ? -1 : 1).slice(-12);
  modal(`<p class="mut">${esc(p.name)}</p><h2>Mój urlop ${Y}</h2>
    <div class="kpis"><div class="kpi"><b>${led.left}</b><span>zostało dni</span></div><div class="kpi"><b>${sp.plan}</b><span>zaplanowane</span></div><div class="kpi"><b>${sp.done}</b><span>wykorzystane</span></div><div class="kpi"><b>${led.naz} / 4</b><span>na żądanie</span></div></div>
    <p class="sm mut">Przysługuje ${led.entitled} dni${led.carryIn ? ' + ' + led.carryIn + ' zaległego z poprzednich lat (do wykorzystania do 30 września)' : ''}.</p>
    <h3>Moje urlopy i wnioski</h3>
    ${mine.length ? mine.map(l => `<div class="card" style="margin:6px 0"><b>${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''}</b> · ${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type)} (${esc(l.days)} dni) ${stTag(l)}${l.reply ? `<div class="sm">Szef: ${esc(l.reply)}</div>` : ''}</div>`).join('') : '<p class="mut">Brak zaplanowanych urlopów.</p>'}
    <div class="big"><button class="pri" data-b="req">Złóż wniosek o urlop</button><button data-b="x" style="min-height:52px;font-size:17px;font-weight:400">Zamknij</button></div>`);
  $('mod').onclick = e => { const b = e.target.closest('button[data-b]'); if (!b) return; if (b.dataset.b === 'req') requestFlow(emp); else closeMod(); };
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
  const hol = C.holidayName(C.ymd(d));
  $('ckd').textContent = d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' }) + (hol ? ' · ' + hol : '');
}
setInterval(tick, 5000);

let pcSt = store.get('pc', null);
function pcView() {
  const on = !!pcSt;
  $('tapBox').classList.toggle('hide', on); $('nfcBtn').classList.toggle('hide', on || nfcOn); $('stNfc').classList.toggle('hide', on);
  let box = $('pcBox');
  if (!on) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement('div'); box.id = 'pcBox'; box.style.cssText = 'display:grid;gap:12px;max-width:420px;margin:5vh auto;width:90%'; $('tapBox').after(box); }
  const emp = conf.pracownicy.find(p => p.id === pcSt.emp);
  const site = conf.budowy.find(b => b.id === pcSt.site);
  box.innerHTML = emp ? `<button class="pri" id="pcGo" style="min-height:110px;font-size:26px">${esc(emp.name)}<br><small style="font-weight:400;font-size:16px">kliknij, wpisz PIN i odbij się</small></button><p class="mut" style="text-align:center">Stanowisko komputerowe · ${esc(site ? site.name : 'bez oddziału')}</p>` : '<p class="mut">Stanowisko nieaktualne – ustaw je ponownie w Panelu.</p>';
  if ($('pcGo')) $('pcGo').onclick = () => punchFlow(emp, '', pcSt);
}
async function startTerm() {
  show('term'); tick(); status(); wake(); sync(); pcView();
  if (!pcSt && !nfcOn && store.get('nfc', 0)) {
    try { const st = await navigator.permissions.query({ name: 'nfc' }); if (st.state === 'granted') startNfc(false); } catch (e) {}
  }
}
$('toPanel').onclick = () => openPanel();

/* ================= PANEL ================= */
const TABS = [['dzis', 'Dziś'], ['ewid', 'Ewidencja'], ['budowy', 'Budowy'], ['urlopy', 'Urlopy'], ['odbicia', 'Odbicia'], ['mapa', 'Mapa'], ['prac', 'Pracownicy'], ['sprzet', 'Sprzęt i auta'], ['ust', 'Ustawienia']];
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
  D = { pracownicy: j.pracownicy, budowy: j.budowy, odbicia: j.odbicia.map(p => Object.assign(p, { ts: Number(p.ts) })), urlopy: j.urlopy, ustawienia: j.ustawienia || [], sprzet: j.sprzet || [], pojazdy: j.pojazdy || [] };
  S = Object.fromEntries(D.ustawienia.map(r => [r.id, r.value]));
  applyTypes();
  conf = { pracownicy: D.pracownicy.map(p => ({ id: p.id, name: p.name, pin: p.pin, cards: p.cards, active: p.active, leaveDays: p.leaveDays, contract: p.contract, cStart: p.cStart, cEnd: p.cEnd, limits: p.limits, cfg: p.cfg })), budowy: D.budowy, urlopy: D.urlopy, types: S.types || '[]', last: conf.last || {}, at: Date.now() };
  store.set('conf', conf);
}
async function save(table, row) {
  const r = await api({ action: 'save', admin: adminPw, table, row });
  const arr = D[table], i = arr.findIndex(r => r.id === row.id);
  if (i >= 0) arr[i] = row; else arr.push(row);
  return r || {};
}
const smsInfo = r => r && r.sms ? (r.sms.ok ? ' · SMS do pracownika wysłany' : ' · SMS nie wysłany (' + (r.sms.error || 'błąd') + ')') : '';
async function del(table, id) {
  await api({ action: 'delete', admin: adminPw, table, id });
  D[table] = D[table].filter(r => r.id !== id);
}

function renderTabs() {
  $('tabs').innerHTML = TABS.map(([k, n]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${n}</button>`).join('');
  $('tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.t; cardHandler = null; if (lmap) { lmap.remove(); lmap = null; } renderTabs(); render(); };
}
const ini = n => String(n).split(/\s+/).map(w => /^\d+$/.test(w) ? w : w[0]).join('').toUpperCase();
const empName = id => (D.pracownicy.find(p => p.id === id) || {}).name || '?';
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
  ({ dzis: rDzis, ewid: rEwid, budowy: rBud, urlopy: rUrl, odbicia: rOdb, mapa: rMapa, prac: rPrac, sprzet: rSprz, ust: rUst })[tab]();
}

/* ---- Dziś ---- */
function rDzis() {
  const today = C.ymd(new Date());
  const rows = activeEmps().map(p => {
    const ps = D.odbicia.filter(o => o.emp === p.id).sort((a, b) => a.ts - b.ts);
    const last = ps[ps.length - 1];
    const tod = ps.filter(o => C.ymd(new Date(o.ts)) === today);
    const ss = C.sessions(tod, Date.now());
    const h = ss.reduce((s, x) => s + (x.hours || (x.active ? (Date.now() - x.in.ts) / 3600e3 : 0)), 0);
    const inNow = last && last.type === 'in' && Date.now() - last.ts < 18 * 3600e3;
    const lv = C.leaveOn(D.urlopy, p.id, today);
    return `<tr><td><b>${esc(p.name)}</b></td><td>${inNow ? `<span class="tag g">w pracy od ${hm(last.ts)}</span>` : lv ? `<span class="tag y">${esc(C.LEAVE[lv.type] ? C.LEAVE[lv.type].n : lv.type)}</span>` : tod.length ? '<span class="tag">po pracy</span>' : '<span class="tag">brak odbić</span>'}</td>
      <td>${inNow ? esc(siteName(last.site)) : ''}</td><td class="n">${C.fmtH(h)}</td></tr>`;
  }).join('');
  const tp = D.odbicia.filter(o => C.ymd(new Date(o.ts)) === today).sort((a, b) => b.ts - a.ts);
  const in30 = C.ymd(new Date(Date.now() + 30 * 864e5));
  const soon = D.urlopy.filter(l => !l.status && String(l.to) >= today && String(l.from) <= in30).sort((a, b) => a.from < b.from ? -1 : 1);
  const expDocs = activeEmps().flatMap(p => docsOf(p).concat(p.contract === 'okr' && p.cEnd ? [{ n: 'Umowa na czas określony', d: String(p.cEnd) }] : []).filter(d => d.d && daysLeft(d.d) <= 30).map(d => ({ p, d, left: daysLeft(d.d) })))
    .concat((D.pojazdy || []).filter(v => Number(v.active) !== 0 && v.to && daysLeft(String(v.to)) <= 30).map(v => ({ p: { name: v.car + (v.reg ? ' ' + v.reg : '') }, d: { n: v.kind, d: String(v.to) }, left: daysLeft(String(v.to)) })))
    .concat((D.sprzet || []).filter(e => Number(e.active) !== 0 && e.validTo && daysLeft(String(e.validTo)) <= 30).map(e => ({ p: { name: e.name + (e.serial ? ' nr ' + e.serial : '') }, d: { n: 'wzorcowanie', d: String(e.validTo) }, left: daysLeft(String(e.validTo)) })))
    .sort((a, b) => a.left - b.left);
  const flagged = D.odbicia.filter(o => o.ts > Date.now() - 7 * 864e5 && flagOf(o)).sort((a, b) => b.ts - a.ts);
  const openOld = activeEmps().map(p => { const ps = D.odbicia.filter(o => o.emp === p.id); return C.sessions(ps, Date.now()).filter(x => x.missing && x.day > C.ymd(new Date(Date.now() - 31 * 864e5))).map(x => ({ p, x })); }).flat();
  $('pm').innerHTML = `<h2>${esc(new Date().toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' }))}</h2>
    ${queue.length ? `<div class="card"><b>${queue.length} odbić czeka w tym telefonie na wysłanie.</b> <button id="syncNow">Wyślij teraz</button></div>` : ''}
    <div class="scroll"><table><thead><tr><th>Pracownik</th><th>Status</th><th>Budowa</th><th class="n">Dziś</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${D.urlopy.some(l => l.status === 'wniosek') ? `<div class="card" style="border-color:var(--y);background:var(--ys)"><b>Wnioski urlopowe do rozpatrzenia: ${D.urlopy.filter(l => l.status === 'wniosek').length}</b> <button id="goUrl">Rozpatrz</button></div>` : ''}
    ${soon.length ? `<h3>Zaplanowane nieobecności (30 dni)</h3><div class="card">${soon.map(l => `<div>• <b>${esc(empName(l.emp))}</b> – ${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type)}: ${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''} <span class="mut sm">(${esc(l.days)} dni${l.from <= today ? ', trwa' : ''})</span></div>`).join('')}</div>` : ''}
    ${expDocs.length ? `<h3>Terminy: umowy, uprawnienia, badania, wzorcowanie, OC</h3><div class="card">${expDocs.map(x => `<div>• <b>${esc(x.p.name)}</b> – ${esc(x.d.n)}: <span class="tag ${x.left < 0 ? 'r' : 'y'}">${x.left < 0 ? 'nieważne od ' + dmy(x.d.d) : x.left === 0 ? 'kończy się dziś' : 'jeszcze ' + x.left + ' dni (do ' + dmy(x.d.d) + ')'}</span></div>`).join('')}</div>` : ''}
    ${D.pracownicy.some(p => Number(p.fails) >= 3) ? `<div class="card" style="border-color:var(--r);background:var(--rs)"><b>Zablokowane konta (3 błędne PIN-y):</b> ${D.pracownicy.filter(p => Number(p.fails) >= 3).map(p => esc(p.name)).join(', ')} – odblokuj w zakładce Pracownicy.</div>` : ''}
    ${openOld.length || flagged.length ? `<h3>Do sprawdzenia</h3><div class="card">
      ${openOld.map(({ p, x }) => `<div>• <b>${esc(p.name)}</b> ${dmy(x.day)}: <span class="tag r">${x.missing === 'out' ? 'brak wyjścia' : 'brak wejścia'}</span></div>`).join('')}
      ${flagged.map(o => `<div>• <b>${esc(empName(o.emp))}</b> ${dmy(C.ymd(new Date(o.ts)))} ${hm(o.ts)} ${o.type === 'in' ? 'wejście' : 'wyjście'} – ${esc(siteName(o.site))} <span class="tag r">${esc(flagOf(o))}</span></div>`).join('')}
      <p class="sm mut">Braki z ostatniego miesiąca i nietypowe lokalizacje z ostatnich 7 dni. Poprawki w zakładce Odbicia.</p></div>` : ''}
    <h3>Dzisiejsze odbicia</h3>
    ${tp.length ? `<div class="scroll"><table><tbody>${tp.map(o => `<tr><td class="nowrap">${hm(o.ts)}</td><td>${esc(empName(o.emp))}</td><td>${o.type === 'in' ? 'wejście' : 'wyjście'}</td><td>${esc(siteName(o.site))} ${modeTag(o)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Jeszcze nikt się dziś nie odbił.</p>'}`;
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
    <td>${r.leave ? `<b>${esc(C.LEAVE[r.leave.type] ? C.LEAVE[r.leave.type].c : '')}</b> ` : ''}${r.hol ? esc(r.hol) + ' ' : ''}${!r.hol && r.free && !r.hours ? 'wolne' : ''}${r.missing ? ' <span class="tag r">brak odbicia</span>' : ''}${r.auto && !forPrint ? (forPrint ? '' : ` <span class="tag ${quietOf(p) ? '' : 'y'}">zakończono automatycznie</span>`) : ''}${r.late && !forPrint && !quietOf(p) ? ` <span class="tag ${r.late > 15 ? 'r' : 'y'}">spóźnienie ${r.late} min (${hm(r.rawIn)})</span>` : ''}${r.early && !forPrint && !quietOf(p) ? ` <span class="tag ${r.early > 15 ? 'r' : 'y'}">wyjście ${r.early} min przed końcem (${hm(r.rawOut)})</span>` : ''}</td>
    ${forPrint ? '' : `<td class="sm">${esc(r.sites.join(', '))}</td>`}</tr>`).join('');
  return `<h2>Ewidencja czasu pracy – ${esc(monthTitle(selMonth))}</h2>
    <p>${forPrint ? 'FHU „Ele-and” s.c., ul. Reduta 48/90, 31-241 Kraków · ' : ''}Pracownik: <b>${esc(p.name)}</b> · Wymiar: ${R.norm.hours} h (${R.norm.days} dni)${dailyMode(p) ? ' · dniówki 8 h (' + esc(dailyMode(p)) + '–' + hm(C.parseYmd('2000-01-01').getTime() + (Number(dailyMode(p).split(':')[0]) + 8) * 3600e3 + Number(dailyMode(p).split(':')[1]) * 60e3) + ')' : roundMin(p) ? ' · godziny zaokrąglone ' + roundLabel(roundMin(p)) : ''}</p>
    ${forPrint ? '' : `<div class="kpis"><div class="kpi"><b>${C.fmtH(s.worked)}</b><span>przepracowane / wymiar ${R.norm.hours} h</span></div>${dailyMode(p) ? `<div class="kpi"><b>${s.days}</b><span>dni obecności</span></div>` : `<div class="kpi"><b>${C.fmtH(s.over)}</b><span>nadgodziny (ponad 8 h/dzień)</span></div>`}<div class="kpi"><b>${s.wyp + s.naz}</b><span>dni urlopu (w tym ${s.naz} na żądanie)</span></div><div class="kpi"><b>${s.l4}</b><span>dni L4</span></div></div>
      ${s.auto && !quietOf(p) ? `<p class="tag y">Dni zakończone automatycznie: ${s.auto}</p> ` : ''}${s.missing ? `<p class="tag r">Dni z brakującym odbiciem: ${s.missing} – popraw w zakładce Odbicia</p>` : ''}`}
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
  $('eOut').innerHTML = (emps.length > 1 ? `<div class="card"><div class="scroll">${gridHtml(emps, true)}</div></div>` : '') + (emps.map(p => `<div class="card">${empReportHtml(p, false)}</div>`).join('') || '<p class="mut">Brak pracowników.</p>');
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
      lat: c ? +c[0].toFixed(6) : '', lng: c ? +c[1].toFixed(6) : '', radius: Number($('fR').value) || 100, active: $('fAct').checked ? 1 : 0 });
    $('fOk').textContent = 'Zapisuję…';
    await save('budowy', b);
    conf.budowy = D.budowy; store.set('conf', conf);
    closeEd(); rBud(); toast('Zapisano');
  });
}
function confirmIn(id) { const b = $(id); if (b.dataset.c) return true; b.dataset.c = 1; b.textContent = 'Na pewno? Kliknij ponownie'; return false; }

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
  $('pm').innerHTML = `${pend.length ? `<h2>Wnioski do rozpatrzenia (${pend.length})</h2>${pend.map(l => { const p = D.pracownicy.find(x => x.id === l.emp) || {}; const al = (l.type === 'wyp' || l.type === 'naz') ? C.allocate(p, D.urlopy, l) : null; return `<div class="card" style="border-color:var(--y)"><b>${esc(empName(l.emp))}</b> – ${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type)}<div>${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''} · <b>${esc(l.days)} dni</b></div>${l.note ? `<div class="sm mut">„${esc(l.note)}”</div>` : ''}${al ? `<div class="sm">Po akceptacji zostanie: <b style="color:${al.left < 0 ? 'var(--r)' : 'inherit'}">${al.left}</b> dni (${al.map(a => a.days + ' – ' + a.pool).join(', ')})</div>` : ''}
      <div class="row" style="margin-top:8px"><button class="pri" data-acc="${esc(l.id)}">Akceptuj</button><button class="dan" data-rej="${esc(l.id)}">Odrzuć</button></div></div>`; }).join('')}` : ''}
    ${needYears.map(Y => `<div class="card" style="border-color:var(--y);background:var(--ys)"><b>Potwierdź limity urlopów na ${Y}</b><p class="sm">Sprawdź, czy wymiar urlopu (20/26 dni) i inne limity są dalej aktualne. Niewykorzystany urlop przejdzie automatycznie jako zaległy.</p><button class="pri" data-cy="${Y}">Sprawdź i potwierdź ${Y}</button></div>`).join('')}
    <div class="row" style="align-items:center"><div style="flex:0 0 auto"><button id="cPrev" aria-label="Poprzedni miesiąc">‹</button></div><h2 style="margin:0;flex:1;text-align:center">${esc(monthTitle(calMonth))}</h2><div style="flex:0 0 auto"><button id="cNext" aria-label="Następny miesiąc">›</button></div></div>
    <p class="sm mut">Dotknij dnia, żeby dodać urlop. Czerwone – święta ustawowe, szare – weekend, przerywana ramka „?” – wniosek czeka na akceptację. Wymiar w tym miesiącu: ${C.monthNorm(y, m).hours} h.</p>
    <div class="cal">${cells}</div>
    <div class="row" style="margin-top:12px"><div><button class="pri" id="lAdd">+ Dodaj urlop / nieobecność</button></div><div><button id="yPlan">Plan urlopów – cały rok ${yr}</button></div></div>
    <h3>Stan urlopów ${yr}</h3>
    <div class="scroll"><table><thead><tr><th>Pracownik</th><th class="n">Przysł. ${yr}</th><th class="n">Zaległy</th><th class="n">Wykorz.</th><th class="n">Zaplan.</th><th class="n">Zostało</th><th class="n">Na żąd.</th>${custom.filter(t => t.lim).map(t => `<th class="n">${esc(t.c)}</th>`).join('')}</tr></thead><tbody>${bal}</tbody></table></div>
    <p class="sm mut"><b>Każdy wpisany (zatwierdzony) urlop od razu pomniejsza „Zostało”</b> – także ten w przyszłości. „Wykorz.” to dni już za nami, „Zaplan.” – wpisane na kolejne dni. Urlop wypoczynkowy i na żądanie są odliczane najpierw z zaległego (z poprzednich lat), potem z bieżącego roku. Zaległy urlop trzeba wykorzystać do 30 września. Przy umowie na czas określony wymiar liczony jest proporcjonalnie do końca umowy (niepełny miesiąc = pełny, zaokrąglenie w górę).</p>
    <div class="row"><button data-cy="${yr}">Limity ${yr}</button><button id="tEdit">Rodzaje urlopów</button></div>
    <h3>Wpisy ${yr}</h3>
    ${list.length ? `<div class="scroll"><table><tbody>${list.map(l => `<tr><td class="nowrap">${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''}</td><td>${esc(empName(l.emp))}</td><td>${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type)} ${l.status ? stTag(l) : ''}${l.note ? `<div class="sm mut">${esc(l.note)}</div>` : ''}${l.reply ? `<div class="sm mut">Odp.: ${esc(l.reply)}</div>` : ''}</td><td class="n">${esc(l.days)} dni</td><td><button data-l="${esc(l.id)}">Edytuj</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Brak wpisów.</p>'}
    <h3>Święta ustawowe ${yr}</h3>
    <div class="scroll"><table><tbody>${hols.map(([k, n]) => `<tr><td class="nowrap">${dmy(k)}</td><td>${DOW[C.parseYmd(k).getDay()]}</td><td>${esc(n)}</td></tr>`).join('')}</tbody></table></div>`;
  const mv = n => { const d = new Date(y, m - 1 + n, 1); calMonth = d.getFullYear() + '-' + C.pad(d.getMonth() + 1); rUrl(); };
  $('cPrev').onclick = () => mv(-1); $('cNext').onclick = () => mv(1);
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
function rOdb() {
  const [y, m] = ym(selMonth);
  const list = D.odbicia.filter(o => { const d = new Date(o.ts); return d.getFullYear() === y && d.getMonth() + 1 === m && (!selEmp || o.emp === selEmp); }).sort((a, b) => b.ts - a.ts);
  $('pm').innerHTML = `<div class="row"><div><label for="oM">Miesiąc</label><input type="month" id="oM" value="${selMonth}"></div>
    <div><label for="oE">Pracownik</label><select id="oE">${empOptions(selEmp, true)}</select></div>
    <div><button class="pri" id="oAdd">+ Dopisz odbicie</button></div></div>
    <p class="sm mut">Jeśli ktoś zapomniał się odbić, dopisz odbicie ręcznie z uwagą – w ewidencji będzie oznaczone jako „ręcznie (szef)”.</p>
    ${list.length ? `<div class="scroll"><table><thead><tr><th>Data</th><th>Godz.</th><th>Pracownik</th><th>Typ</th><th>Budowa</th><th></th></tr></thead><tbody>${list.map(o => `<tr><td class="nowrap">${dmy(C.ymd(new Date(o.ts)))} ${DOW[new Date(o.ts).getDay()]}</td><td class="nowrap">${hm(o.ts)}</td><td>${esc(empName(o.emp))}</td><td>${o.type === 'in' ? 'wejście' : 'wyjście'}</td>
      <td>${esc(siteName(o.site))} ${modeTag(o)}${o.note ? `<div class="sm mut">${esc(o.note)}</div>` : ''}${o.lat !== '' && o.lat != null ? ` <a class="sm" href="https://www.google.com/maps?q=${encodeURIComponent(o.lat + ',' + o.lng)}" target="_blank" rel="noopener">mapa</a>` : ''}</td>
      <td><button data-o="${esc(o.id)}">Edytuj</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Brak odbić w tym okresie.</p>'}`;
  $('oM').onchange = e => { selMonth = e.target.value || selMonth; rOdb(); };
  $('oE').onchange = e => { selEmp = e.target.value; rOdb(); };
  $('oAdd').onclick = () => punchForm({ id: 'r' + uid(), ts: Date.now(), emp: selEmp || (activeEmps()[0] || {}).id, type: 'in', card: '', lat: '', lng: '', acc: '', site: '', siteMode: 'reka', src: 'admin', note: '' }, true);
  $('pm').querySelectorAll('button[data-o]').forEach(b => b.onclick = () => punchForm(Object.assign({}, D.odbicia.find(o => o.id === b.dataset.o))));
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
  if ($('qDel')) $('qDel').onclick = guard(async () => { if (!confirmIn('qDel')) return; await del('odbicia', o.id); closeMod(); rOdb(); });
  $('qOk').onclick = guard(async () => {
    const note = $('qN').value.trim(); if (!note) return toast('Wpisz uwagę – dlaczego poprawiasz');
    const [Y, M, Dd] = $('qD').value.split('-').map(Number), [h, mi] = $('qH').value.split(':').map(Number);
    const newTs = new Date(Y, M - 1, Dd, h, mi).getTime();
    const changed = !isNew && (newTs !== o.ts || o.site !== $('qS').value || o.type !== $('qT').value);
    Object.assign(o, { emp: $('qE').value, ts: newTs, type: $('qT').value, site: $('qS').value, note });
    if (isNew) o.siteMode = o.site ? 'reka' : 'brak';
    if (changed) { o.src = 'admin'; if (o.site) o.siteMode = 'reka'; }
    $('qOk').textContent = 'Zapisuję…';
    await save('odbicia', o); closeMod(); rOdb(); toast('Zapisano');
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
    ${D.pracownicy.map(p => { const cards = String(p.cards || '').split(/\s+/).filter(Boolean); return `<div class="card"><div class="row" style="align-items:center"><div style="flex:3 1 220px"><b>${esc(p.name)}</b> ${Number(p.active) === 0 ? '<span class="tag">nieaktywny</span>' : ''}
      <div class="sm">${p.pin ? '<span class="tag g">PIN ustawiony</span>' : '<span class="tag r">brak PIN-u</span>'} ${cards.length ? `<span class="tag g">kart: ${cards.length}</span>` : '<span class="tag r">brak karty</span>'} ${Number(p.fails) >= 3 ? ` <span class="tag r">konto zablokowane</span> <button data-unl="${esc(p.id)}" style="min-height:32px;padding:2px 10px">Odblokuj</button>` : ''}${contractTag(p)} ${p.phone ? '' : ' <span class="tag">brak telefonu</span>'} <span class="mut">urlop ${esc(C.limitsFor(p, new Date().getFullYear()).wyp)} dni${Number(p.rate) ? ' · ' + esc(p.rate) + ' zł/h' : ''}</span></div>
      ${C.empSettings(p, S).own || C.empSettings(p, S).quiet ? `<div class="sm"><span class="tag">start ${esc(C.empSettings(p, S).start)}</span> <span class="tag">${esc(String(C.empSettings(p, S).round)[0] === 'h' ? '±' + String(C.empSettings(p, S).round).slice(1) + ' min' : C.empSettings(p, S).round ? 'co ' + C.empSettings(p, S).round + ' min' : 'bez zaokr.')}</span>${C.empSettings(p, S).quiet ? ' <span class="tag">bez ostrzeżeń</span>' : ''}</div>` : ''}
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
  const readDocs = () => { docs = [...$('dList').querySelectorAll('.drow')].map(r => ({ n: r.querySelector('.dn').value.trim(), d: r.querySelector('.dd').value })).filter(d => d.n || d.d); };
  const drawDocs = () => {
    $('dList').innerHTML = docs.map((d, i) => `<div class="drow"><input class="dn" list="docPre" value="${esc(d.n)}" placeholder="np. Uprawnienia SEP E"><input class="dd" type="date" value="${esc(d.d || '')}"><button class="dan" data-di="${i}" aria-label="Usuń">✕</button></div>`).join('') || '<p class="sm mut">Brak wpisów.</p>';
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
    <p class="sm mut">Data = do kiedy ważne. Przypomnienie mailem 30, 14 i 7 dni przed końcem.</p>
    <div id="dList"></div><datalist id="docPre">${DOC_PRESETS.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <button id="dAdd">+ Dodaj uprawnienie / badanie</button>
    <h3>Umowa</h3>
    <div class="row"><div><label for="eCt">Rodzaj umowy</label><select id="eCt"><option value="nieokr" ${p.contract !== 'okr' ? 'selected' : ''}>Na czas nieokreślony</option><option value="okr" ${p.contract === 'okr' ? 'selected' : ''}>Na czas określony</option></select></div>
    <div><label for="eCs">Od</label><input id="eCs" type="date" value="${esc(p.cStart || '')}"></div>
    <div id="eCeBox"><label for="eCe">Do (koniec umowy)</label><input id="eCe" type="date" value="${esc(p.cEnd || '')}"></div></div>
    <p class="sm mut">Przy umowie na czas określony urlop liczy się tylko do końca umowy. Po przedłużeniu wpisz nową datę – urlop przeliczy się sam. Przypomnienie o końcu umowy przyjdzie mailem miesiąc wcześniej.</p>
    <h3>Urlop</h3>
    <div class="row"><div><label for="eL">Wymiar urlopu ${new Date().getFullYear()} (20 lub 26 dni)</label><input id="eL" type="number" inputmode="numeric" value="${esc(C.limitsFor(p, new Date().getFullYear()).wyp)}"></div>
    <div><label for="eCar">Zaległy urlop na start (dni)</label><input id="eCar" type="number" inputmode="numeric" value="${esc(firstCarry(p))}"></div>
    <div><label for="eUb">Wykorzystane w ${new Date().getFullYear()} przed aplikacją (dni)</label><input id="eUb" type="number" inputmode="numeric" value="${esc(C.jp(p.limits)[new Date().getFullYear()] ? (C.jp(p.limits)[new Date().getFullYear()].usedBefore || 0) : 0)}"></div></div>
    <p class="sm mut">„Zaległy na start” – niewykorzystane dni sprzed rozpoczęcia korzystania z aplikacji. Później zaległy liczy się sam.</p>
    <h3>Godziny pracy – ustawienia indywidualne</h3>
    <p class="sm mut">Puste = tak jak w Ustawieniach dla wszystkich (${esc(S.start || '07:00')}, ${esc(roundLabel(roundMin()))}).</p>
    <div class="row"><div><label for="eSt">Rozpoczęcie pracy</label><input id="eSt" type="time" value="${esc(C.jp(p.cfg).start || '')}"></div>
    <div><label for="eRo">Zaokrąglanie</label><select id="eRo"><option value="">jak dla wszystkich</option>${[['h15', 'do pełnej godziny ±15 min'], ['h30', 'do pełnej godziny ±30 min'], [0, 'bez zaokrąglania']].map(([v, n]) => `<option value="${v}" ${C.jp(p.cfg).round != null && C.jp(p.cfg).round !== '' && String(C.jp(p.cfg).round) === String(v) ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="eQ" type="checkbox" style="width:22px;min-height:22px" ${C.empSettings(p).quiet ? 'checked' : ''}> Godziny obojętne – bez ostrzeżeń o spóźnieniach i automatycznym zakończeniu dnia (np. biuro)</label>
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
    Object.assign(p, { contract: $('eCt').value, cStart: $('eCs').value, cEnd: $('eCt').value === 'okr' ? $('eCe').value : '', limits: JSON.stringify(L) });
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
    <label for="vNt">Uwagi</label><input id="vNt" value="${esc(v.note || '')}">
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input id="vA" type="checkbox" style="width:22px;min-height:22px" ${Number(v.active) !== 0 ? 'checked' : ''}> Przypominaj mailem</label>
    <div class="row" style="margin-top:16px">${isNew ? '' : '<button class="dan" id="vDel">Usuń</button>'}<button id="vCan">Anuluj</button><button class="pri" id="vOk">Zapisz</button></div>`);
  clearTimeout(modTimer); $('mod').onclick = null;
  $('vCan').onclick = closeMod;
  if ($('vDel')) $('vDel').onclick = guard(async () => { if (!confirmIn('vDel')) return; await del('pojazdy', v.id); closeMod(); rSprz(); });
  $('vOk').onclick = guard(async () => {
    if (!$('vC').value.trim()) return toast('Podaj samochód');
    if (!$('vT').value) return toast('Podaj datę „ważne do”');
    Object.assign(v, { car: $('vC').value.trim(), reg: $('vR').value.trim(), kind: $('vK').value, company: $('vCo').value.trim(), number: $('vN').value.trim(), from: $('vF').value, to: $('vT').value, note: $('vNt').value.trim(), active: $('vA').checked ? 1 : 0 });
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
const portalApi = new URLSearchParams(location.search).get('api');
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
function portalShow(j) {
  E.data = j; S.types = j.types; applyTypes();
  const p = j.emp, all = j.urlopy, Y = new Date().getFullYear(), today = C.ymd(new Date());
  const led = C.leaveLedger(p, all, Y)[Y], sp = C.usedSplit(p, all, Y, today);
  const mine = all.filter(l => String(l.to) >= today || l.status).sort((a, b) => a.from < b.from ? -1 : 1).slice(-15);
  ePage(`<p class="mut">${esc(p.name)} · <a href="#" id="eOut">wyloguj</a></p><h2>Mój urlop ${Y}</h2>
    <div class="kpis"><div class="kpi"><b>${led.left}</b><span>zostało dni</span></div><div class="kpi"><b>${sp.plan}</b><span>zaplanowane</span></div><div class="kpi"><b>${sp.done}</b><span>wykorzystane</span></div><div class="kpi"><b>${led.naz} / 4</b><span>na żądanie</span></div></div>
    <p class="sm mut">Przysługuje ${led.entitled} dni${led.carryIn ? ' + ' + led.carryIn + ' zaległego z poprzednich lat (do wykorzystania do 30 września)' : ''}. Zaplanowane urlopy są już odjęte.</p>
    <button class="pri" id="eReq" style="width:100%;min-height:56px;font-size:18px">Złóż wniosek o urlop</button>
    <h3>Moje urlopy i wnioski</h3>
    ${mine.length ? mine.map(l => `<div class="card" style="margin:6px 0"><b>${dmy(l.from)}${l.to !== l.from ? ' – ' + dmy(l.to) : ''}</b> · ${esc(C.LEAVE[l.type] ? C.LEAVE[l.type].n : l.type)} (${esc(l.days)} dni) ${stTag(l)}${l.reply ? `<div class="sm">Szef: ${esc(l.reply)}</div>` : ''}</div>`).join('') : '<p class="mut">Brak zaplanowanych urlopów.</p>'}`);
  $('eOut').onclick = e => { e.preventDefault(); store.set('emp_login', null); E = null; portalStart(); };
  $('eReq').onclick = portalRequest;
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
    portalLoad();
  });
}

/* ================= START ================= */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (conf.types) { S.types = conf.types; applyTypes(); }
if (portalApi) portalStart();
else if (!cfg) show('setup'); else startTerm();
}
