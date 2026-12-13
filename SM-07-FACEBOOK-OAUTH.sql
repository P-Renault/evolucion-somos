-- NUVORA SM-07 · Facebook Pages OAuth
-- Migración aditiva. No modifica ni elimina la conexión OAuth de Instagram.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.sm_oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash text NOT NULL UNIQUE,
  workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sm_oauth_states_expiry_idx
  ON public.sm_oauth_states(expires_at);
ALTER TABLE public.sm_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sm_oauth_states FROM anon, authenticated;

ALTER TABLE public.sm_connections
  ADD COLUMN IF NOT EXISTS encrypted_access_token text,
  ADD COLUMN IF NOT EXISTS token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

-- La restricción de plataforma existente debe admitir ambas redes.
-- Si la tabla ya tiene la restricción SM-04/05, esta operación no la reemplaza.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sm_connections'::regclass
      AND conname = 'sm_connections_platform_check'
  ) THEN
    ALTER TABLE public.sm_connections
      ADD CONSTRAINT sm_connections_platform_check
      CHECK (platform IN ('facebook','instagram'));
  END IF;
END $$;

COMMENT ON COLUMN public.sm_connections.encrypted_access_token IS
'Token de acceso cifrado con AES-GCM por Edge Function. Nunca exponerlo al cliente.';
COMMENT ON COLUMN public.sm_connections.metadata IS
'Metadatos no secretos de la cuenta conectada.';
