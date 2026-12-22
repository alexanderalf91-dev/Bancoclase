// ============================================================
//  JASON — Meta del grupo (monedas extra) y frase del día
//  Datos en la tabla jason_dia (supabase_dia.sql), aparte del resto de Jason.
// ============================================================
(() => {
  const J = window.J, sb = J.sb, $ = J.$, esc = J.esc;
  const D = window.DIA = {};
  const vacio = { frase: "", meta_texto: "", meta_monedas: null, meta_total: 0, meta_actual: 0, meta_lograda: false };
  D.cargar = async () => { const { data, error } = await sb.from("jason_dia").select("*").eq("aula", J.AULA).maybeSingle(); return error ? { _error: error.message } : data; };
  D.escribir = fila => sb.from("jason_dia").upsert({ aula: J.AULA, ...fila, actualizado: new Date().toISOString() });
  const lograda = r => !!r && !!(r.meta_texto || "").trim() && (r.meta_lograda || (r.meta_total > 0 && r.meta_actual >= r.meta_total));
  const ajustar = (el, max, min) => { let f = max; el.style.fontSize = f + "px"; while (f > min && el.scrollHeight > el.clientHeight + 1) { f -= 2; el.style.fontSize = f + "px"; } };

  const BAT = [
    null,
    { n: "Batería agotada", f: "😫", t: "Necesito silencio y un momento de calma." },
    { n: "Batería baja", f: "😟", t: "Estoy cansado, ayúdame a mantener el orden." },
    { n: "Recargando energía", f: "😐", t: "Necesito trabajar tranquilamente." },
    { n: "Batería estable", f: "🙂", t: "Estoy bien, podemos trabajar." },
    { n: "Batería al máximo", f: "😄", t: "¡Estoy listo para aprender, jugar y crear!" }
  ];
  D.BAT = BAT;

  /* ============================ MAESTRO ============================ */
  D.initMaestro = ctx => {
    let r = { ...vacio }, debT;
    const msg = t => { const e = $("#diaMsg"); if (e) e.textContent = t || ""; };
    const guardar = async () => {
      const { error } = await D.escribir(r);
      msg(error ? (/relation|does not exist|jason_dia/i.test(error.message) ? "Falta correr supabase_dia.sql en Supabase." : "No se guardó: " + error.message) : "");
    };
    const guardarDeb = () => { clearTimeout(debT); debT = setTimeout(guardar, 500); };
    const pintar = () => {
      $("#metaCuenta").textContent = r.meta_total > 0 ? `${r.meta_actual} de ${r.meta_total}` : "—";
      $("#metaLograda").textContent = lograda(r) ? "↩ Quitar “lograda”" : "✅ Meta lograda";
      $("#metaLograda").classList.toggle("verde", !lograda(r));
    };
    const leer = () => {
      r.frase = $("#diaFrase").value.trim();
      r.meta_texto = $("#metaTexto").value.trim();
      const m = $("#metaMonedas").value.trim(); r.meta_monedas = m === "" ? null : Math.max(0, Math.min(9999, parseInt(m, 10) || 0));
      r.meta_total = Math.max(0, Math.min(999, parseInt($("#metaTotal").value, 10) || 0));
      r.meta_actual = Math.min(r.meta_actual, r.meta_total || r.meta_actual);
    };
    ["#diaFrase", "#metaTexto", "#metaMonedas", "#metaTotal"].forEach(id => $(id).addEventListener("input", () => { leer(); pintar(); guardarDeb(); }));
    $("#metaMas").onclick = () => { leer(); if (r.meta_total > 0) { r.meta_actual = Math.min(r.meta_total, r.meta_actual + 1); if (r.meta_actual >= r.meta_total) r.meta_lograda = true; } pintar(); guardar(); };
    $("#metaMenos").onclick = () => { leer(); r.meta_actual = Math.max(0, r.meta_actual - 1); if (r.meta_total > 0 && r.meta_actual < r.meta_total) r.meta_lograda = false; pintar(); guardar(); };
    $("#metaLograda").onclick = () => { leer(); if (lograda(r)) { r.meta_lograda = false; if (r.meta_total > 0 && r.meta_actual >= r.meta_total) r.meta_actual = Math.max(0, r.meta_total - 1); } else r.meta_lograda = true; pintar(); guardar(); };
    $("#metaQuitar").onclick = () => { r = { ...r, meta_texto: "", meta_monedas: null, meta_total: 0, meta_actual: 0, meta_lograda: false }; $("#metaTexto").value = ""; $("#metaMonedas").value = ""; $("#metaTotal").value = ""; pintar(); guardar(); };
    $("#fraseQuitar").onclick = () => { r.frase = ""; $("#diaFrase").value = ""; guardar(); };
    const batPintar = n => document.querySelectorAll(".batBtn").forEach(b => b.classList.toggle("sel", +b.dataset.n === n));
    const batGuardar = async n => {
      batPintar(n);
      const { error } = await sb.from("jason_dia").upsert({ aula: J.AULA, bateria: n, actualizado: new Date().toISOString() });
      msg(error ? (/bateria|column/i.test(error.message) ? "Falta correr supabase_bateria.sql en Supabase." : "No se guardó: " + error.message) : "");
    };
    document.querySelectorAll(".batBtn").forEach(b => b.onclick = () => batGuardar(+b.dataset.n));
    if ($("#batQuitar")) $("#batQuitar").onclick = () => batGuardar(0);
    D.cargar().then(d => {
      if (d && d._error) { msg("Falta correr supabase_dia.sql en Supabase."); return; }
      if (d) { batPintar(d.bateria || 0); r = { ...vacio, ...d }; delete r.aula; delete r.actualizado; delete r.bateria; $("#diaFrase").value = r.frase; $("#metaTexto").value = r.meta_texto; $("#metaMonedas").value = r.meta_monedas == null ? "" : r.meta_monedas; $("#metaTotal").value = r.meta_total || ""; }
      pintar();
    });
    pintar();
  };

  /* ============================ PÚBLICA ============================ */
  D.initPublico = ctx => {
    let r = null, yaLograda = null;
    const pM = $("#panelMeta"), pF = $("#panelFrase"), pB = $("#panelBat");
    function pintarBat() {
      const n = r && r.bateria >= 1 && r.bateria <= 5 ? r.bateria : 0;
      if (!pB) return;
      pB.hidden = !n; if (!n) return;
      pB.dataset.n = n;
      document.querySelectorAll("#batEscala i").forEach(e => e.classList.toggle("on", +e.dataset.n === n));
      $("#batNivel").textContent = BAT[n].n; $("#batTexto").textContent = BAT[n].t;
      const im = $("#batImg");
      if (im.dataset.n !== String(n)) {
        im.dataset.n = n;
        const ext = ["webp", "png", "jpg", "jpeg", "WEBP", "PNG", "JPG", "JPEG"]; let i = 0;
        im.onerror = () => { i++; if (i < ext.length) im.src = `img/bateria-${n}.${ext[i]}`; else { im.onerror = null; im.src = "img/bateria.webp"; } };
        im.src = `img/bateria-${n}.${ext[0]}`;
      }
    }
    function pintar() {
      const meta = r && (r.meta_texto || "").trim(), frase = r && (r.frase || "").trim(), ok = lograda(r);
      pM.hidden = !meta; pF.hidden = !frase; pintarBat();
      if (meta) {
        $("#metaTextoP").textContent = r.meta_texto;
        const conBarra = r.meta_total > 0;
        $("#metaBarraBox").hidden = !conBarra;
        if (conBarra) { $("#metaBarra").style.width = Math.min(100, r.meta_actual / r.meta_total * 100) + "%"; $("#metaCuentaP").textContent = `${r.meta_actual} de ${r.meta_total}`; }
        const n = r.meta_monedas > 0 ? r.meta_monedas : 0, banco = n && ctx.hayBanco();
        $("#metaMonedasP").hidden = !banco;
        if (banco) $("#metaMonedasP").innerHTML = ok ? `🪙 ¡Cada alumno gana <b>+${esc(n)}</b> ${n === 1 ? "moneda extra" : "monedas extra"}!` : `🪙 Si lo logramos: <b>+${esc(n)}</b> ${n === 1 ? "moneda extra" : "monedas extra"} para todos`;
        pM.classList.toggle("lograda", ok);
        $("#metaTit").textContent = ok ? "¡META LOGRADA! 🎉" : "Meta del grupo";
        if (yaLograda === false && ok) { J.blip(); J.hablar("¡Felicidades! Lograron la meta del grupo."); }
        yaLograda = ok;
        ajustar($("#metaTextoP"), 30, 16);
      } else yaLograda = null;
      if (frase) { $("#fraseTexto").textContent = "“" + r.frase + "”"; ajustar($("#fraseTexto"), 34, 16); }
      if (window.RELOJ && RELOJ.repintar) RELOJ.repintar();
    }
    async function refrescar() { const d = await D.cargar(); if (d && d._error) return; r = d; pintar(); }
    J.suscribir("jason_dia", p => { if (p.new && p.new.aula === J.AULA) { r = p.new; pintar(); } });
    setInterval(refrescar, 4000);
    D.repintar = () => { pintar(); };
    refrescar();
  };
})();
