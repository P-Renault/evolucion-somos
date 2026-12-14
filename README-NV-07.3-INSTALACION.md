# NUVORA CRM — NV-07.3 Motor de Workflow

## Base y dependencias
Construido sobre `evolucion-somos-main (16).zip` y la capa multiempresa NV-07.1 / NV-07.2. Ejecutar esta migración solo después de que NV-07.2 haya finalizado correctamente.

## Archivos incluidos
- `NV-07.3-MOTOR-WORKFLOW.sql`: tablas, RLS, workflow base de leads, inicio de ejecución y RPC transaccional para cambios de etapa.
- `crm-data.js`: acceso del frontend a definiciones, ejecuciones, logs e invocación de transiciones.
- `crm.html`: módulo Workflows y vista de etapas/ejecuciones.

## Modelo incluido
- Definiciones de workflow por workspace y tipo de entidad.
- Etapas ordenadas, etapa inicial y etapas terminales.
- Transiciones permitidas y permiso requerido por transición.
- Ejecuciones por entidad con protección contra duplicación de ejecución activa.
- Logs inmutables de eventos y tareas asignadas; el frontend no puede modificar ni eliminar la auditoría.
- RLS en las seis tablas mediante `crm_workspace_has_permission(workspace_id, ...)`.
- Workflow semilla `lead_sales_v1`, con las etapas compatibles con el pipeline actual del CRM.
- RPC `crm_workflow_transition_lead` bloquea el lead, valida la transición, actualiza el estado, registra auditoría y actividad dentro de una transacción.

## Instalación
1. Realiza backup de Supabase.
2. Confirma que NV-07.1 y NV-07.2 están aplicadas y verificadas.
3. Ejecuta `NV-07.3-MOTOR-WORKFLOW.sql` completo en Supabase SQL Editor.
4. Ejecuta las consultas de verificación al final del SQL.
5. Publica `crm.html` y `crm-data.js`.
6. Recarga el CRM y abre el módulo **Workflows**.

## Validación y límites de esta entrega
- Se validó sintaxis JavaScript y estructura del ZIP localmente.
- No se ejecutó el SQL contra tu instancia Supabase; la instalación y RLS deben confirmarse allí.
- La primera versión operativa cubre el pipeline de leads. Las definiciones de cotizaciones y ventas quedan habilitadas en el modelo de datos, pero sus flujos y transiciones de negocio se implementarán en las siguientes iteraciones.
- La interfaz de transición usa una solicitud simple de código de etapa; el editor visual de reglas, automatizaciones programadas, tareas automáticas y acciones externas (correo/WhatsApp) quedan fuera de NV-07.3 inicial.
- La transición solo se ejecuta si existe una arista explícita y el usuario posee el permiso exigido. No se ejecutan acciones externas.


## Corrección de interfaz — botón Nuevo lead

Esta revisión incorpora el enlace del botón `#new` con el formulario comercial, el guardado de leads mediante `CRMStore.upsert`, la edición mediante `CRMStore.updateLead` y el inicio del workflow de leads mediante `crm_workflow_start_lead`. Reemplaza `crm.html` y `crm-data.js` por los incluidos en este paquete. No es necesario volver a ejecutar la migración SQL NV-07.3 si ya fue aplicada correctamente.
