/* ==========================================================================
   Brote – Service worker (modo sin conexión)
   Estrategias:
     · Página, estilos y scripts: "red primero". Si hay Internet se descarga la
       versión más nueva; si no, se entrega la copia guardada.
     · Imágenes e íconos: "caché primero" (cargan al instante y sin Internet).
     · Video: se guarda completo al instalar y se sirve desde la copia, con
       soporte de rangos para que se pueda adelantar y retroceder.
     · Notificaciones push: el evento "push" muestra el aviso aunque la app esté
       cerrada; "notificationclick" abre o enfoca la app en la sección indicada.
     · /api/ nunca se guarda: los pedidos sin conexión los maneja app.js con
       una cola local que se envía cuando vuelve la conexión.
   ========================================================================== */

// Al cambiar este nombre, el navegador instala una versión nueva y borra las copias viejas
const VERSION = "brote-v10";
const DINAMICA = VERSION + "-dinamica"; // respuestas que guarda el laboratorio de caché mientras se usa

// Imprescindibles: si falla alguno, no se instala la versión
const BASE = [
  "/",
  "/index.html",
  "/css/estilos.css",
  "/js/app.js",
  "/js/huerto.js",
  "/js/luz.js",
  "/js/push.js",
  "/cache-lab.html",
  "/js/cache-lab.js",
  "/css/cache-lab.css",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

// Pesados: se guardan "en lo posible"; si alguno falla, la instalación continúa
const MEDIOS = [
  "/img/kit-completo.png",
  "/img/contenido.jpg",
  "/img/sembrando.jpg",
  "/img/brotes.jpg",
  "/img/planta.png",
  "/img/cocinando.png",
  "/video/brote.mp4",
];

// Instalación: guarda los archivos base y luego los medios
self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(VERSION).then(async (c) => {
      await c.addAll(BASE);
      await Promise.allSettled(MEDIOS.map((ruta) => c.add(ruta)));
    })
  );
  self.skipWaiting();
});

// Activación: borra las cachés de versiones anteriores
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((claves) => Promise.all(claves.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

// Entrega un fragmento (Range) de un video guardado
async function conRango(req, guardada) {
  const rango = req.headers.get("range");
  if (!rango) return guardada;

  const m = /bytes=(\d*)-(\d*)/.exec(rango);
  const blob = await guardada.blob();
  const total = blob.size;
  let inicio = m && m[1] ? parseInt(m[1], 10) : 0;
  let fin = m && m[2] ? parseInt(m[2], 10) : total - 1;
  if (m && !m[1] && m[2]) {
    inicio = Math.max(0, total - parseInt(m[2], 10)); // "bytes=-N": los últimos N bytes
    fin = total - 1;
  }
  fin = Math.min(fin, total - 1);

  if (inicio >= total || inicio > fin) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
  }

  return new Response(blob.slice(inicio, fin + 1), {
    status: 206,
    headers: {
      "Content-Type": guardada.headers.get("Content-Type") || "video/mp4",
      "Content-Range": `bytes ${inicio}-${fin}/${total}`,
      "Content-Length": String(fin - inicio + 1),
      "Accept-Ranges": "bytes",
    },
  });
}

/* ---------- Laboratorio de caché (cache-lab.html) ---------- */
// Devuelve la misma respuesta, pero indicando de dónde salió (la página lo muestra en la bitácora).
// Los valores de las cabeceras HTTP no admiten acentos, por eso se usan códigos: cache, red, cache-sin-red, cache-actualizando, ninguno
const marcar = (res, origen) => {
  const h = new Headers(res.headers);
  h.set("X-Origen", origen);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
};
const sinConexion = () => new Response("Sin conexión y sin copia guardada", { status: 503, headers: { "X-Origen": "ninguno" } });

/* ---------- Estrategias ---------- */
async function cacheFirst(req) {
  const cache = await caches.open(DINAMICA);
  const guardada = await cache.match(req);
  if (guardada) return marcar(guardada, "cache");
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return marcar(res, "red");
  } catch {
    return sinConexion();
  }
}
async function networkFirst(req) {
  const cache = await caches.open(DINAMICA);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return marcar(res, "red");
  } catch {
    const guardada = await cache.match(req);
    return guardada ? marcar(guardada, "cache-sin-red") : sinConexion();
  }
}
async function staleWhileRevalidate(req, evento) {
  const cache = await caches.open(DINAMICA);
  const guardada = await cache.match(req);
  const actualizar = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
  if (guardada) {
    evento.waitUntil(actualizar); // la copia vieja se entrega ya; la nueva se guarda para la próxima vez
    return marcar(guardada, "cache-actualizando");
  }
  const res = await actualizar;
  return res ? marcar(res, "red") : sinConexion();
}
async function cacheOnly(req) {
  const guardada = await caches.match(req);
  return guardada ? marcar(guardada, "cache") : sinConexion();
}
async function networkOnly(req) {
  try { return marcar(await fetch(req), "red"); } catch { return sinConexion(); }
}
const ESTRATEGIAS = { "cache-first": cacheFirst, "network-first": networkFirst, "stale-while-revalidate": staleWhileRevalidate, "cache-only": cacheOnly, "network-only": networkOnly };


// Cada solicitud de la página pasa por aquí
self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);

  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  // El laboratorio de caché elige la estrategia con la cabecera X-Estrategia
  const pedida = req.headers.get("X-Estrategia");
  if (pedida && ESTRATEGIAS[pedida]) {
    e.respondWith(ESTRATEGIAS[pedida](req, e));
    return;
  }

  // Video: primero la copia guardada; si no existe, la red
  if (url.pathname.startsWith("/video/")) {
    e.respondWith(
      caches.match(url.pathname).then((guardada) =>
        guardada
          ? conRango(req, guardada)
          : fetch(req).catch(() => new Response("Video no disponible sin conexión", { status: 503 }))
      )
    );
    return;
  }

  // Imágenes e íconos: caché primero
  if (url.pathname.startsWith("/img/") || url.pathname.startsWith("/icons/")) {
    e.respondWith(
      caches.match(req).then(
        (m) =>
          m ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copia = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copia));
            }
            return res;
          })
      )
    );
    return;
  }

  // Resto (página, estilos, scripts): red primero, con respaldo en la copia guardada
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copia = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copia));
        }
        return res;
      })
      .catch(() => caches.match(req).then((m) => m || caches.match("/")))
  );
});

/* ---------- Notificaciones push ---------- */

// Llega un mensaje del servidor (aunque la página esté cerrada o en segundo plano)
self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { cuerpo: e.data ? e.data.text() : "" };
  }
  e.waitUntil(
    self.registration.showNotification(d.titulo || "Brote", {
      body: d.cuerpo || "Tienes novedades en tu huerto.",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: d.tag || "brote",
      renotify: true, // si llega otro aviso con la misma etiqueta, vuelve a sonar
      lang: "es",
      data: { url: d.url || "/" },
    })
  );
});

// Al tocar el aviso: enfoca la app si ya está abierta; si no, la abre
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const destino = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
      const abierta = ventanas.find((w) => new URL(w.url).origin === self.location.origin);
      if (abierta) return abierta.focus().then((c) => (c && "navigate" in c ? c.navigate(destino) : c));
      return self.clients.openWindow(destino);
    })
  );
});

// El navegador renovó o invalidó la suscripción: se vuelve a suscribir y se avisa al servidor
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil(
    (async () => {
      const { publicKey } = await (await fetch("/api/push/clave")).json();
      const pad = "=".repeat((4 - (publicKey.length % 4)) % 4);
      const clave = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/") + pad), (c) => c.charCodeAt(0));
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clave });
      await fetch("/api/push/suscribir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON(), endpointAnterior: e.oldSubscription && e.oldSubscription.endpoint }),
      });
    })().catch(() => {})
  );
});
