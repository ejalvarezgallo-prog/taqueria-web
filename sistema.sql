-- ============================================================
-- SISTEMA DE GESTIÓN · El Pico de Gallo
-- Inventario, recetas, ventas, caja y reportes.
--
-- Cómo correrlo: Supabase > SQL Editor > New query > pegar TODO > Run.
-- Se puede correr varias veces sin dañar nada (no borra datos).
-- No cambia nada para los clientes ni para la cocina.
-- IMPORTANTE: después de este archivo corre siempre puesta-a-punto.sql.
-- ============================================================


-- ---------- 1. Personal que puede entrar al sistema ----------
-- "admin" = el dueño: ve y corrige todo (ganancias, gastos, sueldos).
-- "cajero" = toma comandas, cobra, abre/cierra caja e inventario. No ve plata del negocio.
-- Los usuarios que ya existen (la cuenta de la cocina) quedan como "cajero".
-- Para agregar a alguien: créalo en Authentication > Users y luego corre
--   insert into public.personal (email, rol) values ('correo@ejemplo.com', 'cajero');
create table if not exists public.personal (
  email  text primary key,
  nombre text not null default '',
  rol    text not null default 'cajero' check (rol in ('admin','cajero')),
  creado timestamptz not null default now()
);
do $$
declare
  -- Correo del dueño (inventado; créalo en Authentication > Users con tu clave). Puedes cambiarlo.
  dueno text := lower(trim('dueno@tutaqueria.com'));
begin
  if dueno like 'correo-del-dueno%' or position('@' in dueno) = 0 then
    raise exception 'Falta el correo del dueño en la parte 1.';
  end if;
  insert into public.personal (email, rol) values (dueno, 'admin')
    on conflict (email) do update set rol = 'admin';
  -- Nadie más queda como dueño (por si antes la cocina quedó como admin).
  update public.personal set rol = 'cajero' where rol = 'admin' and email <> dueno;
  -- Solo la primera vez: después, a cada persona nueva la agregas tú (así nadie entra por crearse una cuenta).
  if (select count(*) from public.personal) <= 1 then
    insert into public.personal (email, rol)
      select lower(email), 'cajero' from auth.users where email is not null
      on conflict (email) do nothing;
  end if;
end $$;

create or replace function public.es_personal() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.personal where email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.personal where email = lower(coalesce(auth.jwt() ->> 'email', '')) and rol = 'admin');
$$;


-- ---------- 2. Columnas que el sistema necesita en "pedidos" ----------
alter table public.pedidos add column if not exists tipo   text not null default 'mesa';
alter table public.pedidos add column if not exists origen text not null default '';
alter table public.pedidos add column if not exists pago   text not null default '';
alter table public.pedidos add column if not exists telefono  text not null default '';
alter table public.pedidos add column if not exists direccion text not null default '';
alter table public.pedidos add column if not exists hora      text not null default '';
-- Mismos estados que usa el cobro con Payphone (no cambia nada si ya existen).
alter table public.pedidos drop constraint if exists pedidos_estado_check;
alter table public.pedidos add constraint pedidos_estado_check
  check (estado in ('por_pagar','nuevo','preparando','listo','entregado','cancelado'));


-- ---------- 3. Menú (productos) ----------
create table if not exists public.productos (
  id        bigint generated always as identity primary key,
  nombre    text not null unique,
  categoria text not null default 'Otros',
  precio    numeric(10,2) not null default 0 check (precio >= 0),  -- con IVA incluido
  opciones  jsonb not null default '[]',                           -- ej. ["Pollo","Res"]
  activo    boolean not null default true,
  orden     int not null default 0
);


-- ---------- 4. Inventario ----------
create table if not exists public.insumos (
  id        bigint generated always as identity primary key,
  nombre    text not null unique,
  unidad    text not null default 'u',            -- u, kg, g, l, ml, paquete...
  stock     numeric(14,3) not null default 0,
  minimo    numeric(14,3) not null default 0,     -- avisa cuando el stock baja de aquí
  costo     numeric(12,4) not null default 0,     -- costo por unidad (último de compra)
  proveedor text not null default '',
  activo    boolean not null default true
);

-- Receta: cuánto de cada insumo lleva un plato. "opcion" vacía = siempre;
-- con texto (ej. "Al pastor") = solo cuando el cliente escoge esa opción.
create table if not exists public.recetas (
  id          bigint generated always as identity primary key,
  producto_id bigint not null references public.productos(id) on delete cascade,
  opcion      text not null default '',
  insumo_id   bigint not null references public.insumos(id) on delete cascade,
  cantidad    numeric(14,4) not null check (cantidad > 0),
  unique (producto_id, opcion, insumo_id)
);

-- Cada entrada o salida de inventario. El stock se actualiza solo.
create table if not exists public.movimientos (
  id         bigint generated always as identity primary key,
  creado     timestamptz not null default now(),
  insumo_id  bigint not null references public.insumos(id) on delete cascade,
  tipo       text not null check (tipo in ('compra','venta','merma','ajuste','devolucion')),
  cantidad   numeric(14,4) not null,            -- positivo entra, negativo sale
  costo_unit numeric(12,4) not null default 0,
  nota       text not null default '',
  venta_id   uuid,
  usuario    text not null default ''
);
create index if not exists movimientos_insumo_idx on public.movimientos (insumo_id, creado desc);
create index if not exists movimientos_venta_idx  on public.movimientos (venta_id);

create or replace function public.mov_aplica() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.insumos
     set stock = stock + new.cantidad,
         costo = case when new.tipo = 'compra' and new.costo_unit > 0 then new.costo_unit else costo end
   where id = new.insumo_id;
  return new;
end $$;
drop trigger if exists mov_aplica on public.movimientos;
create trigger mov_aplica after insert on public.movimientos for each row execute function public.mov_aplica();


-- ---------- 5. Caja ----------
create table if not exists public.cajas (
  id       bigint generated always as identity primary key,
  abierta  timestamptz not null default now(),
  cerrada  timestamptz,
  fondo    numeric(10,2) not null default 0,   -- efectivo con el que se abre
  esperado numeric(10,2),                      -- efectivo que debería haber al cerrar
  contado  numeric(10,2),                      -- efectivo que se contó al cerrar
  notas    text not null default '',
  abrio    text not null default '',
  cerro    text not null default ''
);
-- Solo puede haber una caja abierta a la vez.
create unique index if not exists cajas_una_abierta on public.cajas ((cerrada is null)) where cerrada is null;

create table if not exists public.caja_movs (
  id       bigint generated always as identity primary key,
  caja_id  bigint not null references public.cajas(id) on delete cascade,
  creado   timestamptz not null default now(),
  tipo     text not null check (tipo in ('ingreso','gasto')),
  monto    numeric(10,2) not null check (monto > 0),
  concepto text not null default '',
  usuario  text not null default ''
);


-- ---------- 6. Ventas (copia permanente de cada comanda) ----------
-- La cocina puede borrar los pedidos entregados; aquí quedan para siempre.
create table if not exists public.ventas (
  id         uuid primary key,                       -- mismo id del pedido
  creado     timestamptz not null default now(),
  origen     text not null default '',               -- menu (QR), app, local
  tipo       text not null default 'mesa',           -- mesa, llevar, domicilio
  mesa       text not null default '',
  nombre     text not null default '',
  items      jsonb not null default '[]',
  total      numeric(10,2) not null default 0,       -- con IVA incluido
  estado     text not null default 'nuevo',          -- el de la cocina
  metodo     text not null default '' check (metodo in ('','efectivo','tarjeta','transferencia','payphone','otro')),
  pagado     boolean not null default false,
  pagado_en  timestamptz,
  recibido   numeric(10,2),                          -- efectivo que entregó el cliente
  caja_id    bigint references public.cajas(id),
  cliente    jsonb not null default '{}',            -- {id: cédula/RUC, nombre, correo, telefono}
  anulada    boolean not null default false,
  motivo     text not null default '',
  inventario boolean not null default false,         -- ya se descontó del inventario
  usuario    text not null default ''
);
create index if not exists ventas_creado_idx on public.ventas (creado desc);
create index if not exists ventas_caja_idx   on public.ventas (caja_id);
create index if not exists ventas_abiertas_idx on public.ventas (pagado, anulada);


-- Descuenta del inventario lo que lleva una venta, según las recetas.
create or replace function public.descontar_inventario(vid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.ventas; it jsonb; r record; q numeric;
begin
  select * into v from public.ventas where id = vid for update;
  if not found or v.inventario or v.anulada then return; end if;
  for it in select value from jsonb_array_elements(case when jsonb_typeof(v.items) = 'array' then v.items else '[]' end) loop
    q := coalesce(nullif(it ->> 'q', '')::numeric, 1);
    for r in
      select rc.insumo_id, rc.cantidad
        from public.recetas rc join public.productos p on p.id = rc.producto_id
       where lower(p.nombre) = lower(coalesce(it ->> 'n', ''))
         and (rc.opcion = '' or lower(rc.opcion) = lower(coalesce(it ->> 'o', '')))
    loop
      insert into public.movimientos (insumo_id, tipo, cantidad, venta_id, nota)
      values (r.insumo_id, 'venta', -(r.cantidad * q), vid, left(coalesce(it ->> 'n', ''), 80));
    end loop;
  end loop;
  update public.ventas set inventario = true where id = vid;
end $$;

-- Devuelve al inventario lo que se había descontado (al anular).
create or replace function public.devolver_inventario(vid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if not exists (select 1 from public.ventas where id = vid and inventario) then return; end if;
  for r in select insumo_id, sum(cantidad) c from public.movimientos
            where venta_id = vid and tipo in ('venta','devolucion') group by insumo_id having sum(cantidad) <> 0 loop
    insert into public.movimientos (insumo_id, tipo, cantidad, venta_id, nota)
    values (r.insumo_id, 'devolucion', -r.c, vid, 'Venta anulada');
  end loop;
  update public.ventas set inventario = false where id = vid;
end $$;

-- Cada comanda que entra a la cocina (menú QR, app o local) se copia a ventas
-- y se descuenta del inventario. Si se cancela, se anula y se devuelve.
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
                               metodo, pagado, pagado_en, caja_id)
    values (new.id, coalesce((j ->> 'creado')::timestamptz, now()), v_origen, v_tipo,
            coalesce(j ->> 'mesa', ''), coalesce(j ->> 'nombre', ''), coalesce(j -> 'items', '[]'),
            coalesce((j ->> 'total')::numeric, 0), new.estado,
            case when v_pago <> '' then 'payphone' else '' end,
            v_pago <> '', case when v_pago <> '' then now() end,
            case when v_pago <> '' then v_caja end)
    on conflict (id) do update set estado = excluded.estado;
    perform public.descontar_inventario(new.id);
  elsif new.estado = 'cancelado' and exists (select 1 from public.ventas where id = new.id) then
    update public.ventas set anulada = true, estado = 'cancelado',
           motivo = case when motivo = '' then 'Cancelado' else motivo end
     where id = new.id;
    perform public.devolver_inventario(new.id);
  end if;
  return new;
end $$;
drop trigger if exists pedido_a_venta on public.pedidos;
create trigger pedido_a_venta after insert or update of estado on public.pedidos
  for each row execute function public.pedido_a_venta();


-- ---------- 7. Acciones del sistema (solo personal) ----------
-- Comanda tomada en el local o por teléfono: entra a la cocina como cualquier otra.
drop function if exists public.crear_pedido_local(text, text, text, jsonb);
create or replace function public.crear_pedido_local(p_tipo text, p_mesa text, p_nombre text, p_items jsonb,
  p_telefono text default '', p_direccion text default '', p_hora text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := gen_random_uuid(); v_total numeric := 0; it jsonb; v_items jsonb := '[]'; pr numeric; q int;
begin
  if not public.es_personal() then raise exception 'sin permiso'; end if;
  if p_tipo not in ('mesa','llevar','domicilio') then raise exception 'tipo'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'items'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    select precio into pr from public.productos where nombre = it ->> 'n';
    if pr is null then pr := coalesce((it ->> 'p')::numeric, 0); end if;
    q := greatest(1, least(99, coalesce((it ->> 'q')::int, 1)));
    v_total := v_total + pr * q;
    v_items := v_items || jsonb_build_object('n', left(it ->> 'n', 60), 'o', left(coalesce(it ->> 'o', ''), 40),
                                             'nt', left(coalesce(it ->> 'nt', ''), 80), 'q', q, 'p', pr);
  end loop;
  insert into public.pedidos (id, mesa, nombre, items, total, estado, tipo, origen, telefono, direccion, hora)
  values (v_id,
          case p_tipo when 'mesa' then left(coalesce(p_mesa, ''), 3) when 'llevar' then 'LLEVAR' else 'DOMICILIO' end,
          left(coalesce(p_nombre, ''), 40), v_items, round(v_total, 2), 'nuevo', p_tipo, 'local',
          left(coalesce(p_telefono, ''), 20), left(coalesce(p_direccion, ''), 200), left(coalesce(p_hora, ''), 20));
  update public.ventas set usuario = coalesce(auth.jwt() ->> 'email', '') where id = v_id;
  return v_id;
end $$;

-- Anular una venta: sale de la cocina y el inventario regresa.
create or replace function public.anular_venta(vid uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_personal() then raise exception 'sin permiso'; end if;
  if not public.es_admin() and exists (select 1 from public.ventas where id = vid and pagado) then
    raise exception 'Solo el dueño puede anular una comanda ya cobrada';
  end if;
  update public.ventas set anulada = true, motivo = left(coalesce(nullif(p_motivo, ''), 'Anulada'), 120) where id = vid;
  perform public.devolver_inventario(vid);
  update public.pedidos set estado = 'cancelado' where id = vid and estado <> 'cancelado';
end $$;

revoke all on function public.crear_pedido_local(text, text, text, jsonb, text, text, text) from public, anon;
revoke all on function public.anular_venta(uuid, text) from public, anon;
revoke all on function public.descontar_inventario(uuid) from public, anon, authenticated;
revoke all on function public.devolver_inventario(uuid) from public, anon, authenticated;
grant execute on function public.crear_pedido_local(text, text, text, jsonb, text, text, text) to authenticated;
grant execute on function public.anular_venta(uuid, text) to authenticated;
grant execute on function public.es_personal() to authenticated;
grant execute on function public.es_admin() to authenticated;


-- ---------- 8. Permisos ----------
-- Todo el personal puede VER. Solo el dueño (admin) puede CAMBIAR o BORRAR ventas,
-- cierres de caja, movimientos, menú y recetas. Los cajeros cobran, abren y cierran
-- caja con las funciones de abajo, que no dejan tocar lo que ya pasó.
do $$
declare t text; p text;
begin
  foreach t in array array['personal','productos','insumos','recetas','movimientos','cajas','caja_movs','ventas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    foreach p in array array['personal lee','personal escribe','personal agrega','personal edita','admin escribe'] loop
      execute format('drop policy if exists %I on public.%I', p, t);
    end loop;
    execute format('create policy "personal lee" on public.%I for select to authenticated using (public.es_personal())', t);
    execute format('create policy "admin escribe" on public.%I for all to authenticated using (public.es_admin()) with check (public.es_admin())', t);
  end loop;
  -- Lo que sí puede hacer un cajero directamente:
  create policy "personal agrega" on public.insumos for insert to authenticated with check (public.es_personal());
  create policy "personal edita" on public.insumos for update to authenticated using (public.es_personal()) with check (public.es_personal());
  create policy "personal agrega" on public.movimientos for insert to authenticated
    with check (public.es_personal() and tipo in ('compra','merma','ajuste') and venta_id is null);
  create policy "personal agrega" on public.caja_movs for insert to authenticated
    with check (public.es_personal() and exists (select 1 from public.cajas c where c.id = caja_id and c.cerrada is null));
end $$;

-- Guardar la receta de un plato de una sola vez (si algo falla, queda la anterior).
create or replace function public.guardar_receta(p_producto bigint, p_filas jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'sin permiso'; end if;
  delete from public.recetas where producto_id = p_producto;
  insert into public.recetas (producto_id, opcion, insumo_id, cantidad)
  select p_producto, coalesce(f ->> 'opcion', ''), (f ->> 'insumo_id')::bigint, (f ->> 'cantidad')::numeric
    from jsonb_array_elements(coalesce(p_filas, '[]')) f;
end $$;
revoke all on function public.guardar_receta(bigint, jsonb) from public, anon;
grant execute on function public.guardar_receta(bigint, jsonb) to authenticated;

-- Abrir caja (y pasarle los pagos en línea de hoy que llegaron sin caja).
create or replace function public.abrir_caja(p_fondo numeric) returns public.cajas
language plpgsql security definer set search_path = public as $$
declare c public.cajas;
begin
  if not public.es_personal() then raise exception 'sin permiso'; end if;
  if p_fondo is null or p_fondo < 0 then raise exception 'fondo'; end if;
  insert into public.cajas (fondo, abrio) values (round(p_fondo, 2), coalesce(auth.jwt() ->> 'email', '')) returning * into c;
  update public.ventas set caja_id = c.id
   where caja_id is null and pagado and creado >= date_trunc('day', now() at time zone 'America/Guayaquil') at time zone 'America/Guayaquil';
  return c;
end $$;

-- Cobrar una comanda: solo si está sin cobrar y hay caja abierta.
create or replace function public.cobrar_venta(vid uuid, p_metodo text, p_recibido numeric, p_cliente jsonb) returns public.ventas
language plpgsql security definer set search_path = public as $$
declare v public.ventas; cid bigint;
begin
  if not public.es_personal() then raise exception 'sin permiso'; end if;
  if p_metodo not in ('efectivo','tarjeta','transferencia','otro') then raise exception 'metodo'; end if;
  select id into cid from public.cajas where cerrada is null order by id desc limit 1;
  if cid is null then raise exception 'sin_caja'; end if;
  update public.ventas set metodo = p_metodo, recibido = case when p_metodo = 'efectivo' then p_recibido end,
         cliente = coalesce(p_cliente, '{}'), pagado = true, pagado_en = now(), caja_id = cid,
         usuario = coalesce(auth.jwt() ->> 'email', '')
   where id = vid and not pagado and not anulada
  returning * into v;
  if not found then raise exception 'ya_cobrada'; end if;
  return v;
end $$;

-- Cerrar caja: el efectivo esperado lo calcula la base, no la pantalla.
create or replace function public.cerrar_caja(cid bigint, p_contado numeric, p_notas text) returns numeric
language plpgsql security definer set search_path = public as $$
declare f numeric; esp numeric;
begin
  if not public.es_personal() then raise exception 'sin permiso'; end if;
  select fondo into f from public.cajas where id = cid and cerrada is null for update;
  if not found then raise exception 'ya_cerrada'; end if;
  esp := f
    + coalesce((select sum(total) from public.ventas where caja_id = cid and pagado and not anulada and metodo = 'efectivo'), 0)
    + coalesce((select sum(monto) from public.caja_movs where caja_id = cid and tipo = 'ingreso'), 0)
    - coalesce((select sum(monto) from public.caja_movs where caja_id = cid and tipo = 'gasto'), 0)
    - coalesce((select sum(monto) from public.gastos where caja_id = cid), 0);
  update public.cajas set cerrada = now(), esperado = round(esp, 2), contado = round(p_contado, 2),
         notas = left(coalesce(p_notas, ''), 200), cerro = coalesce(auth.jwt() ->> 'email', '')
   where id = cid;
  return round(esp, 2);
end $$;

-- Aviso en vivo cuando cambian las ventas (para que todas las pantallas se actualicen).
do $$ begin
  alter publication supabase_realtime add table public.ventas;
exception when others then null; end $$;


-- ---------- 8b. Personal (empleados) y gastos del negocio: SOLO el dueño (admin) ----------
-- Los cajeros y la cocina no ven sueldos ni gastos.
create table if not exists public.empleados (
  id         bigint generated always as identity primary key,
  nombre     text not null,
  cargo      text not null default '',                 -- cocinero, mesero, cajero, delivery...
  cedula     text not null default '',
  telefono   text not null default '',
  sueldo     numeric(10,2) not null default 0 check (sueldo >= 0),
  frecuencia text not null default 'mensual' check (frecuencia in ('mensual','quincenal','semanal','diario')),
  ingreso    date,
  activo     boolean not null default true,
  notas      text not null default '',
  creado     timestamptz not null default now()
);

-- Todo lo que sale de plata: arriendo, luz, gas, compras, sueldos, IESS...
-- "caja_id" = se pagó con el efectivo de la caja abierta (cuenta en el cierre).
create table if not exists public.gastos (
  id          bigint generated always as identity primary key,
  fecha       date not null default ((now() at time zone 'America/Guayaquil')::date),
  categoria   text not null default 'Otros',
  concepto    text not null default '',
  monto       numeric(10,2) not null check (monto > 0),
  metodo      text not null default 'efectivo' check (metodo in ('efectivo','transferencia','tarjeta','otro')),
  proveedor   text not null default '',
  empleado_id bigint references public.empleados(id) on delete set null,
  caja_id     bigint references public.cajas(id) on delete set null,
  usuario     text not null default '',
  creado      timestamptz not null default now()
);
create index if not exists gastos_fecha_idx on public.gastos (fecha desc);
create index if not exists gastos_empleado_idx on public.gastos (empleado_id);
create index if not exists gastos_caja_idx on public.gastos (caja_id);

-- Para el cierre de caja: los gastos pagados con efectivo de la caja (sin mostrar sueldos a detalle a los cajeros).
-- El dueño ve cada gasto; un cajero solo ve UNA línea con el total que el dueño sacó de la caja
-- (lo necesita para cuadrar el efectivo), sin montos de sueldos por persona.
create or replace function public.gastos_caja(cid bigint) returns table (id bigint, creado timestamptz, monto numeric, concepto text, usuario text)
language sql stable security definer set search_path = public as $$
  select g.id, g.creado, g.monto, g.categoria || case when g.concepto <> '' then ' · ' || g.concepto else '' end, g.usuario
    from public.gastos g
   where g.caja_id = cid and public.es_admin()
  union all
  select 0, max(g.creado), sum(g.monto), 'Retiros del dueño', ''
    from public.gastos g
   where g.caja_id = cid and public.es_personal() and not public.es_admin()
  having count(*) > 0
  order by 2;
$$;
revoke all on function public.gastos_caja(bigint) from public, anon;
grant execute on function public.gastos_caja(bigint) to authenticated;
revoke all on function public.abrir_caja(numeric) from public, anon;
revoke all on function public.cobrar_venta(uuid, text, numeric, jsonb) from public, anon;
revoke all on function public.cerrar_caja(bigint, numeric, text) from public, anon;
grant execute on function public.abrir_caja(numeric) to authenticated;
grant execute on function public.cobrar_venta(uuid, text, numeric, jsonb) to authenticated;
grant execute on function public.cerrar_caja(bigint, numeric, text) to authenticated;

do $$
declare t text;
begin
  foreach t in array array['empleados','gastos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "solo admin" on public.%I', t);
    execute format('create policy "solo admin" on public.%I for all to authenticated using (public.es_admin()) with check (public.es_admin())', t);
  end loop;
end $$;


-- ---------- 9. Menú inicial (el mismo de la web) ----------
-- Solo si el menú está vacío: así no regresan los platos que el dueño quitó.
insert into public.productos (nombre, categoria, precio, opciones, orden)
select v.nombre, v.categoria, v.precio, v.opciones::jsonb, v.orden from (values
 ('Tacos de birria','Especialidades',10,'[]',1),
 ('Bandeja completa','Especialidades',25,'[]',2),
 ('Tacos de picaña','Especialidades',10,'[]',3),
 ('Tacos gobernador','Especialidades',10,'[]',4),
 ('Orden de 5 tacos','Tacos',8,'["Al pastor","Cochinita","Tinga de res","Tinga de pollo","Chicharrón","Bistec","Campechano","Chorizo","Tripa","Vegetariana"]',10),
 ('Orden de 3 tacos','Tacos',5.25,'["Al pastor","Cochinita","Tinga de res","Tinga de pollo","Chicharrón","Bistec","Campechano","Chorizo","Tripa","Vegetariana"]',11),
 ('Molcajete de guacamole con chicharrón','Botanas',3.5,'[]',20),
 ('Sopa azteca','Botanas',5.5,'[]',21),
 ('1/2 sopa azteca','Botanas',3.5,'[]',22),
 ('Nachos especiales','Botanas',12,'["Pollo","Res","Al pastor","Cochinita","Chorizo","Vegetariana"]',23),
 ('Choriqueso','Botanas',4.75,'[]',24),
 ('Porción de nachos con guacamole','Botanas',2,'[]',25),
 ('Esquite normal','Botanas',3.75,'[]',26),
 ('Esquite al pastor','Botanas',5,'[]',27),
 ('Tostadas','Garnachas',9,'["Pollo","Res","Al pastor","Cochinita","Chorizo","Vegetariana"]',30),
 ('Quesadilla','Garnachas',5.5,'["Pollo","Res","Al pastor","Cochinita","Chorizo","Vegetariana"]',31),
 ('Flautas','Garnachas',9,'["Pollo","Res"]',32),
 ('Gringas','Garnachas',5.5,'[]',33),
 ('Costras','Garnachas',6.5,'["Pollo","Res","Al pastor","Cochinita","Chorizo","Vegetariana"]',34),
 ('Quesadilla simple','Garnachas',3.99,'[]',35),
 ('Pozole rojo','Platos fuertes',9.5,'[]',40),
 ('Chilaquiles','Platos fuertes',10,'["Pollo","Res","Al pastor","Cochinita","Chorizo","Vegetariana"]',41),
 ('Burrito (500 g)','Platos fuertes',9.75,'["Pollo","Res","Al pastor","Cochinita","Chorizo","Vegetariana"]',42),
 ('Alambre','Platos fuertes',12,'["Pollo","Res","Al pastor","Cochinita","Chorizo","Vegetariana"]',43),
 ('Enchiladas','Platos fuertes',10,'["Verdes","Rojas"]',44),
 ('Enmolada','Platos fuertes',12,'["Pollo","Al pastor"]',45),
 ('Michelada','Chelas y micheladas',5.75,'[]',50),
 ('Chelada','Chelas y micheladas',5.75,'[]',51),
 ('Licuachela','Chelas y micheladas',15,'[]',52),
 ('Modelo','Chelas y micheladas',6,'[]',53),
 ('Corona','Chelas y micheladas',4.5,'[]',54),
 ('Club','Chelas y micheladas',3.25,'[]',55),
 ('Agua de horchata','Bebidas',2.5,'[]',60),
 ('Agua de jamaica','Bebidas',2.5,'[]',61),
 ('Agua de tamarindo','Bebidas',2.5,'[]',62),
 ('Limonada','Bebidas',2.5,'[]',63),
 ('Limonada imperial','Bebidas',2.75,'[]',64),
 ('Refresco','Bebidas',1.5,'[]',65),
 ('Fuze Tea','Bebidas',1.5,'[]',66),
 ('Agua con gas','Bebidas',1.75,'[]',67),
 ('Agua sin gas','Bebidas',1.25,'[]',68),
 ('Guacamole','Extras',1,'[]',70),
 ('Frijol refrito','Extras',1,'[]',71),
 ('Jalapeños encurtidos','Extras',1,'[]',72),
 ('Orden de 3 tortillas','Extras',1,'[]',73)
) v(nombre, categoria, precio, opciones, orden)
where not exists (select 1 from public.productos);

-- Insumos de ejemplo: las bebidas embotelladas, que salen 1 a 1.
-- Ponles el stock real con "Ajustar" o "Compra" en el sistema.
insert into public.insumos (nombre, unidad, minimo) values
 ('Cerveza Modelo','u',24), ('Cerveza Corona','u',24), ('Cerveza Club','u',24),
 ('Refresco','u',24), ('Fuze Tea','u',12), ('Agua con gas','u',12), ('Agua sin gas','u',12)
on conflict (nombre) do nothing;
insert into public.recetas (producto_id, insumo_id, cantidad)
  select p.id, i.id, 1 from (values ('Modelo','Cerveza Modelo'),('Corona','Cerveza Corona'),('Club','Cerveza Club'),
    ('Refresco','Refresco'),('Fuze Tea','Fuze Tea'),('Agua con gas','Agua con gas'),('Agua sin gas','Agua sin gas')) m(pn, iname)
  join public.productos p on p.nombre = m.pn join public.insumos i on i.nombre = m.iname
on conflict do nothing;

-- Listo. Abre https://taqueria-pico-de-gallo.vercel.app/sistema/ con el usuario de la cocina.
--
-- RECOMENDADO para que la cocina NO vea ganancias, sueldos ni gastos:
--  1) Authentication > Users > Add user: crea TU usuario (tu correo y una clave).
--  2) Corre esto cambiando los dos correos:
--     insert into public.personal (email, rol) values ('tu-correo@gmail.com', 'admin') on conflict (email) do update set rol = 'admin';
--     update public.personal set rol = 'cajero' where email = 'correo-de-la-cocina@ejemplo.com';
--  Así la cuenta de la cocina solo puede tomar comandas, cobrar e inventario.
