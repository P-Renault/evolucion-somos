# NUVORA CRM · NV-02 Catálogo comercial

## Incluye
- Módulo Catálogo en navegación principal y panel móvil Todos los módulos.
- Alta, edición y activación/desactivación de productos y servicios.
- SKU único por usuario, categoría, unidad, descripción, precio neto, costo neto e IVA.
- Búsqueda y filtros por tipo, estado y categoría.
- Selector de catálogo dentro del formulario de cotizaciones. Los ítems agregados conservan `catalog_id`, SKU, tipo e IVA dentro del JSON `items` de la cotización.
- Persistencia Supabase con RLS por usuario y Realtime.

## Instalación
1. Respaldar el proyecto y la base de datos.
2. Ejecutar `NV-02-CATALOGO-COMERCIAL.sql` en Supabase SQL Editor.
3. Publicar `crm.html` y `crm-data.js` en la raíz del proyecto, manteniendo los demás archivos actuales.
4. No desplegar ni reemplazar `whatsapp-webhook` ni `whatsapp-api`.

## Validación
- Crear un servicio y un producto con SKU distinto.
- Editar precio/IVA y desactivar/reactivar.
- Verificar que cada usuario solo vea su catálogo (RLS).
- Crear una cotización y agregar un ítem desde catálogo; guardar, recargar y comprobar que el nombre, cantidad, precio y `catalog_id` permanecen en `items`.
- Verificar manualmente que el IVA de la cotización se calcula según el campo de IVA general del documento. En esta versión el IVA individual se conserva como metadato del ítem; el cálculo documental mantiene el comportamiento B10.10.1 basado en la tasa general.

## Alcance y límites
- No se migran automáticamente los ítems antiguos escritos manualmente en cotizaciones.
- Los precios copiados a una cotización son una instantánea; cambios posteriores del catálogo no alteran cotizaciones existentes.
- No se modifica el esquema de WhatsApp, leads, contactos, cotizaciones ni ventas.
- La validación estática del paquete no sustituye pruebas en el proyecto Supabase/hosting del usuario.
