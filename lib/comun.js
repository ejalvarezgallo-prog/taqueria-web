/* Reglas que comparten el menú QR, la app, la web y el sistema.
   La base de datos calcula lo mismo en toca_hoy() y precio_hoy() (puesta-a-punto.sql): si cambias uno, cambia el otro. */
(function () {
"use strict";
// Hora de Quito (UTC-5), aunque el celular tenga otra zona
function quito(d) { return new Date((d ? +new Date(d) : Date.now()) - 5 * 36e5); }

/* ---------- Promociones ----------
   Las maneja el dueño en el sistema (Menú > Promos). Estas son las de arranque, por si no hay conexión.
   dias: 0 domingo … 6 sábado; vacío = todos. px: nombre del plato en minúsculas → precio */
var PROMOS = [
  { nombre: "Tacos a $1,25 todo el día", dias: [3], px: { "orden de 3 tacos": 3.75, "orden de 5 tacos": 6.25 } },
  { nombre: "Tacos a $1,25 y cocteles 3x2", dias: [5], desde: "17:00", px: { "orden de 3 tacos": 3.75, "orden de 5 tacos": 6.25 } },
  { nombre: "Torta mojada de chocolate", dias: [6, 0], px: {} }
];
var DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
function tocaDia(dias, d) { return !dias || !dias.length || dias.indexOf(quito(d).getUTCDay()) >= 0; }
function toca(p, d) {
  var h = quito(d).toISOString().slice(11, 16);
  return p.activo !== false && tocaDia(p.dias, d) && (!p.desde || h >= p.desde.slice(0, 5)) && (!p.hasta || h < p.hasta.slice(0, 5));
}
function precioHoy(nombre, precio, d) {
  var n = String(nombre).toLowerCase();
  return PROMOS.reduce(function (m, p) { return p.px[n] != null && toca(p, d) ? Math.min(m, p.px[n]) : m; }, +precio);
}
/* filas de la tabla promociones + platos (para saber el nombre de cada id) */
function ponerPromos(filas, platos) {
  var n = {}; platos.forEach(function (p) { n[p.id] = p.nombre.toLowerCase(); });
  PROMOS = filas.map(function (f) {
    var px = {}; f.platos.forEach(function (x) { if (n[x.id]) px[n[x.id]] = +x.precio; });
    return { nombre: f.nombre, dias: f.dias, desde: f.desde, hasta: f.hasta, activo: f.activo, px: px };
  });
}
function hora12(h) { var p = h.split(":"), n = +p[0]; return (n % 12 || 12) + (p[1] === "00" ? "" : ":" + p[1]) + (n < 12 ? " AM" : " PM"); }
function listaDias(dias) {
  var o = [1, 2, 3, 4, 5, 6, 0].filter(function (x) { return !dias || !dias.length || dias.indexOf(x) >= 0; });
  if (o.length === 7) return "Todos los días";
  if (o.join() === "6,0") return "Fines de semana";
  if (o.join() === "1,2,3,4,5") return "Lunes a viernes";
  var t = o.map(function (x, i) { return i ? DIAS[x].toLowerCase() : DIAS[x]; });
  return t.length > 1 ? t.slice(0, -1).join(", ") + " y " + t[t.length - 1] : t[0];
}
/* "Viernes desde las 5 PM" */
function cuando(p) {
  var a = p.desde && hora12(p.desde), b = p.hasta && hora12(p.hasta), las = function (h) { return (/^1[: ]/.test(h) ? "la " : "las ") + h; };
  return listaDias(p.dias) + (a && b ? " de " + a + " a " + b : a ? " desde " + las(a) : b ? " hasta " + las(b) : "");
}
function promos() { return PROMOS.filter(function (p) { return p.activo !== false; }); }
/* promos con precio que están corriendo ahora y tocan alguno de estos platos */
function promosDe(items) {
  return PROMOS.filter(function (p) { return toca(p) && items.some(function (it) { return p.px[it.n.toLowerCase()] < it.base; }); });
}

/* Horario del local: lunes a sábado de 12 a 21, domingo de 12 a 17 */
function cierra(dia) { return dia === 0 ? 17 : 21; }
function abierto(d) { var q = quito(d), h = q.getUTCHours(); return h >= 12 && h < cierra(q.getUTCDay()); }
function cuandoAbre() { return quito().getUTCHours() < 12 ? "Abrimos hoy a las 12:00." : "Abrimos mañana a las 12:00."; }
/* fecha "2026-12-28" y hora "19:30": ¿se puede reservar? Devuelve "" o el motivo */
function horaReserva(fecha, hora) {
  var c = cierra(new Date(fecha + "T12:00Z").getUTCDay()), h = parseInt(hora, 10);
  return h >= 12 && h < c ? "" : "Ese día atendemos de 12:00 a " + c + ":00. Elige otra hora.";
}

/* Si se cae el internet justo al enviar, reintentar manda el MISMO número de pedido y no se duplica */
var ult = { k: "", id: "" };
function uuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
  var s = Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
  return s.slice(0, 8) + "-" + s.slice(8, 12) + "-" + s.slice(12, 16) + "-" + s.slice(16, 20) + "-" + s.slice(20);
}
async function mandarPedido(sb, fila) {
  var k = JSON.stringify(fila);
  if (ult.k !== k) ult = { k: k, id: uuid() };
  var row = Object.assign({ id: ult.id }, fila), r = await sb.from("pedidos").insert(row);
  // base sin puesta-a-punto.sql: solo acepta 200 letras de dirección
  if (r.error && /direccion/.test(r.error.message || "") && row.direccion.length > 200) {
    var g = row.direccion.lastIndexOf(" · GPS "), gps = g < 0 ? "" : row.direccion.slice(g);
    row.direccion = row.direccion.slice(0, Math.min(g < 0 ? 200 : g, 200 - gps.length)) + gps;
    r = await sb.from("pedidos").insert(row);
  }
  if (r.error && r.error.code !== "23505") throw r.error; // 23505 = ese pedido ya había llegado
  ult = { k: "", id: "" };
  return row.id;
}

/* ---------- La carta viva ----------
   El dueño prende, apaga, agrega y quita platos en el sistema; las páginas arman su menú con eso.
   poner(filas) corre primero con la última copia guardada en el celular y luego con la de la base.
   Si no hay conexión, queda el menú escrito en la página. */
var COPIA = "pico_carta";
function recibir(x, poner) { if (x.promos) ponerPromos(x.promos, x.filas); poner(x.filas); }
function cartaGuardada(poner) {
  try { var x = JSON.parse(localStorage.getItem(COPIA) || "null"); if (x && x.filas.length) recibir(x, poner); } catch (e) {}
}
async function carta(sb, poner) {
  if (!sb) return;
  try {
    var r = await Promise.all([
      sb.from("productos").select("id,nombre,categoria,precio,opciones,activo,orden,clave,descripcion,dias").order("orden").order("nombre"),
      sb.from("promociones").select("nombre,dias,desde,hasta,platos,activo").order("id")
    ]), x = { filas: r[0].data, promos: r[1].data };
    if (r[0].error || r[1].error) { // base sin la última puesta-a-punto.sql: solo precio y si se vende
      r = await sb.from("productos").select("nombre,precio,activo");
      if (r.error) return;
      x = { filas: r.data };
    }
    if (!x.filas || !x.filas.length) return;
    if (x.promos) try { localStorage.setItem(COPIA, JSON.stringify(x)); } catch (e) {}
    recibir(x, poner);
  } catch (e) {}
}

/* Mantiene la carta al día: al abrir, cada minuto y al volver a la página. poner(null) = revisa solo la hora (promos y días) */
function seguirCarta(sb, poner) {
  function ya() { poner(null); if (!document.hidden) carta(sb, poner); }
  ya(); setInterval(ya, 60000); document.addEventListener("visibilitychange", function () { if (!document.hidden) ya(); });
}

/* menu: [{id, items:[{n, p, d, …}]}] · o: {op, lab: cómo llama la página a los sabores y a su título,
   secs: categoría → secciones, seccion(id, nombre): crea una sección nueva}
   Deja en cada plato: k (nombre original, para la foto), n, base, p (precio de hoy), antes, agotado.
   Devuelve true si algo cambió y hay que volver a dibujar. */
function armar(menu, filas, o) {
  var b = menu.base || (menu.base = { secs: menu.slice(), items: menu.map(function (c) { return c.items.map(function (it) { return preparar(it, it.n, o); }); }), nuevos: {} });
  if (filas) b.filas = filas;
  var hoy = JSON.stringify([b.filas, PROMOS.filter(function (p) { return toca(p); }), quito().getUTCDay()]);
  if (hoy === b.firma) return false;
  b.firma = hoy;
  if (!b.filas) return true;
  var por = {}, viejo = !("clave" in b.filas[0]);
  b.filas.forEach(function (f) { var c = viejo ? f.nombre : f.clave; if (c) por[c.toLowerCase()] = f; });
  menu.length = 0; b.secs.forEach(function (c) { c.items = []; menu.push(c); });
  function seccion(cat, actual) {
    var ids = o.secs[cat];
    if (ids) return ids.indexOf(actual) >= 0 ? actual : ids[0];
    var id = "x-" + cat.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-");
    if (!menu.some(function (c) { return c.id === id; })) { var c = o.seccion(id, cat); c.items = []; menu.push(c); }
    return id;
  }
  function meter(id, it) { menu.find(function (c) { return c.id === id; }).items.push(it); }
  var usados = [];
  b.items.forEach(function (l, i) { l.forEach(function (it) {
    var f = por[it.k.toLowerCase()];
    if (!f) { if (viejo) meter(b.secs[i].id, it); return; } // ya no está en el sistema: el dueño lo quitó
    usados.push(f); it.base = +f.precio; it.activo = f.activo;
    if (viejo) return meter(b.secs[i].id, it);
    // la web escribe algunos nombres con otras mayúsculas ("Sopa Azteca"): solo cambia si el dueño lo cambió
    var igual = f.nombre.toLowerCase() === it.k.toLowerCase();
    it.n = igual ? it.k : f.nombre; it.c = igual ? it.corto : undefined;
    datos(it, f, o); meter(seccion(f.categoria, b.secs[i].id), it);
  }); });
  if (!viejo) b.filas.forEach(function (f) {
    if (usados.indexOf(f) >= 0) return;
    var it = b.nuevos[f.id] || (b.nuevos[f.id] = preparar({ n: f.nombre, p: +f.precio, d: "" }, "p" + f.id, o));
    it.n = f.nombre; it.base = +f.precio; it.activo = f.activo;
    datos(it, f, o); meter(seccion(f.categoria), it);
  });
  return true;
}
function preparar(it, k, o) {
  it.k = k; it.corto = it.c; it.base = it.p; it.texto = it.d; it.titulo = it[o.lab];
  Object.defineProperty(it, "p", { get: function () { return precioHoy(it.n, it.base); } });
  Object.defineProperty(it, "antes", { get: function () { return it.p < it.base ? it.base : 0; } });
  Object.defineProperty(it, "agotado", { get: function () { return it.activo === false || !tocaDia(it.dias); } });
  return it;
}
function datos(it, f, o) {
  it.dias = f.dias; it.propia = !!f.descripcion; it.d = f.descripcion || it.texto;
  it[o.op] = f.opciones.length ? f.opciones : undefined; it[o.lab] = it.titulo || "Elige una opción";
}
/* el pedido fue rechazado porque un plato se acaba de agotar: devuelve su nombre */
function agotado(e) { var m = /agotado: (.+)/.exec(e && e.message || ""); return m ? m[1] : ""; }

/* "… · GPS -0.17,-78.48 https://…" → texto y link del mapa */
function direccion(t) {
  t = String(t || ""); var m = t.match(/GPS (-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  return { texto: t.replace(/\s*·?\s*GPS -?[\d.]+,-?[\d.]+(\s+https?:\S*)?/, "").trim(), mapa: m ? "https://maps.google.com/?q=" + m[1] + "," + m[2] : "" };
}

window.PICO = { precioHoy: precioHoy, tocaDia: tocaDia, toca: toca, ponerPromos: ponerPromos, promos: promos, promosDe: promosDe, cuando: cuando, listaDias: listaDias, DIAS: DIAS, cartaGuardada: cartaGuardada, carta: carta, seguirCarta: seguirCarta, armar: armar, agotado: agotado, abierto: abierto, cuandoAbre: cuandoAbre, horaReserva: horaReserva, mandarPedido: mandarPedido, direccion: direccion };
})();
