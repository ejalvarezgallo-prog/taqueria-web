// GET /api/payphone-respuesta?id=..&clientTransactionId=..
// Payphone manda aquí al cliente después de pagar. Confirmamos con Payphone (servidor a servidor):
// solo si el pago está APROBADO y el monto coincide, el pedido pasa a "nuevo" y aparece en la cocina.
// Ojo: si no confirmamos en 5 minutos, Payphone devuelve el dinero solo.
const { configurado, sb, payphone, volver, SITIO } = require("./_lib");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const id = parseInt(req.query.id, 10);
  const ctx = String(req.query.clientTransactionId || "");
  const ir = (url) => { res.statusCode = 303; res.setHeader("Location", url); res.end(); };
  if (!configurado() || !UUID.test(ctx)) return ir(`${SITIO}/pedir.html?pago=no`);

  let pedido;
  try {
    [pedido] = await sb("GET", `pedidos?id=eq.${ctx}&select=id,mesa,origen,total,estado`);
  } catch (e) { console.error(e); }
  if (!pedido) return ir(`${SITIO}/pedir.html?pago=no`);
  if (pedido.estado !== "por_pagar") return ir(volver(pedido, pedido.estado === "cancelado" ? "no" : "ok")); // recarga de la página

  let t = null;
  try {
    if (!(id > 0)) throw new Error("sin id de Payphone");
    t = await payphone("button/V2/Confirm", { id, clientTxId: ctx });
  } catch (e) { console.error(e); }

  const aprobado = t && t.statusCode === 3 && t.transactionStatus === "Approved" &&
    t.clientTransactionId === pedido.id && t.amount === Math.round(pedido.total * 100);

  try {
    if (aprobado) {
      const nota = ["Pagado con Payphone", t.cardBrand, t.lastDigits, t.authorizationCode ? "aut " + t.authorizationCode : ""].filter(Boolean).join(" · ");
      await sb("PATCH", `pedidos?id=eq.${pedido.id}&estado=eq.por_pagar`, {
        estado: "nuevo", creado: new Date().toISOString(), pago: nota.slice(0, 120), pago_id: String(t.transactionId || id),
      });
      return ir(volver(pedido, "ok"));
    }
    if (t) { // Payphone respondió: cancelado o rechazado
      await sb("PATCH", `pedidos?id=eq.${pedido.id}&estado=eq.por_pagar`, {
        estado: "cancelado", pago: String(t.message || t.transactionStatus || "Pago no aprobado").slice(0, 120), pago_id: String(id || ""),
      });
    }
  } catch (e) {
    console.error(e);
    if (aprobado) return ir(volver(pedido, "revisar")); // cobrado, pero no se pudo avisar a la cocina
  }
  return ir(volver(pedido, "no"));
};
