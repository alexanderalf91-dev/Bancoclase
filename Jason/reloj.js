// ============================================================
//  JASON — Actividad en grande + reloj de cuenta regresiva + monedas a ganar
//  Maestro: botones del reloj y campo de monedas.  Pantalla pública: panel grande, aviso 5 min antes y alarma al final.
//  Los datos viven en la tabla jason_reloj (supabase_reloj.sql), aparte del resto de Jason.
// ============================================================
(() => {
  const J = window.J, sb = J.sb, $ = J.$, esc = J.esc;
  const RL = window.RELOJ = {};
  const AVISO_S = 300;                       // Jason avisa cuando faltan 5 minutos

  const fmt = s => { s = Math.max(0, Math.ceil(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60, p = n => String(n).padStart(2, "0"); return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`; };
  RL.fmt = fmt;
  // Segundos que faltan según la fila (null = no hay reloj)
  RL.restante = (r, ahora = Date.now()) => {
    if (!r || !r.estado) return null;
    if (r.estado === "pausado") return r.resta_s;
    return r.fin ? (new Date(r.fin).getTime() - ahora) / 1000 : null;
  };
  RL.cargar = async () => { const { data, error } = await sb.from("jason_reloj").select("*").eq("aula", J.AULA).maybeSingle(); return error ? { _error: error.message } : data; };
  RL.escribir = async fila => sb.from("jason_reloj").upsert({ aula: J.AULA, ...fila, actualizado: new Date().toISOString() });

  /* ---------- Texto que se ajusta al panel (letra lo más grande posible) ---------- */
  RL.ajustar = (el, max = 64, min = 20) => {
    let f = max; el.style.fontSize = f + "px";
    while (f > min && el.scrollHeight > el.clientHeight + 1) { f -= 2; el.style.fontSize = f + "px"; }
  };

  /* ============================================================
     MAESTRO
     ============================================================ */
  RL.initMaestro = ctx => {
    let r = { estado: "", fin: null, total_s: 0, resta_s: 0, monedas: null }, falta = false, debM;
    const msg = t => { const e = $("#rlMsg"); if (e) e.textContent = t || ""; };
    const guardar = async () => {
      const { error } = await RL.escribir(r);
      if (error) { falta = /relation|does not exist|jason_reloj/i.test(error.message); msg(falta ? "Falta correr supabase_reloj.sql en Supabase para usar el reloj." : "No se guardó: " + error.message); }
      else msg("");
    };
    const pintar = () => {
      const s = RL.restante(r), box = $("#rlNum");
      box.textContent = s == null ? "--:--" : (s <= 0 ? "¡TIEMPO!" : fmt(s));
      box.className = "rl-num" + (s != null && s <= 0 ? " fin" : s != null && s <= 60 ? " rojo" : s != null && r.total_s && s <= r.total_s / 3 ? " amarillo" : "");
      $("#rlPausa").textContent = r.estado === "pausado" ? "▶ Reanudar" : "⏸ Pausar";
      $("#rlPausa").disabled = !r.estado; $("#rlMas").disabled = !r.estado && !r.total_s;
      $("#rlParar").disabled = !r.estado;
      $("#rlBarra").style.width = (s != null && r.total_s ? Math.max(0, Math.min(100, s / r.total_s * 100)) : 0) + "%";
    };
    const iniciar = min => {
      min = Math.max(1, Math.min(240, Math.round(min))); if (!min) return;
      r = { ...r, estado: "corriendo", total_s: min * 60, resta_s: min * 60, fin: new Date(Date.now() + min * 60000).toISOString() };
      pintar(); guardar();
    };
    document.querySelectorAll("#rlRapidos [data-min]").forEach(b => b.onclick = () => iniciar(+b.dataset.min));
    $("#rlIniciar").onclick = () => { const v = parseFloat($("#rlMin").value); if (v > 0) iniciar(v); else msg("Escribe cuántos minutos."); };
    $("#rlPausa").onclick = () => {
      if (r.estado === "corriendo") { const s = Math.max(0, RL.restante(r)); r = { ...r, estado: "pausado", resta_s: Math.round(s), fin: null }; }
      else if (r.estado === "pausado") r = { ...r, estado: "corriendo", fin: new Date(Date.now() + r.resta_s * 1000).toISOString() };
      pintar(); guardar();
    };
    $("#rlMas").onclick = () => {
      if (r.estado === "corriendo") r = { ...r, fin: new Date(new Date(r.fin).getTime() + 300000).toISOString(), total_s: r.total_s + 300 };
      else if (r.estado === "pausado") r = { ...r, resta_s: r.resta_s + 300, total_s: r.total_s + 300 };
      else iniciar(5);
      pintar(); guardar();
    };
    $("#rlParar").onclick = () => { r = { ...r, estado: "", fin: null, total_s: 0, resta_s: 0 }; pintar(); guardar(); };
    RL.limpiar = () => { r = { estado: "", fin: null, total_s: 0, resta_s: 0, monedas: null }; $("#rlMonedas").value = ""; pintar(); guardar(); };
    $("#rlMonedas").oninput = () => {
      const v = $("#rlMonedas").value.trim(); r = { ...r, monedas: v === "" ? null : Math.max(0, Math.min(9999, parseInt(v, 10) || 0)) };
      clearTimeout(debM); debM = setTimeout(guardar, 500);
    };
    // Al abrir el panel se recupera lo que ya estaba corriendo
    RL.cargar().then(d => {
      if (d && d._error) { falta = true; msg("Falta correr supabase_reloj.sql en Supabase para usar el reloj."); return; }
      if (d) { r = { estado: d.estado, fin: d.fin, total_s: d.total_s, resta_s: d.resta_s, monedas: d.monedas }; $("#rlMonedas").value = d.monedas == null ? "" : d.monedas; }
      pintar();
    });
    // Para que el micrófono del maestro no escuche las campanadas ni la voz de Jason del aviso
    let previo = RL.restante(r);
    setInterval(() => {
      pintar(); const s = RL.restante(r);
      if (s != null && previo != null && r.estado === "corriendo") {
        if ((previo > AVISO_S && s <= AVISO_S && r.total_s > AVISO_S) || (previo > 0 && s <= 0)) { if (ctx.ignorarAudio) ctx.ignorarAudio(7000); }
      }
      previo = s;
    }, 500);
    pintar();
  };

  /* ============================================================
     PANTALLA PÚBLICA
     ============================================================ */
  RL.initPublico = ctx => {
    // ctx: { getClase, hayBanco } — hayBanco() dice si el panel de monedas está visible para este grupo
    let r = null, previo = null, finMostrado = 0, avisoUntil = 0;
    const panel = $("#panelAct"), txt = $("#actTexto"), box = $("#relojBox"), num = $("#relojNum"), barra = $("#relojBarra"), meta = $("#monedasMeta"), msg = $("#relojMsg");

    function pintarTexto() {
      const c = ctx.getClase() || {}, a = (c.actividad || "").trim();
      txt.textContent = a || "";
      txt.hidden = !a;
      panel.hidden = !(a || (r && r.estado));
      if (a) RL.ajustar(txt, +(J.C.ACTIVIDAD_FUENTE_MAX || 60), 22);
      pintarMonedas();
    }
    function pintarMonedas() {
      const n = r && r.monedas != null && r.monedas > 0 ? r.monedas : 0;
      const ok = n && ctx.hayBanco();
      meta.hidden = !ok;
      if (ok) meta.innerHTML = `🪙 Con esta actividad puedes ganar <b>${esc(n)}</b> ${n === 1 ? "moneda" : "monedas"}`;
    }
    function tick() {
      const s = RL.restante(r), ahora = Date.now();
      const corre = r && r.estado && s != null;
      box.hidden = !corre; panel.hidden = !(corre || (txt.textContent || "").trim());
      if (!corre) { previo = null; panel.classList.remove("aviso", "tiempo"); return; }
      num.textContent = s <= 0 ? "¡TIEMPO!" : fmt(s);
      const total = r.total_s || 1, pct = Math.max(0, Math.min(100, s / total * 100));
      barra.style.width = pct + "%";
      const nivel = s <= 0 ? "fin" : s <= 60 ? "rojo" : s <= total / 3 ? "amarillo" : "verde";
      box.dataset.nivel = nivel;
      panel.classList.toggle("tiempo", s <= 0 && ahora < finMostrado + 12000);
      panel.classList.toggle("aviso", ahora < avisoUntil);
      msg.textContent = r.estado === "pausado" ? "⏸ En pausa" : (s <= 0 ? "Se terminó el tiempo" : s <= AVISO_S ? "Últimos minutos" : "");
      // Eventos: solo cuando el tiempo CRUZA el límite mientras esta pantalla está abierta
      if (previo != null && r.estado === "corriendo") {
        if (previo > AVISO_S && s <= AVISO_S && total > AVISO_S) { avisoUntil = ahora + 10000; J.blip(); J.hablar("Atención. Faltan cinco minutos para terminar la actividad."); }
        if (previo > 0 && s <= 0) { finMostrado = ahora; J.alarma(); setTimeout(() => J.hablar("¡Se acabó el tiempo!"), 1900); }
      }
      previo = r.estado === "corriendo" ? s : null;
    }
    async function refrescar() { const d = await RL.cargar(); if (d && d._error) return; r = d; pintarTexto(); tick(); }
    J.suscribir("jason_reloj", p => { if (p.new && p.new.aula === J.AULA) { r = p.new; pintarTexto(); tick(); } });
    setInterval(refrescar, 4000);
    setInterval(tick, 250);
    RL.repintar = pintarTexto;
    refrescar();
  };
})();
