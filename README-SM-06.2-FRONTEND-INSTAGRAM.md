# NUVORA Social Media — SM-06.2 Frontend Instagram OAuth

## Archivos incluidos
- `crm.html`: agrega el panel de conexión Instagram dentro de REDES & CANALES, el botón de autorización y actualización de estado.
- `crm-data.js`: agrega los métodos `startInstagramOAuth()` y `listMetaConnections()` usando el cliente Supabase autenticado.

## Instalación
1. Reemplaza `crm.html` y `crm-data.js` en el repositorio por estos archivos.
2. Publica ambos archivos junto con el resto del frontend.
3. Inicia sesión en NUVORA y abre REDES & CANALES.
4. Pulsa **Conectar Instagram**. La app invoca `meta-oauth-start` con el workspace devuelto por `sm_ensure_workspace()` y redirige al usuario a Meta.
5. Al finalizar el callback de Meta, vuelve al CRM y pulsa **Actualizar conexión**.

## Configuración de funciones
- `meta-oauth-start`: Verify JWT activado.
- `meta-oauth-callback`: Verify JWT desactivado.
- `meta-connections`: Verify JWT activado.

## Consideraciones
- El frontend no lee ni almacena tokens.
- El endpoint `meta-connections` debe devolver `{ ok: true, connections: [...] }` (o `{ data: { connections: [...] } }`) con campos de cuenta no sensibles, por ejemplo `platform`, `account_name`, `username`, `external_account_id` y `status`.
- `meta-oauth-start` debe aceptar `{ workspace_id }` y devolver `{ ok: true, authorization_url }`.
- La implementación mantiene el workspace obtenido por `sm_ensure_workspace()`; la Edge Function debe validar que el usuario autenticado sea miembro de ese workspace.
- No se modifica la sincronización de métricas, la publicación, el calendario ni WhatsApp.
- El callback actualmente responde según su implementación desplegada. Si muestra una página final de confirmación, vuelve manualmente al CRM y usa **Actualizar conexión**.

## Validación
Se comprobó la sintaxis JavaScript de `crm-data.js` y del módulo JavaScript embebido en `crm.html` con `node --check`. Esto no sustituye la prueba real con una cuenta profesional de Instagram y Meta App Review/permisos correspondientes.
