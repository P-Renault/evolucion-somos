# NUVORA AI MAIL — GitHub Actions (sin VPS)

## Objetivo

Ejecutar la sincronización IMAP de Titan Mail en ciclos independientes cada cinco minutos.
GitHub-hosted runner inicia Node.js, consulta Titan por IMAP TLS, persiste mensajes y cursor
en Supabase y termina. Supabase conserva el estado entre ejecuciones.

## Qué cambia

- `src/worker.mjs`: agrega modo `--once`; conserva el modo persistente anterior para Docker.
- `package.json`: agrega `npm run worker:once`.
- `.github/workflows/nuvora-ai-mail-titan.yml`: cron de cinco minutos, ejecución manual,
  concurrencia serializada, timeout y permisos mínimos.
- No se modifican tablas, migraciones ni frontend del CRM.
- No se habilita envío SMTP ni autonomía IA. Este sprint solo sincroniza entrada IMAP.

## Configurar secretos en GitHub

En el repositorio: **Settings → Secrets and variables → Actions → New repository secret**.

Crear estos tres secretos:

| Nombre | Valor |
|---|---|
| `PROJECT_URL` | URL HTTPS del proyecto Supabase |
| `PROJECT_SECRET_KEY` | Clave `sb_secret_...` del proyecto (backend solamente) |
| `MAIL_ENCRYPTION_KEY` | La misma clave de 32 bytes que cifró las credenciales Titan en Supabase |

No agregar `TITAN_EMAIL_PASSWORD`: la contraseña Titan ya debe estar cifrada en
`crm_mail_account_secrets`. El worker la descifra usando `MAIL_ENCRYPTION_KEY`.

No subir `.env`, claves ni contraseñas al repositorio. No cambiar el nombre ni el valor
de la clave de cifrado sin un plan de re-cifrado de las credenciales almacenadas.

## Instalar

1. Copiar los archivos de este parche en las mismas rutas del repositorio funcional.
2. Confirmar que el workflow quede en `.github/workflows/`.
3. Confirmar que el archivo esté en la rama predeterminada del repositorio (`main` u otra).
4. Configurar los tres secretos.
5. Hacer commit y push a la rama predeterminada.
6. Abrir **Actions → NUVORA AI MAIL - Titan Sync** y ejecutar `Run workflow` manualmente.
7. Revisar el log. Debe mostrar el ciclo finalizado y las cuentas correctas.
8. Esperar las siguientes ejecuciones programadas y verificar `crm_mail_sync_state`,
   `crm_mail_accounts.last_sync_at`, `crm_mail_messages` y `crm_mail_audit_logs`.

## Frecuencia y límites

El cron está desplazado dos minutos: corre en los minutos 02, 07, 12, ... 57 UTC.
Esto reduce la exposición al pico de carga de los minutos exactos de cada hora.
GitHub admite cron mínimo cada cinco minutos, pero puede retrasar o descartar ejecuciones
bajo alta carga. El workflow corre solo desde la rama predeterminada.

El job tiene timeout de cuatro minutos y `concurrency` evita solapamientos del workflow.
Si el ciclo excede el timeout, el siguiente ciclo puede reintentar; la sincronización
incremental y los upserts idempotentes son la protección contra duplicación.

## Costos: advertencia importante

- En repositorios públicos, los runners estándar GitHub-hosted son gratuitos, pero hacer
  público el repositorio expondría el código del CRM. No recomiendo publicar el proyecto
  completo solo para obtener minutos gratuitos.
- En repositorios privados, el plan GitHub Free incluye una cuota mensual de minutos.
  5 minutos durante todo el mes equivalen a 8.640 ejecuciones. Si cada ejecución consume
  un minuto facturable, serían aproximadamente 8.640 minutos, por encima de la cuota Free
  publicada de 2.000 minutos. El uso real depende de la duración facturable de cada job
  y del plan; configura un presupuesto/límite de gasto en GitHub.
- Por tanto, GitHub Actions puede servir para validar y comenzar, pero **no puedo prometer
  que la operación 24/7 cada cinco minutos sea gratuita en un repositorio privado**.

## Estado funcional y límites

Incluido:
- Lectura IMAP de INBOX.
- Cursor incremental por UID/UIDVALIDITY.
- Persistencia de hilos, mensajes, estado de sincronización y auditoría.
- Cola inicial de `crm_mail_processing`.
- Reintentos en el siguiente cron y protección contra solapamientos.

No incluido:
- Descarga y almacenamiento de adjuntos.
- SMTP de salida.
- Gmail OAuth/PubSub.
- Procesamiento IA, clasificación, respuestas automáticas o despacho.
- Garantía de ejecución exacta a los cinco minutos.

## Seguridad

El secreto `PROJECT_SECRET_KEY` se usa únicamente en el runner de GitHub y no se incorpora
al frontend. Limita quién puede editar workflows y secretos. Activa protección de rama y
revisa los logs para evitar imprimir credenciales. El worker no registra contraseñas ni
el contenido completo de los correos.
