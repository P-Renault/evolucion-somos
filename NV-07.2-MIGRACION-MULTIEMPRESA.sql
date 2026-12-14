-- ============================================================
-- NUVORA CRM | NV-07.2
-- Adaptación comercial multiempresa por workspace
-- Target inicial: Somos Software
-- Workspace: 677b0b3c-5fb2-4309-adb4-be7d50b3faae
--
-- IMPORTANTE:
-- 1) Ejecutar después de NV-07.1.
-- 2) Hacer backup antes de ejecutar.
-- 3) Desplegar junto con crm-data.js y crm.html de este paquete.
-- 4) Esta migración aborta ante datos con workspace distinto,
--    duplicados incompatibles o relaciones cruzadas.
-- ============================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sm_workspaces
    WHERE id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae'
      AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'NV-07.2: workspace Somos Software inexistente o inactivo.';
  END IF;
  IF to_regprocedure('public.crm_workspace_has_permission(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'NV-07.2: falta ejecutar NV-07.1.';
  END IF;
END $$;

-- 1. Incorporación aditiva del workspace a las tablas comerciales.
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.lead_activities ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.crm_quotes ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.crm_sales ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.crm_sale_payments ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.crm_documents ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.commercial_events ADD COLUMN IF NOT EXISTS workspace_id uuid;
ALTER TABLE public.crm_quote_audit ADD COLUMN IF NOT EXISTS workspace_id uuid;

-- 2. Prevalidación: no reasignar silenciosamente datos de otra empresa.
DO $$
DECLARE
  v_target uuid := '677b0b3c-5fb2-4309-adb4-be7d50b3faae';
  v_table text;
  v_count bigint;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'leads','lead_activities','contacts','crm_quotes','crm_sales',
    'crm_sale_payments','crm_documents','commercial_events','crm_quote_audit'
  ] LOOP
    EXECUTE format(
      'SELECT count(*) FROM public.%I WHERE workspace_id IS NOT NULL AND workspace_id <> $1',
      v_table
    ) INTO v_count USING v_target;
    IF v_count > 0 THEN
      RAISE EXCEPTION
        'NV-07.2 abortada: % contiene % registros asignados a otro workspace.',
        v_table, v_count;
    END IF;
  END LOOP;
END $$;

-- 3. Migración de los registros existentes al workspace de Somos Software.
UPDATE public.leads SET workspace_id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae' WHERE workspace_id IS NULL;
UPDATE public.lead_activities SET workspace_id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae' WHERE workspace_id IS NULL;
UPDATE public.contacts SET workspace_id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae' WHERE workspace_id IS NULL;
UPDATE public.crm_quotes SET workspace_id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae' WHERE workspace_id IS NULL;
UPDATE public.crm_sales SET workspace_id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae' WHERE workspace_id IS NULL;
UPDATE public.crm_sale_payments SET workspace_id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae' WHERE workspace_id IS NULL;
UPDATE public.crm_documents SET workspace_id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae' WHERE workspace_id IS NULL;
UPDATE public.commercial_events SET workspace_id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae' WHERE workspace_id IS NULL;
UPDATE public.crm_quote_audit SET workspace_id = '677b0b3c-5fb2-4309-adb4-be7d50b3faae' WHERE workspace_id IS NULL;

-- 4. No permitir registros comerciales sin empresa.
ALTER TABLE public.leads ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.lead_activities ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.contacts ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.crm_quotes ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.crm_sales ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.crm_sale_payments ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.crm_documents ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.commercial_events ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE public.crm_quote_audit ALTER COLUMN workspace_id SET NOT NULL;

-- Cada fila comercial debe pertenecer a un workspace existente.
DO $$
DECLARE t text; c text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'leads','lead_activities','contacts','crm_quotes','crm_sales',
    'crm_sale_payments','crm_documents','commercial_events','crm_quote_audit'
  ] LOOP
    c := t || '_workspace_fkey';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname=c AND conrelid=format('public.%I',t)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (workspace_id) REFERENCES public.sm_workspaces(id) ON DELETE RESTRICT NOT VALID',
        t,c
      );
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.leads VALIDATE CONSTRAINT leads_workspace_fkey;
ALTER TABLE public.lead_activities VALIDATE CONSTRAINT lead_activities_workspace_fkey;
ALTER TABLE public.contacts VALIDATE CONSTRAINT contacts_workspace_fkey;
ALTER TABLE public.crm_quotes VALIDATE CONSTRAINT crm_quotes_workspace_fkey;
ALTER TABLE public.crm_sales VALIDATE CONSTRAINT crm_sales_workspace_fkey;
ALTER TABLE public.crm_sale_payments VALIDATE CONSTRAINT crm_sale_payments_workspace_fkey;
ALTER TABLE public.crm_documents VALIDATE CONSTRAINT crm_documents_workspace_fkey;
ALTER TABLE public.commercial_events VALIDATE CONSTRAINT commercial_events_workspace_fkey;
ALTER TABLE public.crm_quote_audit VALIDATE CONSTRAINT crm_quote_audit_workspace_fkey;

-- 5. Índices únicos compuestos para soportar claves foráneas multiempresa.
CREATE UNIQUE INDEX IF NOT EXISTS leads_workspace_id_id_uidx ON public.leads(workspace_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS lead_activities_workspace_id_id_uidx ON public.lead_activities(workspace_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS contacts_workspace_id_id_uidx ON public.contacts(workspace_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS crm_quotes_workspace_id_id_uidx ON public.crm_quotes(workspace_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS crm_sales_workspace_id_id_uidx ON public.crm_sales(workspace_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS crm_sale_payments_workspace_id_id_uidx ON public.crm_sale_payments(workspace_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS crm_documents_workspace_id_id_uidx ON public.crm_documents(workspace_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS commercial_events_workspace_id_id_uidx ON public.commercial_events(workspace_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS crm_quote_audit_workspace_id_id_uidx ON public.crm_quote_audit(workspace_id,id);

-- 6. Unicidad comercial dentro de cada workspace, no global.
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_external_id_key;
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_phone_key;
ALTER TABLE public.crm_quotes DROP CONSTRAINT IF EXISTS crm_quotes_quote_number_key;
ALTER TABLE public.crm_sales DROP CONSTRAINT IF EXISTS crm_sales_sale_number_key;

DROP INDEX IF EXISTS public.crm_quotes_quote_number_uidx;
DROP INDEX IF EXISTS public.crm_sales_quote_uidx;
DROP INDEX IF EXISTS public.crm_sales_sale_number_uidx;
DROP INDEX IF EXISTS public.idx_crm_sales_sale_number_unique;
DROP INDEX IF EXISTS public.crm_documents_one_primary_per_sale_idx;
DROP INDEX IF EXISTS public.crm_sale_payments_created_idempotency_uidx;

CREATE UNIQUE INDEX IF NOT EXISTS leads_workspace_external_id_uidx
  ON public.leads(workspace_id,external_id);
CREATE UNIQUE INDEX IF NOT EXISTS contacts_workspace_phone_uidx
  ON public.contacts(workspace_id,phone);
CREATE UNIQUE INDEX IF NOT EXISTS crm_quotes_workspace_quote_number_uidx
  ON public.crm_quotes(workspace_id,quote_number);
CREATE UNIQUE INDEX IF NOT EXISTS crm_sales_workspace_sale_number_uidx
  ON public.crm_sales(workspace_id,sale_number);
CREATE UNIQUE INDEX IF NOT EXISTS crm_sales_workspace_quote_uidx
  ON public.crm_sales(workspace_id,quote_id) WHERE quote_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crm_documents_workspace_primary_per_sale_uidx
  ON public.crm_documents(workspace_id,sale_id)
  WHERE sale_id IS NOT NULL
    AND direction = 'Emitido'
    AND document_type IN ('Boleta electrónica','Factura electrónica')
    AND COALESCE(status,'') <> 'Anulado';
CREATE UNIQUE INDEX IF NOT EXISTS crm_sale_payments_workspace_idempotency_uidx
  ON public.crm_sale_payments(workspace_id,created_by,idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 7. Validación compuesta de relaciones: impide mezclar empresas.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='contacts_workspace_lead_fkey' AND conrelid='public.contacts'::regclass) THEN
    ALTER TABLE public.contacts ADD CONSTRAINT contacts_workspace_lead_fkey
      FOREIGN KEY (workspace_id,lead_id) REFERENCES public.leads(workspace_id,id)
      ON DELETE SET NULL (lead_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='lead_activities_workspace_lead_fkey' AND conrelid='public.lead_activities'::regclass) THEN
    ALTER TABLE public.lead_activities ADD CONSTRAINT lead_activities_workspace_lead_fkey
      FOREIGN KEY (workspace_id,lead_id) REFERENCES public.leads(workspace_id,id)
      ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='commercial_events_workspace_lead_fkey' AND conrelid='public.commercial_events'::regclass) THEN
    ALTER TABLE public.commercial_events ADD CONSTRAINT commercial_events_workspace_lead_fkey
      FOREIGN KEY (workspace_id,lead_id) REFERENCES public.leads(workspace_id,id)
      ON DELETE SET NULL (lead_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_quotes_workspace_lead_fkey' AND conrelid='public.crm_quotes'::regclass) THEN
    ALTER TABLE public.crm_quotes ADD CONSTRAINT crm_quotes_workspace_lead_fkey
      FOREIGN KEY (workspace_id,lead_id) REFERENCES public.leads(workspace_id,id)
      ON DELETE SET NULL (lead_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_quotes_workspace_contact_fkey' AND conrelid='public.crm_quotes'::regclass) THEN
    ALTER TABLE public.crm_quotes ADD CONSTRAINT crm_quotes_workspace_contact_fkey
      FOREIGN KEY (workspace_id,contact_id) REFERENCES public.contacts(workspace_id,id)
      ON DELETE SET NULL (contact_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_sales_workspace_lead_fkey' AND conrelid='public.crm_sales'::regclass) THEN
    ALTER TABLE public.crm_sales ADD CONSTRAINT crm_sales_workspace_lead_fkey
      FOREIGN KEY (workspace_id,lead_id) REFERENCES public.leads(workspace_id,id)
      ON DELETE SET NULL (lead_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_sales_workspace_contact_fkey' AND conrelid='public.crm_sales'::regclass) THEN
    ALTER TABLE public.crm_sales ADD CONSTRAINT crm_sales_workspace_contact_fkey
      FOREIGN KEY (workspace_id,contact_id) REFERENCES public.contacts(workspace_id,id)
      ON DELETE SET NULL (contact_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_sales_workspace_quote_fkey' AND conrelid='public.crm_sales'::regclass) THEN
    ALTER TABLE public.crm_sales ADD CONSTRAINT crm_sales_workspace_quote_fkey
      FOREIGN KEY (workspace_id,quote_id) REFERENCES public.crm_quotes(workspace_id,id)
      ON DELETE SET NULL (quote_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_payments_workspace_sale_fkey' AND conrelid='public.crm_sale_payments'::regclass) THEN
    ALTER TABLE public.crm_sale_payments ADD CONSTRAINT crm_payments_workspace_sale_fkey
      FOREIGN KEY (workspace_id,sale_id) REFERENCES public.crm_sales(workspace_id,id)
      ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_documents_workspace_lead_fkey' AND conrelid='public.crm_documents'::regclass) THEN
    ALTER TABLE public.crm_documents ADD CONSTRAINT crm_documents_workspace_lead_fkey
      FOREIGN KEY (workspace_id,lead_id) REFERENCES public.leads(workspace_id,id)
      ON DELETE SET NULL (lead_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_documents_workspace_contact_fkey' AND conrelid='public.crm_documents'::regclass) THEN
    ALTER TABLE public.crm_documents ADD CONSTRAINT crm_documents_workspace_contact_fkey
      FOREIGN KEY (workspace_id,contact_id) REFERENCES public.contacts(workspace_id,id)
      ON DELETE SET NULL (contact_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_documents_workspace_quote_fkey' AND conrelid='public.crm_documents'::regclass) THEN
    ALTER TABLE public.crm_documents ADD CONSTRAINT crm_documents_workspace_quote_fkey
      FOREIGN KEY (workspace_id,quote_id) REFERENCES public.crm_quotes(workspace_id,id)
      ON DELETE SET NULL (quote_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='crm_documents_workspace_sale_fkey' AND conrelid='public.crm_documents'::regclass) THEN
    ALTER TABLE public.crm_documents ADD CONSTRAINT crm_documents_workspace_sale_fkey
      FOREIGN KEY (workspace_id,sale_id) REFERENCES public.crm_sales(workspace_id,id)
      ON DELETE SET NULL (sale_id) NOT VALID;
  END IF;
  -- No se crea FK desde crm_quote_audit hacia crm_quotes:
  -- la auditoría conserva eventos históricos aunque una cotización se elimine.
  -- quote_id se mantiene como identificador histórico, no como relación viva.
END $$;

ALTER TABLE public.contacts VALIDATE CONSTRAINT contacts_workspace_lead_fkey;
ALTER TABLE public.lead_activities VALIDATE CONSTRAINT lead_activities_workspace_lead_fkey;
ALTER TABLE public.commercial_events VALIDATE CONSTRAINT commercial_events_workspace_lead_fkey;
ALTER TABLE public.crm_quotes VALIDATE CONSTRAINT crm_quotes_workspace_lead_fkey;
ALTER TABLE public.crm_quotes VALIDATE CONSTRAINT crm_quotes_workspace_contact_fkey;
ALTER TABLE public.crm_sales VALIDATE CONSTRAINT crm_sales_workspace_lead_fkey;
ALTER TABLE public.crm_sales VALIDATE CONSTRAINT crm_sales_workspace_contact_fkey;
ALTER TABLE public.crm_sales VALIDATE CONSTRAINT crm_sales_workspace_quote_fkey;
ALTER TABLE public.crm_sale_payments VALIDATE CONSTRAINT crm_payments_workspace_sale_fkey;
ALTER TABLE public.crm_documents VALIDATE CONSTRAINT crm_documents_workspace_lead_fkey;
ALTER TABLE public.crm_documents VALIDATE CONSTRAINT crm_documents_workspace_contact_fkey;
ALTER TABLE public.crm_documents VALIDATE CONSTRAINT crm_documents_workspace_quote_fkey;
ALTER TABLE public.crm_documents VALIDATE CONSTRAINT crm_documents_workspace_sale_fkey;

-- 8. RPC segura para listar workspaces y rol CRM del usuario.
CREATE OR REPLACE FUNCTION public.crm_list_my_workspaces()
RETURNS TABLE(workspace_id uuid, workspace_name text, workspace_slug text, role_code text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, auth
AS $function$
  SELECT w.id, w.name, w.slug, mr.role_code
  FROM public.sm_workspaces w
  JOIN public.sm_members m ON m.workspace_id=w.id AND m.user_id=auth.uid()
  JOIN public.crm_workspace_member_roles mr ON mr.workspace_id=m.workspace_id AND mr.user_id=m.user_id
  JOIN public.profiles p ON p.id=m.user_id AND p.active=true
  WHERE w.status='active'
  ORDER BY w.created_at, w.name;
$function$;
REVOKE ALL ON FUNCTION public.crm_list_my_workspaces() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_list_my_workspaces() TO authenticated;

-- Provisionamiento automático para workspaces y membresías creados en adelante.
-- Conserva el catálogo global de permisos y replica la matriz estándar por workspace.
CREATE OR REPLACE FUNCTION public.crm_provision_workspace_roles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  INSERT INTO public.crm_workspace_roles(workspace_id,role_code,role_name,is_system)
  VALUES
    (NEW.id,'owner','Propietario',true),
    (NEW.id,'admin','Administrador',true),
    (NEW.id,'supervisor','Supervisor comercial',true),
    (NEW.id,'seller','Vendedor',true),
    (NEW.id,'operator','Operador',true),
    (NEW.id,'finance','Finanzas',true),
    (NEW.id,'approver','Aprobador',true),
    (NEW.id,'viewer','Consulta',true)
  ON CONFLICT (workspace_id,role_code) DO NOTHING;

  INSERT INTO public.crm_workspace_role_permissions(workspace_id,role_code,permission_code)
  SELECT NEW.id, r.role_code, p.permission_code
  FROM (VALUES ('owner'),('admin')) r(role_code)
  CROSS JOIN public.crm_workspace_permissions p
  ON CONFLICT DO NOTHING;

  INSERT INTO public.crm_workspace_role_permissions(workspace_id,role_code,permission_code)
  SELECT NEW.id, matrix.role_code, p.permission_code
  FROM (VALUES
    ('supervisor','leads.read'),('supervisor','leads.create'),('supervisor','leads.update'),
    ('supervisor','contacts.read'),('supervisor','contacts.manage'),
    ('supervisor','quotes.read'),('supervisor','quotes.create'),('supervisor','quotes.update'),
    ('supervisor','quotes.approve'),('supervisor','sales.read'),('supervisor','sales.manage'),
    ('supervisor','finance.read'),('supervisor','workflow.read'),('supervisor','workflow.manage'),
    ('supervisor','workflow.approve'),('supervisor','reports.read'),
    ('seller','leads.read'),('seller','leads.create'),('seller','leads.update'),
    ('seller','contacts.read'),('seller','contacts.manage'),
    ('seller','quotes.read'),('seller','quotes.create'),('seller','quotes.update'),
    ('seller','sales.read'),('seller','sales.manage'),('seller','workflow.read'),('seller','workflow.manage'),
    ('operator','leads.read'),('operator','contacts.read'),('operator','quotes.read'),
    ('operator','sales.read'),('operator','workflow.read'),('operator','workflow.manage'),
    ('finance','contacts.read'),('finance','quotes.read'),('finance','sales.read'),
    ('finance','finance.read'),('finance','finance.manage'),('finance','workflow.read'),('finance','reports.read'),
    ('approver','leads.read'),('approver','contacts.read'),('approver','quotes.read'),
    ('approver','quotes.approve'),('approver','sales.read'),('approver','finance.read'),
    ('approver','workflow.read'),('approver','workflow.approve'),('approver','reports.read'),
    ('viewer','leads.read'),('viewer','contacts.read'),('viewer','quotes.read'),
    ('viewer','sales.read'),('viewer','finance.read'),('viewer','workflow.read'),('viewer','reports.read')
  ) AS matrix(role_code,permission_code)
  JOIN public.crm_workspace_permissions p ON p.permission_code=matrix.permission_code
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS crm_workspace_provision_roles ON public.sm_workspaces;
CREATE TRIGGER crm_workspace_provision_roles
AFTER INSERT ON public.sm_workspaces
FOR EACH ROW EXECUTE FUNCTION public.crm_provision_workspace_roles();

CREATE OR REPLACE FUNCTION public.crm_assign_role_to_new_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_role text;
  v_owner uuid;
BEGIN
  SELECT owner_user_id INTO v_owner
  FROM public.sm_workspaces WHERE id=NEW.workspace_id;

  v_role:=CASE
    WHEN NEW.user_id=v_owner OR NEW.role='owner' THEN 'owner'
    WHEN NEW.role='admin' THEN 'admin'
    WHEN NEW.role='editor' THEN 'seller'
    WHEN NEW.role='analyst' THEN 'viewer'
    WHEN NEW.role='approver' THEN 'approver'
    ELSE 'operator'
  END;

  INSERT INTO public.crm_workspace_member_roles(workspace_id,user_id,role_code,assigned_by)
  VALUES(NEW.workspace_id,NEW.user_id,v_role,v_owner)
  ON CONFLICT (workspace_id,user_id) DO NOTHING;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS crm_member_assign_crm_role ON public.sm_members;
CREATE TRIGGER crm_member_assign_crm_role
AFTER INSERT ON public.sm_members
FOR EACH ROW EXECUTE FUNCTION public.crm_assign_role_to_new_member();

-- Función de validación pública para la captación del sitio de Somos Software.
CREATE OR REPLACE FUNCTION public.crm_public_workspace_is_active(p_workspace_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.sm_workspaces
    WHERE id=p_workspace_id AND status='active'
  );
$function$;
REVOKE ALL ON FUNCTION public.crm_public_workspace_is_active(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_public_workspace_is_active(uuid) TO anon, authenticated;

-- 9. Compatibilidad controlada para clientes antiguos durante el despliegue.
-- Si un usuario tiene una sola empresa, completa workspace_id automáticamente.
-- Si pertenece a varias, exige que el frontend envíe la empresa seleccionada.
CREATE OR REPLACE FUNCTION public.crm_assign_workspace_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_uid uuid:=auth.uid();
  v_count bigint;
  v_workspace uuid;
BEGIN
  IF NEW.workspace_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    IF TG_TABLE_NAME='leads' THEN
      NEW.workspace_id:='677b0b3c-5fb2-4309-adb4-be7d50b3faae'::uuid;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Debe indicarse workspace_id para esta operación pública.';
  END IF;

  SELECT count(*), (array_agg(m.workspace_id ORDER BY m.created_at))[1]
    INTO v_count,v_workspace
  FROM public.sm_members m
  JOIN public.sm_workspaces w ON w.id=m.workspace_id AND w.status='active'
  JOIN public.profiles p ON p.id=m.user_id AND p.active=true
  WHERE m.user_id=v_uid;

  IF v_count<>1 THEN
    RAISE EXCEPTION 'Debes seleccionar un workspace explícitamente para esta operación.';
  END IF;

  NEW.workspace_id:=v_workspace;
  RETURN NEW;
END;
$function$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'leads','lead_activities','contacts','crm_quotes','crm_sales',
    'crm_sale_payments','crm_documents','commercial_events'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I',t||'_assign_workspace',t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.crm_assign_workspace_before_insert()',
      t||'_assign_workspace',t
    );
  END LOOP;
END $$;

-- 10. Auditoría de cotizaciones con workspace.
CREATE OR REPLACE FUNCTION public.crm_audit_quote_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  old_json jsonb;
  new_json jsonb;
  row_id uuid;
  row_number text;
  row_workspace uuid;
BEGIN
  IF TG_OP='INSERT' THEN
    new_json:=to_jsonb(NEW); row_id:=NEW.id;
    row_number:=NEW.quote_number; row_workspace:=NEW.workspace_id;
  ELSIF TG_OP='UPDATE' THEN
    old_json:=to_jsonb(OLD); new_json:=to_jsonb(NEW);
    row_id:=NEW.id; row_number:=NEW.quote_number; row_workspace:=NEW.workspace_id;
  ELSE
    old_json:=to_jsonb(OLD); row_id:=OLD.id;
    row_number:=OLD.quote_number; row_workspace:=OLD.workspace_id;
  END IF;
  INSERT INTO public.crm_quote_audit(workspace_id,quote_id,quote_number,action,actor_id,old_row,new_row)
  VALUES(row_workspace,row_id,row_number,TG_OP,auth.uid(),old_json,new_json);
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

-- 11. Recalculo financiero interno; se ejecuta desde el trigger de pagos.
CREATE OR REPLACE FUNCTION public.crm_recalculate_sale_payment_totals(p_sale_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_legacy numeric(14,2);
  v_total numeric(14,2);
  v_payments numeric(14,2);
  v_paid numeric(14,2);
BEGIN
  SELECT COALESCE(s.legacy_paid_amount,0), COALESCE(s.total,0)
    INTO v_legacy,v_total
  FROM public.crm_sales s
  WHERE s.id=p_sale_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT COALESCE(SUM(p.amount),0)
    INTO v_payments
  FROM public.crm_sale_payments p
  WHERE p.workspace_id=(SELECT workspace_id FROM public.crm_sales WHERE id=p_sale_id)
    AND p.sale_id=p_sale_id;

  v_paid:=v_legacy+v_payments;
  UPDATE public.crm_sales
  SET paid_amount=v_paid,
      payment_status=CASE
        WHEN v_paid>=v_total AND v_total>0 THEN 'Pagada'
        WHEN v_paid>0 THEN 'Parcial'
        ELSE 'Pendiente'
      END
  WHERE id=p_sale_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.crm_recalculate_sale_payment_totals(uuid) FROM PUBLIC, anon, authenticated;

-- 12. Registro de cobros autorizado por permiso financiero del workspace.
-- Elimina el overload heredado sin idempotency_key, si aún existe.
DROP FUNCTION IF EXISTS public.crm_register_sale_payment(uuid,numeric,text,timestamptz,text,text,text);
CREATE OR REPLACE FUNCTION public.crm_register_sale_payment(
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
AS $function$
DECLARE
  v_user_id uuid:=auth.uid();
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
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Se requiere una sesión autenticada.'; END IF;
  IF p_sale_id IS NULL THEN RAISE EXCEPTION 'La venta es obligatoria.'; END IF;
  IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'La clave de idempotencia es obligatoria.'; END IF;
  IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'El importe debe ser mayor que cero.'; END IF;
  IF p_payment_date IS NULL THEN RAISE EXCEPTION 'La fecha y hora del cobro son obligatorias.'; END IF;

  v_method:=NULLIF(btrim(p_payment_method),'');
  IF v_method IS NULL THEN RAISE EXCEPTION 'El medio de pago es obligatorio.'; END IF;
  v_reference:=NULLIF(btrim(p_reference),'');
  v_receipt_number:=NULLIF(btrim(p_receipt_number),'');
  v_notes:=NULLIF(btrim(p_notes),'');

  SELECT * INTO v_sale
  FROM public.crm_sales
  WHERE id=p_sale_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró la venta.'; END IF;

  IF NOT public.crm_workspace_has_permission(v_sale.workspace_id,'finance.manage') THEN
    RAISE EXCEPTION 'No tienes permiso para registrar cobros en este workspace.';
  END IF;

  SELECT * INTO v_existing
  FROM public.crm_sale_payments
  WHERE workspace_id=v_sale.workspace_id
    AND created_by=v_user_id
    AND idempotency_key=p_idempotency_key
  LIMIT 1;
  IF FOUND THEN
    IF v_existing.sale_id IS DISTINCT FROM p_sale_id
      OR v_existing.amount IS DISTINCT FROM ROUND(p_amount,2)
      OR v_existing.payment_method IS DISTINCT FROM v_method
      OR v_existing.payment_date IS DISTINCT FROM p_payment_date
      OR v_existing.reference IS DISTINCT FROM v_reference
      OR v_existing.receipt_number IS DISTINCT FROM v_receipt_number
      OR v_existing.notes IS DISTINCT FROM v_notes THEN
      RAISE EXCEPTION 'La clave de idempotencia ya fue utilizada con datos diferentes.';
    END IF;
    RETURN v_existing.id;
  END IF;

  IF v_sale.status='Anulada' THEN RAISE EXCEPTION 'No se pueden registrar cobros en una venta anulada.'; END IF;
  SELECT COALESCE(SUM(amount),0) INTO v_recorded
  FROM public.crm_sale_payments
  WHERE workspace_id=v_sale.workspace_id AND sale_id=p_sale_id;
  v_paid:=COALESCE(v_sale.legacy_paid_amount,0)+v_recorded;
  v_balance:=COALESCE(v_sale.total,0)-v_paid;
  IF v_balance<=0 THEN RAISE EXCEPTION 'La venta no tiene saldo pendiente.'; END IF;
  IF ROUND(p_amount,2)>v_balance THEN
    RAISE EXCEPTION 'El cobro supera el saldo pendiente. Saldo disponible: %',v_balance;
  END IF;

  INSERT INTO public.crm_sale_payments(
    workspace_id,sale_id,amount,payment_method,payment_date,reference,
    receipt_number,notes,created_by,idempotency_key
  ) VALUES (
    v_sale.workspace_id,p_sale_id,ROUND(p_amount,2),v_method,p_payment_date,
    v_reference,v_receipt_number,v_notes,v_user_id,p_idempotency_key
  ) RETURNING id INTO v_payment_id;

  UPDATE public.crm_sales SET payment_method=v_method
  WHERE workspace_id=v_sale.workspace_id AND id=p_sale_id;
  RETURN v_payment_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.crm_register_sale_payment(uuid,numeric,text,timestamptz,uuid,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_register_sale_payment(uuid,numeric,text,timestamptz,uuid,text,text,text) TO authenticated;

-- 13. Asociación segura del comprobante de cobro.
CREATE OR REPLACE FUNCTION public.crm_set_sale_payment_receipt(
  p_payment_id uuid,
  p_receipt_path text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_user_id uuid:=auth.uid();
  v_sale_id uuid;
  v_workspace_id uuid;
  v_prefix text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Se requiere una sesión autenticada.'; END IF;
  IF p_payment_id IS NULL OR NULLIF(btrim(p_receipt_path),'') IS NULL THEN
    RAISE EXCEPTION 'El movimiento y la ruta del comprobante son obligatorios.';
  END IF;
  SELECT p.sale_id,p.workspace_id INTO v_sale_id,v_workspace_id
  FROM public.crm_sale_payments p WHERE p.id=p_payment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el cobro.'; END IF;
  IF NOT public.crm_workspace_has_permission(v_workspace_id,'finance.manage') THEN
    RAISE EXCEPTION 'No tienes permiso para modificar comprobantes de este workspace.';
  END IF;
  v_prefix:=v_user_id::text||'/'||v_sale_id::text||'/'||p_payment_id::text||'-';
  IF left(p_receipt_path,length(v_prefix))<>v_prefix THEN
    RAISE EXCEPTION 'La ruta del comprobante no corresponde al cobro.';
  END IF;
  UPDATE public.crm_sale_payments
  SET receipt_path=p_receipt_path
  WHERE id=p_payment_id AND workspace_id=v_workspace_id;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.crm_set_sale_payment_receipt(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_set_sale_payment_receipt(uuid,text) TO authenticated;

-- 14. Eliminar duplicidad de trigger BEFORE UPDATE en cotizaciones.
DROP TRIGGER IF EXISTS trg_crm_quotes_updated_at ON public.crm_quotes;

-- 15. Sustituir políticas comerciales anteriores por autorización contextual.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT schemaname,tablename,policyname
    FROM pg_policies
    WHERE schemaname='public'
      AND tablename IN (
        'leads','lead_activities','contacts','crm_quotes','crm_sales',
        'crm_sale_payments','crm_documents','commercial_events','crm_quote_audit'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I',r.policyname,r.schemaname,r.tablename);
  END LOOP;
END $$;

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_sale_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_quote_audit ENABLE ROW LEVEL SECURITY;

-- Leads: captación pública limitada al workspace del sitio Somos Software.
CREATE POLICY leads_select_workspace ON public.leads
FOR SELECT TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'leads.read'));
CREATE POLICY leads_insert_workspace ON public.leads
FOR INSERT TO authenticated
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'leads.create'));
CREATE POLICY leads_update_workspace ON public.leads
FOR UPDATE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'leads.update'))
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'leads.update'));
CREATE POLICY leads_delete_workspace ON public.leads
FOR DELETE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'leads.delete'));
CREATE POLICY leads_insert_public_somos ON public.leads
FOR INSERT TO anon
WITH CHECK (
  workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae'
  AND public.crm_public_workspace_is_active(workspace_id)
);

-- Actividades de leads.
CREATE POLICY lead_activities_select_workspace ON public.lead_activities
FOR SELECT TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'leads.read'));
CREATE POLICY lead_activities_insert_workspace ON public.lead_activities
FOR INSERT TO authenticated
WITH CHECK (
  public.crm_workspace_has_permission(workspace_id,'leads.update')
  AND (user_id IS NULL OR user_id=auth.uid())
);
CREATE POLICY lead_activities_update_workspace ON public.lead_activities
FOR UPDATE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'leads.update'))
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'leads.update'));
CREATE POLICY lead_activities_delete_workspace ON public.lead_activities
FOR DELETE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'leads.delete'));

-- Contactos.
CREATE POLICY contacts_select_workspace ON public.contacts
FOR SELECT TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'contacts.read'));
CREATE POLICY contacts_insert_workspace ON public.contacts
FOR INSERT TO authenticated
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'contacts.manage'));
CREATE POLICY contacts_update_workspace ON public.contacts
FOR UPDATE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'contacts.manage'))
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'contacts.manage'));
CREATE POLICY contacts_delete_workspace ON public.contacts
FOR DELETE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'contacts.manage'));

-- Cotizaciones.
CREATE POLICY crm_quotes_select_workspace ON public.crm_quotes
FOR SELECT TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'quotes.read'));
CREATE POLICY crm_quotes_insert_workspace ON public.crm_quotes
FOR INSERT TO authenticated
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'quotes.create') AND created_by=auth.uid());
CREATE POLICY crm_quotes_update_workspace ON public.crm_quotes
FOR UPDATE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'quotes.update'))
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'quotes.update'));
CREATE POLICY crm_quotes_delete_workspace ON public.crm_quotes
FOR DELETE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'quotes.update'));

-- Ventas.
CREATE POLICY crm_sales_select_workspace ON public.crm_sales
FOR SELECT TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'sales.read'));
CREATE POLICY crm_sales_insert_workspace ON public.crm_sales
FOR INSERT TO authenticated
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'sales.manage') AND created_by=auth.uid());
CREATE POLICY crm_sales_update_workspace ON public.crm_sales
FOR UPDATE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'sales.manage'))
WITH CHECK (
  public.crm_workspace_has_permission(workspace_id,'sales.manage')
  AND (status<>'Anulada' OR public.crm_workspace_has_permission(workspace_id,'sales.cancel'))
);
CREATE POLICY crm_sales_delete_workspace ON public.crm_sales
FOR DELETE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'sales.cancel'));

-- Pagos: lectura por permiso financiero. Escritura exclusivamente por RPC.
CREATE POLICY crm_sale_payments_select_workspace ON public.crm_sale_payments
FOR SELECT TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'finance.read'));

-- Documentos tributarios y comerciales.
CREATE POLICY crm_documents_select_workspace ON public.crm_documents
FOR SELECT TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'finance.read'));
CREATE POLICY crm_documents_insert_workspace ON public.crm_documents
FOR INSERT TO authenticated
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'finance.manage') AND created_by=auth.uid());
CREATE POLICY crm_documents_update_workspace ON public.crm_documents
FOR UPDATE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'finance.manage'))
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'finance.manage'));
CREATE POLICY crm_documents_delete_workspace ON public.crm_documents
FOR DELETE TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'finance.manage'));

-- Eventos de atribución y analítica.
CREATE POLICY commercial_events_select_workspace ON public.commercial_events
FOR SELECT TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'reports.read'));
CREATE POLICY commercial_events_insert_workspace ON public.commercial_events
FOR INSERT TO authenticated
WITH CHECK (public.crm_workspace_has_permission(workspace_id,'workflow.manage'));

-- Auditoría de cotizaciones: lectura de toda la empresa para quien puede leer cotizaciones.
-- Las escrituras se realizan exclusivamente mediante el trigger SECURITY DEFINER.
CREATE POLICY crm_quote_audit_select_workspace ON public.crm_quote_audit
FOR SELECT TO authenticated
USING (public.crm_workspace_has_permission(workspace_id,'quotes.read'));

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.leads,public.lead_activities,public.contacts,public.crm_quotes,
  public.crm_sales,public.crm_documents,public.commercial_events
TO authenticated;
GRANT SELECT ON public.crm_sale_payments,public.crm_quote_audit TO authenticated;
GRANT INSERT ON public.leads TO anon;

-- 16. Verificación final: ninguna fila comercial queda sin workspace.
DO $$
DECLARE r record; v_count bigint;
BEGIN
  FOR r IN
    SELECT unnest(ARRAY[
      'leads','lead_activities','contacts','crm_quotes','crm_sales',
      'crm_sale_payments','crm_documents','commercial_events','crm_quote_audit'
    ]) AS table_name
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE workspace_id IS NULL',r.table_name)
      INTO v_count;
    IF v_count<>0 THEN
      RAISE EXCEPTION 'NV-07.2: % contiene % filas sin workspace_id.',r.table_name,v_count;
    END IF;
  END LOOP;
END $$;

COMMIT;

-- ============================================================
-- VERIFICACIÓN POSTERIOR (ejecutar después del COMMIT)
-- ============================================================
SELECT 'leads' AS tabla, count(*) AS registros,
       count(*) FILTER (WHERE workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae') AS somos_software
FROM public.leads
UNION ALL SELECT 'lead_activities',count(*),count(*) FILTER (WHERE workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae') FROM public.lead_activities
UNION ALL SELECT 'contacts',count(*),count(*) FILTER (WHERE workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae') FROM public.contacts
UNION ALL SELECT 'crm_quotes',count(*),count(*) FILTER (WHERE workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae') FROM public.crm_quotes
UNION ALL SELECT 'crm_sales',count(*),count(*) FILTER (WHERE workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae') FROM public.crm_sales
UNION ALL SELECT 'crm_sale_payments',count(*),count(*) FILTER (WHERE workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae') FROM public.crm_sale_payments
UNION ALL SELECT 'crm_documents',count(*),count(*) FILTER (WHERE workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae') FROM public.crm_documents
UNION ALL SELECT 'commercial_events',count(*),count(*) FILTER (WHERE workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae') FROM public.commercial_events
UNION ALL SELECT 'crm_quote_audit',count(*),count(*) FILTER (WHERE workspace_id='677b0b3c-5fb2-4309-adb4-be7d50b3faae') FROM public.crm_quote_audit
ORDER BY tabla;
