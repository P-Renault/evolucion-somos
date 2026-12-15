# NV-AIM-03 — Worker persistente 24/7 para NUVORA AI MAIL (Titan)

## Qué entrega

- Servicio Node.js persistente en Docker con política `restart: unless-stopped`.
- Sincronización incremental IMAP de GoDaddy/Titan (`imap.secureserver.net:993`, SSL), usando UID y UIDVALIDITY.
- Persistencia en las tablas existentes `crm_mail_*` y auditoría por workspace.
- Cifrado AES-256-GCM de las credenciales guardadas en `crm_mail_account_secrets`.
- Manejo de apagado SIGTERM/SIGINT y rotación de logs Docker.
- Compatible con `MAIL_ENCRYPTION_KEY` en hexadecimal de 64 caracteres (como la clave ya configurada) o Base64 de 32 bytes.

## Importante: variables nativas Supabase

No se renombran ni se reemplazan las variables nativas `SUPABASE_URL` y `SUPABASE_SECRET_KEYS` dentro de Supabase Edge Functions.

Este worker corre FUERA del runtime de Edge Functions, en un contenedor persistente. Por eso Supabase no inyecta automáticamente `SUPABASE_SECRET_KEYS` al contenedor. Para que el worker pueda autenticarse, el gestor de secretos del host debe tener:

- `SUPABASE_URL`: `https://yhfwuipuhavhngubmxxm.supabase.co`
- `SUPABASE_SECRET_KEY`: la clave `sb_secret_...` del proyecto, obtenida en Project Settings > API Keys.
- `MAIL_ENCRYPTION_KEY`: la clave de cifrado configurada en Supabase, exactamente la misma que se usa para cifrar y descifrar credenciales.

`SUPABASE_SECRET_KEY` es solo el nombre de la variable local del contenedor. No reemplaza ni modifica `SUPABASE_SECRET_KEYS` administrada por Supabase. Nunca poner claves en el frontend ni en Git.

## Requisitos de infraestructura

Se necesita un VPS o servicio de contenedores con proceso siempre activo, Docker + Docker Compose, salida TCP/TLS al puerto 993 de Titan y HTTPS al proyecto Supabase. Una instancia que duerme por inactividad no sirve para un worker 24/7. No se puede ejecutar este proceso persistente dentro de una Edge Function.

## Despliegue en un host Linux con Docker

1. Copiar esta carpeta al host y entrar en ella.
2. Crear `.env` desde `.env.example`.
3. Configurar en `.env` (o preferentemente en el gestor de secretos del host) `SUPABASE_URL`, `SUPABASE_SECRET_KEY` y `MAIL_ENCRYPTION_KEY`.
4. Para el aprovisionamiento inicial, introducir `TITAN_EMAIL_PASSWORD` temporalmente y ejecutar `docker compose run --rm nuvora-ai-mail-titan-worker npm run connect`.
5. Borrar `TITAN_EMAIL_PASSWORD` del archivo y del gestor de secretos después del aprovisionamiento. La contraseña queda cifrada en `crm_mail_account_secrets`.
6. Validar ambos protocolos sin enviar mensajes: `docker compose run --rm nuvora-ai-mail-titan-worker npm run test-connection`.
7. Iniciar servicio: `docker compose up -d --build`.
8. Revisar: `docker compose ps` y `docker compose logs -f --tail=100`.

## Operación

- Intervalo predeterminado: 60 segundos. Cambiar `POLL_INTERVAL_SECONDS` según límites del proveedor.
- Reiniciar: `docker compose restart`.
- Actualizar código: `docker compose up -d --build`.
- Detener: `docker compose down`.
- El worker mantiene el proceso vivo 24/7, pero abre y cierra la conexión IMAP por ciclo; no mantiene una sesión IMAP permanente. Esto permite recuperación de red y evita sesiones obsoletas.

## Alcance y límites actuales

- Este sprint sincroniza INBOX y registra mensajes, hilos, cursores y auditoría.
- No implementa todavía envío SMTP, respuestas IA, descarga de adjuntos ni ejecución de acciones CRM. El test SMTP solo valida autenticación/conectividad y NO envía correo.
- El agente permanece deshabilitado y `auto_send_enabled=false` hasta completar QA y políticas.
- La infraestructura externa no se crea desde este paquete: hay que elegir/provisionar el host y cargar sus secretos en el gestor del proveedor.

## Seguridad

- La contraseña Titan que se haya compartido en conversaciones debe rotarse antes de producción.
- No incluir `.env` en Git, imágenes Docker ni tickets.
- La `sb_secret_...` concede acceso privilegiado: restringirla al contenedor, rotarla si se expone y nunca registrarla en logs.
- Respaldar `MAIL_ENCRYPTION_KEY` en un gestor seguro. Si se pierde, no se podrán descifrar las credenciales ya almacenadas.
