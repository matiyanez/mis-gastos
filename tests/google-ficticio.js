// Imita los servicios de Google que usa apps-script/servidor.js, con correos ficticios.
const vm = require('vm'), zlib = require('zlib');
const build = require('../tools/build-apps-script.js');

module.exports = function fake(mails) {
  const props = {}, signed = b => [...Buffer.from(b)].map(x => x > 127 ? x - 256 : x); // Apps Script usa bytes con signo
  const buf = b => typeof b === 'string' ? Buffer.from(b) : Buffer.from(b.map(x => x & 255));
  const blob = (b, type) => ({ type, getBytes: () => signed(buf(b)), getDataAsString: () => buf(b).toString('utf8') });
  let triggers = [];
  const sent = [];
  const store = {
    getProperties: () => ({ ...props }), getProperty: k => props[k] ?? null,
    setProperty: (k, v) => { props[k] = String(v); }, setProperties: o => Object.assign(props, o),
  };
  const message = m => ({
    id: m.id, internalDate: String(m.time),
    payload: {
      partId: '', headers: [{ name: 'From', value: m.from }, { name: 'Subject', value: m.subject }, { name: 'Message-ID', value: `<${m.id}@example.com>` }], body: {},
      parts: m.file ? [{ partId: '1', filename: m.file.name, mimeType: 'application/pdf', body: { attachmentId: 'adj-' + m.id } }]
        : [{ partId: '0', filename: '', mimeType: 'text/html', body: { data: signed(m.html) } }],
    },
  });
  const ctx = vm.createContext({
    PropertiesService: { getUserProperties: () => store },
    LockService: { getUserLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      formatDate: d => d.toISOString().slice(0, 10),
      newBlob: blob, base64Encode: b => buf(b).toString('base64'), base64Decode: s => signed(Buffer.from(s, 'base64')),
      base64DecodeWebSafe: s => signed(Buffer.from(s, 'base64url')),
      gzip: b => blob(signed(zlib.gzipSync(buf(b.getBytes())))),
      ungzip: b => { if (b.type !== 'application/x-gzip') throw new Error('tipo'); return blob(signed(zlib.gunzipSync(buf(b.getBytes())))); },
    },
    ScriptApp: {
      getProjectTriggers: () => triggers, deleteTrigger: t => { triggers = triggers.filter(x => x !== t); },
      newTrigger: fn => ({ timeBased: () => ({ everyHours: () => ({ create: () => triggers.push({ getHandlerFunction: () => fn }) }),
        onWeekDay: () => ({ atHour: () => ({ create: () => triggers.push({ getHandlerFunction: () => fn }) }) }) }) }),
      WeekDay: { MONDAY: 'MONDAY' }, getService: () => ({ getUrl: () => 'https://example.com/exec' }),
    },
    MailApp: { sendEmail: (to, subject, body) => sent.push({ to, subject, body }) },
    Gmail: { Users: {
      getProfile: () => ({ emailAddress: 'prueba@example.com' }),
      Messages: {
        list: (_, { q }) => ({ messages: mails.filter(m => /subject:cartola/.test(q) ? /cartola/i.test(m.subject) && m.file : !m.file).map(({ id }) => ({ id })) }),
        get: (_, id) => message(mails.find(m => m.id === id)),
        Attachments: { get: (_, id) => ({ data: signed(mails.find(m => m.id === id).file.bytes) }) },
      },
    } },
  });
  const code = build()['Codigo.gs'];
  vm.runInContext(code, ctx);
  return { run: ctx, triggers: () => triggers, sent, total: () => Object.entries(props).reduce((s, [k, v]) => s + k.length + v.length, 0), largest: () => Math.max(...Object.values(props).map(v => v.length)) };
};
