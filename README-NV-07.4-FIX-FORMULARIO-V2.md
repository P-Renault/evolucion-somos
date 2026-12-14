# NUVORA CRM — NV-07.4 Fix formulario de aceptación (V2)

## Cambio
El formulario de planificación ahora se abre inmediatamente al pulsar el botón, antes de ejecutar consultas asíncronas. Luego:
1. Guarda/verifica el estado Aceptada.
2. Carga miembros del workspace.
3. Muestra una fila de asignación por cada ítem de la cotización.
4. Permite generar la venta y las órdenes de trabajo mediante el RPC NV-07.4 existente.

Si falla el guardado o la carga de miembros, el modal permanece visible y presenta el error. No se genera venta ni orden hasta confirmar las asignaciones.

## Instalación
Reemplazar el archivo `crm.html` del proyecto por el incluido en este ZIP. No ejecutar nuevamente SQL. `crm-data.js` no requiere cambios.

## Validación
Los scripts JavaScript inline pasaron `node --check`. La prueba funcional debe realizarse en el entorno desplegado.
