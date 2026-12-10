-- Patch 09/12/2026: módulo "Guías SIGSA" (pestaña Guías SIGSA del portal)
--  1. Datos guardados, editables desde el portal: guias_renspa (RENSPA de origen), guias_destinos, guias_consignatarios.
--  2. Pedidos de guía: guias_pedidos (+ trigger que normaliza y valida al guardar).
--  3. Permisos: los mismos del portal (usuarios autenticados, salvo el operario de manga).
--
-- No modifica ninguna tabla, vista ni función existente. Se puede correr más de una vez.

-- ------------------------------------------------------------
-- 1. Datos guardados
-- ------------------------------------------------------------
create table if not exists guias_renspa (
  codigo      text primary key check (codigo ~ '^\d{2}\.\d{3}\.\d\.\d{5}/[0-9A-Z]{2}$'),   -- 00.000.0.00000/00 (los 2 últimos pueden ser letras)
  nombre      text not null,
  creado      timestamptz not null default now(),
  creado_por  text default (auth.jwt() ->> 'email')
);

create table if not exists guias_destinos (
  codigo      text primary key check (codigo ~ '^\d{2}\.\d{3}\.\d\.\d{5}/[0-9A-Z]{2}$'),   -- RENSPA del destino
  nombre      text not null,
  creado      timestamptz not null default now(),
  creado_por  text default (auth.jwt() ->> 'email')
);

create table if not exists guias_consignatarios (
  oncca       text primary key check (btrim(oncca) <> ''),                -- N° ONCCA
  nombre      text not null,
  creado      timestamptz not null default now(),
  creado_por  text default (auth.jwt() ->> 'email')
);

-- Arranque: los RENSPA que ya están cargados en Propietarios (Configuración) pasan como RENSPA de origen.
insert into guias_renspa (codigo, nombre, creado_por)
select upper(btrim(renspa)), nombre, 'patch 2026-12-09'
  from propietarios
 where upper(btrim(coalesce(renspa, ''))) ~ '^\d{2}\.\d{3}\.\d\.\d{5}/[0-9A-Z]{2}$'
on conflict (codigo) do nothing;

-- ------------------------------------------------------------
-- 2. Pedidos de guía
-- ------------------------------------------------------------
create table if not exists guias_pedidos (
  id                    bigserial primary key,
  creado                timestamptz not null default now(),
  creado_por            text default (auth.jwt() ->> 'email'),
  estado                text not null default 'pendiente'
                          check (estado in ('pendiente','en_carga','emitida','frenada','anulada')),
  tipo_cod              text not null check (tipo_cod in ('EST-EST','EST-FRI','EST-REF')),
  tipo                  text not null,          -- Establecimiento a Establecimiento / a Frigorífico / a Remate feria
  motivo                text not null,          -- p.ej. 'Faena UE - NO HILTON (208)'
  origen_codigo         text not null,
  origen_nombre         text not null,
  destino_codigo        text not null,
  destino_nombre        text not null,
  animales              jsonb not null default '[]'::jsonb,   -- [{"categoria":"Novillo","cantidad":20}, ...]
  total                 int not null default 0,               -- lo calcula el trigger (suma de animales)
  caravanas             text[] not null default '{}',
  consignatario_oncca   text,
  consignatario_nombre  text,
  faena_usuario         boolean not null default false,
  oncca_usuario         text,
  fecha_carga           date not null,
  fecha_vencimiento     date generated always as (fecha_carga + 4) stored,
  transporte            text not null default 'Camión',   -- Camión, Acoplado, Semi remolque, Camioneta, Trailer, Furgón, Playos, Embarcación, Avión
  precintos             text[] not null default '{}',
  observaciones         text,
  predespacho           text,
  dte                   text,
  guia_provincial       text,
  nota_resultado        text,
  -- registro de quién tomó / cerró el pedido
  tomado_por            text,
  tomado_en             timestamptz,
  resultado_por         text,
  resultado_en          timestamptz,
  anulado_por           text,
  anulado_en            timestamptz
);
create index if not exists guias_pedidos_creado_idx on guias_pedidos (creado desc);
create index if not exists guias_pedidos_estado_idx on guias_pedidos (estado);

-- Normaliza y valida (las mismas reglas que el formulario, para que valgan también si se carga por API).
create or replace function guias_pedidos_validar() returns trigger
language plpgsql as $$
declare
  v_total int := 0; v_ue boolean; a jsonb; v_dup text;
begin
  -- animales: una o más categorías, cada una con cantidad > 0
  if jsonb_typeof(new.animales) <> 'array' or jsonb_array_length(new.animales) = 0 then
    raise exception 'Cargá al menos una categoría con su cantidad';
  end if;
  for a in select * from jsonb_array_elements(new.animales) loop
    if (a ->> 'categoria') not in ('Vaca','Ternero','Ternera','Vaquillona','Novillo','Novillito','Toro','Torito/MEJ') then
      raise exception 'Categoría inválida: %', a ->> 'categoria';
    end if;
    if coalesce((a ->> 'cantidad')::int, 0) <= 0 then
      raise exception 'La cantidad de % tiene que ser mayor a 0', a ->> 'categoria';
    end if;
    v_total := v_total + (a ->> 'cantidad')::int;
  end loop;
  new.total := v_total;

  -- caravanas y precintos: sin espacios ni vacíos, en mayúsculas
  new.caravanas := coalesce(array(select upper(btrim(x)) from unnest(new.caravanas) x where btrim(x) <> ''), '{}');
  new.precintos := coalesce(array(select upper(btrim(x)) from unnest(new.precintos) x where btrim(x) <> ''), '{}');

  select x into v_dup from unnest(new.caravanas) x group by x having count(*) > 1 limit 1;
  if v_dup is not null then raise exception 'Caravana repetida: %', v_dup; end if;
  select x into v_dup from unnest(new.precintos) x group by x having count(*) > 1 limit 1;
  if v_dup is not null then raise exception 'Precinto repetido: %', v_dup; end if;

  select x into v_dup from unnest(new.caravanas) x where x !~ '^\d+$' limit 1;
  if v_dup is not null then raise exception 'Caravana con caracteres que no son números: %', v_dup; end if;

  if cardinality(new.caravanas) > 0 and cardinality(new.caravanas) <> v_total then
    raise exception 'Hay % caravanas y % animales: tienen que coincidir', cardinality(new.caravanas), v_total;
  end if;

  v_ue := position('UE' in new.motivo) > 0;
  if v_ue and cardinality(new.caravanas) = 0 then raise exception 'Motivo UE: las caravanas son obligatorias'; end if;
  if v_ue and cardinality(new.precintos) = 0 then raise exception 'Motivo UE: los precintos son obligatorios'; end if;

  if new.faena_usuario and btrim(coalesce(new.oncca_usuario, '')) = '' then
    raise exception 'Faena usuario tildado: falta el N° ONCCA del usuario';
  end if;
  if not new.faena_usuario then new.oncca_usuario := null; end if;

  if new.estado = 'emitida' and btrim(coalesce(new.dte, '')) = '' then
    raise exception 'Para marcar la guía como emitida falta el N° de DT-e';
  end if;
  return new;
end $$;

drop trigger if exists guias_pedidos_validar on guias_pedidos;
create trigger guias_pedidos_validar before insert or update on guias_pedidos
  for each row execute function guias_pedidos_validar();

-- ------------------------------------------------------------
-- 3. Permisos (igual que el resto del portal: autenticados, salvo el operario de manga)
-- ------------------------------------------------------------
alter table guias_renspa         enable row level security;
alter table guias_destinos       enable row level security;
alter table guias_consignatarios enable row level security;
alter table guias_pedidos        enable row level security;
drop policy if exists auth_all on guias_renspa;
drop policy if exists auth_all on guias_destinos;
drop policy if exists auth_all on guias_consignatarios;
drop policy if exists auth_all on guias_pedidos;
create policy auth_all on guias_renspa         for all to authenticated using (not es_operario_manga()) with check (not es_operario_manga());
create policy auth_all on guias_destinos       for all to authenticated using (not es_operario_manga()) with check (not es_operario_manga());
create policy auth_all on guias_consignatarios for all to authenticated using (not es_operario_manga()) with check (not es_operario_manga());
create policy auth_all on guias_pedidos        for all to authenticated using (not es_operario_manga()) with check (not es_operario_manga());
grant all on guias_renspa, guias_destinos, guias_consignatarios, guias_pedidos to authenticated;
grant usage, select on sequence guias_pedidos_id_seq to authenticated;
revoke execute on function guias_pedidos_validar() from anon, public;
