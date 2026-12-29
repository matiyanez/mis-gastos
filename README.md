# Mis gastos

Web estática: lee avisos de gastos en Gmail (solo lectura), los categoriza con reglas y cruza estados de cuenta.
Sin servidor y sin IA. En GitHub Pages los datos quedan en tu navegador (`localStorage`).

Hay dos formas de usarla con el mismo código: dentro de Google Apps Script (privada, sincroniza sola) o como página en GitHub Pages.

## Opción A: Google Apps Script
Corre en tu cuenta de Google, solo la abres tú y no necesita Client ID. Los datos quedan en tu cuenta (propiedades del script).
1. En https://script.google.com, con la cuenta que recibe los avisos: **Nuevo proyecto**.
2. **Configuración del proyecto** > activa **Mostrar el archivo de manifiesto "appsscript.json" en el editor**.
3. En el editor, reemplaza el contenido de `Código.gs` por [`apps-script/Codigo.gs`](apps-script/Codigo.gs) y el de `appsscript.json` por [`apps-script/appsscript.json`](apps-script/appsscript.json).
4. **+** > **HTML**, nombre `Index`, y pega [`apps-script/Index.html`](apps-script/Index.html). Guarda.
5. **Implementar** > **Nueva implementación** > **Aplicación web**: ejecutar como **Yo**, acceso **Solo yo**. Autoriza: pide leer Gmail, crear las tareas automáticas y enviarte a ti el resumen semanal.
6. Abre el enlace que termina en `/exec`.

Para actualizar: pega los archivos nuevos (también `appsscript.json`, si cambió: Google pedirá autorizar de nuevo) y en **Implementar > Administrar implementaciones** edita la actual con **Nueva versión** (así se mantiene el enlace).

Cartolas: envíalas a esa cuenta con el asunto `cartola` y el archivo adjunto. Al sincronizar, la app ofrece revisarlas; la clave del PDF se pide cada vez y no se guarda.

## Opción B: GitHub Pages
### 1. Publicar
1. Crea un repositorio y sube el contenido de esta carpeta.
2. Settings > Pages > Deploy from a branch > `main` / root.
3. Anota la URL (`https://USUARIO.github.io`).

GitHub Pages en plan gratuito exige repositorio público. El código no trae datos personales; no subas respaldos ni cartolas.

### 2. Acceso a Gmail (una sola vez)
En https://console.cloud.google.com:
1. Crea un proyecto y habilita **Gmail API**.
2. Pantalla de consentimiento OAuth: tipo **External**, estado **Testing**, y agrégate como *test user*.
3. Credenciales > Crear > **ID de cliente OAuth** > Aplicación web.
4. En *Authorized JavaScript origins* pon `https://USUARIO.github.io` (sin ruta) y `http://localhost:8000`.
5. Copia el Client ID en **Ajustes** de la app. No necesitas *client secret*.

Google mostrará un aviso de app no verificada (es la tuya) y pedirá autorizar de nuevo cuando venza la sesión.

### Opcional: un Gmail solo para gastos
1. Crea la cuenta nueva y activa la verificación en dos pasos.
2. En tu Gmail habitual: Configuración > Reenvío y correo POP/IMAP > agrega la cuenta nueva y confirma el código.
3. Crea un filtro con esta búsqueda en *De* y elige **Reenviar a** la cuenta nueva:
   `info@mercadopago.cl OR noreply@uber.com OR didi@cl.didiglobal.com OR no-reply@accounts.nintendo.com OR santander.cl OR bancoestado.cl OR eeccvirtual.cl`
4. Usa la cuenta nueva como *test user* y elígela al sincronizar.

Los filtros solo reenvían lo que llega desde ese momento. No reenvíes a mano: cambia el remitente y la app no reconoce el aviso.

## Probar en tu computador
    python3 -m http.server 8000
    node --test

## Límites
- Mercado Pago, Uber, DiDi y Nintendo se escribieron con correos reales. De Santander, también el pago de tarjeta. El dinero recibido se ignora. Los demás avisos de Santander y BancoEstado son genéricos: revisa la vista previa antes de importar.
- BancoEstado manda la cartola Visa por correo (`EECCvirtual.pdf`, con clave: el mismo correo explica cuál es): descárgala y súbela con **Cargar estado de cuenta**.
- Si un PDF no se reconoce, prueba Excel/CSV.
- **Ahorro**: anota tus ingresos de cada mes. El resultado solo es real si están todos tus gastos (también efectivo, débito y transferencias).
- **Devoluciones**: con el botón + elige *Devolución*. Resta de su categoría en el mes en que la recibes.
- **Ahorro**: anota a mano el saldo de cada cuenta o inversión y actualízalo cuando quieras; la app guarda un saldo por mes. No se conecta a bancos ni corredoras.
- **Suscripciones**: se detectan cobros del mismo comercio, cada 26 a 35 días y por un monto parecido (3 veces o más), y algunos servicios conocidos. Puedes descartar las que no lo sean.
- **Resumen semanal**: solo en Apps Script. Se activa en Ajustes y llega los lunes a tu propia cuenta.
- **Resumen por partes**: arriba, lo gastado día a día frente al mes anterior y a tu límite; al pasar el dedo se lee cada día. Debajo, *Este mes*, *Historial* y *Próximos*. La carga de datos está en Ajustes > Actualizar.
- **Cambiar nombre**: toca un movimiento para ponerle un nombre claro al comercio; vale para todos los suyos y no cambia los datos originales.
- **Ocultar montos**: el ojo junto al total, en Resumen y en Ahorro, tapa todos los montos y deja porcentajes, para mostrar la app. Se recuerda al volver a abrirla. Los comercios, personas y comentarios siguen visibles, y lo que descargas trae los montos.
- **Por confirmar**: lo que la app no reconoce suma como gasto y queda ahí hasta que elijas su categoría.
- **Límites**: el aviso aparece al abrir la app, desde el 80% del límite. No hay notificaciones al teléfono.
- **Duplicados**: lo claro se une solo (mismo monto, ±3 días). Lo dudoso aparece en "Posibles duplicados" y decides tú.
- Compras por facturar (Santander): copia la lista desde el banco y pégala en la app. Cada vez reemplaza la anterior, y al cargar la cartola se cruzan por monto y fecha (±3 días). Si el monto final cambió, el movimiento queda marcado `por facturar`: revísalo.
- Compras en cuotas: cada cuota cuenta en su mes, no el total de la compra. Las cuotas que aún no trae una cartola se estiman, y cuentan desde su día.
- Próximos meses: suma gastos fijos, cuotas y un aproximado de básicos (hogar y servicios, supermercado, transporte y vuelos), que es el promedio de los últimos 3 meses completos. No estima comidas ni compras.
- Gastos fijos: se dan por pagados con los movimientos del mismo comercio o persona en ese mes.
- La cartola en dólares (internacional) no está probada.
- `localStorage` está compartido entre todas las páginas de `USUARIO.github.io`: no publiques ahí código de terceros.
- Descarga un respaldo de vez en cuando.
