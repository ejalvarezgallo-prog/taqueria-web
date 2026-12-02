// Capa de datos del sistema. Dos versiones con las mismas funciones:
//  - Supabase (la real, con las tablas de sistema.sql)
//  - Prueba (todo en este navegador, para probar sin tocar nada real)
(function () {
"use strict";

const hoy0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const r2 = n => Math.round((+n || 0) * 100) / 100;
const totalItems = items => r2(items.reduce((s, it) => s + (+it.p || 0) * (+it.q || 1), 0));

// ============================================================
//  SUPABASE
// ============================================================
function Supa(sb) {
  let email = "", rol = "";
  const ok = ({ data, error }) => { if (error) throw error; return data; };

  async function todo(q) { // pagina de 1000 en 1000
    const out = [];
    for (let i = 0; ; i += 1000) {
      const rows = ok(await q().range(i, i + 999));
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }

  return {
    demo: false,
    async sesion() { const { data } = await sb.auth.getSession(); return data.session; },
    async entrar(e, p) { const { error } = await sb.auth.signInWithPassword({ email: e, password: p }); if (error) throw error; },
    async salir() { await sb.auth.signOut(); },
    async yo() {
      const s = await this.sesion();
      email = (s && s.user && s.user.email || "").toLowerCase();
      const { data, error } = await sb.from("personal").select("email,nombre,rol").eq("email", email).maybeSingle();
      if (error) { const e = new Error("sin_tablas"); e.raw = error; throw e; }
      if (!data) throw new Error("sin_permiso");
      rol = data.rol;
      return { email, nombre: data.nombre, rol };
    },

    // ---- menú ----
    async productos() { return ok(await sb.from("productos").select("*").order("orden").order("nombre")); },
    async guardarProducto(p) {
      const f = { nombre: p.nombre, categoria: p.categoria, precio: p.precio, opciones: p.opciones, activo: p.activo, orden: p.orden || 0 };
      return p.id ? ok(await sb.from("productos").update(f).eq("id", p.id).select().single())
                  : ok(await sb.from("productos").insert(f).select().single());
    },
    async borrarProducto(id) { ok(await sb.from("productos").delete().eq("id", id)); },

    // ---- inventario ----
    async insumos() { return ok(await sb.from("insumos").select("*").order("nombre")); },
    async guardarInsumo(i) {
      const f = { nombre: i.nombre, unidad: i.unidad, minimo: i.minimo, costo: i.costo, proveedor: i.proveedor || "", activo: i.activo !== false };
      return i.id ? ok(await sb.from("insumos").update(f).eq("id", i.id).select().single())
                  : ok(await sb.from("insumos").insert(f).select().single());
    },
    async borrarInsumo(id) { ok(await sb.from("insumos").delete().eq("id", id)); },
    async recetas() { return ok(await sb.from("recetas").select("*")); },
    async guardarReceta(productoId, filas) {
      ok(await sb.from("recetas").delete().eq("producto_id", productoId));
      if (filas.length) ok(await sb.from("recetas").insert(filas.map(f => ({ producto_id: productoId, opcion: f.opcion || "", insumo_id: f.insumo_id, cantidad: f.cantidad }))));
    },
    async movimiento(m) {
      ok(await sb.from("movimientos").insert({ insumo_id: m.insumo_id, tipo: m.tipo, cantidad: m.cantidad, costo_unit: m.costo_unit || 0, nota: m.nota || "", usuario: email }));
    },
    async movimientos(insumoId) {
      let q = sb.from("movimientos").select("*").order("creado", { ascending: false }).limit(100);
      if (insumoId) q = q.eq("insumo_id", insumoId);
      return ok(await q);
    },

    // ---- ventas ----
    async porCobrar() { return ok(await sb.from("ventas").select("*").eq("pagado", false).eq("anulada", false).order("creado")); },
    async ventasDesde(d) { return ok(await sb.from("ventas").select("*").gte("creado", d.toISOString()).order("creado", { ascending: false }).limit(300)); },
    async ventasRango(a, b) { return todo(() => sb.from("ventas").select("*").gte("creado", a.toISOString()).lt("creado", b.toISOString()).order("creado")); },
    async crearPedido(tipo, mesa, nombre, items) {
      return ok(await sb.rpc("crear_pedido_local", { p_tipo: tipo, p_mesa: mesa, p_nombre: nombre, p_items: items }));
    },
    async cobrar(id, c) {
      const caja = await this.cajaAbierta();
      if (!caja) throw new Error("sin_caja");
      const rows = ok(await sb.from("ventas").update({
        metodo: c.metodo, recibido: c.recibido ?? null, cliente: c.cliente || {}, pagado: true,
        pagado_en: new Date().toISOString(), caja_id: caja.id, usuario: email
      }).eq("id", id).eq("pagado", false).select());
      if (!rows.length) throw new Error("ya_cobrada");
      return rows[0];
    },
    async anular(id, motivo) { ok(await sb.rpc("anular_venta", { vid: id, p_motivo: motivo })); },

    // ---- caja ----
    async cajaAbierta() { return ok(await sb.from("cajas").select("*").is("cerrada", null).maybeSingle()); },
    async abrirCaja(fondo) {
      const c = ok(await sb.from("cajas").insert({ fondo, abrio: email }).select().single());
      // pagos en línea que llegaron sin caja abierta
      await sb.from("ventas").update({ caja_id: c.id }).is("caja_id", null).eq("pagado", true).gte("creado", hoy0().toISOString());
      return c;
    },
    async cajaDetalle(id) {
      const [ventas, movs] = await Promise.all([
        todo(() => sb.from("ventas").select("*").eq("caja_id", id).eq("pagado", true).order("pagado_en")),
        ok(await sb.from("caja_movs").select("*").eq("caja_id", id).order("creado"))
      ]);
      return { ventas, movs };
    },
    async cajaMov(cajaId, tipo, monto, concepto) { ok(await sb.from("caja_movs").insert({ caja_id: cajaId, tipo, monto, concepto, usuario: email })); },
    async cerrarCaja(id, esperado, contado, notas) {
      const rows = ok(await sb.from("cajas").update({ cerrada: new Date().toISOString(), esperado, contado, notas, cerro: email }).eq("id", id).is("cerrada", null).select());
      if (!rows.length) throw new Error("ya_cerrada");
    },
    async cajas() { return ok(await sb.from("cajas").select("*").order("abierta", { ascending: false }).limit(30)); },

    // ---- en vivo ----
    alCambiar(cb) {
      let t; const go = () => { clearTimeout(t); t = setTimeout(cb, 250); };
      sb.channel("sistema")
        .on("postgres_changes", { event: "*", schema: "public", table: "pedidos" }, go)
        .on("postgres_changes", { event: "*", schema: "public", table: "ventas" }, go)
        .subscribe();
      setInterval(cb, 20000);
    }
  };
}

// ============================================================
//  PRUEBA (localStorage)
// ============================================================
const SAB = ["Al pastor","Cochinita","Tinga de res","Tinga de pollo","Chicharrón","Bistec","Campechano","Chorizo","Tripa","Vegetariana"];
const PROT = ["Pollo","Res","Al pastor","Cochinita","Chorizo","Vegetariana"];
const MENU = [
 ["Especialidades",[["Tacos de birria",10],["Bandeja completa",25],["Tacos de picaña",10],["Tacos gobernador",10]]],
 ["Tacos",[["Orden de 5 tacos",8,SAB],["Orden de 3 tacos",5.25,SAB]]],
 ["Botanas",[["Molcajete de guacamole con chicharrón",3.5],["Sopa azteca",5.5],["1/2 sopa azteca",3.5],["Nachos especiales",12,PROT],["Choriqueso",4.75],["Porción de nachos con guacamole",2],["Esquite normal",3.75],["Esquite al pastor",5]]],
 ["Garnachas",[["Tostadas",9,PROT],["Quesadilla",5.5,PROT],["Flautas",9,["Pollo","Res"]],["Gringas",5.5],["Costras",6.5,PROT],["Quesadilla simple",3.99]]],
 ["Platos fuertes",[["Pozole rojo",9.5],["Chilaquiles",10,PROT],["Burrito (500 g)",9.75,PROT],["Alambre",12,PROT],["Enchiladas",10,["Verdes","Rojas"]],["Enmolada",12,["Pollo","Al pastor"]]]],
 ["Chelas y micheladas",[["Michelada",5.75],["Chelada",5.75],["Licuachela",15],["Modelo",6],["Corona",4.5],["Club",3.25]]],
 ["Bebidas",[["Agua de horchata",2.5],["Agua de jamaica",2.5],["Agua de tamarindo",2.5],["Limonada",2.5],["Limonada imperial",2.75],["Refresco",1.5],["Fuze Tea",1.5],["Agua con gas",1.75],["Agua sin gas",1.25]]],
 ["Extras",[["Guacamole",1],["Frijol refrito",1],["Jalapeños encurtidos",1],["Orden de 3 tortillas",1]]]
];

function semilla() {
  const s = { seq: 1, productos: [], insumos: [], recetas: [], movimientos: [], cajas: [], caja_movs: [], ventas: [] };
  const id = () => s.seq++;
  let orden = 0;
  MENU.forEach(([cat, ps]) => ps.forEach(([n, p, o]) => s.productos.push({ id: id(), nombre: n, categoria: cat, precio: p, opciones: o || [], activo: true, orden: orden++ })));
  const ins = [["Cerveza Corona","u",48,24,1.1],["Cerveza Modelo","u",30,24,1.6],["Cerveza Club","u",40,24,0.85],["Refresco","u",36,24,0.45],
    ["Tortilla de maíz","u",400,200,0.04],["Tortilla de harina","u",90,60,0.15],["Carne al pastor","kg",6,4,7.5],["Pollo deshebrado","kg",4,3,5.2],
    ["Carne de res","kg",2.5,3,9],["Queso mozzarella","kg",3,2,6.8],["Aguacate","u",25,20,0.4],["Birria (porción)","u",18,10,2.1]];
  ins.forEach(([n, u, st, mi, c]) => s.insumos.push({ id: id(), nombre: n, unidad: u, stock: st, minimo: mi, costo: c, proveedor: "", activo: true }));
  const P = n => s.productos.find(x => x.nombre === n).id, I = n => s.insumos.find(x => x.nombre === n).id;
  [["Corona","","Cerveza Corona",1],["Modelo","","Cerveza Modelo",1],["Club","","Cerveza Club",1],["Refresco","","Refresco",1],
   ["Orden de 5 tacos","","Tortilla de maíz",10],["Orden de 5 tacos","Al pastor","Carne al pastor",0.15],["Orden de 3 tacos","","Tortilla de maíz",6],["Orden de 3 tacos","Al pastor","Carne al pastor",0.09],
   ["Quesadilla","","Tortilla de harina",1],["Quesadilla","","Queso mozzarella",0.08],["Quesadilla","Pollo","Pollo deshebrado",0.08],["Quesadilla","Res","Carne de res",0.08],
   ["Tacos de birria","","Birria (porción)",1],["Tacos de birria","","Tortilla de maíz",4],["Gringas","","Tortilla de harina",1],["Gringas","","Carne al pastor",0.1],["Gringas","","Queso mozzarella",0.06]
  ].forEach(([p, o, i, c]) => s.recetas.push({ id: id(), producto_id: P(p), opcion: o, insumo_id: I(i), cantidad: c }));
  // ventas de los últimos 14 días para que los reportes tengan algo
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const prods = s.productos;
  for (let d = 14; d >= 1; d--) {
    const caja = { id: id(), abierta: null, cerrada: null, fondo: 20, esperado: 0, contado: 0, notas: "", abrio: "demo", cerro: "demo" };
    const dia = new Date(); dia.setDate(dia.getDate() - d); dia.setHours(12, 0, 0, 0);
    caja.abierta = dia.toISOString();
    let efectivo = 0;
    const n = 18 + Math.floor(Math.random() * 20);
    for (let k = 0; k < n; k++) {
      const t = new Date(dia.getTime() + Math.random() * 10 * 3600e3);
      const items = [];
      for (let j = 0; j < 1 + Math.floor(Math.random() * 3); j++) { const p = pick(prods); items.push({ n: p.nombre, o: p.opciones.length ? pick(p.opciones) : "", nt: "", q: 1 + Math.floor(Math.random() * 2), p: p.precio }); }
      const origen = pick(["local","local","menu","menu","app"]);
      const metodo = origen === "app" ? "payphone" : pick(["efectivo","efectivo","tarjeta","transferencia"]);
      const total = totalItems(items);
      if (metodo === "efectivo") efectivo += total;
      s.ventas.push({ id: "demo-" + id(), creado: t.toISOString(), origen, tipo: origen === "app" ? pick(["llevar","domicilio"]) : origen === "local" ? pick(["mesa","llevar"]) : "mesa",
        mesa: String(1 + Math.floor(Math.random() * 12)), nombre: "", items, total, estado: "entregado", metodo, pagado: true, pagado_en: t.toISOString(),
        recibido: null, caja_id: caja.id, cliente: {}, anulada: Math.random() < 0.02, motivo: "", inventario: true, usuario: "demo" });
    }
    caja.cerrada = new Date(dia.getTime() + 11 * 3600e3).toISOString();
    caja.esperado = r2(20 + efectivo); caja.contado = r2(caja.esperado + pick([0, 0, 0, -1.5, 0.25]));
    s.cajas.push(caja);
  }
  return s;
}

function Demo() {
  const KEY = "pico-sistema-demo";
  let s;
  try { s = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
  if (!s || !s.productos) { s = semilla(); try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }
  const subs = [];
  let ult = "";
  const save = () => { try { ult = JSON.stringify(s); localStorage.setItem(KEY, ult); } catch (e) {} subs.forEach(f => setTimeout(f, 50)); };
  const id = () => s.seq++;
  const cp = x => JSON.parse(JSON.stringify(x));
  const now = () => new Date().toISOString();

  function mov(m) {
    s.movimientos.push({ id: id(), creado: now(), costo_unit: 0, nota: "", venta_id: null, usuario: "demo", ...m });
    const i = s.insumos.find(x => x.id === m.insumo_id);
    if (i) { i.stock = Math.round((i.stock + m.cantidad) * 1000) / 1000; if (m.tipo === "compra" && m.costo_unit > 0) i.costo = m.costo_unit; }
  }
  function descontar(v) {
    if (v.inventario || v.anulada) return;
    v.items.forEach(it => {
      const p = s.productos.find(x => x.nombre.toLowerCase() === String(it.n).toLowerCase()); if (!p) return;
      s.recetas.filter(r => r.producto_id === p.id && (!r.opcion || r.opcion.toLowerCase() === String(it.o || "").toLowerCase()))
        .forEach(r => mov({ insumo_id: r.insumo_id, tipo: "venta", cantidad: -(r.cantidad * (it.q || 1)), venta_id: v.id, nota: it.n }));
    });
    v.inventario = true;
  }
  function devolver(v) {
    if (!v.inventario) return;
    const net = {};
    s.movimientos.filter(m => m.venta_id === v.id).forEach(m => net[m.insumo_id] = (net[m.insumo_id] || 0) + m.cantidad);
    Object.entries(net).forEach(([k, c]) => { if (c) mov({ insumo_id: +k, tipo: "devolucion", cantidad: -c, venta_id: v.id, nota: "Venta anulada" }); });
    v.inventario = false;
  }
  const abierta = () => s.cajas.find(c => !c.cerrada) || null;
  function nueva(origen, tipo, mesa, nombre, items, pagado) {
    const caja = abierta();
    const v = { id: "demo-" + id(), creado: now(), origen, tipo, mesa: tipo === "mesa" ? mesa : tipo.toUpperCase(), nombre, items, total: totalItems(items),
      estado: "nuevo", metodo: pagado ? "payphone" : "", pagado: !!pagado, pagado_en: pagado ? now() : null, recibido: null,
      caja_id: pagado && caja ? caja.id : null, cliente: {}, anulada: false, motivo: "", inventario: false, usuario: "" };
    s.ventas.push(v); descontar(v); return v;
  }
  // la cocina de prueba (/cocina/?demo, otra pestaña) cambia los estados: recargar
  try { ult = localStorage.getItem(KEY) || ""; } catch (e) {}
  const revisar = () => {
    let r = ""; try { r = localStorage.getItem(KEY) || ""; } catch (e) { return; }
    if (!r || r === ult) return; ult = r;
    try { const n = JSON.parse(r); if (n && n.productos) { s = n; subs.forEach(f => setTimeout(f, 50)); } } catch (x) {}
  };
  addEventListener("storage", e => { if (e.key === KEY) revisar(); });
  setInterval(revisar, 1500); // respaldo por si el navegador no avisa entre pestañas
  addEventListener("focus", revisar);

  return {
    demo: true,
    async sesion() { return { user: { email: "prueba@pico" } }; },
    async entrar() {}, async salir() {},
    async yo() { return { email: "prueba@pico", nombre: "Modo prueba", rol: "admin" }; },
    reiniciar() { s = semilla(); save(); },
    simularWeb() {
      const pick = a => a[Math.floor(Math.random() * a.length)];
      const items = [];
      for (let j = 0; j < 1 + Math.floor(Math.random() * 3); j++) { const p = pick(s.productos); items.push({ n: p.nombre, o: p.opciones.length ? pick(p.opciones) : "", nt: pick(["", "", "sin cebolla", "salsa aparte"]), q: 1 + Math.floor(Math.random() * 2), p: p.precio }); }
      const app = Math.random() < 0.4;
      nueva(app ? "app" : "menu", app ? pick(["llevar","domicilio"]) : "mesa", String(1 + Math.floor(Math.random() * 12)), app ? pick(["Andrea","Luis","Majo","Carlos"]) : "", items, app);
      save();
    },

    async productos() { return cp(s.productos).sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre)); },
    async guardarProducto(p) {
      if (s.productos.some(x => x.nombre.toLowerCase() === p.nombre.toLowerCase() && x.id !== p.id)) throw new Error("Ya existe un plato con ese nombre");
      if (p.id) Object.assign(s.productos.find(x => x.id === p.id), p); else s.productos.push({ ...p, id: id() });
      save();
    },
    async borrarProducto(pid) { s.productos = s.productos.filter(x => x.id !== pid); s.recetas = s.recetas.filter(r => r.producto_id !== pid); save(); },
    async insumos() { return cp(s.insumos).sort((a, b) => a.nombre.localeCompare(b.nombre)); },
    async guardarInsumo(i) {
      if (s.insumos.some(x => x.nombre.toLowerCase() === i.nombre.toLowerCase() && x.id !== i.id)) throw new Error("Ya existe un insumo con ese nombre");
      if (i.id) { const x = s.insumos.find(y => y.id === i.id); Object.assign(x, { nombre: i.nombre, unidad: i.unidad, minimo: i.minimo, costo: i.costo, proveedor: i.proveedor || "" }); }
      else s.insumos.push({ id: id(), stock: 0, activo: true, ...i });
      save();
    },
    async borrarInsumo(iid) { s.insumos = s.insumos.filter(x => x.id !== iid); s.recetas = s.recetas.filter(r => r.insumo_id !== iid); save(); },
    async recetas() { return cp(s.recetas); },
    async guardarReceta(pid, filas) { s.recetas = s.recetas.filter(r => r.producto_id !== pid).concat(filas.map(f => ({ id: id(), producto_id: pid, opcion: f.opcion || "", insumo_id: f.insumo_id, cantidad: f.cantidad }))); save(); },
    async movimiento(m) { mov(m); save(); },
    async movimientos(iid) { return cp(s.movimientos.filter(m => !iid || m.insumo_id === iid).reverse().slice(0, 100)); },

    async porCobrar() { return cp(s.ventas.filter(v => !v.pagado && !v.anulada)); },
    async ventasDesde(d) { return cp(s.ventas.filter(v => new Date(v.creado) >= d).reverse().slice(0, 300)); },
    async ventasRango(a, b) { return cp(s.ventas.filter(v => { const t = new Date(v.creado); return t >= a && t < b; })); },
    async crearPedido(tipo, mesa, nombre, items) {
      const it = items.map(x => { const p = s.productos.find(y => y.nombre === x.n); return { n: x.n, o: x.o || "", nt: x.nt || "", q: x.q, p: p ? p.precio : x.p }; });
      const v = nueva("local", tipo, mesa, nombre, it, false); v.usuario = "prueba@pico"; save(); return v.id;
    },
    async cobrar(vid, c) {
      const caja = abierta(); if (!caja) throw new Error("sin_caja");
      const v = s.ventas.find(x => x.id === vid); if (!v || v.pagado) throw new Error("ya_cobrada");
      Object.assign(v, { metodo: c.metodo, recibido: c.recibido ?? null, cliente: c.cliente || {}, pagado: true, pagado_en: now(), caja_id: caja.id, usuario: "prueba@pico" });
      save(); return cp(v);
    },
    async anular(vid, motivo) { const v = s.ventas.find(x => x.id === vid); if (!v) return; v.anulada = true; v.motivo = motivo || "Anulada"; v.estado = "cancelado"; devolver(v); save(); },

    async cajaAbierta() { return cp(abierta()); },
    async abrirCaja(fondo) {
      if (abierta()) throw new Error("Ya hay una caja abierta");
      const c = { id: id(), abierta: now(), cerrada: null, fondo, esperado: null, contado: null, notas: "", abrio: "prueba@pico", cerro: "" };
      s.cajas.push(c); const h = hoy0();
      s.ventas.forEach(v => { if (v.pagado && v.caja_id == null && new Date(v.creado) >= h) v.caja_id = c.id; });
      save(); return cp(c);
    },
    async cajaDetalle(cid) { return { ventas: cp(s.ventas.filter(v => v.caja_id === cid && v.pagado)), movs: cp(s.caja_movs.filter(m => m.caja_id === cid)) }; },
    async cajaMov(cid, tipo, monto, concepto) { s.caja_movs.push({ id: id(), caja_id: cid, creado: now(), tipo, monto, concepto, usuario: "prueba@pico" }); save(); },
    async cerrarCaja(cid, esperado, contado, notas) { const c = s.cajas.find(x => x.id === cid); if (!c || c.cerrada) throw new Error("ya_cerrada"); Object.assign(c, { cerrada: now(), esperado, contado, notas, cerro: "prueba@pico" }); save(); },
    async cajas() { return cp(s.cajas).sort((a, b) => b.abierta.localeCompare(a.abierta)).slice(0, 30); },
    alCambiar(cb) { subs.push(cb); setInterval(cb, 20000); }
  };
}

window.PicoDatos = { Supa, Demo, totalItems, r2, hoy0 };
})();
