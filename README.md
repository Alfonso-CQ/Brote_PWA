# Brote – PWA de microhuertos con backend y notificaciones push

Tienda y compañero de cultivo para un kit de microhuerto (albahaca, cilantro y hierbabuena).
Es una **PWA** instalable que funciona sin Internet, con un **backend en Node.js** (pedidos, administración y
notificaciones push) y base de datos **SQLite**.

## Funciones

- **Compra y seguimiento de pedidos**, incluso sin conexión (los pedidos se guardan y se envían al volver la red).
- **Mi huerto**: agenda de cuidado, diagnóstico de síntomas, diagnóstico por registro de riego y recordatorios `.ics`.
- **Mi ventana (Luz de mi ventana)**: calcula las horas de sol directo de una ventana, sin Internet.
- **Laboratorio de caché** (`/cache-lab.html`): practica los 12 métodos de la API Cache y 5 estrategias; muestra de dónde sale cada respuesta y qué hay guardado.
- **Notificaciones push**:
  - recordatorio diario de riego a la hora elegida, con la app cerrada;
  - aviso cuando cambia el estado de un pedido;
  - avisos del administrador a todos los suscritos.

## Requisitos

- **Node.js 22.13 o superior** (usa el módulo integrado `node:sqlite`).
- Un navegador moderno (Chrome, Edge, Firefox, Safari 16.4+).
- Para notificaciones push fuera de tu computadora: un sitio con **HTTPS** (localhost cuenta como seguro).

## Instalación y ejecución

```bash
npm install          # instala Express
npm start            # http://localhost:3000
```

Abre <http://localhost:3000>. El panel de administración está en <http://localhost:3000/admin.html>.

### Variables de entorno

| Variable | Para qué sirve | Valor por omisión |
|---|---|---|
| `PORT` | Puerto del servidor | `3000` |
| `ADMIN_KEY` | Clave del panel de administración | `brote1234` (**cámbiala al publicar**) |
| `DATA_DIR` | Carpeta de la base de datos y de las llaves VAPID | `./data` |
| `VAPID_SUBJECT` | Contacto del servidor para los servicios de push (`mailto:` o `https:`) | `mailto:contacto@brote.example` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Llaves VAPID propias (opcional) | se generan solas en `data/vapid.json` |
| `FORCE_HTTPS` | `1` = redirige HTTP→HTTPS y activa HSTS (detrás de un proxy con `x-forwarded-proto`) | desactivado |

Las llaves VAPID se generan la primera vez que arranca el servidor y se guardan en `data/vapid.json`.
**No las compartas ni las subas a un repositorio.** Si las cambias, los dispositivos deben volver a activar los avisos.

## Probar las notificaciones push

1. `npm start` y abre <http://localhost:3000> en Chrome o Edge.
2. En **Mi huerto**, agrega una planta y toca **Activar avisos** → acepta el permiso. Llega una notificación de bienvenida.
3. Elige la hora del aviso de riego. Cuando llegue esa hora, el servidor envía el recordatorio aunque cierres la pestaña
   (el navegador debe seguir abierto en segundo plano, como en cualquier celular).
4. En **Consulta tu pedido**, consulta un pedido y toca **Avisarme cuando cambie mi pedido**. Desde `/admin.html`
   cambia su estado: llega el aviso al dispositivo.
5. En `/admin.html` puedes enviar un aviso a todos los suscritos.

En iPhone/iPad, primero instala Brote en la pantalla de inicio (Compartir → Agregar a inicio).

## Verificación automática

```bash
npm run verificar              # backend, protocolo Web Push y archivos de la PWA (sin dependencias extra)
npm i --no-save puppeteer-core
npm run verificar:navegador    # Chromium real: instalable, sin conexión y push en el service worker
```

`verificar:navegador` busca Chrome/Chromium; si no lo encuentra, define `CHROME_PATH=/ruta/al/chrome`.
Ambas pruebas usan una base de datos temporal y no tocan `data/brote.db`.

## Estructura

```
brote/
├── server.js            Servidor Express: pedidos, administrador y archivos estáticos
├── push.js              Notificaciones push: suscripciones, avisos de pedido y de riego
├── webpush.js           Protocolo Web Push (VAPID + cifrado aes128gcm) con el módulo crypto
├── crear-iconos.js      Genera los íconos de la PWA
├── package.json         Dependencias y scripts
├── data/                Base de datos SQLite y llaves VAPID (se crean al arrancar)
├── test/                verificar.js (backend + push) y navegador.js (Chromium)
└── public/              Frontend (lo que descarga el navegador)
    ├── index.html · admin.html · cache-lab.html · manifest.webmanifest · sw.js
    ├── css/             estilos.css, cache-lab.css
    ├── data/frases.json (recurso de prueba del laboratorio)
    ├── js/              app.js, huerto.js, luz.js, push.js, cache-lab.js, admin.js
    └── icons/ img/ video/
```

## API

| Método y ruta | Descripción |
|---|---|
| `POST /api/pedidos` · `GET /api/pedidos/:folio?correo=` | Crear y consultar pedidos |
| `GET /api/push/clave` | Llave pública VAPID |
| `POST /api/push/suscribir` · `DELETE /api/push/suscribir` | Alta y baja de la suscripción |
| `POST /api/push/recordatorios` | Hora de aviso y plantas (nombre y próximo riego) |
| `POST /api/push/pedido` | Vincula un pedido (folio + correo) para recibir avisos |
| `POST /api/push/prueba` | Notificación de prueba al propio dispositivo |
| `GET/PUT/DELETE /api/admin/pedidos…` | Administración de pedidos (cabecera `x-admin-key`) |
| `GET /api/admin/push` · `POST /api/admin/push/difundir` | Estadísticas y aviso a todos (cabecera `x-admin-key`) |

## Despliegue

Publica en un servicio con HTTPS (Render, Railway, Fly.io, un VPS con nginx y Let's Encrypt, etc.), define
`ADMIN_KEY`, `VAPID_SUBJECT` y `FORCE_HTTPS=1`, y conserva la carpeta `DATA_DIR` en un disco persistente
(contiene los pedidos, las suscripciones y las llaves VAPID).

## Límites conocidos

- El recordatorio de riego usa la última información que la app envió al servidor; si la persona deja de abrir la app,
  el servidor deja de avisar de una planta a los 6 días de atraso.
- Los servicios de push (Google, Mozilla, Apple) deciden cuándo entregar cada mensaje; el servidor solicita una entrega
  normal con vigencia de 24 horas.
- Las imágenes de `public/img` pesan unos 7.7 MB; convertirlas a WebP mejoraría la primera carga.
