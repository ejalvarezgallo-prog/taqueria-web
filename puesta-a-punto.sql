-- ============================================================
-- PUESTA A PUNTO · El Pico de Gallo
--
-- Seguridad y arreglos antes de usar el sistema todos los días.
-- Cómo correrlo: Supabase > SQL Editor > New query > pegar TODO > Run.
-- Se puede correr varias veces. No borra pedidos, ventas, reservas ni lo que el dueño cambió en el menú.
-- Va DESPUÉS de sistema.sql y reservas.sql. Si algún día vuelves a correr
-- uno de esos dos, corre este otra vez al final.
-- ============================================================


-- ---------- 1. Direcciones completas ----------
-- La app manda sector, calles, referencia y GPS: con 200 letras algunos pedidos se rechazaban.
alter table public.pedidos drop constraint if exists pedidos_direccion_check;
alter table public.pedidos add constraint pedidos_direccion_check check (char_length(direccion) <= 400);

-- La caja también ve teléfono, dirección y hora (antes solo la cocina).
alter table public.ventas add column if not exists telefono  text not null default '';
alter table public.ventas add column if not exists direccion text not null default '';
alter table public.ventas add column if not exists hora      text not null default '';
update public.ventas v set telefono = p.telefono, direccion = p.direccion, hora = p.hora
  from public.pedidos p
 where p.id = v.id and v.telefono = '' and v.direccion = '' and v.hora = '';


-- ---------- 2. El dueño edita el menú y las promos ----------
-- Todo esto se maneja desde el sistema, pestaña "Menú".
-- clave: el nombre con el que nació el plato en la web. Si el dueño le cambia el nombre,
--        la web sigue sabiendo qué foto y qué texto le tocan.
do $$ begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'productos' and column_name = 'clave') then
    alter table public.productos add column clave text not null default '';
    update public.productos set clave = nombre;
  end if;
end $$;
alter table public.productos add column if not exists descripcion text;                  -- vacía = la que ya trae la web
alter table public.productos add column if not exists dias int[] not null default '{}';   -- 0 domingo … 6 sábado; vacío = todos los días

-- Promociones: qué días, a qué hora y a qué precio queda cada plato.
-- Sin platos es solo un anuncio en la página web (ej. "Torta mojada de chocolate").
do $$ begin
  if to_regclass('public.promociones') is null then
    create table public.promociones (
      id     bigint generated always as identity primary key,
      nombre text not null check (char_length(nombre) between 1 and 60),
      dias   int[] not null default '{}',              -- igual que en productos
      desde  time,                                     -- vacío = desde que abre
      hasta  time,                                     -- vacío = hasta que cierra
      platos jsonb not null default '[]',              -- [{"id": 11, "precio": 3.75}]
      activo boolean not null default true,
      check (jsonb_typeof(platos) = 'array'),
      check (not jsonb_path_exists(platos, '$[*] ? (@.id.type() != "number" || @.precio.type() != "number" || @.precio < 0)'))
    );
    -- Las que ya anunciaba la web (solo la primera vez: después manda el dueño).
    insert into public.promociones (nombre, dias, desde, platos)
    select x.nombre, x.dias, x.desde, case when x.tacos then coalesce(
             (select jsonb_agg(jsonb_build_object('id', p.id, 'precio', t.precio) order by t.precio)
                from (values ('orden de 3 tacos', 3.75), ('orden de 5 tacos', 6.25)) t(n, precio)
                join public.productos p on lower(p.nombre) = t.n), '[]') else '[]' end
      from (values (1, 'Tacos a $1,25 todo el día', '{3}'::int[], null::time, true),
                   (2, 'Tacos a $1,25 y cocteles 3x2', '{5}', '17:00', true),
                   (3, 'Torta mojada de chocolate', '{6,0}', null, false)) x(k, nombre, dias, desde, tacos)
     order by x.k;
  end if;
end $$;
alter table public.promociones enable row level security;
revoke all on public.promociones from anon;
grant select on public.promociones to anon;
grant select, insert, update, delete on public.promociones to authenticated;
drop policy if exists "clientes ven promos" on public.promociones;
drop policy if exists "personal lee" on public.promociones;
drop policy if exists "admin escribe" on public.promociones;
create policy "clientes ven promos" on public.promociones for select to anon using (activo);
create policy "personal lee" on public.promociones for select to authenticated using (public.es_personal());
create policy "admin escribe" on public.promociones for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- ¿Toca ese día y a esa hora? (hora de Quito)
create or replace function public.toca_hoy(p_dias int[], p_desde time, p_hasta time, p_cuando timestamptz default now())
returns boolean language sql stable set search_path = public as $$
  select (cardinality(p_dias) = 0 or extract(dow from q.t)::int = any(p_dias))
     and (p_desde is null or q.t::time >= p_desde)
     and (p_hasta is null or q.t::time < p_hasta)
  from (select p_cuando at time zone 'America/Guayaquil' as t) q;
$$;

-- Precio del plato en este momento: el de la promo más barata que toque, o el normal.
create or replace function public.precio_hoy(p_nombre text, p_precio numeric, p_cuando timestamptz default now())
returns numeric language sql stable set search_path = public as $$
  select least(p_precio, (
    select min((x ->> 'precio')::numeric)
      from public.promociones m
     cross join lateral jsonb_array_elements(m.platos) x
      join public.productos p on p.id = (x ->> 'id')::bigint
     where m.activo and lower(p.nombre) = lower(p_nombre)
       and public.toca_hoy(m.dias, m.desde, m.hasta, p_cuando)));
$$;


-- ---------- 3. Los pedidos de los clientes entran revisados ----------
-- El celular del cliente no decide el precio, ni si ya está pagado, ni la hora del pedido.
create or replace function public.revisar_items(p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare it jsonb; v_items jsonb := '[]'; n text; o text; nt text; q int; pr numeric; nom text; hay boolean;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 40 then
    raise exception 'items';
  end if;
  for it in select value from jsonb_array_elements(p_items) loop
    n  := left(trim(coalesce(it ->> 'n', '')), 60);
    o  := left(trim(coalesce(it ->> 'o', '')), 40);
    nt := left(trim(coalesce(it ->> 'nt', '')), 80);
    if n = '' then raise exception 'items'; end if;
    q  := case when it ->> 'q' ~ '^\d{1,4}$' then greatest(1, least(99, (it ->> 'q')::int)) else 1 end;
    -- nombres que usaba antes la página web
    if lower(n) = 'refrescos' then n := 'Refresco'; end if;
    if lower(o) = 'pastor' then o := 'Al pastor'; end if;
    nom := null; pr := null;
    select nombre, public.precio_hoy(nombre, precio), activo and public.toca_hoy(dias, null, null) into nom, pr, hay
      from public.productos where lower(n) in (lower(nombre), lower(clave))
     order by lower(nombre) = lower(n) desc, activo desc limit 1;
    -- el dueño lo apagó mientras el cliente escogía: la página le avisa y actualiza el menú
    if nom is not null and not hay then raise exception 'agotado: %', nom; end if;
    if nom is null then  -- no está en el menú del sistema: entra, pero avisa
      nom := n;
      pr := case when it ->> 'p' ~ '^\d{1,3}(\.\d{1,4})?$' then round((it ->> 'p')::numeric, 2) else 0 end;
      nt := left('REVISAR PRECIO' || case when nt <> '' then ' · ' || nt else '' end, 100);
    end if;
    v_items := v_items || jsonb_build_object('n', nom, 'o', o, 'nt', nt, 'q', q, 'p', pr);
  end loop;
  return v_items;
end $$;

create or replace function public.pedido_revisado() returns trigger
language plpgsql set search_path = public as $$
begin
  -- solo lo que llega directo de una página; las funciones del sistema ya calculan su precio
  if current_user not in ('anon', 'authenticated') then return new; end if;
  new.items  := public.revisar_items(new.items);
  new.total  := (select round(sum((i ->> 'p')::numeric * (i ->> 'q')::int), 2) from jsonb_array_elements(new.items) i);
  new.pago   := '';
  new.creado := now();
  new.t_preparando := null; new.t_listo := null; new.t_entregado := null;
  new.origen := case when new.tipo = 'mesa' then 'menu' when new.origen = 'web' then 'web' else 'app' end;
  return new;
end $$;
drop trigger if exists pedido_revisado on public.pedidos;
create trigger pedido_revisado before insert on public.pedidos
  for each row execute function public.pedido_revisado();
revoke all on function public.revisar_items(jsonb) from public;
grant execute on function public.revisar_items(jsonb) to anon, authenticated;


-- ---------- 4. Quién ve y cambia los pedidos ----------
-- Antes, cualquier persona que se creara una cuenta podía ver teléfonos y direcciones,
-- y cambiar o borrar pedidos. Ahora solo quien está en la lista "personal".
drop policy if exists "leer pedidos" on public.pedidos;
drop policy if exists "clientes siguen su pedido" on public.pedidos;
drop policy if exists "personal lee pedidos" on public.pedidos;
drop policy if exists "cocina actualiza" on public.pedidos;
drop policy if exists "cocina borra" on public.pedidos;
create policy "clientes siguen su pedido" on public.pedidos for select to anon
  using (creado > now() - interval '12 hours');   -- sin nombre, teléfono ni dirección
create policy "personal lee pedidos" on public.pedidos for select to authenticated using (public.es_personal());
create policy "cocina actualiza" on public.pedidos for update to authenticated
  using (public.es_personal()) with check (public.es_personal());
create policy "cocina borra" on public.pedidos for delete to authenticated using (public.es_personal());


-- ---------- 5. La web lee el menú del sistema ----------
-- Lo que el dueño prende, apaga, agrega o quita en el sistema, las páginas lo muestran solas.
-- Los clientes ven la carta, nunca recetas ni costos.
revoke all on public.productos from anon;
grant select (id, nombre, categoria, precio, opciones, activo, orden, clave, descripcion, dias) on public.productos to anon;
drop policy if exists "clientes ven la carta" on public.productos;
create policy "clientes ven la carta" on public.productos for select to anon using (true);

-- Los mismos sabores que ya ofrece la web (solo si no los cambiaste ni hiciste recetas por sabor).
update public.productos p
   set opciones = '["Al pastor","Cochinita","Tinga de res","Tinga de pollo","Chicharrón","Bistec","Campechano","Chorizo","Tripa","Vegetariana"]'
 where p.opciones = '["Pollo","Res","Al pastor","Cochinita","Chorizo","Vegetariana"]'
   and not exists (select 1 from public.recetas r where r.producto_id = p.id and r.opcion <> '');


-- ---------- 6. Copia a ventas con los datos de entrega ----------
create or replace function public.pedido_a_venta() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  j jsonb := to_jsonb(new);
  v_tipo text := coalesce(nullif(j ->> 'tipo', ''), 'mesa');
  v_origen text := coalesce(nullif(j ->> 'origen', ''), case when v_tipo = 'mesa' then 'menu' else 'app' end);
  v_pago text := coalesce(j ->> 'pago', '');
  v_caja bigint;
begin
  if new.estado in ('nuevo','preparando','listo','entregado') then
    select id into v_caja from public.cajas where cerrada is null order by id desc limit 1;
    insert into public.ventas (id, creado, origen, tipo, mesa, nombre, items, total, estado,
                               metodo, pagado, pagado_en, caja_id, telefono, direccion, hora)
    values (new.id, coalesce((j ->> 'creado')::timestamptz, now()), v_origen, v_tipo,
            coalesce(j ->> 'mesa', ''), coalesce(j ->> 'nombre', ''), coalesce(j -> 'items', '[]'),
            coalesce((j ->> 'total')::numeric, 0), new.estado,
            case when v_pago <> '' then 'payphone' else '' end,
            v_pago <> '', case when v_pago <> '' then now() end,
            case when v_pago <> '' then v_caja end,
            coalesce(j ->> 'telefono', ''), coalesce(j ->> 'direccion', ''), coalesce(j ->> 'hora', ''))
    on conflict (id) do update set estado = case when public.ventas.anulada then public.ventas.estado else excluded.estado end;
    perform public.descontar_inventario(new.id);
  elsif new.estado = 'cancelado' and exists (select 1 from public.ventas where id = new.id) then
    update public.ventas set anulada = true, estado = 'cancelado',
           motivo = case when motivo = '' then 'Cancelado' else motivo end
     where id = new.id;
    perform public.devolver_inventario(new.id);
  end if;
  return new;
end $$;


-- ---------- 7. Comandas del local con el precio del día ----------
create or replace function public.crear_pedido_local(p_tipo text, p_mesa text, p_nombre text, p_items jsonb,
  p_telefono text default '', p_direccion text default '', p_hora text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := gen_random_uuid(); v_total numeric := 0; it jsonb; v_items jsonb := '[]'; pr numeric; q int;
begin
  if not public.es_personal() then raise exception 'sin permiso'; end if;
  if p_tipo not in ('mesa','llevar','domicilio') then raise exception 'tipo'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'items'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    pr := null;
    select public.precio_hoy(nombre, precio) into pr from public.productos where nombre = it ->> 'n';
    if pr is null then pr := greatest(0, coalesce((it ->> 'p')::numeric, 0)); end if;
    q := greatest(1, least(99, coalesce((it ->> 'q')::int, 1)));
    v_total := v_total + pr * q;
    v_items := v_items || jsonb_build_object('n', left(it ->> 'n', 60), 'o', left(coalesce(it ->> 'o', ''), 40),
                                             'nt', left(coalesce(it ->> 'nt', ''), 80), 'q', q, 'p', pr);
  end loop;
  insert into public.pedidos (id, mesa, nombre, items, total, estado, tipo, origen, telefono, direccion, hora)
  values (v_id,
          case p_tipo when 'mesa' then left(coalesce(p_mesa, ''), 3) when 'llevar' then 'LLEVAR' else 'DOMICILIO' end,
          left(coalesce(p_nombre, ''), 40), v_items, round(v_total, 2), 'nuevo', p_tipo, 'local',
          left(coalesce(p_telefono, ''), 20), left(coalesce(p_direccion, ''), 400), left(coalesce(p_hora, ''), 20));
  update public.ventas set usuario = coalesce(auth.jwt() ->> 'email', '') where id = v_id;
  return v_id;
end $$;


-- ---------- 8. Costo de envío y cuenta completa de una mesa ----------
-- Agrega (o cambia) el envío de un domicilio que todavía no se cobra. 0 lo quita.
create or replace function public.poner_envio(vid uuid, p_monto numeric) returns public.ventas
language plpgsql security definer set search_path = public as $$
declare v public.ventas; ant numeric; resto jsonb;
begin
  if not public.es_personal() then raise exception 'sin permiso'; end if;
  if p_monto is null or p_monto < 0 or p_monto > 100 then raise exception 'monto'; end if;
  select * into v from public.ventas where id = vid and tipo = 'domicilio' and not pagado and not anulada for update;
  if not found then raise exception 'ya_cobrada'; end if;
  select coalesce(sum((i ->> 'p')::numeric) filter (where i ->> 'n' = 'Envío'), 0),
         coalesce(jsonb_agg(i order by k) filter (where i ->> 'n' <> 'Envío'), '[]')
    into ant, resto from jsonb_array_elements(v.items) with ordinality t(i, k);
  update public.ventas
     set total = total - ant + round(p_monto, 2),
         items = resto || case when p_monto > 0
           then jsonb_build_array(jsonb_build_object('n', 'Envío', 'o', '', 'nt', '', 'q', 1, 'p', round(p_monto, 2))) else '[]' end
   where id = vid returning * into v;
  return v;
end $$;

-- Cobra varias comandas de una mesa de una sola vez: o se cobran todas o ninguna.
create or replace function public.cobrar_mesa(vids uuid[], p_metodo text, p_recibido numeric, p_cliente jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x uuid; t numeric; suma numeric; falta int := coalesce(array_length(vids, 1), 0); queda numeric := p_recibido;
begin
  if not public.es_personal() then raise exception 'sin permiso'; end if;
  if falta = 0 then raise exception 'items'; end if;
  select sum(total) into suma from public.ventas where id = any(vids);
  if p_metodo = 'efectivo' and p_recibido < suma then raise exception 'recibido'; end if;
  foreach x in array vids loop
    falta := falta - 1;
    select total into t from public.ventas where id = x;
    -- el cambio queda anotado en la última comanda
    perform public.cobrar_venta(x, p_metodo, case when falta = 0 then queda else t end, p_cliente);
    queda := queda - t;
  end loop;
end $$;

revoke all on function public.poner_envio(uuid, numeric) from public, anon;
revoke all on function public.cobrar_mesa(uuid[], text, numeric, jsonb) from public, anon;
grant execute on function public.poner_envio(uuid, numeric) to authenticated;
grant execute on function public.cobrar_mesa(uuid[], text, numeric, jsonb) to authenticated;


-- ---------- 9. Reservas: "7", "mesa 7" y "Mesa 7" son la misma mesa ----------
create or replace function public.reserva_choca() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hora time; otra text;
begin
  new.mesa := trim(new.mesa);
  if new.mesa ~* '^(mesa\s*)?\d{1,3}$' then
    new.mesa := 'Mesa ' || (substring(new.mesa from '\d+'))::int;
  end if;
  if new.estado not in ('pendiente','confirmada','llego') or new.mesa in ('', 'Mesa que esté libre') then return new; end if;
  begin v_hora := new.hora::time; exception when others then raise exception 'hora_invalida'; end;
  perform pg_advisory_xact_lock(hashtext('reserva|' || new.mesa));
  select r.hora into otra from public.reservas r
   where r.fecha between new.fecha - 1 and new.fecha + 1 and r.mesa = new.mesa and r.id <> new.id
     and r.estado in ('pendiente','confirmada','llego')
     and abs(extract(epoch from ((r.fecha + r.hora::time) - (new.fecha + v_hora)))) < 7200
   limit 1;
  if otra is not null then
    raise exception 'mesa_ocupada: % ya está reservada a las % (cada reserva dura 2 horas)', new.mesa, otra;
  end if;
  return new;
end $$;


-- Listo. Abajo debe salir quién puede entrar al sistema. Si ves un correo que no conoces, avisa.
select email, rol from public.personal order by rol, email;
