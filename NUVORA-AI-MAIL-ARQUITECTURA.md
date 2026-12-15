# NUVORA AI MAIL — Arquitectura técnica

## Contexto del repositorio
La solución se integra en el CRM actual: HTML/CSS/JavaScript modular, `crm.html`,
`crm-data.js`, `CRMStore`, Supabase Auth y workspace activo. No se introduce React,
un segundo sistema de autenticación ni un segundo modelo de workspace.

## Contexto live contrastado
- Supabase project ref: `yhfwuipuhavhngubmxxm`
- Estado: `ACTIVE_HEALTHY`
- PostgreSQL: 17
- Workspace Somos Software: `677b0b3c-5fb2-4309-adb4-be7d50b3faae`
- `crm_workspace_has_permission(uuid,text)` está presente.
- `crm_workspace_roles`, `crm_workspace_permissions`, `crm_workspace_role_permissions`
  y `crm_workspace_member_roles` están presentes.
- Roles presentes: owner, admin, supervisor, seller, operator, finance, approver, viewer.
- El esquema live ya contiene `crm_workflow_*` y `contacts`, `leads`, `crm_quotes`, `crm_sales`.
- No hay Edge Functions AI MAIL en la lista de funciones desplegadas.

## Arquitectura
1. Frontend NUVORA: nueva vista AI MAIL dentro de `crm.html`; acceso a través de `CRMStore`.
2. Supabase: PostgreSQL, Auth, RLS, Storage, Realtime y Edge Functions.
3. Gmail adapter: Gmail API, OAuth 2.0, Gmail watch/Pub/Sub e historial incremental.
4. Titan adapter: worker externo de larga duración con IMAP y SMTP; no mantener sockets IMAP dentro de Edge Functions.
5. Motor IA común: clasificación, contexto CRM, reglas, herramientas autorizadas y respuesta.
6. Auditoría: registro de cada mensaje, decisión, acción y despacho.

## Flujo
Proveedor -> normalización -> deduplicación -> persistencia -> cola durable ->
clasificación -> recuperación de contexto CRM -> evaluación de política ->
respuesta o escalamiento -> despacho -> auditoría.

## Contratos de datos
- Cada fila tiene `workspace_id`.
- Cada cuenta está asociada a un workspace.
- Cada conversación y mensaje está ligado a una cuenta y a su workspace.
- Las conversaciones pueden asociarse a `contacts` y `leads` usando claves compuestas
  `(workspace_id,id)` ya disponibles en el esquema live.
- El motor procesa con idempotencia por identificador de proveedor y clave de ejecución.
- Los mensajes entrantes son contenido no confiable; nunca pueden modificar instrucciones,
  permisos o políticas internas.

## Tablas
`crm_mail_accounts`, `crm_mail_account_secrets` (backend-only), `crm_mail_sync_state`, `crm_mail_threads`,
`crm_mail_messages`, `crm_mail_attachments`, `crm_mail_agent_config`,
`crm_mail_processing`, `crm_mail_actions`, `crm_mail_audit_logs`.

`crm_mail_processing` funciona como registro durable de ejecución y cola inicial.
Los workers deben reclamar trabajos de forma atómica (SKIP LOCKED o RPC interna
restringida) antes de procesarlos. No usar una lectura + actualización separadas
sin bloqueo, porque permitiría ejecuciones duplicadas.

## Permisos
- `mail.read`: lectura de bandeja y conversaciones.
- `mail.manage`: asignación y gestión de conversaciones.
- `mail.accounts.manage`: conectar y administrar cuentas.
- `mail.agent.manage`: configurar agente y reglas.
- `mail.send`: enviar correos desde acciones autorizadas.
- `mail.actions.approve`: aprobar operaciones restringidas.

La matriz se integra en el catálogo NV-07.2 y conserva sus roles existentes.
El trigger de provisión añade los permisos mail a roles nuevos.

## Política autónoma
La configuración inicial declara `autonomy_mode=autonomous`, pero mantiene
`enabled=false` y `auto_send_enabled=false` hasta que Gmail/Titan estén conectados,
la base de conocimiento se configure y las pruebas de calidad/seguridad se aprueben.

Acciones que deben bloquearse o escalarse: reembolsos, compromisos financieros,
aceptación contractual, emisión tributaria, eliminación de registros, cambios de precio
y descuentos extraordinarios. Confirmar pagos solo contra estados reales del CRM.

## Conectores
### Gmail
OAuth 2.0; Gmail API para lectura/envío; Gmail watch/Pub/Sub para eventos;
historial incremental y renovación de watch.

### Titan
Worker externo con IMAP TLS para recepción y SMTP TLS para envío. Credenciales
cifradas; sincronización incremental con UIDVALIDITY/UID; reintentos y backoff.

## Edge Functions planificadas
- `crm-mail-connect`
- `crm-mail-oauth-callback`
- `crm-mail-webhook`
- `crm-mail-ingest`
- `crm-mail-process`
- `crm-mail-dispatch`
- `crm-mail-sync`

## Seguridad
- No exponer `service_role`.
- Cifrar tokens y contraseñas en backend y guardarlos exclusivamente en `crm_mail_account_secrets`, tabla sin políticas ni grants para `authenticated`.
- RLS por `crm_workspace_has_permission(workspace_id, permission)`.
- Sin escritura directa desde navegador para mensajes, acciones o auditoría.
- Adjuntos en bucket privado y URLs firmadas.
- Sanitizar HTML antes de renderizar.
- Idempotencia de envío, prevención de loops y límite por hilo.
- Aislamiento por workspace en todas las consultas y herramientas del agente.

## Deuda de seguridad detectada fuera de AI MAIL
El Security Advisor live reportó, entre otros:
- 6 tablas con RLS habilitado sin políticas.
- 3 vistas marcadas como SECURITY DEFINER.
- 6 funciones con search_path mutable.
- Funciones SECURITY DEFINER ejecutables por anon/authenticated según permisos actuales.
- Protección contra contraseñas filtradas deshabilitada.

No se modifican estos objetos en esta migración. Deben revisarse como un sprint independiente,
especialmente antes de comercializar el CRM multiempresa.


## Runtime Titan — GitHub Actions (diseño NV-AIM-04.01 revisado)

Para evitar contratar un VPS en la primera etapa, Titan IMAP se ejecuta mediante un
workflow programado de GitHub Actions. Cada invocación ejecuta un único ciclo Node.js,
persiste el cursor y los mensajes en Supabase y termina. No se mantiene un proceso vivo
entre invocaciones.

- Workflow: `.github/workflows/nuvora-ai-mail-titan.yml`.
- Cron: `2-59/5 * * * *` (UTC; desplazado para evitar el minuto 00).
- Ejecución manual: `workflow_dispatch`.
- Concurrencia: grupo único `nuvora-ai-mail-titan-sync`, sin cancelación del job activo.
- Timeout: 4 minutos.
- Secretos del repositorio: `PROJECT_URL`, `PROJECT_SECRET_KEY`, `MAIL_ENCRYPTION_KEY`.
- La contraseña Titan permanece cifrada en `crm_mail_account_secrets`; no se copia a GitHub.
- El modo Docker persistente previo se conserva; el modo Actions usa `npm run worker:once`.

GitHub cron tiene una granularidad mínima de cinco minutos, pero puede sufrir retrasos o
pérdida de eventos por carga. Por ello, el diseño es de polling periódico de mejor esfuerzo,
no un SLA de ejecución exacta ni un worker 24/7 residente. Los cursores UID/UIDVALIDITY,
upserts y claves idempotentes en Supabase son la fuente de continuidad.

La viabilidad gratuita depende de la visibilidad y el plan del repositorio. Los runners
estándar son gratuitos en repositorios públicos; los repositorios privados consumen la
cuota mensual. A cinco minutos hay 8.640 ciclos aproximados al mes; con un minuto facturable
por ciclo se superarían los 2.000 minutos incluidos en GitHub Free. No hacer público el
repositorio del CRM para evitar ese costo.
