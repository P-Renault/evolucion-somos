# NUVORA CRM — NV-07.2 Multiempresa

## Base utilizada
`evolucion-somos-main (16).zip` (la versión más reciente localizada en la conversación).

## Archivos incluidos
- `NV-07.2-MIGRACION-MULTIEMPRESA.sql`: migración de base de datos.
- `crm-data.js`: contexto de workspace, consultas comerciales aisladas y RPC financiero con idempotencia.
- `crm.html`: selector de empresa, contexto visual e idempotencia estable del formulario de cobros.
- `commercial.js`: asignación del workspace de Somos Software a la captación pública.
- `supabase-config.js`: identificador público del workspace para el formulario de captación.

## Orden de despliegue
1. Realizar backup de la base de datos Supabase.
2. Confirmar que NV-07.1 está aplicada y que el workspace `677b0b3c-5fb2-4309-adb4-be7d50b3faae` está activo.
3. Ejecutar `NV-07.2-MIGRACION-MULTIEMPRESA.sql` en Supabase SQL Editor.
4. Revisar la consulta de verificación incluida al final del SQL.
5. Publicar juntos `crm.html`, `crm-data.js`, `commercial.js` y `supabase-config.js`.
6. Cerrar sesión y volver a iniciar sesión en el CRM. Verificar que aparece el selector de empresa.

## Cambios principales
- `workspace_id` obligatorio en leads, actividades de leads, contactos, cotizaciones, ventas, pagos, documentos, eventos comerciales y auditoría de cotizaciones.
- Restricciones de unicidad por workspace para identificadores y numeraciones.
- Claves foráneas compuestas para impedir relaciones entre registros de empresas distintas.
- RLS por permisos CRM contextualizados por workspace.
- Captación anónima limitada al workspace configurado para Somos Software.
- Listado de workspaces propios mediante `crm_list_my_workspaces()`.
- Provisionamiento automático de los ocho roles y la matriz estándar de permisos al crear nuevos workspaces; asignación inicial del rol CRM al incorporar miembros.
- Funciones financieras protegidas por `finance.manage`; lectura de pagos por `finance.read`.
- El formulario de cobros conserva la misma clave de idempotencia mientras se reintenta el mismo envío.
- Se mantiene la ruta existente de comprobantes de pago.

## Compatibilidad y límites
- El trigger de asignación automática completa `workspace_id` para clientes antiguos cuando el usuario pertenece a un único workspace. Si pertenece a varios, exige selección explícita.
- La captación pública actual queda asociada al workspace de Somos Software. La captación multiempresa por dominio/formulario deberá implementarse como una fase posterior.
- Esta entrega cubre las nueve tablas comerciales enumeradas en la migración. No convierte todavía gastos, presupuestos, catálogo, WhatsApp ni tablas de Social Media en entidades multiempresa. El selector actual cambia el workspace comercial; el contexto de Social Media conserva su mecanismo independiente de workspace.
- El proyecto actual consulta `contact_activities`, pero esa tabla no forma parte de esta migración porque no existe en la base auditada.

## Validación realizada
- `node --check` correcto en `crm-data.js`, `commercial.js`, `supabase-config.js` y el módulo JavaScript inline de `crm.html`.
- Revisión estática de las consultas comerciales, filtros de workspace, payloads de inserción y llamadas RPC.
- La migración SQL no se ha ejecutado contra tu instancia Supabase desde este entorno. Debe validarse mediante su ejecución y la consulta posterior incluida en el archivo.
