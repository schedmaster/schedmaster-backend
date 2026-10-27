// Run from the workspace root with TEST_DATABASE_URL pointing to an isolated localhost PostgreSQL database.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const database = new URL(process.env.TEST_DATABASE_URL || 'postgresql://invalid/');
if (!['localhost', '127.0.0.1'].includes(database.hostname) || !database.port) {
  throw new Error('TEST_DATABASE_URL debe apuntar a PostgreSQL local en un puerto explicito');
}
process.chdir(path.resolve(__dirname, '../..'));
process.env.DATABASE_URL = database.toString();
process.env.SESSION_SECRET = 'local-integration-test-secret-123456789012345';
process.env.DISABLE_LOGIN_2FA = '1';
process.env.DISABLE_MAILER = 'true';

const prisma = require('../prisma/client');
const { startServer, prisma: serverPrisma } = require('../server');
const { createSession } = require('../src/lib/session');
const { fourMonthEnd, todayKey } = require('../src/lib/periods');

const iso = date => date.toISOString().slice(0, 10);
const nextDay = key => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return iso(d); };
const previousDay = key => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return iso(d); };

async function json(base, route, options = {}, token) {
  const response = await fetch(`${base}${route}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers }
  });
  return { status: response.status, body: await response.json() };
}

async function login(base, correo, password) {
  const { body: keyInfo } = await json(base, '/api/auth/public-key');
  const aes = crypto.randomBytes(32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', aes, iv);
  const encryptedData = Buffer.concat([cipher.update(JSON.stringify({ correo, password })), cipher.final()]);
  const encryptedKey = crypto.publicEncrypt({
    key: keyInfo.publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256'
  }, aes);
  return json(base, '/api/auth/login', { method: 'POST', body: JSON.stringify({
    keyId: keyInfo.keyId, encryptedKey: encryptedKey.toString('base64'),
    iv: iv.toString('base64'), encryptedData: encryptedData.toString('base64')
  }) });
}

async function main() {
  let server;
  try {
    await prisma.rol.createMany({ data: [
      { id_rol: 1, nombre_rol: 'estudiante', descripcion: 'Estudiante' },
      { id_rol: 2, nombre_rol: 'docente', descripcion: 'Docente' },
      { id_rol: 3, nombre_rol: 'entrenador', descripcion: 'Entrenador' }
    ] });
    await prisma.dia.createMany({ data: [
      { id_dia: 1, nombre: 'Lunes' }, { id_dia: 2, nombre: 'Martes' },
      { id_dia: 3, nombre: 'Miércoles' }, { id_dia: 4, nombre: 'Jueves' }
    ] });
    const admin = await prisma.usuario.create({ data: {
      nombre: 'Admin', apellido_paterno: 'Prueba', apellido_materno: 'Local',
      correo: `admin-${Date.now()}@example.invalid`, contrasena: 'local-test', id_rol: 3, activo: true
    } });
    const today = todayKey();
    const [year, month] = today.split('-').map(Number);
    const currentStart = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
    const currentEnd = fourMonthEnd(currentStart);
    const futureStart = nextDay(currentEnd);
    const futureEnd = fourMonthEnd(futureStart);
    const old = await prisma.periodo.create({ data: {
      nombre_periodo: 'Histórico de prueba', fecha_inicio_inscripcion: new Date('2023-12-01'),
      fecha_fin_inscripcion: new Date('2023-12-31'), fecha_inicio_actividades: new Date('2024-01-01'),
      fecha_fin_periodo: new Date('2024-04-30'), estado: 'activo', id_entrenador: admin.id_usuario
    } });
    const current = await prisma.periodo.create({ data: {
      nombre_periodo: 'Vigente de prueba', fecha_inicio_inscripcion: new Date(previousDay(currentStart)),
      fecha_fin_inscripcion: new Date(previousDay(currentStart)), fecha_inicio_actividades: new Date(currentStart),
      fecha_fin_periodo: new Date(currentEnd), estado: 'activo', id_entrenador: admin.id_usuario
    } });
    const future = await prisma.periodo.create({ data: {
      nombre_periodo: 'Siguiente de prueba', fecha_inicio_inscripcion: new Date(`${today.slice(0, 8)}01`),
      fecha_fin_inscripcion: new Date(`${today.slice(0, 8)}28`), fecha_inicio_actividades: new Date(futureStart),
      fecha_fin_periodo: new Date(futureEnd), estado: 'activo', id_entrenador: admin.id_usuario
    } });
    const oldSlot = await prisma.horario.create({ data: { id_periodo: old.id_periodo, hora_inicio: '08:00', hora_fin: '09:00', capacidad_maxima: 10, horarioDias: { create: [{ id_dia: 1 }, { id_dia: 2 }] } } });
    const currentSlot = await prisma.horario.create({ data: { id_periodo: current.id_periodo, hora_inicio: '09:00', hora_fin: '10:00', capacidad_maxima: 10, horarioDias: { create: [{ id_dia: 1 }] } } });
    const requestedSlot = await prisma.horario.create({ data: { id_periodo: future.id_periodo, hora_inicio: '10:00', hora_fin: '11:00', capacidad_maxima: 1, horarioDias: { create: [{ id_dia: 1 }, { id_dia: 3 }] } } });
    const alternativeSlot = await prisma.horario.create({ data: { id_periodo: future.id_periodo, hora_inicio: '11:00', hora_fin: '12:00', capacidad_maxima: 10, horarioDias: { create: [{ id_dia: 2 }, { id_dia: 4 }] } } });
    server = startServer(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const correo = `gym-${Date.now()}@example.invalid`;
    const password = 'LocalTest9!';
    const registration = await json(base, '/api/auth/register', { method: 'POST', body: JSON.stringify({
      nombre: 'Alumno', apellido_paterno: 'Prueba', apellido_materno: 'Local',
      correo, password, id_rol: 1
    }) });
    assert.equal(registration.status, 201, JSON.stringify(registration.body));
    const userId = registration.body.usuario.id_usuario;
    const signedIn = await login(base, correo, password);
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    assert.equal(signedIn.body.status, 'approved');
    const userToken = signedIn.body.token;
    const adminToken = createSession(admin);
    assert.equal((await json(base, '/api/inscripciones/pendientes')).status, 401);
    assert.equal((await json(base, '/api/inscripciones/pendientes', {}, userToken)).status, 403);
    await prisma.inscripcion.create({ data: {
      id_usuario: userId, id_periodo: old.id_periodo, id_horario: oldSlot.id_horario,
      estado: 'aprobado', prioridad: 'normal', fecha_decision: new Date('2024-04-29T18:00:00Z'),
      diasSeleccionados: { create: [{ id_dia: 1 }, { id_dia: 2 }] },
      asistencias: { create: [{ id_usuario: userId, id_horario: oldSlot.id_horario,
        fecha: new Date('2024-04-29T18:00:00Z'), asistio: true, id_registrado_por: admin.id_usuario }] }
    } });
    await prisma.inscripcion.create({ data: {
      id_usuario: userId, id_periodo: current.id_periodo, id_horario: currentSlot.id_horario,
      estado: 'aprobado', prioridad: 'normal', fecha_decision: new Date(`${currentStart}T18:00:00Z`),
      diasSeleccionados: { create: [{ id_dia: 1 }] }
    } });
    const open = await json(base, '/api/alumno/convocatorias', {}, userToken);
    assert.equal(open.status, 200);
    assert.deepEqual(open.body.map(item => item.id_periodo), [future.id_periodo]);
    assert.equal((await json(base, '/api/alumno/asistencias', {}, userToken)).status, 200);
    const application = { id_periodo: future.id_periodo, id_horario: requestedSlot.id_horario, dias: [1, 3] };
    const first = await json(base, '/api/alumno/postulaciones', { method: 'POST', body: JSON.stringify(application) }, userToken);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal((await json(base, '/api/alumno/postulaciones', { method: 'POST', body: JSON.stringify(application) }, userToken)).status, 409);
    const adminList = await json(base, '/api/inscripciones/pendientes', {}, adminToken);
    assert.equal(adminList.status, 200);
    assert.equal(adminList.body.inscripciones[0].constancia.percentage, 50);
    const rejected = await json(base, '/api/inscripciones/rechazar', { method: 'PUT', body: JSON.stringify({ id_inscripcion: first.body.id_inscripcion }) }, adminToken);
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    assert.equal((await json(base, '/api/alumno/asistencias', {}, userToken)).status, 200);
    const second = await json(base, '/api/alumno/postulaciones', { method: 'POST', body: JSON.stringify(application) }, userToken);
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.equal((await json(base, '/api/alumno/postulaciones', { method: 'POST', body: JSON.stringify(application) }, userToken)).status, 409);
    const offer = await json(base, '/api/propuestas/propuesta-inscripcion', { method: 'POST', body: JSON.stringify({
      id_inscripcion: second.body.id_inscripcion, horarioId: alternativeSlot.id_horario, dias: [2, 4]
    }) }, adminToken);
    assert.equal(offer.status, 200, JSON.stringify(offer.body));
    const answer = await json(base, '/api/propuestas/aceptar', { method: 'POST', body: JSON.stringify({ id_propuesta: offer.body.propuesta.id_propuesta }) }, userToken);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const confirmed = await prisma.inscripcion.findUnique({ where: { id_inscripcion: second.body.id_inscripcion }, include: { diasSeleccionados: true } });
    assert.equal(confirmed.estado, 'aprobado');
    assert.equal(confirmed.id_horario, alternativeSlot.id_horario);
    assert.deepEqual(confirmed.diasSeleccionados.map(item => item.id_dia).sort(), [2, 4]);
    const notifications = await json(base, '/api/alumno/notificaciones', {}, userToken);
    assert.equal(notifications.status, 200);
    assert.ok(notifications.body.length >= 3);
    const docenteEmail = `docente-${Date.now()}@example.invalid`;
    assert.equal((await json(base, '/api/auth/register', { method: 'POST', body: JSON.stringify({
      nombre: 'Docente', apellido_paterno: 'Prueba', apellido_materno: 'Local',
      correo: docenteEmail, password, id_rol: 2
    }) })).status, 201);
    const docenteToken = (await login(base, docenteEmail, password)).body.token;
    const docenteId = (await prisma.usuario.findUnique({ where: { correo: docenteEmail } })).id_usuario;
    const routine = await json(base, '/api/rutinas', { method: 'POST', body: JSON.stringify({
      id_usuario: docenteId, nombre: 'Rutina local', ejercicios: [{ nombre_ejercicio: 'Sentadilla', series: 3 }]
    }) }, userToken);
    assert.equal(routine.status, 201, JSON.stringify(routine.body));
    assert.equal(routine.body.id_usuario, userId);
    assert.equal((await json(base, `/api/rutinas/${routine.body.id_rutina}`, { method: 'DELETE' }, docenteToken)).status, 404);
    assert.equal((await json(base, `/api/rutinas/usuario/${userId}`, {}, docenteToken)).status, 403);
    assert.equal((await json(base, '/api/anuncios', {}, userToken)).status, 200);
    assert.equal((await json(base, '/api/anuncios', {}, undefined)).status, 401);
    assert.equal((await json(base, '/api/anuncios', { method: 'POST', body: JSON.stringify({ titulo: 'No autorizado' }) }, userToken)).status, 403);
    const docenteRequest = await json(base, '/api/alumno/postulaciones', { method: 'POST', body: JSON.stringify(application) }, docenteToken);
    assert.equal(docenteRequest.status, 201);
    assert.equal((await json(base, '/api/inscripciones/aceptar', { method: 'PUT', body: JSON.stringify({ id_inscripcion: docenteRequest.body.id_inscripcion }) }, adminToken)).status, 200);
    assert.equal((await json(base, '/api/alumno/asistencias', {}, docenteToken)).status, 403);
    const thirdEmail = `tercero-${Date.now()}@example.invalid`;
    const thirdRegister = await json(base, '/api/auth/register', { method: 'POST', body: JSON.stringify({
      nombre: 'Tercero', apellido_paterno: 'Prueba', apellido_materno: 'Local',
      correo: thirdEmail, password, id_rol: 1
    }) });
    assert.equal(thirdRegister.status, 201);
    const thirdToken = (await login(base, thirdEmail, password)).body.token;
    await prisma.inscripcion.create({ data: {
      id_usuario: thirdRegister.body.usuario.id_usuario, id_periodo: old.id_periodo,
      id_horario: oldSlot.id_horario, estado: 'pendiente', prioridad: 'sin_historial',
      diasSeleccionados: { create: [{ id_dia: 1 }] }
    } });
    const oldApplications = await json(base, '/api/alumno/postulaciones', {}, thirdToken);
    assert.equal(oldApplications.body.find(item => item.id_periodo === old.id_periodo).estado_efectivo, 'vencida');
    const fullRequest = await json(base, '/api/alumno/postulaciones', { method: 'POST', body: JSON.stringify(application) }, thirdToken);
    assert.equal(fullRequest.status, 201);
    assert.equal((await json(base, '/api/inscripciones/aceptar', { method: 'PUT', body: JSON.stringify({ id_inscripcion: fullRequest.body.id_inscripcion }) }, adminToken)).status, 409);
    const thirdOffer = await json(base, '/api/propuestas/propuesta-inscripcion', { method: 'POST', body: JSON.stringify({
      id_inscripcion: fullRequest.body.id_inscripcion, horarioId: alternativeSlot.id_horario, dias: [2]
    }) }, adminToken);
    assert.equal(thirdOffer.status, 200);
    assert.equal((await json(base, '/api/propuestas/rechazar', { method: 'POST', body: JSON.stringify({ id_propuesta: thirdOffer.body.propuesta.id_propuesta }) }, thirdToken)).status, 200);
    assert.ok(await prisma.usuario.findUnique({ where: { id_usuario: thirdRegister.body.usuario.id_usuario } }));
    assert.equal((await json(base, '/api/alumno/postulaciones', { method: 'POST', body: JSON.stringify({
      id_periodo: future.id_periodo, id_horario: alternativeSlot.id_horario, dias: [2]
    }) }, thirdToken)).status, 201);
    await prisma.usuario.update({ where: { id_usuario: thirdRegister.body.usuario.id_usuario }, data: { activo: false } });
    assert.equal((await json(base, '/api/alumno/notificaciones', {}, thirdToken)).status, 401);
    assert.equal((await json(base, '/api/auth/register', { method: 'POST', body: JSON.stringify({
      nombre: 'Otro', apellido_paterno: 'Usuario', apellido_materno: 'Local',
      correo: thirdEmail, password, id_rol: 1
    }) })).status, 409);
    console.log('Integración local: registro, login, solape, prioridad, dos intentos, cupos, propuestas, permisos, rutinas y notificaciones OK');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await Promise.all([prisma.$disconnect(), serverPrisma.$disconnect()]);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
