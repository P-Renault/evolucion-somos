# NUVORA CRM · NV-03.2 · Idempotencia de cobros

## Archivos incluidos

- `crm-data.js`: envía la clave de idempotencia al RPC y asocia comprobantes mediante RPC seguro.
- `crm.html`: conserva la misma clave cuando se reintenta el mismo envío, evita doble envío simultáneo y elimina la acción manual que marcaba una venta como pagada sin registrar un cobro.
- `NV-03.2-IDEMPOTENCIA-COBROS.sql`: migración Supabase.

## Despliegue

1. Realizar respaldo de Supabase y del frontend desplegado.
2. Programar una ventana breve sin registro de cobros.
3. Ejecutar `NV-03.2-IDEMPOTENCIA-COBROS.sql` completo en Supabase SQL Editor.
4. Confirmar que las consultas de verificación del final del SQL devuelvan la columna, el índice único y ambas funciones.
5. Publicar juntos `crm-data.js` y `crm.html` desde este paquete.
6. Probar con una venta de prueba controlada, nunca con una venta real.

La migración retira la firma RPC anterior de siete argumentos. Por eso debe coordinarse la migración SQL y la publicación del frontend dentro de la misma ventana: durante ese intervalo el registro de cobros quedará temporalmente no disponible.

## Comportamiento

- La clave `idempotency_key` es obligatoria para nuevos cobros.
- Repetir la misma solicitud con la misma clave y los mismos datos devuelve el ID original, sin insertar otro movimiento.
- Reutilizar la clave con datos distintos produce un error.
- Una nueva operación obtiene una nueva clave.
- El estado comercial de la venta no se modifica al completar un pago.
- La actualización de `receipt_path` se realiza mediante `crm_set_sale_payment_receipt`; no se habilita UPDATE directo en RLS.
- La política de Storage del bucket `crm-payment-receipts` no se modifica. La carga física del archivo sigue dependiendo de las políticas de Storage ya configuradas.

## Pruebas posteriores requeridas

1. Registrar un abono parcial con una venta de prueba.
2. Repetir la misma solicitud con la misma clave: debe devolver el mismo UUID y mantener un solo movimiento.
3. Reutilizar la clave cambiando el importe: debe rechazar la operación.
4. Registrar el saldo restante con una clave nueva: debe quedar `payment_status = 'Pagada'`.
5. Confirmar que `crm_sales.status` conserve su estado comercial anterior.
6. Intentar superar el saldo: debe rechazarse.
7. Adjuntar un comprobante: verificar la carga en Storage y `receipt_path`.
8. Verificar que la auditoría financiera mantenga diferencia cero.

## Alcance y limitaciones

La revisión estática de los archivos JavaScript se realizó con `node --check`. No se ejecutó la migración en la base de datos del usuario ni se probaron llamadas reales a Supabase/Storage. Las políticas de Storage requieren auditoría separada si la carga de comprobantes falla.
