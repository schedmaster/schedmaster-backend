const prisma = require('../../prisma/client');

async function notifyUser(id_usuario, tipo, titulo, mensaje, client = prisma) {
  return client.notificacion.create({ data: { id_usuario, tipo, titulo, mensaje } });
}

module.exports = { notifyUser };
