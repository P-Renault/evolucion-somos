# Parche Somos Software CRM B10.11.3

Archivos incluidos:
- `crm.html`: evita ejecutar el diagnóstico WhatsApp antes de que CRMStore termine de inicializar Supabase; vuelve a diagnosticar tras autenticar; renueva las versiones de caché.
- `whatsapp-api/index.ts`: implementa `reception_diagnostic` y devuelve el estado de las tablas y la suscripción WABA sin confundir errores de Meta con cliente Supabase ausente.
- `whatsapp-webhook/index.ts`: endpoint de salud explícito para revisar la configuración del receptor.
- `whatsapp-b10.11.3-client-and-history.sql`: columnas requeridas, tabla de conversaciones y RPC. El vencimiento de 24 horas se actualiza solo con mensajes entrantes; no elimina historial.

## Instalación
1. Ejecutar el SQL en Supabase SQL Editor.
2. Reemplazar `crm.html` en el hosting del CRM.
3. Reemplazar `whatsapp-api/index.ts` y desplegar `whatsapp-api`.
4. Reemplazar `whatsapp-webhook/index.ts` y desplegar `whatsapp-webhook --no-verify-jwt`.
5. Confirmar secretos: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` o `SUPABASE_PUBLISHABLE_KEY`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `META_APP_SECRET`.

El diagnóstico no prueba por sí solo la entrega real de mensajes: para eso debe llegar un mensaje de prueba y aparecer en `whatsapp_webhook_events` y `whatsapp_messages`.
