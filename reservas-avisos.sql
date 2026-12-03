-- ============================================================
-- RESERVAS + AVISOS POR WHATSAPP · El Pico de Gallo
--
-- Qué agrega:
--  1) La tabla "reservas": la página web guarda ahí cada reserva de mesa
--     y el sistema (/sistema/ > Reservas) las muestra.
--  2) Un aviso a tu WhatsApp cada vez que entra un pedido de la web/app/menú QR
--     o una reserva (con CallMeBot, gratis).
--
-- Cómo correrlo: Supabase > SQL Editor > New query > pegar TODO > Run.
-- Se puede correr varias veces sin dañar nada. Necesita que ya hayas corrido sistema.sql.
-- Los números y las claves de CallMeBot (uno o varios celulares) se ponen después en el sistema
-- (pestaña Reservas > Avisos por WhatsApp). Mientras no los pongas, no se envía nada.
-- ============================================================

create extension if not exists pg_net;


-- ---------- 1. Reservas ----------
create table if not exists public.reservas (
  id       uuid primary key default gen_random_uuid(),
  creado   timestamptz not null default now(),
  nombre   text not null check (char_length(nombre) between 1 and 60),
  telefono text not null check (char_length(telefono) between 6 and 20),
  personas int  not null default 2 check (personas between 1 and 40),
  fecha    date not null,
  hora     text not null check (char_length(hora) between 1 and 10),
  mesa     text not null default '' check (char_length(mesa) <= 30),
  ocasion  text not null default '' check (char_length(ocasion) <= 30),
  nota     text not null default '' check (char_length(nota) <= 200),
  estado   text not null default 'pendiente' check (estado in ('pendiente','confirmada','llego','cancelada')),
  origen   text not null default 'web' check (origen in ('web','local')),
  usuario  text not null default ''
);
create index if not exists reservas_fecha_idx on public.reservas (fecha, hora);

alter table public.reservas enable row level security;
revoke all on public.reservas from anon;
grant insert on public.reservas to anon;              -- los clientes solo pueden CREAR (no ven las de otros)
grant select, insert, update, delete on public.reservas to authenticated;

drop policy if exists "clientes reservan" on public.reservas;
create policy "clientes reservan" on public.reservas for insert to anon
  with check (estado = 'pendiente' and origen = 'web' and usuario = ''
              and fecha between current_date - 1 and current_date + 120);
drop policy if exists "personal lee" on public.reservas;
create policy "personal lee" on public.reservas for select to authenticated using (public.es_personal());
drop policy if exists "personal agrega" on public.reservas;
create policy "personal agrega" on public.reservas for insert to authenticated
  with check (public.es_personal() and fecha >= current_date - 1);
drop policy if exists "personal edita" on public.reservas;
create policy "personal edita" on public.reservas for update to authenticated
  using (public.es_personal()) with check (public.es_personal());
drop policy if exists "admin borra" on public.reservas;
create policy "admin borra" on public.reservas for delete to authenticated using (public.es_admin());

do $$ begin
  alter publication supabase_realtime add table public.reservas;
exception when duplicate_object then null; end $$;



-- ---------- 2. Configuración del aviso (solo el dueño la ve) ----------
create table if not exists public.avisos (
  id       int primary key default 1 check (id = 1),
  telefono text not null default '',     -- tu WhatsApp con código de país, ej. +593987866094
  apikey   text not null default '',     -- la clave que te manda CallMeBot
  pedidos  boolean not null default true,
  reservas boolean not null default true,
  activo   boolean not null default true
);
-- Varios celulares: cada uno activa CallMeBot y se agrega a esta lista [{nombre, telefono, apikey}].
alter table public.avisos add column if not exists destinos jsonb not null default '[]';
insert into public.avisos (id) values (1) on conflict (id) do nothing;
alter table public.avisos enable row level security;
revoke all on public.avisos from anon;
grant select, update on public.avisos to authenticated;
drop policy if exists "solo admin" on public.avisos;
create policy "solo admin" on public.avisos for all to authenticated
  using (public.es_admin()) with check (public.es_admin());


-- ---------- 3. Enviar el aviso ----------
-- Nunca frena un pedido ni una reserva: si el aviso falla, el pedido entra igual.
create or replace function public.avisar_whatsapp(p_texto text, p_tipo text default '') returns boolean
language plpgsql security definer set search_path = public as $$
declare a public.avisos; d jsonb; n int := 0;
begin
  select * into a from public.avisos where id = 1;
  if not found or not a.activo then return false; end if;
  if p_tipo = 'pedido' and not a.pedidos then return false; end if;
  if p_tipo = 'reserva' and not a.reservas then return false; end if;
  for d in
    select value from jsonb_array_elements(case when jsonb_typeof(a.destinos) = 'array' then a.destinos else '[]' end)
    union all
    select jsonb_build_object('telefono', a.telefono, 'apikey', a.apikey) where a.telefono <> '' and a.apikey <> ''
  loop
    if coalesce(d ->> 'telefono', '') = '' or coalesce(d ->> 'apikey', '') = '' then continue; end if;
    begin
      perform net.http_get(
        url := 'https://api.callmebot.com/whatsapp.php',
        params := jsonb_build_object('phone', d ->> 'telefono', 'apikey', d ->> 'apikey', 'text', left(p_texto, 1200)),
        timeout_milliseconds := 10000);
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n > 0;
exception when others then
  return false;
end $$;
revoke all on function public.avisar_whatsapp(text, text) from public, anon, authenticated;

-- Botón "Enviar prueba" del sistema (solo el dueño).
create or replace function public.probar_aviso() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'sin permiso'; end if;
  return public.avisar_whatsapp('✅ Prueba del sistema El Pico de Gallo: los avisos de pedidos y reservas llegarán aquí.');
end $$;
grant execute on function public.probar_aviso() to authenticated;

-- Pedido nuevo (web, app o menú QR; los que toma la caja en el local no avisan).
-- Con Payphone avisa cuando el pago se confirma (por_pagar -> nuevo).
create or replace function public.aviso_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  j jsonb := to_jsonb(new);
  v_tipo text := coalesce(nullif(j ->> 'tipo', ''), 'mesa');
  v_origen text := coalesce(j ->> 'origen', '');
  t text; it jsonb;
begin
  if new.estado <> 'nuevo' then return new; end if;
  if tg_op = 'UPDATE' and old.estado is not distinct from new.estado then return new; end if;
  if v_origen = 'local' then return new; end if;
  t := '🌮 *Pedido nuevo*' || case when v_origen = 'web' then ' (página web)' when v_origen = 'app' then ' (app)' when v_origen in ('', 'menu') and v_tipo = 'mesa' then ' (menú QR)' else '' end || E'\n'
    || case v_tipo when 'llevar' then '🛍 Para llevar' when 'domicilio' then '🛵 A domicilio' else '🍽 Mesa ' || coalesce(j ->> 'mesa', '?') end
    || case when coalesce(j ->> 'hora', '') <> '' and v_tipo <> 'mesa' then ' · ' || (j ->> 'hora') else '' end || E'\n';
  if coalesce(j ->> 'nombre', '') <> '' then t := t || '👤 ' || (j ->> 'nombre') || E'\n'; end if;
  if coalesce(j ->> 'telefono', '') <> '' then t := t || '📞 ' || (j ->> 'telefono') || E'\n'; end if;
  if coalesce(j ->> 'direccion', '') <> '' then t := t || '📍 ' || (j ->> 'direccion') || E'\n'; end if;
  for it in select value from jsonb_array_elements(case when jsonb_typeof(j -> 'items') = 'array' then j -> 'items' else '[]' end) loop
    t := t || '• ' || coalesce(it ->> 'q', '1') || '× ' || coalesce(it ->> 'n', '')
      || case when coalesce(it ->> 'o', '') <> '' then ' (' || (it ->> 'o') || ')' else '' end
      || case when coalesce(it ->> 'nt', '') <> '' then ' – ' || (it ->> 'nt') else '' end || E'\n';
  end loop;
  t := t || '💵 Total: $' || to_char(coalesce((j ->> 'total')::numeric, 0), 'FM999990.00')
    || case when coalesce(j ->> 'pago', '') <> '' then ' (pagado)' else '' end;
  perform public.avisar_whatsapp(t, 'pedido');
  return new;
exception when others then
  return new;
end $$;
drop trigger if exists aviso_pedido on public.pedidos;
create trigger aviso_pedido after insert or update of estado on public.pedidos
  for each row execute function public.aviso_pedido();

-- Reserva nueva desde la página web.
create or replace function public.aviso_reserva() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.origen <> 'web' then return new; end if;
  perform public.avisar_whatsapp(
    '📅 *Reserva nueva*' || E'\n'
    || '👤 ' || new.nombre || ' · ' || new.personas || case when new.personas = 1 then ' persona' else ' personas' end || E'\n'
    || '🗓 ' || to_char(new.fecha, 'DD/MM/YYYY') || ' a las ' || new.hora || E'\n'
    || case when new.mesa <> '' then '🪑 ' || new.mesa || E'\n' else '' end
    || case when new.ocasion <> '' then '🎉 ' || new.ocasion || E'\n' else '' end
    || case when new.nota <> '' then '📝 ' || new.nota || E'\n' else '' end
    || '📞 ' || new.telefono || E'\n'
    || 'Confírmala en el sistema > Reservas.', 'reserva');
  return new;
exception when others then
  return new;
end $$;
drop trigger if exists aviso_reserva on public.reservas;
create trigger aviso_reserva after insert on public.reservas
  for each row execute function public.aviso_reserva();

-- Listo. Ahora abre el sistema > Reservas > "Avisos por WhatsApp" y pon tu número y la clave de CallMeBot.
