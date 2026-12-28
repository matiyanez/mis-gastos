(() => {
  const { parseEmail, parseStatementLines, isEmptyStatement, parseStatementRows, mergeStatement, parsePending, mergePending, addEmail, possibleDuplicates, joinDuplicate,
    incomeFor, budgetAlerts, classify, norm, bankOf, INTERNAL, UNCONFIRMED, CATEGORIES } = Core;
  let onlyCat = null; // categoría elegida en Resumen para ver sus movimientos
  const KEY = 'gastos-v1';
  const $ = id => document.getElementById(id);
  const money = n => '$' + n.toLocaleString('es-CL');
  const data = {};
  function setData(d) {
    Object.keys(data).forEach(k => delete data[k]);
    Object.assign(data, { tx: [], seen: [] }, d);
    data.settings = { clientId: '', ownNames: [], learned: {}, budgets: {}, incomes: {}, distinct: [], ...data.settings };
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
    if (u.settings) data.settings = u.settings;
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
    box.style.background = color; box.append(svg(paths));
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
  let rev = 0, dirty = false, saving = null, auto = false, files = [];
  const call = (fn, ...args) => new Promise((ok, fail) =>
    google.script.run.withSuccessHandler(ok).withFailureHandler(fail)[fn](...args));

  function applyCloud(r) {
    if (r.json) { setData(JSON.parse(r.json)); rev = r.rev; showSettings(); }
    data.updated.gmail = r.gmail;
    auto = r.auto; files = r.files;
    renderFiles();
    $('auto').checked = auto;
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
  const TABS = { home: 'Resumen', moves: 'Movimientos', load: 'Actualizar', settings: 'Ajustes' };
  const monthName = m => { const t = new Date(m + '-15T12:00').toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }).replace(' de ', ' '); return t[0].toUpperCase() + t.slice(1); };
  const dayName = d => { const t = new Date(d + 'T12:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' }); return t[0].toUpperCase() + t.slice(1); };
  // Nombre legible: sin el prefijo del medio de pago ni todo en mayúsculas.
  function pretty(name) {
    const t = name.replace(/^(merpago|payu|dl|dein)\s*\*\s*/i, '').trim() || name;
    return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s.*\/-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : t[0].toUpperCase() + t.slice(1);
  }

  function show(tab) {
    document.querySelectorAll('[data-tab]').forEach(x => { x.hidden = x.dataset.tab !== tab; });
    $('title').textContent = TABS[tab];
    $('period').hidden = !['home', 'moves'].includes(tab);
    [...$('tabs').children].forEach(b => b.dataset.to === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    window.scrollTo(0, 0);
  }
  function openCategory(cat) { onlyCat = cat; $('search').value = ''; render(); show('moves'); }

  function render() {
    const months = [...new Set(data.tx.map(t => t.date.slice(0, 7)))].sort().reverse();
    const current = $('month').value || months[0] || '';
    $('month').replaceChildren(...months.map(m => new Option(monthName(m), m)));
    $('month').value = months.includes(current) ? current : months[0] || '';
    const month = $('month').value, at = months.indexOf(month);
    $('period').style.visibility = months.length ? '' : 'hidden';
    $('prev').disabled = at >= months.length - 1; $('next').disabled = at <= 0;
    const list = data.tx.filter(t => t.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date))
      .map(t => ({ t, cat: classify(t, data.settings) }));
    const spend = list.filter(x => x.cat !== INTERNAL);
    const total = spend.reduce((s, x) => s + x.t.amount, 0);
    $('totalLabel').textContent = month ? `Gastado en ${monthName(month).split(' ')[0].toLowerCase()}` : 'Gastado';
    $('total').textContent = money(total);
    renderSaving(month, total);
    renderDuplicates();
    renderUpdated();
    $('undo').hidden = !data.undo;
    if (data.undo) $('undo').replaceChildren(el('span', 'Deshacer última carga'), el('small', `${data.undo.label}, ${when(data.undo.time)}`));
    const sums = {};
    spend.forEach(x => { sums[x.cat] = (sums[x.cat] || 0) + x.t.amount; });
    const max = Math.max(1, ...Object.values(sums));
    const { budgets } = data.settings, alerts = budgetAlerts(sums, budgets);
    $('alerts').replaceChildren(...alerts.map(a => {
      const li = el('li', '', a.over ? 'over' : 'close');
      li.append(el('strong', a.over ? `${a.cat}: límite superado` : `${a.cat}: cerca del límite`), a.over
        ? `Te pasaste por ${money(a.spent - a.limit)} de un límite de ${money(a.limit)}.`
        : `Vas en ${Math.floor(a.spent / a.limit * 100)}%. Quedan ${money(a.limit - a.spent)}.`);
      return li;
    }));
    // Con límite, la barra muestra cuánto llevas de él; sin límite, compara con la categoría mayor.
    $('bars').replaceChildren(...Object.entries(sums).sort((a, b) => b[1] - a[1]).map(([cat, v]) => {
      const alert = alerts.find(a => a.cat === cat), limit = budgets[cat];
      const li = el('li'), row = el('button', '', 'item' + (alert ? (alert.over ? ' over' : ' close') : '')), info = el('div'), line = el('span', '', 'line'), track = el('span', '', 'track'), fill = el('i');
      fill.style.width = Math.min(100, v / (limit || max) * 100) + '%'; track.style.display = 'block'; track.append(fill);
      line.append(el('strong', cat), el('b', money(v)));
      info.append(line, track, el('small', `${Math.round(v / total * 100)}% del total${limit ? ` · ${Math.round(v / limit * 100)}% de tu límite de ${money(limit)}` : ''}`));
      row.append(catIcon(cat), info); row.onclick = () => openCategory(cat);
      li.append(row);
      return li;
    }));
    if (!spend.length) $('bars').append(el('li', 'Aún no hay gastos. Carga tus datos en Actualizar.', 'empty'));
    const unsure = list.filter(x => x.cat === UNCONFIRMED).length;
    if (!unsure && onlyCat === UNCONFIRMED) onlyCat = null;
    $('confirm').hidden = !unsure;
    $('confirm').replaceChildren(el('span', `${unsure} por confirmar`), el('span', money(sums[UNCONFIRMED] || 0)));
    renderList(list);
  }

  const flags = t => [t.method, t.installment && 'cuota ' + t.installment,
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
        info.append(el('strong', pretty(t.merchant)), el('small', [t.note, cat, flags(t)].filter(Boolean).join(' · ')));
        row.append(catIcon(cat), info, el('b', money(t.amount)));
        row.onclick = () => openMove(t, cat);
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
    box.append(top, el('p', money(t.amount), 'big'), el('small', `${dayName(t.date)} · ${flags(t)}${pretty(t.merchant) === t.merchant ? '' : ` · ${t.merchant}`}`), noteRow, row, grid);
    document.body.append(box); box.showModal(); close.focus();
  }

  function renderSaving(month, total) {
    const income = month && incomeFor(data.settings.incomes, month);
    $('meter').hidden = !income;
    $('income').value = income ? income.amount.toLocaleString('es-CL') : '';
    if (!income) return void ($('saving').textContent = 'Anota tus ingresos del mes para ver cuánto te queda.');
    $('meter').className = total > income.amount ? 'over' : '';
    $('meter').firstChild.style.width = Math.min(100, total / income.amount * 100) + '%';
    const left = income.amount - total;
    $('saving').textContent = (left >= 0 ? `Te quedan ${money(left)} (${Math.round(left / income.amount * 100)}% de tus ingresos)` : `Gastaste ${money(-left)} más de lo que ingresó`) +
      (income.estimated ? '. Ingreso estimado con el último mes anotado.' : '');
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
  const run = fn => async (...a) => { try { await fn(...a); } catch (e) { status('Error: ' + e.message); $('auto').checked = auto; } };
  $('since').max = today();
  $('since').value = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  $('sync').onclick = run(cloud ? syncCloud : sync);
  $('auto').onchange = run(async () => {
    applyCloud(await call('setAuto', !auto, rev));
    status(auto ? 'Revisaré tu correo cada hora, aunque la app esté cerrada.' : 'Revisión automática desactivada.');
  });
  $('month').onchange = render;
  for (const [id, step] of [['prev', 1], ['next', -1]]) {
    $(id).append(svg(Icons.ui[id]));
    $(id).onclick = () => { $('month').selectedIndex += step; render(); };
  }
  $('tabs').append(...Object.entries(TABS).map(([tab, name]) => {
    const b = el('button');
    b.dataset.to = tab; b.append(svg(Icons.ui[tab]), el('span', name)); b.onclick = () => show(tab);
    return b;
  }));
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
  const renderBudgets = () => $('budgets').replaceChildren(...CATEGORIES.map(cat => {
    const label = el('label', '', 'row'), name = el('span', cat), input = el('input');
    input.inputMode = 'numeric'; input.placeholder = 'Sin límite';
    const show = () => { input.value = data.settings.budgets[cat]?.toLocaleString('es-CL') || ''; };
    input.onchange = () => {
      const value = digits(input.value);
      if (value) data.settings.budgets[cat] = value; else delete data.settings.budgets[cat];
      save(); show(); render();
    };
    show(); label.append(name, input);
    return label;
  }));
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
    const { gmail } = data.updated;
    delete incoming.undo;
    undoable('Respaldo restaurado', () => setData(incoming));
    if (cloud) data.updated.gmail = gmail;
    save(); showSettings(); render(); status('Respaldo restaurado. Puedes deshacerlo en Ajustes.');
  });
  $('clientId').parentElement.hidden = cloud;
  $('autoRow').hidden = !cloud;
  setData(cloud ? {} : JSON.parse(localStorage.getItem(KEY) || '{}'));
  showSettings(); render(); show('home');
  if (cloud) {
    // Hasta cargar los datos no se puede tocar nada: así no se guarda una lista vacía encima.
    document.body.inert = true; status('Cargando…');
    call('loadData', -1).then(r => {
      applyCloud(r); status(''); document.body.inert = false;
      document.addEventListener('visibilitychange', run(refresh));
    }, e => status('No se pudieron cargar tus datos: ' + e.message + '. Recarga la página.'));
  }
})();
