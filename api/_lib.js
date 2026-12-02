// Utilidades compartidas por las funciones de pago (se ejecutan en Vercel, nunca en el navegador).
// Variables de entorno (Vercel > Settings > Environment Variables):
//   PAYPHONE_TOKEN       token de la app WEB en Payphone Developer (secreto)
//   PAYPHONE_STORE_ID    StoreID de esa app
//   SUPABASE_SECRET_KEY  clave secreta de Supabase (sb_secret_... o la service_role)
//   SUPABASE_URL         opcional; por defecto la del proyecto
//   SITIO_URL            opcional; por defecto https://taqueria-pico-de-gallo.vercel.app
const fs = require("fs");
const path = require("path");

const SUPABASE_URL = (process.env.SUPABASE_URL || "https://ttzzwfkyutkxboygsytr.supabase.co").replace(/\/$/, "");
const SITIO = (process.env.SITIO_URL || "https://taqueria-pico-de-gallo.vercel.app").replace(/\/$/, "");
const PP = "https://pay.payphonetodoesposible.com/api";

function configurado() {
  return !!(process.env.PAYPHONE_TOKEN && process.env.PAYPHONE_STORE_ID &&
    (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY));
}

// Precios oficiales: se leen del menú de la app (pedir.html), nunca del navegador del cliente.
let PRECIOS = null;
function precios() {
  if (PRECIOS) return PRECIOS;
  const html = fs.readFileSync(path.join(process.cwd(), "pedir.html"), "utf8");
  PRECIOS = {};
  for (const m of html.matchAll(/\{n:"([^"]+)",p:([\d.]+)/g)) PRECIOS[m[1]] = Math.round(parseFloat(m[2]) * 100);
  if (Object.keys(PRECIOS).length < 10) throw new Error("No se pudo leer el menú");
  return PRECIOS;
}

async function sb(metodo, ruta, cuerpo, extra = {}) {
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const h = { apikey: key, "Content-Type": "application/json", Prefer: "return=representation", ...extra };
  if (key.startsWith("eyJ")) h.Authorization = "Bearer " + key; // clave service_role antigua (JWT)
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${ruta}`, { method: metodo, headers: h, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  const txt = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${txt.slice(0, 300)}`);
  return txt ? JSON.parse(txt) : null;
}

async function payphone(ruta, cuerpo) {
  const r = await fetch(`${PP}/${ruta}`, {
    method: "POST",
    headers: { Authorization: "Bearer " + process.env.PAYPHONE_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
  const txt = await r.text();
  let data = null;
  try { data = JSON.parse(txt); } catch (e) {}
  if (!r.ok) throw new Error(`Payphone ${r.status}: ${txt.slice(0, 300)}`);
  return data;
}

// A dónde vuelve el cliente después de pagar (o cancelar).
function volver(pedido, resultado) {
  const q = `pago=${resultado}&pedido=${encodeURIComponent(pedido.id)}`;
  if (pedido.origen === "menu") return `${SITIO}/?${q}#mesa-${encodeURIComponent(pedido.mesa)}`;
  return `${SITIO}/pedir.html?${q}`;
}

module.exports = { configurado, precios, sb, payphone, volver, SITIO };
