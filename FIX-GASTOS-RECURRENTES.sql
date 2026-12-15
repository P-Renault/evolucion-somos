-- NUVORA FIN-02 · Limpieza puntual de reglas duplicadas de Titan Mail
-- Conserva la regla más antigua y elimina únicamente las copias idénticas
-- del mismo usuario, concepto, categoría, monto, frecuencia e intervalo.
-- No elimina movimientos de crm_expenses ni otros gastos.

BEGIN;

-- Reasigna eventuales movimientos vinculados a una copia al registro canónico.
WITH ranked AS (
  SELECT
    id,
    FIRST_VALUE(id) OVER (
      PARTITION BY created_by, lower(trim(description)), lower(trim(category)), amount,
                   frequency, interval_count, start_date, COALESCE(end_date, DATE '9999-12-31')
      ORDER BY created_at ASC, id ASC
    ) AS canonical_id,
    ROW_NUMBER() OVER (
      PARTITION BY created_by, lower(trim(description)), lower(trim(category)), amount,
                   frequency, interval_count, start_date, COALESCE(end_date, DATE '9999-12-31')
      ORDER BY created_at ASC, id ASC
    ) AS rn
  FROM public.crm_recurring_expenses
  WHERE lower(trim(description)) = 'suscripcion titan mail teayudo@somossoftware.net'
    AND amount = 1990
    AND frequency = 'Mensual'
    AND interval_count = 1
    AND start_date = DATE '2026-12-15'
    AND status = 'Activo'
), duplicates AS (
  SELECT id, canonical_id FROM ranked WHERE rn > 1
)
UPDATE public.crm_expenses e
SET recurring_expense_id = d.canonical_id
FROM duplicates d
WHERE e.recurring_expense_id = d.id;

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY created_by, lower(trim(description)), lower(trim(category)), amount,
                   frequency, interval_count, start_date, COALESCE(end_date, DATE '9999-12-31')
      ORDER BY created_at ASC, id ASC
    ) AS rn
  FROM public.crm_recurring_expenses
  WHERE lower(trim(description)) = 'suscripcion titan mail teayudo@somossoftware.net'
    AND amount = 1990
    AND frequency = 'Mensual'
    AND interval_count = 1
    AND start_date = DATE '2026-12-15'
    AND status = 'Activo'
)
DELETE FROM public.crm_recurring_expenses r
USING ranked d
WHERE r.id = d.id AND d.rn > 1;

COMMIT;

-- Verificación: debe quedar una única regla activa de Titan Mail.
SELECT id, description, amount, frequency, next_run_date, status
FROM public.crm_recurring_expenses
WHERE lower(trim(description)) = 'suscripcion titan mail teayudo@somossoftware.net'
  AND amount = 1990
  AND frequency = 'Mensual'
  AND interval_count = 1
  AND start_date = DATE '2026-12-15'
  AND status = 'Activo';
