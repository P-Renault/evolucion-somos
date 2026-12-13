-- NUVORA SOCIAL MEDIA · SM-04/05 · ZONA HORARIA + COLA DE PUBLICACIÓN
-- Ejecutar después de SM-01 y SM-02/03.
-- Esta migración prepara y encola trabajos; no publica hasta desplegar/configurar
-- el worker de Meta y completar OAuth/permisos de la aplicación.

ALTER TABLE public.social_publication_calendar
  ADD COLUMN IF NOT EXISTS scheduled_timezone text NOT NULL DEFAULT 'America/Santiago';

ALTER TABLE public.social_publication_calendar
  ADD COLUMN IF NOT EXISTS publication_state text NOT NULL DEFAULT 'scheduled'
  CHECK (publication_state IN ('scheduled','queued','processing','published','failed','cancelled'));

CREATE TABLE IF NOT EXISTS public.sm_publication_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
  publication_id uuid NOT NULL REFERENCES public.social_publication_calendar(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('facebook','instagram')),
  scheduled_at timestamptz NOT NULL,
  scheduled_timezone text NOT NULL DEFAULT 'America/Santiago',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','processing','published','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 4,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  external_post_id text,
  external_url text,
  last_error text,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(publication_id,platform)
);

CREATE INDEX IF NOT EXISTS sm_jobs_due_idx
ON public.sm_publication_jobs(status,next_attempt_at,scheduled_at)
WHERE status IN ('pending','failed');

CREATE TABLE IF NOT EXISTS public.sm_publication_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.sm_publication_jobs(id) ON DELETE CASCADE,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CHECK (outcome IN ('started','published','failed')),
  http_status integer,
  response_summary text,
  error_message text,
  attempt_number integer NOT NULL
);

ALTER TABLE public.sm_publication_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sm_publication_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sm_jobs_select_workspace ON public.sm_publication_jobs;
CREATE POLICY sm_jobs_select_workspace ON public.sm_publication_jobs
FOR SELECT TO authenticated
USING (public.sm_is_workspace_member(workspace_id));

DROP POLICY IF EXISTS sm_attempts_select_workspace ON public.sm_publication_attempts;
CREATE POLICY sm_attempts_select_workspace ON public.sm_publication_attempts
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.sm_publication_jobs j
  WHERE j.id = job_id AND public.sm_is_workspace_member(j.workspace_id)
));

GRANT SELECT ON public.sm_publication_jobs, public.sm_publication_attempts TO authenticated;

-- Cada canal selecionado se convierte en un trabajo independiente.
CREATE OR REPLACE FUNCTION public.sm_enqueue_publication_jobs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_channel text;
  v_platform text;
BEGIN
  IF NEW.status <> 'Planificada' OR NEW.organization_id IS NULL OR NEW.scheduled_at IS NULL THEN
    RETURN NEW;
  END IF;

  FOREACH v_channel IN ARRAY string_to_array(lower(coalesce(NEW.platform,'')),'+') LOOP
    v_platform := btrim(v_channel);
    IF v_platform IN ('facebook','instagram') THEN
      INSERT INTO public.sm_publication_jobs(
        workspace_id,publication_id,platform,scheduled_at,scheduled_timezone,idempotency_key
      )
      VALUES (
        NEW.organization_id,NEW.id,v_platform,NEW.scheduled_at,
        coalesce(NEW.scheduled_timezone,'America/Santiago'),
        NEW.id::text||':'||v_platform
      )
      ON CONFLICT (publication_id,platform) DO UPDATE
      SET scheduled_at=EXCLUDED.scheduled_at,
          scheduled_timezone=EXCLUDED.scheduled_timezone,
          status=CASE WHEN sm_publication_jobs.status='published'
                      THEN 'published' ELSE 'pending' END,
          next_attempt_at=now(),
          updated_at=now()
      WHERE sm_publication_jobs.status <> 'published';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sm_enqueue_publication_jobs
ON public.social_publication_calendar;
CREATE TRIGGER trg_sm_enqueue_publication_jobs
AFTER INSERT OR UPDATE OF status,scheduled_at,platform,organization_id,scheduled_timezone
ON public.social_publication_calendar
FOR EACH ROW EXECUTE FUNCTION public.sm_enqueue_publication_jobs();

-- La cola se ejecuta exclusivamente desde backend con service_role.
-- No conceder EXECUTE a authenticated ni exponer service_role en el navegador.
CREATE OR REPLACE FUNCTION public.sm_claim_due_publication_jobs(p_limit integer DEFAULT 10)
RETURNS SETOF public.sm_publication_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT id FROM public.sm_publication_jobs
    WHERE status IN ('pending','failed')
      AND next_attempt_at <= now()
      AND scheduled_at <= now()
      AND attempts < max_attempts
    ORDER BY scheduled_at
    FOR UPDATE SKIP LOCKED
    LIMIT greatest(1,least(coalesce(p_limit,10),50))
  )
  UPDATE public.sm_publication_jobs j
  SET status='processing',locked_at=now(),attempts=attempts+1,updated_at=now()
  FROM due
  WHERE j.id=due.id
  RETURNING j.*;
END;
$$;
REVOKE ALL ON FUNCTION public.sm_claim_due_publication_jobs(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sm_claim_due_publication_jobs(integer) TO service_role;

-- Encolar planificaciones existentes que aún estén pendientes.
UPDATE public.social_publication_calendar
SET status = status
WHERE status = 'Planificada'
  AND scheduled_at IS NOT NULL
  AND scheduled_at >= now();

-- Conexiones: almacenar únicamente metadatos aquí. Tokens OAuth se guardarán
-- en Supabase Vault/Secrets o en un almacén cifrado del backend, nunca en esta tabla.
CREATE TABLE IF NOT EXISTS public.sm_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('facebook','instagram')),
  external_account_id text NOT NULL,
  account_name text,
  token_secret_ref text,
  scopes text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','connected','expired','revoked','error')),
  connected_at timestamptz,
  last_verified_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,platform,external_account_id)
);
ALTER TABLE public.sm_connections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sm_connections_select_workspace ON public.sm_connections;
CREATE POLICY sm_connections_select_workspace ON public.sm_connections
FOR SELECT TO authenticated
USING (public.sm_is_workspace_member(workspace_id));
GRANT SELECT ON public.sm_connections TO authenticated;

COMMENT ON COLUMN public.social_publication_calendar.scheduled_timezone IS
'IANA timezone selected by the user; scheduled_at is stored as UTC timestamptz.';
COMMENT ON TABLE public.sm_publication_jobs IS
'Backend queue for real platform publishing. Jobs require a deployed worker and authorized platform connection.';
