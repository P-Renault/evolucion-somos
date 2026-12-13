-- NV-05 · Registro documental + preparación de integración SII (sin conexión ni emisión)
-- Migración aditiva: no modifica ni elimina datos de otros módulos.

CREATE TABLE IF NOT EXISTS public.crm_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type text NOT NULL,
  direction text NOT NULL DEFAULT 'Recibido' CHECK (direction IN ('Recibido','Emitido')),
  folio text NOT NULL,
  issue_date date NOT NULL DEFAULT CURRENT_DATE,
  due_date date,
  issuer_rut text,
  issuer_name text,
  receiver_rut text,
  receiver_name text,
  net_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (net_amount >= 0),
  exempt_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (exempt_amount >= 0),
  iva_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (iva_amount >= 0),
  total_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  status text NOT NULL DEFAULT 'Registrado',
  file_path text,
  notes text,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS crm_documents_owner_date_idx
  ON public.crm_documents (created_by, issue_date DESC);
CREATE INDEX IF NOT EXISTS crm_documents_owner_folio_idx
  ON public.crm_documents (created_by, folio);

ALTER TABLE public.crm_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS crm_documents_select_own ON public.crm_documents;
DROP POLICY IF EXISTS crm_documents_insert_own ON public.crm_documents;
DROP POLICY IF EXISTS crm_documents_update_own ON public.crm_documents;
DROP POLICY IF EXISTS crm_documents_delete_own ON public.crm_documents;
CREATE POLICY crm_documents_select_own ON public.crm_documents
  FOR SELECT TO authenticated USING (created_by = auth.uid());
CREATE POLICY crm_documents_insert_own ON public.crm_documents
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
CREATE POLICY crm_documents_update_own ON public.crm_documents
  FOR UPDATE TO authenticated USING (created_by = auth.uid()) WITH CHECK (created_by = auth.uid());
CREATE POLICY crm_documents_delete_own ON public.crm_documents
  FOR DELETE TO authenticated USING (created_by = auth.uid());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_documents TO authenticated;

-- Bucket privado para respaldos PDF/XML. No publica archivos ni expone credenciales.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('crm-document-files', 'crm-document-files', false, 10485760,
        ARRAY['application/pdf','application/xml','text/xml','image/jpeg','image/png'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS crm_document_files_select_own ON storage.objects;
DROP POLICY IF EXISTS crm_document_files_insert_own ON storage.objects;
DROP POLICY IF EXISTS crm_document_files_update_own ON storage.objects;
DROP POLICY IF EXISTS crm_document_files_delete_own ON storage.objects;
CREATE POLICY crm_document_files_select_own ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'crm-document-files' AND (storage.foldername(name))[1] = auth.uid()::text
  );
CREATE POLICY crm_document_files_insert_own ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'crm-document-files' AND (storage.foldername(name))[1] = auth.uid()::text
  );
CREATE POLICY crm_document_files_update_own ON storage.objects
  FOR UPDATE TO authenticated USING (
    bucket_id = 'crm-document-files' AND (storage.foldername(name))[1] = auth.uid()::text
  ) WITH CHECK (
    bucket_id = 'crm-document-files' AND (storage.foldername(name))[1] = auth.uid()::text
  );
CREATE POLICY crm_document_files_delete_own ON storage.objects
  FOR DELETE TO authenticated USING (
    bucket_id = 'crm-document-files' AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Registro de preparación: deliberadamente no contiene claves, certificados ni tokens.
CREATE TABLE IF NOT EXISTS public.crm_sii_readiness (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  readiness_status text NOT NULL DEFAULT 'preparacion' CHECK (readiness_status IN ('preparacion','certificacion','habilitado')),
  sii_environment text CHECK (sii_environment IN ('certificacion','produccion')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.crm_sii_readiness ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS crm_sii_readiness_select_own ON public.crm_sii_readiness;
DROP POLICY IF EXISTS crm_sii_readiness_insert_own ON public.crm_sii_readiness;
DROP POLICY IF EXISTS crm_sii_readiness_update_own ON public.crm_sii_readiness;
CREATE POLICY crm_sii_readiness_select_own ON public.crm_sii_readiness
  FOR SELECT TO authenticated USING (created_by = auth.uid());
CREATE POLICY crm_sii_readiness_insert_own ON public.crm_sii_readiness
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
CREATE POLICY crm_sii_readiness_update_own ON public.crm_sii_readiness
  FOR UPDATE TO authenticated USING (created_by = auth.uid()) WITH CHECK (created_by = auth.uid());
GRANT SELECT, INSERT, UPDATE ON public.crm_sii_readiness TO authenticated;

INSERT INTO public.crm_sii_readiness (created_by, readiness_status, notes)
SELECT id, 'preparacion', 'Conector SII preparado a nivel de arquitectura; emisión y conexión desactivadas hasta completar requisitos y certificación.'
FROM auth.users
WHERE id = auth.uid()
ON CONFLICT (created_by) DO NOTHING;
