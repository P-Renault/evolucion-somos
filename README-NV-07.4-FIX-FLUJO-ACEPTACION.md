# NUVORA CRM — NV-07.4 Fix de aceptación y planificación

## Flujo corregido
1. El usuario pulsa **Aceptar cotización**.
2. El CRM guarda primero el estado `Aceptada` en `crm_quotes`.
3. A continuación abre la planificación de órdenes de trabajo.
4. Se asigna responsable, fecha de inicio y fecha de entrega a cada ítem de forma independiente.
5. Al confirmar, se ejecuta `crm_accept_quote_with_work_orders`, que crea la venta y una orden por ítem en una transacción.

Si el usuario cierra la planificación, la cotización permanece aceptada. Al volver a abrirla, el botón cambia a **Asignar responsables y fechas**, permitiendo continuar sin volver a aceptar la cotización.

## Instalación
Reemplazar `crm.html` por el archivo de este paquete. `crm-data.js` y el SQL NV-07.4 no requieren cambios para este ajuste.

## Validación
- Comprobación sintáctica de los scripts JavaScript inline: correcta.
- La prueba funcional requiere desplegar el archivo y probar con una cotización real en el workspace.
- No se ejecutó ninguna operación en la base de datos desde este paquete.
