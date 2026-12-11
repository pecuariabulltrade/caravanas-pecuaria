-- Patch 11/12/2026: Guías SIGSA, mail por cada pedido de guía nuevo
-- Cada vez que se guarda un pedido nuevo en guias_pedidos, la base llama a la función guias-aviso-mail,
-- que manda un mail con el pedido completo. Con ese mail Claude te consulta en el chat si genera la guía.
-- No depende de la PC prendida. Instalación completa: supabase/functions/guias-aviso-mail/INSTALAR.md
--
-- Solo agrega una tabla de configuración y un trigger after insert en guias_pedidos. No toca otras tablas.
-- Si el mail falla, el pedido se guarda igual. Se puede correr más de una vez.

create extension if not exists pg_net with schema extensions;

-- Configuración: adónde llamar y con qué token. Solo la lee la base (sin permisos para el portal).
create table if not exists guias_aviso_mail_config (
  id      int primary key default 1 check (id = 1),
  url     text not null,
  token   text not null,
  activo  boolean not null default true
);
alter table guias_aviso_mail_config enable row level security;   -- sin políticas: el portal no la ve
revoke all on guias_aviso_mail_config from anon, authenticated, public;

-- Primera vez: queda la dirección de la función y un token al azar (después se copia en Secrets).
insert into guias_aviso_mail_config (id, url, token)
values (1, 'https://xqcipsnyvnozkvehpzsk.supabase.co/functions/v1/guias-aviso-mail',
        encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (id) do nothing;

create or replace function guias_pedidos_mail() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare c guias_aviso_mail_config;
begin
  select * into c from guias_aviso_mail_config where id = 1;
  if c.id is null or not c.activo then return new; end if;
  begin
    perform net.http_post(
      url     := c.url,
      body    := jsonb_build_object('type', 'INSERT', 'table', 'guias_pedidos', 'record', to_jsonb(new)),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-aviso-token', c.token),
      timeout_milliseconds := 10000
    );
  exception when others then
    raise warning 'guias_pedidos_mail: no se pudo pedir el mail del pedido %: %', new.id, sqlerrm;
  end;
  return new;
end $$;
revoke execute on function guias_pedidos_mail() from anon, authenticated, public;

drop trigger if exists guias_pedidos_mail on guias_pedidos;
create trigger guias_pedidos_mail after insert on guias_pedidos
  for each row execute function guias_pedidos_mail();

-- Prueba: manda un mail marcado [PRUEBA] sin crear ningún pedido.  select guias_aviso_mail_probar();
create or replace function guias_aviso_mail_probar() returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare c guias_aviso_mail_config; v bigint;
begin
  select * into c from guias_aviso_mail_config where id = 1;
  if c.id is null then raise exception 'Falta la configuración (corré este patch completo)'; end if;
  select net.http_post(
    url     := c.url,
    body    := jsonb_build_object('prueba', true),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-aviso-token', c.token),
    timeout_milliseconds := 10000
  ) into v;
  return v;   -- número de pedido HTTP; el resultado se ve en net._http_response
end $$;
revoke execute on function guias_aviso_mail_probar() from anon, authenticated, public;

-- Ver el token para copiarlo en Secrets (AVISO_MAIL_TOKEN):
--   select token from guias_aviso_mail_config;
-- Apagar el mail sin borrar nada:
--   update guias_aviso_mail_config set activo = false;
