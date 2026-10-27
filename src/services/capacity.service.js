function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

async function validateSlot(client, idHorario, idPeriodo, diasIds) {
  const horario = await client.horario.findUnique({
    where: { id_horario: Number(idHorario) }, include: { horarioDias: true }
  });
  if (!horario || horario.id_periodo !== idPeriodo) throw httpError('Horario no valido para la convocatoria');
  const uniqueDays = [...new Set(diasIds.map(Number))];
  if (!uniqueDays.length || uniqueDays.some(id => !Number.isInteger(id) || !horario.horarioDias.some(item => item.id_dia === id))) {
    throw httpError('Selecciona dias validos del horario');
  }
  for (const idDia of uniqueDays) {
    const ocupados = await client.inscripcionDia.count({
      where: { id_dia: idDia, inscripcion: { id_horario: horario.id_horario, id_periodo: idPeriodo, estado: 'aprobado' } }
    });
    if (ocupados >= horario.capacidad_maxima) throw httpError('No hay cupo en uno o mas dias seleccionados', 409);
  }
  return { horario, dias: uniqueDays };
}

module.exports = { validateSlot, httpError };
