-- ============================================================
-- PAGOS (Payphone) · El Pico de Gallo
-- Supabase > SQL Editor > New query > pegar > Run
-- ============================================================

-- ---------- PASO 1: se puede correr YA, no cambia nada para los clientes ----------
-- Nuevos estados: 'por_pagar' (esperando el pago, la cocina NO lo ve) y 'cancelado' (no se pagó).
alter table public.pedidos drop constraint if exists pedidos_estado_check;
alter table public.pedidos add constraint pedidos_estado_check
  check (estado in ('por_pagar','nuevo','preparando','listo','entregado','cancelado'));

-- De dónde vino el pedido y el comprobante del pago.
alter table public.pedidos add column if not exists origen  text not null default '' check (char_length(origen) <= 10);   -- 'menu' o 'app'
alter table public.pedidos add column if not exists pago    text not null default '' check (char_length(pago) <= 120);    -- ej. 'Pagado con Payphone · Visa · XX17 · aut W123'
alter table public.pedidos add column if not exists pago_id text not null default '' check (char_length(pago_id) <= 40);  -- número de transacción Payphone


-- ---------- PASO 2: correr SOLO después de hacer un pago de prueba que sí llegó a la cocina ----------
-- Cierra la puerta: desde aquí, ningún navegador puede meter pedidos directo a la cocina.
-- Solo el servidor (después de confirmar el pago con Payphone) puede crearlos.
--
-- drop policy if exists "clientes crean pedidos" on public.pedidos;
-- revoke insert on public.pedidos from anon;
--
-- (Para correrlo, borra los dos guiones "--" al inicio de esas 2 líneas.)


-- ---------- Limpieza (opcional, cuando quieras) ----------
-- Borra los intentos de pago que nunca se completaron, de más de 1 día:
-- delete from public.pedidos where estado in ('por_pagar','cancelado') and creado < now() - interval '1 day';
