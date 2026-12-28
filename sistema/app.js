(function () {
"use strict";
const { Supa, Demo, totalItems, r2, hoy0, dia } = window.PicoDatos;

// ---------- utilidades ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $$ = v => (v < 0 ? "-$" : "$") + Math.abs(+v || 0).toFixed(2).replace(".", ",");
const num = v => { const n = parseFloat(String(v ?? "").trim().replace(",", ".")); return isFinite(n) ? n : NaN; };
const cant = v => { const n = +v || 0; return (Math.round(n * 1000) / 1000).toLocaleString("es-EC", { maximumFractionDigits: 3 }); };
const IVA = 0.15;
const sinIva = t => r2((+t || 0) / (1 + IVA));
const hora = d => new Date(d).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" });
const fecha = d => new Date(d).toLocaleDateString("es-EC", { day: "2-digit", month: "short", year: "numeric" });
const fechaHora = d => fecha(d) + " " + hora(d);
const hace = d => { const m = Math.floor((Date.now() - new Date(d)) / 60000); return m < 1 ? "ahora" : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`; };
const ORIGEN = { menu: "Menú QR", app: "App", local: "Local", web: "Página web" };
const METODO = { efectivo: "Efectivo", tarjeta: "Tarjeta", transferencia: "Transferencia / Deuna", payphone: "Payphone", otro: "Otro", "": "Sin cobrar" };
const precio = p => PICO.precioHoy(p.nombre, p.precio); // con la promoción de tacos si toca hoy
const donde = v => v.tipo === "llevar" ? "Para llevar" : v.tipo === "domicilio" ? "Domicilio" : "Mesa " + (v.mesa || "?");

let msgT;
function msg(t, bad) { const m = $("#msg"); m.textContent = t; m.className = "msg" + (bad ? " bad" : ""); m.hidden = false; clearTimeout(msgT); msgT = setTimeout(() => m.hidden = true, bad ? 5000 : 2600); }
function falla(e) {
  console.error(e);
  const t = String(e && (e.message || e.details) || e);
  if (/sin_caja/.test(t)) { CAJA = null; pintarCaja(); return pedirCaja(); }
  if (/ya_cobrada/.test(t)) return msg("Esa comanda ya estaba cobrada.", true);
  if (/Could not find the|PGRST20[245]/.test(t)) return msg("Falta correr el archivo puesta-a-punto.sql en Supabase.", true);
  if (/mesa_ocupada/.test(t)) return msg(t.replace(/^.*mesa_ocupada:\s*/, "") + ". Elige otra hora u otra mesa.", true);
  if (/duplicate|ya existe/i.test(t)) return msg("Ya existe uno con ese nombre.", true);
  if (/Failed to fetch|NetworkError/i.test(t)) return msg("Sin conexión. Revisa el internet e intenta otra vez.", true);
  msg("No se pudo guardar: " + t.slice(0, 120), true);
}
const dlg = $("#dlg");
function ventana(html) { $("#dlgIn").innerHTML = html; if (!dlg.open) dlg.showModal(); return $("#dlgIn"); }
function cerrar() { if (dlg.open) dlg.close(); }

let actx;
document.addEventListener("pointerdown", () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch (e) {} }, { once: true });
function beep() {
  if (!actx) return;
  try { [0, .22].forEach(t => { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(actx.destination); g.gain.setValueAtTime(.25, actx.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, actx.currentTime + t + .18); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + .2); }); } catch (e) {}
}

// ---------- estado ----------
let DB, YO, PRODS = [], PROMOS = [], INS = [], RECS = [], CAJA = null, POR = [], HOY = [], EMPS = [], tab = "comandas";
const CATS_G = ["Compras de insumos", "Sueldos y personal", "IESS", "Arriendo", "Luz, agua e internet", "Gas", "Mantenimiento", "Publicidad", "Delivery y comisiones", "Impuestos (SRI)", "Otros"];
const MET_G = { efectivo: "Efectivo", transferencia: "Transferencia / Deuna", tarjeta: "Tarjeta", otro: "Otro" };
const FREC = { mensual: "Mensual", quincenal: "Quincenal", semanal: "Semanal", diario: "Por día" };
const visto = new Set(); let primera = true;
const esAdmin = () => YO && YO.rol === "admin";

// platos y promos juntos: el precio de hoy depende de los dos. PROMOS null = falta correr puesta-a-punto.sql
async function cargarMenu() {
  [PRODS, PROMOS] = await Promise.all([DB.productos(), DB.promos()]);
  if (PROMOS) PICO.ponerPromos(PROMOS, PRODS);
}
const seVende = p => p.activo && PICO.tocaDia(p.dias);

// ---------- arranque ----------
async function init() {
  const c = window.PICO_CONFIG || {};
  if (/[?&]demo\b/.test(location.search) || !c.supabaseUrl) { DB = Demo(); return arrancar(); }
  if (!window.supabase) return sinInternet(); // nunca pasar a modo prueba solo: se perderían ventas
  const sb = window.supabase.createClient(c.supabaseUrl, c.supabaseAnonKey);
  DB = Supa(sb);
  if (await DB.sesion()) arrancar(); else login();
}
function sinInternet() {
  aviso("No hay conexión", "Revisa el internet. La página vuelve a intentar sola en unos segundos.");
  $("#avsal").hidden = true; setTimeout(() => location.reload(), 8000);
}
function login() {
  $("#app").hidden = true; $("#aviso").hidden = true; $("#login").hidden = false; $("#em").focus();
}
$("#lform").addEventListener("submit", async e => {
  e.preventDefault(); $("#lerr").textContent = ""; $("#lbtn").textContent = "Entrando…"; $("#lbtn").disabled = true;
  try { await DB.entrar($("#em").value.trim(), $("#pw").value); $("#pw").value = ""; arrancar(); }
  catch (x) { $("#lerr").textContent = "Correo o contraseña incorrectos."; }
  $("#lbtn").textContent = "Entrar"; $("#lbtn").disabled = false;
});
async function salir() { await DB.salir(); location.reload(); }
$("#salir").addEventListener("click", salir);
$("#avsal").addEventListener("click", salir);

function aviso(t, p) { $("#login").hidden = true; $("#app").hidden = true; $("#aviso").hidden = false; $("#avt").textContent = t; $("#avp").innerHTML = p; }

async function arrancar() {
  $("#login").hidden = true;
  try { YO = await DB.yo(); }
  catch (e) {
    if (e.message === "sin_red") return sinInternet();
    if (e.message === "sin_permiso") return aviso("Tu usuario no tiene acceso", "Pídele al dueño que te agregue al personal del sistema.");
    return aviso("Falta preparar la base de datos", 'Corre el archivo <b>sistema.sql</b> en Supabase (SQL Editor &gt; New query &gt; pegar &gt; Run) y vuelve a abrir esta página.<br><br>Mientras tanto puedes <a href="?demo">probar el sistema en modo prueba</a>.');
  }
  $("#aviso").hidden = true; $("#app").hidden = false;
  $("#who").textContent = YO.email;
  $("#demoBar").hidden = !DB.demo;
  document.querySelectorAll("[data-admin]").forEach(b => b.hidden = !esAdmin());
  try { [, INS, RECS, CAJA] = await Promise.all([cargarMenu(), DB.insumos(), DB.recetas(), DB.cajaAbierta()]); } catch (e) { falla(e); }
  pintarCats(); pintarCart(); pintarCaja(); pintarLow();
  await cargarCola();
  contarReservas();
  DB.alCambiar(refrescar);
}
// ¿Hay algo a medio escribir en esta pestaña? Entonces no se redibuja (se borraría lo escrito).
function escribiendo() {
  const el = $("#v-" + tab); if (dlg.open) return true;
  return el.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)
    || [...el.querySelectorAll("input:not(#fIns)")].some(i => i.type !== "checkbox" && i.value !== i.defaultValue);
}
async function refrescar() {
  try {
    CAJA = await DB.cajaAbierta(); pintarCaja();
    await cargarCola(true);
    await contarReservas();
    // lo que el dueño prende o apaga desde otro aparato llega solo a esta pantalla
    if (tab === "comandas") { await cargarMenu(); if (firmaCats() !== catsVistas) pintarCats(); }
    if (tab === "reservas" && !escribiendo()) await vReservas();
    if (tab === "caja" && !escribiendo()) await vCaja();
    if (tab === "inventario" && !escribiendo()) { const n = await DB.insumos(); if (!escribiendo()) { INS = n; vInventario(); } }
    $("#sinRed").hidden = true;
  } catch (e) { console.error(e); $("#sinRed").hidden = false; }
}
function pintarCaja() {
  const p = $("#cajaPill");
  p.textContent = CAJA ? "Caja abierta" : "Caja cerrada · Abrir";
  p.className = "caja " + (CAJA ? "on" : "off");
}
function pintarLow() {
  const n = INS.filter(i => i.activo !== false && +i.stock <= +i.minimo && +i.minimo > 0).length;
  $("#nLow").hidden = !n; $("#nLow").textContent = n;
}

// ---------- pestañas ----------
$("#tabs").addEventListener("click", e => {
  const b = e.target.closest("[data-tab]"); if (!b) return;
  irA(b.dataset.tab);
});
async function irA(t) {
  tab = t;
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-current", b.dataset.tab === t));
  document.querySelectorAll("main>section").forEach(s => s.hidden = s.id !== "v-" + t);
  window.scrollTo(0, 0);
  try {
    if (t === "reservas") await vReservas();
    if (t === "caja") await vCaja();
    if (t === "inventario") { INS = await DB.insumos(); vInventario(); }
    if (t === "menu") { [, INS, RECS] = await Promise.all([cargarMenu(), DB.insumos(), DB.recetas()]); vMenu(); }
    if (t === "reportes") { [PRODS, INS, RECS] = await Promise.all([DB.productos(), DB.insumos(), DB.recetas()]); vReportes(); }
    if (t === "gastos") { EMPS = await DB.empleados(); await vGastos(); }
    if (t === "personal") { EMPS = await DB.empleados(); await vPersonal(); }
    if (t === "comandas") { await cargarMenu(); pintarCats(); }
  } catch (e) { falla(e); }
}

// ============================================================
//  COMANDAS
// ============================================================
let cat = "", cart = [], tipo = "mesa";
$("#seg").addEventListener("click", e => {
  const b = e.target.closest("[data-pane]"); if (!b) return;
  document.querySelectorAll("#seg button").forEach(x => x.setAttribute("aria-pressed", x === b));
  document.querySelectorAll(".pos>[data-pane]").forEach(p => p.classList.toggle("on", p.dataset.pane === b.dataset.pane));
});
let catsVistas = "";
const firmaCats = () => JSON.stringify(PRODS.filter(seVende).map(p => [p, precio(p)]));
function pintarCats() {
  catsVistas = firmaCats();
  const act = PRODS.filter(seVende);
  const cats = [...new Set(act.map(p => p.categoria))];
  if (!cats.includes(cat)) cat = cats[0] || "";
  $("#cats").innerHTML = cats.map(c => `<button data-cat="${esc(c)}" aria-pressed="${c === cat}">${esc(c)}</button>`).join("");
  pintarProds();
}
function pintarProds() {
  const q = $("#buscar").value.trim().toLowerCase();
  const ps = PRODS.filter(p => seVende(p) && (q ? p.nombre.toLowerCase().includes(q) : p.categoria === cat));
  $("#prods").innerHTML = `<div class="grid">${ps.map(p => `<button class="prod" data-p="${p.id}"><b>${esc(p.nombre)}</b><span>${$$(precio(p))}</span></button>`).join("") || '<p class="muted">No hay platos.</p>'}</div>`;
}
$("#cats").addEventListener("click", e => { const b = e.target.closest("[data-cat]"); if (!b) return; cat = b.dataset.cat; $("#buscar").value = ""; pintarCats(); });
$("#buscar").addEventListener("input", pintarProds);
$("#prods").addEventListener("click", e => {
  const b = e.target.closest("[data-p]"); if (!b) return;
  const p = PRODS.find(x => x.id == b.dataset.p); if (!p) return;
  const ops = Array.isArray(p.opciones) ? p.opciones : [];
  if (!ops.length) return agregar(p, "", "");
  const w = ventana(`<form><h2>${esc(p.nombre)}</h2><div class="opts" id="ops">${ops.map((o, i) => `<button type="button" data-o="${esc(o)}" aria-pressed="${i === 0}">${esc(o)}</button>`).join("")}</div>
    <label>Nota para la cocina <small>(opcional)</small><input id="nt" maxlength="80" placeholder="sin cebolla, salsa aparte…"></label>
    <button class="btn y">Agregar · ${$$(precio(p))}</button></form>`);
  let o = ops[0];
  w.querySelector("#ops").addEventListener("click", ev => { const x = ev.target.closest("[data-o]"); if (!x) return; o = x.dataset.o; w.querySelectorAll("[data-o]").forEach(y => y.setAttribute("aria-pressed", y === x)); });
  w.querySelector("form").addEventListener("submit", ev => { ev.preventDefault(); agregar(p, o, w.querySelector("#nt").value.trim()); cerrar(); });
});
function agregar(p, o, nt) {
  const l = cart.find(c => c.n === p.nombre && c.o === o && c.nt === nt);
  if (l) l.q++; else cart.push({ n: p.nombre, o, nt, q: 1, p: precio(p) });
  pintarCart();
}
function pintarCart() {
  $("#cart").innerHTML = cart.map((c, i) => `<li><div class="grow"><b>${esc(c.n)}</b>${c.o ? `<small>${esc(c.o)}</small>` : ""}${c.nt ? `<small class="nt">${esc(c.nt)}</small>` : ""}
    <button class="btn s o" data-nota="${i}" style="margin-top:4px">${c.nt ? "Cambiar nota" : "+ Nota"}</button></div>
    <div class="q"><button data-m="${i}" aria-label="Menos">−</button><b>${c.q}</b><button data-a="${i}" aria-label="Más">+</button></div>
    <b style="width:70px;text-align:right">${$$(c.p * c.q)}</b></li>`).join("");
  $("#cartVacio").hidden = !!cart.length;
  $("#cartTot").textContent = $$(totalItems(cart));
}
$("#cart").addEventListener("click", e => {
  const t = e.target;
  if (t.dataset.a) { cart[+t.dataset.a].q++; pintarCart(); }
  else if (t.dataset.m) { const c = cart[+t.dataset.m]; if (--c.q <= 0) cart.splice(+t.dataset.m, 1); pintarCart(); }
  else if (t.dataset.nota) {
    const c = cart[+t.dataset.nota];
    const w = ventana(`<form><h2>Nota · ${esc(c.n)}</h2><input id="nt" maxlength="80" value="${esc(c.nt)}"><button class="btn y">Guardar</button></form>`);
    w.querySelector("#nt").focus();
    w.querySelector("form").addEventListener("submit", ev => { ev.preventDefault(); c.nt = w.querySelector("#nt").value.trim(); cerrar(); pintarCart(); });
  }
});
$("#tipo").addEventListener("click", e => {
  const b = e.target.closest("[data-t]"); if (!b) return; tipo = b.dataset.t;
  document.querySelectorAll("#tipo button").forEach(x => x.setAttribute("aria-pressed", x === b));
  $("#mesaL").hidden = tipo !== "mesa";
  $("#telL").hidden = tipo === "mesa";
  $("#dirR").hidden = tipo !== "domicilio";
  $("#nomOpc").hidden = tipo !== "mesa";
});
function limpiarDatos() { ["nombre", "mesa", "tel", "dir", "hor"].forEach(k => $("#" + k).value = ""); }
$("#limpiar").addEventListener("click", () => { cart = []; limpiarDatos(); pintarCart(); });
async function enviar(yCobrar) {
  if (!cart.length) return msg("Agrega al menos un plato.", true);
  const mesa = $("#mesa").value.trim();
  if (tipo === "mesa" && !/^\d{1,3}$/.test(mesa)) { $("#mesa").focus(); return msg("Escribe el número de mesa.", true); }
  const extra = { telefono: $("#tel").value.trim(), direccion: $("#dir").value.trim(), hora: $("#hor").value.trim() };
  if (tipo !== "mesa" && !$("#nombre").value.trim()) { $("#nombre").focus(); return msg("Escribe el nombre del cliente.", true); }
  if (tipo === "domicilio" && !extra.direccion) { $("#dir").focus(); return msg("Escribe la dirección de entrega.", true); }
  if (tipo === "domicilio" && !extra.telefono) { $("#tel").focus(); return msg("Escribe el teléfono del cliente.", true); }
  if (tipo === "mesa") { extra.telefono = ""; extra.direccion = ""; extra.hora = ""; }
  if (tipo === "llevar") extra.direccion = "";
  const bs = [$("#enviar"), $("#enviarCobrar")]; bs.forEach(b => b.disabled = true);
  try {
    const id = await DB.crearPedido(tipo, mesa, $("#nombre").value.trim(), cart.map(c => ({ n: c.n, o: c.o, nt: c.nt, q: c.q, p: c.p })), extra);
    cart = []; limpiarDatos(); pintarCart();
    visto.add(id);
    await cargarCola();
    msg(DB.demo ? "Enviado. Míralo en la cocina de prueba y en \"Por cobrar\"." : "Enviado a la cocina. Está en \"Por cobrar\".");
    if (yCobrar) { const v = POR.find(x => x.id === id); if (v) cobrar(v); }
  } catch (e) { falla(e); }
  bs.forEach(b => b.disabled = false);
}
$("#enviar").addEventListener("click", () => enviar(false));
$("#enviarCobrar").addEventListener("click", () => enviar(true));

// ---- cola ----
const totalDe = vs => r2(vs.reduce((s, v) => s + +v.total, 0));
function itemsHtml(items) {
  return `<ul>${(items || []).map(it => `<li>${it.q}× ${esc(it.n)}${it.o ? ` <span class="muted">(${esc(it.o)})</span>` : ""}${it.nt ? ` <b style="color:var(--red)">· ${esc(it.nt)}</b>` : ""}</li>`).join("")}</ul>`;
}
// Teléfono, dirección y hora de los pedidos para llevar o a domicilio
function entrega(v) {
  if (!v.telefono && !v.direccion && !v.hora) return "";
  const d = PICO.direccion(v.direccion);
  return `<div style="font-size:13px;margin-top:2px">${v.telefono ? `<a href="tel:${esc(String(v.telefono).replace(/[^0-9+]/g, ""))}">${esc(v.telefono)}</a>` : ""}${v.hora ? " · " + esc(v.hora) : ""}${d.texto ? `<div>${esc(d.texto)}</div>` : ""}${d.mapa ? `<a href="${esc(d.mapa)}" target="_blank" rel="noopener">Ver mapa</a>` : ""}</div>`;
}
// Comandas sin cobrar de la misma mesa, para cobrarlas juntas
const deMesa = v => v.tipo === "mesa" && v.mesa ? POR.filter(x => x.tipo === "mesa" && x.mesa === v.mesa) : [v];
function tarjeta(v, cobrada) {
  const juntas = cobrada ? [] : deMesa(v);
  const web = v.origen !== "local";
  return `<div class="tk${web ? " web" : ""}${!cobrada && !primera && !visto.has(v.id) ? " fresh" : ""}">
    <div class="h"><span class="m">${esc(donde(v))}</span><span class="pill ${esc(v.origen)}">${esc(ORIGEN[v.origen] || v.origen)}</span>
      ${v.anulada ? '<span class="pill bad">Anulada</span>' : `<span class="pill ${esc(v.estado)}">${esc(v.estado)}</span>`}</div>
    <div class="muted" style="font-size:13px">${v.nombre ? esc(v.nombre) + " · " : ""}${cobrada ? hora(v.pagado_en || v.creado) + " · " + esc(METODO[v.metodo] || v.metodo) : hace(v.creado)}</div>
    ${entrega(v)}${itemsHtml(v.items)}
    <div class="ft"><span class="t">${$$(v.total)}</span>
      ${!cobrada ? `<button class="btn g s" data-cobrar="${esc(v.id)}">Cobrar</button>` : ""}
      ${juntas.length > 1 ? `<button class="btn g s" data-mesa="${esc(v.id)}">Toda la mesa · ${$$(totalDe(juntas))}</button>` : ""}
      ${!cobrada && v.tipo === "domicilio" ? `<button class="btn o s" data-envio="${esc(v.id)}">Envío</button>` : ""}
      <button class="btn o s" data-tk="${esc(v.id)}">Ticket</button>
      ${!v.anulada && (!cobrada || esAdmin()) ? `<button class="btn o s" data-anular="${esc(v.id)}">Anular</button>` : ""}</div>
  </div>`;
}
async function cargarCola(avisar) {
  let por, hoy;
  try { [por, hoy] = await Promise.all([DB.porCobrar(), DB.ventasDesde(hoy0())]); } catch (e) { if (avisar) throw e; return console.error(e); }
  const nuevas = por.filter(v => !visto.has(v.id) && v.origen !== "local");
  if (!primera && nuevas.length) beep();
  POR = por; HOY = hoy.filter(v => v.pagado || v.anulada);
  $("#cola").innerHTML = POR.map(v => tarjeta(v, false)).join("") || '<p class="muted">No hay comandas por cobrar.</p>';
  $("#hoyL").innerHTML = HOY.map(v => tarjeta(v, true)).join("");
  $("#nHoy").textContent = HOY.length;
  const tot = POR.reduce((s, v) => s + +v.total, 0);
  $("#colaSum").textContent = POR.length ? `${POR.length} · ${$$(tot)}` : "";
  $("#nPend").hidden = !POR.length; $("#nPend").textContent = POR.length; $("#nPend2").textContent = POR.length ? `(${POR.length})` : "";
  setTimeout(() => { POR.forEach(v => visto.add(v.id)); }, 4000);
  primera = false;
}
document.addEventListener("click", e => {
  const t = e.target.closest("[data-cobrar],[data-mesa],[data-envio],[data-tk],[data-anular]"); if (!t) return;
  const id = t.dataset.cobrar || t.dataset.mesa || t.dataset.envio || t.dataset.tk || t.dataset.anular;
  const v = POR.find(x => x.id === id) || HOY.find(x => x.id === id) || (window.__ventas || []).find(x => x.id === id);
  if (!v) return;
  if (t.dataset.cobrar) cobrar(v);
  else if (t.dataset.mesa) { const vs = deMesa(v); cobrar({ ...v, ids: vs.map(x => x.id), total: totalDe(vs), items: vs.flatMap(x => x.items || []), nombre: vs.map(x => x.nombre).find(Boolean) || "" }); }
  else if (t.dataset.envio) ponerEnvio(v);
  else if (t.dataset.tk) imprimirTicket(v);
  else anular(v);
});

function ponerEnvio(v) {
  const ya = (v.items || []).find(i => i.n === "Envío");
  const w = ventana(`<form><h2>Envío · ${esc(v.nombre || "Domicilio")}</h2><p class="muted" style="margin:0">Se suma a la cuenta de este pedido. Pon 0 para quitarlo.</p>
    <label>Costo del envío<input id="env" inputmode="decimal" required value="${ya ? esc(ya.p) : ""}" placeholder="2,00"></label><button class="btn y">Guardar</button></form>`);
  w.querySelector("#env").focus();
  w.querySelector("form").addEventListener("submit", async e => {
    e.preventDefault(); const m = num(w.querySelector("#env").value);
    if (isNaN(m) || m < 0 || m > 100) return msg("Escribe el costo en dólares.", true);
    try { await DB.envio(v.id, r2(m)); cerrar(); msg("Envío guardado."); await cargarCola(); } catch (x) { falla(x); }
  });
}

// ---- cobro ----
function cobrar(v) {
  if (!CAJA) return pedirCaja(() => cobrar(v));
  const w = ventana(`<form>
    <h2>Cobrar · ${esc(donde(v))}${v.ids ? ` · ${v.ids.length} comandas` : ""}</h2>
    <div class="big">${$$(v.total)}</div>
    <div class="row muted" style="justify-content:center;font-size:13px">Subtotal ${$$(sinIva(v.total))} · IVA 15% ${$$(v.total - sinIva(v.total))}</div>
    <div class="opts" id="met">${["efectivo", "tarjeta", "transferencia", "otro"].map((m, i) => `<button type="button" data-m="${m}" aria-pressed="${i === 0}">${METODO[m]}</button>`).join("")}</div>
    <div id="efe">
      <label>Recibido<input id="rec" inputmode="decimal" placeholder="${esc((+v.total).toFixed(2))}"></label>
      <div class="quick" style="margin-top:6px">${[v.total, ...[5, 10, 20, 50].map(b => Math.ceil(v.total / b) * b).filter((x, i, a) => x > v.total && a.indexOf(x) === i)].slice(0, 4).map(x => `<button type="button" data-r="${x}">${x === v.total ? "Exacto" : $$(x)}</button>`).join("")}</div>
      <div class="cambio" id="cambio" style="margin-top:8px">Cambio: $0,00</div>
    </div>
    <div class="opts" id="cli"><button type="button" data-c="cf" aria-pressed="true">Consumidor final</button><button type="button" data-c="datos" aria-pressed="false">Con datos</button></div>
    <div id="datos" hidden class="row">
      <label class="grow">Cédula o RUC<input id="cid" inputmode="numeric" maxlength="13"></label>
      <label class="grow">Nombre / Razón social<input id="cnom" maxlength="80" value="${esc(v.nombre)}"></label>
      <label class="grow">Correo<input id="cmail" type="email" maxlength="80"></label>
      <label class="grow">Teléfono<input id="ctel" inputmode="tel" maxlength="20"></label>
    </div>
    <label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="imp" style="width:auto;min-height:0" checked> Imprimir ticket</label>
    <button class="btn g" id="ok">Cobrar ${$$(v.total)}</button>
  </form>`);
  let met = "efectivo", cli = "cf";
  const rec = w.querySelector("#rec");
  const calc = () => { const r = num(rec.value); const c = isNaN(r) ? 0 : r - v.total; w.querySelector("#cambio").textContent = (c < 0 ? "Falta: " : "Cambio: ") + $$(Math.abs(c)); w.querySelector("#cambio").style.background = c < 0 ? "#ffe1e1" : ""; };
  rec.addEventListener("input", calc);
  w.querySelector(".quick").addEventListener("click", e => { const b = e.target.closest("[data-r]"); if (b) { rec.value = (+b.dataset.r).toFixed(2); calc(); } });
  w.querySelector("#met").addEventListener("click", e => { const b = e.target.closest("[data-m]"); if (!b) return; met = b.dataset.m; w.querySelectorAll("#met button").forEach(x => x.setAttribute("aria-pressed", x === b)); w.querySelector("#efe").hidden = met !== "efectivo"; });
  w.querySelector("#cli").addEventListener("click", e => { const b = e.target.closest("[data-c]"); if (!b) return; cli = b.dataset.c; w.querySelectorAll("#cli button").forEach(x => x.setAttribute("aria-pressed", x === b)); w.querySelector("#datos").hidden = cli !== "datos"; });
  w.querySelector("form").addEventListener("submit", async e => {
    e.preventDefault();
    let recibido = null;
    if (met === "efectivo") {
      recibido = rec.value.trim() ? num(rec.value) : +v.total;
      if (isNaN(recibido) || recibido < v.total - 0.001) return msg("El efectivo recibido no alcanza.", true);
    }
    let cliente = {};
    if (cli === "datos") {
      const id = w.querySelector("#cid").value.replace(/\D/g, "");
      if (!(id.length === 10 || id.length === 13)) return msg("La cédula tiene 10 dígitos y el RUC 13.", true);
      cliente = { id, nombre: w.querySelector("#cnom").value.trim(), correo: w.querySelector("#cmail").value.trim(), telefono: w.querySelector("#ctel").value.trim() };
      if (!cliente.nombre) return msg("Falta el nombre del cliente.", true);
    }
    const b = w.querySelector("#ok"); b.disabled = true;
    try {
      const pagada = v.ids ? { ...v, pagado: true, pagado_en: new Date().toISOString(), metodo: met, recibido, cliente } : await DB.cobrar(v.id, { metodo: met, recibido, cliente });
      if (v.ids) await DB.cobrarMesa(v.ids, { metodo: met, recibido, cliente });
      const imp = w.querySelector("#imp").checked;
      cerrar(); msg("Cobrado " + $$(v.total) + (met === "efectivo" && recibido > v.total ? " · cambio " + $$(recibido - v.total) : ""));
      await cargarCola();
      if (imp) imprimirTicket(pagada);
    } catch (x) { b.disabled = false; falla(x); }
  });
}

function anular(v) {
  const w = ventana(`<form><h2>Anular · ${esc(donde(v))} · ${$$(v.total)}</h2>
    <p class="muted" style="margin:0">Sale de la cocina, no cuenta como venta y lo que se descontó vuelve al inventario.${v.pagado && v.metodo === "efectivo" ? " <b>Devuelve el efectivo al cliente.</b>" : ""}${v.metodo === "payphone" ? " <b>Recuerda reversar el pago en Payphone.</b>" : ""}</p>
    <label>Motivo<input id="mot" maxlength="120" required placeholder="cliente se fue, error de comanda…"></label>
    <button class="btn r">Anular comanda</button></form>`);
  w.querySelector("#mot").focus();
  w.querySelector("form").addEventListener("submit", async e => {
    e.preventDefault();
    try { await DB.anular(v.id, w.querySelector("#mot").value.trim()); cerrar(); msg("Comanda anulada."); await cargarCola(); if (tab === "reportes") vReportes(); }
    catch (x) { falla(x); }
  });
}

function imprimirTicket(v) {
  const t = +v.total, c = v.cliente || {};
  $("#ticket").innerHTML = `<h4>EL PICO DE GALLO</h4><div class="c">Taquería</div><hr>
    <div>${fechaHora(v.pagado_en || v.creado)}</div><div>${esc(donde(v))}${v.nombre ? " · " + esc(v.nombre) : ""}</div><div>Comanda ${esc((v.ids || [v.id]).map(i => String(i).slice(0, 8).toUpperCase()).join(", "))}</div>
    ${v.telefono ? `<div>Tel: ${esc(v.telefono)}</div>` : ""}${v.direccion ? `<div>Entregar en: ${esc(PICO.direccion(v.direccion).texto)}</div>` : ""}${v.hora ? `<div>Hora: ${esc(v.hora)}</div>` : ""}<hr>
    <table>${(v.items || []).map(it => `<tr><td>${it.q} ${esc(it.n)}${it.o ? " (" + esc(it.o) + ")" : ""}</td><td style="text-align:right">${it.p != null ? $$(it.p * it.q) : ""}</td></tr>`).join("")}</table><hr>
    <table><tr><td>Subtotal</td><td style="text-align:right">${$$(sinIva(t))}</td></tr><tr><td>IVA 15%</td><td style="text-align:right">${$$(t - sinIva(t))}</td></tr>
    <tr><td><b>TOTAL</b></td><td style="text-align:right"><b>${$$(t)}</b></td></tr>
    ${v.pagado ? `<tr><td>${esc(METODO[v.metodo] || v.metodo)}</td><td style="text-align:right">${v.recibido ? $$(v.recibido) : ""}</td></tr>${v.recibido > t ? `<tr><td>Cambio</td><td style="text-align:right">${$$(v.recibido - t)}</td></tr>` : ""}` : "<tr><td colspan=2>PENDIENTE DE PAGO</td></tr>"}</table>
    ${c.id ? `<hr><div>Cliente: ${esc(c.nombre)}</div><div>CI/RUC: ${esc(c.id)}</div>` : '<hr><div>Consumidor final</div>'}
    <hr><div class="c">Documento sin valor tributario</div><div class="c">¡Gracias por tu visita!</div>`;
  setTimeout(() => window.print(), 50);
}

// ============================================================
//  CAJA
// ============================================================
// Abrir caja desde cualquier lado (botón de arriba o al intentar cobrar).
function pedirCaja(luego) {
  const w = ventana(`<form><h2>Abrir caja</h2>
    <p class="muted" style="margin:0">${luego ? "Para cobrar primero hay que abrir la caja. " : ""}Escribe el efectivo con el que empiezas para dar cambio (puede ser 0).</p>
    <label>Fondo inicial<input id="fondoD" inputmode="decimal" placeholder="20,00"></label>
    <button class="btn g">Abrir caja${luego ? " y cobrar" : ""}</button></form>`);
  const f = w.querySelector("#fondoD"); setTimeout(() => f.focus(), 50);
  w.querySelector("form").addEventListener("submit", async e => {
    e.preventDefault();
    const v = f.value.trim() === "" ? 0 : num(f.value);
    if (isNaN(v) || v < 0) return msg("Escribe el fondo en dólares, por ejemplo 20.", true);
    try {
      CAJA = await DB.abrirCaja(r2(v)); pintarCaja(); cerrar(); msg("Caja abierta.");
      if (tab === "caja") vCaja();
      if (luego) luego();
    } catch (x) { falla(x); }
  });
}
$("#cajaPill").addEventListener("click", () => { if (CAJA) irA("caja"); else pedirCaja(); });
function resumenCaja(caja, d) {
  const ventas = d.ventas.filter(v => !v.anulada);
  const porMet = {};
  ventas.forEach(v => { porMet[v.metodo] = porMet[v.metodo] || { n: 0, t: 0 }; porMet[v.metodo].n++; porMet[v.metodo].t += +v.total; });
  const efe = porMet.efectivo ? porMet.efectivo.t : 0;
  const ing = d.movs.filter(m => m.tipo === "ingreso").reduce((s, m) => s + +m.monto, 0);
  const gas = d.movs.filter(m => m.tipo === "gasto").reduce((s, m) => s + +m.monto, 0);
  const total = ventas.reduce((s, v) => s + +v.total, 0);
  return { ventas, porMet, efe: r2(efe), ing: r2(ing), gas: r2(gas), total: r2(total), esperado: r2(+caja.fondo + efe + ing - gas), anuladas: d.ventas.filter(v => v.anulada) };
}
async function vCaja() {
  const el = $("#v-caja");
  CAJA = await DB.cajaAbierta(); pintarCaja();
  const hist = await DB.cajas();
  const histHtml = `<div class="card" style="margin-top:14px"><h3>Cierres anteriores</h3><div class="scroll"><table><tr><th>Abierta</th><th>Cerrada</th><th class="n">Fondo</th><th class="n">Esperado</th><th class="n">Contado</th><th class="n">Diferencia</th><th></th></tr>
    ${hist.filter(c => c.cerrada).map(c => { const d = r2(c.contado - c.esperado); return `<tr><td>${fechaHora(c.abierta)}</td><td>${hora(c.cerrada)}<div class="muted" style="font-size:12px">${esc(c.cerro)}</div></td><td class="n">${$$(c.fondo)}</td><td class="n">${$$(c.esperado)}</td><td class="n">${$$(c.contado)}</td><td class="n" style="color:${Math.abs(d) < 0.005 ? "var(--ok)" : "var(--red)"};font-weight:700">${d > 0 ? "+" : ""}${$$(d)}</td><td><button class="btn o s" data-vercaja="${c.id}">Ver</button></td></tr>`; }).join("") || '<tr><td colspan=7 class="muted">Todavía no hay cierres.</td></tr>'}</table></div></div>`;
  if (!CAJA) {
    el.innerHTML = `<div class="card" style="max-width:520px"><h2>La caja está cerrada</h2><p class="muted">Ábrela al empezar el día con el efectivo que hay para dar cambio. Sin caja abierta no se puede cobrar.</p>
      <form id="fAbrir" class="row"><label class="grow">Fondo inicial (efectivo)<input id="fondo" inputmode="decimal" placeholder="20,00"></label><button class="btn g" style="align-self:flex-end">Abrir caja</button></form></div>${histHtml}`;
    $("#fAbrir").addEventListener("submit", async e => {
      e.preventDefault(); const f = $("#fondo").value.trim() === "" ? 0 : num($("#fondo").value);
      if (isNaN(f) || f < 0) return msg("Escribe el fondo en dólares.", true);
      try { CAJA = await DB.abrirCaja(r2(f)); pintarCaja(); msg("Caja abierta."); vCaja(); } catch (x) { falla(x); }
    });
    return;
  }
  const d = await DB.cajaDetalle(CAJA.id);
  const R = resumenCaja(CAJA, d);
  el.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 class="grow">Caja abierta</h2><span class="muted">Desde ${fechaHora(CAJA.abierta)} · ${esc(CAJA.abrio)}</span></div>
    <div class="kpis">
      <div class="kpi"><small>Ventas cobradas</small><b>${$$(R.total)}</b><div class="muted">${R.ventas.length} comandas</div></div>
      <div class="kpi"><small>Fondo inicial</small><b>${$$(CAJA.fondo)}</b></div>
      <div class="kpi"><small>Ventas en efectivo</small><b>${$$(R.efe)}</b></div>
      <div class="kpi"><small>Ingresos / gastos</small><b>${$$(R.ing - R.gas)}</b><div class="muted">+${$$(R.ing)} / −${$$(R.gas)}</div></div>
      <div class="kpi hl"><small>Efectivo que debe haber</small><b>${$$(R.esperado)}</b></div>
    </div>
    <div class="two">
      <div class="card"><h3>Por forma de pago</h3><table><tr><th>Forma</th><th class="n">Comandas</th><th class="n">Total</th></tr>
        ${Object.entries(R.porMet).map(([m, x]) => `<tr><td>${esc(METODO[m] || m)}</td><td class="n">${x.n}</td><td class="n">${$$(x.t)}</td></tr>`).join("") || '<tr><td colspan=3 class="muted">Sin ventas todavía.</td></tr>'}</table>
        ${R.anuladas.length ? `<p class="muted">${R.anuladas.length} anuladas (${$$(R.anuladas.reduce((s, v) => s + +v.total, 0))}) no se cuentan.</p>` : ""}
        ${POR.length ? `<p class="alert" style="margin-top:10px">Hay ${POR.length} comandas sin cobrar (${$$(POR.reduce((s, v) => s + +v.total, 0))}).</p>` : ""}
      </div>
      <div class="card"><h3>Ingresos y gastos de caja</h3>
        <form id="fMov" class="row" style="margin:8px 0"><select id="mTipo" style="width:auto"><option value="gasto">Gasto</option><option value="ingreso">Ingreso</option></select>
          <input id="mMonto" inputmode="decimal" placeholder="Monto" style="width:100px"><input id="mCon" class="grow" placeholder="Concepto (ej. hielo, propina, gas)" maxlength="80" style="width:auto"><button class="btn s">Agregar</button></form>
        <table>${d.movs.map(m => `<tr><td>${hora(m.creado)}</td><td>${esc(m.concepto)}</td><td class="n" style="color:${m.tipo === "gasto" ? "var(--red)" : "var(--ok)"}">${m.tipo === "gasto" ? "−" : "+"}${$$(m.monto)}</td></tr>`).join("") || '<tr><td class="muted">Sin movimientos.</td></tr>'}</table>
      </div>
      <div class="card"><h3>Cerrar caja</h3><p class="muted" style="margin:4px 0 8px">Cuenta el efectivo del cajón y escríbelo aquí.</p>
        <form id="fCerrar" style="display:flex;flex-direction:column;gap:10px">
          <label>Efectivo contado<input id="cont" inputmode="decimal" required></label>
          <div class="cambio" id="dif">Escribe lo contado</div>
          <label>Notas <small>(opcional)</small><input id="cnotas" maxlength="200"></label>
          <button class="btn r">Cerrar caja</button>
        </form></div>
    </div>${histHtml}`;
  $("#fMov").addEventListener("submit", async e => {
    e.preventDefault(); const m = num($("#mMonto").value), con = $("#mCon").value.trim();
    if (!(m > 0)) return msg("Escribe el monto.", true);
    if (!con) return msg("Escribe el concepto.", true);
    try { await DB.cajaMov(CAJA.id, $("#mTipo").value, r2(m), con); msg("Guardado."); vCaja(); } catch (x) { falla(x); }
  });
  $("#cont").addEventListener("input", () => {
    const c = num($("#cont").value), el2 = $("#dif");
    if (isNaN(c)) { el2.textContent = "Escribe lo contado"; el2.style.background = ""; return; }
    const df = r2(c - R.esperado);
    el2.textContent = Math.abs(df) < 0.005 ? "Cuadra exacto ✔" : df > 0 ? `Sobran ${$$(df)}` : `Faltan ${$$(-df)}`;
    el2.style.background = Math.abs(df) < 0.005 ? "" : "#ffe1e1";
  });
  $("#fCerrar").addEventListener("submit", async e => {
    e.preventDefault(); const c = num($("#cont").value);
    if (isNaN(c) || c < 0) return msg("Escribe el efectivo contado.", true);
    if (POR.length && !confirm(`Hay ${POR.length} comandas sin cobrar. ¿Cerrar la caja de todos modos?`)) return;
    try {
      const esp = await DB.cerrarCaja(CAJA.id, R.esperado, r2(c), $("#cnotas").value.trim());
      const cerrada = { ...CAJA, cerrada: new Date().toISOString(), esperado: esp != null ? +esp : R.esperado, contado: r2(c), notas: $("#cnotas").value.trim(), cerro: YO.email };
      CAJA = null; pintarCaja(); msg("Caja cerrada.");
      imprimirCierre(cerrada, R); vCaja();
    } catch (x) { falla(x); }
  });
}
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-vercaja]"); if (!b) return;
  try {
    const c = (await DB.cajas()).find(x => x.id == b.dataset.vercaja); if (!c) return;
    const R = resumenCaja(c, await DB.cajaDetalle(c.id));
    const w = ventana(`<div class="in"><h2>Caja del ${fecha(c.abierta)}</h2>
      <table><tr><td>Abrió</td><td class="n">${hora(c.abierta)} · ${esc(c.abrio)}</td></tr><tr><td>Cerró</td><td class="n">${hora(c.cerrada)} · ${esc(c.cerro)}</td></tr>
      <tr><td>Ventas</td><td class="n">${$$(R.total)} (${R.ventas.length})</td></tr>
      ${Object.entries(R.porMet).map(([m, x]) => `<tr><td>· ${esc(METODO[m] || m)}</td><td class="n">${$$(x.t)}</td></tr>`).join("")}
      <tr><td>Fondo</td><td class="n">${$$(c.fondo)}</td></tr><tr><td>Ingresos / gastos</td><td class="n">+${$$(R.ing)} / −${$$(R.gas)}</td></tr>
      <tr><td><b>Esperado</b></td><td class="n"><b>${$$(c.esperado)}</b></td></tr><tr><td><b>Contado</b></td><td class="n"><b>${$$(c.contado)}</b></td></tr>
      <tr><td>Diferencia</td><td class="n">${$$(r2(c.contado - c.esperado))}</td></tr></table>
      ${c.notas ? `<p>${esc(c.notas)}</p>` : ""}<button class="btn o" id="impC">Imprimir</button></div>`);
    w.querySelector("#impC").addEventListener("click", () => imprimirCierre(c, R));
  } catch (x) { falla(x); }
});
function imprimirCierre(c, R) {
  $("#ticket").innerHTML = `<h4>CIERRE DE CAJA</h4><div class="c">El Pico de Gallo</div><hr>
    <div>Abrió: ${fechaHora(c.abierta)}</div><div>${esc(c.abrio)}</div><div>Cerró: ${fechaHora(c.cerrada)}</div><div>${esc(c.cerro)}</div><hr>
    <table><tr><td>Comandas</td><td style="text-align:right">${R.ventas.length}</td></tr>
    ${Object.entries(R.porMet).map(([m, x]) => `<tr><td>${esc(METODO[m] || m)}</td><td style="text-align:right">${$$(x.t)}</td></tr>`).join("")}
    <tr><td><b>Total ventas</b></td><td style="text-align:right"><b>${$$(R.total)}</b></td></tr>
    <tr><td>Subtotal sin IVA</td><td style="text-align:right">${$$(sinIva(R.total))}</td></tr><tr><td>IVA 15%</td><td style="text-align:right">${$$(R.total - sinIva(R.total))}</td></tr></table><hr>
    <table><tr><td>Fondo</td><td style="text-align:right">${$$(c.fondo)}</td></tr><tr><td>+ Ventas efectivo</td><td style="text-align:right">${$$(R.efe)}</td></tr>
    <tr><td>+ Ingresos</td><td style="text-align:right">${$$(R.ing)}</td></tr><tr><td>− Gastos</td><td style="text-align:right">${$$(R.gas)}</td></tr>
    <tr><td><b>Esperado</b></td><td style="text-align:right"><b>${$$(c.esperado)}</b></td></tr><tr><td><b>Contado</b></td><td style="text-align:right"><b>${$$(c.contado)}</b></td></tr>
    <tr><td>Diferencia</td><td style="text-align:right">${$$(r2(c.contado - c.esperado))}</td></tr></table>
    ${R.anuladas.length ? `<hr><div>Anuladas: ${R.anuladas.length} (${$$(R.anuladas.reduce((s, v) => s + +v.total, 0))})</div>` : ""}
    ${c.notas ? `<hr><div>${esc(c.notas)}</div>` : ""}`;
  setTimeout(() => window.print(), 50);
}

// ============================================================
//  INVENTARIO
// ============================================================
let filtroIns = "";
function vInventario() {
  pintarLow();
  const el = $("#v-inventario");
  const bajos = INS.filter(i => +i.minimo > 0 && +i.stock <= +i.minimo);
  const valor = INS.reduce((s, i) => s + Math.max(0, +i.stock) * +i.costo, 0);
  const q = filtroIns.toLowerCase();
  const lista = INS.filter(i => !q || i.nombre.toLowerCase().includes(q) || (i.proveedor || "").toLowerCase().includes(q));
  el.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 class="grow">Inventario</h2>
      <input id="fIns" placeholder="Buscar insumo…" value="${esc(filtroIns)}" style="max-width:220px"><button class="btn y" id="nuevoIns">+ Nuevo insumo</button></div>
    ${bajos.length ? `<div class="alert">Por acabarse: ${bajos.map(i => `${esc(i.nombre)} (${cant(i.stock)} ${esc(i.unidad)})`).join(", ")}</div>` : ""}
    <div class="kpis"><div class="kpi"><small>Insumos</small><b>${INS.length}</b></div><div class="kpi"><small>Por acabarse</small><b>${bajos.length}</b></div>
      ${esAdmin() ? `<div class="kpi"><small>Valor del inventario</small><b>${$$(valor)}</b></div>` : ""}</div>
    <div class="card scroll"><table><tr><th>Insumo</th><th class="n">Stock</th><th class="n">Mínimo</th>${esAdmin() ? '<th class="n">Costo/u</th><th class="n">Valor</th>' : ""}<th></th></tr>
      ${lista.map(i => `<tr class="${+i.minimo > 0 && +i.stock <= +i.minimo ? "low" : ""}"><td><b>${esc(i.nombre)}</b>${i.proveedor ? `<div class="muted" style="font-size:12px">${esc(i.proveedor)}</div>` : ""}</td>
        <td class="n"><b>${cant(i.stock)}</b> ${esc(i.unidad)}</td><td class="n">${cant(i.minimo)}</td>
        ${esAdmin() ? `<td class="n">${$$(i.costo)}</td><td class="n">${$$(Math.max(0, i.stock) * i.costo)}</td>` : ""}
        <td><div class="row" style="justify-content:flex-end;gap:4px;flex-wrap:nowrap">
          <button class="btn g s" data-ins="compra" data-id="${i.id}">Compra</button><button class="btn o s" data-ins="merma" data-id="${i.id}">Merma</button>
          <button class="btn o s" data-ins="contar" data-id="${i.id}">Contar</button><button class="btn o s" data-ins="hist" data-id="${i.id}" title="Historial">🕑</button>
          <button class="btn o s" data-ins="editar" data-id="${i.id}" title="Editar">✎</button></div></td></tr>`).join("") || `<tr><td colspan=6 class="muted">${INS.length ? "Nada coincide." : "Agrega tus insumos: carnes, tortillas, quesos, bebidas…"}</td></tr>`}
    </table></div>
    <p class="muted">Lo que se vende se descuenta solo, según la receta de cada plato (en <b>Menú y recetas</b>). Usa <b>Contar</b> cuando hagas inventario físico.</p>`;
  $("#fIns").addEventListener("input", e => { filtroIns = e.target.value; const pos = e.target.selectionStart; vInventario(); const f = $("#fIns"); f.focus(); f.setSelectionRange(pos, pos); });
  $("#nuevoIns").addEventListener("click", () => editarInsumo(null));
}
$("#v-inventario").addEventListener("click", async e => {
  const b = e.target.closest("[data-ins]"); if (!b) return;
  const i = INS.find(x => x.id == b.dataset.id); if (!i) return;
  const a = b.dataset.ins;
  if (a === "editar") return editarInsumo(i);
  if (a === "hist") {
    const ms = await DB.movimientos(i.id);
    return ventana(`<div class="in"><h2>${esc(i.nombre)}</h2><p class="muted" style="margin:0">Stock actual: <b>${cant(i.stock)} ${esc(i.unidad)}</b></p><div class="scroll"><table><tr><th>Fecha</th><th>Tipo</th><th class="n">Cantidad</th><th>Nota</th></tr>
      ${ms.map(m => `<tr><td style="white-space:nowrap">${fechaHora(m.creado)}</td><td>${esc(m.tipo)}</td><td class="n" style="color:${m.cantidad < 0 ? "var(--red)" : "var(--ok)"}">${m.cantidad > 0 ? "+" : ""}${cant(m.cantidad)}</td><td>${esc(m.nota)}</td></tr>`).join("") || '<tr><td colspan=4 class="muted">Sin movimientos.</td></tr>'}</table></div></div>`);
  }
  const T = { compra: "Registrar compra", merma: "Registrar merma", contar: "Conteo físico" }[a];
  const w = ventana(`<form><h2>${T} · ${esc(i.nombre)}</h2><p class="muted" style="margin:0">Stock actual: <b>${cant(i.stock)} ${esc(i.unidad)}</b></p>
    ${a === "contar" ? `<label>¿Cuánto hay realmente? (${esc(i.unidad)})<input id="c" inputmode="decimal" required></label>`
      : `<label>Cantidad (${esc(i.unidad)})<input id="c" inputmode="decimal" required></label>`}
    ${a === "compra" ? `<div class="row"><label class="grow">Costo por ${esc(i.unidad)}<input id="cu" inputmode="decimal" placeholder="${esc((+i.costo).toFixed(2))}"></label><label class="grow">o costo total<input id="ct" inputmode="decimal"></label></div>
      ${esAdmin() ? `<label class="chk"><input type="checkbox" id="eg" checked> Anotarlo también en Gastos</label>
      <div class="row" id="egR"><label class="grow">Pagado con<select id="egM">${Object.entries(MET_G).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></label>
        ${CAJA ? '<label class="chk grow" style="align-self:flex-end;padding-bottom:10px"><input type="checkbox" id="egC"> Salió del efectivo de la caja</label>' : ""}</div>` : ""}` : ""}
    <label>${a === "merma" ? "Motivo" : "Nota"} <small>(opcional)</small><input id="nt" maxlength="80" placeholder="${a === "compra" ? "proveedor, factura…" : a === "merma" ? "se dañó, se quemó…" : ""}"></label>
    <button class="btn ${a === "merma" ? "r" : "g"}">Guardar</button></form>`);
  w.querySelector("#c").focus();
  w.querySelector("form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const c = num(w.querySelector("#c").value); if (isNaN(c) || c < 0 || (a !== "contar" && c === 0)) return msg("Escribe una cantidad válida.", true);
    const nota = w.querySelector("#nt").value.trim();
    let m;
    if (a === "compra") {
      let cu = num(w.querySelector("#cu").value); const ct = num(w.querySelector("#ct").value);
      if (isNaN(cu) && !isNaN(ct)) cu = ct / c;
      m = { insumo_id: i.id, tipo: "compra", cantidad: c, costo_unit: isNaN(cu) ? 0 : Math.round(cu * 10000) / 10000, nota };
      const eg = w.querySelector("#eg");
      if (eg && eg.checked) {
        const tot = r2(isNaN(ct) ? m.costo_unit * c : ct);
        if (!(tot > 0)) return msg("Para anotarlo en Gastos escribe el costo.", true);
        const egC = w.querySelector("#egC");
        m.gasto = { fecha: dia(new Date()), categoria: "Compras de insumos", concepto: `${i.nombre} · ${cant(c)} ${i.unidad}${nota ? " · " + nota : ""}`.slice(0, 120), monto: tot, metodo: w.querySelector("#egM").value, proveedor: i.proveedor || "", caja_id: egC && egC.checked && CAJA && w.querySelector("#egM").value === "efectivo" ? CAJA.id : null };
      }
    } else if (a === "merma") m = { insumo_id: i.id, tipo: "merma", cantidad: -c, nota };
    else { const df = Math.round((c - i.stock) * 1000) / 1000; if (!df) { cerrar(); return msg("Coincide, no hay nada que ajustar."); } m = { insumo_id: i.id, tipo: "ajuste", cantidad: df, nota: nota || "Conteo físico" }; }
    const gasto = m.gasto; delete m.gasto;
    try { await DB.movimiento(m); if (gasto) await DB.guardarGasto(gasto); cerrar(); INS = await DB.insumos(); vInventario(); msg(gasto ? "Guardado en inventario y en gastos." : "Guardado."); } catch (x) { falla(x); }
  });
});
function editarInsumo(i) {
  const n = !i; i = i || { nombre: "", unidad: "u", minimo: 0, costo: 0, proveedor: "" };
  const w = ventana(`<form><h2>${n ? "Nuevo insumo" : "Editar insumo"}</h2>
    <label>Nombre<input id="n" maxlength="60" required value="${esc(i.nombre)}"></label>
    <div class="row"><label class="grow">Unidad<select id="u">${["u", "kg", "g", "l", "ml", "paquete", "caja", "funda", "libra"].map(u => `<option ${u === i.unidad ? "selected" : ""}>${u}</option>`).join("")}</select></label>
      <label class="grow">Avisar cuando baje de<input id="mi" inputmode="decimal" value="${esc(i.minimo)}"></label></div>
    <div class="row"><label class="grow">Costo por unidad<input id="co" inputmode="decimal" value="${esc(i.costo)}"></label><label class="grow">Proveedor<input id="pr" maxlength="60" value="${esc(i.proveedor)}"></label></div>
    ${n ? '<p class="muted" style="margin:0">Empieza en 0. Después usa <b>Compra</b> o <b>Contar</b> para poner el stock.</p>' : ""}
    <div class="row">${n ? "" : '<button type="button" class="btn r" id="del">Borrar</button>'}<button class="btn y grow">Guardar</button></div></form>`);
  w.querySelector("form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const d = { id: i.id, nombre: w.querySelector("#n").value.trim(), unidad: w.querySelector("#u").value, minimo: num(w.querySelector("#mi").value) || 0, costo: num(w.querySelector("#co").value) || 0, proveedor: w.querySelector("#pr").value.trim() };
    if (!d.nombre) return;
    try { await DB.guardarInsumo(d); cerrar(); INS = await DB.insumos(); vInventario(); msg("Guardado."); } catch (x) { falla(x); }
  });
  const del = w.querySelector("#del");
  if (del) del.addEventListener("click", async () => {
    if (!confirm(`¿Borrar "${i.nombre}"? También se quita de las recetas y se pierde su historial.`)) return;
    try { await DB.borrarInsumo(i.id); cerrar(); INS = await DB.insumos(); RECS = await DB.recetas(); vInventario(); msg("Borrado."); } catch (x) { falla(x); }
  });
}

// ============================================================
//  MENÚ Y RECETAS
// ============================================================
function costoItem(nombre, opcion) {
  const p = PRODS.find(x => x.nombre.toLowerCase() === String(nombre).toLowerCase()); if (!p) return null;
  const rs = RECS.filter(r => r.producto_id === p.id && (!r.opcion || r.opcion.toLowerCase() === String(opcion || "").toLowerCase()));
  if (!RECS.some(r => r.producto_id === p.id)) return null;
  return rs.reduce((s, r) => { const i = INS.find(x => x.id === r.insumo_id); return s + (i ? r.cantidad * i.costo : 0); }, 0);
}
function costoPlato(p) { // promedio entre las opciones
  if (!RECS.some(r => r.producto_id === p.id)) return null;
  const ops = (p.opciones || []).length ? p.opciones : [""];
  return ops.reduce((s, o) => s + costoItem(p.nombre, o), 0) / ops.length;
}
let verMenu = "platos", buscaMenu = "";
const interruptor = (attr, on, si, no, de) => `<button type="button" class="sw" role="switch" aria-checked="${on}" ${attr} aria-label="${esc(de)}"><i></i>${on ? si : no}</button>`;
function vMenu() {
  const el = $("#v-menu");
  el.innerHTML = `<div class="tipo sub">${[["platos", "Platos"], ["promos", "Promos"], ["recetas", "Recetas"]].map(([k, t]) => `<button type="button" data-ver="${k}" aria-pressed="${k === verMenu}">${t}</button>`).join("")}</div><div id="menuIn"></div>`;
  ({ platos: vPlatos, promos: vPromos, recetas: vRecetas })[verMenu]($("#menuIn"));
}

// ---- platos: prender, apagar, agregar, editar, quitar ----
function vPlatos(el) {
  el.innerHTML = `<div class="row" style="margin-bottom:6px"><h2 class="grow">Platos</h2><button class="btn y" id="nuevoP">+ Agregar plato</button></div>
    <p class="muted" style="margin:0 0 12px">Apaga lo que se acabó y préndelo cuando haya. El menú QR, la app y la página web cambian solos en un minuto.</p>
    <input id="bMenu" placeholder="Buscar plato…" aria-label="Buscar plato" value="${esc(buscaMenu)}" style="max-width:520px;margin-bottom:12px"><div class="two" id="platosL"></div>`;
  $("#nuevoP").addEventListener("click", () => editarPlato(null));
  $("#bMenu").addEventListener("input", e => { buscaMenu = e.target.value; pintarPlatos(); });
  pintarPlatos();
}
const sinTilde = t => String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
function pintarPlatos() {
  const q = sinTilde(buscaMenu.trim()), ps = PRODS.filter(p => sinTilde(p.nombre).includes(q));
  $("#platosL").innerHTML = [...new Set(ps.map(p => p.categoria))].map(c => `<div class="card"><h3>${esc(c)}</h3>${ps.filter(p => p.categoria === c).map(p => {
    const hoy = precio(p), info = [p.dias && p.dias.length ? "Solo " + PICO.listaDias(p.dias).toLowerCase() + (p.activo && !seVende(p) ? " (hoy no sale)" : "") : "", hoy < p.precio ? "En promo ahora" : ""].filter(Boolean).join(" · ");
    return `<div class="pl ${p.activo ? "" : "no"}">${interruptor(`data-on="${p.id}"`, p.activo, "Hay", "No hay", p.nombre)}
      <div class="t"><b>${esc(p.nombre)}</b>${info ? `<small>${esc(info)}</small>` : ""}</div>
      <div class="pr">${$$(hoy)}${hoy < p.precio ? `<s>${$$(p.precio)}</s>` : ""}</div><button class="btn o s" data-edp="${p.id}" aria-label="Editar ${esc(p.nombre)}">Editar</button></div>`; }).join("")}</div>`).join("") || '<p class="muted">No hay platos con ese nombre.</p>';
}
$("#v-menu").addEventListener("click", async e => {
  const t = e.target, b = t.closest("[data-ver],[data-edp],[data-on],[data-pon],[data-edpr]"); if (!b) return;
  const d = b.dataset;
  if (d.ver) { verMenu = d.ver; return vMenu(); }
  if (d.edp) return editarPlato(PRODS.find(p => p.id == d.edp));
  if (d.edpr) return editarPromo(PROMOS.find(p => p.id == d.edpr));
  b.disabled = true;
  try {
    if (d.on) {
      const p = PRODS.find(x => x.id == d.on);
      await DB.prenderProducto(p.id, !p.activo); await cargarMenu(); pintarPlatos(); pintarCats();
      msg(p.activo ? `${p.nombre}: apagado, ya no se puede pedir.` : `${p.nombre}: prendido.`);
    } else {
      const p = PROMOS.find(x => x.id == d.pon);
      await DB.guardarPromo({ ...p, activo: !p.activo }); await cargarMenu(); vMenu(); pintarCats();
      msg(p.activo ? "Promo apagada." : "Promo prendida.");
    }
  } catch (x) { b.disabled = false; falla(x); }
});

// ---- promos: qué días, a qué hora y a qué precio ----
function vPromos(el) {
  if (!PROMOS) { el.innerHTML = '<div class="card"><h2>Promos</h2><p>Para usar esta parte falta correr el archivo <b>puesta-a-punto.sql</b> en Supabase.</p></div>'; return; }
  el.innerHTML = `<div class="row" style="margin-bottom:6px"><h2 class="grow">Promos</h2><button class="btn y" id="nuevaPr">+ Agregar promo</button></div>
    <p class="muted" style="margin:0 0 12px">El precio baja solo los días y horas que escojas, y vuelve al normal cuando termina.</p>
    <div class="card">${PROMOS.map(p => {
      const ps = p.platos.map(x => ({ x, p: PRODS.find(y => y.id === x.id) })).filter(o => o.p);
      return `<div class="pl ${p.activo ? "" : "no"}">${interruptor(`data-pon="${p.id}"`, p.activo, "Prendida", "Apagada", p.nombre)}
        <div class="t"><b>${esc(p.nombre)}</b><small>${esc(PICO.cuando(p))}${PICO.toca(p) ? ' <span class="pill listo">Corriendo ahora</span>' : ""}</small>
        <small>${ps.length ? ps.map(o => `${esc(o.p.nombre)} a <b style="display:inline">${$$(o.x.precio)}</b> (normal ${$$(o.p.precio)})`).join("<br>") : "Solo anuncio en la página web"}</small></div>
        <button class="btn o s" data-edpr="${p.id}" aria-label="Editar ${esc(p.nombre)}">Editar</button></div>`; }).join("") || '<p class="muted" style="margin:0">Todavía no hay promos.</p>'}</div>`;
  $("#nuevaPr").addEventListener("click", () => editarPromo(null));
}
// Botones de lunes a domingo; leer() devuelve los días marcados
const botonesDias = dias => `<div class="opts dias">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button type="button" data-dia="${d}" aria-pressed="${dias.includes(d)}" aria-label="${PICO.DIAS[d]}">${PICO.DIAS[d].slice(0, 3)}</button>`).join("")}</div>`;
function usarDias(w) {
  w.querySelector(".dias").addEventListener("click", e => { const b = e.target.closest("[data-dia]"); if (b) b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true"); });
  return () => [...w.querySelectorAll("[data-dia][aria-pressed=true]")].map(b => +b.dataset.dia);
}
const TODOS = [0, 1, 2, 3, 4, 5, 6];
function editarPromo(p) {
  const n = !p; p = p || { nombre: "", dias: [], desde: "", hasta: "", platos: [], activo: true };
  let filas = p.platos.filter(x => PRODS.some(y => y.id === x.id)).map(x => ({ id: x.id, precio: String(x.precio).replace(".", ",") }));
  if (n) filas.push({ id: 0, precio: "" });
  const w = ventana(`<form><h2>${n ? "Nueva promo" : "Editar promo"}</h2>
    <label>Nombre <small>Así la ve el cliente.</small><input id="n" maxlength="60" required placeholder="Ej. Tacos a $1,25" value="${esc(p.nombre)}"></label>
    <div class="campo">¿Qué días?${botonesDias(p.dias.length ? p.dias : n ? [] : TODOS)}</div>
    <div class="row"><label class="grow">Desde <small>Vacío: todo el día</small><input id="d" type="time" value="${esc((p.desde || "").slice(0, 5))}"></label>
      <label class="grow">Hasta <small>Vacío: hasta cerrar</small><input id="h" type="time" value="${esc((p.hasta || "").slice(0, 5))}"></label></div>
    <div class="campo">Platos y precio de promo <small>Si no pones platos, solo sale como anuncio en la página web.</small></div>
    <div id="pp" style="display:flex;flex-direction:column;gap:8px"></div>
    <div><button type="button" class="btn o s" id="addP">+ Otro plato</button></div>
    <div class="row">${n ? "" : '<button type="button" class="btn r" id="del">Quitar</button>'}<button class="btn y grow">Guardar</button></div></form>`);
  const dias = usarDias(w);
  const pintar = () => {
    w.querySelector("#pp").innerHTML = filas.map((f, k) => `<div class="pp"><select class="grow" data-k="${k}" aria-label="Plato"><option value="">Escoge un plato…</option>${[...new Set(PRODS.map(x => x.categoria))].map(c => `<optgroup label="${esc(c)}">${PRODS.filter(x => x.categoria === c).map(x => `<option value="${x.id}" ${x.id === f.id ? "selected" : ""}>${esc(x.nombre)} (${$$(x.precio)})</option>`).join("")}</optgroup>`).join("")}</select>
      <input data-k="${k}" inputmode="decimal" placeholder="Precio" aria-label="Precio de promo" value="${esc(f.precio)}"><button type="button" class="btn o s" data-rm="${k}" aria-label="Quitar plato">×</button></div>`).join("");
  };
  pintar();
  const pp = w.querySelector("#pp");
  pp.addEventListener("input", e => { const f = filas[+e.target.dataset.k]; if (e.target.tagName === "SELECT") f.id = +e.target.value; else f.precio = e.target.value; });
  pp.addEventListener("click", e => { const b = e.target.closest("[data-rm]"); if (b) { filas.splice(+b.dataset.rm, 1); pintar(); } });
  w.querySelector("#addP").addEventListener("click", () => { filas.push({ id: 0, precio: "" }); pintar(); });
  w.querySelector("form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const nombre = w.querySelector("#n").value.trim(), ds = dias(), desde = w.querySelector("#d").value, hasta = w.querySelector("#h").value;
    if (!nombre) return msg("Escribe el nombre de la promo.", true);
    if (!ds.length) return msg("Marca al menos un día.", true);
    if (desde && hasta && hasta <= desde) return msg("La hora de fin debe ser después de la de inicio.", true);
    const platos = [];
    for (const f of filas) {
      if (!f.id && !String(f.precio).trim()) continue;
      const pr = PRODS.find(x => x.id === f.id), v = num(f.precio);
      if (!pr) return msg("Escoge el plato de cada precio.", true);
      if (!(v > 0)) return msg(`Escribe el precio de promo de ${pr.nombre}.`, true);
      if (v >= +pr.precio) return msg(`${pr.nombre} cuesta ${$$(pr.precio)}: el precio de promo tiene que ser menor.`, true);
      if (platos.some(x => x.id === f.id)) return msg(`${pr.nombre} está repetido.`, true);
      platos.push({ id: f.id, precio: r2(v) });
    }
    try { await DB.guardarPromo({ id: p.id, nombre, dias: ds.length === 7 ? [] : ds, desde: desde || null, hasta: hasta || null, platos, activo: p.activo }); await cargarMenu(); cerrar(); vMenu(); pintarCats(); msg("Promo guardada."); } catch (x) { falla(x); }
  });
  const del = w.querySelector("#del");
  if (del) del.addEventListener("click", async () => {
    if (!confirm(`¿Quitar la promo "${p.nombre}"? Si solo quieres pausarla, apágala.`)) return;
    try { await DB.borrarPromo(p.id); await cargarMenu(); cerrar(); vMenu(); pintarCats(); msg("Promo quitada."); } catch (x) { falla(x); }
  });
}

// ---- recetas y costos ----
function vRecetas(el) {
  const cats = [...new Set(PRODS.map(p => p.categoria))];
  el.innerHTML = `<h2>Recetas y costos</h2>
    <p class="muted">La receta dice qué insumos lleva cada plato; con eso se descuenta el inventario y se calcula el costo.</p>
    ${cats.map(c => `<div class="card scroll" style="margin-bottom:12px"><h3>${esc(c)}</h3><table><tr><th>Plato</th><th class="n">Precio</th><th class="n">Costo</th><th class="n">Margen</th><th></th></tr>
      ${PRODS.filter(p => p.categoria === c).map(p => { const co = costoPlato(p), base = sinIva(p.precio), m = co == null ? null : (base - co) / base;
        return `<tr style="${p.activo ? "" : "opacity:.5"}"><td><b>${esc(p.nombre)}</b>${p.activo ? "" : ' <span class="pill">apagado</span>'}${(p.opciones || []).length ? `<div class="muted" style="font-size:12px">${p.opciones.length} opciones</div>` : ""}</td>
        <td class="n">${$$(p.precio)}</td><td class="n">${co == null ? '<span class="muted">sin receta</span>' : $$(co)}</td>
        <td class="n" style="color:${m == null ? "" : m < 0.5 ? "var(--red)" : "var(--ok)"};font-weight:700">${m == null ? "" : Math.round(m * 100) + "%"}</td>
        <td><button class="btn o s" data-edp="${p.id}">Editar</button></td></tr>`; }).join("")}</table></div>`).join("")}
    <p class="muted">Margen = (precio sin IVA − costo) ÷ precio sin IVA.</p>`;
}
function editarPlato(p) {
  const n = !p; p = p || { nombre: "", categoria: "", precio: "", opciones: [], activo: true, orden: Math.max(0, ...PRODS.map(x => +x.orden || 0)) + 1 };
  let filas = RECS.filter(r => r.producto_id === p.id).map(r => ({ insumo_id: r.insumo_id, opcion: r.opcion, cantidad: r.cantidad }));
  const cats = [...new Set(PRODS.map(x => x.categoria))];
  const w = ventana(`<form><h2>${n ? "Nuevo plato" : esc(p.nombre)}</h2>
    <label>Nombre<input id="n" maxlength="60" required value="${esc(p.nombre)}"></label>
    <div class="row" style="align-items:flex-end"><label class="grow">Categoría<select id="c">${cats.map(c => `<option ${c === p.categoria ? "selected" : ""}>${esc(c)}</option>`).join("")}<option value="">+ Otra categoría…</option></select></label>
      <label style="width:130px">Precio con IVA<input id="p" inputmode="decimal" required placeholder="0,00" value="${esc(String(p.precio).replace(".", ","))}"></label></div>
    <label id="cnL" ${cats.length ? "hidden" : ""}>Nombre de la categoría nueva<input id="cn" maxlength="30"></label>
    <label>Descripción <small>${p.clave ? "La web ya tiene una. Escribe aquí solo si quieres cambiarla." : "Qué trae el plato (opcional)."}</small><textarea id="de" maxlength="200" rows="2">${esc(p.descripcion || "")}</textarea></label>
    <label>Sabores u opciones <small>Separados por coma. Ej.: Pollo, Res, Al pastor. Vacío si no se escoge nada.</small><input id="o" value="${esc((p.opciones || []).join(", "))}"></label>
    <div class="campo">¿Qué días se vende?${botonesDias(p.dias && p.dias.length ? p.dias : TODOS)}</div>
    <label class="chk"><input type="checkbox" id="a" ${p.activo ? "checked" : ""}> Hay (el cliente lo puede pedir)</label>
    <details ${verMenu === "recetas" ? "open" : ""}><summary style="cursor:pointer;font-weight:700;padding:6px 0">Receta (para el inventario)</summary>
    ${INS.length ? "" : '<p class="muted" style="margin:0">Primero agrega insumos en Inventario.</p>'}
    <div class="scroll"><table class="rec" id="rec"></table></div>
    <div class="row"><button type="button" class="btn o s" id="addR" ${INS.length ? "" : "disabled"}>+ Insumo</button><span class="grow"></span><b id="cost"></b></div></details>
    <div class="row">${n ? "" : '<button type="button" class="btn r" id="del">Quitar del menú</button>'}<button class="btn y grow">Guardar</button></div></form>`);
  const dias = usarDias(w);
  w.querySelector("#c").addEventListener("change", e => { w.querySelector("#cnL").hidden = !!e.target.value; if (!e.target.value) w.querySelector("#cn").focus(); });
  const opsDe = () => [...new Set(w.querySelector("#o").value.split(",").map(s => s.trim().slice(0, 40)).filter(Boolean))];
  function pintar() {
    const ops = opsDe();
    w.querySelector("#rec").innerHTML = filas.length ? `<tr><th>Insumo</th><th>Cuándo</th><th>Cantidad</th><th></th></tr>` + filas.map((f, k) => {
      const i = INS.find(x => x.id === f.insumo_id);
      return `<tr><td><select data-k="${k}" data-f="insumo_id">${INS.map(x => `<option value="${x.id}" ${x.id === f.insumo_id ? "selected" : ""}>${esc(x.nombre)}</option>`).join("")}</select></td>
      <td><select data-k="${k}" data-f="opcion"><option value="">Siempre</option>${[...new Set([...ops, f.opcion].filter(Boolean))].map(o => `<option ${o === f.opcion ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></td>
      <td><div class="row" style="flex-wrap:nowrap;gap:4px"><input data-k="${k}" data-f="cantidad" inputmode="decimal" value="${esc(f.cantidad)}" style="width:80px"><span class="muted">${esc(i ? i.unidad : "")}</span></div></td>
      <td><button type="button" class="btn o s" data-rm="${k}">×</button></td></tr>`; }).join("") : '<tr><td class="muted">Sin receta: no descuenta inventario.</td></tr>';
    costo();
  }
  function costo() {
    const ops = opsDe(), lista = ops.length ? ops : [""];
    const c = filas.length ? lista.reduce((s, o) => s + filas.filter(f => !f.opcion || f.opcion === o).reduce((t, f) => { const i = INS.find(x => x.id === f.insumo_id); return t + (i ? (num(f.cantidad) || 0) * i.costo : 0); }, 0), 0) / lista.length : null;
    const pr = num(w.querySelector("#p").value);
    w.querySelector("#cost").textContent = c == null ? "" : `Costo ${ops.length ? "promedio " : ""}${$$(c)}` + (pr > 0 ? ` · margen ${Math.round((sinIva(pr) - c) / sinIva(pr) * 100)}%` : "");
  }
  pintar();
  w.querySelector("#rec").addEventListener("change", e => { const t = e.target; if (!t.dataset.f) return; const f = filas[+t.dataset.k]; f[t.dataset.f] = t.dataset.f === "insumo_id" ? +t.value : t.value; pintar(); });
  w.querySelector("#rec").addEventListener("input", e => { const t = e.target; if (t.dataset.f === "cantidad") { filas[+t.dataset.k].cantidad = t.value; costo(); } });
  w.querySelector("#rec").addEventListener("click", e => { const b = e.target.closest("[data-rm]"); if (b) { filas.splice(+b.dataset.rm, 1); pintar(); } });
  w.querySelector("#addR").addEventListener("click", () => { filas.push({ insumo_id: INS[0].id, opcion: "", cantidad: "1" }); pintar(); });
  w.querySelector("#o").addEventListener("change", pintar);
  w.querySelector("#p").addEventListener("input", costo);
  w.querySelector("form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const pr = num(w.querySelector("#p").value);
    if (isNaN(pr) || pr < 0) return msg("Escribe el precio.", true);
    const nombre = w.querySelector("#n").value.trim(), categoria = w.querySelector("#c").value || w.querySelector("#cn").value.trim(), ds = dias();
    if (!nombre) return msg("Escribe el nombre del plato.", true);
    if (PRODS.some(x => x.id !== p.id && x.nombre.toLowerCase() === nombre.toLowerCase())) return msg("Ya existe un plato con ese nombre.", true);
    if (!categoria) { w.querySelector("#cn").focus(); return msg("Escribe la categoría.", true); }
    if (!ds.length) return msg("Marca al menos un día. Si no hay, apágalo.", true);
    const rec = filas.map(f => ({ insumo_id: f.insumo_id, opcion: f.opcion, cantidad: num(f.cantidad) }));
    if (rec.some(f => !(f.cantidad > 0))) return msg("Revisa las cantidades de la receta.", true);
    const vistos = new Set(); for (const f of rec) { const k = f.insumo_id + "|" + f.opcion; if (vistos.has(k)) return msg("Hay un insumo repetido en la receta.", true); vistos.add(k); }
    const d = { id: p.id, nombre, categoria, descripcion: w.querySelector("#de").value.trim(), dias: ds.length === 7 ? [] : ds, precio: r2(pr), opciones: opsDe(), activo: w.querySelector("#a").checked, orden: p.orden };
    try {
      await DB.guardarProducto(d);
      await cargarMenu();
      const g = PRODS.find(x => x.nombre === d.nombre);
      if (g) await DB.guardarReceta(g.id, rec);
      RECS = await DB.recetas(); cerrar(); vMenu(); pintarCats(); msg("Guardado.");
    } catch (x) { falla(x); }
  });
  const del = w.querySelector("#del");
  if (del) del.addEventListener("click", async () => {
    if (!confirm(`¿Quitar "${p.nombre}" del menú para siempre, con su receta? Las ventas pasadas no se tocan. Si solo se acabó por hoy, mejor apágalo.`)) return;
    try { await DB.borrarProducto(p.id); await cargarMenu(); RECS = await DB.recetas(); cerrar(); vMenu(); pintarCats(); msg("Plato quitado."); } catch (x) { falla(x); }
  });
}

// ============================================================
//  REPORTES
// ============================================================
let rango = "hoy", desdeC = "", hastaC = "";
function rangoFechas() {
  const h = hoy0(), d = n => { const x = new Date(h); x.setDate(x.getDate() + n); return x; };
  if (rango === "hoy") return [h, d(1), "Hoy"];
  if (rango === "ayer") return [d(-1), h, "Ayer"];
  if (rango === "7") return [d(-6), d(1), "Últimos 7 días"];
  if (rango === "30") return [d(-29), d(1), "Últimos 30 días"];
  if (rango === "mes") return [new Date(h.getFullYear(), h.getMonth(), 1), d(1), "Este mes"];
  if (rango === "mesant") return [new Date(h.getFullYear(), h.getMonth() - 1, 1), new Date(h.getFullYear(), h.getMonth(), 1), "Mes pasado"];
  const a = desdeC ? new Date(desdeC + "T00:00") : h, b = hastaC ? new Date(hastaC + "T00:00") : h; b.setDate(b.getDate() + 1);
  return [a, b, "Del " + fecha(a) + " al " + fecha(new Date(b - 864e5))];
}
const barras = (obj, fmt) => { const es = Object.entries(obj).sort((a, b) => b[1] - a[1]); const mx = Math.max(1, ...es.map(e => e[1])); return es.map(([k, v]) => `<div class="bar"><span title="${esc(k)}">${esc(k)}</span><i style="width:${Math.max(1, v / mx * 100) * 0.6}%"></i><em>${fmt(v)}</em></div>`).join("") || '<p class="muted">Sin datos.</p>'; };
const csvN = v => (Math.round(v * 100) / 100).toFixed(2).replace(".", ",");
function bajar(nombre, filas) {
  const txt = "﻿" + filas.map(f => f.map(c => { let s = String(c ?? ""); if (/^[=+\-@\t]/.test(s) && !/^-?[\d,.]+$/.test(s)) s = "'" + s; /* que Excel no lo tome como fórmula */ return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(";")).join("\r\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([txt], { type: "text/csv;charset=utf-8" })); a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
}
async function vReportes() {
  const el = $("#v-reportes");
  const [a, b, titulo] = rangoFechas();
  el.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 class="grow">Reportes</h2>
    <select id="rg" style="width:auto">${[["hoy", "Hoy"], ["ayer", "Ayer"], ["7", "Últimos 7 días"], ["30", "Últimos 30 días"], ["mes", "Este mes"], ["mesant", "Mes pasado"], ["fechas", "Elegir fechas…"]].map(([k, t]) => `<option value="${k}" ${k === rango ? "selected" : ""}>${t}</option>`).join("")}</select>
    <span id="fechas" class="row" ${rango === "fechas" ? "" : "hidden"}><input type="date" id="d1" value="${desdeC}" style="width:auto"><input type="date" id="d2" value="${hastaC}" style="width:auto"></span></div>
    <p class="muted">Cargando…</p>`;
  $("#rg").addEventListener("change", e => { rango = e.target.value; vReportes(); });
  ["d1", "d2"].forEach(k => $("#" + k).addEventListener("change", e => { if (k === "d1") desdeC = e.target.value; else hastaC = e.target.value; vReportes(); }));
  let vs, gs = [], cm = [];
  try { [vs, gs, cm] = await Promise.all([DB.ventasRango(a, b), esAdmin() ? DB.gastosRango(a, b) : [], esAdmin() ? DB.cajaMovsRango(a, b) : []]); } catch (e) { return falla(e); }
  const gasCat = {};
  gs.forEach(g => gasCat[g.categoria] = (gasCat[g.categoria] || 0) + +g.monto);
  cm.filter(m => m.tipo === "gasto").forEach(m => gasCat["Gastos de caja"] = (gasCat["Gastos de caja"] || 0) + +m.monto);
  const gasT = r2(Object.values(gasCat).reduce((x, y) => x + y, 0));
  window.__ventas = vs;
  const ok = vs.filter(v => v.pagado && !v.anulada), anu = vs.filter(v => v.anulada), pend = vs.filter(v => !v.pagado && !v.anulada);
  const total = ok.reduce((s, v) => s + +v.total, 0), base = sinIva(total), iva = r2(total - base);
  const met = {}, ori = {}, hor = {}, dia = {}, prod = {};
  let costoT = 0, sinRec = 0;
  ok.forEach(v => {
    met[METODO[v.metodo] || v.metodo] = (met[METODO[v.metodo] || v.metodo] || 0) + +v.total;
    ori[ORIGEN[v.origen] || v.origen] = (ori[ORIGEN[v.origen] || v.origen] || 0) + +v.total;
    const t = new Date(v.creado), hk = String(t.getHours()).padStart(2, "0") + ":00";
    hor[hk] = (hor[hk] || 0) + +v.total;
    const dk = t.toLocaleDateString("es-EC", { weekday: "short", day: "2-digit", month: "short" });
    dia[t.toDateString()] = dia[t.toDateString()] || { k: dk, t: 0, n: 0, d: t };
    dia[t.toDateString()].t += +v.total; dia[t.toDateString()].n++;
    (v.items || []).forEach(it => {
      const q = +it.q || 1, pr = (+it.p || 0) * q, c = costoItem(it.n, it.o);
      const P = prod[it.n] = prod[it.n] || { q: 0, t: 0, c: 0, sin: false };
      P.q += q; P.t += pr;
      if (c == null) { P.sin = true; sinRec += pr; } else { P.c += c * q; costoT += c * q; }
    });
  });
  const horas = Object.fromEntries(Object.entries(hor).sort());
  const prods = Object.entries(prod).sort((x, y) => y[1].t - x[1].t);
  el.innerHTML = el.innerHTML.replace('<p class="muted">Cargando…</p>', "") + `
    <p class="muted" style="margin-top:-6px">${esc(titulo)} · solo comandas cobradas</p>
    <div class="kpis">
      <div class="kpi hl"><small>Ventas (con IVA)</small><b>${$$(total)}</b></div>
      <div class="kpi"><small>Comandas</small><b>${ok.length}</b></div>
      <div class="kpi"><small>Ticket promedio</small><b>${$$(ok.length ? total / ok.length : 0)}</b></div>
      <div class="kpi"><small>Subtotal sin IVA</small><b>${$$(base)}</b></div>
      <div class="kpi"><small>IVA 15% cobrado</small><b>${$$(iva)}</b></div>
      <div class="kpi"><small>Costo de insumos</small><b>${$$(costoT)}</b>${sinRec ? `<div class="muted" style="font-size:12px">${$$(sinRec)} en platos sin receta</div>` : ""}</div>
      <div class="kpi"><small>Ganancia bruta</small><b>${$$(base - costoT - sinIva(sinRec))}</b><div class="muted" style="font-size:12px">sin IVA, sin contar platos sin receta</div></div>
      <div class="kpi"><small>Anuladas</small><b>${anu.length}</b><div class="muted" style="font-size:12px">${$$(anu.reduce((s, v) => s + +v.total, 0))}</div></div>
      ${esAdmin() ? `<div class="kpi"><small>Gastos del negocio</small><b>${$$(gasT)}</b><div class="muted" style="font-size:12px">sueldos, arriendo, compras…</div></div>
      <div class="kpi hl ${base - gasT >= 0 ? "up" : "down"}"><small>Te queda (ventas sin IVA − gastos)</small><b>${$$(base - gasT)}</b></div>` : ""}
      ${pend.length ? `<div class="kpi" style="background:#ffe1e1"><small>Sin cobrar</small><b>${pend.length}</b><div class="muted" style="font-size:12px">${$$(pend.reduce((s, v) => s + +v.total, 0))}</div></div>` : ""}
    </div>
    <div class="two">
      ${esAdmin() ? `<div class="card"><h3>Gastos por categoría</h3>${barras(gasCat, $$)}</div>` : ""}
      <div class="card"><h3>Por forma de pago</h3>${barras(met, $$)}</div>
      <div class="card"><h3>De dónde vienen</h3>${barras(ori, $$)}</div>
      <div class="card"><h3>Por hora</h3>${Object.entries(horas).map(([k, v]) => { const mx = Math.max(...Object.values(horas)); return `<div class="bar"><span>${k}</span><i style="width:${v / mx * 60}%"></i><em>${$$(v)}</em></div>`; }).join("") || '<p class="muted">Sin datos.</p>'}</div>
      ${Object.keys(dia).length > 1 ? `<div class="card"><h3>Por día</h3><table><tr><th>Día</th><th class="n">Comandas</th><th class="n">Ventas</th></tr>${Object.values(dia).sort((x, y) => x.d - y.d).map(d => `<tr><td>${esc(d.k)}</td><td class="n">${d.n}</td><td class="n">${$$(d.t)}</td></tr>`).join("")}</table></div>` : ""}
    </div>
    <div class="card scroll" style="margin-top:14px"><div class="row"><h3 class="grow">Platos más vendidos</h3><button class="btn o s" id="csvP">Descargar Excel (CSV)</button></div>
      <table><tr><th>Plato</th><th class="n">Cant.</th><th class="n">Ventas</th><th class="n">Costo</th><th class="n">Margen</th></tr>
      ${prods.map(([n, P]) => { const bs = sinIva(P.t); return `<tr><td>${esc(n)}</td><td class="n">${P.q}</td><td class="n">${$$(P.t)}</td><td class="n">${P.sin ? '<span class="muted">sin receta</span>' : $$(P.c)}</td><td class="n">${P.sin || !bs ? "" : Math.round((bs - P.c) / bs * 100) + "%"}</td></tr>`; }).join("") || '<tr><td colspan=5 class="muted">Sin ventas en estas fechas.</td></tr>'}</table></div>
    <details class="card scroll" style="margin-top:14px"><summary class="row" style="cursor:pointer"><h3 class="grow">Comandas (${vs.length})</h3><button class="btn o s" id="csvV" type="button">Descargar Excel (CSV)</button></summary>
      <table><tr><th>Hora</th><th>Dónde</th><th>Origen</th><th>Pago</th><th>Cliente</th><th class="n">Total</th><th></th></tr>
      ${vs.slice().reverse().slice(0, 200).map(v => `<tr style="${v.anulada ? "opacity:.55;text-decoration:line-through" : ""}"><td style="white-space:nowrap">${Object.keys(dia).length > 1 ? fecha(v.creado) + " " : ""}${hora(v.creado)}</td><td>${esc(donde(v))}</td><td>${esc(ORIGEN[v.origen] || v.origen)}</td>
        <td>${v.anulada ? "Anulada" : esc(METODO[v.metodo] || v.metodo)}</td><td>${esc((v.cliente && v.cliente.id) ? v.cliente.nombre + " · " + v.cliente.id : "")}</td><td class="n">${$$(v.total)}</td>
        <td><button class="btn o s" data-tk="${esc(v.id)}">Ticket</button>${!v.anulada ? ` <button class="btn o s" data-anular="${esc(v.id)}">Anular</button>` : ""}</td></tr>`).join("") || '<tr><td colspan=7 class="muted">Sin comandas.</td></tr>'}
      </table>${vs.length > 200 ? `<p class="muted">Mostrando las últimas 200 de ${vs.length}. El CSV las trae todas.</p>` : ""}</details>`;
  $("#rg").addEventListener("change", e => { rango = e.target.value; vReportes(); });
  ["d1", "d2"].forEach(k => $("#" + k).addEventListener("change", e => { if (k === "d1") desdeC = e.target.value; else hastaC = e.target.value; vReportes(); }));
  const sufijo = a.toISOString().slice(0, 10);
  $("#csvP").addEventListener("click", () => bajar(`platos-${sufijo}.csv`, [["Plato", "Cantidad", "Ventas con IVA", "Ventas sin IVA", "Costo"], ...prods.map(([n, P]) => [n, P.q, csvN(P.t), csvN(sinIva(P.t)), P.sin ? "" : csvN(P.c)])]));
  $("#csvV").addEventListener("click", () => bajar(`comandas-${sufijo}.csv`, [["Fecha", "Hora", "Origen", "Tipo", "Mesa", "Nombre", "Platos", "Total", "Sin IVA", "IVA", "Forma de pago", "Estado", "Cédula/RUC", "Cliente", "Correo", "Motivo anulación"],
    ...vs.map(v => [new Date(v.creado).toLocaleDateString("es-EC"), hora(v.creado), ORIGEN[v.origen] || v.origen, v.tipo, v.mesa, v.nombre, (v.items || []).map(it => `${it.q}x ${it.n}${it.o ? " (" + it.o + ")" : ""}`).join(", "),
      csvN(v.total), csvN(sinIva(v.total)), csvN(v.total - sinIva(v.total)), METODO[v.metodo] || v.metodo, v.anulada ? "Anulada" : v.pagado ? "Cobrada" : "Sin cobrar", (v.cliente || {}).id || "", (v.cliente || {}).nombre || "", (v.cliente || {}).correo || "", v.motivo])]));
}

// ============================================================
//  GASTOS (solo dueño)
// ============================================================
let gRango = "mes", gDesde = "", gHasta = "", gCat = "";
function rangoDe(k, d1, d2) { const g = rango, x = desdeC, y = hastaC; rango = k; desdeC = d1; hastaC = d2; const r = rangoFechas(); rango = g; desdeC = x; hastaC = y; return r; }
const selRango = (id, val) => `<select id="${id}" style="width:auto">${[["hoy", "Hoy"], ["ayer", "Ayer"], ["7", "Últimos 7 días"], ["30", "Últimos 30 días"], ["mes", "Este mes"], ["mesant", "Mes pasado"], ["fechas", "Elegir fechas…"]].map(([k, t]) => `<option value="${k}" ${k === val ? "selected" : ""}>${t}</option>`).join("")}</select>`;
const empNom = id => { const e = EMPS.find(x => x.id === id); return e ? e.nombre : ""; };

async function vGastos() {
  const el = $("#v-gastos");
  const [a, b, titulo] = rangoDe(gRango, gDesde, gHasta);
  let gs, cm;
  try { [gs, cm] = await Promise.all([DB.gastosRango(a, b), DB.cajaMovsRango(a, b)]); } catch (e) { return falla(e); }
  const cajaG = cm.filter(m => m.tipo === "gasto");
  const porCat = {};
  gs.forEach(g => porCat[g.categoria] = (porCat[g.categoria] || 0) + +g.monto);
  const cajaT = r2(cajaG.reduce((x, m) => x + +m.monto, 0));
  if (cajaT) porCat["Gastos de caja"] = cajaT;
  const total = r2(Object.values(porCat).reduce((x, y) => x + y, 0));
  const sue = r2(porCat["Sueldos y personal"] || 0);
  const lista = gs.filter(g => !gCat || g.categoria === gCat);
  el.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 class="grow">Gastos</h2>${selRango("gRg", gRango)}
      <span class="row" ${gRango === "fechas" ? "" : "hidden"}><input type="date" id="gd1" value="${gDesde}" style="width:auto"><input type="date" id="gd2" value="${gHasta}" style="width:auto"></span>
      <button class="btn y" id="nuevoG">+ Anotar gasto</button></div>
    <p class="muted" style="margin-top:-6px">${esc(titulo)}</p>
    <div class="kpis">
      <div class="kpi hl"><small>Total gastado</small><b>${$$(total)}</b></div>
      <div class="kpi"><small>Sueldos y personal</small><b>${$$(sue)}</b></div>
      <div class="kpi"><small>Compras de insumos</small><b>${$$(porCat["Compras de insumos"] || 0)}</b></div>
      <div class="kpi"><small>Gastos de caja</small><b>${$$(cajaT)}</b><div class="muted" style="font-size:12px">anotados al cerrar caja</div></div>
    </div>
    <div class="two">
      <div class="card"><h3>Por categoría</h3>${barras(porCat, $$)}</div>
      <div class="card"><h3>Gastos fijos de cada mes</h3><p class="muted" style="margin:4px 0 8px">Para no olvidarte: toca uno para anotarlo con la fecha de hoy.</p>
        <div class="opts">${["Arriendo", "Luz, agua e internet", "IESS", "Gas", "Impuestos (SRI)"].map(c => `<button type="button" data-gfijo="${esc(c)}">${esc(c)}</button>`).join("")}</div></div>
    </div>
    <div class="card scroll" style="margin-top:14px"><div class="row"><h3 class="grow">Detalle</h3>
        <select id="gCat" style="width:auto"><option value="">Todas las categorías</option>${CATS_G.map(c => `<option ${c === gCat ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
        <button class="btn o s" id="csvG">Descargar Excel (CSV)</button></div>
      <table><tr><th>Fecha</th><th>Categoría</th><th>Concepto</th><th>Pago</th><th class="n">Monto</th><th></th></tr>
      ${lista.map(g => `<tr><td style="white-space:nowrap">${fecha(g.fecha + "T12:00")}</td><td>${esc(g.categoria)}</td>
        <td>${esc(g.concepto)}${g.empleado_id ? `<div class="muted" style="font-size:12px">👤 ${esc(empNom(g.empleado_id))}</div>` : ""}${g.proveedor ? `<div class="muted" style="font-size:12px">${esc(g.proveedor)}</div>` : ""}</td>
        <td>${esc(MET_G[g.metodo] || g.metodo)}${g.caja_id ? '<div class="muted" style="font-size:12px">de la caja</div>' : ""}</td><td class="n"><b>${$$(g.monto)}</b></td>
        <td><button class="btn o s" data-gedit="${g.id}" title="Editar">✎</button></td></tr>`).join("")}
      ${!gCat ? cajaG.map(m => `<tr><td style="white-space:nowrap">${fecha(m.creado)}</td><td>Gastos de caja</td><td>${esc(m.concepto)}</td><td>Efectivo<div class="muted" style="font-size:12px">de la caja</div></td><td class="n"><b>${$$(m.monto)}</b></td><td></td></tr>`).join("") : ""}
      ${!lista.length && (gCat || !cajaG.length) ? '<tr><td colspan=6 class="muted">No hay gastos en estas fechas. Anota arriendo, luz, gas, compras, sueldos…</td></tr>' : ""}</table></div>`;
  $("#gRg").addEventListener("change", e => { gRango = e.target.value; vGastos(); });
  ["gd1", "gd2"].forEach(k => $("#" + k).addEventListener("change", e => { if (k === "gd1") gDesde = e.target.value; else gHasta = e.target.value; vGastos(); }));
  $("#gCat").addEventListener("change", e => { gCat = e.target.value; vGastos(); });
  $("#nuevoG").addEventListener("click", () => editarGasto(null));
  $("#csvG").addEventListener("click", () => bajar(`gastos-${dia(a)}.csv`, [["Fecha", "Categoría", "Concepto", "Empleado", "Proveedor", "Forma de pago", "De la caja", "Monto"],
    ...gs.map(g => [g.fecha, g.categoria, g.concepto, empNom(g.empleado_id), g.proveedor, MET_G[g.metodo] || g.metodo, g.caja_id ? "Sí" : "", csvN(+g.monto)]),
    ...cajaG.map(m => [dia(m.creado), "Gastos de caja", m.concepto, "", "", "Efectivo", "Sí", csvN(+m.monto)])]));
  el.querySelectorAll("[data-gfijo]").forEach(x => x.addEventListener("click", () => editarGasto(null, { categoria: x.dataset.gfijo })));
  el.querySelectorAll("[data-gedit]").forEach(x => x.addEventListener("click", () => editarGasto(gs.find(g => g.id == x.dataset.gedit))));
}

function editarGasto(g, preset) {
  const n = !g;
  g = g || { fecha: dia(new Date()), categoria: "Otros", concepto: "", monto: "", metodo: "efectivo", proveedor: "", empleado_id: null, ...(preset || {}) };
  const w = ventana(`<form><h2>${n ? "Anotar gasto" : "Editar gasto"}</h2>
    <div class="row"><label class="grow">Monto<input id="gm" inputmode="decimal" required value="${esc(g.monto)}" placeholder="0,00"></label>
      <label class="grow">Fecha<input id="gf" type="date" required value="${esc(g.fecha)}"></label></div>
    <label>Categoría<select id="gc">${CATS_G.map(c => `<option ${c === g.categoria ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
    <label>Concepto<input id="gco" maxlength="120" value="${esc(g.concepto)}" placeholder="ej. luz de noviembre, 3 cilindros de gas…"></label>
    <div class="row"><label class="grow">Pagado con<select id="gme">${Object.entries(MET_G).map(([k, t]) => `<option value="${k}" ${k === g.metodo ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="grow">Proveedor <small>(opcional)</small><input id="gp" maxlength="60" value="${esc(g.proveedor)}"></label></div>
    <label id="geL">Empleado <small>(si es un pago a alguien del personal)</small><select id="ge"><option value="">—</option>${EMPS.map(e => `<option value="${e.id}" ${e.id === g.empleado_id ? "selected" : ""}>${esc(e.nombre)}${e.activo ? "" : " (ya no trabaja)"}</option>`).join("")}</select></label>
    ${n && CAJA ? '<label class="chk"><input type="checkbox" id="gcj"> Salió del efectivo de la caja (se resta en el cierre)</label>' : ""}
    <div class="row">${n ? "" : '<button type="button" class="btn r" id="gdel">Borrar</button>'}<button class="btn y grow">Guardar</button></div></form>`);
  setTimeout(() => w.querySelector("#gm").focus(), 50);
  const sync = () => { const sueldo = w.querySelector("#gc").value === "Sueldos y personal"; w.querySelector("#geL").style.display = sueldo || w.querySelector("#ge").value ? "" : "none"; const cj = w.querySelector("#gcj"); if (cj && w.querySelector("#gme").value !== "efectivo") cj.checked = false; };
  w.querySelector("#gc").addEventListener("change", sync); w.querySelector("#gme").addEventListener("change", sync); sync();
  w.querySelector("form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const m = num(w.querySelector("#gm").value);
    if (!(m > 0)) return msg("Escribe el monto en dólares.", true);
    const cj = w.querySelector("#gcj");
    const d = { id: g.id, fecha: w.querySelector("#gf").value || dia(new Date()), categoria: w.querySelector("#gc").value, concepto: w.querySelector("#gco").value.trim(), monto: r2(m),
      metodo: w.querySelector("#gme").value, proveedor: w.querySelector("#gp").value.trim(), empleado_id: +w.querySelector("#ge").value || null, caja_id: cj && cj.checked && CAJA ? CAJA.id : null };
    if (d.caja_id && d.metodo !== "efectivo") d.caja_id = null;
    try { await DB.guardarGasto(d); cerrar(); msg("Gasto guardado."); refrescarVista(); } catch (x) { falla(x); }
  });
  const del = w.querySelector("#gdel");
  if (del) del.addEventListener("click", async () => {
    if (!confirm("¿Borrar este gasto?")) return;
    try { await DB.borrarGasto(g.id); cerrar(); msg("Borrado."); refrescarVista(); } catch (x) { falla(x); }
  });
}
function refrescarVista() { if (tab === "gastos") vGastos(); else if (tab === "personal") vPersonal(); else if (tab === "caja") vCaja(); else if (tab === "reportes") vReportes(); }

// ============================================================
//  PERSONAL (solo dueño)
// ============================================================
const alMes = e => r2(+e.sueldo * ({ mensual: 1, quincenal: 2, semanal: 52 / 12, diario: 26 }[e.frecuencia] || 1));
async function vPersonal() {
  const el = $("#v-personal");
  const h = hoy0(), ini = new Date(h.getFullYear(), h.getMonth(), 1), fin = new Date(h.getFullYear(), h.getMonth() + 1, 1);
  let gs;
  try { gs = await DB.gastosRango(ini, fin); } catch (e) { return falla(e); }
  const pagado = {};
  gs.filter(g => g.empleado_id).forEach(g => pagado[g.empleado_id] = (pagado[g.empleado_id] || 0) + +g.monto);
  const act = EMPS.filter(e => e.activo), inact = EMPS.filter(e => !e.activo);
  const nomina = r2(act.reduce((x, e) => x + alMes(e), 0));
  const pagMes = r2(Object.values(pagado).reduce((x, y) => x + y, 0));
  const mesN = h.toLocaleDateString("es-EC", { month: "long" });
  const fila = e => { const p = pagado[e.id] || 0, f = alMes(e); return `<tr class="${e.activo ? "" : "off"}"><td><b>${esc(e.nombre)}</b><div class="muted" style="font-size:12px">${esc(e.cargo)}${e.telefono ? " · " + esc(e.telefono) : ""}</div></td>
      <td class="n">${$$(e.sueldo)}<div class="muted" style="font-size:12px">${esc(FREC[e.frecuencia] || e.frecuencia)}</div></td>
      <td class="n">${$$(f)}</td><td class="n"><b>${$$(p)}</b>${e.activo && f ? `<div class="muted" style="font-size:12px">${p >= f - 0.005 ? "✔ completo" : "falta " + $$(f - p)}</div>` : ""}</td>
      <td><div class="row" style="justify-content:flex-end;gap:4px;flex-wrap:nowrap">${e.activo ? `<button class="btn g s" data-emp="pagar" data-id="${e.id}">Pagar</button>` : ""}
        <button class="btn o s" data-emp="hist" data-id="${e.id}" title="Pagos">🕑</button><button class="btn o s" data-emp="editar" data-id="${e.id}" title="Editar">✎</button></div></td></tr>`; };
  el.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 class="grow">Personal</h2><button class="btn y" id="nuevoE">+ Agregar persona</button></div>
    <div class="kpis">
      <div class="kpi"><small>Trabajando</small><b>${act.length}</b></div>
      <div class="kpi"><small>Nómina al mes (aprox.)</small><b>${$$(nomina)}</b></div>
      <div class="kpi hl"><small>Pagado en ${esc(mesN)}</small><b>${$$(pagMes)}</b></div>
      <div class="kpi"><small>Falta pagar en ${esc(mesN)}</small><b>${$$(Math.max(0, nomina - pagMes))}</b></div>
    </div>
    <div class="card scroll"><table><tr><th>Persona</th><th class="n">Sueldo</th><th class="n">Al mes</th><th class="n">Pagado en ${esc(mesN)}</th><th></th></tr>
      ${act.map(fila).join("") || '<tr><td colspan=5 class="muted">Agrega a tu personal: nombre, cargo y sueldo.</td></tr>'}
      ${inact.length ? `<tr><td colspan=5 class="muted" style="padding-top:16px">Ya no trabajan</td></tr>${inact.map(fila).join("")}` : ""}</table></div>
    <p class="muted">Cada pago (sueldo, quincena, adelanto, bono, décimos) queda en <b>Gastos</b> como "Sueldos y personal" y se resta en los reportes. El aporte al IESS anótalo en Gastos con la categoría IESS.</p>`;
  $("#nuevoE").addEventListener("click", () => editarEmpleado(null));
}
$("#v-personal").addEventListener("click", async e => {
  const b = e.target.closest("[data-emp]"); if (!b) return;
  const em = EMPS.find(x => x.id == b.dataset.id); if (!em) return;
  if (b.dataset.emp === "editar") return editarEmpleado(em);
  if (b.dataset.emp === "pagar") return pagarEmpleado(em);
  try {
    const ps = await DB.gastosEmpleado(em.id);
    ventana(`<div class="in"><h2>Pagos a ${esc(em.nombre)}</h2><div class="scroll"><table><tr><th>Fecha</th><th>Concepto</th><th>Pago</th><th class="n">Monto</th></tr>
      ${ps.map(g => `<tr><td style="white-space:nowrap">${fecha(g.fecha + "T12:00")}</td><td>${esc(g.concepto)}</td><td>${esc(MET_G[g.metodo] || g.metodo)}</td><td class="n">${$$(g.monto)}</td></tr>`).join("") || '<tr><td colspan=4 class="muted">Todavía no hay pagos.</td></tr>'}
      </table></div>${ps.length ? `<p class="muted" style="margin:0">Total: <b>${$$(ps.reduce((x, g) => x + +g.monto, 0))}</b></p>` : ""}</div>`);
  } catch (x) { falla(x); }
});
function pagarEmpleado(em) {
  const conceptos = ["Sueldo", "Quincena", "Semana", "Pago del día", "Adelanto", "Bono", "Horas extra", "Décimo tercero", "Décimo cuarto", "Vacaciones", "Liquidación"];
  const def = { mensual: "Sueldo", quincenal: "Quincena", semanal: "Semana", diario: "Pago del día" }[em.frecuencia] || "Sueldo";
  const w = ventana(`<form><h2>Pagar a ${esc(em.nombre)}</h2>
    <div class="opts" id="pc">${conceptos.map(c => `<button type="button" data-c="${esc(c)}" aria-pressed="${c === def}">${esc(c)}</button>`).join("")}</div>
    <div class="row"><label class="grow">Monto<input id="pm" inputmode="decimal" required value="${esc((+em.sueldo).toFixed(2))}"></label>
      <label class="grow">Fecha<input id="pf" type="date" value="${dia(new Date())}"></label></div>
    <div class="row"><label class="grow">Pagado con<select id="pme">${Object.entries(MET_G).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></label>
      <label class="grow">Nota <small>(opcional)</small><input id="pn" maxlength="80" placeholder="ej. 1-15 de diciembre"></label></div>
    ${CAJA ? '<label class="chk"><input type="checkbox" id="pcj"> Salió del efectivo de la caja</label>' : ""}
    <button class="btn g">Guardar pago</button></form>`);
  let con = def;
  w.querySelector("#pc").addEventListener("click", ev => { const x = ev.target.closest("[data-c]"); if (!x) return; con = x.dataset.c; w.querySelectorAll("#pc button").forEach(y => y.setAttribute("aria-pressed", y === x)); if (["Adelanto", "Bono", "Horas extra"].includes(con)) { w.querySelector("#pm").value = ""; w.querySelector("#pm").focus(); } });
  w.querySelector("form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const m = num(w.querySelector("#pm").value); if (!(m > 0)) return msg("Escribe el monto.", true);
    const met = w.querySelector("#pme").value, cj = w.querySelector("#pcj"), nota = w.querySelector("#pn").value.trim();
    try {
      await DB.guardarGasto({ fecha: w.querySelector("#pf").value || dia(new Date()), categoria: "Sueldos y personal", concepto: con + (nota ? " · " + nota : ""), monto: r2(m), metodo: met, empleado_id: em.id, caja_id: cj && cj.checked && met === "efectivo" && CAJA ? CAJA.id : null });
      cerrar(); msg(`Pago de ${$$(m)} a ${em.nombre} guardado.`); vPersonal();
    } catch (x) { falla(x); }
  });
}
function editarEmpleado(em) {
  const n = !em; em = em || { nombre: "", cargo: "", cedula: "", telefono: "", sueldo: "", frecuencia: "mensual", ingreso: dia(new Date()), activo: true, notas: "" };
  const w = ventana(`<form><h2>${n ? "Agregar persona" : "Editar · " + esc(em.nombre)}</h2>
    <div class="row"><label class="grow">Nombre<input id="en" maxlength="60" required value="${esc(em.nombre)}"></label>
      <label class="grow">Cargo<input id="ec" maxlength="40" list="cargos" value="${esc(em.cargo)}" placeholder="Cocinero, mesera…"></label></div>
    <datalist id="cargos">${["Cocinero/a", "Ayudante de cocina", "Mesero/a", "Cajero/a", "Delivery", "Limpieza", "Administrador/a"].map(c => `<option>${c}</option>`).join("")}</datalist>
    <div class="row"><label class="grow">Sueldo<input id="es" inputmode="decimal" required value="${esc(em.sueldo)}" placeholder="470,00"></label>
      <label class="grow">Se le paga<select id="ef">${Object.entries(FREC).map(([k, t]) => `<option value="${k}" ${k === em.frecuencia ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>
    <div class="row"><label class="grow">Cédula <small>(opcional)</small><input id="eci" inputmode="numeric" maxlength="13" value="${esc(em.cedula)}"></label>
      <label class="grow">Teléfono <small>(opcional)</small><input id="et" inputmode="tel" maxlength="20" value="${esc(em.telefono)}"></label>
      <label class="grow">Entró el<input id="ei" type="date" value="${esc(em.ingreso || "")}"></label></div>
    <label>Notas <small>(opcional)</small><input id="eno" maxlength="200" value="${esc(em.notas)}"></label>
    ${n ? "" : `<label class="chk"><input type="checkbox" id="ea" ${em.activo ? "checked" : ""}> Sigue trabajando aquí</label>`}
    <button class="btn y">Guardar</button></form>`);
  setTimeout(() => w.querySelector("#en").focus(), 50);
  w.querySelector("form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const su = num(w.querySelector("#es").value); if (isNaN(su) || su < 0) return msg("Escribe el sueldo en dólares.", true);
    const ea = w.querySelector("#ea");
    const d = { id: em.id, nombre: w.querySelector("#en").value.trim(), cargo: w.querySelector("#ec").value.trim(), sueldo: r2(su), frecuencia: w.querySelector("#ef").value,
      cedula: w.querySelector("#eci").value.trim(), telefono: w.querySelector("#et").value.trim(), ingreso: w.querySelector("#ei").value || null, notas: w.querySelector("#eno").value.trim(), activo: ea ? ea.checked : true };
    if (!d.nombre) return;
    try { await DB.guardarEmpleado(d); EMPS = await DB.empleados(); cerrar(); msg("Guardado."); vPersonal(); } catch (x) { falla(x); }
  });
}

// ============================================================
//  RESERVAS (de la página web y por teléfono)
// ============================================================
const EST_R = { pendiente: "Por confirmar", confirmada: "Confirmada", llego: "Llegó", cancelada: "Cancelada" };
const OCAS = ["Comida", "Cumpleaños", "Partido", "Cita", "Trabajo"];
let resVer = "proximas", resVistas = null;
const waNum = t => { let d = String(t || "").replace(/\D/g, ""); if (d.startsWith("0")) d = "593" + d.slice(1); else if (d.length === 9 && d.startsWith("9")) d = "593" + d; return d; };
const hasta2h = h => { const m = /^(\d{1,2}):(\d{2})/.exec(h || ""); if (!m) return ""; const x = (+m[1] * 60 + +m[2] + 120) % 1440; return String(Math.floor(x / 60)).padStart(2, "0") + ":" + String(x % 60).padStart(2, "0"); };
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const fechaLarga = f => { try { return new Date(f + "T12:00").toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long" }); } catch (e) { return f; } };
async function contarReservas() {
  let rs; try { rs = await DB.reservas(dia(new Date())); } catch (e) { return; }
  const pend = rs.filter(r => r.estado === "pendiente");
  $("#nRes").hidden = !pend.length; $("#nRes").textContent = pend.length;
  const ids = new Set(pend.map(r => r.id));
  if (resVistas && pend.some(r => !resVistas.has(r.id) && r.origen === "web")) { beep(); msg("📅 Reserva nueva de la página web"); }
  resVistas = ids;
}
async function vReservas() {
  const el = $("#v-reservas"), hoy = dia(new Date());
  let rs;
  try {
    if (resVer === "proximas") rs = await DB.reservas(hoy);
    else { const d = new Date(); d.setDate(d.getDate() - 60); rs = (await DB.reservas(dia(d), hoy)).reverse(); }
  } catch (e) {
    el.innerHTML = `<div class="card"><h2>Reservas</h2><p>Falta preparar la base de datos: corre el archivo <b>reservas.sql</b> en Supabase (SQL Editor &gt; New query &gt; pegar &gt; Run) y vuelve a abrir esta pestaña.</p></div>`;
    return;
  }
  const dias = {};
  rs.forEach(r => (dias[r.fecha] = dias[r.fecha] || []).push(r));
  const pend = rs.filter(r => r.estado === "pendiente").length;
  const hoyR = rs.filter(r => r.fecha === hoy && r.estado !== "cancelada");
  el.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 class="grow">Reservas</h2>
      <div class="opts"><button type="button" data-rver="proximas" aria-pressed="${resVer === "proximas"}">Próximas</button><button type="button" data-rver="pasadas" aria-pressed="${resVer === "pasadas"}">Pasadas</button></div>
      <button class="btn y" id="nuevaR">+ Anotar reserva</button></div>
    ${resVer === "proximas" ? `<div class="kpis"><div class="kpi hl"><small>Por confirmar</small><b>${pend}</b></div>
      <div class="kpi"><small>Hoy</small><b>${hoyR.length}</b><div class="muted" style="font-size:12px">${hoyR.reduce((x, r) => x + (+r.personas || 0), 0)} personas</div></div></div>` : ""}
    ${Object.keys(dias).map(f => `<div class="card" style="margin-bottom:12px"><h3>${f === hoy ? "Hoy · " : ""}${esc(cap(fechaLarga(f)))}</h3>
      <table><tr><th>Hora</th><th>Cliente</th><th>Mesa</th><th>Estado</th><th></th></tr>
      ${dias[f].map(r => `<tr${r.estado === "cancelada" ? ' style="opacity:.5"' : ""}><td><b>${esc(r.hora)}</b><div class="muted" style="font-size:12px">hasta ${hasta2h(r.hora)}</div></td>
        <td><b>${esc(r.nombre)}</b> · ${+r.personas} ${+r.personas === 1 ? "persona" : "personas"}<div class="muted" style="font-size:13px"><a href="tel:${esc(r.telefono)}">${esc(r.telefono)}</a>${r.ocasion && r.ocasion !== "Comida" ? " · 🎉 " + esc(r.ocasion) : ""}${r.origen === "web" ? " · desde la web" : ""}</div>${r.nota ? `<div style="font-size:13px">📝 ${esc(r.nota)}</div>` : ""}</td>
        <td>${esc(r.mesa || "—")}</td><td><span class="pill ${r.estado === "confirmada" || r.estado === "llego" ? "listo" : r.estado === "cancelada" ? "cancelado" : "nuevo"}">${EST_R[r.estado] || r.estado}</span></td>
        <td><div class="row" style="justify-content:flex-end">
          ${r.estado === "pendiente" ? `<button class="btn g s" data-rconf="${r.id}">Confirmar</button>` : ""}
          ${r.estado === "confirmada" && r.fecha <= hoy ? `<button class="btn g s" data-rlleg="${r.id}">Llegó</button>` : ""}
          <button class="btn o s" data-rwa="${r.id}" title="Escribirle por WhatsApp">WhatsApp</button>
          ${r.estado !== "cancelada" && r.estado !== "llego" ? `<button class="btn o s" data-rcan="${r.id}">Cancelar</button>` : ""}
          <button class="btn o s" data-redit="${r.id}" title="Editar">✎</button></div></td></tr>`).join("")}</table></div>`).join("")
    || `<div class="card muted">${resVer === "proximas" ? "No hay reservas próximas. Las que hagan en la página web aparecen aquí solas." : "No hay reservas en los últimos 60 días."}</div>`}`;
  const byR = id => rs.find(r => String(r.id) === id);
  const abrirWa = (r, txt) => { const n = waNum(r.telefono); if (n.length < 9) return msg("Ese teléfono no parece de WhatsApp.", true); window.open("https://wa.me/" + n + "?text=" + encodeURIComponent(txt), "_blank", "noopener"); };
  const txtConf = r => `¡Hola ${r.nombre}! Te confirmamos tu reserva en La Taquería El Pico de Gallo para el ${fechaLarga(r.fecha)} a las ${r.hora}, ${r.personas} ${+r.personas === 1 ? "persona" : "personas"}. ¡Te esperamos! 🌮`;
  const cambiar = async (r, e, ok) => { try { await DB.estadoReserva(r.id, e); msg(ok); await contarReservas(); vReservas(); } catch (x) { falla(x); } };
  el.querySelectorAll("[data-rver]").forEach(b => b.addEventListener("click", () => { resVer = b.dataset.rver; vReservas(); }));
  $("#nuevaR").addEventListener("click", () => editarReserva(null));
  el.querySelectorAll("[data-rconf]").forEach(b => b.addEventListener("click", () => { const r = byR(b.dataset.rconf); abrirWa(r, txtConf(r)); cambiar(r, "confirmada", "Reserva confirmada."); }));
  el.querySelectorAll("[data-rlleg]").forEach(b => b.addEventListener("click", () => cambiar(byR(b.dataset.rlleg), "llego", "¡Llegaron!")));
  el.querySelectorAll("[data-rcan]").forEach(b => b.addEventListener("click", () => { const r = byR(b.dataset.rcan); if (confirm(`¿Cancelar la reserva de ${r.nombre}?`)) cambiar(r, "cancelada", "Reserva cancelada."); }));
  el.querySelectorAll("[data-rwa]").forEach(b => b.addEventListener("click", () => { const r = byR(b.dataset.rwa); abrirWa(r, r.estado === "confirmada" ? txtConf(r) : `¡Hola ${r.nombre}! Te escribimos de La Taquería El Pico de Gallo por tu reserva del ${fechaLarga(r.fecha)} a las ${r.hora}.`); }));
  el.querySelectorAll("[data-redit]").forEach(b => b.addEventListener("click", () => editarReserva(byR(b.dataset.redit))));
}
function editarReserva(r) {
  const n = !r;
  r = r || { nombre: "", telefono: "", personas: 2, fecha: dia(new Date()), hora: "19:30", mesa: "", ocasion: "Comida", nota: "" };
  const w = ventana(`<form><h2>${n ? "Anotar reserva" : "Editar reserva"}</h2>
    <div class="row"><label class="grow">Nombre<input id="rn" maxlength="60" required value="${esc(r.nombre)}"></label>
      <label class="grow">Teléfono<input id="rt" type="tel" maxlength="20" required value="${esc(r.telefono)}" placeholder="09…"></label></div>
    <div class="row"><label class="grow">Fecha<input id="rf" type="date" required value="${esc(r.fecha)}"></label>
      <label class="grow">Hora<input id="rh" type="time" required value="${esc(r.hora)}"></label>
      <label class="grow">Personas<input id="rp" type="number" min="1" max="40" required value="${+r.personas || 2}"></label></div>
    <div class="row"><label class="grow">Mesa <small>(opcional)</small><input id="rm" list="mesasL" maxlength="30" value="${esc(r.mesa)}" placeholder="ej. Mesa 7"></label>
      <label class="grow">Ocasión<select id="ro">${OCAS.map(o => `<option ${o === r.ocasion ? "selected" : ""}>${o}</option>`).join("")}</select></label></div>
    <label>Nota <small>(opcional)</small><input id="rno" maxlength="200" value="${esc(r.nota)}"></label>
    <button class="btn y">Guardar</button></form>`);
  setTimeout(() => w.querySelector("#rn").focus(), 50);
  w.querySelector("form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const d = { id: r.id, nombre: w.querySelector("#rn").value.trim(), telefono: w.querySelector("#rt").value.trim(), fecha: w.querySelector("#rf").value, hora: w.querySelector("#rh").value.slice(0, 5),
      personas: Math.max(1, Math.min(40, parseInt(w.querySelector("#rp").value, 10) || 2)), mesa: w.querySelector("#rm").value.trim().replace(/^(mesa\s*)?0*(\d{1,3})$/i, "Mesa $2"), ocasion: w.querySelector("#ro").value, nota: w.querySelector("#rno").value.trim() };
    if (!d.nombre || d.telefono.replace(/\D/g, "").length < 6) return msg("Pon el nombre y un teléfono.", true);
    try { await DB.guardarReserva(d); cerrar(); msg("Reserva guardada."); await contarReservas(); vReservas(); } catch (x) { falla(x); }
  });
}

$("#mesasL").innerHTML = Array.from({ length: 20 }, (_, i) => `<option value="Mesa ${i + 1}">`).join("") + '<option value="La Barra (bancos)"><option value="Mesa que esté libre">';

// ---------- modo prueba ----------
$("#dWeb").addEventListener("click", () => { DB.simularWeb(); });
$("#dRes").addEventListener("click", () => { DB.simularReserva(); });
$("#dReset").addEventListener("click", () => { if (confirm("¿Borrar todo lo de prueba y empezar de cero?")) { DB.reiniciar(); location.reload(); } });

init();
})();
