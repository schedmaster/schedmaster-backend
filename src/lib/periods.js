const TIME_ZONE = 'America/Mexico_City';

function dateKey(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return new Date(value).toISOString().slice(0, 10);
}

function todayKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isEnrollmentOpen(periodo, now = new Date()) {
  const today = todayKey(now);
  return periodo.estado === 'activo' &&
    dateKey(periodo.fecha_inicio_inscripcion) <= today &&
    today <= dateKey(periodo.fecha_fin_inscripcion) &&
    today <= dateKey(periodo.fecha_fin_periodo);
}

function isGymCurrent(periodo, now = new Date()) {
  const today = todayKey(now);
  return periodo.estado === 'activo' &&
    dateKey(periodo.fecha_inicio_actividades) <= today &&
    today <= dateKey(periodo.fecha_fin_periodo);
}

function isClosed(periodo, now = new Date()) {
  return dateKey(periodo.fecha_fin_periodo) < todayKey(now) || periodo.estado === 'inactivo';
}

function fourMonthEnd(startKey) {
  const [year, month, day] = startKey.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day));
  const targetMonth = month - 1 + 4;
  const maxDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  const next = new Date(Date.UTC(year, targetMonth, Math.min(day, maxDay)));
  next.setUTCDate(next.getUTCDate() - 1);
  return next.toISOString().slice(0, 10);
}

function validatePeriodDates(data, existing = []) {
  const enrollmentStart = dateKey(data.fecha_inicio_inscripcion);
  const enrollmentEnd = dateKey(data.fecha_fin_inscripcion);
  const activityStart = dateKey(data.fecha_inicio_actividades);
  const activityEnd = dateKey(data.fecha_fin_periodo);
  if (enrollmentStart > enrollmentEnd || activityStart > activityEnd || enrollmentStart > activityEnd) {
    throw Object.assign(new Error('Las fechas de la convocatoria no tienen un orden valido'), { statusCode: 400 });
  }
  const sameYear = existing.filter(p => dateKey(p.fecha_inicio_actividades).slice(0, 4) === activityStart.slice(0, 4));
  if (sameYear.length >= 3) {
    throw Object.assign(new Error('Solo se permiten tres convocatorias por ano de inicio'), { statusCode: 409 });
  }
  if (existing.some(p => activityStart <= dateKey(p.fecha_fin_periodo) && dateKey(p.fecha_inicio_actividades) <= activityEnd)) {
    throw Object.assign(new Error('Las fechas de actividades se solapan con otra convocatoria'), { statusCode: 409 });
  }
}

module.exports = { dateKey, todayKey, isEnrollmentOpen, isGymCurrent, isClosed, fourMonthEnd, validatePeriodDates };
