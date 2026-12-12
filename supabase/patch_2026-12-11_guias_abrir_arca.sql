-- Patch 11/12/2026: Guías SIGSA, botón "Abrir ARCA en la PC"
-- El botón del portal deja un pedido en guias_arca_pedidos. El programa de la PC (vigia.py) lo toma
-- con un token y abre ARCA con la cuenta de Pecuaria. Solo los mails de "autorizados" ven y aprietan el botón.
-- El botón solo abre ARCA: no carga guías ni paga nada.
-- Solo agrega objetos nuevos (prefijo guias_arca). No toca datos existentes. Se puede correr más de una vez
-- (el token no cambia; la lista de autorizados queda como está escrita acá).
begin;

create table if not exists public.guias_arca_config (
  id          int primary key default 1 check (id = 1),
  token       text not null,
  autorizados text[] not null default '{}'
);
alter table public.guias_arca_config enable row level security;   -- sin políticas: el portal no la ve
revoke all on public.guias_arca_config from anon, authenticated, public;

insert into public.guias_arca_config (id, token, autorizados)
values (1, encode(extensions.gen_random_bytes(24), 'hex'), array['mobilia_nicolas@hotmail.com'])
on conflict (id) do update set autorizados = excluded.autorizados;

create table if not exists public.guias_arca_pedidos (
  id          bigserial primary key,
  pedido_id   bigint not null references public.guias_pedidos(id) on delete cascade,
  cuenta      text not null default 'pecuaria',
  estado      text not null default 'pendiente' check (estado in ('pendiente','abriendo','abierto','fallo')),
  pedido_por  text,
  pedido_en   timestamptz not null default now(),
  atendido_en timestamptz,
  detalle     text
);
create index if not exists guias_arca_pedidos_pedido_idx on public.guias_arca_pedidos (pedido_id, id desc);
alter table public.guias_arca_pedidos enable row level security;
revoke all on public.guias_arca_pedidos from anon, authenticated, public;
grant select on public.guias_arca_pedidos to authenticated;        -- se escribe solo por funciones
drop policy if exists guias_arca_pedidos_leer on public.guias_arca_pedidos;
create policy guias_arca_pedidos_leer on public.guias_arca_pedidos for select to authenticated
  using (not es_operario_manga());

-- ¿El usuario que está en el portal puede apretar el botón?
create or replace function public.guias_arca_puedo()
returns boolean language sql stable security definer set search_path = public as $$
  select not coalesce(es_operario_manga(), true) and exists (
    select 1 from guias_arca_config c, unnest(c.autorizados) a
     where c.id = 1 and lower(btrim(a)) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- Botón del portal
create or replace function public.guias_abrir_arca(p_id bigint)
returns public.guias_arca_pedidos language plpgsql security definer set search_path = public as $$
declare r public.guias_arca_pedidos;
begin
  if not guias_arca_puedo() then raise exception 'Tu usuario no está autorizado para abrir ARCA en la PC.'; end if;
  if not exists (select 1 from guias_pedidos where id = p_id and estado in ('pendiente','en_carga')) then
    raise exception 'El pedido % no existe o ya está cerrado.', p_id;
  end if;
  update guias_arca_pedidos set estado = 'fallo', atendido_en = now(), detalle = 'La PC no respondió a tiempo'
   where estado in ('pendiente','abriendo') and pedido_en < now() - interval '5 minutes';
  if exists (select 1 from guias_arca_pedidos where estado in ('pendiente','abriendo')
              and pedido_en > now() - interval '5 minutes') then
    raise exception 'Ya hay un pedido de abrir ARCA en curso. Esperá un momento.';
  end if;
  insert into guias_arca_pedidos (pedido_id, cuenta, pedido_por)
  values (p_id, 'pecuaria', auth.jwt() ->> 'email') returning * into r;
  return r;
end $$;

-- Programa de la PC: toma el pedido pendiente más viejo (de los últimos 5 minutos)
create or replace function public.guias_arca_tomar(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.guias_arca_config; r public.guias_arca_pedidos;
begin
  select * into c from guias_arca_config where id = 1;
  if c.id is null or p_token is null or p_token <> c.token then raise exception 'No autorizado.'; end if;
  update guias_arca_pedidos set estado = 'fallo', atendido_en = now(), detalle = 'La PC no respondió a tiempo'
   where estado in ('pendiente','abriendo') and pedido_en < now() - interval '5 minutes';
  update guias_arca_pedidos set estado = 'abriendo', atendido_en = now()
   where id = (select id from guias_arca_pedidos where estado = 'pendiente' order by id limit 1 for update skip locked)
   returning * into r;
  if r.id is null then return null; end if;
  return jsonb_build_object('id', r.id, 'pedido_id', r.pedido_id, 'cuenta', r.cuenta);
end $$;

-- Programa de la PC: avisa cómo salió
create or replace function public.guias_arca_resultado(p_token text, p_id bigint, p_ok boolean, p_detalle text)
returns void language plpgsql security definer set search_path = public as $$
declare c public.guias_arca_config;
begin
  select * into c from guias_arca_config where id = 1;
  if c.id is null or p_token is null or p_token <> c.token then raise exception 'No autorizado.'; end if;
  update guias_arca_pedidos set estado = case when p_ok then 'abierto' else 'fallo' end, atendido_en = now(),
         detalle = nullif(left(btrim(coalesce(p_detalle, '')), 300), '')
   where id = p_id and estado = 'abriendo';
end $$;

revoke all on function public.guias_arca_puedo(), public.guias_abrir_arca(bigint),
  public.guias_arca_tomar(text), public.guias_arca_resultado(text, bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.guias_arca_puedo(), public.guias_abrir_arca(bigint) to authenticated;
grant execute on function public.guias_arca_tomar(text), public.guias_arca_resultado(text, bigint, boolean, text) to anon;

commit;
notify pgrst, 'reload schema';

-- Token para el programa de la PC (se pega una sola vez en "Guardar token pecuaria"):
select token from public.guias_arca_config;
