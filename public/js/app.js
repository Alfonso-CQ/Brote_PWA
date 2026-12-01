/* ==========================================================================
   Brote – Lógica de la página principal
   Contenido:
     1. Utilidades
     2. PWA (service worker y botón de instalar)
     3. Menú móvil
     4. Precio y total
     5. Formulario de pedido (con cola para enviar sin conexión)
     6. Consulta de seguimiento
     7. Aviso de conexión
   ========================================================================== */


/* 1. UTILIDADES ----------------------------------------------------------- */

const $ = (selector) => document.querySelector(selector);

// Convierte un número en pesos mexicanos: 349 -> "$349.00"
const money = (n) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN" });

const MENSAJE_SIN_CONEXION = "Sin conexión. Intenta de nuevo cuando estés en línea.";

// Muestra un mensaje de éxito (ok = true) o de error dentro de un elemento
function mostrarMensaje(elemento, ok, texto) {
  elemento.className = ok ? "ok" : "error";
  elemento.textContent = texto;
}

// Guardado local seguro (si el navegador lo bloquea, la página sigue funcionando)
const guardarLocal = (clave, valor) => {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
  } catch {}
};
const leerLocal = (clave, respaldo) => {
  try {
    return JSON.parse(localStorage.getItem(clave)) ?? respaldo;
  } catch {
    return respaldo;
  }
};

// Llama a la API y devuelve { ok, datos, sinRed }. Si no hay internet, sinRed = true.
async function llamarApi(ruta, opciones) {
  let respuesta;
  try {
    respuesta = await fetch(ruta, opciones);
  } catch {
    return { ok: false, sinRed: true, datos: { error: MENSAJE_SIN_CONEXION } };
  }
  try {
    return { ok: respuesta.ok, sinRed: false, datos: await respuesta.json() };
  } catch {
    return { ok: false, sinRed: false, datos: { error: "El servidor no respondió como se esperaba. Intenta más tarde." } };
  }
}


/* 2. PWA: SERVICE WORKER Y BOTÓN DE INSTALAR ------------------------------- */

if ("serviceWorker" in navigator) {
  addEventListener("load", () => navigator.serviceWorker.register("/sw.js"));
}

let instalador; // evento que guarda el navegador cuando la app se puede instalar

addEventListener("beforeinstallprompt", (evento) => {
  evento.preventDefault();
  instalador = evento;
  $("#instalar").hidden = false;
});

$("#instalar").onclick = async () => {
  instalador.prompt();
  await instalador.userChoice;
  $("#instalar").hidden = true;
};


/* 3. MENÚ MÓVIL ------------------------------------------------------------ */

const botonMenu = $("#menu");
const menu = $("#nav");

function cambiarMenu(abrir) {
  menu.classList.toggle("abierto", abrir);
  botonMenu.setAttribute("aria-expanded", String(abrir));
}

botonMenu.onclick = () => cambiarMenu(!menu.classList.contains("abierto"));

// Al elegir una opción, el menú se cierra
menu.onclick = (evento) => {
  if (evento.target.tagName === "A") cambiarMenu(false);
};


/* 4. PRECIO Y TOTAL -------------------------------------------------------- */

let precio = 349; // valor de respaldo; el servidor envía el precio vigente

function actualizarTotal() {
  const cantidad = Number($("#cantidad").value) || 0;
  $("#total").textContent = money(precio * cantidad);
}

fetch("/api/config")
  .then((respuesta) => respuesta.json())
  .then((config) => {
    precio = config.precio;
    $("#precio").textContent = money(precio);
    actualizarTotal();
  })
  .catch(() => {}); // sin conexión se conserva el precio de respaldo

$("#cantidad").oninput = actualizarTotal;


/* 5. FORMULARIO DE PEDIDO -------------------------------------------------- */
/* Si no hay Internet, el pedido se guarda en el dispositivo (cola) y se envía
   solo cuando vuelve la conexión. Cada pedido lleva un identificador único para
   que, aunque se reintente, el servidor no lo registre dos veces. */

const COLA = "brote.pedidosPendientes";
const MIS_PEDIDOS = "brote.misPedidos";
let enviando = false;

const nuevoId = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));

function pintarPendientes() {
  const n = leerLocal(COLA, []).length;
  $("#pendientes").textContent = n
    ? `Tienes ${n} pedido(s) guardado(s) en este dispositivo, pendiente(s) de enviar. Se enviarán solos cuando haya Internet.`
    : "";
}

function recordarPedido(datos, correo) {
  const lista = leerLocal(MIS_PEDIDOS, []);
  lista.push({ folio: datos.folio, correo, total: datos.total });
  guardarLocal(MIS_PEDIDOS, lista.slice(-10));
  $("#form-seg [name=folio]").value = datos.folio;
  $("#form-seg [name=correo]").value = correo;
}

async function enviarPendientes() {
  if (enviando) return;
  enviando = true;
  const salida = $("#resultado");

  try {
    for (const pedido of leerLocal(COLA, [])) {
      const { ok, sinRed, datos } = await llamarApi("/api/pedidos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pedido),
      });

      if (sinRed) break; // sigue sin conexión: se intentará después

      // El pedido se quita de la cola tanto si se aceptó como si el servidor lo rechazó
      guardarLocal(COLA, leerLocal(COLA, []).filter((p) => p.idCliente !== pedido.idCliente));

      if (ok) {
        recordarPedido(datos, String(pedido.correo || "").trim().toLowerCase());
        mostrarMensaje(
          salida,
          true,
          `¡Tu pedido guardado sin conexión ya se envió! Tu folio es ${datos.folio}. Total: ${money(datos.total)}. Guárdalo para consultar tu envío.`
        );
      } else {
        mostrarMensaje(salida, false, `No se pudo registrar un pedido guardado sin conexión: ${datos.error}`);
      }
    }
  } finally {
    enviando = false;
    pintarPendientes();
  }
}

$("#form-pedido").onsubmit = async (evento) => {
  evento.preventDefault();
  const salida = $("#resultado");

  const pedido = { ...Object.fromEntries(new FormData(evento.target)), idCliente: nuevoId() };
  const correo = String(pedido.correo || "").trim().toLowerCase();

  const { ok, sinRed, datos } = await llamarApi("/api/pedidos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pedido),
  });

  if (ok) {
    recordarPedido(datos, correo);
    mostrarMensaje(
      salida,
      true,
      `¡Pedido recibido! Tu folio es ${datos.folio}. Total: ${money(datos.total)}. Guárdalo para consultar tu envío.`
    );
    evento.target.reset();
    actualizarTotal();
  } else if (sinRed) {
    guardarLocal(COLA, [...leerLocal(COLA, []), pedido]);
    mostrarMensaje(
      salida,
      true,
      "Sin conexión: tu pedido quedó guardado en este dispositivo y se enviará solo cuando vuelva Internet. Entonces verás tu folio aquí."
    );
    evento.target.reset();
    actualizarTotal();
    pintarPendientes();
  } else {
    mostrarMensaje(salida, false, datos.error);
  }
};

pintarPendientes();
enviarPendientes();
addEventListener("online", enviarPendientes);


/* 6. CONSULTA DE SEGUIMIENTO ----------------------------------------------- */

$("#form-seg").onsubmit = async (evento) => {
  evento.preventDefault();
  const salida = $("#estado");
  const { folio, correo } = Object.fromEntries(new FormData(evento.target));
  const clave = "brote.estado." + folio.trim().toUpperCase();

  const ruta = `/api/pedidos/${encodeURIComponent(folio.trim())}?correo=${encodeURIComponent(correo.trim())}`;
  const { ok, sinRed, datos } = await llamarApi(ruta);

  if (ok) {
    guardarLocal(clave, datos); // se recuerda el último estado para poder verlo sin conexión
    mostrarMensaje(
      salida,
      true,
      `Pedido ${datos.folio}: ${datos.estado} (${datos.cantidad} kit(s), ${money(datos.total)})`
    );
    document.dispatchEvent(new CustomEvent("brote:pedido", { detail: { folio: datos.folio, correo: correo.trim() } })); // ofrece avisos push
  } else if (sinRed && leerLocal(clave, null)) {
    const d = leerLocal(clave, null);
    mostrarMensaje(
      salida,
      true,
      `Sin conexión. Último estado conocido de ${d.folio}: ${d.estado} (${d.cantidad} kit(s), ${money(d.total)}). Puede haber cambiado.`
    );
  } else {
    mostrarMensaje(salida, false, datos.error);
  }
};

// Si la persona ya hizo un pedido en este dispositivo, se rellena el seguimiento
(() => {
  const ultimo = leerLocal(MIS_PEDIDOS, []).pop();
  if (ultimo) {
    $("#form-seg [name=folio]").value = ultimo.folio;
    $("#form-seg [name=correo]").value = ultimo.correo;
  }
})();


/* 7. AVISO DE CONEXIÓN ----------------------------------------------------- */

function actualizarRed() {
  $("#sin-conexion").hidden = navigator.onLine;
}

addEventListener("online", actualizarRed);
addEventListener("offline", actualizarRed);
actualizarRed();
