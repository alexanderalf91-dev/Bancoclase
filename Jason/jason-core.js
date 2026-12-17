// ============================================================
//  JASON — Núcleo compartido (vista pública + panel del maestro)
// ============================================================
(() => {
  const C = window.JASON_CONFIG;
  const AULA = new URLSearchParams(location.search).get("aula") || C.AULA;
  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- Textos por estado ---------- */
  const MENSAJES = {
    calmo:   ["Todo tranquilo 🙂", "Jason está trabajando. ¡Sigan así!"],
    alerta:  ["Mmm… escucho ruido 👀", "Bajemos un poquito la voz."],
    enojado: ["¡SILENCIO, POR FAVOR!", "Hay demasiado ruido."],
  };

  /* ---------- Medidor de ruido: verde = poco, amarillo = medio, rojo = demasiado ---------- */
  const ZONAS = [
    { max: 33,  nombre: "Bajo",     color: "#3ddc84", regla: "🟢 Muy poco ruido: ¡a trabajar con calma!" },
    { max: 66,  nombre: "Moderado", color: "#ffd23f", regla: "🟡 Hay ruido, pero no tanto: bajemos la voz." },
    { max: 100, nombre: "Alto",     color: "#ff5a5f", regla: "🔴 Demasiado ruido: silencio, por favor." },
  ];
  const zonaDe = p => ZONAS.find(z => p <= z.max);
  const ZONA_ESTADO = { calmo: 0, alerta: 1, enojado: 2 };

  /* Sensibilidad baja / media / alta → umbrales en dB sobre el ruido de fondo */
  function umbrales(s) {
    const t = C.SENSIBILIDAD[s] || C.SENSIBILIDAD.media;
    return { a: t.alerta, e: t.enojo };
  }
  /* dB sobre el fondo → posición 0..100 del medidor (verde/amarillo/rojo alineados con los umbrales) */
  function posNivel(sobre, a, e) {
    if (sobre < a) return Math.round(sobre / a * 33);
    if (sobre < e) return Math.round(33 + (sobre - a) / (e - a) * 33);
    return Math.round(66 + Math.min(1, (sobre - e) / 10) * 34);
  }

  /* ---------- Jason: tu modelo (img/jason.webp) + capas animadas por estado ---------- */
  function dinoSVG() {
    return `
<div class="jason">
  <img src="img/jason.webp" alt="Jason" draggable="false">
  <svg viewBox="0 0 677 820" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <!-- Tranquilo: trabaja en su laptop y a ratos lee -->
    <g class="solo-calmo">
      <g class="laptop">
        <rect x="190" y="512" width="300" height="178" rx="16" fill="#16283a" stroke="#38e1ff" stroke-width="4"/>
        <rect x="204" y="526" width="272" height="150" rx="10" fill="#0c1b2a"/>
        <circle cx="340" cy="601" r="34" fill="none" stroke="#38e1ff" stroke-width="5"/>
        <text x="340" y="615" font-size="40" font-weight="800" text-anchor="middle" fill="#38e1ff">J</text>
        <rect x="168" y="690" width="344" height="12" rx="6" fill="#8fa9bb"/>
        <ellipse class="mano-a" cx="222" cy="506" rx="30" ry="22" fill="#62b6d6"/>
        <ellipse class="mano-b" cx="458" cy="506" rx="30" ry="22" fill="#62b6d6"/>
      </g>
      <g class="libro">
        <rect x="205" y="500" width="270" height="196" rx="12" fill="#1d4f8f" stroke="#9fd3ff" stroke-width="4"/>
        <rect x="205" y="500" width="26" height="196" rx="8" fill="#0f3566"/>
        <rect x="258" y="540" width="170" height="14" rx="7" fill="#9fd3ff" opacity=".85"/>
        <rect x="258" y="570" width="120" height="10" rx="5" fill="#9fd3ff" opacity=".55"/>
        <circle cx="342" cy="640" r="26" fill="none" stroke="#38e1ff" stroke-width="4"/>
        <text x="342" y="652" font-size="32" font-weight="800" text-anchor="middle" fill="#38e1ff">J</text>
        <ellipse cx="210" cy="520" rx="28" ry="22" fill="#62b6d6"/><ellipse cx="470" cy="520" rx="28" ry="22" fill="#62b6d6"/>
      </g>
    </g>
    <!-- Alerta -->
    <g class="solo-alerta pop"><circle cx="590" cy="74" r="40" fill="#ffd23f" stroke="#3a2a00" stroke-width="4"/>
      <text x="590" y="94" font-size="58" font-weight="900" text-anchor="middle" fill="#3a2a00">!</text></g>
    <!-- Enojado -->
    <text class="solo-enojado" x="18" y="96" font-size="64">💢</text>
    <text class="solo-enojado" x="560" y="96" font-size="64">💢</text>
  </svg>
</div>`;
  }

  /* ---------- Medidor (Alto rojo ← → Bajo verde), la aguja marca el ruido en vivo ---------- */
  function gaugeHTML() {
    return `<div class="gauge"><svg viewBox="0 0 200 125">
      <path d="M25 100 A75 75 0 0 1 62.5 35.05" stroke="#ff5a5f" stroke-width="18" fill="none"/>
      <path d="M62.5 35.05 A75 75 0 0 1 137.5 35.05" stroke="#ffd23f" stroke-width="18" fill="none"/>
      <path d="M137.5 35.05 A75 75 0 0 1 175 100" stroke="#3ddc84" stroke-width="18" fill="none"/>
      <text x="25" y="119">Alto</text><text x="100" y="20">Moderado</text><text x="175" y="119">Bajo</text>
      <g class="aguja" style="transform-origin:100px 100px;transform:rotate(90deg)"><polygon points="96,100 100,38 104,100" fill="#cfd8dc"/></g>
      <circle cx="100" cy="100" r="9" fill="#2a3b4a" stroke="#9fb3c2" stroke-width="2"/>
    </svg><div class="gauge-nombre"></div><div class="regla"></div></div>`;
  }
  function setGauge(root, pos) {
    pos = Math.max(0, Math.min(100, pos));
    const z = zonaDe(pos);
    root.querySelector(".aguja").style.transform = `rotate(${90 - pos * 1.8}deg)`;   // 0 = derecha (verde) · 100 = izquierda (rojo)
    const nom = root.querySelector(".gauge-nombre");
    nom.textContent = "Nivel de ruido: " + z.nombre; nom.style.color = z.color;
    root.querySelector(".regla").textContent = z.regla;
  }

  /* ---------- Estado visual de Jason ---------- */
  function aplicarEstado(app, estado) {
    app.dataset.estado = estado;
    const m = MENSAJES[estado] || MENSAJES.calmo;
    const el = app.querySelector(".mensaje"); if (el) el.textContent = m[0];
    const sub = app.querySelector(".sub"); if (sub) sub.textContent = m[1];
  }

  /* ---------- Sonidos sintetizados (gruñido y aviso) ---------- */
  let actx = null;
  function activarSonido() { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); }
  function gruñir() {
    if (!actx) return;
    const t = actx.currentTime, d = C.GROWL_MS / 1000;
    const o = actx.createOscillator(), lfo = actx.createOscillator(), lg = actx.createGain(), g = actx.createGain(), f = actx.createBiquadFilter();
    o.type = "sawtooth"; o.frequency.setValueAtTime(95, t); o.frequency.linearRampToValueAtTime(55, t + d);
    lfo.frequency.value = 24; lg.gain.value = 16; lfo.connect(lg); lg.connect(o.frequency);
    f.type = "lowpass"; f.frequency.value = 520;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(f); f.connect(g); g.connect(actx.destination);
    o.start(t); lfo.start(t); o.stop(t + d); lfo.stop(t + d);
  }
  function blip() {
    if (!actx) return;
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(660, t); o.frequency.setValueAtTime(880, t + 0.12);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.32);
  }

  // Aviso de fin de tiempo: tres campanadas
  function alarma() {
    if (!actx) return;
    [0, 0.55, 1.1].forEach(dt => {
      const t = actx.currentTime + dt, o = actx.createOscillator(), o2 = actx.createOscillator(), g = actx.createGain();
      o.type = "sine"; o.frequency.value = 880; o2.type = "sine"; o2.frequency.value = 1320;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(g); o2.connect(g); g.connect(actx.destination); o.start(t); o2.start(t); o.stop(t + 0.95); o2.stop(t + 0.95);
    });
  }

  /* ---------- Voz de Jason (síntesis del navegador) y fecha local ---------- */
  let vozEs = null;
  const elegirVoz = () => { try { const vs = speechSynthesis.getVoices(); vozEs = vs.find(v => /es[-_]MX/i.test(v.lang)) || vs.find(v => /^es/i.test(v.lang)) || null; } catch (e) { } };
  if ("speechSynthesis" in window) { elegirVoz(); speechSynthesis.onvoiceschanged = elegirVoz; }
  function hablar(texto) {
    return new Promise(res => {
      if (!("speechSynthesis" in window) || !texto) return res();
      try {
        speechSynthesis.cancel(); elegirVoz();
        const u = new SpeechSynthesisUtterance(texto);
        if (vozEs) u.voice = vozEs; u.lang = vozEs ? vozEs.lang : "es-MX";
        u.rate = C.VOZ_VELOCIDAD || 0.95; u.pitch = C.VOZ_TONO || 0.9;
        let ok = false; const fin = () => { if (!ok) { ok = true; clearTimeout(t); res(); } };
        const t = setTimeout(fin, Math.max(3500, texto.length * 130));    // por si el navegador no avisa que terminó
        u.onend = fin; u.onerror = fin; speechSynthesis.speak(u);
      } catch (e) { res(); }
    });
  }
  const callar = () => { try { speechSynthesis.cancel(); } catch (e) { } };
  const fechaLocal = (d = new Date()) => { const p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

  /* ---------- Onda de audio decorativa ---------- */
  function iniciarOnda(el, getNivel) {
    el.innerHTML = Array.from({ length: 22 }, () => "<i></i>").join("");
    const bars = [...el.children];
    setInterval(() => {
      const n = getNivel() / 100;
      bars.forEach(b => { b.style.height = (6 + Math.random() * (10 + 40 * n)) + "px"; });
    }, 130);
  }

  /* ---------- Banco de clase: SOLO LECTURA, filtrado por el grupo de la clase ---------- */
  const EMOJIS = ["🦖", "🐱", "🐼", "🦊", "🐸", "🐧", "🦁", "🐯", "🐰", "🦄"];
  const emojiDe = n => { let h = 0; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return EMOJIS[h % EMOJIS.length]; };
  const norm = s => String(s ?? "").toLowerCase().replace(/[\s°º.\-_]/g, "");
  const prev = new Map(), marcas = new Map();
  let ultimoBanco = [], claveGrupo = "";
  const B = C.BANCO;

  async function cargarBanco() {
    const { data, error } = await sb.from(B.vista).select("*").limit(1000);
    if (error) { console.warn("Banco:", error.message); return null; }
    return data;
  }
  // ¿este alumno pertenece al grupo de la clase actual?
  function esDelGrupo(f, cl) {
    const g = norm(f[B.colGrupo]); if (!g || !cl) return false;
    if (B.colGrado && f[B.colGrado] != null) return norm(f[B.colGrado]) === norm(cl.grado) && g === norm(cl.grupo);
    return g === norm(cl.grado) + norm(cl.grupo) || g === norm(cl.grupo);
  }
  function procesarDeltas(filas) {
    const ahora = Date.now();
    filas.forEach(f => {
      const id = f[B.colId] ?? f[B.colNombre], s = Number(f[B.colSaldo]);
      if (prev.has(id) && prev.get(id) !== s) marcas.set(id, { d: s - prev.get(id), hasta: ahora + C.DESTACAR_MS });
      prev.set(id, s);
    });
  }
  function renderBanco(el, filas) {
    const ahora = Date.now();
    const top = [...filas].sort((a, b) => Number(b[B.colSaldo]) - Number(a[B.colSaldo])).slice(0, 5);
    el.innerHTML = top.map(f => {
      const id = f[B.colId] ?? f[B.colNombre], m = marcas.get(id), act = m && m.hasta > ahora;
      const cls = act ? (m.d > 0 ? "sube" : "baja") : "";
      const delta = act ? `<span class="delta ${cls}">${m.d > 0 ? "+" : ""}${m.d}</span>` : `<span class="delta"></span>`;
      return `<div class="fila ${cls}"><span class="av">${emojiDe(f[B.colNombre])}</span><span class="nom">${esc(f[B.colNombre])}</span><b>${Number(f[B.colSaldo])} <i class="moneda"></i></b>${delta}</div>`;
    }).join("");
  }
  // Grupos que existen en el banco (para el selector del maestro)
  async function gruposDelBanco() {
    const d = await cargarBanco(); if (!d) return [];
    return [...new Set(d.map(f => f[B.colGrupo]).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "es", { numeric: true }));
  }
  /* getClase() → {grado, grupo} de la clase en curso. Si el grupo no tiene banco, el panel se oculta (.sin-banco). */
  function iniciarBanco(el, getClase, onInfo) {
    const panel = el.closest(".panel");
    const pintar = () => {
      const cl = getClase();
      const filas = ultimoBanco.filter(f => esDelGrupo(f, cl));
      if (panel) panel.classList.toggle("sin-banco", !filas.length && !onInfo);
      renderBanco(el, filas);
      if (onInfo) onInfo(filas.length, cl);
    };
    const tick = async () => {
      const cl = getClase(); if (!cl) return;
      const d = await cargarBanco(); if (!d) return;
      const k = norm(cl.grado) + "|" + norm(cl.grupo);
      if (k !== claveGrupo) { claveGrupo = k; prev.clear(); marcas.clear(); }   // cambió de grupo: sin falsos resaltados
      const mios = d.filter(f => esDelGrupo(f, cl));
      procesarDeltas(mios); ultimoBanco = d; pintar();
    };
    tick(); setInterval(tick, C.BANCO_POLL_MS);
    setInterval(pintar, 1000);                                  // apaga los resaltados cuando vencen y sigue el grupo elegido
    if (B.tablaRealtime) sb.channel("rt-banco").on("postgres_changes", { event: "*", schema: "public", table: B.tablaRealtime }, tick).subscribe();
  }

  /* ---------- Agenda y tareas ---------- */
  const fmtFecha = f => f ? new Date(f + "T12:00:00").toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" }) : "";
  function renderTareas(el, rows, conBoton) {
    if (!rows.length) { el.innerHTML = `<div class="vacio">Sin tareas pendientes 🎉</div>`; return; }
    el.innerHTML = rows.map(t => `<div class="tarea"><div><b>${esc(t.titulo)}</b>${t.detalle ? `<small>${esc(t.detalle)}</small>` : ""}</div>
      <span class="fecha">${esc(fmtFecha(t.fecha_entrega))}</span>${conBoton ? `<button data-id="${t.id}" title="Marcar como hecha">✓</button>` : ""}</div>`).join("");
  }
  async function cargarTareas() {
    const { data } = await sb.from("jason_tareas").select("*").eq("aula", AULA).eq("hecha", false).order("fecha_entrega", { ascending: true, nullsFirst: false }).limit(6);
    return data || [];
  }
  async function cargarClase() {
    const { data } = await sb.from("jason_clase").select("*").eq("aula", AULA).maybeSingle();
    return data || { materia: C.MATERIAS[0], grado: C.GRADO, grupo: C.GRUPO, tema: "", actividad: "", entregables: "" };
  }
  async function cargarEstado() {
    const { data } = await sb.from("jason_estado").select("*").eq("aula", AULA).maybeSingle();
    return data;
  }
  function suscribir(tabla, cb) {
    sb.channel("rt-" + tabla).on("postgres_changes", { event: "*", schema: "public", table: tabla }, cb).subscribe();
  }
  function reloj(el) {
    const f = () => el.textContent = new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
    f(); setInterval(f, 1000);
  }

  window.J = { C, AULA, sb, $, esc, MENSAJES, ZONAS, ZONA_ESTADO, zonaDe, umbrales, posNivel, dinoSVG, gaugeHTML, setGauge, aplicarEstado,
    activarSonido, gruñir, blip, alarma, hablar, callar, fechaLocal, iniciarOnda, iniciarBanco, gruposDelBanco, norm, renderTareas, cargarTareas, cargarClase, cargarEstado, suscribir, reloj, fmtFecha };
})();
