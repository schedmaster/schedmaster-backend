const { createSession } = require('../lib/session');
const { isGymCurrent } = require('../lib/periods');

function buildLoginResponse(user) {
  const usuarioSeguro = { ...user };
  delete usuarioSeguro.contrasena;

  if (user.id_rol === 3 || user.id_rol === 4) {
    return {
      status: user.activo ? 'approved' : 'pending',
      usuario: usuarioSeguro,
      token: user.activo ? createSession(user) : null
    };
  }

  const inscripciones = [...(user.inscripciones || [])].sort((a, b) => new Date(b.fecha_inscripcion) - new Date(a.fecha_inscripcion));
  const ultimaInscripcion = inscripciones[0];
  const inscripcionVigente = inscripciones.find(inscripcion =>
    inscripcion.estado === 'aprobado' && isGymCurrent(inscripcion.horario?.periodo || inscripcion.periodo)
  );

  const estadoInscripcion = ultimaInscripcion ? ultimaInscripcion.estado : 'pendiente';

  const propuestaAprobada = ultimaInscripcion?.propuestas?.find(
    (propuesta) => propuesta.estado === 'aprobado'
  );

  return {
    status: user.activo ? 'approved' : 'pending',
    token: user.activo ? createSession(user) : null,
    usuario: {
      ...usuarioSeguro,
      estadoInscripcion,
      ultimaInscripcion,
      inscripcionVigente,
      propuestaAprobada
    }
  };
}

module.exports = {
  buildLoginResponse
};
