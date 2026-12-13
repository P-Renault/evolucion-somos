# NUVORA Social Media · SM-04/05 (base de zona horaria y cola)

## Incluye
- `crm.html`: selector IANA de zona horaria por publicación.
- `SM-04-05-ZONA-HORARIA-COLA-PUBLICACION.sql`: columna `scheduled_timezone`, cola por plataforma, historial de intentos, metadatos de conexiones y función backend para reclamar trabajos vencidos.

## Zona horaria
- Valor inicial: `America/Santiago`.
- El usuario puede elegir otra zona horaria IANA del selector.
- La fecha/hora local se convierte a UTC antes de guardarse en `scheduled_at`.
- La zona seleccionada se conserva en `scheduled_timezone` y se utiliza para mostrar la fecha.

## Instalación
1. Respaldar Supabase.
2. Ejecutar el SQL después de SM-01 y SM-02/03.
3. Reemplazar `crm.html`.
4. Probar una planificación nueva seleccionando explícitamente la zona horaria.
5. Editar una planificación existente y comprobar que la hora local no cambia.

## Estado real de publicación
Esta entrega prepara la cola y los metadatos de conexión, pero NO activa por sí sola la publicación automática. Para ello falta desplegar un worker Supabase Edge Function, configurar Supabase Cron/pg_net y Vault/Secrets, y completar OAuth de Meta con una aplicación registrada y permisos aprobados. No se debe guardar ningún token en el navegador ni marcar una publicación como publicada hasta recibir confirmación de la API.

## Conexión piloto Meta
Para conectar las cuentas reales de Somos Software hacen falta:
- Meta App ID y App Secret configurados como secretos de backend.
- URL de callback HTTPS registrada.
- Página de Facebook administrada por la cuenta autorizante.
- Cuenta Instagram profesional vinculada a la página, cuando aplique.
- Consentimiento OAuth del administrador y permisos aprobados por Meta.

No se incluyen credenciales en este ZIP. La prueba de publicación se habilitará después de completar OAuth y verificar los permisos.

## Actualización de tarjetas multimedia
- Las tarjetas del calendario ahora generan URL firmadas temporales desde el bucket privado `sm-media-assets`.
- Las imágenes se muestran como vista previa visual; los videos incluyen controles de reproducción.
- Los recursos múltiples se presentan en una cuadrícula adaptable.
- La vista previa requiere que el usuario autenticado tenga permisos de lectura RLS sobre la carpeta del workspace.
- No se hacen públicos los archivos; las URL firmadas tienen duración limitada.
- La zona horaria se aplica al formulario, al detalle de las tarjetas y a la ubicación del día en el calendario.
