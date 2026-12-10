-- Patch 10/12/2026: Guías SIGSA, segunda parte (aviso en la PC, caravanas que no anduvieron y PDF de la guía)
--  1. guias_pedidos: caravanas_rechazadas (las que SIGSA no aceptó, para cambiarlas), cuit_sigsa (con qué CUIT
--     se emitió) y archivos (PDF del predespacho / DDJJ / DT-e que sube el aviso de la PC).
--  2. Storage: bucket privado "guias-pdf" (una carpeta por pedido: <id>/<archivo>.pdf).
--
-- Solo agrega columnas a guias_pedidos (tabla del módulo Guías SIGSA). No toca otras tablas. Se puede correr más de una vez.

alter table guias_pedidos add column if not exists caravanas_rechazadas text[] not null default '{}';
alter table guias_pedidos add column if not exists cuit_sigsa text;
alter table guias_pedidos add column if not exists archivos jsonb not null default '[]'::jsonb;   -- [{"nombre":"DTe 123.pdf","ruta":"12/DTe 123.pdf","subido":"..."}]

-- Normaliza las caravanas rechazadas igual que las caravanas (sin espacios, mayúsculas, sin repetidas).
create or replace function guias_pedidos_rechazadas() returns trigger
language plpgsql as $$
begin
  new.caravanas_rechazadas := coalesce(array(select distinct upper(btrim(x)) from unnest(new.caravanas_rechazadas) x where btrim(x) <> ''), '{}');
  return new;
end $$;
drop trigger if exists guias_pedidos_rechazadas on guias_pedidos;
create trigger guias_pedidos_rechazadas before insert or update on guias_pedidos
  for each row execute function guias_pedidos_rechazadas();
revoke execute on function guias_pedidos_rechazadas() from anon, public;

-- ------------------------------------------------------------
-- Storage: PDF de las guías
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('guias-pdf', 'guias-pdf', false)
on conflict (id) do nothing;

drop policy if exists guias_pdf_leer   on storage.objects;
drop policy if exists guias_pdf_subir  on storage.objects;
drop policy if exists guias_pdf_borrar on storage.objects;
create policy guias_pdf_leer   on storage.objects for select to authenticated
  using (bucket_id = 'guias-pdf' and not es_operario_manga());
create policy guias_pdf_subir  on storage.objects for insert to authenticated
  with check (bucket_id = 'guias-pdf' and not es_operario_manga());
create policy guias_pdf_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'guias-pdf' and not es_operario_manga());
