-- NUVORA WA PUSH 01 · Suscripciones Web Push y vínculo del número WhatsApp al workspace
-- Ejecutar en Supabase SQL Editor. No modifica tablas ni políticas existentes.
create table if not exists public.wa_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.sm_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  device_label text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, endpoint)
);
create index if not exists wa_push_subscriptions_workspace_idx
  on public.wa_push_subscriptions(workspace_id, enabled);
alter table public.wa_push_subscriptions enable row level security;
drop policy if exists wa_push_subscriptions_select_own on public.wa_push_subscriptions;
create policy wa_push_subscriptions_select_own on public.wa_push_subscriptions
 for select to authenticated using (user_id = auth.uid() and exists (
  select 1 from public.sm_members m where m.workspace_id=wa_push_subscriptions.workspace_id and m.user_id=auth.uid()
 ));
drop policy if exists wa_push_subscriptions_insert_own on public.wa_push_subscriptions;
create policy wa_push_subscriptions_insert_own on public.wa_push_subscriptions
 for insert to authenticated with check (user_id=auth.uid() and exists (
  select 1 from public.sm_members m where m.workspace_id=wa_push_subscriptions.workspace_id and m.user_id=auth.uid()
 ));
drop policy if exists wa_push_subscriptions_update_own on public.wa_push_subscriptions;
create policy wa_push_subscriptions_update_own on public.wa_push_subscriptions
 for update to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid() and exists (
  select 1 from public.sm_members m where m.workspace_id=wa_push_subscriptions.workspace_id and m.user_id=auth.uid()
 ));
drop policy if exists wa_push_subscriptions_delete_own on public.wa_push_subscriptions;
create policy wa_push_subscriptions_delete_own on public.wa_push_subscriptions
 for delete to authenticated using (user_id=auth.uid());
grant select, insert, update, delete on public.wa_push_subscriptions to authenticated;

-- Vincula el número de WhatsApp Cloud API al workspace que recibirá las alertas.
-- El registro inicial se agrega tras ejecutar este SQL usando el phone_number_id real de Meta.
create table if not exists public.wa_push_channels (
  phone_number_id text primary key,
  workspace_id uuid not null references public.sm_workspaces(id) on delete cascade,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.wa_push_channels enable row level security;
-- Sin políticas para clientes: sólo service_role puede leer/escribir el enrutamiento.
revoke all on public.wa_push_channels from anon, authenticated;
grant all on public.wa_push_channels to service_role;
