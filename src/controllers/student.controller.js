const prisma = require('../../prisma/client');
const { isEnrollmentOpen, isGymCurrent, isClosed, todayKey } = require('../lib/periods');
const { scheduledDates, getUserConstancy, priorityLabel } = require('../services/constancia.service');

exports.getConvocatorias = async (_req, res) => {
  try {
    const periodos = await prisma.periodo.findMany({
      where: { estado: 'activo' },
      include: { horarios: { include: { horarioDias: { include: { dia: true } } }, orderBy: { hora_inicio: 'asc' } } },
      orderBy: { fecha_inicio_actividades: 'asc' }
    });
    return res.json(periodos.filter(periodo => isEnrollmentOpen(periodo)).map(periodo => ({
      ...periodo,
      horarios: periodo.horarios.map(horario => ({
        id_horario: horario.id_horario,
        hora_inicio: horario.hora_inicio,
        hora_fin: horario.hora_fin,
        capacidad_maxima: horario.capacidad_maxima,
        dias: horario.horarioDias.map(item => item.dia)
      }))
    })));
  } catch (error) {
    console.error('Error al obtener convocatorias abiertas:', error);
    return res.status(500).json({ message: 'Error al obtener convocatorias' });
  }
};

exports.getPostulaciones = async (req, res) => {
  try {
    const postulaciones = await prisma.inscripcion.findMany({
      where: { id_usuario: req.sessionUser.id_usuario },
      include: {
        periodo: true, horario: true,
        diasSeleccionados: { include: { dia: true } },
        propuestas: { include: { horario: true, dias: { include: { dia: true } } }, orderBy: { fecha_envio: 'desc' } }
      },
      orderBy: { id_inscripcion: 'desc' }
    });
    return res.json(postulaciones.map(item => ({
      ...item,
      acceso_gym: item.estado === 'aprobado' && isGymCurrent(item.periodo),
      estado_efectivo: isClosed(item.periodo) && ['pendiente', 'propuesta_enviada'].includes(item.estado)
        ? 'vencida' : item.estado
    })));
  } catch (error) {
    console.error('Error al obtener postulaciones:', error);
    return res.status(500).json({ message: 'Error al obtener postulaciones' });
  }
};

exports.postular = async (req, res) => {
  try {
    const idPeriodo = Number(req.body.id_periodo);
    const idHorario = Number(req.body.id_horario);
    const dias = [...new Set((Array.isArray(req.body.dias) ? req.body.dias : []).map(Number))];
    if (!Number.isInteger(idPeriodo) || !Number.isInteger(idHorario) || !dias.length || dias.some(id => !Number.isInteger(id))) {
      return res.status(400).json({ message: 'Selecciona convocatoria, horario y al menos un dia' });
    }
    const usuario = await prisma.usuario.findUnique({ where: { id_usuario: req.sessionUser.id_usuario }, select: { activo: true, id_rol: true } });
    if (!usuario?.activo || ![1, 2].includes(usuario.id_rol)) return res.status(403).json({ message: 'Cuenta no habilitada' });
    const constancia = await getUserConstancy(prisma, req.sessionUser.id_usuario);
    const inscripcion = await prisma.$transaction(async tx => {
      const periodo = await tx.periodo.findUnique({ where: { id_periodo: idPeriodo } });
      if (!periodo || !isEnrollmentOpen(periodo)) throw Object.assign(new Error('La convocatoria no acepta postulaciones'), { statusCode: 409 });
      const horario = await tx.horario.findUnique({
        where: { id_horario: idHorario }, include: { horarioDias: true }
      });
      if (!horario || horario.id_periodo !== idPeriodo) throw Object.assign(new Error('El horario no pertenece a esta convocatoria'), { statusCode: 400 });
      const allowedDays = new Set(horario.horarioDias.map(item => item.id_dia));
      if (dias.some(id => !allowedDays.has(id))) throw Object.assign(new Error('Los dias no pertenecen al horario'), { statusCode: 400 });
      const anteriores = await tx.inscripcion.findMany({ where: { id_usuario: req.sessionUser.id_usuario, id_periodo: idPeriodo } });
      if (anteriores.some(item => item.estado !== 'rechazado') || anteriores.length >= 2) {
        throw Object.assign(new Error('Ya tienes una solicitud vigente o agotaste los dos intentos'), { statusCode: 409 });
      }
      return tx.inscripcion.create({
        data: {
          id_usuario: req.sessionUser.id_usuario, id_periodo: idPeriodo, id_horario: idHorario,
          estado: 'pendiente', prioridad: priorityLabel(constancia.percentage),
          diasSeleccionados: { create: dias.map(id_dia => ({ id_dia })) }
        },
        include: { periodo: true, horario: true, diasSeleccionados: { include: { dia: true } } }
      });
    }, { isolationLevel: 'Serializable' });
    return res.status(201).json(inscripcion);
  } catch (error) {
    console.error('Error al postular:', error);
    return res.status(error.statusCode || (error.code === 'P2034' ? 409 : 500)).json({ message: error.statusCode ? error.message : 'Error al enviar solicitud' });
  }
};

exports.getAsistencias = async (req, res) => {
  try {
    const inscripciones = await prisma.inscripcion.findMany({
      where: { id_usuario: req.sessionUser.id_usuario, estado: 'aprobado' },
      include: { periodo: true, horario: true, diasSeleccionados: { include: { dia: true } }, asistencias: true },
      orderBy: { fecha_inscripcion: 'desc' }
    });
    const actual = inscripciones.find(item => isGymCurrent(item.periodo));
    if (!actual) return res.status(403).json({ message: 'No tienes una inscripcion vigente al gimnasio' });
    const dates = scheduledDates(actual, todayKey());
    const attendanceByDate = new Map(actual.asistencias.map(item => [todayKey(item.fecha), item.asistio]));
    return res.json({
      periodo: actual.periodo, horario: actual.horario,
      dias: actual.diasSeleccionados.map(item => item.dia),
      sesiones: dates.map(fecha => ({ fecha, estado: attendanceByDate.has(fecha) ? (attendanceByDate.get(fecha) ? 'presente' : 'ausente') : 'sin_registro' }))
    });
  } catch (error) {
    console.error('Error al obtener asistencias:', error);
    return res.status(500).json({ message: 'Error al obtener asistencias' });
  }
};

exports.getNotificaciones = async (req, res) => {
  try {
    const items = await prisma.notificacion.findMany({
      where: { id_usuario: req.sessionUser.id_usuario }, orderBy: { fecha_creacion: 'desc' }, take: 30
    });
    return res.json(items);
  } catch (error) {
    console.error('Error al obtener notificaciones:', error);
    return res.status(500).json({ message: 'Error al obtener notificaciones' });
  }
};

exports.readNotification = async (req, res) => {
  try {
    const result = await prisma.notificacion.updateMany({
      where: { id_notificacion: Number(req.params.id), id_usuario: req.sessionUser.id_usuario, fecha_lectura: null },
      data: { fecha_lectura: new Date() }
    });
    return result.count ? res.json({ ok: true }) : res.status(404).json({ message: 'Notificacion no encontrada' });
  } catch (error) {
    return res.status(500).json({ message: 'Error al actualizar notificacion' });
  }
};
