/* Logika obliczeń – bez dostępu do strony (testowalna) */
(function (root) {
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseYmd = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4,
      f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
      i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, month - 1, day);
  }

  const hCache = {};
  function holidays(y) {
    if (hCache[y]) return hCache[y];
    const e = easter(y), h = {};
    const fix = (m, d, n) => { h[y + '-' + pad(m) + '-' + pad(d)] = n; };
    fix(1, 1, 'Nowy Rok'); fix(1, 6, 'Trzech Króli');
    h[ymd(e)] = 'Wielkanoc'; h[ymd(addDays(e, 1))] = 'Poniedziałek Wielkanocny';
    fix(5, 1, 'Święto Pracy'); fix(5, 3, 'Święto Konstytucji 3 Maja');
    h[ymd(addDays(e, 49))] = 'Zielone Świątki'; h[ymd(addDays(e, 60))] = 'Boże Ciało';
    fix(8, 15, 'Wniebowzięcie NMP'); fix(11, 1, 'Wszystkich Świętych'); fix(11, 11, 'Święto Niepodległości');
    if (y >= 2025) fix(12, 24, 'Wigilia');
    fix(12, 25, 'Boże Narodzenie'); fix(12, 26, 'Drugi dzień Świąt');
    return (hCache[y] = h);
  }
  const holidayName = s => holidays(Number(String(s).slice(0, 4)))[s] || '';
  const isWorkday = d => { const w = d.getDay(); return w !== 0 && w !== 6 && !holidayName(ymd(d)); };

  function workdaysBetween(from, to) {
    let n = 0;
    for (let d = parseYmd(from), e = parseYmd(to); d <= e; d = addDays(d, 1)) if (isWorkday(d)) n++;
    return n;
  }

  /* Wymiar czasu pracy w miesiącu (art. 130 KP): 8h × dni robocze, minus 8h za każde święto w sobotę */
  function monthNorm(y, m) {
    let days = 0, satHol = 0;
    const last = new Date(y, m, 0).getDate();
    for (let i = 1; i <= last; i++) {
      const d = new Date(y, m - 1, i);
      if (isWorkday(d)) days++;
      if (d.getDay() === 6 && holidayName(ymd(d))) satHol++;
    }
    return { days: days - satHol, hours: (days - satHol) * 8 };
  }

  /* Pary wejście–wyjście dla jednego pracownika */
  // r: liczba minut (do najbliższej wielokrotności) albo 'h15' / 'h30' – do pełnej godziny, gdy różnica ≤ 15 / 30 min
  const roundTs = (ts, r) => {
    if (!r) return ts;
    if (typeof r === 'string' && r[0] === 'h') {
      const tol = Number(r.slice(1)) * 60000, h = Math.round(ts / 3600000) * 3600000;
      return Math.abs(ts - h) <= tol ? h : ts;
    }
    return Math.round(ts / (r * 60000)) * r * 60000;
  };
  function sessions(punches, now, round, clamp) {
    let ps = punches.slice().sort((a, b) => a.ts - b.ts);
    // automatyczne zamknięcie jest pomijane, jeśli potem przyszło prawdziwe wyjście (np. z kolejki bez zasięgu)
    ps = ps.filter((p, i) => !(p.src === 'auto' && p.type === 'out' && ps[i + 1] && ps[i + 1].type === 'out' && ps[i + 1].src !== 'auto'));
    const out = [];
    let open = null;
    for (const p of ps) {
      if (p.type === 'in') {
        if (open) out.push({ in: open, out: null, missing: 'out' });
        open = p;
      } else {
        if (open) { out.push({ in: open, out: p }); open = null; }
        else out.push({ in: null, out: p, missing: 'in' });
      }
    }
    if (open) {
      const active = now && now - open.ts < 18 * 3600e3;
      out.push({ in: open, out: null, missing: active ? null : 'out', active });
    }
    for (const s of out) {
      s.day = ymd(new Date((s.in || s.out).ts));
      s.inT = s.in ? roundTs(s.in.ts, round) : null;
      s.outT = s.out ? roundTs(s.out.ts, round) : null;
      if (clamp && s.in) {
        // przed rozpoczęciem dniówki liczy się od jej startu, po jej końcu – do końca (np. 6:46 → 7:00, 15:20 → 15:00)
        const [ch, cm] = String(clamp).split(':').map(Number), d = new Date(s.in.ts);
        const st = new Date(d.getFullYear(), d.getMonth(), d.getDate(), ch || 0, cm || 0).getTime(), en = st + 8 * 3600e3;
        if (s.inT < st) s.inT = st;
        if (s.outT && s.outT > en) s.outT = en;
      }
      s.hours = s.in && s.out ? Math.max(0, s.outT - s.inT) / 3600e3 : 0;
      s.site = (s.in && s.in.site) || (s.out && s.out.site) || '';
      s.auto = !!(s.out && s.out.src === 'auto');
    }
    return out;
  }

  function nightHours(a, b, nStart, nEnd) {
    if (!(b > a)) return 0;
    let tot = 0;
    const d0 = new Date(a);
    for (let d = addDays(new Date(d0.getFullYear(), d0.getMonth(), d0.getDate()), -1); d.getTime() < b; d = addDays(d, 1)) {
      const s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), nStart).getTime();
      const e = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (nEnd <= nStart ? 1 : 0), nEnd).getTime();
      tot += Math.max(0, Math.min(b, e) - Math.max(a, s));
    }
    return tot / 3600e3;
  }

  const LEAVE = {
    wyp: { n: 'Urlop wypoczynkowy', c: 'UW' },
    naz: { n: 'Urlop na żądanie', c: 'UŻ' },
    l4: { n: 'Zwolnienie lekarskie (L4)', c: 'CH' },
    oko: { n: 'Urlop okolicznościowy', c: 'UO' },
    bezp: { n: 'Urlop bezpłatny', c: 'UB' },
    inne: { n: 'Inna nieobecność', c: 'IN' }
  };

  const approved = l => !l.status;
  function leaveOn(leaves, emp, day) {
    return leaves.find(l => approved(l) && l.emp === emp && l.from <= day && l.to >= day) || null;
  }

  /* Miesięczna ewidencja jednego pracownika */
  function monthReport(emp, y, m, punches, leaves, sitesById, now, round, daily, clamp) {
    const ss = sessions(punches.filter(p => p.emp === emp), now, round, clamp);
    const last = new Date(y, m, 0).getDate();
    const rows = [];
    const sum = { worked: 0, over: 0, night: 0, holi: 0, wyp: 0, naz: 0, l4: 0, other: 0, missing: 0, days: 0 };
    for (let i = 1; i <= last; i++) {
      const d = new Date(y, m - 1, i), key = ymd(d);
      const hol = holidayName(key), dow = d.getDay();
      const daySs = ss.filter(s => s.day === key);
      let hours = 0, night = 0, first = null, lastOut = null, missing = false, auto = false, early = 0, late = 0, rawIn = 0, rawOut = 0, after = 0, rawAfter = 0;
      const sites = [];
      for (const s of daySs) {
        hours += s.hours;
        if (s.in && s.out) night += nightHours(s.inT, s.outT, 22, 6);
        if (s.in && (first === null || s.inT < first)) first = s.inT;
        if (s.out && (lastOut === null || s.outT > lastOut)) lastOut = s.outT;
        if (s.missing) missing = true;
        if (s.auto) auto = true;
        if (clamp && s.out && s.out.src !== 'auto') {
          const [ch, cm] = String(clamp).split(':').map(Number);
          const en = new Date(y, m - 1, i, (ch || 0) + 8, cm || 0).getTime();
          if (s.out.ts < en && s.out.ts === Math.max.apply(null, daySs.filter(x => x.out).map(x => x.out.ts))) { early = Math.round((en - s.out.ts) / 60000); rawOut = s.out.ts; }
          // praca po końcu dniówki – tylko do wglądu (ewidencja liczy dalej 8 h)
          if (s.out.ts >= en + 15 * 60000 && s.out.ts === Math.max.apply(null, daySs.filter(x => x.out).map(x => x.out.ts))) { after = Math.round((s.out.ts - en) / 60000); rawAfter = s.out.ts; }
        }
        if (clamp && s.in) {
          const [ch, cm] = String(clamp).split(':').map(Number);
          const st = new Date(y, m - 1, i, ch || 0, cm || 0).getTime();
          if (s.in.ts > st && s.in.ts === Math.min.apply(null, daySs.filter(x => x.in).map(x => x.in.ts))) { late = Math.round((s.in.ts - st) / 60000); rawIn = s.in.ts; }
        }
        const nm = s.site ? ((sitesById[s.site] && sitesById[s.site].name) || '?') : '';
        if (nm && !sites.includes(nm)) sites.push(nm);
      }
      if (daily && daySs.length) {
        // tryb dniówek: każdy dzień obecności = 8 h w stałych godzinach
        // 'flex' = godzina obojętna: dzień liczy się od (zaokrąglonego) odbicia wejścia przez 8 h
        if (daily !== 'flex' || first === null) { const [sh, sm] = String(daily === 'flex' ? '07:00' : daily).split(':').map(Number); first = new Date(y, m - 1, i, sh || 0, sm || 0).getTime(); }
        lastOut = first + 8 * 3600e3;
        hours = 8; night = nightHours(first, lastOut, 22, 6);
      }
      const lv = leaveOn(leaves, emp, key);
      const free = dow === 0 || dow === 6 || !!hol;
      const over = daily ? 0 : Math.max(0, hours - 8);
      sum.worked += hours; sum.over += over; sum.night += night; sum.after = (sum.after || 0) + after;
      if (dow === 0 || hol) sum.holi += hours;
      if (hours > 0) sum.days++;
      if (missing) sum.missing++;
      if (lv) {
        if (lv.type === 'l4') sum.l4++;
        else if (!free) { if (lv.type === 'wyp') sum.wyp++; else if (lv.type === 'naz') sum.naz++; else sum.other++; }
      }
      if (auto) sum.auto = (sum.auto || 0) + 1;
      rows.push({ key, d: i, dow, hol, free, first, last: lastOut, hours, over, night, sites, leave: lv, missing, auto, early, late, rawIn, rawOut, after, rawAfter });
    }
    return { rows, sum, norm: monthNorm(y, m) };
  }

  /* Zestawienie obecności – wszyscy pracownicy na jednej stronie (O / kody nieobecności).
     Kolory podane też jako atrybut bgcolor, bo konwerter PDF w Google pomija tło z CSS. */
  function monthGrid(list, y, m, punches, firm, screen) {
    // screen = widok w programie (ze znacznikami A i !); wydruk i mail – bez nich
    const MON = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
    const DL = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb'];
    const e = v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const off = {};
    (punches || []).forEach(o => {
      if (o.siteMode === 'reka' && o.lat !== '' && o.lat != null && Number(o.dist) > 0) off[o.emp + '|' + ymd(new Date(Number(o.ts)))] = 1;
    });
    const days = list.length ? list[0].R.rows : [];
    const bg = r => r.hol ? '#f2c4c4' : r.free ? '#cfcfcf' : '#ffffff';
    const B = 'border:1px solid #777;';
    const cell = (r, inner, extra) => '<td width="19" bgcolor="' + bg(r) + '" style="' + B + 'background:' + bg(r) + ';text-align:center;padding:3px 0;font-size:8pt;' + (extra || '') + '">' + inner + '</td>';
    let h = '<div style="font-family:Arial,sans-serif;color:#000">' +
      '<div style="font-size:14pt;font-weight:bold">Ewidencja obecności – ' + MON[m - 1] + ' ' + y + '</div>' +
      '<div style="font-size:9pt;margin:2px 0 8px">' + e(firm || '') + '</div>' +
      '<table cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%;min-width:700px">' +
      '<tr><td width="104" bgcolor="#eee8dc" style="' + B + 'background:#eee8dc;font-size:8pt;padding:2px 4px">Pracownik</td>' +
      days.map(r => '<td width="19" bgcolor="' + (r.hol ? '#f2c4c4' : r.free ? '#cfcfcf' : '#eee8dc') + '" style="' + B + 'background:' + (r.hol ? '#f2c4c4' : r.free ? '#cfcfcf' : '#eee8dc') + ';text-align:center;font-size:7.5pt;padding:2px 0;line-height:1.15' + (r.hol ? ';color:#a00' : '') + '"><b>' + r.d + '</b><br>' + DL[r.dow] + '</td>').join('') + '</tr>';
    list.forEach(x => {
      h += '<tr><td style="' + B + 'font-size:8.5pt;font-weight:bold;padding:3px 4px;white-space:nowrap">' + e(x.name) + '</td>';
      x.R.rows.forEach(r => {
        const lv = r.leave && (r.leave.type === 'l4' || !r.free) ? ((LEAVE[r.leave.type] || {}).c || '?') : '';
        const here = r.hours > 0 || r.first != null;
        let t = '';
        if (here) {
          t = 'O' + (lv ? '<br><b style="font-size:6.5pt">' + e(lv) + '</b>' : '');
          const marks = (r.auto && !x.quiet ? 'A' : '') + (off[x.id + '|' + r.key] ? '!' : '');
          if (marks && screen) t += '<sup style="font-size:6.5pt;color:#b00">' + marks + '</sup>';
        } else if (lv) t = '<b style="font-size:6.5pt">' + e(lv) + '</b>';
        if (!t && r.free) t = '<span style="color:#888">' + (r.hol ? 'Ś' : '–') + '</span>'; // widoczne też bez kolorów
        h += cell(r, t);
      });
      h += '</tr>';
    });
    h += '</table>';
    // podsumowanie pod spodem
    const hd = 'border:1px solid #777;background:#eee8dc;font-size:8.5pt;padding:3px 6px;text-align:center';
    const cd = 'border:1px solid #777;font-size:9pt;padding:3px 6px;text-align:center';
    h += '<div style="font-size:10pt;font-weight:bold;margin:12px 0 4px">Podsumowanie (liczba dni w miesiącu)</div>' +
      '<table cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr><td bgcolor="#eee8dc" style="' + hd + ';text-align:left;width:150px">Pracownik</td>' +
      ['Obecność', 'Urlop wypocz. (UW)', 'Na żądanie (UŻ)', 'L4 (CH)', 'Inne'].map(t => '<td bgcolor="#eee8dc" style="' + hd + '">' + t + '</td>').join('') + '</tr>' +
      list.map(x => { const s = x.R.sum; return '<tr><td style="' + cd + ';text-align:left;font-weight:bold">' + e(x.name) + '</td>' + [s.days, s.wyp, s.naz, s.l4, s.other].map(v => '<td style="' + cd + '">' + (v || '–') + '</td>').join('') + '</tr>'; }).join('') +
      '</table>';
    const cust = Object.keys(LEAVE).filter(k => !['wyp', 'naz', 'l4', 'oko', 'bezp', 'inne'].includes(k)).map(k => ', <b>' + e(LEAVE[k].c) + '</b> – ' + e(LEAVE[k].n.toLowerCase()));
    h += '<div style="font-size:8.5pt;margin-top:10px;line-height:1.5"><b>Legenda:</b> <b>O</b> – obecność w pracy, <b>UW</b> – urlop wypoczynkowy, <b>UŻ</b> – urlop na żądanie, <b>CH</b> – zwolnienie lekarskie (L4), ' +
      '<b>UO</b> – urlop okolicznościowy, <b>UB</b> – urlop bezpłatny, <b>IN</b> – inna nieobecność' + cust.join('') + '.<br>' +
      (screen ? '<sup style="color:#b00">A</sup> – dzień zakończony automatycznie (brak odbicia wyjścia), <sup style="color:#b00">!</sup> – odbicie poza budową (widoczne tylko w programie).<br>' : '') +
      'Szare kolumny (–) – sobota i niedziela, czerwone (Ś) – święto. Dni tygodnia: pn, wt, śr, cz, pt, sb, nd.</div></div>';
    return h;
  }

  /* ======== Rozliczenie kosztów budów (miesiąc) ========
     c = { emps, sites, punches, stale, koszty, podjazdy, pojazdy, carRules, now }
     Zasady (ustalone z szefem):
     – praca: pełny koszt pracownika (stała + zmienne) dzielony na budowy wg dni (dzień dzielony wg godzin, gdy było kilka budów);
       pracownik bez dni w miesiącu → wg dni ekipy; Andrzej (cfg.costTo = kons) → w całości Konserwacja Oświecenia
     – auta: paliwo z miesiąca + 1/12 innych kosztów (przez 12 mies. od daty) + składki polis rozłożone na okres polisy;
       auto z kierowcą → wg jego dni (brak dni → wg ekipy), auto „ekipa” → wg dni ekipy na budowach
     – koszty ogólne: „heads” (księgowa, ZUS) → Konserwacja wg liczby osób, reszta wg dni ekipy; pozostałe wg dni ekipy na budowach
     – Konserwacja Oświecenia: swoje stałe i zmienne, podjazdy awaryjne, Andrzej, dni pomocy ekipy */
  const KONS = '__kons', NONE = '__none', UNAL = '__unal';
  function monthsBetween(a, b) { return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)); }
  function carMonthCosts(ym, c) {
    const out = {};
    const add = (car, k, v) => { if (!v) return; const o = out[car] = out[car] || { fuel: 0, other: 0, ins: 0 }; o[k] += v; };
    (c.koszty || []).filter(k => k.kind === 'auto').forEach(k => {
      const d = String(k.date || k.month || '').slice(0, 7); if (!d) return;
      const cat = String(k.name || '').toLowerCase(), amt = Number(k.amount) || 0;
      if (/^zakup/.test(cat)) return; // zakup auta nie jest kosztem bieżącym
      if (/^paliw/.test(cat)) { if (d === ym) add(k.target, 'fuel', amt); return; }
      const diff = monthsBetween(d, ym); if (diff >= 0 && diff < 12) add(k.target, 'other', amt / 12);
    });
    (c.pojazdy || []).forEach(v => {
      const pr = Number(v.premium) || 0; if (!pr || !v.from || !v.to) return;
      // składka rozłożona po dniach okresu polisy
      const D0 = x => new Date(String(x).slice(0, 10) + 'T12:00:00').getTime();
      const a = D0(v.from), b = D0(v.to), ms = D0(ym + '-01'), me = D0(ym + '-' + pad(new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate()));
      const all = Math.round((b - a) / 864e5) + 1, ov = Math.round((Math.min(b, me) - Math.max(a, ms)) / 864e5) + 1;
      if (all > 0 && ov > 0) add(v.car, 'ins', pr * ov / all);
    });
    return out;
  }
  function costReport(ym, c) {
    const from = ym + '-01', to = ym + '-' + pad(new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate());
    const siteById = {}; (c.sites || []).forEach(s => { siteById[s.id] = s; });
    const key = sid => !sid ? NONE : (siteById[sid] && siteById[sid].grp === 'kons') ? KONS : sid;
    const active = (c.emps || []).filter(e => Number(e.active) !== 0);
    const isKonsEmp = e => jp(e.cfg).costTo === 'kons';
    // dni pracy: pracownik → { klucz budowy: dni }
    const units = {}, byEmp = {};
    (c.punches || []).forEach(p => { (byEmp[p.emp] = byEmp[p.emp] || []).push(Object.assign({}, p, { ts: Number(p.ts) })); });
    Object.keys(byEmp).forEach(emp => {
      const days = {};
      sessions(byEmp[emp], c.now || Date.now(), 0, null).forEach(s => {
        if (s.day < from || s.day > to || !s.in) return;
        const d = days[s.day] = days[s.day] || {};
        d[key(s.site)] = (d[key(s.site)] || 0) + (s.hours || 0.0001);
      });
      const u = units[emp] = {};
      Object.values(days).forEach(d => { const t = Object.values(d).reduce((a, b) => a + b, 0); Object.keys(d).forEach(k => { u[k] = (u[k] || 0) + d[k] / t; }); });
    });
    const crewAll = {}, crewSites = {};
    active.filter(e => !isKonsEmp(e)).forEach(e => Object.entries(units[e.id] || {}).forEach(([k, v]) => {
      crewAll[k] = (crewAll[k] || 0) + v; if (k !== KONS) crewSites[k] = (crewSites[k] || 0) + v;
    }));
    const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
    const rows = {}, F = ['praca', 'opel', 'ford', 'auta', 'ogolne', 'material', 'gruz', 'sprz', 'stale', 'podjazdy', 'przychod', 'podatek'];
    const add = (k, f, v) => { if (!v) return; const r = rows[k] = rows[k] || F.reduce((o, x) => (o[x] = 0, o), {}); r[f] += v; };
    const spread = (shares, f, amt) => { const t = sum(shares); if (!amt) return; if (!t) { add(UNAL, f, amt); return; } Object.keys(shares).forEach(k => add(k, f, amt * shares[k] / t)); };
    const det = { praca: [], auta: [], ogolne: [], kons: [] };
    // 1. praca
    active.forEach(e => {
      const fix = (c.stale || []).filter(x => x.kind === 'pensja' && x.target === e.id && Number(x.active) !== 0).reduce((a, x) => a + (Number(x.amount) || 0), 0);
      const vr = (c.koszty || []).filter(x => x.kind === 'pensja_zm' && x.target === e.id && x.month === ym).reduce((a, x) => a + (Number(x.amount) || 0), 0);
      const tot = fix + vr; if (!tot) return;
      det.praca.push({ emp: e.id, name: e.name, fix, vr, tot, days: sum(units[e.id] || {}) });
      if (isKonsEmp(e)) add(KONS, 'praca', tot);
      else if (sum(units[e.id] || {}) > 0) spread(units[e.id], 'praca', tot);
      else spread(crewAll, 'praca', tot);
    });
    // 2. auta
    const cm = carMonthCosts(ym, c), rules = c.carRules || {};
    Object.keys(rules).forEach(car => {
      const x = cm[car]; if (!x) return;
      const amt = x.fuel + x.other + x.ins, drv = rules[car] && rules[car].driver;
      const field = /opel/i.test(car) ? 'opel' : /ford/i.test(car) ? 'ford' : 'auta';
      det.auta.push({ car, fuel: x.fuel, other: x.other, ins: x.ins, tot: amt });
      if (drv && drv !== 'crew' && sum(units[drv] || {}) > 0) spread(units[drv], field, amt);
      else spread(crewSites, field, amt);
    });
    // 3. koszty ogólne
    const nAll = active.length, nKons = active.filter(isKonsEmp).length;
    (c.stale || []).filter(x => x.kind === 'ogolne' && Number(x.active) !== 0).forEach(x => {
      const amt = Number(x.amount) || 0;
      det.ogolne.push({ name: x.name, amt, split: x.split || 'days' });
      if (x.split === 'heads' && nAll) { const k = amt * nKons / nAll; add(KONS, 'ogolne', k); spread(crewSites, 'ogolne', amt - k); }
      else spread(crewSites, 'ogolne', amt);
    });
    (c.koszty || []).filter(x => x.kind === 'ogolne' && x.month === ym).forEach(x => { det.ogolne.push({ name: x.name, amt: Number(x.amount) || 0, split: 'days', once: 1 }); spread(crewSites, 'ogolne', Number(x.amount) || 0); });
    // 4. Konserwacja Oświecenia – własne
    (c.stale || []).filter(x => x.kind === 'kons' && Number(x.active) !== 0).forEach(x => { det.kons.push({ name: x.name, amt: Number(x.amount) || 0 }); add(KONS, 'stale', Number(x.amount) || 0); });
    (c.koszty || []).filter(x => x.kind === 'kons' && x.month === ym).forEach(x => { det.kons.push({ name: x.name, amt: Number(x.amount) || 0, once: 1 }); add(KONS, 'stale', Number(x.amount) || 0); });
    const pod = (c.podjazdy || []).filter(x => String(x.date).slice(0, 7) === ym);
    add(KONS, 'podjazdy', pod.reduce((a, x) => a + (Number(x.amount) || 0), 0));
    // 5. bezpośrednie koszty budów i przychody
    (c.koszty || []).filter(x => x.month === ym && ['budowa', 'gruz', 'sprz', 'podb', 'przychod'].indexOf(x.kind) >= 0).forEach(x => {
      const k = x.target === KONS ? KONS : key(x.target);
      if (x.kind === 'budowa') add(k, 'material', Number(x.amount) || 0);
      else if (x.kind === 'gruz') add(k, 'gruz', Number(x.amount) || 0);
      else if (x.kind === 'sprz') add(k, 'sprz', Number(x.amount) || 0);
      else if (x.kind === 'podb') add(k, 'podatek', Number(x.amount) || 0);
      else { add(k, 'przychod', Number(x.amount) || 0); add(k, 'podatek', Number(x.tax) || 0); }
    });
    const nameOf = k => k === KONS ? 'Konserwacja Oświecenia' : k === NONE ? 'Bez budowy (odbicia bez lokalizacji)' : k === UNAL ? 'Nieprzypisane (brak dni ekipy w miesiącu)' : (siteById[k] ? siteById[k].name : '(usunięta budowa)');
    const list = Object.keys(rows).map(k => {
      const r = rows[k], koszt = r.praca + r.opel + r.ford + r.auta + r.ogolne + r.material + r.gruz + r.sprz + r.stale + r.podjazdy;
      return Object.assign({ id: k, name: nameOf(k), koszt, zysk: r.przychod - koszt, netto: r.przychod - koszt - r.podatek, dni: crewAll[k] || 0 }, r);
    }).sort((a, b) => a.id === KONS ? 1 : b.id === KONS ? -1 : b.koszt - a.koszt);
    const tot = list.reduce((o, r) => { ['koszt', 'zysk', 'netto', 'dni'].concat(F).forEach(f => { o[f] = (o[f] || 0) + (r[f] || 0); }); return o; }, { name: 'Razem' });
    return { ym, rows: list, tot, det, podjazdy: pod, units };
  }
  function zl(v) { return (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  /* Raport budów za okres */
  function siteReport(punches, emps, from, to, now, round) {
    const res = {};
    const empById = {};
    emps.forEach(e => { empById[e.id] = e; });
    const byEmp = {};
    punches.forEach(p => { (byEmp[p.emp] = byEmp[p.emp] || []).push(p); });
    for (const emp in byEmp) {
      for (const s of sessions(byEmp[emp], now, round)) {
        if (s.day < from || s.day > to || !s.hours) continue;
        const k = s.site || '';
        const r = res[k] = res[k] || { site: k, hours: 0, cost: 0, people: {}, mandays: {} };
        r.hours += s.hours;
        const rate = Number(empById[emp] && empById[emp].rate) || 0;
        r.cost += s.hours * rate;
        r.people[emp] = (r.people[emp] || 0) + s.hours;
        r.mandays[emp + '|' + s.day] = 1;
      }
    }
    return Object.values(res).map(r => Object.assign(r, { nPeople: Object.keys(r.people).length, nMandays: Object.keys(r.mandays).length }))
      .sort((a, b) => b.hours - a.hours);
  }

  function distM(a, b, c, d) {
    const R = 6371000, t = Math.PI / 180;
    const x = Math.sin((c - a) * t / 2) ** 2 + Math.cos(a * t) * Math.cos(c * t) * Math.sin((d - b) * t / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function matchSite(lat, lng, acc, sites) {
    let best = null;
    for (const s of sites) {
      if (Number(s.active) === 0 || s.lat === '' || s.lng === '' || s.lat == null) continue;
      const dist = distM(lat, lng, Number(s.lat), Number(s.lng));
      const lim = (Number(s.radius) || 200) + Math.min(Number(acc) || 0, 300);
      if (dist <= lim && (!best || dist < best.dist)) best = { site: s, dist };
    }
    return best;
  }

  const parsePoly = v => { try { const a = typeof v === 'string' ? JSON.parse(v || '[]') : (v || []); return Array.isArray(a) && a.length >= 3 ? a.map(x => [Number(x[0]), Number(x[1])]) : null; } catch (e) { return null; } };
  // rzut lokalny w metrach wokół punktu odniesienia
  const proj = (lat0, lat, lng) => [(lng) * 111320 * Math.cos(lat0 * Math.PI / 180), lat * 110540];
  function polyDist(lat, lng, poly) {
    const P = proj(lat, lat, lng), V = poly.map(v => proj(lat, v[0], v[1]));
    let inside = false, best = Infinity;
    for (let i = 0, j = V.length - 1; i < V.length; j = i++) {
      const [xi, yi] = V[i], [xj, yj] = V[j];
      if (((yi > P[1]) !== (yj > P[1])) && (P[0] < (xj - xi) * (P[1] - yi) / (yj - yi) + xi)) inside = !inside;
      const dx = xj - xi, dy = yj - yi, L2 = dx * dx + dy * dy;
      let t = L2 ? ((P[0] - xi) * dx + (P[1] - yi) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(P[0] - (xi + t * dx), P[1] - (yi + t * dy)));
    }
    return inside ? 0 : best;
  }
  /* odległość od granicy budowy (0 = w środku) */
  function siteDist(lat, lng, s) {
    const poly = parsePoly(s.poly);
    if (poly) return polyDist(lat, lng, poly);
    if (s.lat === '' || s.lat == null) return null;
    return Math.max(0, distM(lat, lng, Number(s.lat), Number(s.lng)) - (Number(s.radius) || 200));
  }
  /* budowy pasujące do pozycji: w środku albo w zasięgu błędu GPS (maks. 40 m) */
  function matchSites(lat, lng, acc, sites) {
    const tol = Math.min(Number(acc) || 0, 40);
    return sites.filter(s => Number(s.active) !== 0).map(s => ({ site: s, dist: siteDist(lat, lng, s) }))
      .filter(x => x.dist !== null && x.dist <= tol).sort((a, b) => a.dist - b.dist);
  }
  /* wstawia nowy wierzchołek tam, gdzie najmniej wydłuża obwód (bez przecinania się boków) */
  function insertVertex(poly, pt) {
    if (poly.length < 3) return poly.concat([pt]);
    const lat0 = pt[0], q = v => proj(lat0, v[0], v[1]), P = q(pt);
    let bi = 0, bc = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const A = q(poly[i]), B = q(poly[(i + 1) % poly.length]);
      const c = Math.hypot(A[0] - P[0], A[1] - P[1]) + Math.hypot(B[0] - P[0], B[1] - P[1]) - Math.hypot(A[0] - B[0], A[1] - B[1]);
      if (c < bc) { bc = c; bi = i; }
    }
    const r = poly.slice(); r.splice(bi + 1, 0, pt); return r;
  }
  const centroid = poly => [poly.reduce((a, v) => a + v[0], 0) / poly.length, poly.reduce((a, v) => a + v[1], 0) / poly.length];

  /* ======== URLOPY: limity, umowy, zaległy urlop ======== */
  const jp = v => { if (v && typeof v === 'object') return v; try { return JSON.parse(v || '{}') || {}; } catch (e) { return {}; } };
  function workdaysInYear(from, to, Y) {
    const a = from > Y + '-01-01' ? from : Y + '-01-01', b = to < Y + '-12-31' ? to : Y + '-12-31';
    return a <= b ? workdaysBetween(a, b) : 0;
  }
  // liczba miesięcy kalendarzowych roku Y objętych umową (niepełny miesiąc = pełny, art. 155¹ §2 KP)
  function monthsCovered(emp, Y) {
    const s = emp.cStart ? String(emp.cStart) : '', e = emp.contract === 'okr' && emp.cEnd ? String(emp.cEnd) : '';
    let n = 0;
    for (let m = 1; m <= 12; m++) {
      const first = Y + '-' + pad(m) + '-01', last = ymd(new Date(Y, m, 0));
      if ((!s || s <= last) && (!e || e >= first)) n++;
    }
    return n;
  }
  function limitsFor(emp, Y) {
    const L = jp(emp.limits);
    if (L[Y]) return L[Y];
    const prev = Object.keys(L).filter(k => +k < +Y).sort().pop();
    return Object.assign({}, prev ? L[prev] : { wyp: Number(emp.leaveDays) || 26 }, { ok: 0, carry: 0, inherited: 1 });
  }
  const yearConfirmed = (emp, Y) => !!(jp(emp.limits)[Y] && jp(emp.limits)[Y].ok);
  function entitlement(emp, Y) {
    const base = Number(limitsFor(emp, Y).wyp) || 0, months = monthsCovered(emp, Y);
    return { base, months, days: months >= 12 ? base : Math.ceil(base * months / 12) };
  }
  // rozliczenie urlopu wypoczynkowego rok po roku: najpierw zaległy, potem bieżący
  function leaveLedger(emp, leaves, toYear) {
    leaves = leaves.filter(approved);
    const mine = leaves.filter(l => l.emp === emp.id && (l.type === 'wyp' || l.type === 'naz'));
    const L = jp(emp.limits);
    const yrs = Object.keys(L).map(Number).concat(mine.map(l => +String(l.from).slice(0, 4)));
    if (emp.cStart) yrs.push(+String(emp.cStart).slice(0, 4));
    let y0 = yrs.length ? Math.min.apply(null, yrs) : toYear;
    // rok startu rozliczeń (import z poprzedniego programu) – wcześniejsze lata pomijamy
    const st = Object.keys(L).filter(k => L[k] && L[k].start).map(Number);
    if (st.length) y0 = Math.min.apply(null, st);
    if (y0 > toYear) y0 = toYear;
    const out = {};
    let carry = Number((L[y0] && L[y0].carry) || 0);
    for (let Y = y0; Y <= toYear; Y++) {
      const E = entitlement(emp, Y).days;
      const used = mine.reduce((a, l) => a + workdaysInYear(String(l.from), String(l.to), Y), 0) + Number((L[Y] && L[Y].usedBefore) || 0);
      const naz = leaves.filter(l => l.emp === emp.id && l.type === 'naz').reduce((a, l) => a + workdaysInYear(String(l.from), String(l.to), Y), 0);
      const fromOld = Math.max(0, Math.min(carry, used)), fromCur = used - fromOld;
      const leftOld = carry - fromOld, leftCur = E - fromCur;
      out[Y] = { year: Y, entitled: E, carryIn: carry, used, naz, fromOld, fromCur, leftOld, leftCur, left: leftOld + leftCur };
      carry = leftOld + leftCur;
    }
    return out;
  }
  // skąd zostaną odliczone dni nowego urlopu (z jakiej puli rocznej)
  function allocate(emp, leaves, l) {
    const others = leaves.filter(x => x.id !== l.id);
    const y1 = +String(l.from).slice(0, 4), y2 = +String(l.to).slice(0, 4);
    const before = leaveLedger(emp, others, y2), after = leaveLedger(emp, others.concat([Object.assign({}, l, { status: '' })]), y2);
    const res = [];
    for (let Y = y1; Y <= y2; Y++) {
      const a = after[Y], b = before[Y];
      if (!a) continue;
      const dOld = a.fromOld - (b ? b.fromOld : 0), dCur = a.fromCur - (b ? b.fromCur : 0);
      if (dOld) res.push({ pool: 'zaległy (sprzed ' + Y + ')', days: dOld });
      if (dCur) res.push({ pool: 'pula ' + Y, days: dCur });
      res.left = a.left; res.year = Y;
    }
    return res;
  }
  // podział na wykorzystane (do dziś) i zaplanowane (od jutra) – dni robocze w roku Y
  function usedSplit(emp, leaves, Y, today) {
    let done = 0, plan = 0;
    leaves.filter(l => approved(l) && l.emp === emp.id && (l.type === 'wyp' || l.type === 'naz')).forEach(l => {
      const f = String(l.from), t = String(l.to);
      if (t <= today) done += workdaysInYear(f, t, Y);
      else if (f > today) plan += workdaysInYear(f, t, Y);
      else { done += workdaysInYear(f, today, Y); plan += workdaysInYear(ymd(addDays(parseYmd(today), 1)), t, Y); }
    });
    done += Number((jp(emp.limits)[Y] || {}).usedBefore || 0); // wykorzystane przed aplikacją
    return { done, plan };
  }
  function typeUsed(emp, leaves, type, Y) {
    return leaves.filter(l => approved(l) && l.emp === emp.id && l.type === type).reduce((a, l) => a + (type === 'l4' ? 0 : workdaysInYear(String(l.from), String(l.to), Y)), 0);
  }

  // ustawienia godzin pracownika: indywidualne (kolumna cfg) albo ogólne z Ustawień
  function empSettings(emp, S) {
    S = S || {};
    const c = jp(emp && emp.cfg);
    const start = c.start || S.start || '07:00';
    const raw = c.round != null && c.round !== '' ? c.round : (S.round == null || S.round === '' ? 'h15' : S.round);
    const round = String(raw)[0] === 'h' ? String(raw) : (Number(raw) || 0);
    const quiet = !!Number(c.quiet || 0), dn = (S.mode || 'dniowki') === 'dniowki';
    // „godzina obojętna” (np. Andrzej): start = odbicie wejścia, koniec po 8 h, bez spóźnień i wcześniejszych wyjść
    return { start, round, daily: dn ? (quiet ? 'flex' : start) : null, clamp: quiet || String(S.clamp) === '0' ? null : start, quiet, own: !!(c.start || (c.round != null && c.round !== '')) };
  }

  const fmtH = h => { const t = Math.round(h * 60); return Math.floor(t / 60) + ':' + pad(t % 60); };

  root.Core = { roundTs, pad, ymd, parseYmd, addDays, easter, holidays, holidayName, isWorkday, workdaysBetween, monthNorm,
    sessions, nightHours, LEAVE, leaveOn, monthReport, siteReport, distM, matchSite, fmtH, parsePoly, polyDist, siteDist, matchSites, insertVertex, centroid, jp, workdaysInYear, monthsCovered, limitsFor, yearConfirmed, entitlement, leaveLedger, allocate, typeUsed, usedSplit, approved, empSettings, monthGrid, costReport, carMonthCosts, zl, KONS };
})(typeof window !== 'undefined' ? window : globalThis);
