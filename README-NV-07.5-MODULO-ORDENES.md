# NUVORA CRM — NV-07.5 Módulo Órdenes de Trabajo

## Archivos modificados
- crm.html: navegación, pantalla de órdenes, KPIs, filtros, gestión de cada orden e historial.
- crm-data.js: lectura de órdenes e historial y actualización con registro de auditoría.

## Funcionalidades
- Acceso desde menú lateral de escritorio y menú móvil "Más".
- Listado por workspace, ordenado por fecha comprometida.
- Búsqueda por orden, cliente, ítem y responsable.
- Filtro por estado: asignada, en ejecución, en revisión, completada, entregada, bloqueada y cancelada.
- Indicadores de total, asignadas, ejecución, revisión, entregadas y bloqueadas.
- Gestión individual: responsable, inicio, entrega, estado, avance y notas.
- Historial de cambios consultado desde crm_work_order_logs.
- Actualizaciones registradas en crm_work_order_logs con actor y valores anteriores/nuevos.
- Actualización automática de la vista mediante Supabase Realtime si está habilitado.

## Instalación
1. Respalda los archivos actuales.
2. Reemplaza `crm.html` y `crm-data.js` por los incluidos.
3. Despliega ambos archivos en el mismo release.
4. Recarga con Ctrl+F5 o abre el CRM en una pestaña privada.
5. En móvil: abre "Más" y selecciona "Órdenes de trabajo". En escritorio: selecciona "Órdenes de trabajo" en el menú lateral.

## Base de datos
No ejecutar migraciones nuevas si NV-07.4 ya creó `crm_work_orders` y `crm_work_order_logs`.
La cuenta debe tener permisos `workflow.read` y `workflow.manage` para consultar y modificar órdenes.

## Validación
Los bloques JavaScript inline de `crm.html` pasaron `node --check`.
No se ha ejecutado una prueba end-to-end en el Supabase/hosting del usuario.
