const crypto = require('node:crypto');
const prisma = require('../../prisma/client');
const { isGymCurrent, todayKey } = require('../lib/periods');
const { scheduledDates } = require('../services/constancia.service');
const { notifyUser } = require('../services/notification.service');
const {
  ANTICIPACION_MIN, TOLERANCIA_MIN,
  ventanaDeHoy, generarCodigo, construirSesiones, nombreParaOled
} = require('../services/asistenciaCodigo.service');

const httpError = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });

// ----------------------------------------------------------
// Helpers
// ----------------------------------------------------------
async function inscripcionVigente(idUsuario, client = prisma) {
  const inscripciones = await client.inscripcion.findMany({
    where: { id_usuario: idUsuario, estado: 'aprobado' },
    include: { periodo: true, horario: true, diasSeleccionados: { include: { dia: true } }, asistencias: true },
    orderBy: { fecha_inscripcion: 'desc' }
  });
  return inscripciones.find(item => isGymCurrent(item.periodo)) || null;
}

function codigoActivoDeHoy(idUsuario, hoy, now = new Date(), client = prisma) {
  return client.codigoAsistencia.findFirst({
    where: { id_usuario: idUsuario, fecha_sesion: hoy, usado_en: null, expira_en: { gt: now }, es_prueba: false },
    orderBy: { creado_en: 'desc' }
  });
}

// Código de 6 dígitos que no choque con ningún otro código activo (real o de prueba).
async function codigoLibre(now) {
  for (let intento = 0; intento < 15; intento += 1) {
    const candidato = generarCodigo();
    const choque = await prisma.codigoAsistencia.findFirst({
      where: { codigo: candidato, usado_en: null, expira_en: { gt: now } }, select: { id_codigo: true }
    });
    if (!choque) return candidato;
  }
  return null;
}

const pruebasHabilitadas = () => process.env.ASISTENCIA_PRUEBAS !== 'false';

function serializarCodigo(codigo) {
  return codigo ? { id_codigo: codigo.id_codigo, codigo: codigo.codigo, expira_en: codigo.expira_en } : null;
}

async function calcularEstado(idUsuario, now = new Date()) {
  const actual = await inscripcionVigente(idUsuario);
  if (!actual) throw httpError(403, 'No tienes una inscripción vigente al gimnasio');
  const hoy = todayKey(now);
  const tieneSesionHoy = scheduledDates(actual, hoy).includes(hoy);
  const yaRegistrada = actual.asistencias.some(item => item.asistio && todayKey(item.fecha) === hoy);
  const codigoActivo = tieneSesionHoy && !yaRegistrada ? await codigoActivoDeHoy(idUsuario, hoy, now) : null;
  const ventana = ventanaDeHoy({ tieneSesionHoy, yaRegistrada, codigoActivo, horaInicio: actual.horario.hora_inicio, now });
  const { sesiones, resumen } = construirSesiones(actual, hoy);
  return {
    actual,
    respuesta: {
      ahora: now.toISOString(),
      reglas: { anticipacion_min: ANTICIPACION_MIN, tolerancia_min: TOLERANCIA_MIN },
      periodo: { id_periodo: actual.periodo.id_periodo, nombre_periodo: actual.periodo.nombre_periodo, fecha_fin_periodo: actual.periodo.fecha_fin_periodo },
      horario: { id_horario: actual.horario.id_horario, hora_inicio: actual.horario.hora_inicio, hora_fin: actual.horario.hora_fin, tipo_actividad: actual.horario.tipo_actividad },
      dias: actual.diasSeleccionados.map(item => item.dia),
      hoy: { fecha: hoy, ...ventana, codigo: serializarCodigo(codigoActivo) },
      sesiones,
      resumen
    }
  };
}

// ----------------------------------------------------------
// Alumno — GET /api/alumno/asistencia
// ----------------------------------------------------------
exports.getEstado = async (req, res) => {
  try {
    const { respuesta } = await calcularEstado(req.sessionUser.id_usuario);
    return res.json(respuesta);
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    console.error('Error al obtener estado de asistencia:', error);
    return res.status(500).json({ message: 'Error al obtener tu asistencia' });
  }
};

// ----------------------------------------------------------
// Alumno — POST /api/alumno/asistencia/codigo
// Devuelve el código activo o genera uno nuevo (dura TOLERANCIA_MIN).
// ----------------------------------------------------------
exports.generarCodigo = async (req, res) => {
  try {
    const now = new Date();
    const idUsuario = req.sessionUser.id_usuario;
    const { actual, respuesta } = await calcularEstado(idUsuario, now);
    const { hoy } = respuesta;

    if (hoy.estado === 'codigo_activo') return res.json({ ...hoy.codigo, ahora: now.toISOString(), nuevo: false });
    if (hoy.estado === 'sin_sesion') return res.status(409).json({ message: 'Hoy no tienes sesión en el gimnasio' });
    if (hoy.estado === 'registrada') return res.status(409).json({ message: 'Ya registraste tu asistencia de hoy' });
    if (hoy.estado === 'pronto') return res.status(409).json({ message: `Podrás generar tu código a partir de las ${hoy.ventana_abre}` });
    if (hoy.estado === 'cerrada') return res.status(409).json({ message: `La tolerancia para registrar asistencia terminó a las ${hoy.ventana_cierra}` });

    const codigo = await codigoLibre(now);
    if (!codigo) return res.status(503).json({ message: 'No se pudo generar un código, intenta de nuevo' });

    const creado = await prisma.codigoAsistencia.create({
      data: {
        id_usuario: idUsuario,
        id_inscripcion: actual.id_inscripcion,
        id_horario: actual.id_horario,
        codigo,
        fecha_sesion: hoy.fecha,
        expira_en: new Date(now.getTime() + TOLERANCIA_MIN * 60 * 1000)
      }
    });
    return res.status(201).json({ ...serializarCodigo(creado), ahora: now.toISOString(), nuevo: true });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    console.error('Error al generar codigo de asistencia:', error);
    return res.status(500).json({ message: 'Error al generar tu código' });
  }
};

// ----------------------------------------------------------
// Alumno — GET /api/alumno/asistencia/codigo/:id  (polling ligero)
// ----------------------------------------------------------
exports.consultarCodigo = async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ message: 'Código inválido' });
    const codigo = await prisma.codigoAsistencia.findFirst({
      where: { id_codigo: id, id_usuario: req.sessionUser.id_usuario }
    });
    if (!codigo) return res.status(404).json({ message: 'Código no encontrado' });
    const now = new Date();
    const estado = codigo.usado_en ? 'usado' : codigo.expira_en <= now ? 'expirado' : 'pendiente';
    return res.json({ estado, usado_en: codigo.usado_en, expira_en: codigo.expira_en, ahora: now.toISOString() });
  } catch (error) {
    console.error('Error al consultar codigo de asistencia:', error);
    return res.status(500).json({ message: 'Error al consultar tu código' });
  }
};

// ==========================================================
// Pestaña "Pruebas" — códigos sin restricción de horario
// ----------------------------------------------------------
// Sirven para probar la ESP32 a cualquier hora. No requieren inscripción y
// NO se guardan en el historial, salvo que el alumno marque
// "guardar_historial" (y tenga una inscripción vigente).
// Se desactiva poniendo ASISTENCIA_PRUEBAS=false en Render.
// ==========================================================
function estadoCodigo(codigo, now) {
  return codigo.usado_en ? 'usado' : codigo.expira_en <= now ? 'expirado' : 'pendiente';
}

exports.getPruebas = async (req, res) => {
  try {
    const now = new Date();
    const idUsuario = req.sessionUser.id_usuario;
    const [actual, recientes] = await Promise.all([
      inscripcionVigente(idUsuario),
      prisma.codigoAsistencia.findMany({
        where: { id_usuario: idUsuario, es_prueba: true }, orderBy: { creado_en: 'desc' }, take: 6
      })
    ]);
    const activo = recientes.find(item => estadoCodigo(item, now) === 'pendiente') || null;
    return res.json({
      ahora: now.toISOString(),
      habilitado: pruebasHabilitadas(),
      tolerancia_min: TOLERANCIA_MIN,
      inscripcion_vigente: Boolean(actual),
      codigo: activo ? { ...serializarCodigo(activo), guardar_historial: activo.guardar_historial } : null,
      recientes: recientes.map(item => ({
        id_codigo: item.id_codigo, codigo: item.codigo, creado_en: item.creado_en,
        usado_en: item.usado_en, guardar_historial: item.guardar_historial, estado: estadoCodigo(item, now)
      }))
    });
  } catch (error) {
    console.error('Error al obtener pruebas de asistencia:', error);
    return res.status(500).json({ message: 'Error al cargar las pruebas' });
  }
};

exports.generarCodigoPrueba = async (req, res) => {
  try {
    if (!pruebasHabilitadas()) return res.status(403).json({ message: 'Las pruebas están desactivadas' });
    const now = new Date();
    const idUsuario = req.sessionUser.id_usuario;
    const guardarHistorial = req.body?.guardar_historial === true;
    const actual = guardarHistorial ? await inscripcionVigente(idUsuario) : null;
    if (guardarHistorial && !actual) {
      return res.status(409).json({ message: 'Para guardar en tu historial necesitas una inscripción vigente al gym' });
    }

    // Cada código de prueba nuevo reemplaza al anterior que siga activo.
    await prisma.codigoAsistencia.updateMany({
      where: { id_usuario: idUsuario, es_prueba: true, usado_en: null, expira_en: { gt: now } },
      data: { expira_en: now }
    });

    const codigo = await codigoLibre(now);
    if (!codigo) return res.status(503).json({ message: 'No se pudo generar un código, intenta de nuevo' });
    const creado = await prisma.codigoAsistencia.create({
      data: {
        id_usuario: idUsuario,
        id_inscripcion: actual?.id_inscripcion ?? null,
        id_horario: actual?.id_horario ?? null,
        codigo,
        fecha_sesion: todayKey(now),
        expira_en: new Date(now.getTime() + TOLERANCIA_MIN * 60 * 1000),
        es_prueba: true,
        guardar_historial: guardarHistorial
      }
    });
    return res.status(201).json({ ...serializarCodigo(creado), guardar_historial: guardarHistorial, ahora: now.toISOString() });
  } catch (error) {
    console.error('Error al generar codigo de prueba:', error);
    return res.status(500).json({ message: 'Error al generar el código de prueba' });
  }
};

// ==========================================================
// Dispositivo ESP32
// ==========================================================
function llaveValida(recibida) {
  const esperada = process.env.ESP32_DEVICE_KEY || '';
  if (esperada.length < 16 || typeof recibida !== 'string') return false;
  const a = crypto.createHash('sha256').update(recibida).digest();
  const b = crypto.createHash('sha256').update(esperada).digest();
  return crypto.timingSafeEqual(a, b);
}

// Límite simple en memoria: evita que alguien pruebe códigos al azar.
const intentos = new Map();
const LIMITE_POR_MINUTO = 30;
function excedeLimite(clave) {
  const ahora = Date.now();
  const registro = intentos.get(clave);
  if (!registro || ahora - registro.inicio > 60_000) {
    intentos.set(clave, { inicio: ahora, total: 1 });
    return false;
  }
  registro.total += 1;
  return registro.total > LIMITE_POR_MINUTO;
}

exports.requireDevice = (req, res, next) => {
  if (!process.env.ESP32_DEVICE_KEY || process.env.ESP32_DEVICE_KEY.length < 16) {
    return res.status(503).json({ ok: false, mensaje: 'Servidor sin llave' });
  }
  if (!llaveValida(req.get('x-device-key'))) return res.status(401).json({ ok: false, mensaje: 'Llave invalida' });
  if (excedeLimite(req.ip)) return res.status(429).json({ ok: false, mensaje: 'Espera un momento' });
  return next();
};

// GET /api/dispositivo/ping — la ESP32 comprueba conexión y mantiene despierto Render.
exports.ping = (_req, res) => {
  const hora = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  return res.json({ ok: true, hora });
};

// POST /api/dispositivo/asistencia  { codigo: "123456", dispositivo?: "esp32-gym" }
exports.registrarDesdeDispositivo = async (req, res) => {
  const codigo = String(req.body?.codigo || '').trim();
  const dispositivo = String(req.body?.dispositivo || 'esp32').slice(0, 60);
  if (!/^\d{6}$/.test(codigo)) return res.status(400).json({ ok: false, mensaje: 'Codigo de 6 digitos' });

  try {
    const now = new Date();
    const hoy = todayKey(now);
    const resultado = await prisma.$transaction(async tx => {
      const encontrado = await tx.codigoAsistencia.findFirst({
        where: { codigo, usado_en: null, expira_en: { gt: now }, fecha_sesion: hoy },
        include: { usuario: { select: { id_usuario: true, nombre: true, apellido_paterno: true } } },
        orderBy: { creado_en: 'desc' }
      });

      if (!encontrado) {
        const anterior = await tx.codigoAsistencia.findFirst({ where: { codigo }, orderBy: { creado_en: 'desc' } });
        if (anterior?.usado_en) throw httpError(409, 'Codigo ya usado');
        if (anterior) throw httpError(410, 'Codigo expirado');
        throw httpError(404, 'Codigo invalido');
      }

      // Se reclama el código de forma atómica: si dos lecturas llegan a la
      // vez, solo una lo marca como usado.
      const reclamado = await tx.codigoAsistencia.updateMany({
        where: { id_codigo: encontrado.id_codigo, usado_en: null },
        data: { usado_en: now, dispositivo }
      });
      if (reclamado.count === 0) throw httpError(409, 'Codigo ya usado');

      // Prueba que no se guarda: solo se marca como usado.
      if (encontrado.es_prueba && (!encontrado.guardar_historial || !encontrado.id_inscripcion)) return encontrado;

      const fecha = new Date(`${hoy}T18:00:00.000Z`); // misma convención que el registro manual del admin
      const existentes = await tx.asistencia.findMany({ where: { id_inscripcion: encontrado.id_inscripcion } });
      const deHoy = existentes.find(item => todayKey(item.fecha) === hoy);
      const asistencia = deHoy
        ? await tx.asistencia.update({ where: { id_asistencia: deHoy.id_asistencia }, data: { asistio: true } })
        : await tx.asistencia.create({
            data: {
              id_usuario: encontrado.id_usuario,
              id_inscripcion: encontrado.id_inscripcion,
              id_horario: encontrado.id_horario,
              fecha,
              asistio: true,
              id_registrado_por: encontrado.id_usuario
            }
          });

      await tx.codigoAsistencia.update({ where: { id_codigo: encontrado.id_codigo }, data: { id_asistencia: asistencia.id_asistencia } });
      if (!encontrado.es_prueba) {
        await notifyUser(encontrado.id_usuario, 'asistencia', 'Asistencia registrada',
          'Tu asistencia de hoy quedó registrada en el gimnasio. ¡Buen entrenamiento!', tx);
      }
      return encontrado;
    });

    return res.json({
      ok: true,
      mensaje: resultado.es_prueba ? 'Prueba exitosa' : 'Asistencia exitosa',
      prueba: resultado.es_prueba,
      nombre: nombreParaOled(resultado.usuario)
    });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ ok: false, mensaje: error.message });
    console.error('Error al registrar asistencia desde dispositivo:', error);
    return res.status(500).json({ ok: false, mensaje: 'Error del servidor' });
  }
};
