/* ==========================================================================
   Brote – Notificaciones push (frontend).
   · El permiso se pide SOLO cuando la persona toca "Activar avisos" (nunca al cargar la página).
   · Se suscribe con la llave pública VAPID del servidor y envía la suscripción a /api/push.
   · Los avisos de riego se arman con las plantas de "Mi huerto" (evento "brote:huerto").
   · Los avisos de pedido se vinculan con folio y correo desde "Consulta tu pedido".
   Requiere HTTPS (o localhost). En iPhone/iPad hay que instalar la app en la pantalla de inicio.
   ========================================================================== */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const HORA_CLAVE = "brote.avisos.hora";
  const compatible = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  const api = async (ruta, metodo, cuerpo) => {
    const r = await fetch(ruta, { method: metodo, headers: { "Content-Type": "application/json" }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const datos = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(datos.error || "No se pudo completar la acción.");
    return datos;
  };
  const aBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  const registro = () => navigator.serviceWorker.ready;
  const suscripcion = async () => (await registro()).pushManager.getSubscription();
  const hora = () => ($("#avisos-hora") && $("#avisos-hora").value) || localStorage.getItem(HORA_CLAVE) || "08:00";

  /* --- Suscribir / cancelar --- */
  async function activar() {
    if (!compatible) throw new Error("Este navegador no admite notificaciones push.");
    const permiso = await Notification.requestPermission(); // se llama desde un toque del usuario
    if (permiso !== "granted") throw new Error(permiso === "denied" ? "Bloqueaste las notificaciones. Actívalas desde los permisos del sitio en tu navegador." : "No se concedió el permiso.");
    const reg = await registro();
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { publicKey } = await api("/api/push/clave");
      // Si el servicio de push del navegador no responde, no se queda esperando para siempre
      const limite = new Promise((_, no) => setTimeout(() => no(Object.assign(new Error("Tiempo agotado"), { name: "AbortError" })), 12000));
      sub = await Promise.race([reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aBytes(publicKey) }), limite]);
    }
    await api("/api/push/suscribir", "POST", { subscription: sub.toJSON() });
    return sub;
  }
  async function desactivar() {
    const sub = await suscripcion();
    if (!sub) return;
    await api("/api/push/suscribir", "DELETE", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  }

  /* --- Avisos de riego: se envían las plantas de Mi huerto --- */
  async function sincronizar(activo = true) {
    const sub = compatible && (await suscripcion());
    if (!sub) return;
    const plantas = window.BroteHuerto ? window.BroteHuerto.recordatorios() : [];
    await api("/api/push/recordatorios", "POST", { endpoint: sub.endpoint, activo, hora: hora(), tz: new Date().getTimezoneOffset(), plantas });
  }
  let espera;
  document.addEventListener("brote:huerto", () => {
    clearTimeout(espera);
    espera = setTimeout(() => localStorage.getItem(HORA_CLAVE + ".activo") === "1" && sincronizar().catch(() => {}), 1500);
  });

  /* --- Panel "Avisos" (Mi huerto) --- */
  const panel = $("#avisos");
  const texto = $("#avisos-texto"), btnOn = $("#avisos-activar"), btnOff = $("#avisos-desactivar"), campoHora = $("#avisos-hora");
  const decir = (t, error) => { texto.textContent = t; texto.classList.toggle("error", !!error); };

  async function pintar() {
    if (!panel) return;
    if (!compatible) {
      decir("Tu navegador no admite avisos push. En iPhone o iPad, instala Brote en la pantalla de inicio (Compartir → Agregar a inicio) y ábrela desde ahí.");
      btnOn.hidden = true;
      campoHora.closest("label").hidden = true;
      return;
    }
    const sub = await suscripcion().catch(() => null);
    const activo = !!sub && Notification.permission === "granted";
    btnOn.hidden = activo;
    btnOff.hidden = !activo;
    campoHora.closest("label").hidden = !activo;
    campoHora.value = localStorage.getItem(HORA_CLAVE) || "08:00";
    decir(activo ? "Avisos activados: te diremos cuándo toca regar, aunque Brote esté cerrada." : "Activa los avisos y te recordamos regar a la hora que elijas, aunque Brote esté cerrada.");
  }

  if (panel) {
    btnOn.onclick = async () => {
      btnOn.disabled = true;
      try {
        const sub = await activar();
        localStorage.setItem(HORA_CLAVE + ".activo", "1");
        await sincronizar();
        await api("/api/push/prueba", "POST", { endpoint: sub.endpoint }).catch(() => {});
        await pintar();
      } catch (e) {
        decir(e.name === "TypeError" ? "Sin conexión con el servidor. Inténtalo de nuevo cuando tengas Internet." : e.name === "AbortError" ? "No se pudo conectar con el servicio de notificaciones. Revisa tu conexión e inténtalo de nuevo." : e.message, true);
      }
      btnOn.disabled = false;
    };
    btnOff.onclick = async () => {
      await desactivar().catch(() => {});
      localStorage.removeItem(HORA_CLAVE + ".activo");
      pintar();
    };
    campoHora.onchange = () => {
      localStorage.setItem(HORA_CLAVE, campoHora.value);
      sincronizar().catch(() => {});
    };
    pintar();
  }

  /* --- Avisos de pedido (Consulta tu pedido) --- */
  document.addEventListener("brote:pedido", (e) => {
    const salida = $("#estado");
    if (!salida || !compatible) return;
    salida.parentElement.querySelector(".aviso-pedido")?.remove();
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-claro btn-chico aviso-pedido";
    b.textContent = "🔔 Avisarme cuando cambie mi pedido";
    b.onclick = async () => {
      b.disabled = true;
      try {
        const sub = await activar();
        await api("/api/push/pedido", "POST", { endpoint: sub.endpoint, folio: e.detail.folio, correo: e.detail.correo });
        b.textContent = "✅ Te avisaremos cuando cambie";
      } catch (err) {
        b.textContent = "🔔 Avisarme cuando cambie mi pedido";
        b.disabled = false;
        alert(err.message);
      }
    };
    salida.after(b);
  });

  // Al abrir la app se renuevan los datos de riego en el servidor (si los avisos están activos)
  if (compatible && localStorage.getItem(HORA_CLAVE + ".activo") === "1") setTimeout(() => sincronizar().catch(() => {}), 2000);

  window.BrotePush = { compatible, activar, desactivar, sincronizar };
})();
