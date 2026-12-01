/* ==========================================================================
   Brote – Notificaciones push (backend).
   Persistencia (SQLite): Suscripciones y Notificaciones.
   Tipos de aviso:
     · "riego"   – recordatorio diario a la hora que eligió la persona, con las plantas
                   que le toca regar (las plantas viven en su dispositivo; el servidor
                   guarda solo el nombre y la fecha del próximo riego).
     · "pedido"  – cuando el administrador cambia el estado de un pedido.
     · "difusion"– mensaje del administrador a todas las suscripciones.
   ========================================================================== */
const wp = require("./webpush");

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const FOLIO = /^BR-[0-9A-F]{6}$/;
const MAX_PLANTAS = 20;
const MAX_FOLIOS = 5;

function montar(app, db, admin, { dataDir }) {
  const vapid = wp.cargarVapid(dataDir);
  const subject = process.env.VAPID_SUBJECT || "mailto:contacto@brote.example";

  db.exec(`
    CREATE TABLE IF NOT EXISTS Suscripciones(
      IdSuscripcion INTEGER PRIMARY KEY AUTOINCREMENT,
      Endpoint TEXT UNIQUE NOT NULL,
      P256dh TEXT NOT NULL,
      Auth TEXT NOT NULL,
      Folios TEXT NOT NULL DEFAULT '[]',
      RiegoActivo INTEGER NOT NULL DEFAULT 0,
      RiegoHora TEXT NOT NULL DEFAULT '08:00',
      TzMin INTEGER NOT NULL DEFAULT 0,
      Plantas TEXT NOT NULL DEFAULT '[]',
      UltimoAviso TEXT,
      Creada TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS Notificaciones(
      IdNotificacion INTEGER PRIMARY KEY AUTOINCREMENT,
      Fecha TEXT NOT NULL,
      Tipo TEXT NOT NULL,
      Titulo TEXT NOT NULL,
      Cuerpo TEXT NOT NULL,
      Enviadas INTEGER NOT NULL DEFAULT 0,
      Fallidas INTEGER NOT NULL DEFAULT 0
    );
  `);

  const porEndpoint = (e) => db.prepare("SELECT * FROM Suscripciones WHERE Endpoint=?").get(e);
  const texto = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

  /* ---------- Envío y registro ---------- */
  async function enviarA(subs, mensaje, tipo) {
    let enviadas = 0, fallidas = 0, eliminadas = 0;
    for (const s of subs) {
      try {
        const { status } = await wp.enviar({ endpoint: s.Endpoint, p256dh: s.P256dh, auth: s.Auth }, mensaje, vapid, { subject, tema: mensaje.tag });
        if (status >= 200 && status < 300) enviadas++;
        else if (status === 404 || status === 410) {
          db.prepare("DELETE FROM Suscripciones WHERE IdSuscripcion=?").run(s.IdSuscripcion); // el usuario ya la canceló
          eliminadas++;
          fallidas++;
        } else fallidas++;
      } catch {
        fallidas++;
      }
    }
    if (subs.length)
      db.prepare("INSERT INTO Notificaciones (Fecha,Tipo,Titulo,Cuerpo,Enviadas,Fallidas) VALUES (?,?,?,?,?,?)")
        .run(new Date().toISOString(), tipo, mensaje.titulo, mensaje.cuerpo, enviadas, fallidas);
    return { enviadas, fallidas, eliminadas };
  }

  /* ---------- API pública ---------- */
  app.get("/api/push/clave", (_req, res) => res.json({ publicKey: vapid.publicKey }));

  // Crea o actualiza la suscripción de este dispositivo
  app.post("/api/push/suscribir", (req, res) => {
    const b = req.body || {};
    const s = b.subscription || {};
    if (!wp.endpointValido(s.endpoint) || !s.keys || !wp.llavesValidas(s.keys))
      return res.status(400).json({ error: "Suscripción inválida." });

    const anterior = b.endpointAnterior && wp.endpointValido(b.endpointAnterior) ? porEndpoint(b.endpointAnterior) : null;
    const base = porEndpoint(s.endpoint) || anterior; // si el navegador renovó la suscripción, se conservan los avisos
    db.prepare(
      `INSERT INTO Suscripciones (Endpoint,P256dh,Auth,Folios,RiegoActivo,RiegoHora,TzMin,Plantas,UltimoAviso,Creada)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(Endpoint) DO UPDATE SET P256dh=excluded.P256dh, Auth=excluded.Auth`
    ).run(s.endpoint, s.keys.p256dh, s.keys.auth, base ? base.Folios : "[]", base ? base.RiegoActivo : 0,
      base ? base.RiegoHora : "08:00", base ? base.TzMin : 0, base ? base.Plantas : "[]", base ? base.UltimoAviso : null, new Date().toISOString());
    if (anterior && anterior.Endpoint !== s.endpoint) db.prepare("DELETE FROM Suscripciones WHERE Endpoint=?").run(anterior.Endpoint);
    res.status(201).json({ ok: true });
  });

  // Cancela la suscripción
  app.delete("/api/push/suscribir", (req, res) => {
    const r = db.prepare("DELETE FROM Suscripciones WHERE Endpoint=?").run(texto(req.body && req.body.endpoint, 600));
    res.json({ ok: true, borradas: r.changes });
  });

  // Hora de aviso y plantas de Mi huerto (solo nombre y fecha del próximo riego)
  app.post("/api/push/recordatorios", (req, res) => {
    const b = req.body || {};
    const sub = porEndpoint(texto(b.endpoint, 600));
    if (!sub) return res.status(404).json({ error: "Este dispositivo no tiene avisos activados." });
    const hora = HORA.test(String(b.hora)) ? b.hora : "08:00";
    const tz = Number.isInteger(b.tz) && Math.abs(b.tz) <= 840 ? b.tz : 0;
    const plantas = (Array.isArray(b.plantas) ? b.plantas : [])
      .filter((p) => p && FECHA.test(String(p.proximo)))
      .slice(0, MAX_PLANTAS)
      .map((p) => ({ nombre: texto(p.nombre, 30) || "Planta", proximo: p.proximo }));
    db.prepare("UPDATE Suscripciones SET RiegoActivo=?,RiegoHora=?,TzMin=?,Plantas=? WHERE Endpoint=?")
      .run(b.activo ? 1 : 0, hora, tz, JSON.stringify(plantas), sub.Endpoint);
    res.json({ ok: true, plantas: plantas.length });
  });

  // Vincula un pedido (folio + correo, igual que la consulta de seguimiento) con este dispositivo
  app.post("/api/push/pedido", (req, res) => {
    const b = req.body || {};
    const sub = porEndpoint(texto(b.endpoint, 600));
    if (!sub) return res.status(404).json({ error: "Este dispositivo no tiene avisos activados." });
    const folio = texto(b.folio, 12).toUpperCase();
    const correo = texto(b.correo, 120).toLowerCase();
    const pedido = FOLIO.test(folio) && db.prepare("SELECT Folio FROM Pedidos WHERE Folio=? AND Correo=?").get(folio, correo);
    if (!pedido) return res.status(404).json({ error: "No encontramos ese pedido. Revisa el folio y el correo." });
    const folios = JSON.parse(sub.Folios).filter((f) => f !== folio);
    folios.push(folio);
    db.prepare("UPDATE Suscripciones SET Folios=? WHERE Endpoint=?").run(JSON.stringify(folios.slice(-MAX_FOLIOS)), sub.Endpoint);
    res.json({ ok: true, folio });
  });

  // Notificación de prueba para confirmar que los avisos llegan a este dispositivo
  app.post("/api/push/prueba", async (req, res) => {
    const sub = porEndpoint(texto(req.body && req.body.endpoint, 600));
    if (!sub) return res.status(404).json({ error: "Este dispositivo no tiene avisos activados." });
    const r = await enviarA([sub], { titulo: "🌱 Avisos de Brote activados", cuerpo: "Así te avisaremos cuando toque regar o cambie tu pedido.", url: "/#huerto", tag: "brote-prueba" }, "prueba");
    res.status(r.enviadas ? 200 : 502).json(r);
  });

  /* ---------- Lógica de negocio: avisos de pedido ---------- */
  async function avisarPedido(idPedido, estado) {
    const p = db.prepare("SELECT Folio FROM Pedidos WHERE IdPedido=?").get(idPedido);
    if (!p) return null;
    const subs = db.prepare("SELECT * FROM Suscripciones WHERE Folios LIKE ?").all(`%"${p.Folio}"%`);
    const frases = {
      Preparando: "Estamos preparando tu kit.",
      Enviado: "¡Tu kit va en camino!",
      Entregado: "Tu kit ya se entregó. ¡A sembrar!",
      Cancelado: "Tu pedido fue cancelado.",
      Recibido: "Recibimos tu pedido.",
    };
    return enviarA(subs, { titulo: `Pedido ${p.Folio}: ${estado}`, cuerpo: frases[estado] || "Cambió el estado de tu pedido.", url: "/#seguimiento", tag: "pedido-" + p.Folio }, "pedido");
  }

  /* ---------- Lógica de negocio: recordatorio de riego ---------- */
  // Se ejecuta cada minuto. A la hora elegida (en la zona horaria de la persona) avisa una sola vez al día
  // de las plantas que le tocan hoy o que lleva hasta 6 días sin regar (para no insistir indefinidamente).
  async function revisarRiego(ahora = Date.now()) {
    const resultados = [];
    for (const s of db.prepare("SELECT * FROM Suscripciones WHERE RiegoActivo=1").all()) {
      const local = new Date(ahora - s.TzMin * 60000).toISOString(); // hora local de la persona
      const hoy = local.slice(0, 10);
      if (local.slice(11, 16) < s.RiegoHora || s.UltimoAviso === hoy) continue;
      const limite = new Date(Date.parse(hoy) - 6 * 86400000).toISOString().slice(0, 10);
      const toca = JSON.parse(s.Plantas).filter((p) => p.proximo <= hoy && p.proximo >= limite);
      db.prepare("UPDATE Suscripciones SET UltimoAviso=? WHERE IdSuscripcion=?").run(hoy, s.IdSuscripcion);
      if (!toca.length) continue;
      const nombres = [...new Set(toca.map((p) => p.nombre))];
      resultados.push(await enviarA([s], {
        titulo: "💧 Hoy toca regar",
        cuerpo: nombres.length === 1 ? `Tu ${nombres[0].toLowerCase()} necesita agua hoy.` : `Hoy toca regar: ${nombres.join(", ")}.`,
        url: "/#huerto",
        tag: "brote-riego",
      }, "riego"));
    }
    return resultados;
  }
  const temporizador = setInterval(() => revisarRiego().catch(() => {}), 60000);
  temporizador.unref();

  /* ---------- Administrador ---------- */
  app.get("/api/admin/push", admin, (_req, res) => {
    const n = (sql) => db.prepare(sql).get().n;
    res.json({
      suscripciones: n("SELECT COUNT(*) n FROM Suscripciones"),
      conRiego: n("SELECT COUNT(*) n FROM Suscripciones WHERE RiegoActivo=1"),
      ultimas: db.prepare("SELECT * FROM Notificaciones ORDER BY IdNotificacion DESC LIMIT 10").all(),
    });
  });

  app.post("/api/admin/push/difundir", admin, async (req, res) => {
    const b = req.body || {};
    const titulo = texto(b.titulo, 60), cuerpo = texto(b.cuerpo, 200);
    const url = typeof b.url === "string" && /^\/[\w#\-\/]*$/.test(b.url) ? b.url : "/";
    if (titulo.length < 3 || cuerpo.length < 3) return res.status(400).json({ error: "Escribe un título y un mensaje." });
    const subs = db.prepare("SELECT * FROM Suscripciones").all();
    res.json(await enviarA(subs, { titulo, cuerpo, url, tag: "brote-difusion" }, "difusion"));
  });

  return { avisarPedido, revisarRiego, vapid };
}

module.exports = { montar };
