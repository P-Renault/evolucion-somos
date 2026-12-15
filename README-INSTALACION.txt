NUVORA CRM — FIX NV-04 REGISTRO DE GASTOS

ARCHIVOS INCLUIDOS
- crm.html
- crm-data.js

INSTALACIÓN
1. Realiza una copia de seguridad de los dos archivos actuales.
2. Reemplaza ambos archivos en la raíz del proyecto por los incluidos aquí.
3. Publica los cambios en el mismo hosting donde está desplegado NUVORA CRM.
4. Abre el CRM con recarga forzada (Ctrl+F5) o cierra y vuelve a abrir la sesión.
5. Entra a Control Financiero > Gastos y prueba Registrar gasto.

CAMBIOS
- El guardado, consulta, edición y eliminación de gastos se vinculan a la empresa activa (workspace_id), en línea con el modelo multiempresa del CRM.
- Se valida sesión, empresa activa, fecha, concepto, categoría y monto antes de enviar.
- El botón muestra estado Guardando… y se bloquea durante el envío para evitar dobles clics.
- Se muestran errores de Supabase con código, mensaje, detalle y sugerencia cuando están disponibles, en vez de fallar silenciosamente.
- Se actualiza el parámetro de versión del módulo para evitar que el navegador reutilice crm-data.js en caché.

IMPORTANTE
El ZIP recibido no contiene la migración SQL original de crm_expenses ni permite consultar el esquema/RLS del proyecto Supabase. Por eso, el parche asume que crm_expenses tiene workspace_id, como corresponde al modelo multiempresa. Si al probar aparece un error indicando que workspace_id no existe, no ejecutes SQL improvisado: comparte el error exacto y ajustaremos el parche a la estructura real.

VALIDACIÓN
Se verificó la sintaxis JavaScript de crm-data.js con Node.js. No se realizó una inserción real contra Supabase porque no hay una sesión ni credenciales de proyecto conectadas a este entorno.
