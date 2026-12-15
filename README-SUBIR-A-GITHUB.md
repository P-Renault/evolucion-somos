# NUVORA · Web Push WhatsApp — archivos para publicar

Este paquete reúne los archivos de la integración Web Push y reemplaza `supabase-config.js` por una versión con la clave pública VAPID corregida.

## Contenido
- `crm.html`
- `supabase-config.js` (clave pública VAPID corregida; no contiene la clave privada)
- `sw.js`
- `whatsapp-webhook/index.ts`
- `supabase/functions/whatsapp-push-send/index.ts`
- `NV-WA-PUSH-01.sql`

## Publicación en GitHub
Sube los archivos respetando exactamente las rutas y sobrescribiendo los archivos existentes. No cambies sus nombres ni muevas `sw.js` o `supabase-config.js` fuera de la raíz pública del sitio.

## Configuración privada pendiente en Supabase
La clave privada VAPID NO está incluida en este ZIP y nunca debe subirse a GitHub. Para completar el envío remoto, configura en Supabase → Project Settings → Edge Functions → Secrets estos tres secretos, usando la pareja VAPID generada para esta instalación:
- `VAPID_PUBLIC_KEY`: debe coincidir exactamente con `vapidPublicKey` de `supabase-config.js`.
- `VAPID_PRIVATE_KEY`: clave privada correspondiente (mantener secreta; no publicar).
- `VAPID_SUBJECT`: correo de soporte en formato `mailto:...`.

Después de publicar el frontend, abre el CRM en Chrome Android, recarga el sitio y pulsa “Activar notificaciones”.

## Importante
El SQL de este paquete es el esquema inicial de la integración. Si ya fue aplicado en el proyecto, no es necesario ejecutarlo otra vez. La asociación del `phone_number_id` con el workspace se configuró directamente en Supabase durante esta sesión.


## Corrección VAPID V2
- Esta versión incluye una clave pública VAPID P-256 válida (65 bytes, punto no comprimido, prefijo 0x04) en `supabase-config.js`.
- La clave privada NO está incluida en este ZIP. Está en el archivo separado `NUVORA-WA-PUSH-SECRETOS-VAPID-NO-SUBIR.txt`; configura sus valores en Supabase Edge Function Secrets y nunca lo subas a GitHub.
- Secretos requeridos: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT`. La pública debe coincidir exactamente con la de `supabase-config.js`.
- Después de publicar el frontend, recarga el sitio y vuelve a pulsar Activar notificaciones.
