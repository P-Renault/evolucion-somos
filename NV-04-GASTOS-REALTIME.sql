-- NV-04 · Habilitar actualización en tiempo real del módulo de gastos.
-- Script idempotente: no modifica datos, tablas, columnas ni políticas RLS.
DO $$
DECLARE
  v_table text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'La publicación supabase_realtime no existe; omitiendo habilitación.';
    RETURN;
  END IF;

  FOREACH v_table IN ARRAY ARRAY['crm_expenses', 'crm_recurring_expenses']
  LOOP
    IF to_regclass(format('public.%I', v_table)) IS NULL THEN
      RAISE NOTICE 'No existe public.%; se omite.', v_table;
    ELSIF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      RAISE NOTICE 'public.% agregado a supabase_realtime.', v_table;
    ELSE
      RAISE NOTICE 'public.% ya estaba habilitada.', v_table;
    END IF;
  END LOOP;
END $$;
