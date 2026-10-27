const jwt = require('jsonwebtoken');
const prisma = require('../../prisma/client');

function sessionSecret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error('SESSION_SECRET debe tener al menos 32 caracteres');
  return value;
}

function createSession(usuario) {
  return jwt.sign({ role: usuario.id_rol }, sessionSecret(), {
    subject: String(usuario.id_usuario), expiresIn: '7d', issuer: 'schedmaster'
  });
}

async function requireSession(req, res, next) {
  try {
    const match = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
    if (!match) return res.status(401).json({ message: 'Inicia sesion para continuar' });
    const payload = jwt.verify(match[1], sessionSecret(), { issuer: 'schedmaster' });
    const idUsuario = Number(payload.sub);
    if (!Number.isInteger(idUsuario)) return res.status(401).json({ message: 'Sesion invalida' });
    const usuario = await prisma.usuario.findUnique({
      where: { id_usuario: idUsuario }, select: { id_usuario: true, id_rol: true, activo: true }
    });
    if (!usuario?.activo) return res.status(401).json({ message: 'Cuenta no habilitada' });
    req.sessionUser = { id_usuario: usuario.id_usuario, id_rol: usuario.id_rol };
    return next();
  } catch {
    return res.status(401).json({ message: 'Sesion invalida o expirada' });
  }
}

function requireRoles(...roles) {
  return (req, res, next) => roles.includes(req.sessionUser?.id_rol)
    ? next()
    : res.status(403).json({ message: 'No tienes permiso para esta accion' });
}

module.exports = { createSession, requireSession, requireRoles };
