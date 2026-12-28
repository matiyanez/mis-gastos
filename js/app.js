(() => {
  const { parseEmail, parseStatementLines, isEmptyStatement, parseStatementRows, mergeStatement, parsePending, mergePending, addEmail, possibleDuplicates, joinDuplicate,
    incomeFor, budgetAlerts, classify, norm, bankOf, INTERNAL, UNCONFIRMED, CATEGORIES } = Core;
  let onlyUnconfirmed = false;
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
  const digits = s => Number(s.replace(/\D/g, ''));
  // Dentro de Google Apps Script los datos viven en la cuenta; en la web, en este navegador.
  const cloud = !!window.google?.script?.run;
  const save = () => cloud ? saveCloud() : localStorage.setItem(KEY, JSON.stringify(data));
  const status = t => { $('status').textContent = t; };
  const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: cls || '' });

  // Pregunta en la página: confirm() y prompt() pueden estar bloqueados dentro de Apps Script.
  function ask(text, { yes = 'Sí', no = 'No', password = false } = {}) {
    return new Promise(done => {
      const box = el('dialog'), input = el('input'), ok = el('button', yes), cancel = el('button', no);
      const end = value => { box.remove(); done(value); };
      input.type = 'password'; input.autocomplete = 'off';
      ok.onclick = () => end(password ? input.value : true);
      cancel.onclick = () => end(password ? null : false);
      input.onkeydown = e => { if (e.key === 'Enter') ok.click(); };
      box.oncancel = e => { e.preventDefault(); end(null); };
      box.append(el('p', text), ...(password ? [input] : []), ok, ' ', cancel);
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
    $('auto').textContent = auto ? 'Desactivar revisión automática' : 'Activar revisión automática cada hora';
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

  async function syncCloud() {
    if ((dirty || saving) && !await saveCloud()) return; // el error ya está en pantalla
    status('Leyendo correos…');
    const r = await call('syncNow', $('since').value);
    applyCloud(r);
    status(r.more ? `${r.added} movimientos nuevos. Quedan correos por leer: pulsa otra vez.` : `Listo: ${r.added} movimientos nuevos.${files.length ? ' Hay una cartola por revisar.' : ''}`);
  }

  // Cartolas que te enviaste por correo con el asunto "cartola".
  function renderFiles() {
    $('files').replaceChildren(...files.map(f => {
      const box = el('div', '', 'dup'), open = el('button', 'Revisar e importar'), drop = el('button', 'Descartar');
      const done = async () => { files = await call('fileDone', f.key); renderFiles(); };
      open.onclick = run(async () => {
        status('Abriendo cartola…');
        const bytes = Uint8Array.from(atob(await call('getFile', f.key)), c => c.charCodeAt(0));
        if (await importStatement(new File([bytes], f.name))) await done();
      });
      drop.onclick = run(async () => { if (await ask(`¿Descartar ${f.name}? El correo no se borra.`, { yes: 'Descartar', no: 'Cancelar' })) await done(); });
      box.append(el('p', `Cartola recibida: ${f.name}`), el('p', `De ${f.from}, ${new Date(f.time).toLocaleDateString('es-CL')}`), open, ' ', drop);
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
    const { added, matched } = mergeStatement(data.tx, rows);
    data.tx.push(...added); data.updated.statement[bank] = Date.now(); render();
    status(`Importados ${added.length}; ${matched} ya estaban por correo.`);
    return await save() !== false;
  }

  async function importPending() {
    const rows = parsePending($('pending').value, 'Santander');
    if (!rows.length) return status('No reconocí movimientos. Copia la lista completa, incluidos los días.');
    const spend = rows.filter(r => r.type === 'gasto');
    const total = spend.reduce((s, r) => s + r.amount, 0);
    if (!await ask(`${spend.length} gastos por facturar, ${money(total)}.\nReemplaza lo que habías pegado antes para esos días. ¿Agregar?`)) return;
    const { added, matched } = mergePending(data.tx, rows);
    $('pending').value = ''; data.updated.pending = Date.now(); save(); render();
    status(`Lista al día: ${added} movimientos por facturar; ${matched} unidos con un correo o cartola.`);
  }

  // ---------- Vista ----------
  function render() {
    const months = [...new Set(data.tx.map(t => t.date.slice(0, 7)))].sort().reverse();
    const current = $('month').value || months[0] || '';
    $('month').replaceChildren(...months.map(m => new Option(m, m)));
    $('month').value = months.includes(current) ? current : months[0] || '';
    const list = data.tx.filter(t => t.date.startsWith($('month').value)).sort((a, b) => b.date.localeCompare(a.date))
      .map(t => ({ t, cat: classify(t, data.settings) }));
    const spend = list.filter(x => x.cat !== INTERNAL);
    const total = spend.reduce((s, x) => s + x.t.amount, 0);
    $('total').textContent = money(total);
    renderSaving($('month').value, total);
    renderDuplicates();
    renderUpdated();
    const sums = {};
    spend.forEach(x => { sums[x.cat] = (sums[x.cat] || 0) + x.t.amount; });
    const max = Math.max(1, ...Object.values(sums));
    const { budgets } = data.settings, alerts = budgetAlerts(sums, budgets);
    $('alerts').replaceChildren(...alerts.map(a => el('li', a.over
      ? `${a.cat}: te pasaste por ${money(a.spent - a.limit)} (límite ${money(a.limit)})`
      : `${a.cat}: vas en ${Math.floor(a.spent / a.limit * 100)}% del límite, quedan ${money(a.limit - a.spent)}`, a.over ? 'over' : 'close')));
    $('bars').replaceChildren(...Object.entries(sums).sort((a, b) => b[1] - a[1]).map(([cat, v]) => {
      const alert = alerts.find(a => a.cat === cat);
      const row = el('div', '', 'bar' + (alert ? (alert.over ? ' over' : ' close') : '')), fill = el('i');
      fill.style.width = (v / max * 100) + '%';
      row.append(el('span', cat), el('b', money(v) + (budgets[cat] ? ` de ${money(budgets[cat])}` : '')), fill);
      return row;
    }));
    const unsure = list.filter(x => x.cat === UNCONFIRMED);
    if (!unsure.length) onlyUnconfirmed = false;
    $('confirm').hidden = !unsure.length;
    $('confirm').textContent = onlyUnconfirmed ? 'Ver todos los movimientos' : `${unsure.length} por confirmar (${money(sums[UNCONFIRMED] || 0)}): elegir categoría`;
    $('list').replaceChildren(...(onlyUnconfirmed ? unsure : list).map(({ t, cat }) => {
      const li = el('li', '', cat === INTERNAL ? 'internal' : '');
      const select = el('select');
      select.append(...[...(cat === UNCONFIRMED ? [UNCONFIRMED] : []), ...CATEGORIES, INTERNAL].map(c => new Option(c, c)));
      select.value = cat;
      select.onchange = async () => {
        const name = norm(t.merchant);
        if (await ask(`¿Usar "${select.value}" para todo lo de "${t.merchant}"?`, { yes: 'Para todos', no: 'Solo este' })) {
          data.settings.learned[name] = select.value;
          data.tx.filter(x => norm(x.merchant) === name).forEach(x => delete x.category);
        } else t.category = select.value;
        save(); render();
      };
      const info = el('div');
      info.append(el('strong', t.merchant), el('small', `${t.date} · ${t.method}${t.installment ? ' · cuota ' + t.installment : ''}${t.origin === 'por facturar' || t.pendingWith ? ' · por facturar' : t.card && t.origin === 'correo' && t.type === 'gasto' && !t.matchedWith ? ' · aún no está en una cartola' : ''}${t.review ? ' · revisar' : ''}`));
      li.append(info, el('b', money(t.amount)), select);
      return li;
    }));
  }

  function renderSaving(month, total) {
    const income = month && incomeFor(data.settings.incomes, month);
    $('income').value = income ? income.amount.toLocaleString('es-CL') : '';
    if (!income) return void ($('saving').textContent = 'Anota tus ingresos del mes para ver cuánto te queda.');
    const left = income.amount - total;
    $('saving').textContent = (left >= 0 ? `Te quedan ${money(left)} (${Math.round(left / income.amount * 100)}% de tus ingresos)` : `Gastaste ${money(-left)} más de lo que ingresó`) +
      (income.estimated ? '. Ingreso estimado con el último mes anotado.' : '');
  }

  function renderUpdated() {
    const when = ms => new Date(ms).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const { gmail: mails, statement, pending } = data.updated;
    const lines = Object.entries(mails).map(([mail, ms]) => `Gmail ${mail}: ${when(ms)}`);
    if (!lines.length) lines.push('Gmail: sin sincronizar');
    if (pending) lines.push(`Por facturar Santander: ${when(pending)}`);
    lines.push(...Object.entries(statement).map(([bank, ms]) => `Cartola ${bank}: ${when(ms)}`));
    $('updated').replaceChildren(el('strong', 'Última actualización'), ...lines.map(l => el('span', l)));
  }

  function renderDuplicates() {
    const pairs = possibleDuplicates(data.tx, data.settings.distinct);
    $('dups').replaceChildren(...(pairs.length ? [el('h2', `Posibles duplicados: ${pairs.length}`)] : []), ...pairs.map(([a, b]) => {
      const box = el('div', '', 'dup'), same = el('button', 'Es el mismo'), other = el('button', 'Son distintos');
      const line = t => el('p', `${t.date} · ${t.merchant} · ${money(t.amount)} (${t.origin})`);
      same.onclick = () => { joinDuplicate(data.tx, a, b); save(); render(); };
      other.onclick = () => { data.settings.distinct.push(a.id + '|' + b.id); save(); render(); };
      box.append(line(a), line(b), same, ' ', other);
      return box;
    }));
  }

  // ---------- Eventos ----------
  const run = fn => async (...a) => { try { await fn(...a); } catch (e) { status('Error: ' + e.message); } };
  $('since').value = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  $('sync').onclick = run(cloud ? syncCloud : sync);
  $('auto').onclick = run(async () => {
    applyCloud(await call('setAuto', !auto, rev));
    status(auto ? 'Revisaré tu correo cada hora, aunque la app esté cerrada.' : 'Revisión automática desactivada.');
  });
  $('month').onchange = render;
  $('confirm').onclick = () => { onlyUnconfirmed = !onlyUnconfirmed; render(); $('list').scrollIntoView(); };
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
    const label = el('label', cat), input = el('input');
    input.inputMode = 'numeric'; input.placeholder = 'Sin límite';
    const show = () => { input.value = data.settings.budgets[cat]?.toLocaleString('es-CL') || ''; };
    input.onchange = () => {
      const value = digits(input.value);
      if (value) data.settings.budgets[cat] = value; else delete data.settings.budgets[cat];
      save(); show(); render();
    };
    show(); label.append(input);
    return label;
  }));
  $('file').onchange = run(async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await importStatement(f); });
  $('addPending').onclick = run(importPending);
  $('saveSettings').onclick = () => {
    data.settings.clientId = $('clientId').value.trim();
    data.settings.ownNames = $('ownNames').value.split(',').map(s => s.trim()).filter(Boolean);
    save(); render(); status('Ajustes guardados.');
  };
  $('export').onclick = () => {
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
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
    setData(incoming);
    if (cloud) data.updated.gmail = gmail;
    save(); showSettings(); render(); status('Respaldo restaurado.');
  });
  $('clientId').parentElement.hidden = cloud;
  $('auto').hidden = !cloud;
  setData(cloud ? {} : JSON.parse(localStorage.getItem(KEY) || '{}'));
  showSettings(); render();
  if (cloud) {
    // Hasta cargar los datos no se puede tocar nada: así no se guarda una lista vacía encima.
    document.body.inert = true; status('Cargando…');
    call('loadData', -1).then(r => {
      applyCloud(r); status(''); document.body.inert = false;
      document.addEventListener('visibilitychange', run(refresh));
    }, e => status('No se pudieron cargar tus datos: ' + e.message + '. Recarga la página.'));
  }
})();
