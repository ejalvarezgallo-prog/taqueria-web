// Cobro antes de mandar el pedido a la cocina (Payphone). Lo usan el menú QR (/) y la app (pedir.html).
// El navegador NUNCA decide si se pagó: eso lo confirma el servidor (/api/payphone-respuesta).
(function () {
  const KEY = "pico_pago_pend";
  const get = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } };
  const set = (v) => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch (e) {} };
  let activo = null;
  window.PicoPago = {
    // ¿Ya está activo el cobro en línea? (si no, el pedido se manda como antes)
    activo() {
      if (!activo) activo = fetch("/api/pagar", { cache: "no-store" }).then(r => r.ok ? r.json() : {}).then(j => !!j.activo).catch(() => false);
      return activo;
    },
    // Guarda el pedido como "por pagar" y lleva al cliente a la página de pago.
    async iniciar(datos, extra) {
      const r = await fetch("/api/pagar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) throw new Error(j.error || "pago");
      set({ id: j.pedido, total: j.total, t: Date.now(), extra });
      location.href = j.url;
      return new Promise(() => {}); // la página se va a Payphone
    },
    // Al volver de Payphone: {estado:"ok"|"no"|"revisar", pedido, pend} o null.
    retorno() {
      const q = new URLSearchParams(location.search), estado = q.get("pago");
      if (!estado) return null;
      const pedido = q.get("pedido") || "", pend = get();
      history.replaceState(null, "", location.pathname + location.hash);
      const mio = pend && pend.id === pedido ? pend : null;
      if (estado !== "no") set(null);
      return { estado: ["ok", "no", "revisar"].includes(estado) ? estado : "no", pedido, pend: mio };
    },
    olvidar() { set(null); },
  };
})();
