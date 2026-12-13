# NUVORA CRM · NV-05 Facturas y documentos

## Incluye
- `crm.html`: nuevo módulo Facturas y documentos, filtros, KPI, vista adaptable a móvil, formulario de registro/edición y acceso a adjuntos privados.
- `crm-data.js`: operaciones Supabase para documentos y adjuntos privados.
- `NV-05-FACTURAS-DOCUMENTOS.sql`: tabla `crm_documents`, RLS por usuario, bucket privado `crm-document-files` y tabla de preparación `crm_sii_readiness`.

## Instalación
1. Respaldar los archivos actuales del CRM.
2. En Supabase SQL Editor, ejecutar completo `NV-05-FACTURAS-DOCUMENTOS.sql`.
3. Reemplazar en el proyecto los archivos `crm.html` y `crm-data.js` por los incluidos.
4. Publicar y entrar al CRM con una sesión autenticada.
5. Abrir **Más → Facturas y documentos** (o el módulo DOCUMENTOS en escritorio).
6. Registrar un documento de prueba y, opcionalmente, adjuntar un PDF/XML de hasta 10 MB.

## Alcance y límites
- Es un registro documental interno: documentos recibidos y documentos emitidos que ya existan pueden registrarse manualmente.
- No genera folios, no crea XML DTE, no firma documentos, no consume CAF, no solicita tokens ni se conecta al SII.
- La emisión de facturas está desactivada a nivel operativo. Si se registra una factura emitida, el formulario advierte que solo documenta un comprobante preexistente y no lo emite.
- El panel SII muestra estado de preparación; no se deben cargar certificados ni secretos en el navegador.
- La futura integración requerirá un backend seguro, gestión protegida de certificados/CAF, pruebas de certificación y habilitación tributaria aplicable.

## Validación realizada
- Sintaxis de `crm-data.js`: correcta (`node --check`).
- Sintaxis del bloque JavaScript de `crm.html`: correcta (`node --check`).
- Integridad ZIP: validada al empaquetar.
- No se ha ejecutado el SQL en el proyecto Supabase ni se ha probado el módulo contra la cuenta real; esa validación corresponde al despliegue.
