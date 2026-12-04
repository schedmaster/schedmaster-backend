// ==========================================================
// Asistencia con código + ESP32
// ----------------------------------------------------------
// Reglas (ajustables con variables de entorno):
//   - El alumno puede pedir su código desde ASISTENCIA_ANTICIPACION_MIN
//     minutos antes de que empiece su horario...
//   - ...y hasta ASISTENCIA_TOLERANCIA_MIN minutos después del inicio.
//   - Cada código dura ASISTENCIA_TOLERANCIA_MIN minutos desde que se genera.
// Todas las horas se calculan en hora de la Ciudad de México, aunque el
// servidor de Render corra en UTC.
// ==========================================================
const crypto = require('node:crypto');
const { todayKey } = require('../lib/periods');
const { scheduledDates, priorityLabel } = require('./constancia.service');

const TIME_ZONE = 'America/Mexico_City';

function intEnv(name, fallback) {
  const value = Number.parseInt(process.env[name], 10);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

const ANTICIPACION_MIN = intEnv('ASISTENCIA_ANTICIPACION_MIN', 15);
const TOLERANCIA_MIN = intEnv('ASISTENCIA_TOLERANCIA_MIN', 10);
const PROXIMAS_SESIONES = 6;

// Minutos transcurridos del día en CDMX (0..1439) y la fecha 'YYYY-MM-DD'.
function mexicoNow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(part => [part.type, part.value]));
  const hour = Number(parts.hour) % 24;
  return {
    fecha: `${parts.year}-${parts.month}-${parts.day}`,
    minutos: hour * 60 + Number(parts.minute),
    segundos: hour * 3600 + Number(parts.minute) * 60 + Number(parts.second)
  };
}

// Acepta '07:00', '07:00:00', '7:00 AM', '07:00 p. m.'.
function parseHora(value) {
  const match = /^\s*(\d{1,2})\s*:\s*(\d{2})(?::\d{2})?\s*([ap])?/i.exec(String(value || ''));
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[3]?.toLowerCase();
  if (meridiem === 'p' && hour < 12) hour += 12;
  if (meridiem === 'a' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

function formatMinutos(total) {
  const value = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

// Estado de la ventana para hoy, sin tocar la base de datos.
function ventanaDeHoy({ tieneSesionHoy, yaRegistrada, codigoActivo, horaInicio, now = new Date() }) {
  const inicio = parseHora(horaInicio);
  const { minutos, segundos } = mexicoNow(now);
  const abre = inicio === null ? null : inicio - ANTICIPACION_MIN;
  const cierra = inicio === null ? null : inicio + TOLERANCIA_MIN;
  const base = {
    ventana_abre: abre === null ? null : formatMinutos(abre),
    ventana_cierra: cierra === null ? null : formatMinutos(cierra),
    segundos_para_abrir: null
  };
  if (!tieneSesionHoy) return { ...base, estado: 'sin_sesion' };
  if (yaRegistrada) return { ...base, estado: 'registrada' };
  if (codigoActivo) return { ...base, estado: 'codigo_activo' };
  if (inicio === null) return { ...base, estado: 'disponible' };
  if (minutos < abre) return { ...base, estado: 'pronto', segundos_para_abrir: abre * 60 - segundos };
  if (minutos > cierra || (minutos === cierra && segundos % 60 > 0)) return { ...base, estado: 'cerrada' };
  return { ...base, estado: 'disponible' };
}

function generarCodigo() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

// Historial: pasadas (presente/falta), hoy, y las próximas sesiones.
function construirSesiones(inscripcion, hoy) {
  const todas = scheduledDates(inscripcion);
  const porFecha = new Map(inscripcion.asistencias.map(item => [todayKey(item.fecha), item.asistio]));
  const sesiones = [];
  let proximas = 0;
  for (const fecha of todas) {
    if (fecha < hoy) sesiones.push({ fecha, estado: porFecha.get(fecha) === true ? 'presente' : 'falta' });
    else if (fecha === hoy) sesiones.push({ fecha, estado: porFecha.get(fecha) === true ? 'presente' : 'hoy' });
    else if (proximas < PROXIMAS_SESIONES) { sesiones.push({ fecha, estado: 'proxima' }); proximas += 1; }
  }
  const contadas = sesiones.filter(item => item.estado === 'presente' || item.estado === 'falta');
  const presentes = contadas.filter(item => item.estado === 'presente').length;
  const porcentaje = contadas.length ? Math.round((presentes / contadas.length) * 100) : null;
  return {
    sesiones,
    resumen: { presentes, total: contadas.length, porcentaje, prioridad: priorityLabel(porcentaje) }
  };
}

// Texto ASCII corto para la pantalla OLED (la fuente no trae acentos).
function nombreParaOled(usuario) {
  const limpio = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '').trim();
  const nombre = limpio(usuario?.nombre).split(/\s+/)[0] || 'Alumno';
  const apellido = limpio(usuario?.apellido_paterno);
  return `${nombre}${apellido ? ` ${apellido[0]}.` : ''}`.slice(0, 20);
}

module.exports = {
  ANTICIPACION_MIN, TOLERANCIA_MIN,
  mexicoNow, parseHora, formatMinutos, ventanaDeHoy, generarCodigo, construirSesiones, nombreParaOled
};
