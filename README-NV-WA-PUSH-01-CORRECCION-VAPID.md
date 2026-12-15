# NUVORA · Corrección VAPID para Web Push

Este parche corrige el error `The provided applicationServerKey is not valid` observado al activar las notificaciones desde Android.

## Archivos incluidos
- `supabase-config.js`: ahora contiene una clave pública VAPID P-256 válida.
- `CONFIGURAR-VAPID-WINDOWS.ps1`: configura en el proyecto Supabase los secretos públicos/privados que corresponden a esa misma clave.

## Aplicación
1. Reemplaza el `supabase-config.js` publicado en la raíz de `https://somossoftware.net/` por el incluido en este parche.
2. En un computador Windows con Supabase CLI instalado y autenticado (`supabase login`), abre PowerShell en la carpeta que contiene `CONFIGURAR-VAPID-WINDOWS.ps1` y ejecuta:
   ```powershell
   Set-ExecutionPolicy -Scope Process Bypass
   .\CONFIGURAR-VAPID-WINDOWS.ps1
   ```
3. Recarga NUVORA en Chrome Android. Si Chrome conserva una versión antigua, cierra la pestaña y vuelve a abrir el sitio.
4. Pulsa **Activar notificaciones** y acepta el permiso.
5. Pulsa **Probar alerta**. Debe aparecer la notificación local.

## Seguridad
- La clave privada se utiliza únicamente como secreto de Supabase; no está en `supabase-config.js` ni en el código del navegador.
- El script contiene la clave privada generada para este despliegue. No la publiques ni la compartas.
- Las claves pública y privada forman un único par; no mezcles claves de otros proyectos.

## Qué queda pendiente
Este parche resuelve la clave inválida del navegador y configura los secretos VAPID. La alerta remota real requiere además que `wa_push_channels` tenga asociado el `phone_number_id` real de Meta al workspace correcto. Después de activar el teléfono, la prueba final es enviar un WhatsApp real con Chrome en segundo plano.
