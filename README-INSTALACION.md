# NUVORA NV-02 — Descripción hasta 10.000 caracteres

## Instalación
1. Reemplaza únicamente el archivo `crm.html` por el incluido en este ZIP.
2. Publica la actualización del CRM.
3. Recarga la aplicación y abre Catálogo > Nuevo ítem o Editar.
4. Comprueba que el campo Descripción admite hasta 10.000 caracteres.

No ejecutes SQL: la columna `crm_catalog.description` es de tipo `text` y no requiere una migración para este cambio.
No reemplaces `crm-data.js` ni modifiques las Edge Functions de WhatsApp.

El parche parte de la versión móvil NV-02 e incluye la vista responsive ya entregada.
