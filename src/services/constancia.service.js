const { dateKey, todayKey, isClosed } = require('../lib/periods');

const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

// La tabla Dia guarda 'Miercoles' y 'Sabado' sin acento: se comparan sin
// acentos ni mayúsculas para que esos días sí cuenten como sesión.
function normalizarDia(nombre) {
  return String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function scheduledDates(inscripcion, untilKey = null) {
  const periodo = inscripcion.periodo;
  const approvedKey = inscripcion.fecha_decision ? todayKey(inscripcion.fecha_decision) : dateKey(periodo.fecha_inicio_actividades);
  const startKey = [dateKey(periodo.fecha_inicio_actividades), approvedKey].sort().at(-1);
  const endKey = untilKey ? [dateKey(periodo.fecha_fin_periodo), untilKey].sort()[0] : dateKey(periodo.fecha_fin_periodo);
  const dayNames = new Set(inscripcion.diasSeleccionados.map(item => normalizarDia(item.dia.nombre)));
  const dates = [];
  if (startKey > endKey || dayNames.size === 0) return dates;
  const cursor = new Date(`${startKey}T12:00:00.000Z`);
  const end = new Date(`${endKey}T12:00:00.000Z`);
  while (cursor <= end) {
    if (dayNames.has(normalizarDia(DAY_NAMES[cursor.getUTCDay()]))) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function attendanceSummary(inscripciones, now = new Date()) {
  let expected = 0;
  let present = 0;
  for (const inscripcion of inscripciones) {
    if (inscripcion.estado !== 'aprobado' || !isClosed(inscripcion.periodo, now)) continue;
    const until = inscripcion.periodo.estado === 'inactivo'
      ? [dateKey(inscripcion.periodo.fecha_fin_periodo),
        inscripcion.periodo.fecha_cierre ? todayKey(inscripcion.periodo.fecha_cierre) : todayKey(now)].sort()[0]
      : null;
    const dates = scheduledDates(inscripcion, until);
    const attended = new Set(inscripcion.asistencias.filter(a => a.asistio).map(a => todayKey(a.fecha)));
    expected += dates.length;
    present += dates.filter(date => attended.has(date)).length;
  }
  return { expected, present, percentage: expected ? Math.round((present / expected) * 10000) / 100 : null };
}

async function getUserConstancy(prisma, userId, now = new Date()) {
  const inscripciones = await prisma.inscripcion.findMany({
    where: { id_usuario: userId, estado: 'aprobado' },
    include: { periodo: true, diasSeleccionados: { include: { dia: true } }, asistencias: true }
  });
  return attendanceSummary(inscripciones, now);
}

function priorityLabel(percentage) {
  if (percentage === null) return 'sin_historial';
  if (percentage >= 80) return 'alta';
  if (percentage >= 50) return 'media';
  return 'baja';
}

module.exports = { normalizarDia, scheduledDates, attendanceSummary, getUserConstancy, priorityLabel };
