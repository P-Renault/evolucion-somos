-- NUVORA SOCIAL MEDIA · SM-02/03
-- Editor multimedia del calendario existente.
-- Migración aditiva: conserva publicaciones y media_url históricos.

ALTER TABLE public.social_publication_calendar
  ADD COLUMN IF NOT EXISTS media_assets jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.social_publication_calendar.media_assets IS
  'Lista de recursos multimedia privados asociados a la publicación: path, name, mime_type y size_bytes.';

-- El bucket sm-media-assets y sus políticas por workspace se crean en SM-01.
-- Verificación: el bucket debe existir y ser privado.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'sm-media-assets' AND public = false
  ) THEN
    RAISE EXCEPTION 'No existe el bucket privado sm-media-assets. Ejecuta primero SM-01.';
  END IF;
END $$;
