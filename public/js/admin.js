/* ==========================================================================
   Brote – Lógica del panel de administración
   Muestra los pedidos, permite cambiar su estado y borrar registros.
   ========================================================================== */

const $ = (selector) => document.querySelector(selector);

const ESTADOS = ["Recibido", "Preparando", "Enviado", "Entregado", "Cancelado"];

let clave = ""; // clave de administrador escrita por la persona

// Escapa caracteres especiales para que un dato de un cliente no se interprete como HTML
const escapar = (texto) =>
  String(texto ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));

// Genera las opciones del selector de estado, marcando la actual
const opcionesEstado = (actual) =>
  ESTADOS.map((e) => `<option${e === actual ? " selected" : ""}>${e}</option>`).join("");

// Genera una fila de la tabla para un pedido
const filaPedido = (p) => `
  <tr>
    <td>${escapar(p.Folio)}</td>
    <td>${escapar(p.Nombre)}<br><small>${escapar(p.Telefono)}</small></td>
    <td>${escapar(p.Correo)}</td>
    <td>${escapar(p.Direccion)}</td>
    <td>${p.Cantidad}</td>
    <td>$${p.Total}</td>
    <td>${escapar(p.Pago)}</td>
    <td><select data-id="${p.IdPedido}">${opcionesEstado(p.Estado)}</select></td>
    <td><button type="button" class="btn-borrar" data-borrar="${p.IdPedido}" data-folio="${escapar(p.Folio)}">Borrar</button></td>
  </tr>`;

// Pide los pedidos al servidor y llena la tabla
async function cargarPedidos() {
  const mensaje = $("#msg");
  let respuesta;
  try {
    respuesta = await fetch("/api/admin/pedidos", { headers: { "x-admin-key": clave } });
  } catch {
    mensaje.className = "error";
    mensaje.textContent = "Sin conexión con el servidor. El panel de administración necesita Internet.";
    return;
  }

  if (!respuesta.ok) {
    mensaje.className = "error";
    mensaje.textContent = "Clave incorrecta";
    return;
  }

  const pedidos = await respuesta.json();
  mensaje.className = "ok";
  mensaje.textContent = `${pedidos.length} pedido(s)`;
  $("#tabla").hidden = false;
  $("#limpieza").hidden = false;
  $("#tabla tbody").innerHTML = pedidos.map(filaPedido).join("");
  cargarPush();
}

// Estadísticas de suscripciones push y envío de avisos a todos
async function cargarPush() {
  try {
    const r = await fetch("/api/admin/push", { headers: { "x-admin-key": clave } });
    if (!r.ok) return;
    const d = await r.json();
    $("#panel-push").hidden = false;
    $("#push-stats").textContent = `${d.suscripciones} dispositivo(s) suscrito(s), ${d.conRiego} con aviso de riego.`;
  } catch {
    /* sin conexión: el panel de pedidos ya mostró el aviso */
  }
}

$("#f-difundir").onsubmit = async (evento) => {
  evento.preventDefault();
  try {
    const r = await fetch("/api/admin/push/difundir", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-key": clave },
      body: JSON.stringify({ titulo: $("#d-titulo").value, cuerpo: $("#d-cuerpo").value }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    avisar(true, `Aviso enviado: ${d.enviadas} entregado(s), ${d.fallidas} fallido(s).`);
    $("#f-difundir").reset();
    cargarPush();
  } catch (e) {
    avisar(false, e.message || "No se pudo enviar el aviso.");
  }
};

// Entrar con la clave
$("#f-clave").onsubmit = (evento) => {
  evento.preventDefault();
  clave = $("#clave").value;
  cargarPedidos();
};

// Mensaje breve de resultado
function avisar(ok, texto) {
  $("#msg").className = ok ? "ok" : "error";
  $("#msg").textContent = texto;
}

// Borrar un pedido (pide confirmación porque el borrado es definitivo)
$("#tabla").onclick = async (evento) => {
  const boton = evento.target.closest("[data-borrar]");
  if (!boton) return;
  if (!confirm(`¿Borrar definitivamente el pedido ${boton.dataset.folio}? Esta acción no se puede deshacer.`)) return;

  try {
    const r = await fetch(`/api/admin/pedidos/${boton.dataset.borrar}`, {
      method: "DELETE",
      headers: { "x-admin-key": clave },
    });
    if (!r.ok) throw new Error((await r.json()).error);
    await cargarPedidos();
    avisar(true, `Pedido ${boton.dataset.folio} borrado.`);
  } catch (e) {
    avisar(false, e.message || "No se pudo borrar el pedido.");
  }
};

// Borrar todos los pedidos de un estado (cancelados o entregados)
$("#limpieza").onclick = async (evento) => {
  const estado = evento.target.dataset.estado;
  if (!estado) return;
  if (!confirm(`¿Borrar TODOS los pedidos en estado "${estado}"? Esta acción no se puede deshacer.`)) return;

  try {
    const r = await fetch(`/api/admin/pedidos?estado=${encodeURIComponent(estado)}`, {
      method: "DELETE",
      headers: { "x-admin-key": clave },
    });
    const datos = await r.json();
    if (!r.ok) throw new Error(datos.error);
    await cargarPedidos();
    avisar(true, `${datos.borrados} pedido(s) en estado "${estado}" borrado(s).`);
  } catch (e) {
    avisar(false, e.message || "No se pudieron borrar los pedidos.");
  }
};

// Cambiar el estado de un pedido
$("#tabla").onchange = async (evento) => {
  if (!evento.target.matches("select")) return;

  await fetch(`/api/admin/pedidos/${evento.target.dataset.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "x-admin-key": clave },
    body: JSON.stringify({ estado: evento.target.value }),
  });
};