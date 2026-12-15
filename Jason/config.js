// ============================================================
//  JASON — Configuración  (edita SOLO este archivo)
// ============================================================
window.JASON_CONFIG = {
  // Supabase → Project Settings → API
  SUPABASE_URL: "https://dxuemlxndoblbwnpddaq.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_RU5KNSHjWH4pxGdCHnZaqA_VhF3zcB9",   // la anon key es pública por diseño; la seguridad la dan las políticas RLS

  // Aula por defecto (también puedes usar index.html?aula=5A)
  AULA: "Biblioteca",
  GRADO: "3°",
  GRUPO: "3A",
  NIVEL_EDUCATIVO: "Primaria",

  // Pestañas de materia del panel derecho
  MATERIAS: ["Lectura", "Informática"],

  // Banco de clase: SOLO LECTURA (aquí no se modifican monedas).
  // Vista pública con nombre abreviado, saldo y grupo (ver supabase.sql). Se filtra por el grupo de la clase en curso.
  BANCO: { vista: "banco_publico", colId: "alumno_id", colNombre: "nombre", colSaldo: "saldo",
           colGrupo: "grupo", colGrado: null,      // si tu banco guarda grado y grupo por separado, pon colGrado: "grado"
           tablaRealtime: "alumnos" },             // tabla del banco; si cambia, el Top 5 se refresca al instante ("" para solo sondeo)
  BANCO_POLL_MS: 3000,      // respaldo: cada cuántos ms se refresca el top 5
  DESTACAR_MS: 20000,       // cuánto tiempo se resalta en verde/rojo un cambio

  // Sensibilidad al ruido: cuántos dB sobre el ruido de fondo (calibrado) activan cada estado.
  // MÁS sensible = umbrales más bajos (Jason reacciona con menos ruido).
  SENSIBILIDAD: {
    baja:  { alerta: 18, enojo: 26 },
    media: { alerta: 12, enojo: 20 },
    alta:  { alerta: 7,  enojo: 14 },
  },

  // Detección de ruido (panel maestro)
  BUFFER_ALERTA_S: 2.5,    // segundos acumulados de ruido para pasar a ALERTA
  BUFFER_ENOJO_S: 4,        // segundos acumulados de ruido fuerte para pasar a ENOJADO
  GROWL_MS: 1600,           // duración del gruñido; el micrófono se ignora ese tiempo (+800 ms)
};
