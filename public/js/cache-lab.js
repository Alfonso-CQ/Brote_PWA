/* Laboratorio de caché de Brote – interfaz. Usa la API Cache desde la página (window.caches) y pide recursos al service worker. */
"use strict";
const $ = (s) => document.querySelector(s);
const NOTAS = "brote-v10-notas"; // caché propia para contenido que crea la persona
const decir = (t, ok = true) => { const m = $("#msg"); m.textContent = t; m.className = ok ? "ok" : "error"; };

/* ---------- Estado ---------- */
function pintarRed() {
  const c = $("#e-red");
  c.textContent = navigator.onLine ? "Red: en línea" : "Red: SIN CONEXIÓN";
  c.classList.toggle("mal", !navigator.onLine);
}
addEventListener("online", pintarRed); addEventListener("offline", pintarRed); pintarRed();

async function pintarAlmacenamiento() {
  if (!navigator.storage || !navigator.storage.estimate) return ($("#e-alm").textContent = "Almacenamiento: no disponible");
  const { usage, quota } = await navigator.storage.estimate();
  $("#e-alm").textContent = `Almacenamiento: ${(usage / 1024).toFixed(0)} KB de ${(quota / 1048576).toFixed(0)} MB`;
}

/* ---------- Service worker e instalación ---------- */
if ("serviceWorker" in navigator) {
  addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      const listo = await navigator.serviceWorker.ready;
      $("#e-sw").textContent = "Service worker: activo (" + (listo.active ? listo.active.state : "…") + ")";
      reg.addEventListener("updatefound", () => ($("#e-sw").textContent = "Service worker: instalando una versión nueva…"));
      listar();
    } catch (e) { $("#e-sw").textContent = "Service worker: error"; }
  });
} else $("#e-sw").textContent = "Service worker: no compatible";

let evInstalar;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); evInstalar = e; $("#instalar").hidden = false; });
$("#instalar").onclick = async () => { if (!evInstalar) return; evInstalar.prompt(); await evInstalar.userChoice; evInstalar = null; $("#instalar").hidden = true; };

/* ---------- 1. Estrategias ---------- */
let n = 0;
const ORIGEN = { red: "red", cache: "caché", "cache-sin-red": "caché (sin red)", "cache-actualizando": "caché (se actualiza en segundo plano)", ninguno: "ninguno" };
$("#pedir").onclick = async () => {
  const estrategia = $("#estrategia").value, t0 = performance.now();
  const li = document.createElement("li");
  try {
    const res = await fetch("/data/frases.json", { headers: { "X-Estrategia": estrategia } });
    const ms = Math.round(performance.now() - t0);
    if (!res.ok) throw new Error(await res.text());
    const frases = await res.json();
    li.textContent = `#${++n} ${estrategia}: salió de «${ORIGEN[res.headers.get("X-Origen")] || res.headers.get("X-Origen")}» en ${ms} ms. Respuesta generada por el servidor: ${res.headers.get("Date") || "—"}. «${frases[n % frases.length]}»`;
  } catch (e) {
    li.textContent = `#${++n} ${estrategia}: falló (${e.message}).`;
  }
  $("#bitacora").prepend(li);
  listar();
};
$("#limpiar-bitacora").onclick = () => ($("#bitacora").textContent = "");

/* ---------- 2. Explorador (API Cache directa) ---------- */
async function listar() {
  if (!("caches" in window)) return ($("#lista").textContent = "Este navegador no admite la API Cache.");
  const cont = $("#lista");
  const frag = document.createDocumentFragment(); // se arma completo y se reemplaza de una vez (sin parpadeo)
  for (const nombre of await caches.keys()) {                       // caches.keys()
    const cache = await caches.open(nombre);                          // caches.open()
    const peticiones = await cache.keys();                            // cache.keys()
    const caja = document.createElement("div");
    caja.className = "cache";
    const h = document.createElement("h4");
    h.append(`${nombre} (${peticiones.length})`);
    const borrar = Object.assign(document.createElement("button"), { className: "btn btn-claro btn-chico", textContent: "Borrar caché", type: "button" });
    borrar.onclick = async () => { await caches.delete(nombre); decir(`caches.delete("${nombre}") → caché eliminada.`); listar(); };  // caches.delete()
    h.append(borrar);
    const ul = document.createElement("ul");
    for (const p of peticiones) {
      const li = document.createElement("li");
      li.append(new URL(p.url).pathname + " ");
      const ver = Object.assign(document.createElement("button"), { className: "btn btn-claro btn-chico", textContent: "Ver", type: "button" });
      ver.onclick = () => ver_(cache, p);
      const del = Object.assign(document.createElement("button"), { className: "btn btn-claro btn-chico", textContent: "Quitar", type: "button" });
      del.onclick = async () => { const ok = await cache.delete(p); decir(`cache.delete() → ${ok}`, ok); listar(); };  // cache.delete()
      const acc = document.createElement("span"); acc.append(ver, " ", del);
      li.append(acc); ul.append(li);
    }
    caja.append(h, ul); frag.append(caja);
  }
  if (!frag.children.length) frag.append("No hay cachés todavía.");
  cont.replaceChildren(frag);
  pintarAlmacenamiento();
}
async function ver_(cache, peticion) {
  const res = await cache.match(peticion);                            // cache.match()
  const d = $("#detalle");
  d.hidden = false;
  const tipo = res.headers.get("content-type") || "";
  const cuerpo = /text|json|javascript|xml/.test(tipo) ? (await res.clone().text()).slice(0, 600) : `(contenido binario, ${tipo})`;
  d.textContent = `${peticion.method} ${peticion.url}\nEstado: ${res.status}  Tipo: ${tipo}\n\n${cuerpo}`;
}
$("#actualizar").onclick = listar;

$("#contar").onclick = async () => {
  let total = 0;
  for (const nombre of await caches.keys()) total += (await (await caches.open(nombre)).matchAll()).length;  // cache.matchAll()
  decir(`cache.matchAll() → ${total} respuesta(s) guardadas en ${(await caches.keys()).length} caché(s).`);
};

$("#f-nota").onsubmit = async (e) => {
  e.preventDefault();
  const slug = $("#n-nombre").value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  const existia = await caches.has(NOTAS);                           // caches.has()
  const cache = await caches.open(NOTAS);
  await cache.put(new Request("/notas/" + slug), new Response($("#n-texto").value, { headers: { "Content-Type": "text/plain; charset=utf-8" } }));  // cache.put()
  decir(`cache.put() → nota «${slug}» guardada en ${NOTAS} (${existia ? "el caché ya existía" : "caché nueva"}).`); e.target.reset(); listar();
};
$("#f-url").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const cache = await caches.open(NOTAS);
    await cache.add($("#u-url").value);                                // cache.add() (hace fetch y guarda; falla si la respuesta no es 2xx)
    decir(`cache.add() → «${$("#u-url").value}» guardado.`); listar();
  } catch (err) { decir("cache.add() falló: " + err.message, false); }
};
$("#f-buscar").onsubmit = async (e) => {
  e.preventDefault();
  const res = await caches.match($("#b-url").value);                   // caches.match(): busca en todos los cachés
  decir(res ? `caches.match() → encontrada (estado ${res.status}).` : "caches.match() → undefined (no hay copia guardada).", !!res);
};
$("#instalar").hidden = true;
pintarAlmacenamiento();
