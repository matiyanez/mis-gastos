# Mis gastos

Web estática (sin build ni servidor) que lee avisos de gastos en Gmail y cruza estados de cuenta. Ver README.md.

## Restricciones
- Debe funcionar en GitHub Pages, sin usar IA ni APIs pagadas al ejecutarse.
- El repo puede ser público: nunca subir datos personales, correos reales, cartolas ni respaldos. Pruebas solo con datos ficticios.
- Mostrar datos externos con textContent, nunca como HTML.

## Estructura
- `js/core.js`: lectores de correo y cartola, cruce y categorías (lógica pura)
- `js/app.js`: Gmail (OAuth en el navegador), importación e interfaz
- `js/icons.js`: íconos y color por categoría (Lucide, licencia ISC); una categoría nueva necesita el suyo
- `apps-script/servidor.js`: servidor de la versión en Google Apps Script (Gmail, guardado y revisión cada hora)
- `apps-script/Codigo.gs` e `Index.html`: generados con `node tools/build-apps-script.js`; no editar a mano y regenerar tras cada cambio
- `tests/`: `node --test`; `google-ficticio.js` imita los servicios de Google

## Pendiente
- Probar la versión de Apps Script en una cuenta real (solo se probó con Google simulado).
- Probar la sincronización real con un Client ID propio.
- Cartola PDF de BancoEstado: probada con cartolas nacionales reales. Cartola nacional de Santander: probada con una real, incluidas cuotas. Falta la cartola internacional (dólares) de ambos.
- Avisos de compra o transferencia enviada de ambos bancos: sin muestras reales (quedan "por revisar").

## Formatos ya vistos en correos reales
- Santander web, `Por facturar` (texto pegado): día, comercio cortado a unos 15 caracteres, signo y monto.
- Santander `Comprobante pago de crédito`: pago de tarjeta = interno; cuota de préstamo = gasto.
- Santander `Transferencia de fondos` y BancoEstado `Aviso de Pago a Proveedores`: dinero recibido, se ignora.
- BancoEstado envía la cartola Visa cada mes desde `eeccvirtual.cl` como `EECCvirtual.pdf`; la app no la descarga, se carga a mano.
