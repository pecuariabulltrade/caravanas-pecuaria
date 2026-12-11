-- Patch 11/12/2026: Guías SIGSA, PDF de la guía cargados desde el portal y mail con los PDF adjuntos
-- Requiere los patches 2026-12-09 (guías), 2026-12-10 (columna archivos y depósito guias-pdf) y 2026-12-11 (mail).
--  1. Depósito guias-pdf: solo PDF, hasta 10 MB cada uno (los PDF que ya están no se tocan).
--  2. guias_adjuntar(p_id, p_pdfs): agrega al pedido (columna archivos) los PDF ya subidos y pide el mail
--     con los PDF adjuntos a la función guias-aviso-mail. Si el mail falla, los PDF quedan igual en el pedido.
-- Los PDF que sube el aviso de la PC siguen igual (no mandan mail).
-- No toca datos existentes. Se puede correr más de una vez.
begin;

update storage.buckets
   set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf']
 where id = 'guias-pdf';

create or replace function public.guias_adjuntar(p_id bigint, p_pdfs jsonb)
returns public.guias_pedidos language plpgsql security definer set search_path = public, extensions as $$
declare r public.guias_pedidos; c public.guias_aviso_mail_config; e jsonb; nuevos jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or coalesce(es_operario_manga(), false) then raise exception 'Sin permiso.'; end if;
  if p_pdfs is null or jsonb_typeof(p_pdfs) <> 'array' then raise exception 'No hay PDF para agregar.'; end if;
  if jsonb_array_length(p_pdfs) not between 1 and 6 then
    raise exception 'Se pueden agregar de 1 a 6 PDF por vez.';
  end if;
  for e in select * from jsonb_array_elements(p_pdfs) loop
    if btrim(coalesce(e->>'nombre','')) = '' or not starts_with(coalesce(e->>'ruta',''), p_id || '/')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'guias-pdf' and o.name = e->>'ruta') then
      raise exception 'El PDF "%" no está subido para el pedido %.', e->>'nombre', p_id;
    end if;
    nuevos := nuevos || jsonb_build_array(jsonb_build_object(
      'nombre', btrim(e->>'nombre'), 'ruta', e->>'ruta', 'subido', now()));
  end loop;

  -- Si se repite un nombre (o la misma ruta), queda el último.
  update guias_pedidos g set archivos = coalesce((
      select jsonb_agg(v.x order by v.o) from jsonb_array_elements(g.archivos) with ordinality as v(x,o)
       where not exists (select 1 from jsonb_array_elements(nuevos) n
                          where n->>'nombre' = v.x->>'nombre' or n->>'ruta' = v.x->>'ruta')
    ), '[]'::jsonb) || nuevos
   where g.id = p_id and g.estado in ('en_carga','emitida','frenada') returning * into r;
  if r.id is null then raise exception 'El pedido % no existe o no está en carga, emitido ni frenado.', p_id; end if;

  begin
    select * into c from guias_aviso_mail_config where id = 1;
    if c.id is not null and c.activo then
      perform net.http_post(
        url     := c.url,
        body    := jsonb_build_object('type', 'PDF', 'record', to_jsonb(r), 'pdfs', nuevos),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-aviso-token', c.token),
        timeout_milliseconds := 30000
      );
    end if;
  exception when others then
    raise warning 'guias_adjuntar: no se pudo pedir el mail del pedido %: %', p_id, sqlerrm;
  end;
  return r;
end $$;
revoke all on function public.guias_adjuntar(bigint, jsonb) from public, anon;
grant execute on function public.guias_adjuntar(bigint, jsonb) to authenticated;

commit;
notify pgrst, 'reload schema';
