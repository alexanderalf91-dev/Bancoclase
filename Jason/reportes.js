// ============================================================
//  JASON — Reporte de desempeño (panel del maestro)
//  1) Eliges al alumno (o se lo dices a Jason)  2) dictas su situación
//  3) la IA sintetiza y redacta  4) revisas/editas  5) descargas el Word con tu formato.
//  Cada reporte empieza en blanco. Nada de esto se guarda en Supabase.
//  A la IA solo se envía el PRIMER NOMBRE del alumno y lo que tú dictas.
// ============================================================
(() => {
  const J = window.J, $ = J.$, esc = J.esc;
  const C = J.C || {};
  const RC = Object.assign({ PLANTILLA: "plantilla/reporte.docx", DOCENTE: "" }, C.REPORTES || {});
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const R = window.REP = { activa: false };
  let ctx = null, dictando = false, recD = null, alumno = null, trabajando = false, contenido = null;

  const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const ORD = { 1: "1ro", 2: "2do", 3: "3ro", 4: "4to", 5: "5to", 6: "6to" };
  const gradoGrupo = a => {
    if (!a) return "";
    const g = String(a.grado || "").trim(), n = parseInt(g, 10);
    const inicial = String(a.grupo || "").trim().charAt(0).toUpperCase();
    return `${isNaN(n) ? g.toUpperCase() : (ORD[n] || n + "°")} ${inicial}`.trim();
  };
  const nombrePila = a => String((a && (a.llamar || a.pantalla || a.nombre)) || "").trim().split(/\s+/)[0] || "";
  const guardarDoc = v => { try { localStorage.setItem("jason_docente", v); } catch (e) { } };
  const leerDoc = () => { try { return localStorage.getItem("jason_docente") || RC.DOCENTE || ""; } catch (e) { return RC.DOCENTE || ""; } };
  const trozos = t => String(t || "").split(/\n\s*\n/).map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean);

  /* ================= Word: llenar la plantilla ================= */
  const FUENTE = `<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>`;
  const xesc = s => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const run = (t, b) => `<w:r><w:rPr>${FUENTE}${b ? "<w:b/><w:bCs/>" : ""}</w:rPr><w:t xml:space="preserve">${xesc(t)}</w:t></w:r>`;
  const par = (runs, jc) => `<w:p><w:pPr>${jc ? `<w:jc w:val="${jc}"/>` : ""}<w:rPr>${FUENTE}</w:rPr></w:pPr>${runs}</w:p>`;
  const blanco = () => par("");
  const centrados = lineas => lineas.map(l => par(run(l), "center")).join("");

  // Bloque de una columna: encabezado en negritas, puntos separados por un renglón en blanco,
  // y por asignatura "Lectura:" en negritas al inicio.
  function columna(socialTit, social, acadTit, porAsig) {
    const x = [];
    x.push(par(run(socialTit, true)));
    if (social.length) social.forEach(t => { x.push(par(run(t), "both")); x.push(blanco()); });
    else x.push(blanco());
    x.push(par(run(acadTit, true)));
    porAsig.forEach(({ asignatura, textos }) => {
      if (!textos.length) { x.push(par(run(asignatura + ":", true))); x.push(blanco()); return; }
      textos.forEach((t, i) => { x.push(par((i === 0 ? run(asignatura + ": ", true) : "") + run(t), "both")); x.push(blanco()); });
    });
    return x.join("");
  }
  const reemplazarMarca = (xml, nombre, nuevo) => {
    const re = new RegExp(`<w:p[ >](?:(?!<w:p[ >])[\\s\\S])*?\\{\\{${nombre}\\}\\}[\\s\\S]*?</w:p>`);
    if (!re.test(xml)) throw new Error("La plantilla no tiene la marca {{" + nombre + "}}");
    return xml.replace(re, () => nuevo);
  };
  R.llenarXML = (xml, d) => {
    let o = xml;
    o = reemplazarMarca(o, "ALUMNO", centrados([d.alumno]));
    o = reemplazarMarca(o, "ASIGNATURAS", centrados(d.asignaturas));
    o = reemplazarMarca(o, "GRADOGRUPO", centrados([d.gradoGrupo]));
    o = reemplazarMarca(o, "DOCENTE", centrados([d.docente || " "]));
    o = reemplazarMarca(o, "SITUACION", columna("Social/actitudinal", d.situacion.social, "Académica",
      d.situacion.academica.map(a => ({ asignatura: a.asignatura, textos: a.parrafos }))));
    o = reemplazarMarca(o, "TRABAJAR", columna("Social/actitudinal", d.trabajar.social, "Académico",
      d.trabajar.academico.map(a => ({ asignatura: a.asignatura, textos: a.puntos }))));
    return o;
  };
  async function construirDocx(d) {
    if (!window.JSZip) throw new Error("No cargó la herramienta de Word (revisa internet) y vuelve a intentar.");
    const r = await fetch(RC.PLANTILLA, { cache: "no-store" });
    if (!r.ok) throw new Error("No se encontró la plantilla (" + RC.PLANTILLA + "). Sube la carpeta plantilla/ junto a maestro.html.");
    const zip = await JSZip.loadAsync(await r.arrayBuffer());
    const f = zip.file("word/document.xml"); if (!f) throw new Error("La plantilla no es un Word válido.");
    zip.file("word/document.xml", R.llenarXML(await f.async("string"), d));
    return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }

  /* ================= Interfaz ================= */
  const estado = (t, mal) => { const e = $("#rEstado"); e.textContent = t || ""; e.className = "nota-banco" + (mal ? " mal" : ""); };
  const asignaturasMarcadas = () => [...document.querySelectorAll("#rAsig input:checked")].map(i => i.value);
  const listaAl = () => (window.JL && typeof JL.alumnos === "function") ? JL.alumnos() : [];
  const listaGr = () => (window.JL && typeof JL.grupos === "function") ? JL.grupos() : [];
  const buscarAlumno = id => listaAl().find(a => a.id === id) || null;

  function pintarAsignaturas() {
    const lista = (C.MATERIAS && C.MATERIAS.length ? C.MATERIAS : ["Lectura"]).slice();
    const cur = (ctx.getMateria && ctx.getMateria()) || "";
    if (cur && !lista.includes(cur)) lista.push(cur);
    $("#rAsig").innerHTML = lista.map(m => `<label class="chk-chip"><input type="checkbox" value="${esc(m)}" ${m === cur || (!cur && m === lista[0]) ? "checked" : ""}> ${esc(m)}</label>`).join("");
  }
  function pintarAlumnos(filtro) {
    const todos = listaAl(), gs = listaGr();
    const f = norm(filtro || "");
    const sel = $("#rAlumno"), prev = sel.value;
    let h = `<option value="">— Elige al alumno —</option>`, n = 0;
    gs.forEach(g => {
      const al = todos.filter(a => a.grado === g.grado && a.grupo === g.grupo && (!f || norm(a.pantalla + " " + a.nombre).includes(f)));
      if (!al.length) return; n += al.length;
      h += `<optgroup label="${esc(g.grado + " " + g.grupo)}">` + al.map(a => `<option value="${esc(a.id)}">${esc(a.pantalla)}</option>`).join("") + `</optgroup>`;
    });
    sel.innerHTML = h; if (prev && buscarAlumno(prev) && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
    if (f && n === 1) { sel.selectedIndex = [...sel.options].findIndex(o => o.value); elegir(); }
    $("#rAyudaAl").textContent = todos.length ? "" : (window.JL && typeof JL.alumnos !== "function" ? "lista.js está desactualizado: reemplázalo por el nuevo." : "Cargando alumnos… (si no aparecen, corre supabase_completo.sql).");
  }
  function elegir() {
    alumno = buscarAlumno($("#rAlumno").value);
    $("#rGG").textContent = alumno ? "· " + gradoGrupo(alumno) : "";
    // Al elegir un alumno nuevo se empieza desde cero
    if (contenido && alumno) { /* conserva lo ya generado solo si es el mismo alumno */ }
  }

  /* ---------- Dictado por voz ---------- */
  function pararDictado(reanudar = true) {
    dictando = false; R.activa = false;
    if (recD) { const r = recD; recD = null; try { r.abort(); } catch (e) { } }
    $("#rMic").textContent = "🎤 Dictar"; $("#rMic").classList.remove("grab");
    if (reanudar && window.JL && JL.reanudarComandos) JL.reanudarComandos();
  }
  function iniciarDictado() {
    if (window.PLAN && PLAN.detener) PLAN.detener();
    if (!SR) { ctx.toast("Este navegador no entiende voz: usa Chrome o Edge (o escribe el texto)"); return; }
    if (dictando) return;
    if (window.JL) JL.pausarComandos();                 // solo puede escuchar un reconocedor a la vez
    dictando = true; R.activa = true;
    $("#rMic").textContent = "⏹ Terminar dictado"; $("#rMic").classList.add("grab");
    const arrancar = () => {
      if (!dictando || recD) return;
      const r = new SR(); recD = r; r.lang = "es-MX"; r.continuous = true; r.interimResults = false;
      r.onresult = e => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (!e.results[i].isFinal) continue;
          let t = e.results[i][0].transcript.trim(), n = norm(t);
          if (/\b(cancela|cancelar) (el )?(reporte|dictado)\b/.test(n)) { pararDictado(); estado("Dictado cancelado."); return; }
          const gen = /\b(genera|generar|redacta|redactar|arma|armar|hazlo)( el)?( reporte)?\b/.test(n) && /\b(reporte|listo|ya)\b/.test(n);
          if (gen) { t = t.replace(/(jason,?\s*)?(listo,?\s*)?(genera|generar|redacta|redactar|arma|armar)( el)?( reporte)?[.,!]*/i, "").trim(); }
          if (t) { const ta = $("#rDictado"); ta.value = (ta.value + (ta.value && !/\s$/.test(ta.value) ? " " : "") + t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".")).trim(); }
          if (gen) { pararDictado(); generar(); return; }
        }
      };
      r.onerror = e => { if (e.error === "not-allowed" || e.error === "service-not-allowed") { ctx.toast("Sin permiso de micrófono para dictar"); pararDictado(); } };
      r.onend = () => { recD = null; if (dictando) setTimeout(arrancar, 300); };
      try { r.start(); } catch (e) { recD = null; }
    };
    arrancar();
  }

  /* ---------- Generar con IA ---------- */
  function pintarEditor(c) {
    const ed = $("#rEditor"), blk = (id, tit, arr) => `<label class="r-lbl">${esc(tit)}</label><textarea id="${id}" rows="${Math.min(10, Math.max(3, (arr.join("\n\n").length / 55) | 0 + 2))}" class="campo">${esc(arr.join("\n\n"))}</textarea>`;
    let h = `<div class="r-col"><h4>Situación actual</h4>` + blk("rSitSoc", "Social / actitudinal", c.situacion.social);
    c.situacion.academica.forEach((a, i) => h += blk("rSitAc" + i, "Académica · " + a.asignatura, a.parrafos));
    h += `</div><div class="r-col"><h4>Aspectos que se requieren trabajar</h4>` + blk("rTraSoc", "Social / actitudinal", c.trabajar.social);
    c.trabajar.academico.forEach((a, i) => h += blk("rTraAc" + i, "Académico · " + a.asignatura, a.puntos));
    ed.innerHTML = h + `</div>`;
    $("#rResultado").hidden = false;
  }
  function leerEditor() {
    const c = contenido; if (!c) return null;
    return {
      situacion: { social: trozos($("#rSitSoc").value), academica: c.situacion.academica.map((a, i) => ({ asignatura: a.asignatura, parrafos: trozos($("#rSitAc" + i).value) })) },
      trabajar: { social: trozos($("#rTraSoc").value), academico: c.trabajar.academico.map((a, i) => ({ asignatura: a.asignatura, puntos: trozos($("#rTraAc" + i).value) })) },
    };
  }
  async function generar() {
    if (trabajando) return;
    const asig = asignaturasMarcadas(), dictado = $("#rDictado").value.trim();
    if (!alumno) { estado("Primero elige al alumno.", true); return; }
    if (!asig.length) { estado("Marca al menos una asignatura.", true); return; }
    if (dictado.length < 25) { estado("Cuéntame más de la situación del alumno (dicta o escribe).", true); return; }
    if (!IA.listo()) { estado("Falta conectar la IA: abre ⚙ Conectar IA y pega tu clave.", true); $("#rAjustes").hidden = false; return; }
    if (dictando) pararDictado();
    trabajando = true; $("#rGenerar").disabled = true; estado("Jason está redactando el reporte…");
    try {
      const r = await IA.reporte({ nombrePila: nombrePila(alumno), gradoGrupo: gradoGrupo(alumno), asignaturas: asig, dictado });
      contenido = r.contenido; pintarEditor(contenido);
      estado(`Listo (${r.modelo}). Revisa y corrige lo que haga falta antes de descargar.`);
      $("#rResultado").scrollIntoView({ block: "nearest", behavior: "smooth" });
    } catch (e) { estado("No se pudo generar: " + IA.amigable(e), true); }
    finally { trabajando = false; $("#rGenerar").disabled = false; }
  }
  async function descargar() {
    if (!contenido || !alumno) return;
    const doc = $("#rDoc").value.trim(); guardarDoc(doc);
    const ed = leerEditor();
    try {
      const blob = await construirDocx({
        alumno: alumno.pantalla, asignaturas: ed.situacion.academica.map(a => a.asignatura), gradoGrupo: gradoGrupo(alumno), docente: doc,
        situacion: ed.situacion, trabajar: ed.trabajar,
      });
      const nombre = `Reporte de desempeño ${alumno.pantalla} ${gradoGrupo(alumno)}.docx`.replace(/[^\p{L}\p{N} .\-_]/gu, "");
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      estado("Word descargado: " + nombre);
    } catch (e) { estado("No se pudo armar el Word: " + e.message, true); }
  }
  function nuevo() {
    pararDictado(); contenido = null; alumno = null;
    $("#rAlumno").value = ""; $("#rFiltro").value = ""; pintarAlumnos(""); $("#rGG").textContent = "";
    $("#rDictado").value = ""; $("#rEditor").innerHTML = ""; $("#rResultado").hidden = true; pintarAsignaturas(); estado("Reporte nuevo en blanco.");
  }

  /* ---------- Ajustes de la IA ---------- */
  function pintarAjustes() {
    const c = IA.cfg();
    $("#rProv").value = c.proveedor; $("#rKey").value = c.key; $("#rDoc").value = leerDoc();
    $("#rAyudaKey").innerHTML = c.proveedor === "claude"
      ? `Clave de Claude: <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a> (cuenta de API con saldo).`
      : `Clave de Gemini: <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> (inicia sesión con tu cuenta de Google).`;
  }
  function guardarAjustes() { IA.guardar({ proveedor: $("#rProv").value, key: $("#rKey").value.trim(), modelo_gemini: "" }); guardarDoc($("#rDoc").value.trim()); pintarAjustes();  if (window.PLAN && PLAN.pintarIA) PLAN.pintarIA(); }

  /* ---------- Comando de voz: "Jason, vamos a hacer un reporte de lectura de Leonardo Nava" ---------- */
  function puntuar(a, tokens, grupoCur) {
    const nt = norm(a.pantalla).split(" ").filter(w => w.length > 1 && !["de", "del", "la", "las", "los", "el"].includes(w));
    const hit = nt.filter(w => tokens.has(w)).length;
    return hit + (hit && a.grado + a.grupo === grupoCur ? 0.5 : 0);
  }
  function comandoReporte(t) {
    if (!/\b(jason|yeison|jeison|jaison|yason|hayson|json)\b/.test(t) || !/\breporte\b/.test(t)) return false;
    if (!/\b(vamos|hacer|haz|hagamos|realizar|realiza|genera|generar|quiero|necesito|nuevo|empieza|iniciar|inicia|arma|armar)\b/.test(t)) return false;
    const resto = t.replace(/^.*\breporte\b/, "").replace(/\b(de|del)\s+(lectura|desempeno|informatica|emhra|alumno|alumna)\b/g, " ");
    const tokens = new Set(norm(resto).split(" ").filter(Boolean));
    const cl = (ctx.getClase && ctx.getClase()) || {}, grupoCur = (cl.grado || "") + (cl.grupo || "");
    const cands = listaAl().map(a => ({ a, s: puntuar(a, tokens, norm(grupoCur) ? grupoCur : "") })).filter(x => x.s >= 1).sort((x, y) => y.s - x.s);
    abrirPanel();
    nuevo();
    if (!cands.length) { estado("No entendí el nombre del alumno. Elígelo en la lista o díctalo de nuevo.", true); return true; }
    const top = cands[0], empate = cands.filter(x => x.s === top.s);
    if (top.s < 2 && empate.length > 1 || empate.length > 1 && top.s < 2.5) {
      $("#rFiltro").value = [...tokens].slice(0, 2).join(" "); pintarAlumnos($("#rFiltro").value);
      estado("Hay varios alumnos que coinciden: elige el correcto en la lista.", true); return true;
    }
    $("#rAlumno").value = top.a.id; elegir();
    estado(`Reporte de ${top.a.pantalla} (${gradoGrupo(top.a)}). Cuéntame cómo va el alumno.`);
    if (window.JL) JL.pausarComandos();
    Promise.resolve(J.hablar(`Muy bien. Vamos a hacer el reporte de ${nombrePila(top.a)}. Cuéntame cómo va.`)).then(() => { pararDictado(false); iniciarDictado(); });
    return true;
  }
  function abrirPanel() { const d = $("#panelReporte"); d.open = true; d.scrollIntoView({ block: "start", behavior: "smooth" }); }

  /* ---------- Arranque ---------- */
  R.init = c => {
    ctx = c; const raiz = $("#panelReporte"); if (!raiz) return;
    // 1) Primero se enlazan los botones (así funcionan aunque otra parte falle)
    $("#rAjBtn").onclick = () => { $("#rAjustes").hidden = !$("#rAjustes").hidden; };
    $("#rProv").onchange = () => { IA.guardar({ proveedor: $("#rProv").value, modelo_gemini: "" }); pintarAjustes(); };
    $("#rGuardar").onclick = () => { guardarAjustes(); ctx.toast("Ajustes guardados en este navegador"); };
    $("#rProbar").onclick = async () => {
      guardarAjustes(); const b = $("#rProbar"); b.disabled = true; $("#rAjEstado").textContent = "Probando…";
      try { const m = await IA.probar(); $("#rAjEstado").textContent = "✅ Conectado (" + m + ")"; }
      catch (e) { $("#rAjEstado").textContent = "⚠ " + IA.amigable(e); } finally { b.disabled = false; }
    };
    $("#rFiltro").oninput = () => pintarAlumnos($("#rFiltro").value);
    $("#rAlumno").onchange = elegir;
    $("#rMic").onclick = () => dictando ? pararDictado() : iniciarDictado();
    $("#rGenerar").onclick = generar; $("#rDescargar").onclick = descargar; $("#rNuevo").onclick = nuevo;
    const ch = $("#chReporte"); if (ch) ch.onclick = abrirPanel;
    // 2) Después se llenan los datos; cualquier error se muestra en el panel
    const seguro = (f) => { try { f(); } catch (e) { console.error(e); estado("Error al preparar el panel: " + e.message, true); } };
    seguro(pintarAjustes); seguro(pintarAsignaturas); seguro(() => pintarAlumnos(""));
    if (!IA.listo()) estado("Para empezar, abre ⚙ Conectar IA y pega tu clave de Gemini.");
  };
  R.recargarAlumnos = () => { if (!ctx) return; try { pintarAlumnos($("#rFiltro").value); if (!R._cmd && window.JL && typeof JL.registrarComando === "function") { R._cmd = true; JL.registrarComando(comandoReporte); } } catch (e) { console.error(e); estado("Error: " + e.message, true); } };
  R.detener = () => { if (dictando) pararDictado(); };
  R.recargarAsignaturas = () => { if (ctx) pintarAsignaturas(); };
  R._t = { gradoGrupo, nombrePila, comandoReporte, norm };
})();
