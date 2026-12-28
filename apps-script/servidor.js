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
