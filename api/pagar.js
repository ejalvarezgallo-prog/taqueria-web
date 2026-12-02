// POST /api/pagar: guarda el pedido como "por_pagar" (la cocina NO lo ve) y abre el cobro en Payphone.
// GET  /api/pagar: dice al navegador si el cobro en línea ya está activo.
const { configurado, precios, sb, payphone, volver, SITIO } = require("./_lib");

const txt = (v, max) => String(v ?? "").trim().slice(0, max);

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") {
    let platos = 0;
    try { platos = Object.keys(precios()).length; } catch (e) { console.error(e); }
    return res.status(200).json({ activo: configurado() && platos > 0, platos });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "metodo" });
  if (!configurado()) return res.status(503).json({ error: "sin_configurar" });

  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (!b || typeof b !== "object") return res.status(400).json({ error: "datos" });

  const tipo = ["mesa", "llevar", "domicilio"].includes(b.tipo) ? b.tipo : null;
  const origen = b.origen === "menu" ? "menu" : "app";
  const mesa = txt(b.mesa, 3);
  if (!tipo || (tipo === "mesa" && !/^\d{1,3}$/.test(mesa))) return res.status(400).json({ error: "mesa" });
  if (tipo !== "mesa" && txt(b.telefono, 20).replace(/\D/g, "").length < 9) return res.status(400).json({ error: "telefono" });

  // Recalcular el total con los precios oficiales.
  const P = precios();
  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 40) return res.status(400).json({ error: "items" });
  let centavos = 0;
  const items = [];
  for (const it of b.items) {
    const n = txt(it && it.n, 60), q = Math.floor(+(it && it.q));
    if (!(n in P) || !(q >= 1 && q <= 50)) return res.status(400).json({ error: "item", n });
    centavos += P[n] * q;
    items.push({ n, o: txt(it.o, 40), nt: txt(it.nt, 80), q, p: P[n] / 100 });
  }
  if (centavos < 100) return res.status(400).json({ error: "minimo" });

  const fila = {
    tipo, origen, items, total: centavos / 100, estado: "por_pagar",
    mesa: tipo === "mesa" ? mesa : tipo === "llevar" ? "LLEVAR" : "DOMICILIO",
    nombre: txt(b.nombre, 40),
    telefono: tipo === "mesa" ? "" : txt(b.telefono, 20).replace(/[^\d+ ]/g, ""),
    direccion: tipo === "domicilio" ? txt(b.direccion, 200) : "",
    hora: tipo === "mesa" ? "" : txt(b.hora, 20),
  };

  let pedido;
  try {
    [pedido] = await sb("POST", "pedidos?select=id,mesa,origen,total", fila);
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: "base" });
  }

  try {
    const pp = await payphone("button/Prepare", {
      amount: centavos,
      amountWithoutTax: centavos,
      currency: "USD",
      clientTransactionId: pedido.id,
      storeId: process.env.PAYPHONE_STORE_ID,
      reference: (tipo === "mesa" ? `Pedido mesa ${mesa}` : `Pedido ${tipo === "llevar" ? "para llevar" : "a domicilio"}`) + " · El Pico de Gallo",
      responseUrl: `${SITIO}/api/payphone-respuesta`,
      cancellationUrl: volver(pedido, "no"),
      timeZone: -5,
      lang: "es",
    });
    if (!pp || !pp.payWithCard) throw new Error("Payphone sin URL: " + JSON.stringify(pp));
    return res.status(200).json({ pedido: pedido.id, url: pp.payWithCard, urlPayphone: pp.payWithPayPhone, total: pedido.total });
  } catch (e) {
    console.error(e);
    try { await sb("PATCH", `pedidos?id=eq.${pedido.id}`, { estado: "cancelado", pago: "No se pudo abrir el cobro" }); } catch (x) {}
    return res.status(502).json({ error: "payphone" });
  }
};
