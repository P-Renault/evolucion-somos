# NUVORA CRM — NV-02 Mobile Catalog Fix

## Objetivo
Corregir la presentación del catálogo comercial en pantallas móviles sin modificar el esquema SQL, la lógica de persistencia, los módulos de WhatsApp ni la navegación global.

## Archivo
- `crm.html`: estilos responsive y renderizado del catálogo con etiquetas por celda.

## Instalación
1. Respaldar el `crm.html` actualmente publicado.
2. Reemplazarlo por este archivo en el proyecto.
3. Publicar el sitio estático como se hace habitualmente.
4. En el móvil, recargar la página limpiando caché si el navegador conserva la versión anterior.

No ejecutar SQL. No desplegar Edge Functions. No reemplazar `crm-data.js`.

## Cambios
- En escritorio se conserva la tabla horizontal.
- En móvil (hasta 700 px) cada registro se presenta como tarjeta de dos columnas con etiquetas.
- La descripción se limita visualmente a tres líneas para evitar tarjetas excesivamente largas.
- Los filtros adoptan colores oscuros y controles de ancho completo.
- Los botones de acción se adaptan y envuelven en pantallas estrechas.

## Validación
Se comprobó la sintaxis de los bloques JavaScript embebidos con `node --check`. La validación visual final debe realizarse en el dispositivo/navegador de despliegue.
