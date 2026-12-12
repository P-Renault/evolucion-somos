# NUVORA CRM · NV-03.1 · Registro y trazabilidad de cobros

## Archivos
- `NV-03.1-REGISTRO-COBROS.sql`: crea el historial de cobros y la RPC transaccional.
- `crm.html`: incorpora formulario de cobro, fecha/hora efectiva, referencia, comprobante e historial en el detalle de venta.
- `crm-data.js`: incorpora lectura del historial y llamada RPC.

## Instalación
1. Respaldar la base de datos.
2. Ejecutar `NV-03.1-REGISTRO-COBROS.sql` en Supabase SQL Editor.
3. Reemplazar `crm.html` y `crm-data.js` en el proyecto.
4. Publicar el sitio. No desplegar Edge Functions ni modificar WhatsApp.

## Comportamiento
- Cada cobro nuevo se almacena como movimiento independiente.
- Fecha y hora se guardan juntas en `payment_date` (`timestamptz`).
- `reference` y `receipt_number` son opcionales; importe, medio y fecha/hora son obligatorios.
- La RPC bloquea la fila de venta, valida el saldo y registra el movimiento y los totales en una sola transacción.
- Para ventas ya pagadas o parcialmente pagadas antes de NV-03.1, se puede registrar el importe histórico faltante: se crea el movimiento documental sin volver a incrementar `paid_amount`. El sistema evita duplicar el total pagado.
- Los cobros no pueden superar el saldo pendiente.

## Pruebas pendientes en el entorno del usuario
La sintaxis local y la estructura del paquete pueden verificarse antes de publicar, pero la ejecución real contra Supabase debe confirmarse en la instancia del usuario.
