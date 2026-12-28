# Mis gastos

Web estática: lee avisos de gastos en Gmail (solo lectura), los categoriza con reglas y cruza estados de cuenta.
Sin servidor y sin IA. Los datos quedan en tu navegador (`localStorage`).

## 1. Publicar en GitHub Pages
1. Crea un repositorio y sube el contenido de esta carpeta.
2. Settings > Pages > Deploy from a branch > `main` / root.
3. Anota la URL (`https://USUARIO.github.io`).

GitHub Pages en plan gratuito exige repositorio público. El código no trae datos personales; no subas respaldos ni cartolas.

## 2. Acceso a Gmail (una sola vez)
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
- **Por confirmar**: lo que la app no reconoce suma como gasto y queda ahí hasta que elijas su categoría.
- **Límites**: el aviso aparece al abrir la app, desde el 80% del límite. No hay notificaciones al teléfono.
- **Duplicados**: lo claro se une solo (mismo monto, ±3 días). Lo dudoso aparece en "Posibles duplicados" y decides tú.
- Compras por facturar (Santander): copia la lista desde el banco y pégala en la app. Cada vez reemplaza la anterior, y al cargar la cartola se cruzan por monto y fecha (±3 días). Si el monto final cambió, el movimiento queda marcado `por facturar`: revísalo.
- Compras en cuotas: cada cuota cuenta en su mes, no el total de la compra.
- La cartola en dólares (internacional) no está probada.
- `localStorage` está compartido entre todas las páginas de `USUARIO.github.io`: no publiques ahí código de terceros.
- Descarga un respaldo de vez en cuando.
