const prisma = require('../../prisma/client');
const { sendMail } = require('../lib/mailer');
const { isClosed } = require('../lib/periods');
const { validateSlot, httpError } = require('../services/capacity.service');
const { notifyUser } = require('../services/notification.service');

async function sendProposalEmail(usuario, horario, dias) {
  try {
    const frontend = process.env.FRONTEND_URL || 'http://localhost:3000';
    await sendMail({
      to: usuario.correo,
      subject: 'Propuesta de horario para el gimnasio',
      html: `<p>Hola ${usuario.nombre}, tienes una contrapropuesta de horario.</p>
        <p>${horario.hora_inicio}–${horario.hora_fin}; días: ${dias.join(', ')}.</p>
        <p><a href="${frontend}/convocatorias">Revísala en tu panel</a>.</p>`
    });
  } catch (error) {
    console.error('No se pudo enviar correo de contrapropuesta:', error);
  }
}

exports.enviarPropuesta = async (req, res) => {
  try {
    const idInscripcion = Number(req.body.id_inscripcion);
    const idHorario = Number(req.body.horarioId);
    const dias = Array.isArray(req.body.dias) ? req.body.dias.map(Number) : [];
    if (!Number.isInteger(idInscripcion) || !Number.isInteger(idHorario)) {
      return res.status(400).json({ message: 'Solicitud y horario requeridos' });
    }
    const result = await prisma.$transaction(async tx => {
      const inscripcion = await tx.inscripcion.findUnique({
        where: { id_inscripcion: idInscripcion }, include: { periodo: true, usuario: true }
      });
      if (!inscripcion) throw httpError('Solicitud no encontrada', 404);
      if (inscripcion.estado !== 'pendiente' || isClosed(inscripcion.periodo)) throw httpError('La solicitud ya no admite propuestas', 409);
      const slot = await validateSlot(tx, idHorario, inscripcion.id_periodo, dias);
      const propuesta = await tx.propuesta.create({
        data: {
          id_inscripcion: idInscripcion, id_horario: idHorario, id_usuario: inscripcion.id_usuario,
          estado: 'pendiente', dias: { create: slot.dias.map(id_dia => ({ id_dia })) }
        }
      });
      await tx.inscripcion.update({ where: { id_inscripcion: idInscripcion }, data: { estado: 'propuesta_enviada' } });
      await notifyUser(inscripcion.id_usuario, 'contrapropuesta', 'Nueva propuesta de horario',
        `Revisa la alternativa para ${inscripcion.periodo.nombre_periodo} y responde en tu panel.`, tx);
      const diasDB = await tx.dia.findMany({ where: { id_dia: { in: slot.dias } } });
      return { propuesta, usuario: inscripcion.usuario, horario: slot.horario, dias: diasDB.map(d => d.nombre) };
    }, { isolationLevel: 'Serializable' });
    await sendProposalEmail(result.usuario, result.horario, result.dias);
    return res.json({ message: 'Propuesta enviada correctamente', propuesta: result.propuesta });
  } catch (error) {
    console.error('Error al enviar propuesta:', error);
    return res.status(error.statusCode || (error.code === 'P2034' ? 409 : 500)).json({ message: error.statusCode ? error.message : 'Error enviando propuesta' });
  }
};

exports.obtenerPropuestaUsuario = async (req, res) => {
  try {
    const userId = Number(req.params.id_usuario);
    if (userId !== req.sessionUser.id_usuario && ![3, 4].includes(req.sessionUser.id_rol)) {
      return res.status(403).json({ message: 'Sin permiso' });
    }
    const propuesta = await prisma.propuesta.findFirst({
      where: { id_usuario: userId, estado: 'pendiente' },
      include: { horario: true, dias: { include: { dia: true } } }, orderBy: { fecha_envio: 'desc' }
    });
    return res.json(propuesta || null);
  } catch {
    return res.status(500).json({ message: 'Error obteniendo propuesta' });
  }
};

async function responder(req, res, aceptar) {
  try {
    const id = Number(req.body.id_propuesta);
    if (!Number.isInteger(id)) return res.status(400).json({ message: 'id_propuesta requerido' });
    await prisma.$transaction(async tx => {
      const propuesta = await tx.propuesta.findUnique({
        where: { id_propuesta: id },
        include: { dias: true, inscripcion: { include: { periodo: true } } }
      });
      if (!propuesta) throw httpError('Propuesta no encontrada', 404);
      if (propuesta.id_usuario !== req.sessionUser.id_usuario) throw httpError('Sin permiso', 403);
      if (propuesta.estado !== 'pendiente' || propuesta.inscripcion.estado !== 'propuesta_enviada') {
        throw httpError('La propuesta ya fue respondida', 409);
      }
      if (isClosed(propuesta.inscripcion.periodo)) throw httpError('La convocatoria ya termino', 409);
      const dias = propuesta.dias.map(item => item.id_dia);
      if (aceptar) await validateSlot(tx, propuesta.id_horario, propuesta.inscripcion.id_periodo, dias);
      await tx.propuesta.update({ where: { id_propuesta: id }, data: { estado: aceptar ? 'aceptada' : 'rechazada', fecha_respuesta: new Date() } });
      await tx.inscripcion.update({
        where: { id_inscripcion: propuesta.id_inscripcion },
        data: { estado: aceptar ? 'aprobado' : 'rechazado', fecha_decision: new Date(),
          ...(aceptar ? { id_horario: propuesta.id_horario,
            diasSeleccionados: { deleteMany: {}, create: dias.map(id_dia => ({ id_dia })) } } : {}) }
      });
      await notifyUser(propuesta.id_usuario, aceptar ? 'propuesta_aceptada' : 'propuesta_rechazada',
        aceptar ? 'Horario confirmado' : 'Propuesta rechazada',
        aceptar ? 'Tu horario alternativo fue confirmado.' : 'La propuesta fue rechazada. Puedes volver a postularte si hay plazo disponible.', tx);
    }, { isolationLevel: 'Serializable' });
    return res.json({ message: aceptar ? 'Horario confirmado' : 'Propuesta rechazada' });
  } catch (error) {
    console.error('Error al responder propuesta:', error);
    return res.status(error.statusCode || (error.code === 'P2034' ? 409 : 500)).json({ message: error.statusCode ? error.message : 'No se pudo responder' });
  }
}

exports.aceptarPropuesta = (req, res) => responder(req, res, true);
exports.rechazarPropuesta = (req, res) => responder(req, res, false);
