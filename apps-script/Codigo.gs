// Generado con tools/build-apps-script.js: no editar a mano.
// Lógica pura (sin DOM): se usa en el navegador y en las pruebas con Node.
(function (root) {
  const INTERNAL = 'Interno (no es gasto)', UNCONFIRMED = 'Por confirmar';
  const MONTHS = { ene:1, feb:2, mar:3, abr:4, may:5, jun:6, jul:7, ago:8, sep:9, oct:10, nov:11, dic:12 };

  const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const flat = s => (s || '').replace(/[|*#]/g, ' ').replace(/\s+/g, ' ').trim();
  // CLP sin decimales: acepta "$ 50.000", "$5,100" y "$4.799,00"
  const amount = s => Number(String(s).trim().replace(/[.,]\d{2}$/, '').replace(/\D/g, ''));
  const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const localDate = ms => { const d = new Date(ms); return iso(d.getFullYear(), d.getMonth() + 1, d.getDate()); };

  const GMAIL_QUERY = '{from:info@mercadopago.cl from:info@mercadopago.com from:noreply@uber.com from:didi@cl.didiglobal.com from:no-reply@accounts.nintendo.com from:santander.cl from:bancoestado.cl}';

  // Apps Script no tiene DOM: pasa el HTML de un correo a texto.
  const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", bull: '•', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü',
    Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Uuml: 'Ü', iexcl: '¡', iquest: '¿', ndash: '–', mdash: '—', middot: '·', dollar: '$', ast: '*' };
  const htmlToText = html => html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|style|script)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/(?:td|th|p|div|tr|li|h[1-3])\s*>|<br\b[^>]*>/gi, ' ')
    .replace(/<\/?[a-z!][^>]*>/gi, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
      if (name) return ENTITIES[name] ?? all;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    });

  // msg = { id, from, subject, text, time (ms) }. Devuelve un movimiento o null.
  function parseEmail(msg) {
    const from = norm(msg.from), text = flat(msg.text), subject = flat(msg.subject);
    const base = { id: 'mail:' + msg.id, date: localDate(msg.time), origin: 'correo', type: 'gasto' };
    let m;

    if (from.includes('info@mercadopago')) {
      if ((m = text.match(/enviamos tu transferencia de \$\s?([\d.,]+)/i))) {
        const name = (text.match(/Nombre y apellido:\s*(.+?)\s*Entidad:/i) || [])[1] || 'Sin nombre';
        return { ...base, amount: amount(m[1]), merchant: name, method: 'Mercado Pago', type: 'transferencia' };
      }
      if (/pago fue aprobado/i.test(text) && (m = text.match(/Pagaste \$\s?([\d.,]+)/i))) {
        const shop = subject.replace(/^Pago aprobado en\s*/i, '').replace(/^(.+?) \1$/, '$1');
        const card = msg.text.match(/\*{4}\s*(\d{4})/);
        return { ...base, amount: amount(m[1]), merchant: shop, method: card ? 'Tarjeta ' + card[1] : 'Mercado Pago', card: card?.[1] };
      }
      return null;
    }

    if (from.includes('noreply@uber')) {
      if (!(m = text.match(/Total\s*\$\s?([\d.,]+)/i))) return null;
      const trip = text.match(/(\d{2})-(\d{2})-(\d{4})\s+(\d{1,2}:\d{2})/);
      const card = text.match(/••••\s?(\d{4})/);
      // Un viaje puede cobrarse en varios cargos (tarifa, prioridad, espera); el recibo los detalla y suman el total.
      const charges = [...text.matchAll(/••••\s?\d{4}[^$]{0,60}\$\s?([\d.,]+)/g)].map(x => amount(x[1]));
      return { ...base, ...(charges.length > 1 && charges.reduce((a, b) => a + b, 0) === amount(m[1]) && { charges }),
        id: trip ? `uber:${trip[3]}${trip[2]}${trip[1]}${trip[4].padStart(5, '0')}` : base.id,
        date: trip ? iso(trip[3], trip[2], trip[1]) : base.date,
        amount: amount(m[1]), merchant: /uber eats/i.test(subject) ? 'Uber Eats' : 'Uber', method: card ? 'Tarjeta ' + card[1] : 'Uber', card: card?.[1],
        rank: card ? 2 : 1 }; // el recibo con medio de pago reemplaza al resumen del viaje
    }

    if (from.includes('didiglobal')) {
      if (!(m = text.match(/Total\s*\$\s?([\d.,]+)/i))) return null;
      return { ...base, amount: amount(m[1]), merchant: 'DiDi', method: /tarjeta/i.test(text) ? 'Tarjeta' : 'DiDi' };
    }

    if (from.includes('accounts.nintendo')) {
      // Solo la recarga es cobro real; comprar con fondos ya cargados no es un gasto nuevo.
      if (!/fondos a[nñ]adidos|a[nñ]adir fondos/i.test(subject + ' ' + text)) return null;
      if (!(m = text.match(/Total:\s*\$\s?([\d.,]+)/i))) return null;
      const card = msg.text.match(/(?:\*{4}\s*){3}(\d{4})/);
      return { ...base, amount: amount(m[1]), merchant: 'Nintendo eShop', method: card ? 'Tarjeta ' + card[1] : 'Tarjeta', card: card?.[1] };
    }

    const bank = from.includes('santander.cl') ? 'Santander' : from.includes('bancoestado') ? 'BancoEstado' : null;
    // Dinero recibido (transferencias a tu cuenta, pagos por nómina): no es un gasto.
    if (bank && /(?:a|hacia) su cuenta\b|hemos recibido una instruccion de pago/.test(norm(text))) return null;

    if (bank === 'Santander' && /pago de credito/.test(norm(subject)) && (m = text.match(/Monto pagado:\s*\$\s?([\d.,]+)/i))) {
      const product = (text.match(/Tipo de cr[eé]dito:\s*(.+?)\s*(?:Nota:|$)/i) || [])[1] || 'crédito';
      // Pagar la tarjeta es interno: las compras ya se cuentan una por una. La cuota de un préstamo sí es gasto.
      const card = /visa|master|amex|american express|tarjeta/i.test(product);
      return { ...base, amount: amount(m[1]), merchant: 'Pago ' + product, method: bank, type: card ? 'interno' : 'gasto' };
    }

    // Otros avisos bancarios: sin muestras reales, así que quedan marcados para revisar.
    if (bank && /compra|transferencia|cargo|giro|pago/i.test(subject) && (m = text.match(/\$\s?(\d[\d.,]*)/))) {
      const place = text.match(/\ben\s+([A-Z0-9][A-Z0-9 .*&-]{2,40}?)(?=\s+(?:el|con|por|a las)\b|[.,]|$)/);
      return { ...base, amount: amount(m[1]), merchant: place ? place[1].trim() : subject, method: bank,
        type: /transferencia/i.test(subject) ? 'transferencia' : 'gasto', review: true };
    }
    return null;
  }

  // Líneas de un estado de cuenta: "[lugar] dd/mm/aa descripción $ monto"
  function parseStatementLines(lines, bank) {
    const out = [];
    const card = lines.map(l => l.match(/X{3,4}[X\d]?(?: [X\d]{4})* ?-?(\d{4})\b/)).find(Boolean)?.[1];
    for (const line of lines) {
      const d = line.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})\b/);
      if (!d) continue;
      const rest = line.slice(d.index + d[0].length);
      const money = [...rest.matchAll(/(-?)\s?\$\s?(-?)\s?([\d]{1,3}(?:\.\d{3})*|\d+)(-?)/g)];
      if (!money.length) continue;
      const x = money[money.length - 1];
      const desc = rest.slice(0, money[0].index).replace(/\s+/g, ' ').trim()
        .replace(/^\d{4} \d{8} /, '')      // código de referencia de BancoEstado: cambia en cada compra
        .replace(/ \d{2}\/\d{2}$/, '')     // número de cuota
        .replace(/ \S+ ?CUOTAS PREC\w* [\d,]+ %$| N\/CUOTAS PREC\w* [\d,]+ %$/i, '') // plan de cuotas de Santander
        .replace(/ [A-Z]{2} [\d.]+,\d{2}$/, ''); // país y monto en moneda de origen
      if (!desc) continue;
      const y = d[3].length === 2 ? 2000 + Number(d[3]) : Number(d[3]);
      const row = statementRow(iso(y, d[2], d[1]), desc, amount(x[3]), bank, !!(x[1] || x[2] || x[4]));
      if (card) row.card = card;
      const part = rest.slice(money[0].index).match(/\s(\d{2})\/(\d{2})\s/);
      if (part && Number(part[2]) > 1) {
        // Cada cuota cuenta en su mes; la cartola siempre repite la fecha de la compra.
        Object.assign(row, { purchaseDate: row.date, total: amount(money[0][3]), installment: `${part[1]}/${part[2]}`,
          date: addMonths(row.date, Number(part[1]) - 1) });
      }
      out.push(row);
    }
    return out;
  }

  function addMonths(date, n) {
    const [y, m, d] = date.split('-').map(Number);
    const last = new Date(Date.UTC(y, m + n, 0)); // último día del mes de destino
    return iso(last.getUTCFullYear(), last.getUTCMonth() + 1, Math.min(d, last.getUTCDate()));
  }

  // Banco que nombra la cartola. Si nombra a los dos o a ninguno, null: decide la persona.
  function bankOf(lines) {
    const text = lines.join(' '), santander = /santander/i.test(text), estado = /banco ?estado/i.test(text);
    return santander === estado ? null : santander ? 'Santander' : 'BancoEstado';
  }

  // Cartola de tarjeta reconocida, pero con los totales B, C y D en cero.
  function isEmptyStatement(lines) {
    const text = lines.join(' ');
    return ['B', 'C', 'D'].every(x => new RegExp(`\\(${x}\\)\\s*\\$\\s?0(?![\\d.,])`).test(text));
  }

  // Filas de Excel/CSV: busca la cabecera con Fecha, Descripción y Monto/Cargo
  function parseStatementRows(rows, bank) {
    const head = rows.findIndex(r => r.some(c => norm(String(c)).startsWith('fecha')) && r.some(c => /monto|cargo|importe/.test(norm(String(c)))));
    if (head < 0) return [];
    const h = rows[head].map(c => norm(String(c)));
    const iDate = h.findIndex(c => c.startsWith('fecha'));
    const iDesc = h.findIndex(c => /descrip|detalle|glosa|comercio|movimiento/.test(c));
    const iAmt = h.findIndex(c => /cargo|monto|importe/.test(c));
    const out = [];
    for (const r of rows.slice(head + 1)) {
      const d = String(r[iDate] ?? '').match(/(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})/);
      const raw = String(r[iAmt] ?? '').trim();
      const value = amount(raw);
      if (!d || !value) continue;
      const y = d[3].length === 2 ? 2000 + Number(d[3]) : Number(d[3]);
      out.push(statementRow(iso(y, d[2], d[1]), String(r[iDesc] ?? 'Sin detalle').trim(), value, bank, raw.includes('-')));
    }
    return out;
  }

  function statementRow(date, desc, value, bank, negative) {
    const payment = negative || /^(monto cancelado|pago(?! automatico)|abono|devolucion saldo acreedor)\b/.test(norm(desc));
    return { date, merchant: desc, amount: value, method: bank, origin: 'estado de cuenta', type: payment ? 'interno' : 'gasto' };
  }

  // Si ambas fuentes dicen con qué tarjeta se pagó, tiene que ser la misma.
  const sameCard = (a, b) => !a.card || !b.card || a.card === b.card;
  const near = (a, b) => Math.abs(new Date(a) - new Date(b)) <= 3 * 864e5;
  const PENDING = 'por facturar';
  const initials = s => norm(s).replace(/[^a-z0-9]/g, '').slice(0, 6);
  // El candidato más parecido: mismo comercio primero y luego la fecha más cercana.
  const closest = (list, row) => list.sort((a, b) =>
    (initials(b.merchant) === initials(row.merchant)) - (initials(a.merchant) === initials(row.merchant)) ||
    Math.abs(new Date(a.date) - new Date(row.date)) - Math.abs(new Date(b.date) - new Date(row.date)))[0];

  // Texto copiado de "Por facturar" en Santander: día, y luego comercio, signo y monto.
  function parsePending(text, bank) {
    const out = [];
    let date = '', words = [];
    const card = text.match(/^\s*\*\s?(\d{4})\s*$/m)?.[1];
    for (const line of text.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
      const d = line.match(/(\d{1,2}) de ([a-záéíóú]+)(?: de)? (\d{4})$/i);
      if (d && MONTHS[norm(d[2]).slice(0, 3)]) { date = iso(d[3], MONTHS[norm(d[2]).slice(0, 3)], d[1]); words = []; continue; }
      if (!date) continue;
      const m = line.match(/^(.*?)([-+−–])?\s?\$\s?(\d[\d.]*)$/);
      if (!m) { words.push(line); continue; }
      if (m[1].trim()) words.push(m[1].trim());
      const sign = m[2] || (/^[-+−–]$/.test(words[words.length - 1]) ? words.pop() : '-');
      const merchant = words.join(' ');
      words = [];
      if (!merchant || /^saldo inicial/i.test(merchant)) continue;
      out.push({ ...statementRow(date, merchant, amount(m[3]), bank, sign === '+'), origin: PENDING, ...(card && { card }) });
    }
    return out;
  }

  // La lista es una foto: reemplaza lo "por facturar" desde su primer día. Lo anterior espera su cartola.
  // Lo que la persona escribió en un movimiento: debe sobrevivir a cada cruce.
  const own = t => ({ ...(t?.category && { category: t.category }), ...(t?.note && { note: t.note }) });

  const ownSplit = t => ({ ...own(t), ...(t?.split && { split: t.split }) }); // cuotas marcadas a mano, hasta que llegue la cartola

  function mergePending(tx, rows) {
    if (!rows.length) return { added: 0, matched: 0 };
    const bank = rows[0].method, from = rows.map(r => r.date).sort()[0];
    const kept = {}, seen = {}, used = new Set(), left = new Map(tx.filter(t => t.charges).map(t => [t, [...t.charges]]));
    let added = 0, matched = 0;
    for (let i = tx.length - 1; i >= 0; i--) {
      if (tx[i].origin === PENDING && tx[i].method === bank && tx[i].date >= from) {
        kept[tx[i].id] = ownSplit(tx[i]);
        tx.splice(i, 1);
      } else if (tx[i].pendingDate >= from) { delete tx[i].pendingWith; delete tx[i].pendingDate; }
    }
    for (const row of rows) {
      const key = `pf:${bank}:${row.date}:${row.amount}:${norm(row.merchant)}`;
      seen[key] = (seen[key] || 0) + 1;
      const id = `${key}:${seen[key]}`;
      // Ya facturado: vino en una cartola cargada antes (sola o unida a su correo).
      const billed = tx.find(t => !used.has(t.id) && t.date === row.date && t.amount === row.amount &&
        (t.matchedWith || (t.origin === 'estado de cuenta' && t.method === bank && initials(t.merchant) === initials(row.merchant))));
      if (billed) { used.add(billed.id); matched++; continue; }
      const part = tx.flatMap(t => t.origin === 'correo' && t.matchedWith?.length > 1 ? t.matchedWith : []).find(x => !used.has(x) && x.startsWith(`st:${bank}:${row.date}:${row.amount}:`));
      if (part) { used.add(part); matched++; continue; } // cargo de un viaje cobrado en partes, ya facturado
      const twin = row.type === 'gasto' && closest(tx.filter(t => cardMail(t) && sameCard(t, row) && !t.pendingWith && t.amount === row.amount && near(t.date, row.date)), row);
      if (twin) { twin.pendingWith = id; twin.pendingDate = row.date; matched++; continue; }
      const trip = [...left.keys()].find(t => isCharge(t, row, left.get(t)));
      if (trip) {
        left.get(trip).splice(left.get(trip).indexOf(row.amount), 1);
        Object.assign(trip, { pendingWith: id, pendingDate: row.date }); matched++; continue;
      }
      tx.push({ ...row, id, ...kept[id] });
      added++;
    }
    return { added, matched };
  }

  // Quita el movimiento "por facturar" que esta fila de la cartola confirma, y conserva su categoría y comentario.
  function takePending(tx, row) {
    const same = t => t.origin === PENDING && t.method === row.method && t.type === row.type;
    const hit = closest(tx.filter(t => same(t) && (row.installment
      ? ([row.total, row.amount].includes(t.amount) || (t.split === Number(row.installment.split('/')[1]) && initials(t.merchant) === initials(row.merchant))) && near(t.date, row.purchaseDate)
      : t.amount === row.amount && near(t.date, row.date))), row);
    if (hit) tx.splice(tx.indexOf(hit), 1);
    return own(hit);
  }

  const cardMail = t => t.origin === 'correo' && t.type !== 'interno' && !t.matchedWith && (t.method !== 'Mercado Pago' || t.joined);

  // Cargo de un viaje cobrado en partes que todavía no llega en una cartola.
  const isCharge = (t, row, left = t.charges) => t.origin === 'correo' && left?.includes(row.amount) && row.type === 'gasto' && !row.installment &&
    sameCard(t, row) && near(t.date, row.date) && norm(row.merchant).includes(norm(t.merchant).split(' ')[0]);
  function takeCharge(t, row, id) {
    t.charges.splice(t.charges.indexOf(row.amount), 1);
    t.matchedWith = [...(t.matchedWith || []), id];
    if (!t.charges.length) delete t.charges;
    delete t.pendingWith; delete t.pendingDate;
  }
  // El correo llegó después que sus cargos: los reemplaza para no contarlos dos veces.
  function absorbCharges(tx, t) {
    if (!t.charges || t.type !== 'gasto') return;
    for (const amount of [...t.charges]) {
      const row = tx.find(x => x !== t && x.amount === amount && [PENDING, 'estado de cuenta'].includes(x.origin) && isCharge(t, x));
      if (!row) continue;
      tx.splice(tx.indexOf(row), 1);
      Object.assign(t, { ...own(row), ...own(t) });
      if (row.origin === PENDING) Object.assign(t, { pendingWith: row.id, pendingDate: row.date }); else takeCharge(t, row, row.id);
    }
  }

  // Agrega un correo a tx. Si la cartola ya trajo ese gasto, lo une en vez de contarlo dos veces.
  function addEmail(tx, t) {
    const i = tx.findIndex(x => x.id === t.id);
    if (i >= 0) {
      if ((t.rank || 0) <= (tx[i].rank || 0)) return false;
      const { matchedWith, pendingWith, pendingDate, type } = tx[i];
      tx[i] = { ...t, type, ...ownSplit(tx[i]), ...(matchedWith && { matchedWith }), ...(pendingWith && { pendingWith, pendingDate }) };
      if (matchedWith) delete tx[i].charges; else absorbCharges(tx, tx[i]);
      return true;
    }
    if (cardMail(t)) {
      if (tx.some(x => x.total === t.amount && sameCard(x, t) && near(x.purchaseDate, t.date))) t = { ...t, type: 'interno' };
      else {
        const j = tx.findIndex(x => x.origin === 'estado de cuenta' && x.type === 'gasto' && !x.installment && sameCard(x, t) && x.amount === t.amount && near(x.date, t.date));
        if (j >= 0) {
          const [row] = tx.splice(j, 1);
          t = { ...t, matchedWith: [row.id], ...own(row) };
        } else {
          const row = closest(tx.filter(x => x.origin === PENDING && x.type === 'gasto' && sameCard(x, t) && x.amount === t.amount && near(x.date, t.date)), t);
          if (row) {
            tx.splice(tx.indexOf(row), 1);
            t = { ...t, pendingWith: row.id, pendingDate: row.date, ...ownSplit(row) };
          }
        }
      }
    }
    if (t.matchedWith) delete t.charges;
    tx.push(t);
    absorbCharges(tx, t);
    return true;
  }

  // Une filas del estado de cuenta con los correos ya cargados (mismo monto, ±3 días, 1 a 1).
  function mergeStatement(existing, rows) {
    const ids = new Set(existing.map(t => t.id)), used = new Set(), added = [], seen = {};
    let matched = 0;
    for (const row of rows) {
      const key = `st:${row.method}:${row.date}:${row.amount}:${norm(row.merchant)}${row.installment ? ':' + row.installment : ''}`;
      seen[key] = (seen[key] || 0) + 1; // dos compras idénticas el mismo día son dos gastos
      const id = `${key}:${seen[key]}`;
      if (ids.has(id) || existing.some(t => t.matchedWith?.includes(id))) continue;
      if (row.installment) {
        // El correo trae la compra completa: pasa a interno porque se cuenta cuota a cuota.
        const full = existing.find(t => cardMail(t) && sameCard(t, row) && !used.has(t.id) && t.amount === row.total && near(t.date, row.purchaseDate));
        if (full) { full.type = 'interno'; delete full.split; }
        const sibling = [...existing, ...added].find(t => t.installment && t.method === row.method && t.total === row.total && t.purchaseDate === row.purchaseDate && norm(t.merchant) === norm(row.merchant));
        added.push({ ...row, ...own(full), ...own(sibling), ...takePending(existing, row), id });
        continue;
      }
      const twin = row.type === 'gasto' && existing.find(t => cardMail(t) && sameCard(t, row) && !used.has(t.id) && t.amount === row.amount && near(t.date, row.date));
      if (twin) { used.add(twin.id); twin.matchedWith = [id]; delete twin.split; delete twin.pendingWith; delete twin.pendingDate; delete twin.charges; matched++; continue; }
      const trip = existing.find(t => isCharge(t, row));
      if (trip) { takePending(existing, row); takeCharge(trip, row, id); matched++; }
      else added.push({ ...row, ...takePending(existing, row), id });
    }
    return { added, matched };
  }

  // Pares de fuentes distintas que podrían ser el mismo gasto. No se unen solos: decide la persona.
  function possibleDuplicates(tx, distinct = []) {
    const spend = tx.filter(t => t.type === 'gasto' && t.category !== INTERNAL), used = new Set(), out = [];
    const billed = spend.filter(t => t.origin === 'estado de cuenta'), pending = spend.filter(t => t.origin === PENDING);
    const pair = (a, list, test) => {
      const b = !used.has(a.id) && closest(list.filter(x => !used.has(x.id) && near(x.date, a.date) && test(x) && !distinct.includes(a.id + '|' + x.id)), a);
      if (b) { used.add(a.id); used.add(b.id); out.push([a, b]); }
    };
    for (const a of spend.filter(t => t.origin === 'correo' && !t.matchedWith && !t.pendingWith))
      pair(a, [...billed, ...pending], b => b.amount === a.amount && sameCard(a, b));
    // Una compra por facturar cuyo monto final cambió (propina, tipo de cambio): mismo comercio y hasta 20% de diferencia.
    for (const a of pending)
      pair(a, billed, b => initials(a.merchant) === initials(b.merchant) && a.amount !== b.amount && Math.abs(a.amount - b.amount) <= 0.2 * b.amount);
    return out;
  }

  // La persona confirmó que a (correo o por facturar) y b son el mismo gasto: queda uno.
  function joinDuplicate(tx, a, b) {
    const mine = { ...(b.origin === PENDING ? ownSplit(b) : own(b)), ...own(a) };
    if (b.origin !== PENDING) delete a.split;
    if (a.origin === 'correo') {
      tx.splice(tx.indexOf(b), 1);
      Object.assign(a, { joined: true }, mine, b.origin === PENDING ? { pendingWith: b.id, pendingDate: b.date } : { matchedWith: [b.id] });
    } else {
      tx.splice(tx.indexOf(a), 1);
      Object.assign(b, mine);
    }
  }

  // Ingreso del mes: el anotado, o el menor de los últimos 3 anotados, para no suponer que un bono se repite.
  function incomeFor(incomes, month) {
    if (incomes?.[month]) return { amount: incomes[month], estimated: false };
    const last = Object.keys(incomes || {}).filter(m => m < month).sort().slice(-3).map(m => incomes[m]);
    return last.length ? { amount: Math.min(...last), estimated: true } : null;
  }

  // Movimientos como cuentan en cada mes: reparte las compras marcadas en cuotas y agrega las cuotas
  // que aún no trae una cartola (projected). Las copias apuntan al movimiento guardado con src.
  function expand(tx) {
    const out = [], plans = {};
    const two = n => String(n).padStart(2, '0');
    for (const t of tx) {
      if (t.split > 1 && t.type === 'gasto') {
        const part = Math.round(t.amount / t.split);
        for (let k = 1; k <= t.split; k++) out.push({ ...t, src: t, date: addMonths(t.date, k - 1), total: t.amount, installment: `${two(k)}/${two(t.split)}`,
          amount: k < t.split ? part : t.amount - part * (t.split - 1), ...(k > 1 && { projected: true }) });
        continue;
      }
      out.push(t);
      if (!t.installment || t.type !== 'gasto') continue;
      const [k, n] = t.installment.split('/').map(Number), key = [t.method, t.total, t.purchaseDate, norm(t.merchant), n].join('|');
      if (!plans[key] || k > plans[key].k) plans[key] = { k, n, rows: [] };
      if (k === plans[key].k) plans[key].rows.push(t);
    }
    for (const { k, n, rows } of Object.values(plans)) for (const t of rows) for (let i = k + 1; i <= n; i++)
      out.push({ ...t, src: t, date: addMonths(t.purchaseDate, i - 1), installment: `${two(i)}/${two(n)}`, projected: true });
    return out;
  }

  // Gastos fijos del mes: cuánto se pagó de cada uno (mismo comercio o persona) y cuánto falta.
  function fixedStatus(fixed, rows, month) {
    const [y, m] = month.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return (fixed || []).map(f => {
      const paid = rows.filter(t => t.date.startsWith(month) && !t.projected && norm(t.merchant) === f.key).reduce((s, t) => s + t.amount, 0);
      return { ...f, paid, left: Math.max(0, f.amount - paid), date: iso(y, m, Math.min(f.day, last)) };
    }).sort((a, b) => a.day - b.day);
  }

  // Cierre estimado: lo ya gastado, lo comprometido y el resto al ritmo diario que llevas.
  function forecast({ total, steady, pending, date }) {
    const [y, m, day] = date.split('-').map(Number), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { end: Math.round(total + pending + (total - steady) / day * (days - day)), daysLeft: days - day + 1 };
  }

  // Lo que viene en los próximos n meses: gastos fijos, cuotas y un aproximado de gastos básicos,
  // que es el promedio de los últimos 3 meses completos (sin contar lo que ya es fijo o cuota).
  const BASICS = ['Hogar y servicios', 'Supermercado', 'Transporte'];
  // Los vuelos también son básicos (el resto de Viajes, no). Aquí cuentan aunque se paguen en cuotas.
  const FLIGHTS = /latam|jetsmart|sky airline|airlines?\b|aerolinea|avianca/;
  const isFlight = x => x.cat === 'Viajes' && FLIGHTS.test(norm(x.t.merchant));
  function outlook(rows, fixed, date, n) {
    const month = k => addMonths(date.slice(0, 7) + '-01', k).slice(0, 7), sum = xs => Math.round(xs.reduce((s, x) => s + x.t.amount, 0));
    const own = rows.filter(x => x.cat !== INTERNAL && !(fixed || []).some(f => f.key === norm(x.t.merchant)));
    const first = rows.filter(x => !x.t.projected).map(x => x.t.date).sort()[0] || date;
    const base = [3, 2, 1].map(k => month(-k)).filter(m => m > first.slice(0, 7) || (m === first.slice(0, 7) && Number(first.slice(8)) <= 3));
    const daily = own.filter(x => (isFlight(x) || (BASICS.includes(x.cat) && !x.t.installment)) && base.includes(x.t.date.slice(0, 7)));
    const usual = base.length ? sum(daily) / base.length : 0, flights = base.length ? Math.max(0, sum(daily.filter(isFlight)) / base.length) : 0;
    const steady = (fixed || []).reduce((s, f) => s + f.amount, 0);
    return { base, months: Array.from({ length: n }, (_, i) => {
      const m = month(i + 1), items = own.filter(x => x.t.projected && x.t.date.startsWith(m)), quotas = sum(items);
      // Las cuotas de vuelos que ya vienen son parte de lo que se suele gastar en vuelos: no se suman encima.
      const basic = Math.max(0, Math.round(usual - Math.min(flights, sum(items.filter(isFlight)))));
      return { month: m, fixed: steady, quotas, basic, total: steady + quotas + basic, items };
    }) };
  }

  // Lo que quedó cada mes: ingreso anotado menos gasto. Sin ingreso anotado no se puede saber.
  function balances(rows, incomes, months) {
    return months.filter(m => incomes[m]).map(m => {
      const spent = rows.filter(x => x.cat !== INTERNAL && x.t.date.startsWith(m)).reduce((s, x) => s + x.t.amount, 0);
      return { month: m, income: incomes[m], spent, left: incomes[m] - spent };
    });
  }

  // Cambio del ahorro frente al último saldo anterior al mes. Una cuenta recién agregada no cuenta como aumento.
  function savingsChange(accounts, month) {
    const diffs = accounts.map(a => {
      const before = Object.keys(a.history || {}).filter(m => m < month).sort().pop();
      return before ? a.amount - a.history[before] : null;
    }).filter(d => d !== null);
    return diffs.length ? diffs.reduce((a, b) => a + b, 0) : null;
  }

  // Cuánto falta para la meta y cuánto hay que juntar al mes, contando desde el mes en curso.
  function goalPlan(goal, total, date) {
    const [y, m] = goal.date.split('-').map(Number), [ty, tm] = date.split('-').map(Number);
    const left = Math.max(0, goal.amount - total), months = Math.max(1, (y - ty) * 12 + m - tm);
    return { left, months, perMonth: Math.ceil(left / months), late: left > 0 && goal.date < date };
  }

  // Cobros que se repiten cada mes por un monto parecido, y servicios que suelen ser suscripción.
  const SERVICES = /netflix|spotify|disney|prime video|youtube|hbo|apple\.com\/bill|icloud|google one|openai|chatgpt|claude|strava|crunchyroll|patreon|canva/;
  function subscriptions(rows, fixed, date, dismissed = []) {
    const days = (a, b) => (Date.parse(a) - Date.parse(b)) / 864e5, groups = {}, out = [];
    for (const { t, cat } of rows) {
      const key = norm(t.merchant);
      if (t.type !== 'gasto' || t.installment || t.date > date || [INTERNAL, 'Comisiones bancarias'].includes(cat) || dismissed.includes(key) || (fixed || []).some(f => f.key === key)) continue;
      (groups[key] = groups[key] || []).push(t);
    }
    for (const [key, list] of Object.entries(groups)) {
      list.sort((a, b) => b.date.localeCompare(a.date));
      if (days(date, list[0].date) > 40) continue; // ya no se cobra
      const chain = [list[0]];
      for (const t of list) {
        const last = chain[chain.length - 1], gap = days(last.date, t.date);
        if (gap >= 26 && gap <= 35 && Math.abs(t.amount - last.amount) <= 0.15 * last.amount) chain.push(t);
      }
      // Un comercio al que vas seguido puede calzar por casualidad: casi todas sus compras deben ser del ciclo.
      const inside = list.filter(t => t.date >= chain[chain.length - 1].date).length, monthly = chain.length >= 3 && chain.length >= 0.7 * inside;
      if (monthly || SERVICES.test(key)) out.push({ key, merchant: list[0].merchant, monthly, date: list[0].date,
        amount: monthly ? list[0].amount : list.filter(t => days(date, t.date) <= 40).reduce((s, t) => s + t.amount, 0) });
    }
    return out.sort((a, b) => b.amount - a.amount);
  }

  // Resumen de la semana para enviar por correo: solo texto.
  function weeklySummary(data, date) {
    const s = data.settings || {}, money = n => (n < 0 ? '-$' : '$') + String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+$)/g, '.');
    const shift = k => new Date(Date.parse(date) + k * 864e5).toISOString().slice(0, 10), nice = d => d.slice(8) + '-' + d.slice(5, 7);
    const all = expand(data.tx).map(t => ({ t, cat: classify(t, s) })).filter(x => x.cat !== INTERNAL), done = all.filter(x => !x.t.projected || x.t.date <= date);
    const sum = xs => xs.reduce((a, x) => a + x.t.amount, 0), group = xs => xs.reduce((o, x) => { o[x.cat] = (o[x.cat] || 0) + x.t.amount; return o; }, {});
    const from = shift(-7), to = shift(-1), month = date.slice(0, 7), week = done.filter(x => x.t.date >= from && x.t.date <= to), now = done.filter(x => x.t.date.startsWith(month)), total = sum(now);
    const lines = [`Últimos 7 días (${nice(from)} al ${nice(to)}): ${money(sum(week))}`];
    lines.push(...Object.entries(group(week)).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, v]) => `- ${c}: ${money(v)}`), '');
    lines.push(`En el mes llevas ${money(total)}${s.limit ? ` de un límite de ${money(s.limit)}. ${total > s.limit ? `Te pasaste por ${money(total - s.limit)}` : `Te quedan ${money(s.limit - total)}`}` : ''}.`);
    const alerts = budgetAlerts(group(now), s.budgets);
    if (alerts.length) lines.push('', 'Límites por categoría:', ...alerts.map(a => a.over ? `- ${a.cat}: te pasaste por ${money(a.spent - a.limit)}` : `- ${a.cat}: vas en ${Math.floor(a.spent / a.limit * 100)}%`));
    const until = shift(7), due = [...new Set([month, until.slice(0, 7)])].flatMap(m => fixedStatus(s.fixed, now.map(x => x.t), m)).filter(f => f.left && f.date >= date && f.date <= until)
      .map(f => ({ date: f.date, name: f.name, amount: f.left })).concat(all.filter(x => x.t.projected && x.t.date > date && x.t.date <= until).map(x => ({ date: x.t.date, name: `${x.t.merchant} (cuota ${x.t.installment.split('/').map(Number).join('/')})`, amount: x.t.amount })));
    if (due.length) lines.push('', 'Por pagar en los próximos 7 días:', ...due.sort((a, b) => a.date.localeCompare(b.date)).map(d => `- ${nice(d.date)} ${d.name}: ${money(d.amount)}`));
    const unsure = now.filter(x => x.cat === UNCONFIRMED).length;
    if (unsure) lines.push('', `Tienes ${unsure} ${unsure === 1 ? 'gasto' : 'gastos'} del mes por confirmar.`);
    return { subject: `Tus gastos: ${money(sum(week))} en los últimos 7 días`, text: lines.join('\n') };
  }

  // Diferencia por categoría entre dos meses, de mayor a menor cambio.
  function compareSums(now, before) {
    return [...new Set([...Object.keys(now), ...Object.keys(before)])].map(cat => ({ cat, diff: (now[cat] || 0) - (before[cat] || 0) }))
      .filter(x => x.diff).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  }

  // Categorías con límite que van en 80% o más, de la más excedida a la menos.
  function budgetAlerts(sums, budgets) {
    return Object.entries(budgets || {}).filter(([cat, limit]) => limit > 0 && (sums[cat] || 0) >= 0.8 * limit)
      .map(([cat, limit]) => ({ cat, limit, spent: sums[cat], over: sums[cat] > limit }))
      .sort((a, b) => b.spent / b.limit - a.spent / a.limit);
  }

  const DEFAULT_RULES = [
    ['Transporte', 'uber(?! ?ea)|didi|cabify|metro|recorrido|tur ?bus|flixbus|busmatick|red movilidad|pullman|copec|shell|petrobras|aramco|peaje|autopista'],
    ['Supermercado', 'jumbo|lider|unimarc|santa isabel|tottus|acuenta'],
    ['Comida y bebida', 'restaurant|sushi|pizza|cafe|burger|pedidosya|rappi|uber ?ea|schopdog|booz|botilleria|foodtruck|gastronomic|fuente alemana|noble corral'],
    ['Viajes', 'latam|jetsmart|sky airline|despegar|booking|airbnb|hotel'],
    ['Entretención', 'nintendo|steam|netflix|spotify|disney|cine|ticket|apple.com/bill'],
    ['Salud', 'farmacia|cruz verde|c\\. verde|salcobrand|ahumada|clinica|dental'],
    ['Deporte', 'decathlon|asics|bike|ciclo|gym|triatlon|garmin'],
    ['Arriendo', 'arriendo'],
    ['Educación', 'udec\\b|universidad|curso|coursera|udemy'],
    ['Hogar y servicios', 'movistar|entel|wom|claro|enel|cge|essbio|gas\\b|gasco|sodimac|easy'],
    ['Comisiones bancarias', 'mantencion operacion|comision|intereses'],
    ['Compras', 'guante|pc factory|mercado ?libre|falabella|paris|ripley|amazon|aliexpress'],
  ];
  const CATEGORIES = [...DEFAULT_RULES.map(r => r[0]), 'Familia y personas', 'Otros'];

  // Prioridad: cambio manual > regla aprendida del comercio > palabras clave.
  function classify(tx, settings) {
    const name = norm(tx.merchant);
    if (tx.category) return tx.category;
    const own = (settings.ownNames || []).map(norm).filter(Boolean);
    if (tx.type === 'interno' || (tx.type === 'transferencia' && own.some(n => name.includes(n)))) return INTERNAL;
    if (settings.learned?.[name]) return settings.learned[name];
    for (const [cat, re] of DEFAULT_RULES) if (new RegExp(`\\b(${re})`).test(name)) return cat;
    return UNCONFIRMED; // suma como gasto, pero la persona debe elegir la categoría
  }

  const api = { parseEmail, parseStatementLines, isEmptyStatement, parseStatementRows, mergeStatement, parsePending, mergePending, addEmail, possibleDuplicates, joinDuplicate,
    incomeFor, expand, fixedStatus, forecast, outlook, BASICS, balances, savingsChange, goalPlan, subscriptions, weeklySummary, compareSums, addMonths, budgetAlerts, classify, norm, bankOf, htmlToText, GMAIL_QUERY, INTERNAL, UNCONFIRMED, CATEGORIES };
  if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(this);

// Servidor en Google Apps Script. Corre en tu cuenta y solo tú puedes abrirlo.
const LIMIT_MS = 4 * 60 * 1000; // Google corta a los 6 minutos

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index').setTitle('Mis gastos')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ---------- Almacenamiento: JSON comprimido en las propiedades del usuario ----------
// Hay dos copias por clave; se escribe la que no está en uso y al final se cambia "head".
function read_(name) {
  const props = PropertiesService.getUserProperties().getProperties();
  const head = JSON.parse(props[name + '.head'] || 'null');
  if (!head) return { rev: 0, value: null };
  let text = '';
  for (let i = 0; i < head.n; i++) text += props[`${name}.${head.slot}.${i}`];
  const blob = Utilities.newBlob(Utilities.base64Decode(text), 'application/x-gzip');
  return { rev: head.rev, value: JSON.parse(Utilities.ungzip(blob).getDataAsString('UTF-8')) };
}

function write_(name, value) {
  const store = PropertiesService.getUserProperties();
  const old = JSON.parse(store.getProperty(name + '.head') || 'null');
  const text = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(value), 'application/json')).getBytes());
  if (text.length > 220000) throw new Error('Se llenó el espacio de Google para esta app. Descarga un respaldo.'); // 500 KB en total
  const slot = old && old.slot === 0 ? 1 : 0, chunks = {};
  const n = Math.ceil(text.length / 8000); // máximo 9 KB por propiedad
  for (let i = 0; i < n; i++) chunks[`${name}.${slot}.${i}`] = text.slice(i * 8000, (i + 1) * 8000);
  store.setProperties(chunks);
  const rev = (old ? old.rev : 0) + 1;
  store.setProperty(name + '.head', JSON.stringify({ slot, n, rev }));
  return rev;
}

const mail_ = () => ({ seen: [], last: {}, files: [], ...read_('mail').value });

function locked_(fn) {
  const lock = LockService.getUserLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function state_(knownRev) {
  const { rev, value } = read_('data'), mail = mail_();
  return {
    rev, json: rev === knownRev ? null : JSON.stringify(value || {}),
    gmail: mail.last, files: mail.files,
    auto: active_('syncHourly'), weekly: active_('sendWeekly'),
  };
}

const active_ = fn => ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === fn);
const stop_ = fn => ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === fn).forEach(t => ScriptApp.deleteTrigger(t));

// ---------- Llamadas desde la página ----------
function loadData(knownRev) { return locked_(() => state_(knownRev)); }

function saveData(json, rev) {
  const value = JSON.parse(json);
  if (!Array.isArray(value.tx) || !value.settings) throw new Error('Datos no válidos.');
  return locked_(() => read_('data').rev === rev ? { rev: write_('data', value) } : { conflict: true, ...state_(-1) });
}

function syncNow(since) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error('Elige una fecha de inicio.');
  const result = readMail_(since.replace(/-/g, '/'));
  return { ...result, ...loadData(-1) };
}

function setAuto(on, rev) {
  stop_('syncHourly');
  if (on) ScriptApp.newTrigger('syncHourly').timeBased().everyHours(1).create();
  return loadData(rev);
}

// ---------- Resumen semanal ----------
function setWeekly(on, rev) {
  stop_('sendWeekly');
  if (on) ScriptApp.newTrigger('sendWeekly').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).create();
  return loadData(rev);
}

// Solo se envía a la propia cuenta: la dirección no viene de la página.
function sendWeekly() {
  const data = read_('data').value;
  if (!data || !data.tx.length) return null;
  const to = Gmail.Users.getProfile('me').emailAddress;
  const { subject, text } = Core.weeklySummary(data, Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd'));
  MailApp.sendEmail(to, subject, text + '\n\nAbrir la app: ' + ScriptApp.getService().getUrl());
  return to;
}

// Al restaurar un respaldo se vuelven a leer los correos desde su fecha: los que ya están no se repiten.
function reread(time) {
  return locked_(() => {
    const mail = mail_(), from = Math.min(Number(time) || 0, Date.now());
    mail.seen = [];
    mail.last = from ? { [Object.keys(mail.last)[0] || 'respaldo']: from } : {};
    write_('mail', mail);
    return true;
  });
}

// ---------- Gmail ----------
function syncHourly() {
  const last = Object.values(mail_().last);
  const from = last.length ? Math.max(...last) - 3 * 864e5 : Date.now() - 90 * 864e5;
  readMail_(Math.floor(from / 1000));
}

function readMail_(after) {
  const start = Date.now(), email = Gmail.Users.getProfile('me').emailAddress;
  const seen = new Set(mail_().seen), found = [], done = [], files = [];
  let pageToken, more = false;
  do {
    const list = Gmail.Users.Messages.list('me', { q: `${Core.GMAIL_QUERY} after:${after}`, maxResults: 100, ...(pageToken && { pageToken }) });
    for (const { id } of list.messages || []) {
      if (seen.has(id)) continue;
      if (Date.now() - start > LIMIT_MS) { more = true; break; }
      const t = parseMessage_(Gmail.Users.Messages.get('me', id, { format: 'full' }));
      if (t) { found.push(t); done.push(id); } // lo no reconocido se vuelve a intentar
    }
    pageToken = list.nextPageToken;
  } while (pageToken && !more);

  // Cartolas enviadas a mano: asunto "cartola" y un PDF, Excel o CSV adjunto.
  const sent = Gmail.Users.Messages.list('me', { q: `subject:cartola has:attachment after:${after}`, maxResults: 20 });
  for (const { id } of sent.messages || []) {
    if (seen.has(id)) continue;
    const msg = Gmail.Users.Messages.get('me', id, { format: 'full' });
    parts_(msg.payload).filter(p => /\.(pdf|xlsx?|csv)$/i.test(p.filename || ''))
      .forEach(p => files.push({ key: `${id}:${p.partId}`, name: p.filename, from: header_(msg, 'from'), time: Number(msg.internalDate) }));
    done.push(id);
  }

  // El correo se lee sin bloquear; los datos se releen aquí por si cambiaron mientras tanto.
  return locked_(() => {
    let added = 0;
    if (found.length) {
      const data = { tx: [], seen: [], settings: {}, ...read_('data').value };
      for (const t of found) if (Core.addEmail(data.tx, t)) added++;
      if (added) write_('data', data);
    }
    const mail = mail_();
    mail.files.push(...files.filter(f => !mail.seen.includes(f.key.split(':')[0]) && !mail.files.some(x => x.key === f.key)));
    mail.seen = [...new Set([...mail.seen, ...done])].slice(-2000);
    if (!more) mail.last = { [email]: Date.now() };
    write_('mail', mail);
    return { added, more };
  });
}

function getFile(key) {
  if (!mail_().files.some(f => f.key === key)) throw new Error('Esa cartola ya no está pendiente.');
  const [id, partId] = key.split(':');
  const part = parts_(Gmail.Users.Messages.get('me', id, { format: 'full' }).payload).find(p => p.partId === partId);
  const data = part.body.data || Gmail.Users.Messages.Attachments.get('me', id, part.body.attachmentId).data;
  return Utilities.base64Encode(bytes_(data));
}

function fileDone(key) {
  return locked_(() => {
    const mail = mail_();
    mail.files = mail.files.filter(f => f.key !== key);
    write_('mail', mail);
    return mail.files;
  });
}

const header_ = (msg, n) => (msg.payload.headers.find(h => h.name.toLowerCase() === n) || {}).value || '';
const parts_ = p => [p, ...(p.parts || []).flatMap(parts_)];
// El servicio avanzado entrega los bytes ya decodificados; la API, base64.
const bytes_ = data => typeof data === 'string' ? Utilities.base64DecodeWebSafe(data) : data;

function parseMessage_(msg) {
  const header = n => header_(msg, n);
  return Core.parseEmail({ id: header('message-id') || msg.id, from: header('from'), subject: header('subject'), text: bodyText_(msg.payload), time: Number(msg.internalDate) });
}

function bodyText_(payload) {
  const parts = parts_(payload).filter(p => p.body && p.body.data);
  const text = p => Utilities.newBlob(bytes_(p.body.data)).getDataAsString('UTF-8');
  const html = parts.find(p => p.mimeType === 'text/html');
  return html ? Core.htmlToText(text(html)) : parts.filter(p => p.mimeType === 'text/plain').map(text).join(' ');
}
