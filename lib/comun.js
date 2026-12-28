/* Reglas que comparten el menú QR, la app, la web y el sistema.
   La base de datos repite la promoción en precio_hoy() (puesta-a-punto.sql): si cambias una, cambia la otra. */
(function () {
"use strict";
// Hora de Quito (UTC-5), aunque el celular tenga otra zona
function quito(d) { return new Date((d ? +new Date(d) : Date.now()) - 5 * 36e5); }

/* Cada taco a $1,25: miércoles todo el día y viernes desde las 5 PM */
var TACOS = { "orden de 3 tacos": 3, "orden de 5 tacos": 5 };
function promoTacos(d) { var q = quito(d), dia = q.getUTCDay(); return dia === 3 || (dia === 5 && q.getUTCHours() >= 17); }
function textoPromo(d) { return quito(d).getUTCDay() === 5 ? "Viernes desde las 5 PM: cada taco a $1,25" : "Hoy es miércoles: cada taco a $1,25"; }
function precioHoy(nombre, precio) { var n = TACOS[String(nombre).toLowerCase()]; return n && promoTacos() ? n * 1.25 : +precio; }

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

/* Precios y platos agotados según el sistema. poner(nombreEnMinúsculas → {precio, activo}); si falla, quedan los de la página */
async function carta(sb, poner) {
  if (!sb) return;
  try {
    var r = await sb.from("productos").select("nombre,precio,activo");
    if (r.error || !r.data || !r.data.length) return;
    var m = {}; r.data.forEach(function (p) { m[p.nombre.toLowerCase()] = { precio: +p.precio, activo: p.activo }; });
    poner(m);
  } catch (e) {}
}

/* "… · GPS -0.17,-78.48 https://…" → texto y link del mapa */
function direccion(t) {
  t = String(t || ""); var m = t.match(/GPS (-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  return { texto: t.replace(/\s*·?\s*GPS -?[\d.]+,-?[\d.]+(\s+https?:\S*)?/, "").trim(), mapa: m ? "https://maps.google.com/?q=" + m[1] + "," + m[2] : "" };
}

window.PICO = { promoTacos: promoTacos, textoPromo: textoPromo, precioHoy: precioHoy, abierto: abierto, cuandoAbre: cuandoAbre, horaReserva: horaReserva, mandarPedido: mandarPedido, carta: carta, direccion: direccion };
})();
