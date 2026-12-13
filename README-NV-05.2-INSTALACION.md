# NUVORA CRM · NV-05.2
## Vinculación de ventas con documentos

### Alcance
- Añade selección de ventas registradas al crear un documento emitido.
- Recupera automáticamente cliente/receptor, fecha, subtotal menos descuento, IVA, total y vencimiento desde la venta.
- Mantiene editable el RUT receptor y los datos del emisor para su confirmación.
- Guarda la relación mediante `crm_documents.sale_id`, FK a `crm_sales.id`.
- Mantiene el registro manual de documentos recibidos de proveedores.
- Evita duplicar boleta/factura principal activa para una misma venta, tanto en interfaz como mediante índice único.
- No modifica ni duplica la venta original.

### Instalación
1. Ejecutar `NV-05.2-VINCULACION-VENTAS-DOCUMENTOS.sql` en Supabase SQL Editor.
2. Reemplazar `crm.html` y `crm-data.js` por los incluidos en el ZIP.
3. Publicar y recargar el CRM.
4. En Facturas y documentos, usar **Documento desde venta**, seleccionar una venta, verificar los datos y guardar el registro documental.

### Importante
Esta versión registra y vincula antecedentes documentales. No genera XML DTE, no firma, no consume CAF, no emite ni envía documentos al SII. La emisión de facturas permanece sujeta a habilitación tributaria, certificación y futura integración backend segura. El RUT del cliente no se inventa ni se toma de un campo no existente: se completa/valida manualmente en el formulario.

### Validación pendiente
Probar con una venta real de prueba en la instancia Supabase del usuario y confirmar que el registro aparece con su venta asociada.
