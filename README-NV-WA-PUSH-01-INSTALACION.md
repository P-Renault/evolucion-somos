# NUVORA WA PUSH 01 · Instalación

## Archivos
- `crm.html`: controles para activar, probar y desactivar notificaciones del dispositivo.
- `sw.js`: Service Worker para recibir push y abrir el CRM al tocar la alerta.
- `whatsapp-webhook/index.ts`: dispara la notificación después de guardar el mensaje; un fallo push no bloquea WhatsApp.
- `supabase/functions/whatsapp-push-send/index.ts`: envío Web Push con VAPID.
- `NV-WA-PUSH-01.sql`: tablas, índices y RLS.

## 1. Ejecutar SQL
Ejecuta `NV-WA-PUSH-01.sql` en Supabase SQL Editor.

## 2. Generar claves VAPID
Genera un par VAPID (por ejemplo con `npx web-push generate-vapid-keys`). En Supabase Edge Function Secrets configura:
- `VAPID_PUBLIC_KEY` = clave pública
- `VAPID_PRIVATE_KEY` = clave privada
- `VAPID_SUBJECT` = `mailto:soporte@somossoftware.cl` (o correo de soporte válido)
La clave pública también se configura en `supabase-config.js` como `vapidPublicKey`. La clave privada nunca se publica.

## 3. Vincular el número de WhatsApp al workspace
Obtén el `phone_number_id` real desde Meta/WhatsApp Cloud API y ejecuta, sustituyendo el valor si fuera distinto:
```sql
insert into public.wa_push_channels(phone_number_id, workspace_id, enabled)
values ('TU_PHONE_NUMBER_ID', '677b0b3c-5fb2-4309-adb4-be7d50b3faae', true)
on conflict (phone_number_id) do update set workspace_id=excluded.workspace_id, enabled=true;
```
No uses el número telefónico visible; debe ser el identificador `phone_number_id` de Meta.

## 4. Desplegar Edge Functions
Despliega `whatsapp-push-send` y vuelve a desplegar `whatsapp-webhook` con Supabase CLI. La función de envío valida que la llamada proceda con `service_role`; no habilites verify-jwt para llamadas de usuario final.

## 5. Publicar frontend
Publica `crm.html`, `supabase-config.js` y `sw.js` en la raíz del mismo dominio HTTPS. El Service Worker requiere alcance `/`.

## 6. Activar en Android
Abre el CRM en Chrome, inicia sesión, entra a Social Media > Conversaciones WhatsApp y pulsa **Activar notificaciones**. Acepta el permiso. Mantén habilitadas las notificaciones de Chrome en Android y revisa que el modo No molestar no las silencie.

## 7. Pruebas
- `Probar alerta` verifica la notificación local del navegador.
- Para probar entrega real, deja Chrome en segundo plano o cierra la pestaña y envía un WhatsApp entrante al número conectado.
- Comprueba logs de `whatsapp-webhook` y `whatsapp-push-send`.

## Límites y seguridad
- La vibración y el sonido dependen del navegador, Android, canal de notificaciones, volumen y No molestar; la web no puede forzar volumen alto ni eludir silencio del dispositivo.
- La alerta remota sólo se enviará a usuarios con suscripción activa del workspace vinculado al `phone_number_id`.
- Esta entrega no modifica el esquema ni la lógica de persistencia de `whatsapp_messages`; no añade IA ni consume créditos de OpenAI.
- La suscripción push queda por usuario/dispositivo; al cerrar sesión, se recomienda desactivarla desde este panel si el dispositivo es compartido.
