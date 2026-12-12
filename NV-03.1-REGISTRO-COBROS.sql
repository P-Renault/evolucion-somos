-- ============================================================
-- NUVORA CRM · NV-03.1 · TRAZABILIDAD DE COBROS
-- Registra cada cobro como movimiento independiente y actualiza
-- crm_sales en una sola transacción mediante RPC.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.crm_sale_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES public.crm_sales(id) ON DELETE CASCADE,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL,
  payment_date timestamptz NOT NULL,
  reference text,
  receipt_number text,
  notes text,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS crm_sale_payments_sale_date_idx
  ON public.crm_sale_payments (sale_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS crm_sale_payments_created_by_idx
  ON public.crm_sale_payments (created_by);

ALTER TABLE public.crm_sale_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_sale_payments_select_own ON public.crm_sale_payments;
CREATE POLICY crm_sale_payments_select_own
  ON public.crm_sale_payments FOR SELECT
  USING (created_by = auth.uid());

-- No se permite insertar/actualizar directamente desde el cliente.
-- La escritura se realiza mediante la función transaccional SECURITY DEFINER.
DROP POLICY IF EXISTS crm_sale_payments_insert_own ON public.crm_sale_payments;
DROP POLICY IF EXISTS crm_sale_payments_update_own ON public.crm_sale_payments;
DROP POLICY IF EXISTS crm_sale_payments_delete_own ON public.crm_sale_payments;

CREATE OR REPLACE FUNCTION public.crm_register_sale_payment(
  p_sale_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_payment_date timestamptz,
  p_reference text DEFAULT NULL,
  p_receipt_number text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_sale public.crm_sales%ROWTYPE;
  v_payment_id uuid;
  v_new_paid numeric(14,2);
  v_total numeric(14,2);
  v_recorded numeric(14,2);
  v_unrecorded_paid numeric(14,2);
  v_is_historical boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Se requiere una sesión autenticada.';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'El importe debe ser mayor que cero.';
  END IF;
  IF NULLIF(btrim(p_payment_method), '') IS NULL THEN
    RAISE EXCEPTION 'El medio de pago es obligatorio.';
  END IF;
  IF p_payment_date IS NULL THEN
    RAISE EXCEPTION 'La fecha y hora del cobro son obligatorias.';
  END IF;

  SELECT * INTO v_sale
  FROM public.crm_sales
  WHERE id = p_sale_id AND created_by = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró la venta o no tienes permiso para modificarla.';
  END IF;

  v_total := COALESCE(v_sale.total, 0);
  SELECT COALESCE(SUM(amount),0) INTO v_recorded
  FROM public.crm_sale_payments WHERE sale_id = p_sale_id;
  v_unrecorded_paid := GREATEST(0, COALESCE(v_sale.paid_amount,0) - v_recorded);
  -- Si el importe cabe dentro de lo ya contabilizado en paid_amount,
  -- se documenta como histórico y NO vuelve a incrementar el total pagado.
  IF p_amount <= v_unrecorded_paid THEN
    v_is_historical := true;
    v_new_paid := COALESCE(v_sale.paid_amount,0);
  ELSE
    v_new_paid := COALESCE(v_sale.paid_amount, 0) + p_amount;
    IF v_new_paid > v_total THEN
      RAISE EXCEPTION 'El cobro supera el saldo pendiente de la venta.';
    END IF;
  END IF;

  INSERT INTO public.crm_sale_payments (
    sale_id, amount, payment_method, payment_date,
    reference, receipt_number, notes, created_by
  ) VALUES (
    p_sale_id, p_amount, btrim(p_payment_method), p_payment_date,
    NULLIF(btrim(p_reference), ''), NULLIF(btrim(p_receipt_number), ''),
    NULLIF(btrim(p_notes), ''), v_user_id
  ) RETURNING id INTO v_payment_id;

  UPDATE public.crm_sales
  SET paid_amount = v_new_paid,
      payment_method = btrim(p_payment_method),
      payment_status = CASE
        WHEN v_new_paid >= v_total AND v_total > 0 THEN 'Pagada'
        WHEN v_new_paid > 0 THEN 'Parcial'
        ELSE 'Pendiente'
      END,
      status = CASE
        WHEN v_new_paid >= v_total AND v_total > 0 THEN 'Pagada'
        ELSE status
      END,
      updated_at = now()
  WHERE id = p_sale_id;

  RETURN v_payment_id;
END;
$$;

REVOKE ALL ON FUNCTION public.crm_register_sale_payment(uuid,numeric,text,timestamptz,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_register_sale_payment(uuid,numeric,text,timestamptz,text,text,text) TO authenticated;

COMMENT ON TABLE public.crm_sale_payments IS
  'Historial de movimientos de cobro por venta. NV-03.1.';
COMMENT ON COLUMN public.crm_sale_payments.payment_date IS
  'Fecha y hora efectiva en que se recibió el pago.';
COMMENT ON COLUMN public.crm_sale_payments.reference IS
  'Referencia o número de operación del medio de pago.';
COMMENT ON COLUMN public.crm_sale_payments.receipt_number IS
  'Folio o identificador del comprobante del cobro.';

-- Verificación de despliegue
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'crm_sale_payments'
ORDER BY ordinal_position;
