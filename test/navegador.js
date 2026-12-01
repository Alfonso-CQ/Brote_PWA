/* ==========================================================================
   Brote – Verificación en un navegador real (Chromium sin pantalla): instalable,
   funciona sin conexión y el service worker muestra notificaciones push.
   Uso:  npm i --no-save puppeteer-core   y luego   npm run verificar:navegador
   (opcional: CHROME_PATH=/ruta/al/chrome). Usa una base de datos temporal.
   ========================================================================== */
const fs = require("fs"), os = require("os"), path = require("path");
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brote-nav-"));
process.env.ADMIN_KEY = "clave-de-prueba";

let puppeteer;
try { puppeteer = require("puppeteer-core"); } catch { console.log("Falta puppeteer-core: npm i --no-save puppeteer-core"); process.exit(2); }
const { app } = require("../server");

let ok = 0, fallos = 0;
const prueba = async (nombre, fn) => {
  try { await fn(); ok++; console.log("  ✔ " + nombre); } catch (e) { fallos++; console.log("  ✘ " + nombre + "\n      " + (e && e.message)); }
};
const afirma = (c, m) => { if (!c) throw new Error(m || "falló la comprobación"); };
const esperar = async (cond, ms = 8000) => { const t = Date.now(); while (!(await cond())) { if (Date.now() - t > ms) throw new Error("tiempo agotado"); await new Promise((r) => setTimeout(r, 100)); } };

(async () => {
  const servidor = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const origen = `http://localhost:${servidor.address().port}`;
  const candidatos = [process.env.CHROME_PATH, "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
  const executablePath = candidatos.find((c) => fs.existsSync(c));
  if (!executablePath) { console.log("No encontré Chrome/Chromium. Define CHROME_PATH."); process.exit(2); }
  const navegador = await puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
  const pagina = await navegador.newPage();
  const cdp = await pagina.createCDPSession();
  const errores = [];
  pagina.on("pageerror", (e) => errores.push(e.message));

  console.log("\nNavegador: " + (await navegador.version()));
  console.log("\n1. Instalación y service worker");
  await cdp.send("ServiceWorker.enable");
  let idRegistro;
  cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => { if (e.registrations[0]) idRegistro = e.registrations[0].registrationId; });
  await pagina.goto(origen, { waitUntil: "networkidle0" });

  await prueba("No pide permiso de notificaciones al cargar la página", async () => {
    afirma((await pagina.evaluate(() => Notification.permission)) === "default", "el permiso no debería estar decidido");
  });
  await prueba("El service worker se registra y queda activo", async () => {
    await esperar(() => pagina.evaluate(async () => !!(await navigator.serviceWorker.ready).active));
  });
  await prueba("La caché brote-v10 guarda los archivos base (incluido push.js)", async () => {
    await esperar(() => pagina.evaluate(async () => (await caches.has("brote-v10")) && !!(await (await caches.open("brote-v10")).match("/js/push.js"))));
    const n = await pagina.evaluate(async () => (await (await caches.open("brote-v10")).keys()).length);
    afirma(n >= 10, "pocas entradas en caché: " + n);
  });
  await prueba("Chrome no reporta errores de instalabilidad (manifest + service worker)", async () => {
    const r = await cdp.send("Page.getInstallabilityErrors");
    afirma(r.installabilityErrors.length === 0, JSON.stringify(r.installabilityErrors));
  });
  await prueba("El manifest se carga con los datos correctos", async () => {
    const m = await pagina.evaluate(async () => (await fetch(document.querySelector('link[rel=manifest]').href)).json());
    afirma(m.display === "standalone" && m.icons.length >= 2, "manifest incompleto");
  });

  console.log("\n1b. Laboratorio de caché integrado (cache-lab.html)");
  await prueba("El laboratorio abre y muestra de dónde sale cada respuesta (caché primero)", async () => {
    await pagina.goto(origen + "/cache-lab.html", { waitUntil: "networkidle0" });
    await pagina.evaluate(() => navigator.serviceWorker.ready);
    const pedir = async () => { const n = await pagina.$$eval("#bitacora li", (l) => l.length); await pagina.select("#estrategia", "cache-first"); await pagina.click("#pedir"); await esperar(() => pagina.$$eval("#bitacora li", (l, a) => l.length > a, n)); return pagina.$eval("#bitacora li", (e) => e.textContent); };
    const a = await pedir(), b = await pedir();
    afirma(a.includes("«red»") && b.includes("«caché»"), a + " | " + b);
  });
  await prueba("El explorador lista el caché brote-v10 y guarda una nota con cache.put", async () => {
    await pagina.click("#actualizar");
    await esperar(() => pagina.$eval("#lista", (e) => e.textContent.includes("brote-v10 (") && e.textContent.includes("brote-v10-dinamica")));
    await pagina.type("#n-nombre", "mi-nota"); await pagina.type("#n-texto", "Hola caché"); await pagina.click("#f-nota button");
    await esperar(() => pagina.$eval("#lista", (e) => e.textContent.includes("/notas/mi-nota")));
  });
  await pagina.goto(origen, { waitUntil: "networkidle0" });

  console.log("\n2. Funcionamiento sin conexión");
  await prueba("Con el servidor apagado, la página recarga desde la caché", async () => {
    servidor.close(); servidor.closeAllConnections(); // sin servidor no hay red: el service worker solo puede usar su caché
    await pagina.setOfflineMode(true);
    await pagina.reload({ waitUntil: "domcontentloaded" });
    afirma(await pagina.$("#huerto"), "no apareció Mi huerto");
    afirma(await pagina.$("#luz"), "no apareció Mi ventana");
    afirma(await pagina.$("#avisos"), "no apareció el panel de avisos");
    afirma((await pagina.title()).includes("Brote"), "título inesperado");
    await pagina.setOfflineMode(false);
  });
  await prueba("Mi huerto funciona sin conexión y entrega las plantas para los avisos", async () => {
    await pagina.setOfflineMode(true);
    await pagina.evaluate(() => {
      const f = document.querySelector("#h-fecha");
      const d = new Date(); f.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      document.querySelector("#h-form").requestSubmit();
    });
    const r = await pagina.evaluate(() => window.BroteHuerto.recordatorios());
    await pagina.setOfflineMode(false);
    afirma(r.length === 1 && r[0].nombre && /^\d{4}-\d{2}-\d{2}$/.test(r[0].proximo), JSON.stringify(r));
  });

  await prueba("El laboratorio de caché también abre sin servidor", async () => {
    await pagina.setOfflineMode(true);
    await pagina.goto(origen + "/cache-lab.html", { waitUntil: "domcontentloaded" });
    afirma((await pagina.title()).includes("Laboratorio de caché") && (await pagina.$("#explorador")), "no abrió");
    await pagina.goto(origen, { waitUntil: "domcontentloaded" });
    await pagina.setOfflineMode(false);
  });

  console.log("\n3. Notificaciones push en el service worker");
  await navegador.defaultBrowserContext().overridePermissions(origen, ["notifications"]);
  await prueba("Un push con la app abierta o en segundo plano muestra la notificación", async () => {
    await esperar(() => !!idRegistro);
    await cdp.send("ServiceWorker.deliverPushMessage", { origin: origen, registrationId: idRegistro, data: JSON.stringify({ titulo: "💧 Hoy toca regar", cuerpo: "Tu albahaca necesita agua hoy.", url: "/#huerto", tag: "brote-riego" }) });
    await esperar(() => pagina.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).length > 0));
    const n = await pagina.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((x) => ({ t: x.title, b: x.body, tag: x.tag, url: x.data && x.data.url, icon: x.icon })));
    afirma(n[0].t === "💧 Hoy toca regar" && n[0].b === "Tu albahaca necesita agua hoy." && n[0].tag === "brote-riego" && n[0].url === "/#huerto" && n[0].icon.endsWith("/icons/icon-192.png"), JSON.stringify(n));
  });
  await prueba("Un push sin contenido muestra un aviso genérico (no se rompe)", async () => {
    await cdp.send("ServiceWorker.deliverPushMessage", { origin: origen, registrationId: idRegistro, data: "" });
    await esperar(() => pagina.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications({ tag: "brote" })).length > 0));
  });
  await prueba("Sin servicio de push disponible, el botón Activar avisos muestra un error claro y no se rompe", async () => {
    await pagina.click("#avisos-activar");
    await esperar(() => pagina.evaluate(() => document.querySelector("#avisos-texto").classList.contains("error")), 25000);
    const t = await pagina.$eval("#avisos-texto", (e) => e.textContent);
    afirma(t.length > 10, "sin mensaje");
    console.log("      (mensaje mostrado: «" + t + "»)");
  });
  await prueba("La página no tuvo errores de JavaScript", () => afirma(errores.length === 0, errores.join(" | ")));

  console.log(`\nResultado: ${ok} correctas, ${fallos} con error.`);
  await navegador.close(); servidor.close();
  process.exit(fallos ? 1 : 0);
})();
