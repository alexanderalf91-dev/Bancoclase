// ============================================================
//  JASON — Planeación semanal (panel del maestro)
//  1) Eliges grupo, asignatura y semana  2) dictas lo que van a trabajar
//  3) la IA ordena y redacta en el formato  4) revisas/editas  5) descargas el Word.
//  Cada planeación empieza en blanco. Nada de esto se guarda en Supabase.
//  A la IA solo se envían la asignatura, el grado y lo que tú dictas (sin nombres de alumnos).
// ============================================================
(() => {
  const J = window.J, $ = J.$, esc = J.esc, C = J.C || {};
  const PC = Object.assign({ PLANTILLA: "plantilla/planeacion.docx" }, C.PLANEACIONES || {});
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const P = window.PLAN = { activa: false };
  let ctx = null, dictando = false, recD = null, hecho = false, trabajando = false;

  const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const ORD = { 1: "1ro", 2: "2do", 3: "3ro", 4: "4to", 5: "5to", 6: "6to" };
  const gradoTxt = g => { const n = parseInt(g, 10); return isNaN(n) ? String(g || "").toUpperCase() : (ORD[n] || n + "°"); };
  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const lineas = t => String(t || "").split(/\n/).map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean);
  const leerDoc = () => { try { return localStorage.getItem("jason_docente") || ""; } catch (e) { return ""; } };
  const guardarDoc = v => { try { localStorage.setItem("jason_docente", v); } catch (e) { } };
  const listaGr = () => (window.JL && typeof JL.grupos === "function") ? JL.grupos() : [];
  const pad = n => String(n).padStart(2, "0");
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  // Lunes de la semana que se planea: si hoy es viernes a domingo, la siguiente
  const lunesSugerido = () => { const h = new Date(); const dow = (h.getDay() + 6) % 7; const d = new Date(h.getFullYear(), h.getMonth(), h.getDate() - dow + (dow >= 4 ? 7 : 0)); return iso(d); };
  const textoSemana = lunes => {
    if (!lunes) return "Semana del ___ al ___ de ______ de 2026";
    const [y, m, d] = lunes.split("-").map(Number), a = new Date(y, m - 1, d), b = new Date(y, m - 1, d + 4);
    if (a.getMonth() === b.getMonth()) return `Semana del ${a.getDate()} al ${b.getDate()} de ${MESES[b.getMonth()]} de ${b.getFullYear()}`;
    if (a.getFullYear() === b.getFullYear()) return `Semana del ${a.getDate()} de ${MESES[a.getMonth()]} al ${b.getDate()} de ${MESES[b.getMonth()]} de ${b.getFullYear()}`;
    return `Semana del ${a.getDate()} de ${MESES[a.getMonth()]} de ${a.getFullYear()} al ${b.getDate()} de ${MESES[b.getMonth()]} de ${b.getFullYear()}`;
  };
  P.textoSemana = textoSemana;

  /* ================= Word: llenar la plantilla ================= */
  const FUENTE = `<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>`;
  const xesc = s => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const run = (t, b, sz = 14) => `<w:r><w:rPr>${FUENTE}${b ? "<w:b/><w:bCs/>" : ""}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${xesc(t)}</w:t></w:r>`;
  const par = (runs, sz = 14, jc) => `<w:p><w:pPr><w:spacing w:before="0" w:after="60"/>${jc ? `<w:jc w:val="${jc}"/>` : ""}<w:rPr>${FUENTE}<w:sz w:val="${sz}"/></w:rPr></w:pPr>${runs}</w:p>`;
  const DIA = /^(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\s*:\s*/i;

  const parrafos = (arr, { vineta = false, dias = false, sz = 14, jc } = {}) => {
    if (!arr.length) return par("", sz);
    return arr.map(t => {
      if (dias) { const m = t.match(DIA); if (m) return par(run(m[0].trim() + " ", true, sz) + run(t.slice(m[0].length), false, sz), sz, jc); }
      return par(run((vineta ? "• " : "") + t, false, sz), sz, jc);
    }).join("");
  };
  const grupoEtiquetado = (tit, arr, sz = 14) => par(run(tit, true, sz), sz) + (arr.length ? parrafos(arr, { vineta: true, sz }) : par("", sz));

  const reemplazarParrafo = (xml, nombre, nuevo) => {
    const re = new RegExp(`<w:p[ >](?:(?!<w:p[ >])[\\s\\S])*?\\{\\{${nombre}\\}\\}[\\s\\S]*?</w:p>`);
    if (!re.test(xml)) throw new Error("La plantilla no tiene la marca {{" + nombre + "}}");
    return xml.replace(re, () => nuevo);
  };
  const reemplazarTexto = (xml, nombre, valor) => {
    const k = `{{${nombre}}}`; if (!xml.includes(k)) throw new Error("La plantilla no tiene la marca " + k);
    return xml.split(k).join(xesc(valor));
  };
  P.llenarXML = (xml, d) => {
    let o = xml;
    [["GRADO", d.grado], ["GRUPO", d.grupo], ["SEMANA", d.semana], ["PROFESOR", d.profesor], ["ASIGNATURA", d.asignatura], ["CAMPO", d.campo], ["EJE", d.eje], ["ELABORO", d.profesor]]
      .forEach(([k, v]) => o = reemplazarTexto(o, k, v || ""));
    o = reemplazarParrafo(o, "PDA", parrafos(d.pda, { sz: 16 }));
    const proy = (d.proyecto ? par(run(d.proyecto, true, 16), 16) : "") + (d.descripcion.length ? parrafos(d.descripcion, { sz: 16 }) : (d.proyecto ? "" : par("", 16)));
    o = reemplazarParrafo(o, "PROYECTO", proy);
    o = reemplazarParrafo(o, "CONTENIDOS", parrafos(d.contenidos, { vineta: true }));
    o = reemplazarParrafo(o, "ESTRATEGIAS", parrafos(d.estrategias, { vineta: true }));
    o = reemplazarParrafo(o, "ACTIVIDADES", parrafos(d.actividades, { dias: true }));
    o = reemplazarParrafo(o, "RECURSOS", parrafos(d.recursos, { vineta: true }));
    o = reemplazarParrafo(o, "ADECUACIONES", grupoEtiquetado("Ajustes:", d.adecuaciones.ajustes) + grupoEtiquetado("Nivel de dominio:", d.adecuaciones.nivel_dominio) + grupoEtiquetado("Ritmos:", d.adecuaciones.ritmos));
    o = reemplazarParrafo(o, "EVALUACION", grupoEtiquetado("Instrumentos:", d.evaluacion.instrumentos) + grupoEtiquetado("Criterios de evaluación:", d.evaluacion.criterios) + grupoEtiquetado("Retroalimentación:", d.evaluacion.retroalimentacion));
    o = reemplazarParrafo(o, "OBSERVACIONES", parrafos(d.observaciones, { vineta: true }));
    return o;
  };
  async function construirDocx(d) {
    if (!window.JSZip) throw new Error("No cargó la herramienta de Word (revisa internet) y vuelve a intentar.");
    const r = await fetch(PC.PLANTILLA, { cache: "no-store" });
    if (!r.ok) throw new Error("No se encontró la plantilla (" + PC.PLANTILLA + "). Sube la carpeta plantilla/ con planeacion.docx junto a maestro.html.");
    const zip = await JSZip.loadAsync(await r.arrayBuffer());
    const f = zip.file("word/document.xml"); if (!f) throw new Error("La plantilla no es un Word válido.");
    zip.file("word/document.xml", P.llenarXML(await f.async("string"), d));
    return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }

  /* ================= Interfaz ================= */
  const estado = (t, mal) => { const e = $("#pEstado"); e.textContent = t || ""; e.className = "nota-banco" + (mal ? " mal" : ""); };
  const grupoSel = () => listaGr().find(g => g.k === $("#pGrupo").value) || null;

  function pintarSelectores() {
    const gs = listaGr(), prev = $("#pGrupo").value;
    $("#pGrupo").innerHTML = `<option value="">— Elige el grupo —</option>` + gs.map(g => `<option value="${esc(g.k)}">${esc(g.grado + " " + g.grupo)}</option>`).join("");
    if (prev && gs.some(g => g.k === prev)) $("#pGrupo").value = prev;
    else { const c = (ctx.getClase && ctx.getClase()) || {}, n = x => norm(x).replace(/ /g, ""); const g = gs.find(x => n(x.grado) === n(c.grado) && n(x.grupo) === n(c.grupo)); if (g) $("#pGrupo").value = g.k; }
    const mats = (C.MATERIAS && C.MATERIAS.length ? C.MATERIAS : ["Lectura"]).slice(), cur = (ctx.getMateria && ctx.getMateria()) || "";
    if (cur && !mats.includes(cur)) mats.push(cur);
    const pm = $("#pAsig").value;
    $("#pAsig").innerHTML = mats.map(m => `<option>${esc(m)}</option>`).join("");
    $("#pAsig").value = pm && mats.includes(pm) ? pm : (cur && mats.includes(cur) ? cur : mats[0]);
    if (!$("#pSemana").value) $("#pSemana").value = lunesSugerido();
    $("#pSemTxt").textContent = textoSemana($("#pSemana").value);
  }

  /* ---------- Dictado ---------- */
  function pararDictado(reanudar = true) {
    dictando = false; P.activa = false;
    if (recD) { const r = recD; recD = null; try { r.abort(); } catch (e) { } }
    $("#pMic").textContent = "🎤 Dictar"; $("#pMic").classList.remove("grab");
    if (reanudar && window.JL && JL.reanudarComandos) JL.reanudarComandos();
  }
  P.detener = () => { if (dictando) pararDictado(); };
  function iniciarDictado() {
    if (!SR) { ctx.toast("Este navegador no entiende voz: usa Chrome o Edge (o escribe el texto)"); return; }
    if (dictando) return;
    if (window.REP && REP.detener) REP.detener();
    if (window.JL && JL.pausarComandos) JL.pausarComandos();
    dictando = true; P.activa = true;
    $("#pMic").textContent = "⏹ Terminar dictado"; $("#pMic").classList.add("grab");
    const arrancar = () => {
      if (!dictando || recD) return;
      const r = new SR(); recD = r; r.lang = "es-MX"; r.continuous = true; r.interimResults = false;
      r.onresult = e => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (!e.results[i].isFinal) continue;
          let t = e.results[i][0].transcript.trim(); const n = norm(t);
          if (/\b(cancela|cancelar) (la )?(planeacion|dictado)\b/.test(n)) { pararDictado(); estado("Dictado cancelado."); return; }
          const gen = /\b(genera|generar|redacta|redactar|arma|armar)\b/.test(n) && /\b(planeacion|listo|ya)\b/.test(n);
          if (gen) t = t.replace(/(jason,?\s*)?(listo,?\s*)?(genera|generar|redacta|redactar|arma|armar)( la)?( planeaci[oó]n)?[.,!]*/i, "").trim();
          if (t) { const ta = $("#pDictado"); ta.value = (ta.value + (ta.value && !/\s$/.test(ta.value) ? " " : "") + t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".")).trim(); }
          if (gen) { pararDictado(); generar(); return; }
        }
      };
      r.onerror = e => { if (e.error === "not-allowed" || e.error === "service-not-allowed") { ctx.toast("Sin permiso de micrófono para dictar"); pararDictado(); } };
      r.onend = () => { recD = null; if (dictando) setTimeout(arrancar, 300); };
      try { r.start(); } catch (e) { recD = null; }
    };
    arrancar();
  }

  /* ---------- Editor ---------- */
  const CAMPOS_L = ["pfPDA", "pfDesc", "pfContenidos", "pfEstrategias", "pfActividades", "pfRecursos", "pfAjustes", "pfNivel", "pfRitmos", "pfInstr", "pfCrit", "pfRetro", "pfObs"];
  const set = (id, v) => { $("#" + id).value = Array.isArray(v) ? v.join("\n") : (v || ""); };
  function pintarEditor(c) {
    const g = grupoSel();
    set("pfProfesor", leerDoc()); set("pfAsignatura", $("#pAsig").value); set("pfGrado", g ? gradoTxt(g.grado) : ""); set("pfGrupo", g ? g.grupo.charAt(0).toUpperCase() : ""); set("pfSemana", textoSemana($("#pSemana").value));
    set("pfPDA", c.pda); set("pfCampo", c.campo_formativo); set("pfEje", c.eje_articulador); set("pfProyecto", c.proyecto); set("pfDesc", c.descripcion);
    set("pfContenidos", c.contenidos); set("pfEstrategias", c.estrategias); set("pfActividades", c.actividades); set("pfRecursos", c.recursos);
    set("pfAjustes", c.adecuaciones.ajustes); set("pfNivel", c.adecuaciones.nivel_dominio); set("pfRitmos", c.adecuaciones.ritmos);
    set("pfInstr", c.evaluacion.instrumentos); set("pfCrit", c.evaluacion.criterios); set("pfRetro", c.evaluacion.retroalimentacion); set("pfObs", c.observaciones);
    const MAPA = { pda: ["pfPDA"], campo_formativo: ["pfCampo"], eje_articulador: ["pfEje"], proyecto: ["pfProyecto"], descripcion: ["pfDesc"], contenidos: ["pfContenidos"], estrategias: ["pfEstrategias"], recursos: ["pfRecursos"], evaluacion: ["pfInstr", "pfCrit", "pfRetro"] };
    document.querySelectorAll("#pResultado .sugerido").forEach(e => e.classList.remove("sugerido"));
    (c.inferidos || []).forEach(k => (MAPA[k] || []).forEach(id => { if ($("#" + id).value.trim()) $("#" + id).classList.add("sugerido"); }));
    $("#pResultado").hidden = false; hecho = true;
    document.querySelectorAll("#pResultado textarea").forEach(t => { t.style.height = "auto"; t.style.height = Math.min(260, Math.max(46, t.scrollHeight + 2)) + "px"; });
  }
  const leerEditor = () => ({
    profesor: $("#pfProfesor").value.trim(), asignatura: $("#pfAsignatura").value.trim(), grado: $("#pfGrado").value.trim(), grupo: $("#pfGrupo").value.trim(), semana: $("#pfSemana").value.trim(),
    campo: $("#pfCampo").value.trim(), eje: $("#pfEje").value.trim(), proyecto: $("#pfProyecto").value.trim(),
    pda: lineas($("#pfPDA").value), descripcion: lineas($("#pfDesc").value), contenidos: lineas($("#pfContenidos").value), estrategias: lineas($("#pfEstrategias").value),
    actividades: lineas($("#pfActividades").value), recursos: lineas($("#pfRecursos").value),
    adecuaciones: { ajustes: lineas($("#pfAjustes").value), nivel_dominio: lineas($("#pfNivel").value), ritmos: lineas($("#pfRitmos").value) },
    evaluacion: { instrumentos: lineas($("#pfInstr").value), criterios: lineas($("#pfCrit").value), retroalimentacion: lineas($("#pfRetro").value) },
    observaciones: lineas($("#pfObs").value),
  });

  async function generar() {
    if (trabajando) return;
    const g = grupoSel(), dictado = $("#pDictado").value.trim();
    if (!g) { estado("Primero elige el grupo.", true); return; }
    if (dictado.length < 30) { estado("Cuéntame qué van a trabajar esta semana (dicta o escribe).", true); return; }
    if (!IA.listo()) { estado("Falta conectar la IA: pulsa “Conectar IA” aquí arriba y pega tu clave de Gemini.", true); pintarIA(); return; }
    if (dictando) pararDictado();
    trabajando = true; $("#pGenerar").disabled = true; estado("Jason está armando la planeación…");
    try {
      const r = await IA.planeacion({ asignatura: $("#pAsig").value, grado: gradoTxt(g.grado), dictado });
      pintarEditor(r.contenido);
      estado(`Lista (${r.modelo}). Los cuadros con borde amarillo los propuso Jason a partir de tus actividades: revísalos antes de descargar.`);
      $("#pResultado").scrollIntoView({ block: "nearest", behavior: "smooth" });
    } catch (e) { estado("No se pudo generar: " + IA.amigable(e), true); }
    finally { trabajando = false; $("#pGenerar").disabled = false; }
  }
  async function descargar() {
    if (!hecho) return;
    const d = leerEditor(); guardarDoc(d.profesor);
    try {
      const blob = await construirDocx(d);
      const nombre = `Planeación ${d.asignatura} ${d.grado} ${d.grupo} ${(d.semana || "").replace(/^Semana del\s*/i, "")}.docx`.replace(/[^\p{L}\p{N} .\-_]/gu, "").replace(/\s+/g, " ").trim();
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      estado("Word descargado: " + nombre);
    } catch (e) { estado("No se pudo armar el Word: " + e.message, true); }
  }
  function nuevo() {
    pararDictado(); hecho = false;
    $("#pDictado").value = ""; $("#pResultado").hidden = true; document.querySelectorAll("#pResultado textarea, #pResultado input").forEach(i => i.value = "");
    $("#pSemana").value = lunesSugerido(); pintarSelectores(); estado("Planeación nueva en blanco.");
  }
  function pintarIA() {
    const c = IA.cfg(), ok = IA.listo();
    $("#pIA").textContent = ok ? `✅ IA conectada (${c.proveedor === "claude" ? "Claude" : "Gemini"})` : "⚠ Falta conectar la IA (Gemini)";
    $("#pIA").className = "nota-banco" + (ok ? "" : " mal");
    $("#pConectar").hidden = ok;
  }
  P.pintarIA = pintarIA;
  function irAConectar() {
    const d = $("#panelReporte"); if (d) { d.open = true; const a = $("#rAjustes"); if (a) a.hidden = false; d.scrollIntoView({ block: "start", behavior: "smooth" }); }
  }
  function abrirPanel() { const d = $("#panelPlan"); d.open = true; pintarIA(); d.scrollIntoView({ block: "start", behavior: "smooth" }); }

  /* ---------- Comando de voz: "Jason, vamos a hacer la planeación de lectura de cuarto verde" ---------- */
  function comandoPlan(t) {
    if (!/\b(jason|yeison|jeison|jaison|yason|hayson|json)\b/.test(t) || !/\bplaneacion(es)?\b/.test(t)) return false;
    if (!/\b(vamos|hacer|haz|hagamos|realizar|realiza|genera|generar|quiero|necesito|nueva|nuevo|empieza|iniciar|inicia|arma|armar)\b/.test(t)) return false;
    abrirPanel(); nuevo();
    const mats = (C.MATERIAS || []).slice().sort((a, b) => b.length - a.length);
    const m = mats.find(x => norm(x).split(" ").every(w => new RegExp("\\b" + w + "\\b").test(t)));
    if (m) $("#pAsig").value = m;
    const g = (window.JL && typeof JL.grupoEnTexto === "function") ? JL.grupoEnTexto(t) : null;
    if (g) $("#pGrupo").value = g.k;
    const gs = grupoSel();
    estado(gs ? `Planeación de ${$("#pAsig").value} para ${gs.grado} ${gs.grupo}. Cuéntame qué van a trabajar esta semana.` : "Elige el grupo en la lista y cuéntame qué van a trabajar.", !gs);
    if (!gs) return true;
    if (window.JL) JL.pausarComandos();
    Promise.resolve(J.hablar(`Muy bien. Vamos a hacer la planeación de ${$("#pAsig").value} de ${gradoTxt(gs.grado)} ${gs.grupo}. Cuéntame qué van a trabajar esta semana.`)).then(() => { pararDictado(false); iniciarDictado(); });
    return true;
  }

  /* ---------- Arranque ---------- */
  P.init = c => {
    ctx = c; if (!$("#panelPlan")) return;
    $("#pSemana").onchange = () => { $("#pSemTxt").textContent = textoSemana($("#pSemana").value); if (hecho) set("pfSemana", textoSemana($("#pSemana").value)); };
    $("#pMic").onclick = () => dictando ? pararDictado() : iniciarDictado();
    $("#pGenerar").onclick = generar; $("#pDescargar").onclick = descargar; $("#pNuevo").onclick = nuevo;
    const ch = $("#chPlan"); if (ch) ch.onclick = abrirPanel;
    $("#pConectar").onclick = irAConectar; $("#panelPlan").addEventListener("toggle", pintarIA); pintarIA();
    try { pintarSelectores(); } catch (e) { console.error(e); estado("Error al preparar el panel: " + e.message, true); }
  };
  P.recargar = () => { if (!ctx) return; try { pintarSelectores(); if (!P._cmd && window.JL && typeof JL.registrarComando === "function") { P._cmd = true; JL.registrarComando(comandoPlan); } } catch (e) { console.error(e); } };
  P._t = { textoSemana, gradoTxt, comandoPlan };
})();
