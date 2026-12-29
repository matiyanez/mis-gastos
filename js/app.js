(() => {
  const { parseEmail, parseStatementLines, isEmptyStatement, parseStatementRows, mergeStatement, parsePending, mergePending, addEmail, possibleDuplicates, joinDuplicate,
    incomeFor, expand, fixedStatus, forecast, outlook, BASICS, balances, savingsChange, goalPlan, subscriptions, compareSums, addMonths, budgetAlerts, classify, norm, bankOf, INTERNAL, UNCONFIRMED, CATEGORIES } = Core;
  let onlyCat = null; // categoría elegida en Resumen para ver sus movimientos
  const KEY = 'gastos-v1';
  const $ = id => document.getElementById(id);
  // Modo discreto (el ojo): todo monto pasa por money(), que lo tapa; donde sirve se muestra un porcentaje.
  let veil; // la elección de esta sesión manda, aunque se recarguen o restauren los datos
  const HIDDEN = '****';
  const money = n => veil ? HIDDEN : (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('es-CL');
  const share = (n, of) => of > 0 ? Math.round(n / of * 100) + '%' : HIDDEN;
  const fill = (input, n) => { input.disabled = !!veil; input.value = !n ? '' : veil ? HIDDEN : n.toLocaleString('es-CL'); };
  const data = {};
  function setData(d) {
    Object.keys(data).forEach(k => delete data[k]);
    Object.assign(data, { tx: [], seen: [] }, d);
    data.settings = { clientId: '', ownNames: [], learned: {}, budgets: {}, incomes: {}, distinct: [], fixed: [], limit: 0, accounts: [], monthly: 0, funds: [], notSubs: [], names: {}, ...data.settings };
    veil ??= data.settings.hidden; data.settings.hidden = !!veil;
    data.updated = { gmail: {}, statement: {}, ...data.updated }; // última carga correcta de cada fuente
  }
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const digits = s => Number(s.replace(/\D/g, ''));
  // Dentro de Google Apps Script los datos viven en la cuenta; en la web, en este navegador.
  const cloud = !!window.google?.script?.run;
  const save = () => cloud ? saveCloud() : localStorage.setItem(KEY, JSON.stringify(data));
  // Guarda lo necesario para deshacer la última carga: solo lo que cambió, no una copia completa.
  function undoable(label, change) {
    const list = () => new Map(data.tx.map(t => [t.id, JSON.stringify(t)]));
    const old = list(), settings = structuredClone(data.settings), updated = structuredClone(data.updated);
    const result = change(), now = list();
    data.undo = { label, time: Date.now(), settings: label.startsWith('Respaldo') ? settings : null, updated,
      added: [...now.keys()].filter(id => !old.has(id)),
      before: [...old].filter(([id, json]) => now.get(id) !== json).map(([, json]) => JSON.parse(json)) };
    return result;
  }

  async function undo() {
    const u = data.undo;
    if (!u || !await ask(`¿Deshacer esta carga?\n${u.label}, ${when(u.time)}`, { yes: 'Deshacer', no: 'Cancelar' })) return;
    const drop = new Set([...u.added, ...u.before.map(t => t.id)]);
    data.tx = [...data.tx.filter(t => !drop.has(t.id)), ...u.before];
    if (u.settings) data.settings = { ...u.settings, hidden: !!veil };
    data.updated = { ...u.updated, gmail: data.updated.gmail };
    delete data.undo;
    showSettings(); render();
    if (await save() !== false) status('Carga deshecha.');
  }

  const when = ms => new Date(ms).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let hide;
  const status = t => {
    $('status').textContent = t;
    clearTimeout(hide);
    if (!t.endsWith('…')) hide = setTimeout(() => { $('status').textContent = ''; }, 4000 + t.length * 40);
  };
  const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: cls || '' });
  function svg(paths) { // solo dibujos fijos de icons.js
    const t = document.createElement('template');
    t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
    return t.content.firstChild;
  }
  function catIcon(cat) {
    const [color, paths] = Icons.categories[cat] || Icons.categories.Otros, box = el('span', '', 'icon');
    box.style.setProperty('--c', color); box.append(svg(paths));
    return box;
  }

  // Pregunta en la página: confirm() y prompt() pueden estar bloqueados dentro de Apps Script.
  function ask(text, { yes = 'Sí', no = 'No', password = false } = {}) {
    return new Promise(done => {
      const box = el('dialog'), input = el('input'), ok = el('button', yes, 'yes'), cancel = el('button', no);
      const end = value => { box.remove(); done(value); };
      input.type = 'password'; input.autocomplete = 'off';
      ok.onclick = () => end(password ? input.value : true);
      cancel.onclick = () => end(password ? null : false);
      input.onkeydown = e => { if (e.key === 'Enter') ok.click(); };
      box.oncancel = e => { e.preventDefault(); end(null); };
      const pair = el('div', '', 'pair');
      pair.append(cancel, ok);
      box.append(el('p', text), ...(password ? [input] : []), pair);
      document.body.append(box); box.showModal();
    });
  }

  // ---------- Google Apps Script ----------
  let rev = 0, dirty = false, saving = null, auto = false, weekly = false, files = [];
  const call = (fn, ...args) => new Promise((ok, fail) =>
    google.script.run.withSuccessHandler(ok).withFailureHandler(fail)[fn](...args));

  function applyCloud(r) {
    if (r.json) { setData(JSON.parse(r.json)); rev = r.rev; showSettings(); }
    data.updated.gmail = r.gmail;
    auto = r.auto; weekly = r.weekly; files = r.files;
    renderFiles();
    $('auto').checked = auto; $('weekly').checked = weekly;
    render();
  }

  // Un guardado a la vez; los cambios hechos mientras tanto van en el siguiente. Devuelve si quedó guardado.
  function saveCloud() {
    dirty = true;
    $('cloud').textContent = 'Guardando…';
    saving ??= (async () => {
      let saved = true;
      try {
        while (dirty) {
          dirty = false;
          const r = await call('saveData', JSON.stringify(data), rev);
          if (r.conflict) {
            dirty = saved = false;
            applyCloud(r);
            status('Había cambios más nuevos y los cargué. Repite tu último cambio.');
          } else rev = r.rev;
        }
        $('cloud').textContent = '';
      } catch (e) {
        dirty = true; saved = false;
        $('cloud').textContent = 'Sin guardar';
        status('No se pudo guardar: ' + e.message);
      } finally { saving = null; }
      return saved;
    })();
    return saving;
  }

  function checkSince() {
    const since = $('since').value;
    if (!since || since > today()) throw new Error('elige una fecha de inicio que no sea futura');
  }

  async function syncCloud() {
    checkSince();
    if ((dirty || saving) && !await saveCloud()) return; // el error ya está en pantalla
    status('Leyendo correos…');
    const r = await call('syncNow', $('since').value);
    applyCloud(r);
    status(r.more ? `${r.added} movimientos nuevos. Quedan correos por leer: pulsa otra vez.` : `Listo: ${r.added} movimientos nuevos.${files.length ? ' Hay una cartola por revisar.' : ''}`);
  }

  // Cartolas que te enviaste por correo con el asunto "cartola".
  function renderFiles() {
    $('files').replaceChildren(...files.map(f => {
      const box = el('div', '', 'card box'), pair = el('div', '', 'pair'), open = el('button', 'Revisar'), drop = el('button', 'Descartar');
      const done = async () => { files = await call('fileDone', f.key); renderFiles(); };
      open.onclick = run(async () => {
        status('Abriendo cartola…');
        const bytes = Uint8Array.from(atob(await call('getFile', f.key)), c => c.charCodeAt(0));
        if (await importStatement(new File([bytes], f.name))) await done();
      });
      drop.onclick = run(async () => { if (await ask(`¿Descartar ${f.name}? El correo no se borra.`, { yes: 'Descartar', no: 'Cancelar' })) await done(); });
      box.append(el('p', `Cartola recibida: ${f.name}`), el('p', `De ${f.from}, ${new Date(f.time).toLocaleDateString('es-CL')}`), pair);
      pair.append(drop, open);
      return box;
    }));
  }

  // Al volver a la app, trae lo que haya llegado mientras tanto.
  async function refresh() {
    if (document.hidden || dirty || saving) return;
    const r = await call('loadData', rev);
    if (!dirty && !saving) applyCloud(r);
  }

  // ---------- Gmail ----------

  function getToken() {
    return new Promise((ok, fail) => {
      if (!data.settings.clientId) return fail(new Error('Falta el Client ID de Google (ver Ajustes y README).'));
      if (!window.google?.accounts) return fail(new Error('No cargó el script de Google. Revisa tu conexión o bloqueador.'));
      google.accounts.oauth2.initTokenClient({
        client_id: data.settings.clientId,
        scope: 'https://www.googleapis.com/auth/gmail.readonly',
        prompt: 'select_account', // puede haber más de una cuenta con avisos
        callback: r => r.error ? fail(new Error(r.error)) : ok(r.access_token),
        error_callback: e => fail(new Error(e.type)),
      }).requestAccessToken();
    });
  }

  async function gmail(path, token) {
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/' + path, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error(`Gmail respondió ${r.status}`);
    return r.json();
  }

  const decode = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));

  function bodyText(payload) {
    const parts = [];
    (function walk(p) { if (p.body?.data) parts.push(p); (p.parts || []).forEach(walk); })(payload);
    const html = parts.find(p => p.mimeType === 'text/html');
    if (!html) return parts.filter(p => p.mimeType === 'text/plain').map(p => decode(p.body.data)).join(' ');
    const doc = new DOMParser().parseFromString(decode(html.body.data), 'text/html'); // no ejecuta scripts
    doc.querySelectorAll('style,script').forEach(n => n.remove());
    doc.querySelectorAll('td,th,p,div,br,tr,li,h1,h2,h3').forEach(n => n.append(' '));
    return doc.body.textContent;
  }

  async function sync() {
    checkSince();
    const token = await getToken();
    const { emailAddress } = await gmail('profile', token);
    const since = $('since').value.replace(/-/g, '/');
    const seen = new Set(data.seen);
    let page = '', added = 0, read = 0;
    do {
      const q = encodeURIComponent(`${Core.GMAIL_QUERY} after:${since}`);
      const list = await gmail(`messages?maxResults=100&q=${q}${page ? '&pageToken=' + page : ''}`, token);
      for (const { id } of list.messages || []) {
        if (seen.has(id)) continue;
        const msg = await gmail(`messages/${id}?format=full`, token);
        const header = n => msg.payload.headers.find(h => h.name.toLowerCase() === n)?.value || '';
        // Message-ID se conserva al reenviar con filtro: el mismo aviso en dos cuentas es un solo gasto.
        const t = parseEmail({ id: header('message-id') || id, from: header('from'), subject: header('subject'), text: bodyText(msg.payload), time: Number(msg.internalDate) });
        if (t && addEmail(data.tx, t)) added++;
        if (t) seen.add(id); // lo no reconocido se vuelve a intentar si mejoran los lectores
        status(`Leyendo correos… ${++read}`);
      }
      page = list.nextPageToken || '';
      data.seen = [...seen]; save();
    } while (page);
    data.updated.gmail[emailAddress] = Date.now(); save();
    render();
    status(`Listo: ${added} movimientos nuevos.`);
  }

  // ---------- Estados de cuenta ----------
  async function pdfLines(file) {
    const pdfjs = await import('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs';
    const task = pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
    task.onPassword = async (give, reason) => {
      const pw = await ask(reason === 2 ? 'Clave incorrecta, intenta otra vez:' : 'El PDF tiene clave (no se guarda):', { yes: 'Abrir', no: 'Cancelar', password: true });
      if (pw === null) task.destroy(); else give(pw);
    };
    const pdf = await task.promise, lines = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      const rows = new Map();
      for (const it of items) {
        const y = Math.round(it.transform[5] / 3);
        if (!rows.has(y)) rows.set(y, []);
        rows.get(y).push(it);
      }
      [...rows.entries()].sort((a, b) => b[0] - a[0]).forEach(([, r]) =>
        lines.push(r.sort((a, b) => a.transform[4] - b.transform[4]).map(i => i.str).join(' ')));
    }
    return lines;
  }

  const askBank = () => ask('¿De qué banco es esta cartola?', { yes: 'Santander', no: 'BancoEstado' }).then(x => x === null ? null : x ? 'Santander' : 'BancoEstado');

  // Devuelve true si la cartola quedó guardada.
  async function importStatement(file) {
    let rows, bank = $('bank').value;
    if (/\.pdf$/i.test(file.name)) {
      const lines = await pdfLines(file);
      bank = bankOf(lines) || await askBank();
      if (!bank) return status('Importación cancelada.');
      rows = parseStatementLines(lines, bank);
      if (!rows.length && isEmptyStatement(lines)) {
        data.updated.statement[bank] = Date.now(); render();
        status('Esa cartola no trae movimientos en el período.');
        return await save() !== false;
      }
    }
    else {
      const buf = await file.arrayBuffer();
      const wb = /\.csv$/i.test(file.name) ? XLSX.read(new TextDecoder().decode(buf), { type: 'string', raw: true }) : XLSX.read(buf);
      rows = parseStatementRows(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, dateNF: 'dd/mm/yyyy' }), bank);
    }
    if (!rows.length) return status('No reconocí movimientos en ese archivo. Hay que ajustar el lector a su formato.');
    const total = rows.filter(r => r.type === 'gasto').reduce((s, r) => s + r.amount, 0);
    const sample = rows.slice(0, 6).map(r => `${r.date}  ${r.merchant.slice(0, 28)}  ${money(r.amount)}`).join('\n');
    if (!await ask(`${bank}: ${rows.length} filas, gastos por ${money(total)}. Compara con tu estado de cuenta.\n\n${sample}\n\n¿Importar?`)) return status('Importación cancelada.');
    const { added, matched } = undoable(`Cartola ${bank}`, () => {
      const r = mergeStatement(data.tx, rows);
      data.tx.push(...r.added);
      return r;
    });
    data.updated.statement[bank] = Date.now(); render();
    status(`Importados ${added.length}; ${matched} ya estaban por correo.`);
    return await save() !== false;
  }

  async function importPending() {
    const rows = parsePending($('pending').value, 'Santander');
    if (!rows.length) return status('No reconocí movimientos. Copia la lista completa, incluidos los días.');
    const spend = rows.filter(r => r.type === 'gasto');
    const total = spend.reduce((s, r) => s + r.amount, 0);
    if (!await ask(`${spend.length} gastos por facturar, ${money(total)}.\nReemplaza lo que habías pegado antes para esos días. ¿Agregar?`)) return;
    const { added, matched } = undoable('Por facturar Santander', () => mergePending(data.tx, rows));
    $('pending').value = ''; data.updated.pending = Date.now(); save(); render();
    status(`Lista al día: ${added} movimientos por facturar; ${matched} unidos con un correo o cartola.`);
  }

  // ---------- Vista ----------
  const TABS = { home: 'Resumen', moves: 'Movimientos', saving: 'Ahorro', settings: 'Ajustes' };
  const monthName = m => { const t = new Date(m + '-15T12:00').toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }).replace(' de ', ' '); return t[0].toUpperCase() + t.slice(1); };
  const dayName = d => { const t = new Date(d + 'T12:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' }); return t[0].toUpperCase() + t.slice(1); };
  // Nombre legible: el que elegiste, o el del banco sin el prefijo del medio de pago ni todo en mayúsculas.
  const pretty = name => data.settings.names[norm(name)] || tidy(name);
  function tidy(name) {
    const t = name.replace(/^(merpago|payu|dl|dein)\s*\*\s*/i, '').trim() || name;
    return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s.*\/-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : t[0].toUpperCase() + t.slice(1);
  }

  function show(tab) {
    document.querySelectorAll('[data-tab]').forEach(x => { x.hidden = x.dataset.tab !== tab; });
    const byMonth = ['home', 'moves'].includes(tab); // ahí el mes hace de título
    $('title').textContent = TABS[tab]; $('title').className = byMonth ? 'sr' : '';
    $('period').hidden = !byMonth;
    [...$('tabs').children].forEach(b => b.dataset.to === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    window.scrollTo(0, 0);
  }
  // Partes de una sección: Este mes, Historial y Próximos en Resumen; las de Ajustes.
  function pick(name) {
    const section = document.querySelector(`[data-pick="${name}"]`).closest('section');
    section.querySelectorAll('[data-pick]').forEach(b => b.setAttribute('aria-pressed', b.dataset.pick === name));
    if (section.dataset.tab === 'home') $('spent').classList.toggle('slim', name !== 'now'); // fuera de Este mes, solo el total
    section.querySelectorAll('[data-part]').forEach(x => { x.hidden = x.dataset.part !== name; });
  }
  function openCategory(cat) { onlyCat = cat; $('search').value = ''; render(); show('moves'); }

  const TOP = 5; // categorías a la vista antes de "Ver las…"
  let allCats = false;
  function render() {
    renderEye();
    const day = today(), thisMonth = day.slice(0, 7);
    const all = expand(data.tx).map(t => ({ t, cat: classify(t, data.settings) }));
    // Una cuota futura se avisa, pero no cuenta como gasto hasta su día.
    const counted = all.filter(x => !x.t.projected || x.t.date <= day);
    const months = [...new Set([...counted.map(x => x.t.date.slice(0, 7)), ...(data.tx.length ? [thisMonth] : [])])].sort().reverse();
    const current = $('month').value || months[0] || '';
    $('month').replaceChildren(...months.map(m => new Option(monthName(m), m)));
    $('month').value = months.includes(current) ? current : months[0] || '';
    const month = $('month').value, at = months.indexOf(month);
    for (const id of ['prev', 'monthBox', 'next']) $(id).hidden = !months.length;
    $('monthName').textContent = month && (month.startsWith(thisMonth.slice(0, 4)) ? monthName(month).split(' ')[0] : monthName(month));
    $('prev').disabled = at >= months.length - 1; $('next').disabled = at <= 0;
    const list = counted.filter(x => x.t.date.startsWith(month)).sort((a, b) => b.t.date.localeCompare(a.t.date));
    const spend = list.filter(x => x.cat !== INTERNAL);
    const total = spend.reduce((s, x) => s + x.t.amount, 0);
    $('total').textContent = money(total);
    document.querySelector('[data-pick=now]').textContent = !month || month === thisMonth ? 'Este mes' : $('monthName').textContent.split(' ')[0];
    const live = month === thisMonth, fixed = live ? fixedStatus(data.settings.fixed, spend.map(x => x.t), month) : [];
    const soon = all.filter(x => x.t.projected && x.t.date > day && x.cat !== INTERNAL);
    renderSaving(month, total, live && {
      pending: fixed.reduce((s, f) => s + f.left, 0) + soon.filter(x => x.t.date.startsWith(month)).reduce((s, x) => s + x.t.amount, 0),
      steady: spend.filter(x => x.t.installment || x.t.type === 'devolucion' || fixed.some(f => f.key === norm(x.t.merchant))).reduce((s, x) => s + x.t.amount, 0) });
    renderFixed(live, fixed, day);
    const ahead = outlook(all, data.settings.fixed, day, 6);
    renderComing(soon, ahead);
    renderSubs(live ? subscriptions(all, data.settings.fixed, day, data.settings.notSubs) : []);
    renderDuplicates();
    renderUpdated();
    $('undo').hidden = !data.undo;
    if (data.undo) $('undo').replaceChildren(el('span', 'Deshacer última carga'), el('small', `${data.undo.label}, ${when(data.undo.time)}`));
    const sums = {};
    spend.forEach(x => { sums[x.cat] = (sums[x.cat] || 0) + x.t.amount; });
    renderDonut(sums, total);
    renderHistory(counted, month, day, ahead);
    if (!$('history').children.length && !$('compare').children.length) $('history').append(el('p', 'Aquí verás tus meses cuando tengas más de uno.', 'empty'));
    if (!$('coming').children.length && !$('subs').children.length) $('coming').append(el('p', 'Aquí verás cuotas, gastos fijos y suscripciones por venir.', 'empty'));
    renderPace(counted, month, day, total);
    const max = Math.max(1, ...Object.values(sums));
    const { budgets, limit: cap } = data.settings, alerts = budgetAlerts(sums, budgets);
    const over = alerts.filter(a => a.over).length, many = (n, one, more) => n === 1 ? one : more;
    $('limitLine').className = cap && total > cap ? 'late' : '';
    $('limitLine').textContent = !cap || !month ? '' : veil ? `${share(total, cap)} de tu límite` : total > cap ? `${money(total - cap)} sobre tu límite` : `Quedan ${money(cap - total)} de tu límite`;
    const tile = (id, n, text) => { $(id).hidden = !n; $(id).replaceChildren(el('b', n), el('span', text)); };
    tile('overs', over || alerts.length, over ? many(over, 'categoría sobre su límite', 'categorías sobre su límite') : many(alerts.length, 'categoría cerca de su límite', 'categorías cerca de su límite'));
    const unsure = list.filter(x => x.cat === UNCONFIRMED).length;
    if (!unsure && onlyCat === UNCONFIRMED) onlyCat = null;
    tile('confirm', unsure, many(unsure, 'gasto por confirmar', 'gastos por confirmar'));
    // Con límite, la barra muestra cuánto llevas de él; sin límite, compara con la categoría mayor.
    const sorted = Object.entries(sums).sort((a, b) => b[1] - a[1]), few = sorted.length <= TOP;
    $('allCats').hidden = few; $('allCats').textContent = allCats ? 'Ver menos' : `Ver las ${sorted.length}`;
    $('donut').hidden = !allCats && !few;
    $('bars').replaceChildren(...sorted.slice(0, allCats ? undefined : TOP).map(([cat, v]) => {
      const limit = budgets[cat], past = limit && v > limit;
      const li = el('li'), row = el('button', '', 'item' + (past ? ' over' : '')), info = el('div'), line = el('span', '', 'line'), track = el('span', '', 'track'), fill = el('i');
      fill.style.width = Math.max(0, Math.min(100, v / (limit || max) * 100)) + '%'; track.style.display = 'block'; track.append(fill);
      line.append(el('strong', cat), el('b', veil ? share(v, total) : money(v)));
      const text = v <= 0 ? 'Te devolvieron lo gastado o más' : !limit ? (total > 0 ? `${share(v, total)} del total` : '') : veil ? `${share(v, limit)} de tu límite` : past ? `${money(v - limit)} sobre tu límite` : `Quedan ${money(limit - v)} de ${money(limit)}`;
      info.append(line, track, el('small', text, past ? 'late' : ''));
      row.append(catIcon(cat), info); row.onclick = () => openCategory(cat);
      li.append(row);
      return li;
    }));
    if (!spend.length) $('bars').append(el('li', data.tx.length ? 'Aún no hay gastos este mes.' : 'Aún no hay gastos. Carga tus datos en Ajustes.', 'empty'));
    renderList(list);
    renderAccounts(counted, day);
  }

  // ---------- Gráficos y proyecciones ----------
  const short = m => new Date(m + '-15T12:00').toLocaleDateString('es-CL', { month: 'short' }).replace('.', '');
  const compact = n => (n / 1e6).toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); // en millones, corto para que quepan 8 meses
  const sum = xs => xs.reduce((s, x) => s + x.t.amount, 0);

  // Lo gastado día a día, junto al mes anterior y al límite. Al pasar el dedo se lee cada día.
  function renderPace(counted, month, day, total) {
    $('pace').replaceChildren();
    if (!month || !counted.some(x => x.cat !== INTERNAL && x.t.date.startsWith(month))) return;
    const size = m => new Date(m.slice(0, 4), m.slice(5), 0).getDate(), first = data.tx.map(t => t.date).sort()[0];
    const run = (m, days) => {
      const by = Array(days).fill(0);
      counted.forEach(x => { if (x.cat !== INTERNAL && x.t.date.startsWith(m) && x.t.date.slice(8) <= days) by[x.t.date.slice(8) - 1] += x.t.amount; });
      let acc = 0;
      return by.map(v => acc += v);
    };
    const prev = addMonths(month + '-01', -1).slice(0, 7), whole = prev > first.slice(0, 7) || (prev === first.slice(0, 7) && Number(first.slice(8)) <= 3); // un mes a medias no sirve para comparar
    const now = run(month, month === day.slice(0, 7) ? Number(day.slice(8)) : size(month)), before = whole ? run(prev, size(prev)) : [], cap = data.settings.limit;
    const last = Math.max(size(month), before.length), max = Math.max(1, cap, ...now, ...before) * 1.06, NS = 'http://www.w3.org/2000/svg';
    const x = i => i / (last - 1) * 100, y = v => 100 - Math.max(0, v) / max * 100, path = a => a.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)} ${y(v).toFixed(2)}`).join('');
    const plot = el('div', '', 'plot'), chart = document.createElementNS(NS, 'svg'), dot = el('i', '', 'point'), guide = el('i', '', 'guide'), axis = el('p', '', 'axis'), legend = el('p', '', 'keys');
    const draw = (d, cls) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('class', cls); chart.append(p); };
    chart.setAttribute('viewBox', '0 0 100 100'); chart.setAttribute('preserveAspectRatio', 'none'); chart.setAttribute('aria-hidden', 'true');
    draw(`${path(now)}L${x(now.length - 1)} 100L0 100Z`, 'area');
    if (before.length) draw(path(before), 'before');
    draw(path(now), 'now');
    plot.append(chart);
    if (cap) { const line = el('span', veil ? 'Límite' : `Límite ${money(cap)}`, 'limit'); line.style.top = y(cap) + '%'; plot.append(line); }
    plot.append(guide, dot);
    const name = m => monthName(m).split(' ')[0], value = n => veil ? share(n, cap || total) : money(n);
    const at = i => { // sin día elegido queda en el último
      const d = i ?? now.length - 1, own = Math.min(d, now.length - 1);
      dot.style.left = guide.style.left = x(own) + '%'; dot.style.top = y(now[own]) + '%'; guide.hidden = i === undefined;
      const key = (m, n, cls) => { const k = el('span', i === undefined ? name(m) : `${own + 1} ${short(m)} `, cls); if (i !== undefined) k.append(el('b', value(n))); return k; };
      legend.replaceChildren(key(month, now[own], 'k1'), ...(before.length ? [key(prev, before[Math.min(own, before.length - 1)], 'k2')] : []));
    };
    const move = e => { const r = plot.getBoundingClientRect(); at(Math.max(0, Math.min(now.length - 1, Math.round((e.clientX - r.left) / r.width * (last - 1))))); };
    plot.onpointerdown = plot.onpointermove = move; plot.onpointerleave = plot.onpointercancel = () => at();
    plot.setAttribute('role', 'img'); plot.setAttribute('aria-label', `Gasto acumulado de ${name(month).toLowerCase()}: ${value(total)} al día ${now.length}${before.length ? `; en ${name(prev).toLowerCase()} ibas en ${value(before[Math.min(now.length, before.length) - 1])}` : ''}.`);
    axis.append(el('span', '1'), el('span', '15'), el('span', last)); axis.children[1].style.left = x(14) + '%';
    at(); $('pace').append(plot, axis, legend);
  }

  // Las 5 categorías mayores y el resto junto; el detalle completo está en la lista de abajo.
  function renderDonut(sums, total) {
    const sorted = Object.entries(sums).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    if (sorted.length < 2) return $('donut').replaceChildren();
    const head = sorted.length > 6 ? sorted.slice(0, 5) : sorted, rest = sorted.slice(head.length);
    const parts = head.map(([cat, v]) => ({ name: cat, v, color: (Icons.categories[cat] || Icons.categories.Otros)[0], cat }));
    if (rest.length) parts.push({ name: `Otras ${rest.length}`, v: rest.reduce((s, x) => s + x[1], 0), color: '#8f979f' });
    const NS = 'http://www.w3.org/2000/svg', chart = document.createElementNS(NS, 'svg'), ring = el('div', '', 'ring'), legend = el('ul');
    chart.setAttribute('viewBox', '-50 -50 100 100'); chart.setAttribute('aria-hidden', 'true');
    const whole = parts.reduce((s, p) => s + p.v, 0);
    let from = 0;
    for (const p of parts) {
      const to = from + p.v / whole * 2 * Math.PI, path = document.createElementNS(NS, 'path'), title = document.createElementNS(NS, 'title');
      const at = (a, r) => `${(r * Math.sin(a)).toFixed(3)} ${(-r * Math.cos(a)).toFixed(3)}`;
      const gap = r => Math.min(0.8 / r, (to - from) / 3), big = r => to - from - 2 * gap(r) > Math.PI ? 1 : 0; // separación pareja entre porciones
      path.setAttribute('d', `M${at(from + gap(49), 49)}A49 49 0 ${big(49)} 1 ${at(to - gap(49), 49)}L${at(to - gap(33), 33)}A33 33 0 ${big(33)} 0 ${at(from + gap(33), 33)}Z`);
      path.setAttribute('fill', p.color);
      title.textContent = `${p.name}: ${veil ? share(p.v, whole) : money(p.v)}`; path.append(title);
      if (p.cat) { path.style.cursor = 'pointer'; path.onclick = () => openCategory(p.cat); }
      chart.append(path);
      from = to;
      const li = el('li'), row = el('button'), dot = el('span', '', 'dot'), pct = p.v / whole * 100;
      dot.style.background = p.color; row.disabled = !p.cat; row.onclick = () => openCategory(p.cat);
      row.append(dot, el('span', p.name), el('b', pct < 1 ? '<1%' : Math.round(pct) + '%')); li.append(row); legend.append(li);
    }
    ring.append(chart, el('p', money(total)));
    $('donut').replaceChildren(ring, legend);
  }

  // Partes de un mes futuro: [clase de color, nombre, monto].
  const parts = a => [['basic', 'Básicos', a.basic], ['quota', 'Cuotas', a.quotas], ['fixed', 'Fijos', a.fixed]].filter(p => p[2] > 0);
  const detail = (a, by) => parts(a).map(p => `${p[1]} ${veil ? share(p[2], a.total) : money(p[2])}`).join(by);

  // Gasto por mes, los 3 meses que vienen y diferencia con el mes anterior.
  function renderHistory(counted, month, day, ahead) {
    const spend = counted.filter(x => x.cat !== INTERNAL), thisMonth = day.slice(0, 7);
    $('history').replaceChildren(); $('compare').replaceChildren();
    if (!spend.length) return;
    const first = data.tx.map(t => t.date).sort()[0], partial = Number(first.slice(8)) > 3 ? first.slice(0, 7) : '';
    const of = m => spend.filter(x => x.t.date.startsWith(m));
    const near = (m, n) => addMonths(m + '-01', n).slice(0, 7);
    // Lo que viene solo se muestra junto al mes en curso; al mirar meses antiguos quedan 6 meses de historia.
    const next = near(thisMonth, -4) <= month ? ahead.months.slice(0, 3).filter(a => a.total > 0) : [];
    let end = thisMonth;
    while (near(end, -5) > month) end = near(end, -1);
    const months = [5, 4, 3, 2, 1, 0].slice(next.length ? 1 : 0).map(n => near(end, -n)).filter(m => m >= first.slice(0, 7));
    if (months.length + next.length > 1) {
      const totals = months.map(m => sum(of(m))), cap = data.settings.limit, max = Math.max(1, cap, ...totals, ...next.map(a => a.total)), card = el('div'), columns = el('div', '', 'columns');
      const tag = n => veil ? share(n, cap || max) : compact(n);
      months.forEach((m, i) => {
        const b = el('button', '', m === partial ? 'partial' : ''), plot = el('span', '', 'plot'), bar = el('i');
        bar.style.height = Math.max(0, totals[i]) / max * 100 + 'px';
        plot.append(el('span', tag(totals[i])), bar); b.append(plot, el('small', short(m)));
        b.setAttribute('aria-label', `${monthName(m)}: ${veil ? tag(totals[i]) : money(totals[i])}`); b.title = `${monthName(m)}: ${veil ? tag(totals[i]) : money(totals[i])}`;
        b.setAttribute('aria-pressed', m === month);
        b.onclick = () => { $('month').value = m; render(); };
        columns.append(b);
      });
      for (const a of next) {
        const b = el('button', '', 'next'), plot = el('span', '', 'plot'), stack = el('span', '', 'pile');
        const text = `${monthName(a.month)}, por venir: ${veil ? tag(a.total) : money(a.total)}. ${detail(a, ', ')}`;
        stack.append(...parts(a).map(([kind, , v]) => { const bar = el('i', '', kind); bar.style.height = v / max * 100 + 'px'; return bar; }));
        plot.append(el('span', tag(a.total)), stack); b.append(plot, el('small', short(a.month)));
        b.setAttribute('aria-label', text); b.title = text;
        b.onclick = () => pick('next');
        columns.append(b);
      }
      if (cap) {
        const line = el('div', '', 'cap');
        line.style.bottom = `calc(var(--base) + ${cap / max * 100}px)`; columns.append(line);
      }
      card.append(columns); $('history').append(el('h2', next.length ? 'Gasto por mes y lo que viene' : 'Gasto por mes'), card);
      if (next.length) {
        const legend = el('ul', '', 'legend'), seen = new Map(next.flatMap(parts).map(p => [p[0], p[1]]));
        legend.append(...['fixed', 'quota', 'basic'].filter(k => seen.has(k)).map(k => { const li = el('li'); li.append(el('span', '', 'dot ' + k), el('span', seen.get(k))); return li; }));
        card.append(legend);
      }
      const notes = [veil ? (cap ? 'En porcentaje de tu límite mensual.' : 'En porcentaje del mes más alto.') : 'En millones de pesos.', cap && `Línea punteada: tu límite${veil ? '' : ` de ${money(cap)}`}.`, months.includes(partial) && `${monthName(partial)} está incompleto: tiene datos desde el día ${Number(first.slice(8))}.`,
        months.includes(thisMonth) && `${monthName(thisMonth)} sigue en curso.`].filter(Boolean);
      if (notes.length) $('history').append(el('p', notes.join(' '), 'note'));
    }
    const prev = near(month, -1);
    if (prev < first.slice(0, 7) || prev === partial || !of(prev).length) return; // con un mes a medias la comparación engaña
    const until = month === thisMonth ? day.slice(8) : '31';
    const sums = m => of(m).filter(x => x.t.date.slice(8) <= until).reduce((s, x) => { s[x.cat] = (s[x.cat] || 0) + x.t.amount; return s; }, {});
    const now = sums(month), before = sums(prev), total = s => Object.values(s).reduce((a, b) => a + b, 0), diff = total(now) - total(before);
    const word = (n, was) => veil ? (was > 0 ? `${share(Math.abs(n), was)} ` : '') + (n > 0 ? 'más' : 'menos') : n > 0 ? `${money(n)} más` : `${money(-n)} menos`, card = el('ul', '', 'card');
    card.append(...compareSums(now, before).slice(0, 4).map(({ cat, diff }) => {
      const li = el('li', '', 'item'), info = el('div');
      info.append(el('strong', cat)); li.append(catIcon(cat), info, el('b', word(diff, before[cat])));
      return li;
    }));
    const name = monthName(prev).split(' ')[0].toLowerCase();
    $('compare').append(el('h2', `Frente a ${name}`), card,
      el('p', `En total, ${diff ? word(diff, total(before)) : 'lo mismo'}${until === '31' ? '' : `, comparando hasta el día ${Number(until)} de cada mes`}.`, 'note'));
  }

  function renderFixed(live, fixed, day) {
    $('fixed').replaceChildren();
    if (!live) return;
    $('fixed').append(el('h2', 'Gastos fijos'));
    if (!fixed.length) return $('fixed').append(el('p', 'Para apartar el arriendo u otro pago mensual, toca ese gasto en Movimientos y elige Agregar a gastos fijos.', 'note'));
    const card = el('ul', '', 'card');
    card.append(...fixed.map(f => {
      const li = el('li'), row = el('button', '', 'item'), info = el('div'), late = f.left && f.date < day;
      const state = f.left ? `${late ? 'Venció' : 'Vence'} el ${Number(f.date.slice(8))}${f.paid ? ` · pagaste ${veil ? share(f.paid, f.amount) : money(f.paid)}` : ''}` : 'Pagado';
      info.append(el('strong', f.name), el('small', state, late ? 'late' : ''));
      row.append(catIcon(data.settings.learned[f.key] || classify({ merchant: f.key }, data.settings)), info, el('b', money(f.left || f.amount)));
      row.onclick = run(() => editFixed(f.key, f.name));
      li.append(row);
      return li;
    }));
    $('fixed').append(card);
  }

  const opened = {}; // meses que abriste o cerraste
  // Los próximos 3 meses, y más si quedan cuotas: qué hay que pagar en cada uno.
  function renderComing(soon, { months, base }) {
    $('coming').replaceChildren();
    const last = months.findLastIndex(a => a.items.length), list = months.slice(0, Math.max(3, last + 1)).filter(a => a.total > 0);
    if (!list.length) return;
    const card = el('ul', '', 'card');
    card.append(...list.map((a, i) => {
      const li = el('li'), box = el('details'), head = el('summary'), line = el('span', '', 'line'), mix = el('span', '', 'mix'), rows = el('ul');
      const name = el('strong', monthName(a.month)); name.append(svg(Icons.ui.down));
      line.append(name, el('b', money(a.total)));
      const row = (cls, name, v) => { const r = el('li', '', cls ? '' : 'sub'); if (cls) r.append(el('span', '', 'dot ' + cls)); r.append(el('span', name), el('span', veil ? share(v, a.total) : money(v))); return r; };
      for (const [kind, name, v] of parts(a).reverse()) {
        const bit = el('i', '', kind); bit.style.flexGrow = v; mix.append(bit);
        rows.append(row(kind, name, v));
        if (kind === 'quota') rows.append(...[...a.items].sort((x, y) => y.t.amount - x.t.amount).map(x => row('', `${pretty(x.t.merchant)} ${cuota(x.t)}`, x.t.amount)));
      }
      head.append(line, mix); box.append(head, rows); box.open = opened[a.month] ?? !i;
      box.ontoggle = () => { opened[a.month] = box.open; };
      li.append(box);
      return li;
    }));
    const notes = [months[0].basic && `Básicos es el promedio de ${base.map(short).join(', ')} en ${BASICS.join(', ').toLowerCase()} y vuelos, sin repetir las cuotas de vuelos que ya vienen.`,
      'No incluye comidas, compras ni otros gastos.', !veil && soon.length && `Cuotas pendientes en total: ${money(sum(soon))}.`].filter(Boolean);
    $('coming').append(el('h2', 'Próximos meses'), card, el('p', notes.join(' '), 'note'));
  }

  // Suscripciones: al tocar una se ven sus cobros o se descarta.
  function renderSubs(list) {
    $('subs').replaceChildren();
    if (!list.length) return;
    const card = el('ul', '', 'card'), total = list.reduce((s, x) => s + x.amount, 0);
    card.append(...list.map(x => {
      const li = el('li'), row = el('button', '', 'item'), info = el('div');
      info.append(el('strong', pretty(x.merchant)), el('small', `${x.monthly ? 'Se cobra cada mes' : 'Posible suscripción'} · último: ${Number(x.date.slice(8))} ${short(x.date.slice(0, 7))}`));
      row.append(info, el('b', money(x.amount)));
      row.onclick = run(async () => {
        const keep = await ask(`${pretty(x.merchant)}${veil ? '' : `: ${money(x.amount)} al mes son ${money(x.amount * 12)} al año`}.\n¿Es una suscripción?`, { yes: 'Ver cobros', no: 'No es' });
        if (keep) { onlyCat = null; $('search').value = pretty(x.merchant); render(); show('moves'); }
        else if (keep === false) { data.settings.notSubs.push(x.key); render(); status('Ya no aparecerá en suscripciones.'); await save(); }
      });
      li.append(row);
      return li;
    }));
    $('subs').append(el('h2', 'Suscripciones'), card, ...(veil ? [] : [el('p', `Cerca de ${money(total)} al mes, ${money(total * 12)} al año.`, 'note')]));
  }

  // ---------- Ahorro ----------
  function renderAccounts(counted, day) {
    const { accounts, monthly, funds, incomes } = data.settings, month = day.slice(0, 7), total = accounts.reduce((s, a) => s + a.amount, 0);
    $('savedTotal').textContent = money(total);
    // Meses completos con ingreso anotado: sirven para el promedio; el mes en curso y el primero a medias, no.
    const first = data.tx.map(t => t.date).sort()[0] || day, whole = m => m < month && (m > first.slice(0, 7) || Number(first.slice(8)) <= 3);
    const last6 = [5, 4, 3, 2, 1, 0].map(n => addMonths(month + '-01', -n).slice(0, 7)).filter(m => m >= first.slice(0, 7));
    const rows = balances(counted, incomes, last6), full = rows.filter(b => whole(b.month)), avg = key => Math.round(full.reduce((s, b) => s + b[key], 0) / full.length);
    const change = savingsChange(accounts, month), info = [];
    if (change !== null) info.push(change ? `${change > 0 ? '+' : ''}${veil ? share(change, total - change) : money(change)} desde tu saldo del mes anterior.` : 'Igual que el mes anterior.');
    if (total && full.length && avg('spent') > 0) { const n = Math.floor(total / avg('spent')); info.push(n ? `Alcanza para ${n} ${n === 1 ? 'mes' : 'meses'} de tus gastos.` : 'Alcanza para menos de un mes de tus gastos.'); }
    $('savedInfo').textContent = info.join(' ') || 'Agrega lo que tienes en cuentas e inversiones.';

    $('accounts').replaceChildren(...[...accounts].sort((a, b) => b.amount - a.amount).map(a => {
      const li = el('li'), row = el('button'), box = el('div'), old = (new Date(day) - new Date(a.date)) / 864e5 > 31;
      const date = `${Number(a.date.slice(8))} ${short(a.date.slice(0, 7))}`, part = share(a.amount, total);
      row.style.background = `var(--c${accounts.indexOf(a) % 5 + 1})`; // el color sigue a la cuenta, no a su lugar
      box.append(el('strong', a.name), el('small', [!veil && total > 0 && part, old ? `actualizar (${date})` : `al ${date}`].filter(Boolean).join(' · ')));
      row.append(box, el('b', veil ? part : money(a.amount))); row.onclick = run(() => editAccount(a)); li.append(row);
      return li;
    }));
    if (!accounts.length) $('accounts').append(el('li', 'Aún no agregas ninguna.', 'empty'));

    // Meta mensual: cómo va el mes y cuántas veces se cumplió antes.
    fill($('monthly'), monthly);
    const live = rows.find(b => b.month === month), met = full.filter(b => b.left >= monthly).length, goalText = [];
    if (monthly && live && veil) goalText.push(live.left >= monthly ? 'Este mes vas cumpliendo.' : `Este mes llevas ${share(Math.max(0, live.left), monthly)} de tu meta.`);
    else if (monthly && live) goalText.push(live.left >= monthly ? `Este mes te quedan ${money(live.left)}: vas cumpliendo.` : `Este mes te quedan ${money(live.left)}: ${money(monthly - live.left)} menos que tu meta.`,
      live.income > monthly ? `Para lograrla, gasta hasta ${money(live.income - monthly)} en el mes.` : 'Tu ingreso del mes no alcanza para esta meta.');
    if (monthly && full.length) goalText.push(`La cumpliste en ${met} de ${full.length} meses anteriores.`);
    $('monthlyNote').textContent = goalText.join(' ') || (monthly ? 'Anota tus ingresos del mes en Resumen para ver si la cumples.' : 'Cuánto quieres que te quede cada mes.');

    // Fondos: plata del ahorro reservada para un gasto grande.
    const plans = funds.map(f => ({ f, plan: goalPlan(f, f.saved || 0, day) })).sort((a, b) => a.f.date.localeCompare(b.f.date));
    $('funds').replaceChildren(...plans.map(({ f, plan: { left, perMonth, late, months } }) => {
      const li = el('li'), box = el('button', '', 'goal'), track = el('span', '', 'track'), level = el('i'), head = el('span', '', 'line'), until = monthName(f.date.slice(0, 7)).toLowerCase();
      level.style.width = Math.min(100, (f.saved || 0) / f.amount * 100) + '%'; track.append(level);
      head.append(el('strong', f.name), el('b', veil ? share(f.saved || 0, f.amount) : `${money(f.saved || 0)} de ${money(f.amount)}`));
      box.append(head, track, el('small', !left ? `Listo para ${until}.` : late ? `Faltó ${veil ? share(left, f.amount) : money(left)}. Toca para cambiar la fecha.` : `Aparta ${veil ? share(perMonth, f.amount) : money(perMonth)}${months > 1 ? ' al mes' : ''} hasta ${until}.`));
      box.onclick = run(() => editFund(f)); li.append(box);
      return li;
    }));
    if (!funds.length) $('funds').append(el('li', 'Aún no tienes fondos.', 'empty'));
    const set = plans.reduce((s, x) => s + (x.plan.late ? 0 : x.plan.perMonth), 0);
    $('fundsNote').textContent = set && !veil ? `En total, aparta ${money(set)} al mes. Es parte de tu ahorro, no un gasto.` : 'Para gastos grandes, como un viaje: junta un poco cada mes. Es parte de tu ahorro total.';

    $('balance').replaceChildren(el('h2', 'Lo que te queda cada mes'));
    if (!rows.length) return $('balance').append(el('p', 'Anota tus ingresos del mes en Resumen para ver si ahorras o quedas en negativo.', 'note'));
    const up = Math.max(0, monthly, ...rows.map(b => b.left)), down = Math.max(0, ...rows.map(b => -b.left)), scale = 100 / Math.max(1, up + down);
    const chart = el('div'), columns = el('div', '', 'columns balance');
    columns.append(...rows.map(({ month: m, income, spent, left }) => {
      const b = el('button'), top = el('span', '', 'up'), low = el('span', '', 'down'), bar = el('i', '', left < 0 ? 'minus' : 'plus'), label = el('span', veil ? share(left, income) : Math.round(left / 1000).toLocaleString('es-CL'));
      top.style.height = up * scale + 20 + 'px'; low.style.height = down * scale + (down ? 20 : 0) + 'px'; bar.style.height = Math.abs(left) * scale + 'px';
      if (left < 0) low.append(bar, label); else top.append(label, bar);
      b.title = veil ? `${monthName(m)}: ${left < 0 ? 'faltó' : 'quedó'} ${share(Math.abs(left), income)} del ingreso` : `${monthName(m)}: ingreso ${money(income)}, gasto ${money(spent)}, ${left < 0 ? 'faltaron' : 'quedaron'} ${money(Math.abs(left))}`; b.setAttribute('aria-label', b.title);
      b.append(top, low, el('small', short(m))); b.onclick = () => { $('month').value = m; render(); pick('now'); show('home'); };
      return b;
    }));
    if (monthly) {
      const line = el('div', '', 'cap goalLine');
      line.style.bottom = `calc(var(--base) + ${(down ? down * scale + 20 : 0) + monthly * scale}px)`; columns.append(line);
    }
    chart.append(columns);
    const notes = [veil ? 'Lo que queda, en porcentaje de tu ingreso.' : 'Ingreso menos gasto, en miles de pesos.', monthly && `Línea punteada: tu meta${veil ? '' : ` de ${money(monthly)}`}.`, !veil && full.length && `Promedio de ${full.map(b => short(b.month)).join(', ')}: ${money(avg('left'))}.`,
      rows.some(b => b.month === month) && `${monthName(month)} sigue en curso.`].filter(Boolean);
    $('balance').append(chart, el('p', notes.join(' '), 'note'));
  }

  async function editAccount(a) {
    const v = await form(a ? a.name : 'Agregar ahorro', { name: { label: 'Nombre', value: a?.name, placeholder: 'Ej.: fondo mutuo' }, amount: { label: 'Saldo en pesos', numeric: true, value: a?.amount.toLocaleString('es-CL') },
      date: { label: 'Fecha del saldo', type: 'date', value: today(), max: today() }, kind: { label: 'Valor', options: ['Fijo', 'Variable'], value: a?.variable ? 'Variable' : 'Fijo' } }, { remove: a && 'Eliminar' });
    if (!v) return;
    const list = data.settings.accounts;
    if (v === 'quitar') {
      if (!await ask(`¿Eliminar ${a.name} de tu ahorro?`, { yes: 'Eliminar', no: 'Cancelar' })) return;
      data.settings.accounts = list.filter(x => x.id !== a.id);
    } else {
      const history = { ...a?.history, [v.date.slice(0, 7)]: v.amount }, last = Object.keys(history).sort().pop(), older = last > v.date.slice(0, 7);
      // Un saldo de un mes anterior completa la historia sin pisar el actual.
      const next = { id: a?.id || crypto.randomUUID(), name: v.name, amount: history[last], date: older ? a.date : v.date, variable: v.kind === 'Variable', history };
      if (a) data.settings.accounts = list.map(x => x.id === a.id ? next : x); else list.push(next);
    }
    render(); status('Ahorro actualizado.'); await save();
  }

  async function editFund(f) {
    const v = await form(f ? f.name : 'Agregar fondo', { name: { label: 'Nombre', value: f?.name, placeholder: 'Ej.: vacaciones' }, amount: { label: 'Cuánto necesitas', numeric: true, value: f?.amount.toLocaleString('es-CL') },
      saved: { label: 'Ya aparté', numeric: true, optional: true, placeholder: '0', value: f?.saved ? f.saved.toLocaleString('es-CL') : '' }, date: { label: 'Para cuándo', type: 'date', value: f?.date } }, { remove: f && 'Eliminar fondo' });
    if (!v) return;
    const list = data.settings.funds;
    if (v === 'quitar') data.settings.funds = list.filter(x => x.id !== f.id);
    else if (f) data.settings.funds = list.map(x => x.id === f.id ? { ...v, id: f.id } : x);
    else list.push({ ...v, id: crypto.randomUUID() });
    render(); status(v === 'quitar' ? 'Fondo eliminado.' : 'Fondo guardado.'); await save();
  }

  // ---------- Formularios ----------
  // Devuelve los valores, 'quitar' o null si se cancela.
  function form(title, fields, { yes = 'Guardar', remove, hint } = {}) {
    if (veil && Object.values(fields).some(f => f.numeric && !f.max && f.value)) { status('Para editar, muestra los montos con el ojo de Resumen o Ahorro.'); return Promise.resolve(null); }
    return new Promise(done => {
      const box = el('dialog', '', 'sheet'), top = el('div', '', 'top'), cancel = el('button', 'Cancelar'), ok = el('button', yes, 'main'), card = el('div', '', 'card'), error = el('p', '', 'note late');
      const end = value => { box.close(); box.remove(); done(value); };
      const inputs = {};
      card.append(...Object.entries(fields).map(([key, f]) => {
        const row = el('label', f.label, 'row'), input = inputs[key] = el(f.options ? 'select' : 'input');
        if (f.options) input.append(...f.options.map(o => new Option(o, o))); else input.type = f.type || 'text';
        if (f.numeric) input.inputMode = 'numeric';
        if (f.max) input.max = f.max;
        if (f.placeholder) input.placeholder = f.placeholder;
        input.value = f.value ?? ''; input.oninput = () => { error.textContent = ''; }; row.append(input);
        return row;
      }));
      ok.onclick = () => {
        const out = {};
        for (const [key, f] of Object.entries(fields)) {
          out[key] = f.numeric ? digits(inputs[key].value) : inputs[key].value.trim();
          if ((!out[key] && !f.optional) || (f.max && out[key] > f.max)) { error.textContent = `Revisa: ${f.label.toLowerCase()}.`; return inputs[key].focus(); }
        }
        end(out);
      };
      cancel.onclick = () => end(null); box.oncancel = () => end(null);
      top.append(el('h3', title), cancel); box.append(top, card, ...(hint ? [el('p', hint, 'note')] : []), error, ok);
      if (remove) { const b = el('button', remove, 'row danger'); b.onclick = () => end('quitar'); box.append(b); }
      document.body.append(box); box.showModal(); cancel.focus();
    });
  }

  // Dinero que te devuelven (un amigo, el seguro): movimiento con monto negativo.
  const REFUND = 'Devolución';
  async function addManual() {
    const v = await form('Agregar movimiento', { kind: { label: 'Tipo', options: ['Gasto', REFUND], value: 'Gasto' }, amount: { label: 'Monto', numeric: true, placeholder: '$0' }, merchant: { label: 'Comercio o persona', placeholder: 'Ej.: feria' },
      date: { label: 'Fecha', type: 'date', value: today(), max: today() }, category: { label: 'Categoría', options: [...CATEGORIES, UNCONFIRMED], value: UNCONFIRMED }, note: { label: 'Comentario', optional: true, placeholder: 'Opcional' } }, { yes: 'Agregar' });
    if (!v) return;
    const { kind, category, note, ...t } = v, refund = kind === REFUND;
    if (refund) t.amount = -t.amount; // resta del gasto de su categoría
    data.tx.push({ id: 'man:' + crypto.randomUUID(), origin: 'a mano', type: refund ? 'devolucion' : 'gasto', method: refund ? REFUND : 'Efectivo', ...t, ...(category !== UNCONFIRMED && { category }), ...(note && { note }) });
    $('month').add(new Option(monthName(t.date.slice(0, 7)), t.date.slice(0, 7))); $('month').value = t.date.slice(0, 7);
    render(); status(refund ? 'Devolución agregada.' : 'Gasto agregado.'); await save();
  }

  async function editFixed(key, name, amount, day) {
    const { fixed } = data.settings, old = fixed.find(f => f.key === key);
    const v = await form(old ? 'Editar gasto fijo' : 'Nuevo gasto fijo', { name: { label: 'Nombre', value: old?.name || name },
      amount: { label: 'Monto mensual', numeric: true, value: (old?.amount || amount).toLocaleString('es-CL') }, day: { label: 'Día de pago', numeric: true, max: 31, value: old?.day || day } }, { remove: old && 'Quitar de gastos fijos' });
    if (!v) return;
    data.settings.fixed = [...fixed.filter(f => f.key !== key), ...(v === 'quitar' ? [] : [{ key, ...v }])];
    render(); status(v === 'quitar' ? 'Gasto fijo quitado.' : 'Gasto fijo guardado.'); await save();
  }

  function downloadExcel() {
    const day = today(), rows = expand(data.tx).filter(t => !t.projected || t.date <= day).sort((a, b) => b.date.localeCompare(a.date));
    if (!rows.length) return status('Aún no hay movimientos.');
    const sheet = XLSX.utils.aoa_to_sheet([['Fecha', 'Comercio', 'Categoría', 'Monto', 'Medio', 'Cuota', 'Comentario', 'Origen'],
      ...rows.map(t => [{ t: 'n', v: Date.parse(t.date) / 864e5 + 25569, z: 'dd-mm-yyyy' }, pretty(t.merchant), classify(t, data.settings), { t: 'n', v: t.amount, z: '#,##0' }, t.method, cuota(t), t.note || '', t.projected ? 'cuota estimada' : t.origin])]);
    sheet['!cols'] = [12, 32, 22, 12, 16, 8, 30, 18].map(wch => ({ wch }));
    sheet['!autofilter'] = { ref: `A1:H${rows.length + 1}` };
    const book = XLSX.utils.book_new(), a = el('a');
    XLSX.utils.book_append_sheet(book, sheet, 'Movimientos');
    a.href = URL.createObjectURL(new Blob([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = 'mis-gastos.xlsx'; a.click();
  }

  const cuota = t => t.installment ? t.installment.split('/').map(Number).join('/') : '';
  const flags = t => [t.method, t.installment && 'cuota ' + cuota(t), t.projected && 'estimada',
    t.origin === 'por facturar' || t.pendingWith ? 'por facturar' : t.card && t.origin === 'correo' && t.type === 'gasto' && !t.matchedWith && 'aún no está en una cartola',
    t.review && 'revisar'].filter(Boolean).join(' · ');

  function renderList(list) {
    const words = norm($('search').value);
    const found = list.filter(x => (!onlyCat || x.cat === onlyCat) && (!words || norm(`${x.t.merchant} ${pretty(x.t.merchant)} ${x.cat} ${x.t.note || ''}`).includes(words)));
    $('chip').hidden = !onlyCat; $('chip').textContent = `${onlyCat}  ✕`; $('chip').setAttribute('aria-label', `Quitar filtro ${onlyCat}`);
    const days = [...new Set(found.map(x => x.t.date))];
    $('list').replaceChildren(...days.flatMap(day => {
      const items = found.filter(x => x.t.date === day), head = el('h3', '', 'day'), group = el('ul', '', 'card');
      head.append(el('span', dayName(day)), el('span', money(items.filter(x => x.cat !== INTERNAL).reduce((s, x) => s + x.t.amount, 0))));
      group.append(...items.map(({ t, cat }) => {
        const li = el('li'), row = el('button', '', 'item' + (cat === INTERNAL ? ' internal' : '')), info = el('div');
        info.append(el('strong', pretty(t.merchant)), el('small', [t.note, cat, t.method, t.installment && 'cuota ' + cuota(t), t.review && 'revisar'].filter(Boolean).join(' · ')));
        row.append(catIcon(cat), info, el('b', money(t.amount)));
        row.onclick = () => openMove(t.src || t, cat);
        li.append(row);
        return li;
      }));
      return [head, group];
    }));
    if (!found.length) $('list').append(el('p', 'No hay movimientos que mostrar.', 'empty'));
  }

  // Detalle de un movimiento y cambio de categoría.
  function openMove(t, cat) {
    const box = el('dialog', '', 'sheet'), top = el('div', '', 'top'), close = el('button', 'Listo'), grid = el('div', '', 'grid');
    const all = el('input', '', 'switch'), row = el('label', `Misma categoría para todo lo de ${pretty(t.merchant)}`, 'card row');
    // Una transferencia a una persona puede ser por algo distinto cada vez.
    all.type = 'checkbox'; all.checked = t.type !== 'transferencia'; row.append(all);
    const note = el('input'), noteRow = el('label', 'Comentario', 'card stack');
    note.value = t.note || ''; note.maxLength = 120; note.placeholder = 'Ej.: regalo de cumpleaños'; noteRow.append(note);
    const end = () => {
      const text = note.value.trim();
      box.close(); box.remove();
      if (text === (t.note || '')) return;
      if (text) t.note = text; else delete t.note;
      save(); render(); status(text ? 'Comentario guardado.' : 'Comentario borrado.');
    };
    note.onkeydown = e => { if (e.key === 'Enter') end(); };
    close.onclick = end; box.oncancel = end;
    box.onclick = e => { if (e.target === box) end(); };
    top.append(el('h3', pretty(t.merchant)), close);
    grid.append(...[...CATEGORIES, INTERNAL].map(c => {
      const b = el('button');
      b.append(catIcon(c), el('span', c)); b.setAttribute('aria-pressed', c === cat);
      b.onclick = () => {
        const name = norm(t.merchant);
        if (all.checked) {
          data.settings.learned[name] = c;
          data.tx.filter(x => norm(x.merchant) === name).forEach(x => delete x.category);
        } else t.category = c;
        end(); save(); render(); status(`${pretty(t.merchant)}: ${c}`);
      };
      return b;
    }));
    const extra = el('div', '', 'card'), fixed = el('button', data.settings.fixed.some(f => f.key === norm(t.merchant)) ? 'Editar gasto fijo' : 'Agregar a gastos fijos', 'row link');
    if (t.type === 'gasto' && !t.installment && !t.matchedWith && t.origin !== 'estado de cuenta') {
      const label = el('label', 'Cuotas', 'row'), select = el('select'), per = el('small');
      select.append(new Option('No', ''), ...[2, 3, 4, 5, 6, 9, 10, 12, 18, 24, 36, 48].map(n => new Option(n + ' cuotas', n)));
      const showPer = () => { per.textContent = t.split && !veil ? `${money(Math.round(t.amount / t.split))} al mes` : ''; };
      select.value = t.split || ''; showPer();
      select.onchange = () => { if (select.value) t.split = Number(select.value); else delete t.split; showPer(); save(); render(); };
      const right = el('span', '', 'line'); right.style.alignItems = 'center'; right.append(per, select); label.append(right); extra.append(label);
    }
    const rename = el('button', 'Cambiar nombre', 'row link');
    rename.onclick = run(async () => {
      end();
      const key = norm(t.merchant), original = tidy(t.merchant);
      const v = await form('Cambiar nombre', { name: { label: 'Nombre', value: pretty(t.merchant), placeholder: original, optional: true } }, { hint: `Se verá así en todos los movimientos de ${original}. Déjalo vacío para volver al nombre original.` });
      if (!v) return;
      if (v.name && v.name !== original) data.settings.names[key] = v.name.slice(0, 60); else delete data.settings.names[key];
      render(); status('Nombre guardado.'); await save();
    });
    extra.append(rename);
    fixed.onclick = run(async () => { end(); await editFixed(norm(t.merchant), pretty(t.merchant), t.amount, Number(t.date.slice(8))); });
    if (cat !== INTERNAL && !t.installment && t.type !== 'devolucion') extra.append(fixed);
    if (t.origin === 'a mano') {
      const drop = el('button', 'Eliminar', 'row danger');
      drop.onclick = run(async () => {
        if (!await ask(`¿Eliminar ${pretty(t.merchant)}, ${money(t.amount)}?`, { yes: 'Eliminar', no: 'Cancelar' })) return;
        note.value = t.note || ''; end();
        data.tx = data.tx.filter(x => x.id !== t.id); render(); status('Movimiento eliminado.'); await save();
      });
      extra.append(drop);
    }
    box.append(top, el('p', money(t.amount), 'big'), el('small', `${dayName(t.date)} · ${flags(t)}${pretty(t.merchant) === t.merchant ? '' : ` · ${t.merchant}`}`), noteRow, ...(extra.children.length ? [extra] : []), row, grid);
    document.body.append(box); box.showModal(); close.focus();
  }

  function renderSaving(month, total, live) {
    const income = month && incomeFor(data.settings.incomes, month);
    $('meter').hidden = !income;
    fill($('income'), income?.amount);
    const lines = [], stats = [], left = income && income.amount - total;
    if (income) stats.push([left < 0 ? 'Sobre tu ingreso' : income.estimated ? 'Queda de ingreso estimado' : 'Queda de tu ingreso', veil ? share(Math.abs(left), income.amount) : money(Math.abs(left)), left < 0]);
    if (live && live.pending) lines.push(`Por pagar este mes: ${money(live.pending)}${income ? `. Te quedarían ${money(income.amount - total - live.pending)}` : ''}.`);
    if (live && total) {
      const { end, daysLeft } = forecast({ total, ...live, date: today() }), cap = data.settings.limit, most = Math.min(income?.amount ?? Infinity, cap || Infinity), free = most < Infinity ? most - total - live.pending : 0;
      if (Number(today().slice(8)) >= 5) (free > 0 ? lines.push(`A este paso terminarás el mes en ${money(end)}.`) : veil || stats.push(['Cierre estimado', money(end)])); // antes hay muy pocos días para estimar
      if (free > 0 && !veil) stats.push(['Puedes gastar por día', money(Math.floor(free / daysLeft))]);
    }
    $('after').textContent = veil ? '' : lines.join('\n');
    $('stats').replaceChildren(...stats.map(([name, value, bad]) => { const box = el('div'); box.append(el('small', name), el('b', value, bad ? 'late' : '')); return box; }));
    if (!income) return void ($('saving').textContent = 'Anota tus ingresos del mes para ver cuánto te queda.');
    $('meter').className = total > income.amount ? 'over' : '';
    $('meter').firstChild.style.width = Math.min(100, total / income.amount * 100) + '%';
    $('saving').textContent = `Gastaste el ${share(total, income.amount)} de tus ingresos` +
      (income.estimated ? '. Ingreso estimado: el menor de tus últimos 3 meses anotados.' : '');
  }

  function renderUpdated() {
    const { gmail: mails, statement, pending } = data.updated;
    const lines = Object.entries(mails).map(([mail, ms]) => [mail, when(ms)]);
    if (!lines.length) lines.push(['Gmail', 'Sin sincronizar']);
    if (pending) lines.push(['Por facturar Santander', when(pending)]);
    lines.push(...Object.entries(statement).map(([bank, ms]) => [`Cartola ${bank}`, when(ms)]));
    $('updated').replaceChildren(...lines.map(([name, date]) => { const li = el('li'); li.append(el('span', name), el('span', date)); return li; }));
  }

  function renderDuplicates() {
    const pairs = possibleDuplicates(data.tx, data.settings.distinct);
    $('dups').replaceChildren(...(pairs.length ? [el('h2', `Posibles duplicados: ${pairs.length}`)] : []), ...pairs.map(([a, b]) => {
      const box = el('div', '', 'card box'), pair = el('div', '', 'pair'), same = el('button', 'Es el mismo'), other = el('button', 'Son distintos');
      const line = t => el('p', `${pretty(t.merchant)}, ${money(t.amount)} · ${dayName(t.date)} · ${t.origin}`);
      same.onclick = () => { joinDuplicate(data.tx, a, b); save(); render(); };
      other.onclick = () => { data.settings.distinct.push(a.id + '|' + b.id); save(); render(); };
      pair.append(other, same); box.append(line(a), line(b), pair);
      return box;
    }));
  }

  // ---------- Eventos ----------
  const run = fn => async (...a) => { try { await fn(...a); } catch (e) { status('Error: ' + e.message); $('auto').checked = auto; $('weekly').checked = weekly; } };
  $('since').max = today();
  $('since').value = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  $('sync').onclick = run(cloud ? syncCloud : sync);
  $('auto').onchange = run(async () => {
    applyCloud(await call('setAuto', !auto, rev));
    status(auto ? 'Revisaré tu correo cada hora, aunque la app esté cerrada.' : 'Revisión automática desactivada.');
  });
  $('weekly').onchange = run(async () => {
    applyCloud(await call('setWeekly', !weekly, rev));
    status(weekly ? 'Te escribiré cada lunes en la mañana.' : 'Resumen semanal desactivado.');
  });
  $('sendNow').onclick = run(async () => {
    status('Enviando…');
    if ((dirty || saving) && !await saveCloud()) return;
    const to = await call('sendWeekly');
    status(to ? `Enviado a ${to}.` : 'Aún no hay gastos que resumir.');
  });
  $('monthly').onchange = () => { data.settings.monthly = digits($('monthly').value); save(); render(); };
  $('addFund').onclick = run(() => editFund());
  $('month').onchange = render;
  for (const [id, step] of [['prev', 1], ['next', -1]]) {
    $(id).append(svg(Icons.ui[id]));
    $(id).onclick = () => { $('month').selectedIndex += step; render(); };
  }
  const eyes = document.querySelectorAll('.eye');
  function renderEye() {
    for (const b of eyes) {
      b.replaceChildren(svg(veil ? Icons.ui.eyeOff : Icons.ui.eye));
      b.title = veil ? 'Mostrar montos' : 'Ocultar montos'; b.setAttribute('aria-label', b.title);
    }
  }
  eyes.forEach(b => { b.onclick = () => {
    veil = data.settings.hidden = !veil;
    renderBudgets(); render(); save();
  }; });
  $('add').append(svg(Icons.ui.add)); $('add').onclick = run(addManual);
  $('addAccount').onclick = run(() => editAccount());
  $('excel').onclick = run(downloadExcel);
  $('tabs').append(...Object.entries(TABS).map(([tab, name]) => {
    const b = el('button');
    b.dataset.to = tab; b.append(svg(Icons.ui[tab]), el('span', name)); b.onclick = () => show(tab);
    return b;
  }));
  document.querySelectorAll('[data-pick]').forEach(b => { b.onclick = () => pick(b.dataset.pick); });
  $('allCats').onclick = () => { allCats = !allCats; render(); };
  $('overs').onclick = () => { allCats = true; render(); $('catsTitle').scrollIntoView({ behavior: 'smooth' }); };
  $('confirm').onclick = () => openCategory(UNCONFIRMED);
  $('chip').onclick = () => { onlyCat = null; render(); };
  $('search').oninput = render;
  $('income').onchange = () => {
    const month = $('month').value, value = digits($('income').value);
    if (!month) return;
    if (value) data.settings.incomes[month] = value; else delete data.settings.incomes[month];
    save(); render();
  };
  const showSettings = () => {
    $('clientId').value = data.settings.clientId;
    $('ownNames').value = data.settings.ownNames.join(', ');
    renderBudgets();
  };
  function renderBudgets() {
    const row = (title, get, set) => {
      const label = el('label', '', 'row'), input = el('input');
      input.inputMode = 'numeric'; input.placeholder = 'Sin límite'; fill(input, get());
      input.onchange = () => { set(digits(input.value)); save(); fill(input, get()); note(); render(); };
      label.append(el('span', title), input);
      return label;
    };
    const s = data.settings, note = () => {
      const all = Object.values(s.budgets).reduce((a, b) => a + b, 0);
      $('budgetNote').textContent = `Te avisa en Resumen desde el 80% del límite.${all && !veil ? ` Tus límites por categoría suman ${money(all)}.` : ''}${veil ? ' Para editarlos, muestra los montos con el ojo de Resumen.' : ''}`;
    };
    $('budgets').replaceChildren(row('Total del mes', () => s.limit, v => { s.limit = v; }),
      ...CATEGORIES.map(cat => row(cat, () => s.budgets[cat], v => { if (v) s.budgets[cat] = v; else delete s.budgets[cat]; })));
    note();
  }
  $('file').onchange = run(async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await importStatement(f); });
  $('addPending').onclick = run(importPending);
  $('saveSettings').onclick = () => {
    data.settings.clientId = $('clientId').value.trim();
    data.settings.ownNames = $('ownNames').value.split(',').map(s => s.trim()).filter(Boolean);
    save(); render(); status('Ajustes guardados.');
  };
  $('undo').onclick = run(undo);
  $('export').onclick = () => {
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...data, undo: undefined })], { type: 'application/json' }));
    a.download = 'gastos-respaldo.json'; a.click();
  };
  $('restore').onchange = run(async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const incoming = JSON.parse(await file.text());
    if (!Array.isArray(incoming.tx) || !incoming.settings) throw new Error('No es un respaldo de esta app.');
    if (!await ask(cloud ? 'Esto reemplaza los datos guardados en tu cuenta. ¿Seguir?' : 'Esto reemplaza los datos de este dispositivo. ¿Seguir?')) return;
    const { gmail } = data.updated, read = Math.max(0, ...Object.values(incoming.updated?.gmail || {}));
    delete incoming.undo;
    undoable('Respaldo restaurado', () => setData(incoming));
    if (cloud) data.updated.gmail = gmail;
    showSettings(); render();
    if (await save() === false) return;
    if (cloud) await call('reread', read);
    status('Respaldo restaurado. Puedes deshacerlo en Ajustes.');
  });
  $('clientId').parentElement.hidden = cloud;
  $('autoRow').hidden = $('weeklyBox').hidden = !cloud;
  setData(cloud ? {} : JSON.parse(localStorage.getItem(KEY) || '{}'));
  showSettings(); render(); pick('now'); pick('load'); show('home');
  if (cloud) {
    // Hasta cargar los datos no se puede tocar nada: así no se guarda una lista vacía encima.
    document.body.inert = true; status('Cargando…');
    call('loadData', -1).then(r => {
      applyCloud(r); status(''); document.body.inert = false;
      document.addEventListener('visibilitychange', run(refresh));
    }, e => status('No se pudieron cargar tus datos: ' + e.message + '. Recarga la página.'));
  }
})();
