-- ============================================================
-- NUVORA CRM · NV-03 · CONCILIACIÓN COMERCIAL
-- Conserva el detalle de ítems al convertir cotizaciones en ventas.
-- Migración aditiva e idempotente. No modifica WhatsApp.
-- ============================================================

ALTER TABLE public.crm_sales
  ADD COLUMN IF NOT EXISTS items jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Garantiza que el detalle sea siempre una lista JSON.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.crm_sales'::regclass
      AND conname = 'crm_sales_items_array_check'
  ) THEN
    ALTER TABLE public.crm_sales
      ADD CONSTRAINT crm_sales_items_array_check
      CHECK (jsonb_typeof(items) = 'array');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS crm_sales_items_gin_idx
  ON public.crm_sales USING gin (items);

CREATE INDEX IF NOT EXISTS crm_sales_contact_quote_idx
  ON public.crm_sales (contact_id, quote_id);

COMMENT ON COLUMN public.crm_sales.items IS
  'Snapshot inmutable de productos y servicios heredados de la cotización origen (NV-03).';

-- Verificación de migración
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'crm_sales'
  AND column_name = 'items';
