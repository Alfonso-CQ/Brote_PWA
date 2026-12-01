/* ==========================================================================
   Brote – Protocolo Web Push implementado con el módulo "crypto" de Node.
     · VAPID (RFC 8292): identifica al servidor ante el servicio de push con un JWT firmado (ES256).
     · Cifrado del mensaje (RFC 8291 + RFC 8188): aes128gcm, para que solo el
       dispositivo del usuario pueda leer el contenido.
   No depende de paquetes externos. El cifrado se comprueba en test/verificar.js
   con el vector de prueba oficial del RFC 8291.
   ========================================================================== */
const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const http = require("http");
const path = require("path");

const b64 = (b) => Buffer.from(b).toString("base64url");
const deB64 = (s) => Buffer.from(String(s), "base64url");

/* ---------- Llaves VAPID ---------- */
// Se toman de las variables VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY o del archivo data/vapid.json.
// Si no existen, se generan una sola vez. Cambiarlas invalida las suscripciones anteriores.
function cargarVapid(dir) {
  const jwkDe = (publicKey, d) => {
    const pub = deB64(publicKey);
    return { kty: "EC", crv: "P-256", x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33, 65)), d };
  };
  let par = null;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    par = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const archivo = path.join(dir, "vapid.json");
    try {
      par = JSON.parse(fs.readFileSync(archivo, "utf8"));
    } catch {
      const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const jwk = privateKey.export({ format: "jwk" });
      par = { publicKey: b64(Buffer.concat([Buffer.from([4]), deB64(jwk.x), deB64(jwk.y)])), privateKey: jwk.d };
      fs.writeFileSync(archivo, JSON.stringify(par), { mode: 0o600 });
    }
  }
  return { publicKey: par.publicKey, jwk: jwkDe(par.publicKey, par.privateKey) };
}

function firmarVapid(endpoint, vapid, subject) {
  const cab = b64(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const cuerpo = b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const firma = crypto.sign("sha256", Buffer.from(cab + "." + cuerpo), {
    key: crypto.createPrivateKey({ key: vapid.jwk, format: "jwk" }),
    dsaEncoding: "ieee-p1363",
  });
  return `${cab}.${cuerpo}.${b64(firma)}`;
}

/* ---------- Cifrado aes128gcm (RFC 8291) ---------- */
// "fijo" ({ asPrivate, salt }) solo se usa en las pruebas con el vector del RFC
function cifrar(payload, p256dh, auth, fijo = {}) {
  const ua = deB64(p256dh);
  const secretoAuth = deB64(auth);
  const ecdh = crypto.createECDH("prime256v1");
  if (fijo.asPrivate) ecdh.setPrivateKey(deB64(fijo.asPrivate));
  else ecdh.generateKeys();
  const asPublica = ecdh.getPublicKey();
  const secreto = ecdh.computeSecret(ua);

  const infoLlave = Buffer.concat([Buffer.from("WebPush: info\0"), ua, asPublica]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", secreto, secretoAuth, infoLlave, 32));
  const salt = fijo.salt ? deB64(fijo.salt) : crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  const c = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const cifrado = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublica.length]), asPublica, cifrado]);
}

/* ---------- Validación del endpoint ---------- */
// El servidor hace peticiones al endpoint que manda el navegador. Para evitar que alguien lo use
// contra otros sitios (SSRF), solo se aceptan los servicios de push de los navegadores conocidos.
const SERVICIOS_PUSH = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge, Opera, Brave (Android y escritorio)
  /(^|\.)push\.services\.mozilla\.com$/, // Firefox
  /(^|\.)push\.apple\.com$/, // Safari / iOS
  /(^|\.)notify\.windows\.com$/, // Edge (Windows)
];
function endpointValido(endpoint) {
  try {
    if (typeof endpoint !== "string" || endpoint.length > 600) return false;
    const u = new URL(endpoint);
    if (process.env.PUSH_ALLOW_ANY === "1") return u.protocol === "https:" || u.protocol === "http:"; // solo pruebas
    return u.protocol === "https:" && SERVICIOS_PUSH.some((r) => r.test(u.hostname));
  } catch {
    return false;
  }
}
function llavesValidas(keys) {
  try {
    const p = deB64(keys.p256dh);
    return p.length === 65 && p[0] === 4 && deB64(keys.auth).length === 16;
  } catch {
    return false;
  }
}

/* ---------- Envío ---------- */
// Devuelve { status }. 404/410 significan que la suscripción ya no existe.
function enviar(sub, mensaje, vapid, { subject, ttl = 86400, urgencia = "normal", tema } = {}) {
  return new Promise((ok, mal) => {
    const cuerpo = cifrar(JSON.stringify(mensaje), sub.p256dh, sub.auth);
    const u = new URL(sub.endpoint);
    const cabeceras = {
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "Content-Length": cuerpo.length,
      TTL: String(ttl),
      Urgency: urgencia,
      Authorization: `vapid t=${firmarVapid(sub.endpoint, vapid, subject)}, k=${vapid.publicKey}`,
    };
    if (tema) cabeceras.Topic = tema;
    const lib = u.protocol === "http:" ? http : https;
    const req = lib.request(u, { method: "POST", headers: cabeceras, timeout: 10000 }, (res) => {
      res.resume();
      res.on("end", () => ok({ status: res.statusCode }));
    });
    req.on("timeout", () => req.destroy(new Error("Tiempo agotado")));
    req.on("error", mal);
    req.end(cuerpo);
  });
}

module.exports = { cargarVapid, firmarVapid, cifrar, enviar, endpointValido, llavesValidas, b64, deB64 };
