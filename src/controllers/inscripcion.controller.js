const prisma = require('../../prisma/client');
const { sendInscripcionDecisionEmail } = require('../lib/mailer');
const { isClosed } = require('../lib/periods');
const { getUserConstancy, priorityLabel } = require('../services/constancia.service');
const { validateSlot, httpError } = require('../services/capacity.service');
const { notifyUser } = require('../services/notification.service');

async function sendDecisionEmail(inscripcion, status) {
  try {
    await sendInscripcionDecisionEmail({
      to: inscripcion.usuario.correo,
      name: `${inscripcion.usuario.nombre} ${inscripcion.usuario.apellido_paterno}`,
      status,
      horario: inscripcion.horario,
      diasSeleccionados: inscripcion.diasSeleccionados
    });
  } catch (error) {
    console.error('No se pudo enviar correo de decision:', error);
  }
}

exports.obtenerPendientes = async (_req, res) => {
  try {
    const inscripciones = await prisma.inscripcion.findMany({
      where: { estado: 'pendiente' },
      include: {
        usuario: { select: { id_usuario: true, nombre: true, apellido_paterno: true, apellido_materno: true, correo: true, id_rol: true } },
        periodo: true, horario: true, diasSeleccionados: { include: { dia: true } }
      }
    });
    const vigentes = inscripciones.filter(item => !isClosed(item.periodo));
    const scores = new Map();
    for (const idUsuario of new Set(vigentes.map(item => item.id_usuario))) {
      scores.set(idUsuario, await getUserConstancy(prisma, idUsuario));
    }
    const datos = vigentes.map(item => ({
      ...item,
      constancia: scores.get(item.id_usuario),
      prioridad: priorityLabel(scores.get(item.id_usuario).percentage)
    })).sort((a, b) => (b.constancia.percentage ?? -1) - (a.constancia.percentage ?? -1) ||
      new Date(a.fecha_inscripcion) - new Date(b.fecha_inscripcion));
    const horarios = await prisma.horario.findMany({
      where: { id_periodo: { in: [...new Set(vigentes.map(item => item.id_periodo))] } },
      include: {
        horarioDias: { include: { dia: true } },
        inscripciones: { where: { estado: 'aprobado' }, include: { diasSeleccionados: true } }
      }
    });
    const grafica = horarios.flatMap(horario => horario.horarioDias.map(item => {
      const ocupados = horario.inscripciones.filter(ins => ins.diasSeleccionados.some(d => d.id_dia === item.id_dia)).length;
      return { id_horario: horario.id_horario, hora: horario.hora_inicio, dia: item.dia.nombre,
        ocupados, capacidad: horario.capacidad_maxima, disponibles: horario.capacidad_maxima - ocupados };
    }));
    return res.json({ inscripciones: datos, grafica });
  } catch (error) {
    console.error('Error al obtener pendientes:', error);
    return res.status(500).json({ message: 'Error al obtener solicitudes' });
  }
};

async function decide(req, res, decision) {
  try {
    const id = Number(req.body.id_inscripcion);
    if (!Number.isInteger(id)) return res.status(400).json({ message: 'id_inscripcion requerido' });
    const inscripcion = await prisma.$transaction(async tx => {
      const item = await tx.inscripcion.findUnique({
        where: { id_inscripcion: id }, include: { periodo: true, diasSeleccionados: true }
      });
      if (!item) throw httpError('Solicitud no encontrada', 404);
      if (item.estado !== 'pendiente') throw httpError('La solicitud ya fue procesada', 409);
      if (isClosed(item.periodo)) throw httpError('La convocatoria ya termino', 409);
      if (decision === 'aprobado') {
        await validateSlot(tx, item.id_horario, item.id_periodo, item.diasSeleccionados.map(d => d.id_dia));
      }
      const updated = await tx.inscripcion.update({
        where: { id_inscripcion: id },
        data: { estado: decision, fecha_decision: new Date(), id_aprobador: req.sessionUser.id_usuario },
        include: { usuario: true, horario: true, diasSeleccionados: { include: { dia: true } } }
      });
      await notifyUser(updated.id_usuario, `solicitud_${decision}`,
        decision === 'aprobado' ? 'Solicitud aceptada' : 'Solicitud rechazada',
        decision === 'aprobado'
          ? `Tu horario para ${item.periodo.nombre_periodo} quedo confirmado.`
          : `Tu solicitud para ${item.periodo.nombre_periodo} fue rechazada.`, tx);
      return updated;
    }, { isolationLevel: 'Serializable' });
    await sendDecisionEmail(inscripcion, decision);
    return res.json({ message: `Solicitud ${decision} correctamente` });
  } catch (error) {
    console.error('Error al decidir solicitud:', error);
    return res.status(error.statusCode || (error.code === 'P2034' ? 409 : 500)).json({ message: error.statusCode ? error.message : 'No se pudo procesar la solicitud' });
  }
}

exports.aceptarInscripcion = (req, res) => decide(req, res, 'aprobado');
exports.rechazarInscripcion = (req, res) => decide(req, res, 'rechazado');
