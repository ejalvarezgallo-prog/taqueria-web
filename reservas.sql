-- ============================================================
-- RESERVAS · El Pico de Gallo
--
-- Agrega la tabla "reservas": la página web guarda ahí cada reserva de mesa
-- y el sistema (/sistema/ > Reservas) las muestra.
-- El aviso al local es el WhatsApp que el mismo cliente manda desde la página
-- (sin bots). Este archivo también quita los avisos automáticos de la prueba anterior.
--
-- Cómo correrlo: Supabase > SQL Editor > New query > pegar TODO > Run.
-- Se puede correr varias veces sin dañar nada. Necesita que ya hayas corrido sistema.sql.
-- IMPORTANTE: después de este archivo corre siempre puesta-a-punto.sql.
-- ============================================================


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



-- ---------- 2. Quitar los avisos automáticos (CallMeBot) de la versión anterior ----------
drop trigger if exists aviso_pedido on public.pedidos;
drop trigger if exists aviso_reserva on public.reservas;
drop function if exists public.aviso_pedido();
drop function if exists public.aviso_reserva();
drop function if exists public.probar_aviso();
drop function if exists public.avisar_whatsapp(text, text);
drop table if exists public.avisos;

-- ---------- 3. Cada reserva ocupa la mesa 2 horas ----------
-- Si la mesa ya tiene una reserva (por confirmar, confirmada o ya llegaron) que empieza
-- a menos de 2 horas de la nueva, no se puede reservar. "Mesa que esté libre" no bloquea.
create or replace function public.reserva_choca() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hora time; otra text;
begin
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
drop trigger if exists reserva_choca on public.reservas;
create trigger reserva_choca before insert or update of fecha, hora, mesa, estado on public.reservas
  for each row execute function public.reserva_choca();

-- Para la página: a qué horas ya está reservada cada mesa ese día (sin datos de los clientes).
create or replace function public.horas_ocupadas(p_fecha date)
returns table (mesa text, hora text)
language sql stable security definer set search_path = public as $$
  select r.mesa, r.hora from public.reservas r
   where r.fecha = p_fecha and r.estado in ('pendiente','confirmada','llego')
     and r.mesa not in ('', 'Mesa que esté libre')
   order by r.mesa, r.hora;
$$;
grant execute on function public.horas_ocupadas(date) to anon, authenticated;

-- Listo. Abre el sistema > Reservas.
