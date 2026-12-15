# NV-AIM-02 — Conector Titan para NUVORA AI MAIL

Este sprint agrega el primer adaptador operativo de Titan para la cuenta GoDaddy Professional Email powered by Titan. Está diseñado como worker Node.js persistente: IMAP/SMTP no se ejecuta dentro de Supabase Edge Functions porque el worker necesita conexiones TCP/TLS de larga duración.

## Estado y alcance

- Provisiona la cuenta `teayudo@somossoftware.net` en `crm_mail_accounts`.
- Cifra la contraseña con AES-256-GCM antes de escribirla en `crm_mail_account_secrets`.
- Conecta por IMAP SSL a `imap.secureserver.net:993`.
- Sincroniza INBOX incrementalmente mediante UID y UIDVALIDITY.
- Persiste conversaciones, mensajes y trabajos pendientes en las tablas AI MAIL existentes.
- Registra auditoría y errores de conexión.
- No envía respuestas todavía. SMTP queda definido para el siguiente sprint, después de validar recepción, idempotencia y política de envío.
- No activa el agente ni el envío automático.

## Requisitos

- Node.js 20.11+ (recomendado Node 22).
- Cuenta GoDaddy/Titan renovada y activa.
- Contraseña válida del buzón. Si Titan/GoDaddy ofrece contraseña específica para clientes externos, usar esa.
- Supabase Secret API key (`sb_secret_...`) o legacy `service_role` key. Nunca usar la publishable key.
- Worker desplegado en un VPS/servicio persistente con salida TCP 993. La clave secreta de Supabase y la clave de cifrado solo viven en ese backend.

## Instalación

1. Copia `.env.example` a `.env` y completa `SUPABASE_SECRET_KEY`.
2. Genera una clave AES: `openssl rand -base64 32` y pégala en `MAIL_ENCRYPTION_KEY`.
3. Completa `WORKSPACE_ID`, `TITAN_EMAIL` y `TITAN_EMAIL_PASSWORD` en `.env`.
4. Ejecuta `npm install`.
5. Ejecuta `npm run check`.
6. Ejecuta `npm run connect` una sola vez para registrar la cuenta y cifrar la contraseña en Supabase.
7. Borra `TITAN_EMAIL_PASSWORD` del entorno de aprovisionamiento; conserva `MAIL_ENCRYPTION_KEY` y las credenciales Supabase solo en el worker.
8. Ejecuta `npm run worker` y mantenlo activo con Docker/systemd.

## Docker

Construye la imagen con `docker build -t nuvora-titan-worker .` y ejecútala pasando variables de entorno mediante el gestor de secretos del host. No copies `.env` dentro de la imagen ni al repositorio.

## Variables obligatorias del worker

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (o `SUPABASE_SERVICE_ROLE_KEY`)
- `MAIL_ENCRYPTION_KEY`

Variables opcionales: `POLL_INTERVAL_SECONDS` (60), `MAX_MESSAGES_PER_CYCLE` (250).

## Validación

- `npm run check` valida sintaxis local.
- `npm run connect` debe devolver `ok: true` y un `account_id`.
- `npm run worker` debe registrar `sincronización correcta` y cambiar la cuenta a `connected`.
- En Supabase se deben observar mensajes, threads, sync_state y audit_logs con el workspace correcto.

## Seguridad / limitaciones de esta entrega

- La clave `MAIL_ENCRYPTION_KEY` debe respaldarse de forma segura. Si se pierde, las contraseñas cifradas no se pueden recuperar.
- La contraseña nunca se introduce en el CRM web ni en este chat.
- El worker utiliza una credencial backend privilegiada; limitar acceso al host, restringir red y rotar claves si se sospecha exposición.
- Los adjuntos se dejan fuera de este primer corte para evitar descargar y almacenar archivos sin política de tamaño/tipo.
- No se generan respuestas ni se envían correos en esta versión.
- El envío SMTP autenticado se habilitará en el siguiente sprint, con idempotencia, límites y controles de aprobación.

## Prueba de IMAP + SMTP (sin enviar mensajes)

Después de aprovisionar la cuenta, ejecuta `npm run test-connection`. El comando lee la contraseña cifrada desde Supabase, valida acceso a INBOX por IMAP y ejecuta `SMTP verify` contra GoDaddy. No envía ningún correo. Si ambas pruebas resultan correctas, marca la cuenta como `connected`.
