// Ejecutar: node --test   (datos ficticios)
const test = require('node:test');
const assert = require('node:assert');
const C = require('../js/core.js');
const mail = (from, subject, text) => C.parseEmail({ id: 'x', from, subject, text, time: Date.UTC(2026, 11, 24, 15) });

test('pago Mercado Pago con tarjeta', () => {
  const t = mail('info@mercadopago.cl', 'Pago aprobado en TIENDA SPA TIENDA SPA', 'Tu pago fue aprobado | # Pagaste $ 150.000 | Santander Crédito **** 1234 |');
  assert.deepStrictEqual([t.amount, t.merchant, t.card], [150000, 'TIENDA SPA', '1234']);
});
test('transferencia propia no es gasto', () => {
  const t = mail('info@mercadopago.cl', '¡Enviamos tu transferencia!', 'Ya enviamos tu transferencia de $ 50.000 Nombre y apellido: *Juan Pérez Soto* Entidad: *Banco*');
  assert.strictEqual(t.merchant, 'Juan Pérez Soto');
  assert.strictEqual(C.classify(t, { ownNames: ['juan perez'] }), 'Interno (no es gasto)');
});
test('Uber: resumen y recibo comparten id', () => {
  const a = mail('noreply@uber.com', 'Tu viaje', '27-12-2026 23:21 Total | $3.595 |');
  const b = mail('noreply@uber.com', 'Tu viaje', '27-12-2026 23:21 Total | $3.595 | Visa ••••1234');
  assert.strictEqual(a.id, b.id);
  assert.ok(b.rank > a.rank);
});
test('DiDi y Nintendo', () => {
  assert.strictEqual(mail('didi@cl.didiglobal.com', 'Tu viaje', 'Total | $5,100 |').amount, 5100);
  assert.strictEqual(mail('no-reply@accounts.nintendo.com', 'Recibo Nintendo: Fondos añadidos a tu cuenta', 'Total: $4.799,00').amount, 4799);
  assert.strictEqual(mail('no-reply@accounts.nintendo.com', 'Confirmación de compra digital', 'Forma de pago: Fondos'), null);
});
test('estado de cuenta: cruza con correo y no duplica al reimportar', () => {
  const rows = C.parseStatementLines([
    'CONCEPCION 27/12/26 UBER TRIP $ 3.595',
    '28/12/26 SUPERMERCADO $ 10.000',
    '28/12/26 SUPERMERCADO $ 10.000',
    '29/12/26 MONTO CANCELADO $ -50.000',
  ], 'Santander');
  assert.strictEqual(rows.length, 4);
  assert.strictEqual(rows[3].type, 'interno');
  const tx = [{ id: 'uber:1', origin: 'correo', date: '2026-12-27', amount: 3595, method: 'Tarjeta 1234' }];
  const r = C.mergeStatement(tx, rows);
  assert.deepStrictEqual([r.added.length, r.matched], [3, 1]);
  assert.strictEqual(C.mergeStatement([...tx, ...r.added], rows).added.length, 0);
});
test('Excel/CSV con cabecera', () => {
  const r = C.parseStatementRows([['Cartola'], ['Fecha', 'Descripción', 'Monto'], ['05/12/2026', 'FARMACIA', '7.990']], 'BancoEstado');
  assert.deepStrictEqual([r[0].amount, r[0].date], [7990, '2026-12-05']);
});

// Formatos bancarios reales, con datos inventados
test('Santander: pagar la tarjeta no es gasto, una cuota de préstamo sí', () => {
  const pay = kind => mail('mensajeria@santander.cl', 'Comprobante pago de crédito',
    `| Pago de cuota de crédito exitosa | | Datos del pago | | | Monto pagado: | $ 12.345 | | Cuota numero: | 111 | | Fecha vencimiento: | 2026-12-11 | | Tipo de crédito: | ${kind} | | Nota: Este E-mail es automático. | entidades autorizadas para emitir Tarjetas de Pago`);
  const card = pay('WORLDMEMBER VISA LATAM PASS'), loan = pay('CREDITO DE CONSUMO');
  assert.deepStrictEqual([card.amount, card.merchant, card.type], [12345, 'Pago WORLDMEMBER VISA LATAM PASS', 'interno']);
  assert.strictEqual(C.classify(card, {}), 'Interno (no es gasto)');
  assert.deepStrictEqual([loan.amount, loan.type], [12345, 'gasto']);
});
test('dinero recibido no es gasto', () => {
  assert.strictEqual(mail('avisodepago@nominas.bancoestado.cl', 'Aviso de Pago a Proveedores',
    '*le informamos que hemos recibido una instrucción de pago con los siguientes datos:* | Nombre | EMPRESA FICTICIA | | Tipo de Pago | Abono en CuentaRUT | | Monto Instruido a Pago | $ 33,000 |'), null);
  assert.strictEqual(mail('mensajeria@santander.cl', 'Transferencia de fondos',
    'nuestro cliente *ANA FICTICIA* ha instruido una transferencia de fondos a su cuenta con el siguiente detalle: | Monto: | $ 27.000 |'), null);
  assert.strictEqual(mail('Info@santander.cl', 'Aviso de Transferencia de Fondos Nro. 1',
    'por instrucción de nuestro cliente EMPRESA SPA hoy hemos realizado una transferencia de fondos hacia su cuenta por $ 27.000'), null);
});
test('aviso bancario genérico: monto con coma de miles y marcado para revisar', () => {
  const t = mail('x@santander.cl', 'Aviso de compra', 'Compra por $ 33,988 en TIENDA FICTICIA el 24/12/2026');
  assert.deepStrictEqual([t.amount, t.merchant, t.review], [33988, 'TIENDA FICTICIA', true]);
});
test('cartola PDF BancoEstado: limpia referencia y cuota, y separa lo que no es gasto', () => {
  const rows = C.parseStatementLines([
    'PERÍODO FACTURADO   25/12/2025   23/01/2026',
    ' 1.TOTAL OPERACIONES   (B)   $7.000',
    ' SANTIAGO   08/01/26   0901 12345678   PAYU   *UBER TRIP   SANTIAGO   $7.000   01/01   $7.000',
    ' 23/01/26   2301 00000000   MANTENCION OPERACION MENSUAL   01/01   $4.000',
    '11/02/26   1102 00123456   MONTO CANCELADO   $-4.500   $-4.500   01/01   $-4.500',
    ' 11/11/26   1111 00000000   DEVOLUCION SALDO ACREEDOR   $4.500   $4.500   01/01   $4.500',
  ], 'BancoEstado');
  assert.deepStrictEqual(rows.map(r => [r.date, r.merchant, r.amount, C.classify(r, {})]), [
    ['2026-01-08', 'PAYU *UBER TRIP SANTIAGO', 7000, 'Transporte'],
    ['2026-01-23', 'MANTENCION OPERACION MENSUAL', 4000, 'Comisiones bancarias'],
    ['2026-02-11', 'MONTO CANCELADO', 4500, 'Interno (no es gasto)'],
    ['2026-11-11', 'DEVOLUCION SALDO ACREEDOR', 4500, 'Interno (no es gasto)'],
  ]);
});
test('cartola sin movimientos se distingue de una no reconocida', () => {
  assert.ok(C.isEmptyStatement(['1.TOTAL (B)   $0', '2.SERVICIOS (C)   $0', '3.CARGOS (D)   $0']));
  assert.ok(!C.isEmptyStatement(['1.TOTAL (B)   $0', '2.SERVICIOS (C)   $0', '3.CARGOS (D)   $4.500']));
  assert.ok(!C.isEmptyStatement(['otro documento']));
});
test('cartola Santander: cuotas, moneda de origen y categorías', () => {
  const rows = C.parseStatementLines([
    ' 23/12/25   CLINICA FICTICIA N/CUOTAS PRECIO   0,00 % $ 1.200.000 $ 1.200.000 12/12 $100.000',
    '30/11/26   LATAM.COM TRES CUOTAS PREC   0,00 % $ 90.000 $ 90.000 01/03 $30.000',
    '866-712-7753   04/12/26   APPLE.COM/BILL CL 5.990,00   $5.990',
    'SANTIAGO   09/12/26 PAYU   *UBER EATS $9.000',
    'CONCEPCION   11/12/26 PRUEBA GASTRONOMIC $8.000',
    'CONCEPCION   11/12/26 C. VERDE CENTRO 599 $7.000',
  ], 'Santander');
  assert.deepStrictEqual(rows.map(r => [r.date, r.merchant, r.amount, r.installment, C.classify(r, {})]), [
    ['2026-11-23', 'CLINICA FICTICIA', 100000, '12/12', 'Salud'],
    ['2026-11-30', 'LATAM.COM', 30000, '01/03', 'Viajes'],
    ['2026-12-04', 'APPLE.COM/BILL', 5990, undefined, 'Entretención'],
    ['2026-12-09', 'PAYU *UBER EATS', 9000, undefined, 'Comida y bebida'],
    ['2026-12-11', 'PRUEBA GASTRONOMIC', 8000, undefined, 'Comida y bebida'],
    ['2026-12-11', 'C. VERDE CENTRO 599', 7000, undefined, 'Salud'],
  ]);
});
const cuota = n => C.parseStatementLines([`30/11/26 TIENDA TRES CUOTAS PREC 0,00 % $ 90.000 $ 90.000 0${n}/03 $30.000`], 'Santander');
const compra = { id: 'mail:1', origin: 'correo', type: 'gasto', date: '2026-11-30', amount: 90000, merchant: 'TIENDA', method: 'Tarjeta 1234' };
test('cada cuota cuenta una vez en su mes y no se suma la compra completa', () => {
  const tx = [{ ...compra }];
  for (const n of [1, 2, 3, 3]) tx.push(...C.mergeStatement(tx, cuota(n)).added);
  assert.deepStrictEqual(tx.map(t => [t.date, t.type]), [['2026-11-30', 'interno'], ['2026-11-30', 'gasto'], ['2026-12-30', 'gasto'], ['2027-01-30', 'gasto']]);
  const later = C.mergeStatement([], cuota(2)).added; // cartola primero, correo después
  C.addEmail(later, compra);
  assert.strictEqual(later[1].type, 'interno');
});
test('sincronizar después de cargar la cartola no duplica', () => {
  const rows = C.parseStatementLines(['SANTIAGO 08/12/26 PAYU *UBER TRIP $3.000', 'SANTIAGO 08/12/26 PAYU *UBER TRIP $3.000'], 'Santander');
  const tx = C.mergeStatement([], rows).added;
  const uber = (id, rank) => ({ id, rank, origin: 'correo', type: 'gasto', date: '2026-12-08', amount: 3000, merchant: 'Uber', method: 'Uber' });
  C.addEmail(tx, uber('uber:1', 1));
  assert.strictEqual(tx.length, 2);
  assert.ok(C.addEmail(tx, uber('uber:1', 2)));    // llega el recibo con tarjeta
  assert.ok(!C.addEmail(tx, uber('uber:1', 1)));
  C.addEmail(tx, uber('uber:2', 1));
  assert.deepStrictEqual(tx.map(t => t.origin), ['correo', 'correo']);
  assert.deepStrictEqual(C.mergeStatement(tx, rows), { added: [], matched: 0 });
});
test('comercios clasificados a pedido', () => {
  const cat = merchant => C.classify({ merchant, type: 'gasto' }, {});
  assert.strictEqual(cat('MALL IIT UDEC 2'), 'Educación');
  assert.deepStrictEqual([cat('NOBLE CORRAL'), cat('MALL PLAZA TREBOL GUANTE')], ['Comida y bebida', 'Compras']);
});
test('Uber Eats es comida y los viajes siguen en transporte', () => {
  const eats = mail('noreply@uber.com', '[Personal] Tu pedido con Uber Eats del martes por la tarde', '08-12-2026 15:36 Gracias por tu pedido Total $9.500');
  const trip = mail('noreply@uber.com', '[Personal] Tu viaje del martes', '08-12-2026 18:00 Total $3.000 Prueba Uber Eats');
  assert.deepStrictEqual([eats.amount, eats.date, C.classify(eats, {}), C.classify(trip, {})], [9500, '2026-12-08', 'Comida y bebida', 'Transporte']);
});
test('una categoría aprendida vale para las próximas cartolas', () => {
  const [row] = C.parseStatementLines(['LAS CONDES 05/01/27 MERPAGO*LOCALFICTICIO $2.500'], 'Santander');
  assert.strictEqual(C.classify(row, { learned: { 'merpago*localficticio': 'Comida y bebida' } }), 'Comida y bebida');
});
const lista = (...dias) => 'Cupo Disponible\n$1.000.000\n* 1234 \nUSD 0,00\n\n' + dias.join('\n');
const pega = (tx, ...dias) => C.mergePending(tx, C.parsePending(lista(...dias), 'Santander'));
const dia28 = 'Lunes 28 de Diciembre 2026\n\nCafe Fictici\n-\n$5.000', dia27 = 'Domingo 27 de Diciembre 2026\n\nPayu *Uber Tr\n-\n$3.000\nPago - Webpay\n+\n$90.000\nSaldo Inicial\n-\n$70.000';
test('por facturar: lee la lista pegada', () => {
  const rows = C.parsePending(lista(dia28, dia27), 'Santander');
  assert.deepStrictEqual(rows.map(r => [r.date, r.merchant, r.amount, r.type]), [
    ['2026-12-28', 'Cafe Fictici', 5000, 'gasto'], ['2026-12-27', 'Payu *Uber Tr', 3000, 'gasto'], ['2026-12-27', 'Pago - Webpay', 90000, 'interno']]);
  assert.strictEqual(C.classify({ merchant: 'Payu *Uber Ea', type: 'gasto' }, {}), 'Comida y bebida');
});
test('por facturar: volver a pegar actualiza y la cartola lo reemplaza', () => {
  const tx = [];
  pega(tx, dia28, dia27);
  tx.find(t => t.amount === 5000).category = 'Salud';
  pega(tx, dia28, dia27);
  assert.strictEqual(tx.length, 3);
  pega(tx, dia28.replace('5.000', '5.500')); // corrige el 28 y no toca el 27
  assert.deepStrictEqual(tx.map(t => t.amount).sort(), [3000, 5500, 90000].sort());
  tx.find(t => t.amount === 5500).category = 'Salud';
  const st = C.parseStatementLines(['SANTIAGO 28/12/26 CAFE FICTICIO SPA $5.500', 'SANTIAGO 28/12/26 PAYU *UBER TRIP $3.000', '27/12/26 MONTO CANCELADO $ -90.000'], 'Santander');
  tx.push(...C.mergeStatement(tx, st).added);
  assert.ok(tx.length === 3 && tx.every(t => t.origin === 'estado de cuenta'));
  assert.strictEqual(tx.find(t => t.amount === 5500).category, 'Salud');
  pega(tx, 'Lunes 28 de Diciembre 2026\nPayu *Uber Tr\n-\n$3.000'); // lista vieja después de la cartola
  assert.strictEqual(tx.length, 3);
});
test('por facturar + correo + cartola es un solo gasto, en cualquier orden', () => {
  const uber = { id: 'uber:1', rank: 2, origin: 'correo', type: 'gasto', date: '2026-12-27', amount: 3000, merchant: 'Uber', method: 'Tarjeta 1234' };
  const dia = 'Domingo 27 de Diciembre 2026\nPayu *Uber Tr\n-\n$3.000';
  const st = C.parseStatementLines(['SANTIAGO 28/12/26 PAYU *UBER TRIP $3.000'], 'Santander');
  const steps = { p: tx => pega(tx, dia), c: tx => C.addEmail(tx, { ...uber }), s: tx => tx.push(...C.mergeStatement(tx, st).added) };
  for (const order of ['pcs', 'cps', 'pscp', 'ppcps', 'cpps']) {
    const tx = [];
    for (const k of order) steps[k](tx);
    assert.strictEqual(tx.filter(t => t.type === 'gasto').length, 1, order);
    assert.ok(!tx[0].pendingWith, order);
  }
});
test('por facturar: una compra que termina en cuotas no se suma completa', () => {
  const tx = [];
  pega(tx, 'Lunes 30 de Noviembre 2026\nTienda\n-\n$90.000');
  tx.push(...C.mergeStatement(tx, cuota(1)).added);
  assert.deepStrictEqual(tx.map(t => t.amount), [30000]);
});
test('posibles duplicados: avisa entre fuentes, respeta la decisión y no vuelve', () => {
  const mp = { id: 'mail:9', origin: 'correo', type: 'gasto', date: '2026-12-26', amount: 8000, merchant: 'TIENDA SPA', method: 'Mercado Pago' };
  const dia = 'Sábado 26 de Diciembre 2026\nMerpago*tienda\n-\n$8.000\nBus\n-\n$500\nBus\n-\n$500';
  const tx = [{ ...mp }];
  pega(tx, dia);
  const pairs = C.possibleDuplicates(tx);
  assert.strictEqual(pairs.length, 1); // dos pasajes iguales de la misma lista no son sospechosos
  assert.strictEqual(C.possibleDuplicates(tx, [pairs[0].map(t => t.id).join('|')]).length, 0);
  C.joinDuplicate(tx, ...pairs[0]);
  pega(tx, dia);
  tx.push(...C.mergeStatement(tx, C.parseStatementLines(['LAS CONDES 27/12/26 MERPAGO*TIENDA $8.000'], 'Santander')).added);
  assert.deepStrictEqual([tx.filter(t => t.amount === 8000).length, C.possibleDuplicates(tx).length], [1, 0]);
});
test('posibles duplicados: por facturar cuyo monto final cambió', () => {
  const tx = [];
  pega(tx, 'Sábado 26 de Diciembre 2026\nLocal Ficticio\n-\n$10.000');
  tx.push(...C.mergeStatement(tx, C.parseStatementLines(['SANTIAGO 26/12/26 LOCAL FICTICIO SPA $11.000'], 'Santander')).added);
  const pairs = C.possibleDuplicates(tx);
  assert.strictEqual(pairs.length, 1);
  C.joinDuplicate(tx, ...pairs[0]);
  assert.deepStrictEqual(tx.map(t => t.amount), [11000]);
});
test('una transferencia a persona usa la categoría aprendida', () => {
  const t = mail('info@mercadopago.cl', '¡Enviamos tu transferencia!', 'Ya enviamos tu transferencia de $ 90.000 Datos del beneficiario Nombre y apellido: Ana Fictícia Entidad: Banco');
  assert.strictEqual(C.classify(t, {}), 'Por confirmar');
  assert.strictEqual(C.classify({ ...t, category: 'Otros' }, {}), 'Otros');
  assert.strictEqual(C.classify(t, { learned: { 'ana ficticia': 'Arriendo' } }), 'Arriendo');
});
test('ingresos y límites', () => {
  assert.deepStrictEqual(C.incomeFor({ '2026-11': 100, '2027-01': 300 }, '2026-12'), { amount: 100, estimated: true });
  assert.strictEqual(C.incomeFor({ '2026-10': 100, '2026-11': 120, '2026-12': 300 }, '2027-01').amount, 100); // un bono no se repite
  assert.strictEqual(C.incomeFor({ '2026-11': 100 }, '2026-10'), null);
  assert.deepStrictEqual(C.budgetAlerts({ Salud: 80, Viajes: 150, Compras: 10 }, { Salud: 100, Viajes: 100, Compras: 100 }).map(a => [a.cat, a.over]), [['Viajes', true], ['Salud', false]]);
});
test('no une gastos pagados con tarjetas distintas', () => {
  const correo = card => ({ id: 'mail:' + card, origin: 'correo', type: 'gasto', date: '2026-12-26', amount: 4000, merchant: 'TIENDA', method: 'Tarjeta ' + card, card });
  const texto = '* 1234 \nSábado 26 de Diciembre 2026\nTienda\n-\n$4.000';
  const cartola = nro => C.parseStatementLines([nro, 'SANTIAGO 26/12/26 TIENDA $4.000'], 'Santander');
  for (const nro of ['XXXX XXXX XXXX 1234 VISA', 'XXXX XXX5 0305 1234', 'MOVIMIENTOS TARJETA XXXX-1234']) assert.strictEqual(cartola(nro)[0].card, '1234', nro);
  for (const [card, total] of [['1234', 1], ['9999', 2]]) {
    const a = [correo(card)]; C.mergePending(a, C.parsePending(texto, 'Santander'));
    const b = C.parsePending(texto, 'Santander'); C.addEmail(b, correo(card));
    const c = [correo(card)]; c.push(...C.mergeStatement(c, cartola('XXXX-1234')).added);
    for (const tx of [a, b, c]) assert.deepStrictEqual([tx.length, C.possibleDuplicates(tx).length], [total, 0], card);
  }
});

test('el comentario sobrevive a cada cruce', () => {
  // Por facturar -> lista pegada de nuevo -> cartola.
  const tx = [];
  pega(tx, dia28);
  Object.assign(tx[0], { note: 'con amigos', category: 'Viajes' });
  pega(tx, dia28);
  assert.deepStrictEqual([tx.length, tx[0].note, tx[0].category], [1, 'con amigos', 'Viajes']);
  tx.push(...C.mergeStatement(tx, [{ origin: 'estado de cuenta', type: 'gasto', date: '2026-12-28', amount: 5000, merchant: 'CAFE FICTICIO', method: 'Santander' }]).added);
  assert.deepStrictEqual([tx.length, tx[0].origin, tx[0].note], [1, 'estado de cuenta', 'con amigos']);

  // Compra en cuotas: pasa del aviso a la primera cuota y de ahí a las siguientes.
  const cuotas = [{ ...compra, note: 'regalo' }];
  for (const n of [1, 2]) cuotas.push(...C.mergeStatement(cuotas, cuota(n)).added);
  assert.deepStrictEqual(cuotas.filter(t => t.installment).map(t => t.note), ['regalo', 'regalo']);

  // Unión manual de un posible duplicado.
  const a = { ...compra }, b = { ...compra, id: 'st:1', origin: 'estado de cuenta', note: 'escritorio' }, par = [a, b];
  C.joinDuplicate(par, a, b);
  assert.deepStrictEqual([par.length, par[0].note], [1, 'escritorio']);
});

test('cuotas: las marcadas a mano y las de la cartola se reparten por mes', () => {
  const tx = [];
  pega(tx, dia28);
  tx[0].split = 3;
  pega(tx, dia28); // volver a pegar la lista no pierde la marca
  const filas = C.expand(tx);
  assert.deepStrictEqual(filas.map(t => [t.date, t.amount, t.installment, !!t.projected]),
    [['2026-12-28', 1667, '01/03', false], ['2027-01-28', 1667, '02/03', true], ['2027-02-28', 1666, '03/03', true]]);
  assert.strictEqual(filas[1].src, tx[0]);
  assert.strictEqual(tx[0].amount, 5000);

  // La cartola trae la cuota 1 y luego la 2: siempre suman el total, sin repetir.
  const real = [{ ...compra, origin: 'por facturar', method: 'Santander', split: 3 }];
  for (const n of [1, 2]) {
    real.push(...C.mergeStatement(real, cuota(n)).added);
    const e = C.expand(real);
    assert.deepStrictEqual([e.length, e.reduce((s, t) => s + t.amount, 0), e.filter(t => t.projected).length], [3, 90000, 3 - n]);
  }
  // Si la cartola la trae completa, la marca se descarta.
  const una = [{ ...compra, origin: 'por facturar', method: 'Santander', split: 3 }];
  una.push(...C.mergeStatement(una, [{ origin: 'estado de cuenta', type: 'gasto', date: '2026-11-30', amount: 90000, merchant: 'TIENDA', method: 'Santander' }]).added);
  assert.deepStrictEqual(C.expand(una).map(t => [t.amount, t.split]), [[90000, undefined]]);
});

test('gastos fijos, cierre estimado y comparación', () => {
  const fijos = [{ key: 'arrendadora', name: 'Arriendo', amount: 350000, day: 5 }, { key: 'club', name: 'Club', amount: 100000, day: 31 }];
  const filas = [{ date: '2026-02-04', merchant: 'Arrendadora', amount: 300000 }, { date: '2026-01-04', merchant: 'Club', amount: 100000 }];
  assert.deepStrictEqual(C.fixedStatus(fijos, filas, '2026-02').map(f => [f.name, f.paid, f.left, f.date]),
    [['Arriendo', 300000, 50000, '2026-02-05'], ['Club', 0, 100000, '2026-02-28']]);
  // 100.000 variables en 10 días, 300.000 fijos y 50.000 por pagar, en un mes de 30 días.
  assert.deepStrictEqual(C.forecast({ total: 400000, steady: 300000, pending: 50000, date: '2026-04-10' }), { end: 650000, daysLeft: 21 });
  assert.deepStrictEqual(C.compareSums({ A: 10, B: 5, C: 1 }, { A: 4, D: 8, C: 1 }), [{ cat: 'D', diff: -8 }, { cat: 'A', diff: 6 }, { cat: 'B', diff: 5 }]);
});

test('un viaje de madrugada (hora de un dígito) no se cuenta dos veces', () => {
  const tx = [];
  C.addEmail(tx, { ...C.parseEmail({ id: 'a', from: 'noreply@uber.com', subject: 'Tu viaje', text: '13-12-2026 1:07 Total $5.000', time: Date.now() }) });
  C.addEmail(tx, { ...C.parseEmail({ id: 'b', from: 'noreply@uber.com', subject: 'Tu viaje', text: '13-12-2026 1:07 Total $5.000 Visa ••••1234', time: Date.now() }) });
  assert.equal(tx.length, 1);
  assert.equal(tx[0].id, 'uber:2026121301:07');
});

test('una devolución resta de su gasto fijo y no se cruza con compras', () => {
  const paid = { id: 'a', origin: 'correo', type: 'gasto', date: '2026-12-05', amount: 20000, merchant: 'Seguro', method: 'Tarjeta 1234' };
  const back = { id: 'b', origin: 'a mano', type: 'devolucion', date: '2026-12-06', amount: -5000, merchant: 'Seguro', method: 'Devolución' };
  assert.equal(C.fixedStatus([{ key: 'seguro', amount: 20000, day: 5 }], C.expand([paid, back]), '2026-12')[0].left, 5000);
  assert.deepEqual(C.possibleDuplicates([paid, back]), []);
  assert.equal(C.classify(back, { learned: { seguro: 'Salud' } }), 'Salud');
});

test('próximos meses: fijos, cuotas y promedio de básicos sin contar nada dos veces', () => {
  const settings = { learned: { dueno: 'Arriendo', luz: 'Hogar y servicios' } }, g = (date, amount, merchant, more) => ({ id: date + merchant, origin: 'correo', type: 'gasto', method: 'X', date, amount, merchant, ...more });
  const tx = [g('2026-09-10', 5000, 'Luz'), g('2026-10-10', 30000, 'Luz'), g('2026-11-10', 60000, 'Luz'), g('2026-12-10', 999, 'Luz'),
    g('2026-11-05', 300000, 'Dueno'), g('2026-11-06', 80000, 'Restaurant'), g('2026-12-01', 90000, 'Tienda', { split: 3 })];
  const rows = C.expand(tx).map(t => ({ t, cat: C.classify(t, settings) })), fixed = [{ key: 'dueno', amount: 300000, day: 5 }];
  const { base, months } = C.outlook(rows, fixed, '2026-12-28', 3);
  assert.deepEqual(base, ['2026-10', '2026-11']); // septiembre empieza a medias
  assert.deepEqual(months.map(({ items, ...m }) => m), [
    { month: '2027-01', fixed: 300000, quotas: 30000, basic: 45000, total: 375000 },
    { month: '2027-02', fixed: 300000, quotas: 30000, basic: 45000, total: 375000 },
    { month: '2027-03', fixed: 300000, quotas: 0, basic: 45000, total: 345000 }]);
  assert.equal(C.outlook([], [], '2026-12-28', 1).months[0].total, 0);
});

test('ahorro: lo que queda por mes, cambio del total y plan para la meta', () => {
  const x = (date, amount, cat = 'Otros') => ({ cat, t: { date, amount } });
  assert.deepEqual(C.balances([x('2026-10-03', 700), x('2026-11-03', 1200), x('2026-11-04', 999, C.INTERNAL)], { '2026-10': 1000, '2026-11': 1000 }, ['2026-09', '2026-10', '2026-11']),
    [{ month: '2026-10', income: 1000, spent: 700, left: 300 }, { month: '2026-11', income: 1000, spent: 1200, left: -200 }]);
  const accounts = [{ amount: 500, history: { '2026-10': 400, '2026-12': 500 } }, { amount: 9000, history: { '2026-12': 9000 } }];
  assert.equal(C.savingsChange(accounts, '2026-12'), 100); // la cuenta nueva no es un aumento
  assert.equal(C.savingsChange([accounts[1]], '2026-12'), null);
  assert.deepEqual(C.goalPlan({ amount: 1000, date: '2027-03-31' }, 400, '2026-12-28'), { left: 600, months: 3, perMonth: 200, late: false });
  assert.equal(C.goalPlan({ amount: 1000, date: '2026-11-30' }, 400, '2026-12-28').late, true);
  assert.equal(C.goalPlan({ amount: 100, date: '2026-11-30' }, 400, '2026-12-28').left, 0);
});

test('suscripciones: cobro mensual parecido, no un comercio al que se va seguido', () => {
  const g = (date, amount, merchant) => ({ cat: 'Otros', t: { type: 'gasto', date, amount, merchant } });
  const rows = [g('2026-10-11', 9000, 'Reloj'), g('2026-11-11', 9100, 'Reloj'), g('2026-12-11', 9500, 'Reloj'),
    ...['10-13', '10-20', '11-02', '11-16', '11-24', '12-07', '12-14'].map(d => g('2026-' + d, 2500, 'Bus')),
    g('2026-12-08', 5000, 'NETFLIX'), g('2026-08-08', 5000, 'Spotify'), g('2026-12-05', 300, 'Arrendador')];
  assert.deepEqual(C.subscriptions(rows, [], '2026-12-28').map(x => [x.merchant, x.amount, x.monthly]), [['Reloj', 9500, true], ['NETFLIX', 5000, false]]);
  assert.deepEqual(C.subscriptions(rows, [], '2026-12-28', ['netflix', 'reloj']), []);
});

test('resumen semanal: semana, límite, avisos y pagos que vienen aunque cambie el mes', () => {
  const g = (date, amount, merchant, more) => ({ id: date + merchant, origin: 'correo', type: 'gasto', method: 'X', date, amount, merchant, ...more });
  const { subject, text } = C.weeklySummary({ tx: [g('2026-12-10', 60000, 'Tienda', { split: 3 }), g('2026-12-22', 1200000, 'Pizza'), g('2026-12-28', 700, 'Raro')],
    settings: { limit: 1000000, budgets: { 'Comida y bebida': 1000000 }, fixed: [{ key: 'casa', name: 'Casa', amount: 300000, day: 3 }] } }, '2026-12-28');
  assert.equal(subject, 'Tus gastos: $1.200.000 en los últimos 7 días');
  assert.match(text, /\(21-12 al 27-12\)/);
  assert.match(text, /llevas \$1\.220\.700 de un límite de \$1\.000\.000\. Te pasaste por \$220\.700/);
  assert.match(text, /Comida y bebida: te pasaste por \$200\.000/);
  assert.match(text, /- 03-01 Casa: \$300\.000/);
  assert.match(text, /2 gastos del mes por confirmar/);
});

test('Uber: un viaje cobrado en varios cargos cuenta una sola vez, en cualquier orden', () => {
  const resumen = () => mail('noreply@uber.com', 'Tu viaje', '10-12-2026 5:18 Total | $3.800 |');
  const recibo = () => mail('noreply@uber.com', 'Tu viaje', '10-12-2026 5:18 Total | $3.800 | Pagos | Visa ••••1234 (mi tarjeta) | $500 | 10-12-2026 5:39 | Visa ••••1234 (mi tarjeta) | $3.300 |');
  assert.deepStrictEqual(recibo().charges, [500, 3300]);
  assert.strictEqual(mail('noreply@uber.com', 'Tu viaje', '10-12-2026 5:18 Total $3.800 Visa ••••1234 $3.800').charges, undefined);
  const cartola = () => C.parseStatementLines(['XXXX XXXX XXXX 1234 VISA', 'SANTIAGO 10/12/26 PAYU *UBER TRIP $500', 'SANTIAGO 10/12/26 PAYU *UBER TRIP $3.300', 'SANTIAGO 10/12/26 TIENDA $500'], 'Santander');
  const lista = () => cartola().map(r => ({ ...r, origin: 'por facturar' }));
  const pasos = {
    resumen: tx => C.addEmail(tx, resumen()), recibo: tx => C.addEmail(tx, recibo()),
    cartola: tx => tx.push(...C.mergeStatement(tx, cartola()).added), lista: tx => C.mergePending(tx, lista()),
  };
  const ordenes = xs => xs.length < 2 ? [xs] : xs.flatMap((x, i) => ordenes(xs.filter((_, j) => j !== i)).map(r => [x, ...r]));
  for (const orden of [...ordenes(['resumen', 'recibo', 'cartola', 'lista']), ...ordenes(['recibo', 'cartola']), ...ordenes(['recibo', 'lista'])]) {
    const tx = [];
    for (const vuelta of [1, 2]) {
      for (const paso of orden) pasos[paso](tx);
      assert.strictEqual(tx.reduce((s, t) => s + t.amount, 0), 4300, orden.join(' > ') + ' vuelta ' + vuelta);
      assert.strictEqual(tx.length, 2, orden.join(' > ') + ' vuelta ' + vuelta);
    }
  }
});

test('Uber: un cobro suelto, como el de una cancelación, sigue contando', () => {
  const tx = [];
  C.addEmail(tx, mail('noreply@uber.com', 'Tu viaje', '10-12-2026 5:18 Total $3.800 Visa ••••1234 $500 Visa ••••1234 $3.300'));
  tx.push(...C.mergeStatement(tx, C.parseStatementLines(['SANTIAGO 10/12/26 PAYU *UBER TRIP $500', 'SANTIAGO 10/12/26 PAYU *UBER TRIP $3.300', 'SANTIAGO 11/12/26 PAYU *UBER TRIP $1.500'], 'Santander')).added);
  assert.deepStrictEqual(tx.map(t => t.amount), [3800, 1500]);
});

test('próximos meses: los vuelos son básicos y sus cuotas pendientes no se cuentan dos veces', () => {
  const x = (date, amount, merchant, cat, extra) => ({ cat, t: { date, amount, merchant, type: 'gasto', ...extra } });
  const rows = [x('2026-08-01', 1, 'Tienda', 'Compras'), x('2026-09-10', 90000, 'LATAM.COM', 'Viajes'), x('2026-10-10', 60000, 'JETSMART AIRLINES', 'Viajes', { installment: '1/3' }),
    x('2026-10-11', 50000, 'Hotel', 'Viajes'), x('2026-11-05', 30000, 'Bus', 'Transporte'),
    x('2027-01-10', 20000, 'LATAM.COM', 'Viajes', { projected: true, installment: '2/3' }), x('2027-02-10', 90000, 'LATAM.COM', 'Viajes', { projected: true, installment: '3/3' })];
  const { months } = C.outlook(rows, [], '2026-12-28', 3);
  assert.deepStrictEqual(months.map(m => [m.basic, m.quotas, m.total]), [[40000, 20000, 60000], [10000, 90000, 100000], [60000, 0, 60000]]);
});
