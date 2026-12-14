# NUVORA CRM · NV-07.4 — Integración frontend

## Incluye
- `crm.html`: reemplaza la aceptación simple por una pantalla de planificación individual por ítem.
- `crm-data.js`: consulta los miembros del workspace y llama al RPC transaccional `crm_accept_quote_with_work_orders`.

## Requisito previo
La migración SQL NV-07.4 debe estar instalada en Supabase. La verificación compartida confirmó las tablas `crm_work_orders` y `crm_work_order_logs`.

## Instalación
1. Haz una copia de seguridad de los archivos actuales.
2. Reemplaza `crm.html` y `crm-data.js` por los incluidos en este paquete.
3. Mantén la configuración actual de Supabase y los demás archivos del proyecto.
4. Despliega el frontend y vuelve a iniciar sesión.

## Prueba funcional recomendada
1. Abre una cotización con al menos dos ítems.
2. Pulsa **Marcar aceptada**.
3. Asigna a cada ítem un miembro de la empresa, fecha de inicio y fecha de entrega. Comprueba que puedes asignar responsables y fechas diferentes.
4. Confirma la aceptación.
5. Verifica que se genere una sola venta vinculada a la cotización y una orden por cada ítem.
6. En Supabase, revisa `crm_sales`, `crm_work_orders` y `crm_work_order_logs`, filtrando por `quote_id` y `workspace_id`.
7. Repite la operación desde otra sesión o recargando. No debe duplicar la venta ni las órdenes.

## Consideraciones
- El selector muestra el UUID del usuario y su rol, porque `sm_members` contiene `user_id` y `role`; no se presupone una tabla de perfiles.
- La función SQL valida en servidor que cada responsable pertenezca al workspace.
- La conversión manual antigua fue deshabilitada para impedir ventas sin órdenes de trabajo.
- Esta entrega no incorpora todavía gestión posterior de estados, avance, reprogramación ni interfaz de auditoría de órdenes; corresponde a la siguiente etapa.
