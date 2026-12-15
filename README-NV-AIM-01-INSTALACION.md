# NUVORA AI MAIL — Sprint 1 (NV-AIM-01)

## Objetivo
Preparar los fundamentos de NUVORA AI MAIL sobre el CRM existente, sin reemplazar `crm.html`,
`crm-data.js`, autenticación, workspace ni los módulos NV-07.2 / NV-07.3.

## Auditoría del ZIP
- Frontend: HTML/CSS/JavaScript modular.
- Entrada CRM: `crm.html`.
- Store: `crm-data.js` exporta `CRMStore`.
- Supabase client: `@supabase/supabase-js` v2.
- Proyecto configurado en `supabase-config.js`: `yhfwuipuhavhngubmxxm`.
- Workspace Somos Software: `677b0b3c-5fb2-4309-adb4-be7d50b3faae`.
- NV-07.2 y NV-07.3 tienen scripts de migración en el ZIP.
- El esquema live consultado contiene las tablas multiempresa, roles, permisos y workflows.
- La instancia Supabase responde `ACTIVE_HEALTHY`, PostgreSQL 17.
- No se encontraron Edge Functions de AI MAIL ya desplegadas.
- La consulta de historial de migraciones vía herramienta devolvió una lista vacía, aunque el catálogo live sí contiene objetos NV-07.2/NV-07.3. Por ello, verificar el historial de migraciones en Supabase Dashboard antes de normalizarlo.

## Contenido
- `NV-AIM-01-MAIL-MODULE.sql`: migración aditiva para permisos, tablas, RLS, índices, permisos por rol y bucket privado.
- `NUVORA-AI-MAIL-ARQUITECTURA.md`: decisiones de arquitectura y contratos.
- `NV-AIM-BACKLOG.md`: backlog actualizado por dependencias reales.

## Aplicación
1. Hacer backup de Supabase.
2. Confirmar que la instancia activa corresponde al proyecto `yhfwuipuhavhngubmxxm`.
3. Revisar la migración SQL completa.
4. Ejecutar `NV-AIM-01-MAIL-MODULE.sql` en SQL Editor o incorporarla al flujo de migraciones del repositorio.
5. Ejecutar las consultas de verificación incluidas al final.
6. Comprobar que los nuevos permisos aparecen en `crm_workspace_permissions` y en `crm_workspace_role_permissions`.
7. Verificar que todas las tablas `crm_mail_*` tienen RLS habilitado.

## Seguridad
- Las credenciales OAuth y Titan deben cifrarse en el backend y guardarse exclusivamente en `crm_mail_account_secrets`, que no concede lectura a `authenticated`.
- No se guardan credenciales en `supabase-config.js`, `crm-data.js`, HTML ni almacenamiento del navegador.
- La tabla `crm_mail_account_secrets` no concede permisos a `authenticated`; no hay políticas de escritura directa para mensajes, adjuntos, procesamiento, acciones ni auditoría.
- El bucket `crm-mail-attachments` es privado; los adjuntos se servirán mediante URLs firmadas generadas por backend tras comprobar permisos.
- La configuración registra autonomía `autonomous`, pero `enabled=false` y `auto_send_enabled=false` hasta completar conectores, pruebas y reglas de seguridad.

## No incluido todavía
- Conector Gmail OAuth / Pub/Sub.
- Worker IMAP/SMTP para Titan.
- Edge Functions de ingestión, procesamiento y despacho.
- Interfaz AI MAIL en `crm.html`.
- Despliegue o activación de envíos automáticos.

Estos elementos pertenecen a los siguientes bloques del backlog.
