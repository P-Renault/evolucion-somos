# NUVORA Social Media · SM-07 Facebook Pages OAuth

## Alcance
- Agrega OAuth independiente para Facebook Pages.
- No modifica `meta-oauth-start` ni `meta-oauth-callback` de Instagram.
- Solicita `pages_show_list`, `pages_read_engagement` y `pages_manage_posts`.
- Lista las páginas administradas mediante `me/accounts` y almacena el token de cada Página cifrado con AES-GCM en `sm_connections`.
- Valida sesión Supabase, pertenencia al workspace y rol `owner`/`admin`.
- Amplía `meta-connections` para devolver las conexiones Facebook e Instagram del workspace.
- Añade el panel y el botón Conectar Facebook en REDES & CANALES.

## Archivos
- `supabase/functions/meta-facebook-oauth-start/index.ts`
- `supabase/functions/meta-facebook-oauth-callback/index.ts`
- `supabase/functions/meta-connections/index.ts`
- `supabase/config.toml`
- `crm-data.js`
- `crm.html`
- `SM-07-FACEBOOK-OAUTH.sql`

## Instalación
1. Respaldar Supabase y el frontend publicado.
2. Ejecutar `SM-07-FACEBOOK-OAUTH.sql` en Supabase SQL Editor.
3. Desplegar las funciones `meta-facebook-oauth-start`, `meta-facebook-oauth-callback` y `meta-connections`.
4. En Supabase, configurar `meta-facebook-oauth-start` y `meta-connections` con Verify JWT activado; `meta-facebook-oauth-callback` con Verify JWT desactivado.
5. En Meta for Developers > Facebook Login > Settings, agregar como URI OAuth válida:
   `https://<PROJECT-REF>.supabase.co/functions/v1/meta-facebook-oauth-callback`
6. Confirmar los Secrets existentes: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (o `SUPABASE_PUBLISHABLE_KEY`), `SUPABASE_SERVICE_ROLE_KEY`, `META_APP_ID`, `META_APP_SECRET`, `META_TOKEN_ENCRYPTION_KEY`, `META_GRAPH_VERSION` (opcional) y `NUVORA_APP_URL` (opcional).
7. Publicar `crm-data.js` y `crm.html`.
8. Iniciar sesión como `owner` o `admin`, abrir REDES & CANALES y pulsar Conectar Facebook.

## Validaciones y límites
- La autorización no garantiza que Meta permita publicar inmediatamente. La app puede requerir modo Live, verificación empresarial y revisión/aprobación de permisos avanzados según quién use el CRM.
- La publicación real debe probarse aparte con una Página de prueba y el token de Página recuperado por el backend.
- El token de Página queda cifrado en `sm_connections`; no se entrega al navegador.
- La expiración de token de Página no se declara indefinida como garantía: se registra `token_expires_at = null` cuando Meta no entrega una expiración de Página.
- La integración lista y conecta todas las páginas que devuelve `me/accounts`; la selección individual de página para campañas/publicaciones puede añadirse después.
- No se alteran tablas de publicaciones, calendario, sincronización ni el flujo de Instagram.
