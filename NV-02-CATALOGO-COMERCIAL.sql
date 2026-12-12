-- NUVORA CRM · NV-02 · CATÁLOGO CENTRALIZADO DE PRODUCTOS Y SERVICIOS
-- Migración aditiva e idempotente. No modifica WhatsApp ni tablas comerciales existentes.
create extension if not exists pgcrypto;

create table if not exists public.crm_catalog (
 id uuid primary key default gen_random_uuid(),
 sku text null,
 item_type text not null default 'servicio' check (item_type in ('producto','servicio')),
 name text not null,
 category text null,
 unit text not null default 'unidad',
 description text null,
 unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
 unit_cost numeric(14,2) not null default 0 check (unit_cost >= 0),
 tax_rate numeric(5,2) not null default 19 check (tax_rate >= 0 and tax_rate <= 100),
 is_active boolean not null default true,
 created_by uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create index if not exists crm_catalog_created_by_idx on public.crm_catalog(created_by);
create index if not exists crm_catalog_active_name_idx on public.crm_catalog(is_active,name);
create index if not exists crm_catalog_type_idx on public.crm_catalog(item_type);
create unique index if not exists crm_catalog_sku_owner_uidx on public.crm_catalog(created_by,lower(sku)) where sku is not null and btrim(sku) <> '';

alter table public.crm_catalog enable row level security;
drop policy if exists crm_catalog_select_own on public.crm_catalog;
drop policy if exists crm_catalog_insert_own on public.crm_catalog;
drop policy if exists crm_catalog_update_own on public.crm_catalog;
drop policy if exists crm_catalog_delete_own on public.crm_catalog;
create policy crm_catalog_select_own on public.crm_catalog for select using (auth.uid()=created_by);
create policy crm_catalog_insert_own on public.crm_catalog for insert with check (auth.uid()=created_by);
create policy crm_catalog_update_own on public.crm_catalog for update using (auth.uid()=created_by) with check (auth.uid()=created_by);
create policy crm_catalog_delete_own on public.crm_catalog for delete using (auth.uid()=created_by);

do $$ begin
 if exists (select 1 from pg_publication where pubname='supabase_realtime')
 and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='crm_catalog') then
  alter publication supabase_realtime add table public.crm_catalog;
 end if;
end $$;

comment on table public.crm_catalog is 'Catálogo maestro de productos y servicios del CRM NUVORA (NV-02).';
comment on column public.crm_catalog.unit_price is 'Precio neto unitario en moneda local.';
comment on column public.crm_catalog.unit_cost is 'Costo neto unitario para análisis de margen.';
