-- NUVORA SOCIAL MEDIA · SM-01
-- Fundamentos multicliente y reutilización del calendario editorial existente.
-- Migración aditiva. No elimina publicaciones ni datos históricos.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.sm_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  plan_code text NOT NULL DEFAULT 'pilot',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sm_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'editor' CHECK (role IN ('owner','admin','editor','analyst','approver')),
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,user_id)
);
CREATE INDEX IF NOT EXISTS sm_members_user_idx ON public.sm_members(user_id,workspace_id);

-- El calendario existente se conserva; se añade únicamente la pertenencia al workspace.
ALTER TABLE public.social_publication_calendar
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.sm_workspaces(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS sm_calendar_workspace_date_idx
  ON public.social_publication_calendar(organization_id,scheduled_at);

CREATE OR REPLACE FUNCTION public.sm_is_workspace_member(p_workspace_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sm_members m
    WHERE m.workspace_id = p_workspace_id AND m.user_id = auth.uid()
  );
$$;

-- Inicializa el workspace piloto para el usuario autenticado.
-- El primer usuario que ejecute esta función será propietario del workspace Somos Software
-- y recibirá las planificaciones históricas que aún no tengan organization_id.
CREATE OR REPLACE FUNCTION public.sm_ensure_workspace()
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_workspace uuid;
  v_slug text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Se requiere una sesión autenticada.' USING ERRCODE = '28000';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_uid::text, 7319));

  SELECT m.workspace_id INTO v_workspace
  FROM public.sm_members m
  WHERE m.user_id = v_uid
  ORDER BY m.created_at
  LIMIT 1;

  IF v_workspace IS NOT NULL THEN
    RETURN v_workspace;
  END IF;

  v_slug := 'somos-software-' || substr(replace(v_uid::text,'-',''),1,8);
  INSERT INTO public.sm_workspaces(name,slug,owner_user_id,plan_code)
  VALUES ('Somos Software',v_slug,v_uid,'pilot')
  RETURNING id INTO v_workspace;

  INSERT INTO public.sm_members(workspace_id,user_id,role)
  VALUES (v_workspace,v_uid,'owner')
  ON CONFLICT (workspace_id,user_id) DO NOTHING;

  -- Migración de las planificaciones heredadas del calendario único al workspace piloto.
  UPDATE public.social_publication_calendar
  SET organization_id = v_workspace
  WHERE organization_id IS NULL;

  RETURN v_workspace;
END;
$$;

REVOKE ALL ON FUNCTION public.sm_ensure_workspace() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sm_ensure_workspace() TO authenticated;
REVOKE ALL ON FUNCTION public.sm_is_workspace_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sm_is_workspace_member(uuid) TO authenticated;

ALTER TABLE public.sm_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sm_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sm_workspaces_select_member ON public.sm_workspaces;
CREATE POLICY sm_workspaces_select_member ON public.sm_workspaces
FOR SELECT TO authenticated USING (public.sm_is_workspace_member(id));

DROP POLICY IF EXISTS sm_members_select_workspace ON public.sm_members;
CREATE POLICY sm_members_select_workspace ON public.sm_members
FOR SELECT TO authenticated USING (public.sm_is_workspace_member(workspace_id));

GRANT SELECT ON public.sm_workspaces, public.sm_members TO authenticated;

-- Reemplaza las políticas heredadas que permitían a cualquier usuario autenticado
-- consultar/modificar todo el calendario.
DROP POLICY IF EXISTS "social_calendar_authenticated_select" ON public.social_publication_calendar;
DROP POLICY IF EXISTS "social_calendar_authenticated_insert" ON public.social_publication_calendar;
DROP POLICY IF EXISTS "social_calendar_authenticated_update" ON public.social_publication_calendar;
DROP POLICY IF EXISTS "social_calendar_authenticated_delete" ON public.social_publication_calendar;
DROP POLICY IF EXISTS sm_calendar_select_member ON public.social_publication_calendar;
DROP POLICY IF EXISTS sm_calendar_insert_member ON public.social_publication_calendar;
DROP POLICY IF EXISTS sm_calendar_update_member ON public.social_publication_calendar;
DROP POLICY IF EXISTS sm_calendar_delete_member ON public.social_publication_calendar;

CREATE POLICY sm_calendar_select_member ON public.social_publication_calendar
FOR SELECT TO authenticated USING (public.sm_is_workspace_member(organization_id));
CREATE POLICY sm_calendar_insert_member ON public.social_publication_calendar
FOR INSERT TO authenticated WITH CHECK (public.sm_is_workspace_member(organization_id));
CREATE POLICY sm_calendar_update_member ON public.social_publication_calendar
FOR UPDATE TO authenticated USING (public.sm_is_workspace_member(organization_id))
WITH CHECK (public.sm_is_workspace_member(organization_id));
CREATE POLICY sm_calendar_delete_member ON public.social_publication_calendar
FOR DELETE TO authenticated USING (public.sm_is_workspace_member(organization_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.social_publication_calendar TO authenticated;

-- Biblioteca multimedia privada por workspace. La estructura de assets se ampliará en SM-03.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES (
  'sm-media-assets','sm-media-assets',false,104857600,
  ARRAY['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS sm_media_select_member ON storage.objects;
DROP POLICY IF EXISTS sm_media_insert_member ON storage.objects;
DROP POLICY IF EXISTS sm_media_update_member ON storage.objects;
DROP POLICY IF EXISTS sm_media_delete_member ON storage.objects;

CREATE POLICY sm_media_select_member ON storage.objects
FOR SELECT TO authenticated USING (
  bucket_id = 'sm-media-assets'
  AND public.sm_is_workspace_member((storage.foldername(name))[1]::uuid)
);
CREATE POLICY sm_media_insert_member ON storage.objects
FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'sm-media-assets'
  AND public.sm_is_workspace_member((storage.foldername(name))[1]::uuid)
);
CREATE POLICY sm_media_update_member ON storage.objects
FOR UPDATE TO authenticated USING (
  bucket_id = 'sm-media-assets'
  AND public.sm_is_workspace_member((storage.foldername(name))[1]::uuid)
) WITH CHECK (
  bucket_id = 'sm-media-assets'
  AND public.sm_is_workspace_member((storage.foldername(name))[1]::uuid)
);
CREATE POLICY sm_media_delete_member ON storage.objects
FOR DELETE TO authenticated USING (
  bucket_id = 'sm-media-assets'
  AND public.sm_is_workspace_member((storage.foldername(name))[1]::uuid)
);

-- Para incorporar colaboradores, el propietario/admin deberá crear membresías
-- explícitas en sm_members. No se concede acceso automático a otros usuarios.
COMMENT ON TABLE public.sm_workspaces IS 'Espacios de trabajo aislados para NUVORA Social Media.';
COMMENT ON COLUMN public.social_publication_calendar.organization_id IS 'Workspace propietario de la planificación editorial.';
