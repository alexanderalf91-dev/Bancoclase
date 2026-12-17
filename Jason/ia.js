// ============================================================
//  JASON — Conexión con la IA (Gemini o Claude) para redactar los reportes
//  La clave se guarda SOLO en este navegador (localStorage); nunca va en el código ni en GitHub.
// ============================================================
(() => {
  const K = "jason_ia";
  const IA = window.IA = {};
  const base = { proveedor: "gemini", key: "", modelo_gemini: "", modelo_claude: "" };

  IA.cfg = () => { try { return { ...base, ...(JSON.parse(localStorage.getItem(K)) || {}) }; } catch (e) { return { ...base }; } };
  IA.guardar = c => { try { localStorage.setItem(K, JSON.stringify({ ...IA.cfg(), ...c })); } catch (e) { } };
  IA.listo = () => !!IA.cfg().key.trim();

  const errTxt = (j, r) => (j && j.error && (j.error.message || j.error.status)) || (j && j.message) || `Error ${r.status} ${r.statusText || ""}`.trim();
  IA.amigable = e => {
    const m = String((e && e.message) || e);
    if (/API key not valid|API_KEY_INVALID|invalid x-api-key|authentication_error|permission_denied|PERMISSION_DENIED|unauthorized/i.test(m)) return "La clave no es válida o no tiene permiso. Revísala en ⚙ Conectar IA.";
    if (/quota|rate.?limit|RESOURCE_EXHAUSTED|429|overloaded|credit balance/i.test(m)) return "Se alcanzó el límite de uso (o no hay saldo). Espera un minuto e intenta de nuevo.";
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "No se pudo conectar: revisa el internet o si la red de la escuela bloquea el servicio.";
    return m;
  };

  /* ---------- Gemini ---------- */
  // Los nombres de modelo cambian con el tiempo: se le pregunta a Google cuál es el más reciente "flash" disponible para tu clave.
  async function elegirGemini(key) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(key)}`);
    const j = await r.json(); if (!r.ok) throw new Error(errTxt(j, r));
    const ok = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent")).map(m => m.name.replace(/^models\//, ""));
    const ver = n => parseFloat((n.match(/gemini-([\d.]+)/) || [])[1]) || 0;
    let c = ok.filter(n => /^gemini-[\d.]+-flash$/.test(n));
    if (!c.length) c = ok.filter(n => /flash/.test(n) && !/lite|image|tts|live|audio|embed|thinking|exp|robotics|computer|native/.test(n));
    if (!c.length) c = ok.filter(n => /gemini/.test(n) && !/image|tts|live|audio|embed|robotics/.test(n));
    c.sort((a, b) => ver(b) - ver(a) || a.length - b.length);
    if (!c.length) throw new Error("Esta clave no tiene modelos de texto disponibles.");
    return c[0];
  }
  async function gemini(cfg, sistema, usuario, json) {
    const llamar = m => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(cfg.key)}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: sistema }] }, contents: [{ role: "user", parts: [{ text: usuario }] }],
        generationConfig: { temperature: 0.4, ...(json ? { responseMimeType: "application/json" } : {}) } }),
    });
    if (!cfg.modelo_gemini) { cfg.modelo_gemini = await elegirGemini(cfg.key); IA.guardar({ modelo_gemini: cfg.modelo_gemini }); }
    let r = await llamar(cfg.modelo_gemini);
    if (r.status === 404) { cfg.modelo_gemini = await elegirGemini(cfg.key); IA.guardar({ modelo_gemini: cfg.modelo_gemini }); r = await llamar(cfg.modelo_gemini); }
    const j = await r.json(); if (!r.ok) throw new Error(errTxt(j, r));
    const cand = (j.candidates || [])[0];
    const t = ((cand && cand.content && cand.content.parts) || []).map(p => p.text || "").join("");
    if (!t) throw new Error(j.promptFeedback && j.promptFeedback.blockReason ? "Bloqueado por seguridad: " + j.promptFeedback.blockReason : "La IA devolvió una respuesta vacía.");
    return { texto: t, modelo: cfg.modelo_gemini };
  }

  /* ---------- Claude ---------- */
  async function claude(cfg, sistema, usuario) {
    const modelo = cfg.modelo_claude || "claude-sonnet-5-5";
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": cfg.key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({ model: modelo, max_tokens: 4096, temperature: 0.4, system: sistema, messages: [{ role: "user", content: usuario }] }),
    });
    const j = await r.json(); if (!r.ok) throw new Error(errTxt(j, r));
    return { texto: (j.content || []).map(b => b.text || "").join(""), modelo };
  }

  IA.generar = (sistema, usuario, json) => {
    const cfg = IA.cfg(); if (!cfg.key.trim()) throw new Error("Falta la clave de la IA. Ábrela en ⚙ Conectar IA.");
    return cfg.proveedor === "claude" ? claude(cfg, sistema, usuario) : gemini(cfg, sistema, usuario, json);
  };
  IA.probar = async () => { const r = await IA.generar("Responde únicamente con la palabra OK.", "Prueba de conexión.", false); return r.modelo; };

  /* ---------- Reporte de desempeño ---------- */
  const SISTEMA = `Eres el asistente de redacción de una docente de primaria en México. Conviertes las notas que ella dicta sobre un alumno en el texto de su "Reporte de Desempeño", con el estilo de sus reportes anteriores.

REGLAS
- Usa ÚNICAMENTE la información que la docente dictó. No inventes hechos, nombres, fechas, cifras, calificaciones ni diagnósticos. No uses términos clínicos (TDAH, ansiedad, etc.) salvo que ella los diga.
- Redacta en tercera persona, español de México, tono profesional, objetivo y empático. Describe conductas observables, sin etiquetas ni juicios sobre la persona.
- Usa el nombre de pila del alumno (una o dos veces por apartado, no más). Si la docente menciona a otros compañeros o a familiares, puedes conservarlos tal como los dijo.
- Sintetiza: ordena las ideas, une las repetidas y corrige la forma de hablar; no agregues información nueva.
- "situacion": cómo está hoy el alumno. "social" = convivencia, conducta, actitud. "academica" = una entrada por cada asignatura de la lista, en párrafos claros (1 a 3).
- "trabajar": aspectos que se requieren trabajar, redactados como metas o estrategias que empiezan con un verbo en infinitivo (Regular, Fortalecer, Desarrollar, Reforzar, Mantener, Continuar…), uno por elemento, derivados de lo que la docente describió o pidió. Si ella no dijo qué trabajar, deriva solo lo que se desprende directamente de las dificultades que describió.
- Si la docente no dijo nada de un rubro, devuelve su lista vacía []. No rellenes por rellenar.
- Incluye SOLO las asignaturas de la lista que recibirás, con el nombre exacto.
- Responde ÚNICAMENTE con un objeto JSON válido con esta forma exacta, sin texto adicional:
{"situacion":{"social":["párrafo"],"academica":[{"asignatura":"Lectura","parrafos":["párrafo"]}]},"trabajar":{"social":["punto"],"academico":[{"asignatura":"Lectura","puntos":["punto"]}]}}

EJEMPLO (alumno ficticio)
Alumno: Mateo. Asignaturas: Lectura, Informática.
Notas: "Mateo se distrae mucho y se levanta de su lugar. Con sus compañeros se lleva bien pero a veces interrumpe a los demás cuando hablan. En lectura lee con fluidez pero no recuerda lo que leyó y no contesta las preguntas del texto. Su mamá lo apoya y revisa las tareas. En informática le cuesta seguir los pasos de la práctica, se adelanta y se equivoca."
Respuesta:
{"situacion":{"social":["Mateo mantiene una buena relación con sus compañeros; sin embargo, con frecuencia se distrae durante la clase y se levanta de su lugar. En ocasiones interrumpe a los demás mientras participan, lo que dificulta el ritmo de trabajo del grupo."],"academica":[{"asignatura":"Lectura","parrafos":["Mateo lee con fluidez; no obstante, presenta dificultad para recordar lo leído y responder preguntas concretas sobre los textos. Cuenta con el apoyo de su mamá, quien revisa sus tareas en casa."]},{"asignatura":"Informática","parrafos":["Presenta dificultad para seguir de manera ordenada los pasos de las prácticas: suele adelantarse a las indicaciones y esto genera errores en su trabajo."]}]},"trabajar":{"social":["Fortalecer la atención y la permanencia en su lugar durante las actividades.","Desarrollar la escucha activa y respetar los turnos de participación de sus compañeros."],"academico":[{"asignatura":"Lectura","puntos":["Desarrollar estrategias de comprensión que le permitan recordar y responder preguntas concretas sobre los textos leídos.","Continuar aprovechando el acompañamiento familiar para consolidar sus hábitos de lectura."]},{"asignatura":"Informática","puntos":["Reforzar la atención sostenida a las indicaciones para seguir cada paso de la práctica en orden."]}]}}`;

  const lista = v => (Array.isArray(v) ? v : (v ? [v] : [])).map(x => String(x || "").trim()).filter(Boolean);
  function normalizar(j, asignaturas) {
    const sit = j.situacion || {}, tr = j.trabajar || {};
    const por = (arr, campo, a) => { const f = (Array.isArray(arr) ? arr : []).find(x => String(x.asignatura || "").trim().toLowerCase() === a.toLowerCase()); return lista(f && f[campo]); };
    return {
      situacion: { social: lista(sit.social), academica: asignaturas.map(a => ({ asignatura: a, parrafos: por(sit.academica, "parrafos", a) })) },
      trabajar: { social: lista(tr.social), academico: asignaturas.map(a => ({ asignatura: a, puntos: por(tr.academico, "puntos", a) })) },
    };
  }
  IA.reporte = async ({ nombrePila, gradoGrupo, asignaturas, dictado }) => {
    const usuario = `Alumno: ${nombrePila} (${gradoGrupo}).\nAsignaturas del reporte: ${asignaturas.join(", ")}.\nNotas dictadas por la docente:\n"""\n${dictado.trim()}\n"""`;
    const r = await IA.generar(SISTEMA, usuario, true);
    let t = r.texto.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    let j; try { j = JSON.parse(a >= 0 ? t.slice(a, b + 1) : t); } catch (e) { throw new Error("La IA no devolvió un formato válido. Intenta generar de nuevo."); }
    return { contenido: normalizar(j, asignaturas), modelo: r.modelo };
  };
})();
