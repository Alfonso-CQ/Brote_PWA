/* ==========================================================================
   Brote – "Mi huerto": agenda de cuidado + diagnóstico (apartado innovador)
   Problema que resuelve: las plantas de quien empieza casi siempre mueren por
   lo mismo: se olvida regar, se riega de más o no se entiende qué les pasa.
   La persona registra lo que siembra y la app le dice:
     · qué le toca hacer hoy (regar, cosechar),
     · en qué etapa va cada planta y cuándo será la cosecha,
     · qué le pasa a una planta que se ve mal (y, si hay registro de riego,
       si el problema parece falta o exceso de agua),
     · y le genera recordatorios de riego para su calendario (.ics), que
       avisan aunque la app esté cerrada.

   Todo se guarda en el dispositivo (localStorage) y funciona SIN Internet.
   Contenido:
     1. Datos (hierbas y síntomas)
     2. Fechas y almacenamiento local
     3. Cálculos (etapa, riego, cosecha, pista de riego)
     4. Pantalla
     5. Recordatorios para el calendario (.ics)
     6. Eventos
   ========================================================================== */
(() => {
  "use strict";

  const q = (selector) => document.querySelector(selector);

  /* 1. DATOS ---------------------------------------------------------------- */

  // germina: días típicos hasta que brota · germinaRango: [mínimo, máximo]
  // cosecha: días desde la siembra hasta la primera cosecha · entreCosechas: días de descanso entre cortes
  // riegoCada: días entre riegos con la planta ya nacida (es una guía: manda el sustrato)
  // Para agregar otra hierba basta con sumar un bloque aquí.
  const HIERBAS = {
    albahaca: {
      nombre: "Albahaca",
      emoji: "🌿",
      germina: 7,
      germinaRango: [5, 10],
      cosecha: 45,
      entreCosechas: 10,
      riegoCada: 2,
      luz: "Dale al menos 6 horas de luz y protégela del frío: la albahaca sufre por debajo de unos 10 °C.",
      alCosechar: "Corta los tallos justo arriba de un par de hojas y quita las flores para que siga produciendo. No cortes más de un tercio de la planta.",
    },
    cilantro: {
      nombre: "Cilantro",
      emoji: "🍃",
      germina: 10,
      germinaRango: [7, 14],
      cosecha: 40,
      entreCosechas: 14,
      riegoCada: 2,
      luz: "Le bastan 4 o 5 horas de luz. Con mucho calor se espiga (le salen flores), así que evita el sol fuerte del mediodía.",
      alCosechar: "Corta primero las hojas de afuera y deja el centro. No cortes más de un tercio. Siembra otra tanda cada 3 semanas, porque se espiga con el calor.",
    },
    hierbabuena: {
      nombre: "Hierbabuena",
      emoji: "🌱",
      germina: 14,
      germinaRango: [10, 20],
      cosecha: 65,
      entreCosechas: 12,
      riegoCada: 2,
      luz: "Le sientan bien 4 a 6 horas de luz y tolera sombra parcial. Le gusta el sustrato húmedo, pero sin encharcar.",
      alCosechar: "Corta los tallos arriba de un par de hojas: mientras más cortas, más se ramifica. Mantenla en su maceta, porque se extiende mucho.",
    },
  };

  // agua: "exceso" | "falta" | "ambos" | null  → decide si se revisa el registro de riego
  const SINTOMAS = [
    {
      id: "amarillas",
      titulo: "Hojas amarillas",
      agua: "exceso",
      causas: [
        "Exceso de riego o mal drenaje: es la causa más común.",
        "Poca luz.",
        "Falta de nutrientes, si ya pasaron varias semanas con el mismo sustrato.",
      ],
      acciones: [
        "Mete un dedo 2 cm en el sustrato: si sigue húmedo, espera antes de volver a regar.",
        "Revisa que la maceta tenga agujeros y que no se quede agua en el plato.",
        "Acércala a una ventana con más luz.",
        "Si ya tiene más de 5 o 6 semanas, agrégale un poco de abono líquido diluido a la mitad.",
      ],
    },
    {
      id: "marchita",
      titulo: "Hojas caídas o marchitas",
      agua: "ambos",
      causas: [
        "Falta de agua: el sustrato está seco y la maceta pesa poco.",
        "Exceso de agua: la raíz se ahoga y la planta se ve caída aunque el sustrato esté empapado.",
        "Calor o sol muy fuerte a mediodía.",
      ],
      acciones: [
        "Mete un dedo 2 cm en el sustrato. Si está seco, riega hasta que escurra agua: suele recuperarse en pocas horas.",
        "Si está empapado, deja de regar y deja que se airee; no la riegues hasta que se seque la capa de arriba.",
        "Si fue por calor, muévela a luz indirecta durante las horas fuertes.",
      ],
    },
    {
      id: "espigada",
      titulo: "Tallos largos, delgados y pálidos",
      agua: null,
      causas: ["Poca luz: la planta se estira buscándola."],
      acciones: [
        "Pásala a la ventana más luminosa que tengas (busca 4 a 6 horas de luz o más).",
        "Gira la maceta de vez en cuando para que crezca derecha.",
        "Pellizca las puntas de albahaca o hierbabuena para que se ramifiquen en vez de estirarse.",
      ],
    },
    {
      id: "puntas",
      titulo: "Puntas o bordes secos y marrones",
      agua: "falta",
      causas: [
        "Riego irregular: el sustrato se seca por completo entre riegos.",
        "Aire muy seco, corrientes o sol directo fuerte a través del vidrio.",
        "Exceso de abono (se acumulan sales).",
      ],
      acciones: [
        "Riega con más constancia, sin dejar que el sustrato se seque del todo.",
        "Aléjala de corrientes de aire, calefactores o del vidrio que quema al mediodía.",
        "Si abonaste mucho, riega abundante una vez para enjuagar el sustrato y pausa el abono.",
        "Corta las puntas dañadas; no se recuperan, pero las hojas nuevas saldrán sanas.",
      ],
    },
    {
      id: "moho",
      titulo: "Moho blanco o algodonoso en el sustrato",
      agua: "exceso",
      causas: ["Demasiada humedad y poco aire.", "Sustrato que no drena o riego diario sin necesidad."],
      acciones: [
        "Retira con una cuchara la capa con moho y tírala.",
        "Deja secar la superficie y riega menos.",
        "Ventila el lugar y no cubras la maceta una vez que las plantas ya nacieron.",
        "No consumas hojas que tengan moho.",
      ],
    },
    {
      id: "nogermina",
      titulo: "No sale nada después de sembrar",
      agua: null,
      causas: [
        "Aún es pronto: algunas semillas tardan más de lo que se espera (la hierbabuena es lenta).",
        "Sustrato seco, o tan encharcado que las semillas se pudren.",
        "Lugar muy frío.",
        "Semillas demasiado profundas o viejas.",
      ],
      acciones: [
        "Mantén el sustrato húmedo como una esponja escurrida, con un rocío ligero a diario.",
        "Ponla en un lugar templado y luminoso, sin sol directo fuerte.",
        "Espera hasta unos días después del máximo normal antes de resembrar.",
        "Si no sale nada, siembra de nuevo en poca cantidad y cubre las semillas con una capa fina de sustrato.",
      ],
      extra: (p, h, d) => {
        const [min, max] = h.germinaRango;
        const base = `Tu ${h.nombre.toLowerCase()} lleva ${d} ${d === 1 ? "día" : "días"} sembrada y suele tardar de ${min} a ${max} días en brotar.`;
        return d <= max ? `${base} Todavía estás en tiempo normal: ten paciencia.` : `${base} Ya pasó el plazo normal, así que conviene revisar humedad y temperatura.`;
      },
    },
    {
      id: "plagas",
      titulo: "Hojas con agujeros, manchas o bichitos",
      agua: null,
      causas: [
        "Pulgones o mosca blanca (revisa el envés de las hojas).",
        "Caracoles u orugas, si hay agujeros grandes.",
        "Hongos por hojas que se quedan mojadas.",
      ],
      acciones: [
        "Aísla la planta para que no pase a las demás.",
        "Quita los bichos a mano o con un chorro suave de agua.",
        "Rocíala con una cucharadita de jabón neutro por litro de agua, y enjuaga las hojas antes de comerlas.",
        "Riega al nivel del sustrato, sin mojar las hojas, y por la mañana.",
      ],
    },
    {
      id: "lenta",
      titulo: "Crece muy lento o se ve pálida",
      agua: null,
      causas: [
        "Poca luz.",
        "Frío.",
        "Sustrato agotado o maceta ya chica para el tamaño de la planta.",
      ],
      acciones: [
        "Dale más luz y revisa que no esté en un lugar frío.",
        "Después de 5 o 6 semanas, agrega abono líquido diluido a la mitad cada 2 semanas.",
        "Si las raíces salen por los agujeros, pásala a una maceta más grande.",
      ],
    },
    {
      id: "flores",
      titulo: "Le salieron flores o espigas",
      agua: null,
      causas: [
        "Es la etapa de floración: la planta siente que ya es adulta o que hace mucho calor.",
        "En el cilantro es muy común con calor.",
      ],
      acciones: [
        "En albahaca y hierbabuena, pellizca las flores para que siga haciendo hojas.",
        "En cilantro ya no vale la pena frenarlo: deja que semille (las semillas secas se usan como especia, el coriandro) y siembra una tanda nueva.",
        "Cosecha pronto las hojas que quedan.",
      ],
    },
  ];

  /* 2. FECHAS Y ALMACENAMIENTO LOCAL ----------------------------------------- */

  const CLAVE = "brote.huerto";
  const CLAVES_VIEJAS = ["brote.recetario.hierbas", "brote.recetario.favoritas"]; // del recetario anterior

  const dos = (n) => String(n).padStart(2, "0");
  const aISO = (d) => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
  const hoyISO = () => aISO(new Date());
  const aFecha = (iso) => {
    const [a, m, d] = iso.split("-").map(Number);
    return new Date(a, m - 1, d);
  };
  // Días completos entre dos fechas "AAAA-MM-DD" (positivo si b es posterior a a)
  const diasEntre = (a, b) => Math.round((aFecha(b) - aFecha(a)) / 86400000);
  const sumarDias = (iso, n) => {
    const f = aFecha(iso);
    f.setDate(f.getDate() + n);
    return aISO(f);
  };
  const esFecha = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && aISO(aFecha(v)) === v;
  const fechaCorta = (iso) => aFecha(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

  function cargar() {
    try {
      const lista = JSON.parse(localStorage.getItem(CLAVE));
      if (!Array.isArray(lista)) return [];
      return lista
        .filter((p) => p && typeof p.id === "string" && HIERBAS[p.hierba] && esFecha(p.siembra) && diasEntre(p.siembra, hoyISO()) >= 0)
        .map((p) => ({
          id: p.id,
          hierba: p.hierba,
          apodo: typeof p.apodo === "string" ? p.apodo.slice(0, 24) : "",
          siembra: p.siembra,
          riegos: (Array.isArray(p.riegos) ? p.riegos.filter(esFecha) : []).sort().slice(-14),
          cosechas: Number.isInteger(p.cosechas) && p.cosechas > 0 ? p.cosechas : 0,
          ultimaCosecha: esFecha(p.ultimaCosecha) ? p.ultimaCosecha : null,
        }));
    } catch {
      return [];
    }
  }

  function guardar() {
    try {
      localStorage.setItem(CLAVE, JSON.stringify(plantas));
    } catch {
      /* si el almacenamiento está bloqueado, Mi huerto sigue funcionando sin guardar */
    }
  }

  let plantas = cargar();
  try {
    CLAVES_VIEJAS.forEach((c) => localStorage.removeItem(c));
  } catch {}

  /* 3. CÁLCULOS -------------------------------------------------------------- */

  const plural = (n, uno, varios) => (n === 1 ? uno : varios);
  const nombreDe = (p) => p.apodo || HIERBAS[p.hierba].nombre;

  const diasDeVida = (p) => Math.max(0, diasEntre(p.siembra, hoyISO()));
  const germinando = (p) => diasDeVida(p) < HIERBAS[p.hierba].germina;
  const ultimoRiego = (p) => (p.riegos.length ? p.riegos[p.riegos.length - 1] : p.siembra);
  const regadaHoy = (p) => p.riegos.includes(hoyISO());

  // Mientras germina se rocía a diario; después se riega según la hierba
  const intervaloRiego = (p) => (germinando(p) ? 1 : HIERBAS[p.hierba].riegoCada);

  // Días que faltan para el próximo riego (0 = hoy, negativo = atrasado)
  const riegoEn = (p) => intervaloRiego(p) - diasEntre(ultimoRiego(p), hoyISO());

  const puedeCosechar = (p) => {
    const h = HIERBAS[p.hierba];
    if (diasDeVida(p) < h.cosecha) return false;
    return !p.ultimaCosecha || diasEntre(p.ultimaCosecha, hoyISO()) >= h.entreCosechas;
  };

  function etapaDe(p) {
    const h = HIERBAS[p.hierba];
    const d = diasDeVida(p);
    if (d < h.germina) {
      return { id: "germinando", nombre: "Germinando", consejo: "Todavía no se ve nada y es normal. Mantén el sustrato húmedo como esponja escurrida, con un rocío ligero, en un lugar luminoso sin sol fuerte." };
    }
    if (d < Math.round(h.cosecha * 0.4)) {
      return { id: "plantula", nombre: "Plántula", consejo: "Ya salieron las primeras hojitas. Riega con suavidad, sin encharcar, y dale luz. " + h.luz };
    }
    if (d < h.cosecha) {
      return { id: "creciendo", nombre: "Creciendo", consejo: h.luz + " Gira la maceta de vez en cuando para que crezca derecha." };
    }
    if (puedeCosechar(p)) return { id: "lista", nombre: "Lista para cosechar", consejo: h.alCosechar };
    return { id: "produccion", nombre: "En producción", consejo: "Está descansando después del último corte. " + h.alCosechar };
  }

  // Pista basada en el registro de riego de la persona (solo para síntomas relacionados con el agua)
  function pistaRiego(p, agua) {
    if (!agua) return null;
    const h = HIERBAS[p.hierba];
    const hoy = hoyISO();
    const cada = intervaloRiego(p);
    const sin = diasEntre(ultimoRiego(p), hoy);
    const ultimaSemana = p.riegos.filter((f) => diasEntre(f, hoy) < 7).length;

    if (ultimaSemana > Math.ceil(7 / cada) && agua !== "falta") {
      return `En tu registro la regaste ${ultimaSemana} veces en la última semana; para ${h.nombre.toLowerCase()} lo normal es cada ${cada} ${plural(cada, "día", "días")}. Puede ser exceso de riego: deja secar antes de volver a regar.`;
    }
    if (sin >= cada * 2 && agua !== "exceso") {
      return `Llevas ${sin} días sin riego registrado y lo normal es cada ${cada}. Puede faltarle agua: revisa el sustrato y riega si está seco.`;
    }
    return `Según tu registro, el riego se ve dentro de lo normal (último riego hace ${sin} ${plural(sin, "día", "días")}). Si el sustrato no está ni seco ni empapado, la causa probable es otra: revisa luz y temperatura.`;
  }

  /* 4. PANTALLA -------------------------------------------------------------- */

  const crear = (etiqueta, clase, texto) => {
    const el = document.createElement(etiqueta);
    if (clase) el.className = clase;
    if (texto !== undefined) el.textContent = texto;
    return el;
  };

  function boton(texto, accion, id, clase) {
    const b = crear("button", clase || "btn btn-claro btn-chico", texto);
    b.type = "button";
    b.dataset.accion = accion;
    b.dataset.id = id;
    return b;
  }

  function textoRiego(p) {
    const f = riegoEn(p);
    const verbo = germinando(p) ? "Rocía" : "Riega";
    if (f < 0) return { texto: `💧 ${verbo} hoy: llevas ${-f} ${plural(-f, "día", "días")} de atraso`, urgente: true };
    if (f === 0) return { texto: regadaHoy(p) ? "💧 Regada hoy ✓" : `💧 Toca ${verbo.toLowerCase()} hoy`, urgente: !regadaHoy(p) };
    return { texto: `💧 Próximo riego en ${f} ${plural(f, "día", "días")}`, urgente: false };
  }

  function tarjeta(p) {
    const h = HIERBAS[p.hierba];
    const d = diasDeVida(p);
    const etapa = etapaDe(p);
    const art = crear("article", "planta tarjeta etapa-" + etapa.id);

    const cab = crear("div", "planta-cab");
    cab.append(crear("h4", "", `${h.emoji} ${nombreDe(p)}`), crear("span", "chip etapa", etapa.nombre));
    art.append(cab);

    art.append(
      crear("p", "planta-meta", `${p.apodo ? h.nombre + " · " : ""}Sembrada el ${fechaCorta(p.siembra)} · ${d === 0 ? "hoy" : `hace ${d} ${plural(d, "día", "días")}`}`)
    );

    // Progreso hacia la primera cosecha
    const avance = Math.min(100, Math.round((d / h.cosecha) * 100));
    const barra = crear("div", "progreso");
    barra.setAttribute("role", "progressbar");
    barra.setAttribute("aria-label", `Avance de ${nombreDe(p)} hacia la cosecha`);
    barra.setAttribute("aria-valuemin", "0");
    barra.setAttribute("aria-valuemax", "100");
    barra.setAttribute("aria-valuenow", String(avance));
    const relleno = crear("div", "progreso-relleno");
    relleno.style.width = avance + "%";
    barra.append(relleno);
    art.append(barra);

    if (d < h.cosecha) {
      const faltan = h.cosecha - d;
      art.append(crear("p", "planta-meta", `Primera cosecha en unos ${faltan} ${plural(faltan, "día", "días")} (${avance}%)`));
    } else {
      const lista = puedeCosechar(p);
      const txt = lista
        ? "✂️ Ya puedes cosechar"
        : `✂️ Próximo corte en ${h.entreCosechas - diasEntre(p.ultimaCosecha, hoyISO())} ${plural(h.entreCosechas - diasEntre(p.ultimaCosecha, hoyISO()), "día", "días")}`;
      art.append(crear("p", "planta-meta" + (lista ? " urgente" : ""), `${txt}${p.cosechas ? ` · ${p.cosechas} ${plural(p.cosechas, "cosecha", "cosechas")} hasta ahora` : ""}`));
    }

    const riego = textoRiego(p);
    art.append(crear("p", "planta-riego" + (riego.urgente ? " urgente" : ""), riego.texto));
    art.append(crear("p", "planta-consejo", etapa.consejo));

    const acciones = crear("div", "planta-acciones");
    acciones.append(
      regadaHoy(p)
        ? boton("↩ Deshacer riego de hoy", "deshacer", p.id)
        : boton(germinando(p) ? "💧 Ya rocié" : "💧 Ya regué", "regar", p.id, "btn btn-chico")
    );
    if (puedeCosechar(p)) acciones.append(boton("✂️ Ya coseché", "cosechar", p.id, "btn btn-chico"));
    acciones.append(boton("🩺 Se ve mal", "diagnosticar", p.id));
    acciones.append(boton("Quitar", "quitar", p.id, "btn-borrar"));
    art.append(acciones);

    return art;
  }

  function pintarResumen() {
    const el = q("#h-resumen");
    if (!plantas.length) {
      el.className = "tareas-hoy hay";
      el.textContent = "Aún no tienes plantas. Agrega la primera y te decimos qué hacer cada día.";
      return;
    }
    const regar = plantas.filter((p) => riegoEn(p) <= 0 && !regadaHoy(p)).length;
    const cosechar = plantas.filter(puedeCosechar).length;
    const partes = [];
    if (regar) partes.push(`regar ${regar} ${plural(regar, "planta", "plantas")}`);
    if (cosechar) partes.push(`cosechar ${cosechar} ${plural(cosechar, "planta", "plantas")}`);
    if (partes.length) {
      el.className = "tareas-hoy hay";
      el.textContent = "Hoy te toca: " + partes.join(" y ") + ".";
    } else {
      el.className = "tareas-hoy libre";
      el.textContent = "Todo en orden: hoy no tienes nada pendiente en tu huerto. 🌱";
    }
  }

  function pintarPlantas() {
    const cont = q("#h-plantas");
    cont.textContent = "";
    // Primero lo que necesita atención
    const orden = [...plantas].sort((a, b) => Number(riegoEn(a) > 0 && !puedeCosechar(a)) - Number(riegoEn(b) > 0 && !puedeCosechar(b)));
    orden.forEach((p) => cont.append(tarjeta(p)));
    q("#h-calendario").hidden = !plantas.length;
  }

  function pintarSelectorDiagnostico() {
    const sel = q("#d-planta");
    const previa = sel.value;
    sel.textContent = "";
    sel.append(new Option("Ninguna en particular", ""));
    plantas.forEach((p) => sel.append(new Option(`${HIERBAS[p.hierba].emoji} ${nombreDe(p)}`, p.id)));
    sel.value = plantas.some((p) => p.id === previa) ? previa : "";
  }

  function pintarDiagnostico() {
    const sintoma = SINTOMAS.find((s) => s.id === q("#d-sintoma").value);
    const salida = q("#d-res");
    salida.textContent = "";
    if (!sintoma) return;

    const p = plantas.find((x) => x.id === q("#d-planta").value);
    const caja = crear("div", "diag-res");
    caja.append(crear("h4", "", sintoma.titulo));

    if (p) {
      const h = HIERBAS[p.hierba];
      const pista = sintoma.extra ? sintoma.extra(p, h, diasDeVida(p)) : pistaRiego(p, sintoma.agua);
      if (pista) caja.append(crear("p", "diag-pista", "🔎 " + pista));
    }

    caja.append(crear("h5", "", "Causas más probables"));
    const ol = document.createElement("ol");
    sintoma.causas.forEach((c) => ol.append(crear("li", "", c)));
    caja.append(ol);

    caja.append(crear("h5", "", "Qué hacer"));
    const ul = document.createElement("ul");
    sintoma.acciones.forEach((a) => ul.append(crear("li", "", a)));
    caja.append(ul);

    salida.append(caja);
  }

  function pintar() {
    pintarResumen();
    pintarPlantas();
    pintarSelectorDiagnostico();
    pintarDiagnostico();
    document.dispatchEvent(new CustomEvent("brote:huerto")); // push.js actualiza sus avisos de riego
  }

  // Lo que push.js necesita para los avisos: nombre de cada planta y fecha de su próximo riego
  window.BroteHuerto = {
    recordatorios: () =>
      plantas.map((p) => ({
        nombre: p.apodo || HIERBAS[p.hierba].nombre,
        proximo: sumarDias(hoyISO(), Math.max(riegoEn(p), regadaHoy(p) ? 1 : 0)),
      })),
  };

  /* 5. RECORDATORIOS PARA EL CALENDARIO (.ics) ------------------------------- */

  const escapar = (t) => String(t).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

  // Las líneas de un .ics no deben pasar de 75 caracteres: se parten con un espacio al inicio
  const doblar = (linea) => {
    const trozos = [];
    for (let i = 0; i < linea.length; i += 60) trozos.push(linea.slice(i, i + 60));
    return trozos.join("\r\n ");
  };

  // Fases de riego que faltan: rocío diario mientras germina y luego riego cada N días (≈ 4 meses)
  function fasesRiego(p) {
    const h = HIERBAS[p.hierba];
    const hoy = hoyISO();
    const nombre = nombreDe(p);
    const fases = [];
    let inicio;

    if (germinando(p)) {
      const desde = ultimoRiego(p) === hoy ? sumarDias(hoy, 1) : hoy;
      inicio = sumarDias(p.siembra, h.germina);
      const veces = diasEntre(desde, inicio);
      if (veces > 0) {
        fases.push({ inicio: desde, cada: 1, veces, titulo: `Rocía tu ${nombre}`, nota: "Mantén el sustrato húmedo con un rocío ligero." });
      }
    } else {
      inicio = sumarDias(ultimoRiego(p), h.riegoCada);
      if (diasEntre(hoy, inicio) < 0) inicio = hoy;
    }

    fases.push({
      inicio,
      cada: h.riegoCada,
      veces: Math.ceil(120 / h.riegoCada),
      titulo: `Riega tu ${nombre}`,
      nota: "Antes de regar, mete un dedo 2 cm en el sustrato: si sigue húmedo, espera un día.",
    });
    return fases;
  }

  function crearICS() {
    const sello = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const l = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Brote//Mi huerto//ES", "CALSCALE:GREGORIAN"];
    plantas.forEach((p) => {
      fasesRiego(p).forEach((f, i) => {
        const dia = f.inicio.replace(/-/g, "");
        l.push(
          "BEGIN:VEVENT",
          `UID:${p.id}-${i}@brote`,
          `DTSTAMP:${sello}`,
          `DTSTART:${dia}T080000`,
          `DTEND:${dia}T081500`,
          `RRULE:FREQ=DAILY;INTERVAL=${f.cada};COUNT=${f.veces}`,
          `SUMMARY:${escapar(f.titulo)}`,
          `DESCRIPTION:${escapar(f.nota)}`,
          "BEGIN:VALARM",
          "TRIGGER:PT0S",
          "ACTION:DISPLAY",
          `DESCRIPTION:${escapar(f.titulo)}`,
          "END:VALARM",
          "END:VEVENT"
        );
      });
    });
    l.push("END:VCALENDAR");
    return l.map(doblar).join("\r\n") + "\r\n";
  }

  function descargarICS() {
    const url = URL.createObjectURL(new Blob([crearICS()], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "brote-recordatorios-riego.ics";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* 6. EVENTOS --------------------------------------------------------------- */

  const nuevoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  // Selectores
  q("#h-hierba").append(...Object.entries(HIERBAS).map(([id, h]) => new Option(`${h.emoji} ${h.nombre}`, id)));
  q("#d-sintoma").append(new Option("Elige qué le pasa…", ""), ...SINTOMAS.map((s) => new Option(s.titulo, s.id)));

  // La fecha de siembra no puede ser futura; por defecto es hoy
  const campoFecha = q("#h-fecha");
  campoFecha.value = hoyISO();
  campoFecha.max = hoyISO();

  q("#h-form").onsubmit = (evento) => {
    evento.preventDefault();
    const datos = Object.fromEntries(new FormData(evento.target));
    const msg = q("#h-msg");

    if (!HIERBAS[datos.hierba]) return;
    if (!esFecha(datos.siembra) || diasEntre(datos.siembra, hoyISO()) < 0) {
      msg.className = "error";
      msg.textContent = "Elige una fecha de siembra de hoy o anterior.";
      return;
    }

    const p = {
      id: nuevoId(),
      hierba: datos.hierba,
      apodo: String(datos.apodo || "").trim().slice(0, 24),
      siembra: datos.siembra,
      riegos: [],
      cosechas: 0,
      ultimaCosecha: null,
    };
    plantas.push(p);
    guardar();

    evento.target.reset();
    campoFecha.value = hoyISO();
    msg.className = "ok";
    msg.textContent = `${nombreDe(p)} agregada a tu huerto.`;
    pintar();
  };

  q("#h-plantas").onclick = (evento) => {
    const b = evento.target.closest("button[data-accion]");
    if (!b) return;
    const p = plantas.find((x) => x.id === b.dataset.id);
    if (!p) return;
    const hoy = hoyISO();

    switch (b.dataset.accion) {
      case "regar":
        if (!regadaHoy(p)) p.riegos = [...p.riegos, hoy].slice(-14);
        break;
      case "deshacer":
        p.riegos = p.riegos.filter((f) => f !== hoy);
        break;
      case "cosechar":
        p.cosechas += 1;
        p.ultimaCosecha = hoy;
        break;
      case "quitar":
        if (!confirm(`¿Quitar "${nombreDe(p)}" de tu huerto?`)) return;
        plantas = plantas.filter((x) => x.id !== p.id);
        break;
      case "diagnosticar":
        q("#d-planta").value = p.id;
        q("#h-diag").scrollIntoView({ behavior: "smooth", block: "center" });
        q("#d-sintoma").focus();
        pintarDiagnostico();
        return;
    }
    guardar();
    pintar();
  };

  q("#h-ics").onclick = descargarICS;
  q("#h-diag").onsubmit = (evento) => evento.preventDefault();
  q("#d-planta").onchange = pintarDiagnostico;
  q("#d-sintoma").onchange = pintarDiagnostico;

  pintar();

  // Si la app queda abierta de un día a otro, las tareas se actualizan al volver a ella
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      campoFecha.max = hoyISO();
      pintar();
    }
  });
})();
