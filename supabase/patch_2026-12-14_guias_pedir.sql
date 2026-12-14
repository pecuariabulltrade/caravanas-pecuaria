-- Patch 14/12/2026: Guías SIGSA, "Guardar pedido" y después "Pedir guía"
-- Secuencia nueva:
--   1. "Guardar pedido" deja el pedido como borrador (no avisa a nadie todavía).
--   2. "Pedir guía" (función guias_pedir) lo pasa a pendiente y, en el mismo momento, deja el pedido de
--      abrir ARCA en la PC (lo mismo que el botón "Abrir ARCA en la PC"): el programa de la PC lo toma y abre
--      ARCA/SIGSA. El mail y el aviso de la PC/celular ("¿Hago la guía #N?") salen recién ahí.
-- Requiere los patches del 09/12, 11/12 (abrir ARCA) y 11/12 (mail).
-- Abrir ARCA no carga ni paga nada. Si ya hay un pedido de abrir ARCA en curso, no se pide otro
-- (dos SIGSA a la vez lo bloquean); queda el botón "Abrir ARCA en la PC" para reintentar.
-- No toca datos existentes. Se puede correr más de una vez.
begin;

-- 1. Estado borrador
alter table public.guias_pedidos drop constraint if exists guias_pedidos_estado_check;
alter table public.guias_pedidos add constraint guias_pedidos_estado_check
  check (estado in ('borrador','pendiente','en_carga','emitida','frenada','anulada'));
alter table public.guias_pedidos add column if not exists pedido_por text;
alter table public.guias_pedidos add column if not exists pedido_en  timestamptz;

-- 2. El mail sale cuando el pedido queda pendiente (al crearlo directo en pendiente, o al pasar de borrador)
create or replace function public.guias_pedidos_mail() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare c guias_aviso_mail_config;
begin
  if new.estado <> 'pendiente' then return new; end if;
  if tg_op = 'UPDATE' and old.estado is distinct from 'borrador' then return new; end if;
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
revoke execute on function public.guias_pedidos_mail() from anon, authenticated, public;

drop trigger if exists guias_pedidos_mail on public.guias_pedidos;
create trigger guias_pedidos_mail after insert or update of estado on public.guias_pedidos
  for each row execute function public.guias_pedidos_mail();

-- 3. Botón "Pedir guía": borrador -> pendiente + abrir ARCA en la PC
create or replace function public.guias_pedir(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text := auth.jwt() ->> 'email'; r public.guias_arca_pedidos; v_motivo text;
begin
  if coalesce(es_operario_manga(), true) then raise exception 'Tu usuario no puede pedir guías.'; end if;
  update guias_pedidos set estado = 'pendiente', pedido_por = v_email, pedido_en = now()
   where id = p_id and estado = 'borrador';
  if not found then raise exception 'El pedido % no existe o ya fue pedido.', p_id; end if;

  update guias_arca_pedidos set estado = 'fallo', atendido_en = now(), detalle = 'La PC no respondió a tiempo'
   where estado in ('pendiente','abriendo') and pedido_en < now() - interval '5 minutes';
  if exists (select 1 from guias_arca_pedidos where estado in ('pendiente','abriendo')) then
    v_motivo := 'Ya había un pedido de abrir ARCA en curso: no se pidió otro.';
  else
    insert into guias_arca_pedidos (pedido_id, cuenta, pedido_por, detalle)
    values (p_id, 'pecuaria', v_email, 'Automático al pedir la guía') returning * into r;
  end if;
  return jsonb_build_object('pedido_id', p_id, 'arca', case when r.id is null then null else to_jsonb(r) end,
                            'arca_motivo', v_motivo);
end $$;
revoke all on function public.guias_pedir(bigint) from public, anon, authenticated;
grant execute on function public.guias_pedir(bigint) to authenticated;

commit;
notify pgrst, 'reload schema';
