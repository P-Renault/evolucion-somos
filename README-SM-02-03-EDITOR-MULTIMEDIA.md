# NUVORA Social Media · SM-02/03 Editor multimedia

## Cambios
- Se conserva el calendario editorial y sus publicaciones históricas.
- El campo de URL multimedia se sustituye por selector de archivos del dispositivo.
- Admite múltiples imágenes y videos compatibles para publicaciones/carruseles.
- Vista previa local y eliminación de recursos seleccionados antes de guardar.
- Subida al bucket privado `sm-media-assets`, bajo la carpeta del workspace (`workspace_uuid/...`).
- El calendario guarda metadatos en `media_assets` (JSONB) y conserva `media_url` como ruta del primer recurso para compatibilidad.
- Caption ampliado a 10.000 caracteres con contador en tiempo real. Los límites reales por red se validarán antes de publicar.

## Instalación
1. Ejecutar `SM-02-03-EDITOR-MULTIMEDIA.sql` en Supabase después de SM-01.
2. Reemplazar `crm.html` y `crm-data.js` por los incluidos.
3. Publicar y probar con una imagen pequeña y luego con un video.

## Límites actuales del editor
- Máximo 10 archivos por publicación.
- Máximo 100 MB por archivo en la interfaz; el bucket SM-01 tiene límite de 100 MB.
- Tipos: JPEG, PNG, WebP, GIF, MP4 y QuickTime.
- Los recursos se suben como privados. Esta entrega almacena y vincula los archivos, pero todavía no publica en Meta ni genera URLs públicas permanentes.
- No incluye biblioteca reutilizable independiente ni carrusel con ordenación drag-and-drop; quedan para evolución posterior.

## Seguridad
Las rutas comienzan con el UUID del workspace, requerido por las políticas del bucket creadas en SM-01. No se utiliza service_role en el navegador.
