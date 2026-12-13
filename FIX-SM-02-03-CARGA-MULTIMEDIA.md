# NUVORA · Corrección de carga y vista previa multimedia del calendario

## Archivos modificados
- `crm.html`
- `crm-data.js`

## Correcciones
1. La tarjeta del calendario ya no intenta acceder a una variable `sb` fuera del módulo de datos. Solicita la URL firmada a `CRMStore.getPublicationMediaUrl()`.
2. Las URL firmadas se generan desde el cliente Supabase autenticado y solo para rutas que pertenecen al workspace activo. El bucket `sm-media-assets` permanece privado.
3. La vista previa identifica videos por MIME type y, como respaldo, por extensión (`mp4`, `mov`, `qt`).
4. La carga valida formato, tamaño y cantidad; si falla un archivo de una selección múltiple, elimina los archivos que alcanzó a subir y devuelve el error concreto.
5. La validación de zona horaria y fecha ocurre antes de subir archivos.
6. Si la publicación no se puede guardar después de subir los archivos, se eliminan los archivos nuevos para evitar residuos en Storage.

## Despliegue
1. Mantener ejecutadas las migraciones `SM-01-FUNDAMENTOS-MULTICLIENTE.sql` y `SM-02-03-EDITOR-MULTIMEDIA.sql` en Supabase.
2. Confirmar que existe el bucket privado `sm-media-assets` con límite de 100 MB y los MIME types JPEG, PNG, WebP, GIF, MP4 y QuickTime.
3. Confirmar que las políticas de `storage.objects` permiten SELECT e INSERT a miembros del workspace y que la ruta comienza con el UUID del workspace.
4. Reemplazar `crm.html` y `crm-data.js` por los archivos de esta entrega y desplegar ambos juntos.
5. Probar con una imagen JPEG/PNG y un video MP4 pequeño: guardar, comprobar la tarjeta, reproducir el video, recargar la página y verificar que la vista previa persiste.

## Resultado esperado
Los archivos se guardan en Storage privado, sus rutas/metadatos se vinculan a `social_publication_calendar.media_assets`, `media_url` conserva la ruta del primer recurso para compatibilidad y las tarjetas muestran imágenes o reproductores de video mediante URL firmadas temporales.
