/* ==========================================================================
   Brote – Verificación automática (sin dependencias): npm run verificar
   Prueba el backend completo, el protocolo Web Push (con el vector oficial del
   RFC 8291 y un servicio de push simulado) y los archivos de la PWA.
   Usa una base de datos temporal; no toca data/brote.db.
   ========================================================================== */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brote-test-"));
process.env.ADMIN_KEY = "clave-de-prueba";
process.env.PUSH_ALLOW_ANY = "1"; // permite el servicio de push simulado en 127.0.0.1
const { app, db, avisos } = require("../server");
const wp = require("../webpush");

let ok = 0, fallos = 0;
const prueba = async (nombre, fn) => {
  try { await fn(); ok++; console.log("  ✔ " + nombre); }
  catch (e) { fallos++; console.log("  ✘ " + nombre + "\n      " + (e && e.message)); }
};
const afirma = (c, m) => { if (!c) throw new Error(m || "falló la comprobación"); };
const igual = (a, b, m) => afirma(a === b, `${m || "valores distintos"}: se esperaba ${JSON.stringify(b)} y llegó ${JSON.stringify(a)}`);
const raiz = path.join(__dirname, "..", "public");

/* ----- Dispositivo simulado: genera sus llaves y descifra lo que recibe ----- */
function dispositivo(endpoint) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    sub: { endpoint, keys: { p256dh: wp.b64(ecdh.getPublicKey()), auth: wp.b64(auth) } },
    descifrar(body) {
      const salt = body.subarray(0, 16), idlen = body[20];
      const asPub = body.subarray(21, 21 + idlen), cifrado = body.subarray(21 + idlen);
      const ua = ecdh.getPublicKey();
      const ikm = Buffer.from(crypto.hkdfSync("sha256", ecdh.computeSecret(asPub), auth, Buffer.concat([Buffer.from("WebPush: info\0"), ua, asPub]), 32));
      const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
      const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
      const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
      d.setAuthTag(cifrado.subarray(-16));
      const plano = Buffer.concat([d.update(cifrado.subarray(0, -16)), d.final()]);
      afirma(plano[plano.length - 1] === 2, "falta el delimitador de relleno");
      return JSON.parse(plano.subarray(0, -1).toString());
    },
  };
}

/* ----- Servicio de push simulado (lo que en producción es FCM, Mozilla o Apple) ----- */
const recibidos = [];
const servicioPush = http.createServer((req, res) => {
  const trozos = [];
  req.on("data", (t) => trozos.push(t));
  req.on("end", () => {
    recibidos.push({ ruta: req.url, cabeceras: req.headers, cuerpo: Buffer.concat(trozos) });
    res.statusCode = req.url.startsWith("/gone") ? 410 : 201;
    res.end();
  });
});
const esperar = async (cond, ms = 3000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("tiempo agotado esperando el aviso"); await new Promise((r) => setTimeout(r, 25)); } };

(async () => {
  await new Promise((r) => servicioPush.listen(0, "127.0.0.1", r));
  const servidor = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const pushUrl = (n) => `http://127.0.0.1:${servicioPush.address().port}/${n}`;
  const api = async (metodo, ruta, cuerpo, cab = {}) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { "Content-Type": "application/json", ...cab }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { status: r.status, datos: await r.json().catch(() => ({})), cabeceras: r.headers };
  };
  const admin = { "x-admin-key": "clave-de-prueba" };

  console.log("\n1. Archivos de la PWA");
  await prueba("El manifest es válido (nombre, start_url, standalone, íconos 192 y 512)", async () => {
    const m = JSON.parse(fs.readFileSync(path.join(raiz, "manifest.webmanifest"), "utf8"));
    afirma(m.name && m.short_name && m.start_url && m.scope, "faltan nombre o rutas");
    igual(m.display, "standalone", "display");
    for (const t of ["192x192", "512x512"]) {
      const ic = m.icons.find((i) => i.sizes === t);
      afirma(ic && fs.existsSync(path.join(raiz, ic.src)), "falta el ícono " + t);
    }
  });
  await prueba("index.html enlaza el manifest, define viewport y theme-color", () => {
    const h = fs.readFileSync(path.join(raiz, "index.html"), "utf8");
    for (const t of ['rel="manifest"', 'name="viewport"', 'name="theme-color"', "/js/push.js"]) afirma(h.includes(t), "falta " + t);
  });
  await prueba("El service worker maneja install, activate, fetch, push, notificationclick y pushsubscriptionchange", () => {
    const sw = fs.readFileSync(path.join(raiz, "sw.js"), "utf8");
    for (const e of ["install", "activate", "fetch", "push", "notificationclick", "pushsubscriptionchange"]) afirma(sw.includes(`addEventListener("${e}"`), "falta " + e);
  });
  await prueba("El laboratorio de caché está integrado y usa los 12 métodos de la API Cache", () => {
    const codigo = fs.readFileSync(path.join(raiz, "sw.js"), "utf8") + fs.readFileSync(path.join(raiz, "js/cache-lab.js"), "utf8");
    const metodos = { "caches.open": /caches\.open\(/, "caches.has": /caches\.has\(/, "caches.keys": /caches\s*\.keys\(/, "caches.match": /caches\.match\(/, "caches.delete": /caches\.delete\(/, "cache.addAll": /\.addAll\(/, "cache.add": /\bcache\.add\(/, "cache.put": /\.put\(/, "cache.match": /cache\.match\(/, "cache.matchAll": /\.matchAll\(/, "cache.keys": /cache\.keys\(/, "cache.delete": /cache\.delete\(/ };
    for (const [n, re] of Object.entries(metodos)) afirma(re.test(codigo), "no se usa " + n);
    afirma(fs.existsSync(path.join(raiz, "cache-lab.html")) && fs.readFileSync(path.join(raiz, "index.html"), "utf8").includes("/cache-lab.html"), "falta la página o el enlace");
  });
  await prueba("Todos los archivos que el service worker guarda en caché existen", () => {
    const sw = fs.readFileSync(path.join(raiz, "sw.js"), "utf8");
    const rutas = [...sw.matchAll(/^\s+"(\/[^"]*)",$/gm)].map((m) => m[1]).filter((r) => r !== "/");
    afirma(rutas.length >= 10, "no se leyó la lista de caché");
    for (const r of rutas) afirma(fs.existsSync(path.join(raiz, r)), "no existe " + r);
  });
  await prueba("El servidor entrega manifest, sw.js y la página con el tipo correcto", async () => {
    for (const [ruta, tipo] of [["/manifest.webmanifest", "manifest"], ["/sw.js", "javascript"], ["/", "html"]]) {
      const r = await fetch(base + ruta);
      afirma(r.ok && r.headers.get("content-type").includes(tipo), `${ruta} → ${r.status} ${r.headers.get("content-type")}`);
    }
  });

  await prueba("Con FORCE_HTTPS=1 redirige HTTP a HTTPS y activa HSTS", async () => {
    process.env.FORCE_HTTPS = "1";
    const r = await fetch(base + "/", { redirect: "manual", headers: { "x-forwarded-proto": "http", host: "brote.example" } });
    const s = await fetch(base + "/", { headers: { "x-forwarded-proto": "https" } });
    process.env.FORCE_HTTPS = "0";
    igual(r.status, 301, "estado"); afirma((r.headers.get("location") || "").startsWith("https://"), "Location");
    afirma((s.headers.get("strict-transport-security") || "").includes("max-age"), "HSTS");
  });

  console.log("\n2. Protocolo Web Push");
  await prueba("El cifrado coincide con el vector de prueba del RFC 8291 (apéndice A)", () => {
    const cuerpo = wp.cifrar("When I grow up, I want to be a watermelon",
      "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg",
      { asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", salt: "DGv6ra1nlYgDCS1FRnbzlw" });
    igual(wp.b64(cuerpo), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN", "cuerpo cifrado");
  });
  await prueba("Un mensaje cifrado por el servidor lo descifra el dispositivo (ida y vuelta)", () => {
    const d = dispositivo("http://x");
    const m = { titulo: "Prueba ñandú 🌱", cuerpo: "acentos y emoji" };
    const r = d.descifrar(wp.cifrar(JSON.stringify(m), d.sub.keys.p256dh, d.sub.keys.auth));
    igual(JSON.stringify(r), JSON.stringify(m), "mensaje");
  });
  await prueba("La llave pública VAPID es un punto P-256 de 65 bytes", async () => {
    const { status, datos } = await api("GET", "/api/push/clave");
    igual(status, 200, "estado");
    const k = wp.deB64(datos.publicKey);
    afirma(k.length === 65 && k[0] === 4, "formato de llave");
  });

  console.log("\n3. API de suscripción");
  const disp = dispositivo(pushUrl("push/dispositivo-1"));
  await prueba("Rechaza suscripciones inválidas (llaves malas, endpoint no permitido)", async () => {
    igual((await api("POST", "/api/push/suscribir", { subscription: { endpoint: disp.sub.endpoint, keys: { p256dh: "abc", auth: "abc" } } })).status, 400, "llaves malas");
    process.env.PUSH_ALLOW_ANY = "0"; // modo producción: solo servicios de push conocidos
    const a = await api("POST", "/api/push/suscribir", { subscription: { ...disp.sub, endpoint: "https://evil.example.com/x" } });
    const b = await api("POST", "/api/push/suscribir", { subscription: { ...disp.sub, endpoint: "http://127.0.0.1:22/x" } });
    const c = await api("POST", "/api/push/suscribir", { subscription: { ...disp.sub, endpoint: "https://fcm.googleapis.com/fcm/send/abc" } });
    process.env.PUSH_ALLOW_ANY = "1";
    igual(a.status, 400, "dominio ajeno"); igual(b.status, 400, "http local"); igual(c.status, 201, "FCM permitido");
    db.prepare("DELETE FROM Suscripciones WHERE Endpoint LIKE 'https://fcm.googleapis.com%'").run();
  });
  await prueba("Guarda la suscripción y evita duplicados", async () => {
    igual((await api("POST", "/api/push/suscribir", { subscription: disp.sub })).status, 201, "alta");
    igual((await api("POST", "/api/push/suscribir", { subscription: disp.sub })).status, 201, "repetida");
    igual(db.prepare("SELECT COUNT(*) n FROM Suscripciones WHERE Endpoint=?").get(disp.sub.endpoint).n, 1, "filas");
  });
  await prueba("La notificación de prueba llega cifrada, con VAPID válido y se descifra", async () => {
    recibidos.length = 0;
    const r = await api("POST", "/api/push/prueba", { endpoint: disp.sub.endpoint });
    igual(r.status, 200, "estado");
    const rec = recibidos[0];
    igual(rec.cabeceras["content-encoding"], "aes128gcm", "Content-Encoding");
    afirma(Number(rec.cabeceras.ttl) > 0, "TTL");
    const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(rec.cabeceras.authorization) || [];
    afirma(t && k, "cabecera Authorization");
    igual(k, (await api("GET", "/api/push/clave")).datos.publicKey, "llave k");
    const [cab, cuerpo, firma] = t.split(".");
    const pub = wp.deB64(k);
    const llave = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: wp.b64(pub.subarray(1, 33)), y: wp.b64(pub.subarray(33)) }, format: "jwk" });
    afirma(crypto.verify("sha256", Buffer.from(cab + "." + cuerpo), { key: llave, dsaEncoding: "ieee-p1363" }, wp.deB64(firma)), "firma ES256 inválida");
    const c = JSON.parse(wp.deB64(cuerpo));
    igual(c.aud, new URL(disp.sub.endpoint).origin, "aud"); afirma(c.exp > Date.now() / 1000, "exp"); afirma(c.sub.startsWith("mailto:"), "sub");
    igual(disp.descifrar(rec.cuerpo).titulo, "🌱 Avisos de Brote activados", "título");
  });
  await prueba("Renovación de suscripción: conserva los avisos y borra la anterior", async () => {
    const nuevo = dispositivo(pushUrl("push/dispositivo-1b"));
    await api("POST", "/api/push/recordatorios", { endpoint: disp.sub.endpoint, activo: true, hora: "07:30", tz: 360, plantas: [] });
    igual((await api("POST", "/api/push/suscribir", { subscription: nuevo.sub, endpointAnterior: disp.sub.endpoint })).status, 201, "alta");
    const fila = db.prepare("SELECT RiegoHora FROM Suscripciones WHERE Endpoint=?").get(nuevo.sub.endpoint);
    igual(fila.RiegoHora, "07:30", "hora conservada");
    igual(db.prepare("SELECT COUNT(*) n FROM Suscripciones WHERE Endpoint=?").get(disp.sub.endpoint).n, 0, "anterior borrada");
    db.prepare("DELETE FROM Suscripciones").run();
    await api("POST", "/api/push/suscribir", { subscription: disp.sub });
  });

  console.log("\n4. Avisos de pedido (backend ↔ pedidos)");
  const pedido = { nombre: "Ana Prueba", correo: "ana@example.com", direccion: "Calle Falsa 123, Puebla", cantidad: 2, pago: "Transferencia" };
  let folio, idPedido;
  await prueba("Crear un pedido y consultarlo sigue funcionando", async () => {
    const r = await api("POST", "/api/pedidos", pedido);
    igual(r.status, 201, "alta"); igual(r.datos.total, 698, "total");
    folio = r.datos.folio;
    igual((await api("GET", `/api/pedidos/${folio}?correo=ana@example.com`)).datos.estado, "Recibido", "estado");
    igual((await api("POST", "/api/pedidos", { ...pedido, correo: "mal" })).status, 400, "validación");
    idPedido = (await api("GET", "/api/admin/pedidos", null, admin)).datos.find((p) => p.Folio === folio).IdPedido;
  });
  await prueba("No se puede vincular un pedido con un correo equivocado", async () => {
    igual((await api("POST", "/api/push/pedido", { endpoint: disp.sub.endpoint, folio, correo: "otra@example.com" })).status, 404, "estado");
  });
  await prueba("Al cambiar el estado del pedido, el dispositivo vinculado recibe el aviso", async () => {
    igual((await api("POST", "/api/push/pedido", { endpoint: disp.sub.endpoint, folio, correo: "ana@example.com" })).status, 200, "vincular");
    igual((await api("PUT", `/api/admin/pedidos/${idPedido}`, { estado: "Enviado" })).status, 401, "sin clave");
    recibidos.length = 0;
    igual((await api("PUT", `/api/admin/pedidos/${idPedido}`, { estado: "Enviado" }, admin)).status, 200, "cambio");
    await esperar(() => recibidos.length === 1);
    const m = disp.descifrar(recibidos[0].cuerpo);
    afirma(m.titulo.includes(folio) && m.titulo.includes("Enviado"), "título: " + m.titulo);
    igual(m.url, "/#seguimiento", "url");
  });

  console.log("\n5. Recordatorios de riego (lógica de negocio)");
  const hoy = "2026-11-15";
  await prueba("Valida el horario y las plantas que envía el cliente", async () => {
    igual((await api("POST", "/api/push/recordatorios", { endpoint: "https://nadie", activo: true })).status, 404, "sin suscripción");
    const r = await api("POST", "/api/push/recordatorios", { endpoint: disp.sub.endpoint, activo: true, hora: "25:99", tz: 360, plantas: [{ nombre: "Albahaca", proximo: hoy }, { nombre: "X", proximo: "mal" }, null] });
    igual(r.datos.plantas, 1, "solo la planta válida");
    igual(db.prepare("SELECT RiegoHora h FROM Suscripciones WHERE Endpoint=?").get(disp.sub.endpoint).h, "08:00", "hora inválida → 08:00");
  });
  await prueba("No avisa antes de la hora elegida (zona horaria de la persona)", async () => {
    recibidos.length = 0;
    await avisos.revisarRiego(Date.parse("2026-11-15T13:59:00Z")); // 07:59 en México (UTC-6)
    igual(recibidos.length, 0, "avisos");
  });
  await prueba("A la hora elegida avisa con el nombre de la planta, y una sola vez al día", async () => {
    await avisos.revisarRiego(Date.parse("2026-11-15T14:01:00Z")); // 08:01 local
    await avisos.revisarRiego(Date.parse("2026-11-15T20:00:00Z")); // mismo día
    igual(recibidos.length, 1, "avisos");
    const m = disp.descifrar(recibidos[0].cuerpo);
    igual(m.cuerpo, "Tu albahaca necesita agua hoy.", "texto");
  });
  await prueba("Sigue avisando si la planta se atrasa, pero deja de insistir tras 6 días", async () => {
    recibidos.length = 0;
    await avisos.revisarRiego(Date.parse("2026-11-16T14:01:00Z")); // 1 día de atraso
    igual(recibidos.length, 1, "día 1");
    await avisos.revisarRiego(Date.parse("2026-11-22T14:01:00Z")); // 7 días de atraso
    igual(recibidos.length, 1, "no insiste");
  });
  await prueba("No avisa si no hay plantas que regar", async () => {
    await api("POST", "/api/push/recordatorios", { endpoint: disp.sub.endpoint, activo: true, hora: "08:00", tz: 360, plantas: [{ nombre: "Cilantro", proximo: "2026-12-30" }] });
    recibidos.length = 0;
    await avisos.revisarRiego(Date.parse("2026-12-01T14:01:00Z"));
    igual(recibidos.length, 0, "avisos");
  });

  console.log("\n6. Administrador");
  await prueba("Difundir exige la clave de administrador", async () => {
    igual((await api("POST", "/api/admin/push/difundir", { titulo: "Hola", cuerpo: "Mundo" })).status, 401, "sin clave");
    igual((await api("GET", "/api/admin/push")).status, 401, "estadísticas sin clave");
  });
  await prueba("Difundir envía a todos y registra la notificación", async () => {
    recibidos.length = 0;
    igual((await api("POST", "/api/admin/push/difundir", { titulo: "", cuerpo: "x" }, admin)).status, 400, "validación");
    const r = await api("POST", "/api/admin/push/difundir", { titulo: "Nueva guía", cuerpo: "Cómo podar la albahaca", url: "/#huerto" }, admin);
    igual(r.datos.enviadas, 1, "enviadas");
    igual(disp.descifrar(recibidos[0].cuerpo).titulo, "Nueva guía", "título");
    const e = (await api("GET", "/api/admin/push", null, admin)).datos;
    igual(e.suscripciones, 1, "suscripciones"); afirma(e.ultimas.some((n) => n.Tipo === "difusion"), "bitácora");
  });
  await prueba("Una suscripción cancelada por el usuario (410) se elimina sola", async () => {
    const muerta = dispositivo(pushUrl("gone/1"));
    await api("POST", "/api/push/suscribir", { subscription: muerta.sub });
    const r = await api("POST", "/api/admin/push/difundir", { titulo: "Prueba", cuerpo: "Limpieza" }, admin);
    igual(r.datos.eliminadas, 1, "eliminadas");
    igual(db.prepare("SELECT COUNT(*) n FROM Suscripciones WHERE Endpoint=?").get(muerta.sub.endpoint).n, 0, "fila");
  });
  await prueba("Cancelar la suscripción la borra", async () => {
    igual((await api("DELETE", "/api/push/suscribir", { endpoint: disp.sub.endpoint })).datos.borradas, 1, "borradas");
  });

  console.log(`\nResultado: ${ok} correctas, ${fallos} con error.`);
  servidor.close(); servicioPush.close();
  process.exit(fallos ? 1 : 0);
})();
