-- NUVORA CRM · NV-05.2 · VINCULACIÓN VENTAS → DOCUMENTOS
-- Migración aditiva: no elimina ni modifica ventas/documentos existentes.

ALTER TABLE public.crm_documents
  ADD COLUMN IF NOT EXISTS sale_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'crm_documents_sale_id_fkey'
      AND conrelid = 'public.crm_documents'::regclass
  ) THEN
    ALTER TABLE public.crm_documents
      ADD CONSTRAINT crm_documents_sale_id_fkey
      FOREIGN KEY (sale_id) REFERENCES public.crm_sales(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS crm_documents_sale_id_idx
  ON public.crm_documents (sale_id) WHERE sale_id IS NOT NULL;

-- Evita más de un documento tributario principal activo por venta.
-- Las notas de crédito/débito y documentos recibidos no quedan afectados.
CREATE UNIQUE INDEX IF NOT EXISTS crm_documents_one_primary_per_sale_idx
  ON public.crm_documents (sale_id)
  WHERE sale_id IS NOT NULL
    AND direction = 'Emitido'
    AND document_type IN ('Boleta electrónica', 'Factura electrónica')
    AND COALESCE(status, '') <> 'Anulado';

COMMENT ON COLUMN public.crm_documents.sale_id IS
  'Venta de CRM que origina el documento emitido; NULL para documentos recibidos o registros históricos sin vínculo.';
