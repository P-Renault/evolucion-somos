-- ============================================================
-- NUVORA CRM · NV-03.2 · IDEMPOTENCIA Y COMPROBANTES DE COBRO
-- Requiere que NV-03.2 (recalculo desde crm_sale_payments)
-- ya esté instalada.
-- ============================================================

BEGIN;

-- 1. Columna nullable: no altera movimientos históricos.
ALTER TABLE public.crm_sale_payments
  ADD COLUMN IF NOT EXISTS idempotency_key uuid;

-- Una clave solo puede identificar un movimiento por usuario.
CREATE UNIQUE INDEX IF NOT EXISTS
  crm_sale_payments_created_idempotency_uidx
ON public.crm_sale_payments (created_by, idempotency_key)
WHERE idempotency_key IS NOT NULL;

-- 2. Retirar la firma antigua para evitar una ruta sin idempotencia.
DROP FUNCTION IF EXISTS public.crm_register_sale_payment(
  uuid, numeric, text, timestamptz, text, text, text
);

-- 3. Registro transaccional e idempotente.
-- p_idempotency_key es obligatorio y se ubica antes de los
-- argumentos opcionales por las reglas de PostgreSQL.
CREATE FUNCTION public.crm_register_sale_payment(
  p_sale_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_payment_date timestamptz,
  p_idempotency_key uuid,
  p_reference text DEFAULT NULL,
  p_receipt_number text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_sale public.crm_sales%ROWTYPE;
  v_existing public.crm_sale_payments%ROWTYPE;
  v_payment_id uuid;
  v_recorded numeric(14,2);
  v_paid numeric(14,2);
  v_balance numeric(14,2);
  v_method text;
  v_reference text;
  v_receipt_number text;
  v_notes text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Se requiere una sesión autenticada.';
  END IF;

  IF p_sale_id IS NULL THEN
    RAISE EXCEPTION 'La venta es obligatoria.';
  END IF;
  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'La clave de idempotencia es obligatoria.';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'El importe debe ser mayor que cero.';
  END IF;
  IF p_payment_date IS NULL THEN
    RAISE EXCEPTION 'La fecha y hora del cobro son obligatorias.';
  END IF;

  v_method := NULLIF(btrim(p_payment_method), '');
  IF v_method IS NULL THEN
    RAISE EXCEPTION 'El medio de pago es obligatorio.';
  END IF;

  v_reference := NULLIF(btrim(p_reference), '');
  v_receipt_number := NULLIF(btrim(p_receipt_number), '');
  v_notes := NULLIF(btrim(p_notes), '');

  -- Serializa operaciones concurrentes sobre la misma venta.
  SELECT * INTO v_sale
  FROM public.crm_sales
  WHERE id = p_sale_id
    AND created_by = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'No se encontró la venta o no tienes permiso para modificarla.';
  END IF;

  -- Reintento de una operación ya confirmada: devolver el mismo ID.
  SELECT * INTO v_existing
  FROM public.crm_sale_payments
  WHERE created_by = v_user_id
    AND idempotency_key = p_idempotency_key
  LIMIT 1;

  IF FOUND THEN
    IF v_existing.sale_id IS DISTINCT FROM p_sale_id
       OR v_existing.amount IS DISTINCT FROM ROUND(p_amount, 2)
       OR v_existing.payment_method IS DISTINCT FROM v_method
       OR v_existing.payment_date IS DISTINCT FROM p_payment_date
       OR v_existing.reference IS DISTINCT FROM v_reference
       OR v_existing.receipt_number IS DISTINCT FROM v_receipt_number
       OR v_existing.notes IS DISTINCT FROM v_notes THEN
      RAISE EXCEPTION
        'La clave de idempotencia ya fue utilizada con datos diferentes.';
    END IF;

    RETURN v_existing.id;
  END IF;

  IF v_sale.status = 'Anulada' THEN
    RAISE EXCEPTION 'No se pueden registrar cobros en una venta anulada.';
  END IF;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_recorded
  FROM public.crm_sale_payments
  WHERE sale_id = p_sale_id;

  v_paid := COALESCE(v_sale.legacy_paid_amount, 0) + v_recorded;
  v_balance := COALESCE(v_sale.total, 0) - v_paid;

  IF v_balance <= 0 THEN
    RAISE EXCEPTION 'La venta no tiene saldo pendiente.';
  END IF;
  IF ROUND(p_amount, 2) > v_balance THEN
    RAISE EXCEPTION
      'El cobro supera el saldo pendiente. Saldo disponible: %',
      v_balance;
  END IF;

  INSERT INTO public.crm_sale_payments (
    sale_id,
    amount,
    payment_method,
    payment_date,
    reference,
    receipt_number,
    notes,
    created_by,
    idempotency_key
  ) VALUES (
    p_sale_id,
    ROUND(p_amount, 2),
    v_method,
    p_payment_date,
    v_reference,
    v_receipt_number,
    v_notes,
    v_user_id,
    p_idempotency_key
  )
  RETURNING id INTO v_payment_id;

  -- El trigger de crm_sale_payments recalcula paid_amount y
  -- payment_status. El estado comercial NO se modifica.
  UPDATE public.crm_sales
  SET payment_method = v_method
  WHERE id = p_sale_id;

  RETURN v_payment_id;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_register_sale_payment(
  uuid, numeric, text, timestamptz, uuid, text, text, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_register_sale_payment(
  uuid, numeric, text, timestamptz, uuid, text, text, text
) TO authenticated, service_role;

-- 4. Asociar comprobante mediante RPC, sin habilitar UPDATE directo
-- sobre crm_sale_payments para el cliente.
CREATE OR REPLACE FUNCTION public.crm_set_sale_payment_receipt(
  p_payment_id uuid,
  p_receipt_path text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_sale_id uuid;
  v_prefix text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Se requiere una sesión autenticada.';
  END IF;
  IF p_payment_id IS NULL OR NULLIF(btrim(p_receipt_path), '') IS NULL THEN
    RAISE EXCEPTION 'El movimiento y la ruta del comprobante son obligatorios.';
  END IF;

  SELECT sale_id INTO v_sale_id
  FROM public.crm_sale_payments
  WHERE id = p_payment_id
    AND created_by = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró el cobro o no tienes permiso.';
  END IF;

  v_prefix := v_user_id::text || '/' || v_sale_id::text || '/' || p_payment_id::text || '-';
  IF left(p_receipt_path, length(v_prefix)) <> v_prefix THEN
    RAISE EXCEPTION 'La ruta del comprobante no corresponde al cobro.';
  END IF;

  UPDATE public.crm_sale_payments
  SET receipt_path = p_receipt_path
  WHERE id = p_payment_id
    AND created_by = v_user_id;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_set_sale_payment_receipt(uuid, text)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_set_sale_payment_receipt(uuid, text)
TO authenticated;

COMMENT ON COLUMN public.crm_sale_payments.idempotency_key IS
  'Clave única por usuario para impedir cobros duplicados ante reintentos. NV-03.2.';

COMMIT;

-- Verificación posterior
SELECT
  column_name,
  data_type,
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'crm_sale_payments'
  AND column_name = 'idempotency_key';

SELECT
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'crm_sale_payments'
  AND indexname = 'crm_sale_payments_created_idempotency_uidx';

SELECT
  p.proname AS funcion,
  pg_get_function_identity_arguments(p.oid) AS argumentos
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'crm_register_sale_payment',
    'crm_set_sale_payment_receipt'
  )
ORDER BY p.proname;
