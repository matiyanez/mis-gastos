const test = require('node:test'), assert = require('node:assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const build = require('../tools/build-apps-script.js');
const fake = require('./google-ficticio.js');
const { htmlToText, bankOf } = require('../js/core.js');

const transfer = (id, amount, extra = {}) => ({ id, from: 'Mercado Pago <info@mercadopago.cl>', subject: 'Transferencia enviada', time: Date.now() - 864e5,
  html: `<html><head><title>x</title></head><body><p>Te enviamos tu transferencia de $ ${amount}</p><table><tr><td>Nombre y apellido:</td><td>Persona Ficticia</td></tr><tr><td>Entidad:</td><td>Banco</td></tr></table></body></html>`, ...extra });
const SINCE = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);

test('los archivos generados están al día', () => {
  for (const [f, text] of Object.entries(build())) assert.equal(fs.readFileSync(path.join(__dirname, '../apps-script', f), 'utf8'), text, `ejecuta node tools/build-apps-script.js (${f})`);
});

test('htmlToText: comentarios, estilos y entidades', () => {
  const t = htmlToText('<html><head><title>no</title></head><header>Hola</header><style>a{}</style><p>Pagaste<!-- --> <!-- -->&#36;&nbsp;13.142</p><td>Banco&oacute;</td>fin&zzz;');
  assert.equal(t.replace(/\s+/g, ' '), 'HolaPagaste $ 13.142 Bancoó fin&zzz;');
});

test('bankOf: solo decide si nombra a un banco', () => {
  assert.equal(bankOf(['WWW.SANTANDER.CL']), 'Santander');
  assert.equal(bankOf(['BancoEstado']), 'BancoEstado');
  assert.equal(bankOf(['BancoEstado', 'PAGO SANTANDER']), null);
  assert.equal(bankOf(['otra cosa']), null);
});

test('sincroniza una vez y conserva los datos entre llamadas', () => {
  const g = fake([transfer('a', '50.000'), transfer('b', '7.500')]);
  const r = g.run.syncNow(SINCE);
  assert.equal(r.added, 2);
  const data = JSON.parse(r.json);
  assert.deepEqual(data.tx.map(t => t.amount).sort(), [50000, 7500]);
  assert.equal(data.tx[0].merchant, 'Persona Ficticia');
  assert.ok(r.gmail['prueba@example.com']);
  assert.equal(g.run.syncNow(SINCE).added, 0);
});

test('un guardado con versión vieja no pisa lo nuevo', () => {
  const g = fake([]);
  const r1 = g.run.saveData(JSON.stringify({ tx: [{ id: 1 }], settings: {} }), 0);
  assert.equal(r1.rev, 1);
  const r2 = g.run.saveData(JSON.stringify({ tx: [], settings: {} }), 0);
  assert.ok(r2.conflict);
  assert.equal(JSON.parse(r2.json).tx.length, 1);
  assert.equal(g.run.loadData(1).json, null);
  assert.throws(() => g.run.saveData('{}', 1));
});

test('datos grandes: caben en propiedades de 9 KB', () => {
  const g = fake([]);
  const tx = Array.from({ length: 3000 }, (_, i) => ({ id: `st:Banco:2026-01-01:${i * 7919}:comercio ${i % 97}`, date: '2026-01-01', merchant: 'COMERCIO Ñ ' + i % 97, amount: i * 7919, type: 'gasto', origin: 'estado de cuenta' }));
  g.run.saveData(JSON.stringify({ tx, settings: {} }), 0);
  g.run.saveData(JSON.stringify({ tx: tx.slice(1), settings: {} }), 1);
  assert.deepEqual(JSON.parse(g.run.loadData(-1).json).tx, tx.slice(1));
  assert.ok(g.largest() <= 9000 && g.total() < 500000, `${g.largest()} ${g.total()}`);
});

test('cartola enviada por correo: se ofrece, se descarga y se descarta', () => {
  const g = fake([{ id: 'c', from: 'Yo <yo@example.com>', subject: 'Cartola diciembre', time: Date.now(), file: { name: 'cartola.pdf', bytes: Buffer.from('%PDF ficticio') } }]);
  const [f] = g.run.syncNow(SINCE).files;
  assert.equal(f.name, 'cartola.pdf');
  assert.equal(Buffer.from(g.run.getFile(f.key), 'base64').toString(), '%PDF ficticio');
  assert.equal(g.run.syncNow(SINCE).files.length, 1);
  assert.equal(g.run.fileDone(f.key).length, 0);
  assert.equal(g.run.syncNow(SINCE).files.length, 0);
  assert.throws(() => g.run.getFile(f.key));
});

test('la revisión automática se activa una sola vez y agrega movimientos', () => {
  const g = fake([transfer('a', '1.000')]);
  g.run.setAuto(true, -1);
  assert.equal(g.run.setAuto(true, -1).auto, true);
  assert.equal(g.triggers().length, 1);
  g.run.syncHourly();
  assert.equal(JSON.parse(g.run.loadData(-1).json).tx.length, 1);
  assert.equal(g.run.setAuto(false, -1).auto, false);
});

test('resumen semanal: se activa, se envía solo a la propia cuenta y no toca la revisión por hora', () => {
  const g = fake([transfer('a', '50.000')]);
  assert.equal(g.run.sendWeekly(), null);
  g.run.syncNow(SINCE); g.run.setAuto(true, 0);
  assert.equal(g.run.setWeekly(true, 0).weekly, true);
  assert.equal(g.run.setWeekly(true, 0).auto, true);
  assert.equal(g.triggers().length, 2);
  g.run.sendWeekly();
  assert.equal(g.sent[0].to, 'prueba@example.com');
  assert.match(g.sent[0].body, /\$50\.000[\s\S]*https:\/\/example\.com\/exec/);
  assert.equal(g.run.setWeekly(false, 0).weekly, false);
  assert.equal(g.triggers().length, 1);
});

test('restaurar un respaldo vuelve a leer los correos que le faltan, sin repetir', () => {
  const g = fake([transfer('a', '50.000'), transfer('b', '7.500')]);
  const r = g.run.syncNow(SINCE), viejo = JSON.parse(r.json);
  viejo.tx.pop();
  g.run.saveData(JSON.stringify(viejo), r.rev);
  assert.equal(g.run.syncNow(SINCE).added, 0);
  g.run.reread(Date.now() - 2 * 864e5);
  g.run.syncHourly();
  assert.equal(JSON.parse(g.run.loadData(-1).json).tx.length, 2);
  assert.equal(g.run.syncNow(SINCE).added, 0);
  assert.deepEqual(Object.keys(g.run.loadData(-1).gmail), ['prueba@example.com']);
});

test('Codigo.gs no usa sintaxis que el editor de Apps Script rechaza', () => {
  const code = build()['Codigo.gs'];
  for (const bad of ['??=', '||=', '&&=']) assert.ok(!code.includes(bad), bad);
});
