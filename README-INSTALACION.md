# NUVORA CRM · NV-03 Conciliación comercial

## Alcance
- La conversión de una cotización aceptada a venta copia el detalle de productos y servicios como snapshot JSON.
- La ficha de venta muestra los ítems heredados de la cotización.
- Se conservan identificadores de catálogo, SKU, tipo, descripción, cantidad, precio y tasa de impuesto presentes en cada ítem.
- Se mantiene la referencia `quote_id`, `lead_id` y `contact_id` existente.

## Instalación
1. Respalda el proyecto y la base de datos.
2. Ejecuta `NV-03-CONCILIACION-COMERCIAL.sql` en Supabase SQL Editor.
3. Reemplaza únicamente `crm.html` por el incluido en este paquete.
4. Publica el frontend y realiza las pruebas indicadas abajo.

No reemplazar `crm-data.js`, no ejecutar migraciones de NV-01/NV-02 nuevamente y no desplegar ni modificar el webhook de WhatsApp.

## Pruebas funcionales
1. Crear una cotización con dos ítems del catálogo y uno manual.
2. Guardar y abrir la cotización; verificar cantidades, precios y totales.
3. Marcarla como aceptada.
4. Convertirla en venta.
5. Abrir la venta y comprobar que aparecen los mismos ítems y que coinciden `quote_id`, `contact_id` y `lead_id`.
6. Actualizar el estado de cobro sin modificar el snapshot de ítems.

## Alcance y limitaciones
La migración no inventa ni recalcula ítems históricos de ventas existentes: estos quedan con `items = []`. Las nuevas ventas convertidas desde cotizaciones conservarán el detalle. La emisión tributaria y la integración con SII no forman parte de NV-03.
