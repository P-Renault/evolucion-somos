-- NUVORA CRM · NV-07.3 · Motor de Workflow multiempresa
-- Ejecutar después de NV-07.1 y NV-07.2. No requiere service_role en frontend.
BEGIN;

CREATE TABLE IF NOT EXISTS public.crm_workflow_definitions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
 code text NOT NULL,
 name text NOT NULL,
 description text,
 entity_type text NOT NULL CHECK (entity_type IN ('lead','quote','sale')),
 is_active boolean NOT NULL DEFAULT true,
 is_system boolean NOT NULL DEFAULT false,
 version integer NOT NULL DEFAULT 1 CHECK (version > 0),
 created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,code), UNIQUE(workspace_id,id)
);
CREATE TABLE IF NOT EXISTS public.crm_workflow_stages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
 workflow_id uuid NOT NULL,
 code text NOT NULL,
 name text NOT NULL,
 position integer NOT NULL DEFAULT 0,
 is_initial boolean NOT NULL DEFAULT false,
 is_terminal boolean NOT NULL DEFAULT false,
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,workflow_id,code),
 FOREIGN KEY(workspace_id,workflow_id) REFERENCES public.crm_workflow_definitions(workspace_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_workflow_one_initial_stage_idx ON public.crm_workflow_stages(workspace_id,workflow_id) WHERE is_initial;
CREATE TABLE IF NOT EXISTS public.crm_workflow_transitions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
 workflow_id uuid NOT NULL,
 from_stage_id uuid NOT NULL,
 to_stage_id uuid NOT NULL,
 label text NOT NULL,
 required_permission text NOT NULL DEFAULT 'workflow.manage',
 conditions jsonb NOT NULL DEFAULT '{}'::jsonb,
 is_active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,workflow_id,from_stage_id,to_stage_id),
 FOREIGN KEY(workspace_id,workflow_id) REFERENCES public.crm_workflow_definitions(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,from_stage_id) REFERENCES public.crm_workflow_stages(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,to_stage_id) REFERENCES public.crm_workflow_stages(workspace_id,id) ON DELETE CASCADE,
 CHECK(from_stage_id <> to_stage_id)
);
CREATE TABLE IF NOT EXISTS public.crm_workflow_executions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
 workflow_id uuid NOT NULL,
 entity_type text NOT NULL CHECK (entity_type IN ('lead','quote','sale')),
 entity_id uuid NOT NULL,
 current_stage_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled','blocked')),
 started_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 last_transition_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
 UNIQUE(workspace_id,id),
 FOREIGN KEY(workspace_id,workflow_id) REFERENCES public.crm_workflow_definitions(workspace_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,current_stage_id) REFERENCES public.crm_workflow_stages(workspace_id,id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_workflow_one_active_entity_idx ON public.crm_workflow_executions(workspace_id,workflow_id,entity_type,entity_id) WHERE status='active';
CREATE INDEX IF NOT EXISTS crm_workflow_execution_entity_idx ON public.crm_workflow_executions(workspace_id,entity_type,entity_id,started_at DESC);
CREATE TABLE IF NOT EXISTS public.crm_workflow_logs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
 execution_id uuid NOT NULL,
 transition_id uuid,
 from_stage_id uuid,
 to_stage_id uuid,
 event_type text NOT NULL CHECK(event_type IN ('started','transitioned','completed','cancelled','blocked','error')),
 message text,
 payload jsonb NOT NULL DEFAULT '{}'::jsonb,
 actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,execution_id) REFERENCES public.crm_workflow_executions(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,transition_id) REFERENCES public.crm_workflow_transitions(workspace_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,from_stage_id) REFERENCES public.crm_workflow_stages(workspace_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,to_stage_id) REFERENCES public.crm_workflow_stages(workspace_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS crm_workflow_logs_execution_idx ON public.crm_workflow_logs(workspace_id,execution_id,created_at DESC);
CREATE TABLE IF NOT EXISTS public.crm_workflow_tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES public.sm_workspaces(id) ON DELETE CASCADE,
 execution_id uuid NOT NULL,
 title text NOT NULL,
 description text,
 assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 due_at timestamptz,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','in_progress','completed','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 FOREIGN KEY(workspace_id,execution_id) REFERENCES public.crm_workflow_executions(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS crm_workflow_tasks_due_idx ON public.crm_workflow_tasks(workspace_id,status,due_at);

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['crm_workflow_definitions','crm_workflow_stages','crm_workflow_transitions','crm_workflow_executions','crm_workflow_logs','crm_workflow_tasks'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon',t);
  IF t='crm_workflow_logs' THEN
   EXECUTE format('REVOKE UPDATE, DELETE ON TABLE public.%I FROM authenticated',t);
   EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO authenticated',t);
  ELSE
   EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated',t);
  END IF;
 END LOOP;
END $$;
GRANT USAGE, SELECT ON SEQUENCE public.crm_workflow_logs_id_seq TO authenticated;

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['crm_workflow_definitions','crm_workflow_stages','crm_workflow_transitions','crm_workflow_executions','crm_workflow_logs','crm_workflow_tasks'] LOOP
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_workspace_select',t);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_workspace_insert',t);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_workspace_update',t);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_workspace_delete',t);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.crm_workspace_has_permission(workspace_id,''workflow.read''))',t||'_workspace_select',t);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.crm_workspace_has_permission(workspace_id,''workflow.manage''))',t||'_workspace_insert',t);
  IF t <> 'crm_workflow_logs' THEN
   EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.crm_workspace_has_permission(workspace_id,''workflow.manage'')) WITH CHECK (public.crm_workspace_has_permission(workspace_id,''workflow.manage''))',t||'_workspace_update',t);
   EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.crm_workspace_has_permission(workspace_id,''workflow.manage''))',t||'_workspace_delete',t);
  END IF;
 END LOOP;
END $$;

-- Semilla idempotente: flujo comercial de leads que conserva los estados actuales del CRM.
DO $$ DECLARE w record; wf uuid; stage_ids uuid[]; codes text[] := ARRAY['nuevo','contactado','calificado','diagnostico','agenda','cotizacion_enviada','negociacion','ganado','perdido','postventa']; names text[] := ARRAY['Nuevo','Contactado','Calificado','Diagnóstico','Agenda','Cotización enviada','Negociación','Ganado','Perdido','Postventa']; i integer; BEGIN
 FOR w IN SELECT id FROM public.sm_workspaces WHERE status='active' LOOP
  INSERT INTO public.crm_workflow_definitions(workspace_id,code,name,description,entity_type,is_active,is_system)
  VALUES(w.id,'lead_sales_v1','Pipeline comercial de leads','Flujo base para seguimiento de oportunidades comerciales.','lead',true,true)
  ON CONFLICT(workspace_id,code) DO UPDATE SET name=EXCLUDED.name,description=EXCLUDED.description
  RETURNING id INTO wf;
  stage_ids := ARRAY[]::uuid[];
  FOR i IN 1..array_length(codes,1) LOOP
   INSERT INTO public.crm_workflow_stages(workspace_id,workflow_id,code,name,position,is_initial,is_terminal)
   VALUES(w.id,wf,codes[i],names[i],i,i=1,i IN (9,10))
   ON CONFLICT(workspace_id,workflow_id,code) DO UPDATE SET name=EXCLUDED.name,position=EXCLUDED.position,is_initial=EXCLUDED.is_initial,is_terminal=EXCLUDED.is_terminal;
   stage_ids := array_append(stage_ids,(SELECT id FROM public.crm_workflow_stages WHERE workspace_id=w.id AND workflow_id=wf AND code=codes[i]));
  END LOOP;
  FOR i IN 1..6 LOOP
   INSERT INTO public.crm_workflow_transitions(workspace_id,workflow_id,from_stage_id,to_stage_id,label,required_permission)
   VALUES(w.id,wf,stage_ids[i],stage_ids[i+1],'Avanzar a '||names[i+1],'workflow.manage') ON CONFLICT DO NOTHING;
  END LOOP;
  INSERT INTO public.crm_workflow_transitions(workspace_id,workflow_id,from_stage_id,to_stage_id,label,required_permission)
  VALUES(w.id,wf,stage_ids[1],stage_ids[9],'Marcar como perdido','workflow.manage'),(w.id,wf,stage_ids[2],stage_ids[9],'Marcar como perdido','workflow.manage'),(w.id,wf,stage_ids[3],stage_ids[9],'Marcar como perdido','workflow.manage'),(w.id,wf,stage_ids[4],stage_ids[9],'Marcar como perdido','workflow.manage'),(w.id,wf,stage_ids[5],stage_ids[9],'Marcar como perdido','workflow.manage'),(w.id,wf,stage_ids[6],stage_ids[9],'Marcar como perdido','workflow.manage'),(w.id,wf,stage_ids[7],stage_ids[9],'Marcar como perdido','workflow.manage'),(w.id,wf,stage_ids[7],stage_ids[8],'Cerrar como ganado','workflow.approve'),(w.id,wf,stage_ids[8],stage_ids[10],'Enviar a postventa','workflow.manage') ON CONFLICT DO NOTHING;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.crm_workflow_start_lead(p_lead_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_lead public.leads%ROWTYPE; v_workflow public.crm_workflow_definitions%ROWTYPE; v_stage uuid; v_exec uuid;
BEGIN
 SELECT * INTO v_lead FROM public.leads WHERE id=p_lead_id AND workspace_id IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Lead no encontrado'; END IF;
 IF NOT public.crm_workspace_has_permission(v_lead.workspace_id,'workflow.read') THEN RAISE EXCEPTION 'Sin permiso para consultar workflow'; END IF;
 SELECT * INTO v_workflow FROM public.crm_workflow_definitions WHERE workspace_id=v_lead.workspace_id AND code='lead_sales_v1' AND is_active LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'No existe workflow activo para leads'; END IF;
 SELECT id INTO v_stage FROM public.crm_workflow_stages WHERE workspace_id=v_lead.workspace_id AND workflow_id=v_workflow.id AND code=CASE v_lead.state WHEN 'Nuevo' THEN 'nuevo' WHEN 'Contactado' THEN 'contactado' WHEN 'Calificado' THEN 'calificado' WHEN 'Diagnóstico' THEN 'diagnostico' WHEN 'Agenda' THEN 'agenda' WHEN 'Cotización enviada' THEN 'cotizacion_enviada' WHEN 'Negociación' THEN 'negociacion' WHEN 'Ganado' THEN 'ganado' WHEN 'Perdido' THEN 'perdido' WHEN 'Postventa' THEN 'postventa' ELSE 'nuevo' END;
 IF v_stage IS NULL THEN SELECT id INTO v_stage FROM public.crm_workflow_stages WHERE workspace_id=v_lead.workspace_id AND workflow_id=v_workflow.id AND is_initial; END IF;
 IF v_stage IS NULL THEN RAISE EXCEPTION 'El workflow no tiene etapa inicial'; END IF;
 INSERT INTO public.crm_workflow_executions(workspace_id,workflow_id,entity_type,entity_id,current_stage_id,status,completed_at,created_by,metadata)
 VALUES(v_lead.workspace_id,v_workflow.id,'lead',v_lead.id,v_stage,CASE WHEN EXISTS(SELECT 1 FROM public.crm_workflow_stages WHERE workspace_id=v_lead.workspace_id AND id=v_stage AND is_terminal) THEN 'completed' ELSE 'active' END,CASE WHEN EXISTS(SELECT 1 FROM public.crm_workflow_stages WHERE workspace_id=v_lead.workspace_id AND id=v_stage AND is_terminal) THEN now() ELSE NULL END,auth.uid(),jsonb_build_object('lead_state',v_lead.state))
 ON CONFLICT (workspace_id,workflow_id,entity_type,entity_id) WHERE status='active' DO NOTHING RETURNING id INTO v_exec;
 IF v_exec IS NULL THEN SELECT id INTO v_exec FROM public.crm_workflow_executions WHERE workspace_id=v_lead.workspace_id AND workflow_id=v_workflow.id AND entity_type='lead' AND entity_id=v_lead.id AND status='active' LIMIT 1; RETURN v_exec; END IF;
 INSERT INTO public.crm_workflow_logs(workspace_id,execution_id,to_stage_id,event_type,message,actor_id)
 VALUES(v_lead.workspace_id,v_exec,v_stage,'started','Workflow iniciado',auth.uid());
 RETURN v_exec;
END $$;

CREATE OR REPLACE FUNCTION public.crm_workflow_transition_lead(p_lead_id uuid,p_to_stage_code text,p_idempotency_key text DEFAULT NULL,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_lead public.leads%ROWTYPE; v_wf public.crm_workflow_definitions%ROWTYPE; v_exec public.crm_workflow_executions%ROWTYPE; v_from public.crm_workflow_stages%ROWTYPE; v_to public.crm_workflow_stages%ROWTYPE; v_transition public.crm_workflow_transitions%ROWTYPE; v_permission text; v_state text;
BEGIN
 SELECT * INTO v_lead FROM public.leads WHERE id=p_lead_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Lead no encontrado'; END IF;
 SELECT * INTO v_wf FROM public.crm_workflow_definitions WHERE workspace_id=v_lead.workspace_id AND code='lead_sales_v1' AND is_active LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Workflow de leads inactivo o inexistente'; END IF;
 IF NOT public.crm_workspace_has_permission(v_lead.workspace_id,'workflow.read') THEN RAISE EXCEPTION 'No tienes permiso para consultar este workflow'; END IF;
 SELECT * INTO v_to FROM public.crm_workflow_stages WHERE workspace_id=v_lead.workspace_id AND workflow_id=v_wf.id AND code=p_to_stage_code;
 IF NOT FOUND THEN RAISE EXCEPTION 'Etapa destino inválida'; END IF;
 SELECT * INTO v_exec FROM public.crm_workflow_executions WHERE workspace_id=v_lead.workspace_id AND workflow_id=v_wf.id AND entity_type='lead' AND entity_id=v_lead.id AND status='active' FOR UPDATE;
 IF NOT FOUND THEN PERFORM public.crm_workflow_start_lead(p_lead_id); SELECT * INTO v_exec FROM public.crm_workflow_executions WHERE workspace_id=v_lead.workspace_id AND workflow_id=v_wf.id AND entity_type='lead' AND entity_id=v_lead.id AND status='active' FOR UPDATE; END IF;
 IF p_idempotency_key IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_workflow_logs WHERE workspace_id=v_lead.workspace_id AND execution_id=v_exec.id AND payload->>'idempotency_key'=p_idempotency_key) THEN RETURN jsonb_build_object('ok',true,'idempotent',true,'execution_id',v_exec.id,'stage_code',p_to_stage_code); END IF;
 SELECT * INTO v_from FROM public.crm_workflow_stages WHERE workspace_id=v_lead.workspace_id AND id=v_exec.current_stage_id;
 SELECT * INTO v_transition FROM public.crm_workflow_transitions WHERE workspace_id=v_lead.workspace_id AND workflow_id=v_wf.id AND from_stage_id=v_from.id AND to_stage_id=v_to.id AND is_active LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Transición no permitida: % → %',v_from.name,v_to.name; END IF;
 v_permission:=v_transition.required_permission;
 IF NOT public.crm_workspace_has_permission(v_lead.workspace_id,v_permission) THEN RAISE EXCEPTION 'Permiso insuficiente para esta transición'; END IF;
 v_state:=v_to.name;
 UPDATE public.leads SET state=v_state,updated_at=now() WHERE id=v_lead.id AND workspace_id=v_lead.workspace_id;
 UPDATE public.crm_workflow_executions SET current_stage_id=v_to.id,last_transition_at=now(),status=CASE WHEN v_to.is_terminal THEN 'completed' ELSE 'active' END,completed_at=CASE WHEN v_to.is_terminal THEN now() ELSE NULL END WHERE id=v_exec.id AND workspace_id=v_lead.workspace_id;
 INSERT INTO public.crm_workflow_logs(workspace_id,execution_id,transition_id,from_stage_id,to_stage_id,event_type,message,payload,actor_id)
 VALUES(v_lead.workspace_id,v_exec.id,v_transition.id,v_from.id,v_to.id,CASE WHEN v_to.is_terminal THEN 'completed' ELSE 'transitioned' END,coalesce(p_note,v_from.name||' → '||v_to.name),jsonb_build_object('idempotency_key',p_idempotency_key,'lead_id',v_lead.id),auth.uid());
 INSERT INTO public.lead_activities(workspace_id,lead_id,user_id,activity_type,note,created_at)
 VALUES(v_lead.workspace_id,v_lead.id,auth.uid(),'workflow_transition',coalesce(p_note,'Cambio de etapa: '||v_from.name||' → '||v_to.name),now());
 RETURN jsonb_build_object('ok',true,'execution_id',v_exec.id,'from_stage',v_from.name,'to_stage',v_to.name,'status',CASE WHEN v_to.is_terminal THEN 'completed' ELSE 'active' END);
END $$;

REVOKE ALL ON FUNCTION public.crm_workflow_start_lead(uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.crm_workflow_transition_lead(uuid,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_workflow_start_lead(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_workflow_transition_lead(uuid,text,text,text) TO authenticated;

COMMIT;

-- Verificación posterior:
-- SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'crm_workflow_%' ORDER BY 1;
-- SELECT w.name, d.code, count(s.id) AS stages FROM crm_workflow_definitions d JOIN sm_workspaces w ON w.id=d.workspace_id LEFT JOIN crm_workflow_stages s ON s.workflow_id=d.id AND s.workspace_id=d.workspace_id GROUP BY 1,2 ORDER BY 1,2;
