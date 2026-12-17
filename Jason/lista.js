// ============================================================
//  JASON — Pasar lista (panel del maestro)
//  Jason dice cada nombre en voz alta, el nombre aparece en la pantalla pública,
//  escucha "presente" / "falta" y guarda la asistencia con la fecha.
//  Siempre se puede marcar con los botones (la voz es una ayuda, no la única vía).
// ============================================================
(() => {
  const J = window.J, sb = J.sb, $ = J.$, esc = J.esc;
  const LC = Object.assign({
    ESPERA_S: 7,                 // segundos que espera la respuesta de cada alumno
    REINTENTOS: 1,               // veces que repite el nombre si nadie contesta
    VOZ_EN_PUBLICA: false,       // true = Jason habla desde la pantalla pública
    ESCUELA: "PRIMARIA LIC. MARIA CÁRDENAS DE MALPICA",
    CICLO: "2026-2027",
  }, J.C.LISTA || {});

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const ESTADOS = {
    presente:    { txt: "Presente",    ic: "✅", letra: "P" },
    falta:       { txt: "Falta",       ic: "❌", letra: "F" },
    retardo:     { txt: "Retardo",     ic: "⏰", letra: "R" },
    justificada: { txt: "Justificada", ic: "📝", letra: "J" },
  };
  const L = window.JL = { activa: false, listo: false };
  let ctx = null;                         // { toast, publicar, getMateria, getClase }
  let alumnos = [], grupos = [];
  let marcas = new Map();                 // alumno.id -> estado (hoy, materia actual)
  let cola = [], pos = 0, gen = 0;
  let pub = { lista_activa: false, llamando: "", llamar_voz: "", voz_publica: false, lista_actual: 0, lista_total: 0, llamar_seq: 0 };
  let rec = null, vozNoDisp = false, manualRes = null, manualPend = null;
  let cmdOn = false, cmdRec = null;

  const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const dormir = ms => new Promise(r => setTimeout(r, ms));
  const ordenGrado = g => g === "PF" ? 0 : parseInt(g, 10) || 99;
  const etiqueta = g => `${g.grado} ${g.grupo}`;
  const grupoActual = () => { const k = $("#lGrupo").value; return grupos.find(g => g.k === k) || null; };
  const delGrupo = g => g ? alumnos.filter(a => a.grado === g.grado && a.grupo === g.grupo) : [];
  const materia = () => (ctx && ctx.getMateria && ctx.getMateria()) || "";

  /* ---------- Datos ---------- */
  async function cargarAlumnos() {
    const { data, error } = await sb.from("jason_alumnos").select("*").eq("activo", true).limit(2000);
    if (error) { $("#lResumen").textContent = "No se pudieron cargar las listas: " + error.message; return false; }
    alumnos = (data || []).sort((a, b) => ordenGrado(a.grado) - ordenGrado(b.grado) || a.grupo.localeCompare(b.grupo) || (a.numero || 0) - (b.numero || 0));
    const vistos = new Map();
    alumnos.forEach(a => { const k = a.grado + "|" + a.grupo; if (!vistos.has(k)) vistos.set(k, { k, grado: a.grado, grupo: a.grupo }); });
    grupos = [...vistos.values()];
    return true;
  }
  async function cargarMarcas() {
    marcas = new Map();
    const g = grupoActual(); if (!g) return render();
    const ids = delGrupo(g).map(a => a.id); if (!ids.length) return render();
    const { data, error } = await sb.from("jason_asistencia").select("alumno,estado").eq("fecha", J.fechaLocal()).eq("materia", materia()).in("alumno", ids);
    if (error) ctx.toast("No se leyó la asistencia: " + error.message);
    (data || []).forEach(r => marcas.set(r.alumno, r.estado));
    render();
  }
  async function marcar(id, estado) {
    if (marcas.get(id) === estado) {                      // tocar de nuevo = quitar la marca
      const { error } = await sb.from("jason_asistencia").delete().eq("fecha", J.fechaLocal()).eq("alumno", id).eq("materia", materia());
      if (error) { ctx.toast("No se guardó: " + error.message); return false; }
      marcas.delete(id); render(); return true;
    }
    const { error } = await sb.from("jason_asistencia").upsert({ fecha: J.fechaLocal(), alumno: id, materia: materia(), estado, hora: new Date().toISOString() }, { onConflict: "fecha,alumno,materia" });
    if (error) { ctx.toast("No se guardó: " + error.message); return false; }
    marcas.set(id, estado); render(); return true;
  }

  /* ---------- Voz: hablar ---------- */
  function decir(texto) {
    if ($("#lVozPub").checked) {                                           // habla la pantalla pública
      pub.voz_publica = true; pub.llamar_voz = texto; pub.llamar_seq++; ctx.publicar(true);
      return dormir(1300 + texto.length * 75);                              // se espera un tiempo estimado antes de escuchar
    }
    pub.voz_publica = false; return J.hablar(texto);
  }

  /* ---------- Voz: escuchar la respuesta ---------- */
  function interpretar(alts) {
    for (const alt of alts) {
      const t = norm(alt); if (!t) continue;
      if (/\b(detener|detente|cancela|cancelar|terminar|termina)\b.*\blista\b|\bdetente\b/.test(t)) return "detener";
      if (/\b(justificad[oa]|permiso|enferm[oa]|justificante)\b/.test(t)) return "justificada";
      if (/\b(retardo|retardado|tarde|llego tarde)\b/.test(t)) return "retardo";
      if (/\b(no vino|no vinieron|falta|falto|faltas|ausente|no esta|no asistio|no ha venido)\b/.test(t)) return "falta";
      if (/\b(presente|presentes|presenta|precente|aqui|aca|presente maestra|presente maestro)\b/.test(t)) return "presente";
      if (/^(si|sii|sí)( maestra| maestro)?$/.test(t)) return "presente";
    }
    return null;
  }
  function abortarRec() { if (rec) { try { rec.abort(); } catch (e) { } rec = null; } }
  function escucharVoz(ms) {
    if (!SR || vozNoDisp) return new Promise(() => { });                 // sin voz: solo botones
    return new Promise(res => {
      const r = new SR(); rec = r; r.lang = "es-MX"; r.interimResults = false; r.maxAlternatives = 3; r.continuous = false;
      let hecho = false;
      const fin = v => { if (hecho) return; hecho = true; clearTimeout(t); try { r.abort(); } catch (e) { } if (rec === r) rec = null; res(v); };
      const t = setTimeout(() => fin(null), ms);
      r.onresult = e => {
        const alts = []; for (const rr of e.results) for (let k = 0; k < rr.length; k++) alts.push(rr[k].transcript);
        const v = interpretar(alts); if (v) fin(v);
      };
      r.onerror = e => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed") { vozNoDisp = true; ctx.toast("Sin permiso de micrófono para la voz: usa los botones"); fin("sin_voz"); }
      };
      r.onend = () => { if (!hecho) { try { r.start(); } catch (e) { } } };     // siguió en silencio: seguir escuchando hasta agotar el tiempo
      try { r.start(); } catch (e) { fin(null); }
    });
  }
  async function esperarRespuesta() {
    if (manualPend) { const v = manualPend; manualPend = null; return v; }
    const manual = new Promise(r => { manualRes = r; });
    let v = await Promise.race([manual, escucharVoz(LC.ESPERA_S * 1000)]);
    abortarRec();
    if (v === "sin_voz") v = await manual;
    manualRes = null;
    return v;
  }
  function responder(v) {                                // botones, teclado o voz del maestro
    J.callar(); abortarRec();
    if (manualRes) manualRes(v); else manualPend = v;
  }

  /* ---------- Flujo de pasar lista ---------- */
  async function iniciar() {
    if (L.activa) return;
    const g = grupoActual(); if (!g) { ctx.toast("Elige un grupo para pasar lista"); return; }
    const todos = delGrupo(g); if (!todos.length) { ctx.toast("Ese grupo no tiene alumnos"); return; }
    await cargarMarcas();
    let q = todos.filter(a => !marcas.has(a.id));
    if (!q.length) {
      if (!confirm(`Ya se pasó lista hoy a ${etiqueta(g)}. ¿Volver a pasarla desde el inicio?`)) return;
      q = todos;
    }
    cola = q; pos = 0; manualPend = null; const miGen = ++gen;
    L.activa = true; cmdParar(); pub.voz_publica = $("#lVozPub").checked; pub.lista_total = cola.length; pub.lista_actual = 0;
    pintarEstado(); ctx.publicar(true);
    await decir("Vamos a pasar lista. Cuando escuchen su nombre, contesten presente.");
    correr(miGen);
  }
  async function correr(miGen) {
    while (L.activa && miGen === gen && pos < cola.length) {
      const a = cola[pos]; let intento = 0, resultado = null;
      pub.llamando = a.pantalla; pub.lista_actual = pos + 1;
      mostrarActual(a); render(); ctx.publicar(true);
      while (L.activa && miGen === gen && !resultado) {
        await decir(intento === 0 ? a.llamar : `¿${a.llamar}?`);
        if (miGen !== gen) return;
        resultado = await esperarRespuesta();
        if (miGen !== gen) return;
        if (!resultado) { intento++; if (intento > LC.REINTENTOS) resultado = "saltar"; }
      }
      if (miGen !== gen) return;
      if (resultado === "detener") { detener(); return; }
      if (resultado === "atras") { pos = Math.max(0, pos - 1); continue; }
      if (resultado === "saltar") { pos++; continue; }
      if (ESTADOS[resultado]) { if (marcas.get(a.id) === resultado) marcas.delete(a.id); await marcar(a.id, resultado); await dormir(450); pos++; }
    }
    if (L.activa && miGen === gen) terminar();
  }
  async function terminar() {
    const miGen = gen, g = grupoActual(), lista = delGrupo(g), c = contar(lista), sin = c.sin;
    pub.llamando = "¡Listo, gracias!";
    mostrarFin(); ctx.publicar(true);
    const pr = c.presente + c.retardo;
    await decir(`Terminamos de pasar lista. Hoy hay ${pr} ${pr === 1 ? "alumno presente" : "alumnos presentes"} y ${c.falta} ${c.falta === 1 ? "falta" : "faltas"}.` + (sin ? ` Quedaron ${sin} sin marcar.` : ""));
    if (miGen !== gen) return;                                              // el maestro detuvo mientras hablaba
    L.activa = false; gen++; abortarRec();
    pub.lista_activa = false; pub.llamando = ""; pub.llamar_voz = "";
    pintarEstado(); render(); ctx.publicar(true);
    $("#lResumen").innerHTML = resumenHTML(c) + (sin ? ` · <b style="color:var(--warn)">${sin} sin marcar: tócalos en la lista</b>` : "");
    cmdArrancar();
  }
  function detener() {
    gen++; L.activa = false; abortarRec(); J.callar(); manualRes && manualRes(null); manualPend = null;
    pub.lista_activa = false; pub.llamando = ""; pub.llamar_voz = "";
    pintarEstado(); render(); ctx.publicar(true); cmdArrancar();
  }

  /* ---------- Interfaz ---------- */
  const contar = lista => {
    const c = { presente: 0, falta: 0, retardo: 0, justificada: 0, sin: 0 };
    lista.forEach(a => { const e = marcas.get(a.id); if (e) c[e]++; else c.sin++; });
    return c;
  };
  const resumenHTML = c => `✅ ${c.presente} · ❌ ${c.falta} · ⏰ ${c.retardo} · 📝 ${c.justificada} · sin marcar ${c.sin}`;
  function pintarEstado() {
    $("#lIniciar").hidden = L.activa; $("#lDetener").hidden = !L.activa;
    $("#lActual").hidden = !L.activa; $("#lGrupo").disabled = L.activa;
    if (!L.activa) pub.lista_activa = false; else pub.lista_activa = true;
    document.body.classList.toggle("pasando-lista", L.activa);
  }
  function mostrarFin() { $("#laNombre").textContent = "¡Listo, gracias!"; $("#laCont").textContent = "Lista terminada"; }
  function mostrarActual(a) {
    $("#laNombre").textContent = a.pantalla;
    $("#laCont").textContent = `${pos + 1} de ${cola.length} · escuchando: presente / falta / retardo`;
  }
  function render() {
    const g = grupoActual(), lista = delGrupo(g), cur = L.activa ? cola[pos] : null;
    $("#lLista").innerHTML = lista.map(a => {
      const e = marcas.get(a.id) || "";
      return `<div class="l-fila ${e} ${cur && cur.id === a.id ? "actual" : ""}" data-id="${a.id}">
        <span class="n">${a.numero || ""}</span><span class="nom">${esc(a.pantalla)}</span>
        <span class="bt">${Object.entries(ESTADOS).map(([k, v]) => `<button data-e="${k}" class="${e === k ? "on" : ""}" title="${v.txt}">${v.ic}</button>`).join("")}</span></div>`;
    }).join("") || `<div class="vacio">Sin alumnos en este grupo.</div>`;
    if (!L.activa) $("#lResumen").innerHTML = lista.length ? "Hoy: " + resumenHTML(contar(lista)) : "";
    const act = $("#lLista .actual"); if (act && act.scrollIntoView) act.scrollIntoView({ block: "nearest" });
  }

  /* ---------- Comandos de voz: "Jason, pasa lista" ---------- */
  const NUM = { pf: "PF", preescolar: "PF", primero: "1°", primer: "1°", "1": "1°", segundo: "2°", "2": "2°", tercero: "3°", tercer: "3°", "3": "3°", cuarto: "4°", "4": "4°", quinto: "5°", "5": "5°", sexto: "6°", "6": "6°" };
  function grupoDeTexto(t) {
    const m = t.match(/\b(pf|preescolar|primero|primer|segundo|tercero|tercer|cuarto|quinto|sexto|[1-6])\s+(azul|verde)\b/);
    if (!m) return;
    const g = grupos.find(x => x.grado === NUM[m[1]] && x.grupo.toLowerCase() === m[2]);
    if (g) { $("#lGrupo").value = g.k; localStorage.setItem("jl_grupo", g.k); cargarMarcas(); }
  }
  let extraCmds = [], cmdPausa = false;
  function manejarComando(t) {
    if (L.activa) return;
    for (const f of extraCmds) { try { if (f(t)) return; } catch (e) { console.error(e); } }
    if (/\b(jason|yeison|jeison|jaison|yason|hayson|json)\b/.test(t) && /\blista\b/.test(t) && /\b(pasa|pasar|pase|saca|sacar|saque|empieza|empezar|inicia|iniciar|toma|tomar)\b/.test(t)) {
      grupoDeTexto(t); iniciar();
    }
  }
  function cmdArrancar() {
    if (!cmdOn || cmdPausa || L.activa || cmdRec || !SR) return;
    const r = new SR(); cmdRec = r; r.lang = "es-MX"; r.continuous = true; r.interimResults = false;
    r.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) manejarComando(norm(e.results[i][0].transcript)); };
    r.onerror = e => { if (e.error === "not-allowed" || e.error === "service-not-allowed") { cmdOn = false; $("#lCmd").checked = false; ctx.toast("Sin permiso de micrófono para comandos de voz"); } };
    r.onend = () => { cmdRec = null; if (cmdOn && !cmdPausa && !L.activa) setTimeout(cmdArrancar, 400); };
    try { r.start(); } catch (e) { cmdRec = null; }
  }
  function cmdParar() { if (cmdRec) { const r = cmdRec; cmdRec = null; try { r.abort(); } catch (e) { } } }

  /* ---------- Exportar a Excel (estilo de tu lista de asistencia) ---------- */
  async function exportar() {
    const g = grupoActual(); if (!g) return;
    if (!window.XLSX) { ctx.toast("No cargó la herramienta de Excel (revisa internet) y vuelve a intentar"); return; }
    const mes = $("#lMes").value || J.fechaLocal().slice(0, 7), [y, m] = mes.split("-").map(Number);
    const dias = new Date(y, m, 0).getDate(), lista = delGrupo(g), mat = materia();
    const { data, error } = await sb.from("jason_asistencia").select("fecha,alumno,estado")
      .gte("fecha", `${mes}-01`).lte("fecha", `${mes}-${String(dias).padStart(2, "0")}`).eq("materia", mat).in("alumno", lista.map(a => a.id)).limit(5000);
    if (error) { ctx.toast("No se pudo leer: " + error.message); return; }
    const mp = {}; (data || []).forEach(r => { (mp[r.alumno] = mp[r.alumno] || {})[+r.fecha.slice(8, 10)] = r.estado; });
    const nombreMes = new Date(y, m - 1, 1).toLocaleDateString("es-MX", { month: "long", year: "numeric" });
    const cab = [[LC.ESCUELA], ["CICLO ESCOLAR " + LC.CICLO], ["LISTA DE ASISTENCIA"], [`GRUPO: ${etiqueta(g)}`], [`MATERIA: ${mat || "—"}`], [`MES: ${nombreMes.toUpperCase()}`],
      ["P = presente · F = falta · R = retardo · J = justificada"], []];
    const head = ["No.", "ALUMNO / DÍA", ...Array.from({ length: dias }, (_, i) => i + 1), "P", "F", "R", "J"];
    const filas = lista.map((a, i) => {
      const ds = Array.from({ length: dias }, (_, d) => { const e = (mp[a.id] || {})[d + 1]; return e ? ESTADOS[e].letra : ""; });
      const cnt = k => ds.filter(x => x === ESTADOS[k].letra).length;
      return [a.numero || i + 1, a.nombre, ...ds, cnt("presente"), cnt("falta"), cnt("retardo"), cnt("justificada")];
    });
    const ws = XLSX.utils.aoa_to_sheet([...cab, head, ...filas]);
    ws["!cols"] = [{ wch: 5 }, { wch: 42 }, ...Array.from({ length: dias }, () => ({ wch: 3.5 })), { wch: 4 }, { wch: 4 }, { wch: 4 }, { wch: 4 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, `${g.grado} ${g.grupo}`.slice(0, 30));
    XLSX.writeFile(wb, `Asistencia ${g.grado} ${g.grupo} ${mes}${mat ? " " + mat : ""}.xlsx`.replace(/[^\w\sáéíóúñÁÉÍÓÚÑ.°-]/g, ""));
  }

  /* ---------- Arranque ---------- */
  L.pub = () => ({ ...pub });
  L.init = async c => {
    ctx = c;
    $("#lMes").value = J.fechaLocal().slice(0, 7);
    if (!await cargarAlumnos()) return;
    if (!grupos.length) { $("#lResumen").textContent = "No hay alumnos cargados: corre supabase_lista.sql en Supabase."; return; }
    $("#lGrupo").innerHTML = grupos.map(g => `<option value="${esc(g.k)}">${esc(etiqueta(g))}</option>`).join("");
    const cl = ctx.getClase ? ctx.getClase() : {}, kc = norm((cl.grado || "") + (cl.grupo || ""));
    const guardado = localStorage.getItem("jl_grupo");
    const sug = grupos.find(g => norm(g.grado + g.grupo) === kc) || grupos.find(g => g.k === guardado);
    if (sug) $("#lGrupo").value = sug.k;
    $("#lGrupo").onchange = () => { localStorage.setItem("jl_grupo", $("#lGrupo").value); cargarMarcas(); };
    $("#lIniciar").onclick = iniciar; $("#lDetener").onclick = detener; $("#lExport").onclick = exportar;
    $("#lVozPub").checked = !!LC.VOZ_EN_PUBLICA;
    $("#lCmd").onchange = e => {
      if (e.target.checked && !SR) { e.target.checked = false; ctx.toast("Este navegador no entiende voz: usa Chrome o Edge"); return; }
      cmdOn = e.target.checked; cmdOn ? cmdArrancar() : cmdParar();
    };
    document.querySelectorAll("#lActual [data-r]").forEach(b => b.onclick = () => responder(b.dataset.r));
    $("#lLista").addEventListener("click", ev => {
      const b = ev.target.closest("button[data-e]"); if (!b) return;
      const id = b.closest(".l-fila").dataset.id, e = b.dataset.e;
      if (L.activa && cola[pos] && cola[pos].id === id && marcas.get(id) !== e) responder(e); else marcar(id, e);
    });
    document.addEventListener("keydown", ev => {
      if (!L.activa || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
      const k = ev.key.toLowerCase(), mapa = { p: "presente", f: "falta", r: "retardo", j: "justificada", arrowright: "saltar", arrowleft: "atras", escape: "detener" };
      if (mapa[k]) { ev.preventDefault(); responder(mapa[k]); }
    });
    pintarEstado(); await cargarMarcas(); L.listo = true;
  };
  // Ganchos para otras funciones (reportes): lista de alumnos y comandos de voz compartidos
  L.alumnos = () => alumnos.slice();
  L.grupos = () => grupos.slice();
  L.norm = norm;
  L.registrarComando = f => { extraCmds.push(f); };
  L.pausarComandos = () => { cmdPausa = true; cmdParar(); };
  L.reanudarComandos = () => { cmdPausa = false; if (cmdOn) setTimeout(cmdArrancar, 300); };
  L.comandosActivos = () => cmdOn;
  // Elegir en el pase de lista el grupo que se eligió en la clase (por grado+grupo, o por el nombre del grupo del banco)
  L.seleccionar = (grado, grupo) => {
    const n = x => norm(String(x || "").replace(/°/g, ""));
    let g = grupos.find(x => n(x.grado) === n(grado) && n(x.grupo) === n(grupo));
    if (!g && grupo) { const c = grupos.filter(x => n(x.grado + x.grupo) === n(grupo) || n(x.grado + " " + x.grupo) === n(grupo)); if (c.length === 1) g = c[0]; }
    if (!g || L.activa || !$("#lGrupo")) return false;
    $("#lGrupo").value = g.k; localStorage.setItem("jl_grupo", g.k); cargarMarcas(); return true;
  };
  L.version = 2;
  L.recargar = cargarMarcas;                  // al cambiar la materia
})();
