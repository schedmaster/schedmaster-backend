const crypto = require("node:crypto");
const fs = require("node:fs");
const prisma = require("../../prisma/client");
const { isGymCurrent, todayKey } = require('../lib/periods');
const { scheduledDates, normalizarDia } = require('../services/constancia.service');

// ==========================================
// 1. OBTENER ASISTENCIAS PARA ADMIN
// ==========================================
exports.getAsistenciasAdmin = async (req, res) => {
  try {
    const { fecha, id_horario, estado, id_carrera, id_periodo } = req.query; 
    let periodoIdParaFiltrar;

    if (id_periodo) {
      periodoIdParaFiltrar = Number(id_periodo);
    } else {
      const periodos = await prisma.periodo.findMany({ where: { estado: 'activo' } });
      const periodoActivo = periodos.find(periodo => isGymCurrent(periodo));
      if (!periodoActivo) return res.status(404).json({ message: "No hay convocatoria activa." });
      periodoIdParaFiltrar = periodoActivo.id_periodo;
    }

    let fechaFiltro = new Date(); 
    if (fecha) {
      const partes = fecha.split('-'); 
      fechaFiltro = new Date(partes[0], partes[1] - 1, partes[2]); 
    }

    const inicioDia = new Date(fechaFiltro);
    inicioDia.setHours(0, 0, 0, 0);
    const finDia = new Date(fechaFiltro);
    finDia.setHours(23, 59, 59, 999);

    const inscripciones = await prisma.inscripcion.findMany({
      where: {
        estado: 'aprobado',
        id_periodo: periodoIdParaFiltrar,
        id_horario: id_horario && id_horario !== 'Todos' ? Number(id_horario) : undefined,
        usuario: {
          id_carrera: id_carrera && id_carrera !== 'Todas' ? Number(id_carrera) : undefined,
        }
      },
      include: {
        usuario: { include: { carrera: true } },
        horario: true,
        diasSeleccionados: { include: { dia: true } },
        asistencias: { where: { fecha: { gte: inicioDia, lte: finDia } } }
      }
    });

    const DIAS_ES = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
    const diaSemanaFecha = DIAS_ES[fechaFiltro.getDay()];

    const data = inscripciones.map(ins => {
      const registro = ins.asistencias[0];
      let status = 'Pendiente';
      if (registro) status = registro.asistio ? 'Presente' : 'Ausente';
      const diasHorario = ins.diasSeleccionados?.map(d => d.dia?.nombre).filter(Boolean) ?? [];
      return {
        id_usuario: ins.id_usuario,
        id_inscripcion: ins.id_inscripcion,
        id_horario: ins.id_horario,
        usuario: `${ins.usuario.nombre} ${ins.usuario.apellido_paterno}`,
        correo: ins.usuario.correo,
        carrera: ins.usuario.carrera?.nombre_carrera || 'N/A',
        horario: `${ins.horario.hora_inicio} - ${ins.horario.hora_fin}`,
        estado: status,
        diasHorario,
      };
    }).filter(ins => {
      if (!ins.diasHorario || ins.diasHorario.length === 0) return true;
      return ins.diasHorario.map(normalizarDia).includes(normalizarDia(diaSemanaFecha));
    });

    res.json(estado && estado !== 'Todos' ? data.filter(d => d.estado.toLowerCase() === estado.toLowerCase()) : data);
  } catch (error) {
    console.error("❌ Error en getAsistenciasAdmin:", error);
    res.status(500).json({ message: "Error al obtener asistencias" });
  }
};

// ==========================================
// 2. REGISTRAR ASISTENCIA
// ==========================================
exports.registrarAsistencia = async (req, res) => {
  try {
    const { id_usuario, id_inscripcion, id_horario, asistio, fecha_registro } = req.body;
    const fechaKey = fecha_registro || todayKey();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaKey) || fechaKey > todayKey() || typeof asistio !== 'boolean') {
      return res.status(400).json({ message: 'Fecha o estado de asistencia invalido' });
    }
    const inscripcion = await prisma.inscripcion.findUnique({
      where: { id_inscripcion: Number(id_inscripcion) },
      include: { periodo: true, diasSeleccionados: { include: { dia: true } }, asistencias: true }
    });
    if (!inscripcion || inscripcion.estado !== 'aprobado' || inscripcion.id_usuario !== Number(id_usuario) ||
        inscripcion.id_horario !== Number(id_horario) || !scheduledDates(inscripcion, fechaKey).includes(fechaKey)) {
      return res.status(403).json({ message: 'El usuario no tiene acceso al gimnasio en esa fecha y horario' });
    }
    const asistenciaExistente = inscripcion.asistencias.find(item => todayKey(item.fecha) === fechaKey);
    const fecha = new Date(`${fechaKey}T18:00:00.000Z`);

    const resultado = asistenciaExistente
      ? await prisma.asistencia.update({
          where: { id_asistencia: asistenciaExistente.id_asistencia },
          data: { asistio, fecha }
        })
      : await prisma.asistencia.create({
          data: {
            id_usuario: Number(id_usuario),
            id_inscripcion: Number(id_inscripcion),
            id_horario: Number(id_horario),
            fecha,
            asistio,
            id_registrado_por: req.sessionUser.id_usuario
          }
        });

    res.json({ message: "Asistencia actualizada", asistencia: resultado });
  } catch (error) {
    console.error("❌ Error en registrarAsistencia:", error);
    res.status(500).json({ message: "Error al registrar" });
  }
};

// ==========================================
// 3. ARCHIVOS E HISTÓRICO
// ==========================================
exports.uploadAndHash = async (req, res) => {
  try {
    const file = req.file;
    const { fecha, id_usuario } = req.body;
    if (!file) return res.status(400).json({ message: "No se recibió archivo" });
    const buffer = fs.readFileSync(file.path);
    const hash = crypto.createHash("sha256").update(buffer).digest("hex");
    if (await prisma.asistenciaHistorico.findFirst({ where: { hash_archivo: hash } })) return res.status(400).json({ message: "El archivo ya existe" });

    await prisma.asistenciaHistorico.create({
      data: { nombre_archivo: file.originalname, ruta_archivo: `uploads/${file.filename}`, hash_archivo: hash, fecha_lista: new Date(fecha), id_usuario: Number.parseInt(id_usuario) }
    });
    res.json({ message: "Archivo procesado con éxito", hash });
  } catch (error) {
    console.error("Error al subir asistencia:", error);
    res.status(500).json({ message: "Error al subir" });
  }
};

exports.obtenerHistorico = async (req, res) => {
  try {
    const { q } = req.query;
    const where = q ? { OR: [{ nombre_archivo: { contains: String(q) } }, { id_historico: Number.parseInt(q) || undefined }] } : {};
    const historico = await prisma.asistenciaHistorico.findMany({ where, orderBy: { fecha_lista: "desc" } });
    res.json(historico);
  } catch (error) {
    console.error("Error al obtener historico:", error);
    res.status(500).json({ message: "Error al obtener histórico" });
  }
};

// ==========================================
// 4. REPORTES Y ESTADÍSTICAS
// ==========================================
exports.getReporteEstadisticas = async (req, res) => {
  try {
    const inscripciones = await prisma.inscripcion.findMany({
      where: { estado: 'aprobado' },
      include: { usuario: { include: { carrera: true } }, horario: true, asistencias: true }
    });
    const reporte = inscripciones.map((ins, index) => {
      const presentes = ins.asistencias.filter(a => a.asistio).length;
      const porcentaje = ins.asistencias.length > 0 ? Math.round((presentes / ins.asistencias.length) * 100) : 0;
      return {
        id: ins.id_inscripcion || index,
        matricula: ins.usuario.correo?.split('@')[0] || 'N/A',
        nombre: `${ins.usuario.nombre} ${ins.usuario.apellido_paterno} ${ins.usuario.apellido_materno}`.trim(),
        carrera: ins.usuario.carrera?.nombre_carrera || 'N/A',
        servicio: ins.horario.tipo_actividad || 'General',
        asistencia: `${porcentaje}%`,
        estado: 'Activo'
      };
    });
    res.json(reporte);
  } catch (error) {
    console.error("Error al generar reporte de estadisticas:", error);
    res.status(500).json({ message: "Error al generar el reporte" });
  }
};

exports.getDashboardStats = async (req, res) => {
  try {
    const ahora = new Date();
    const hoyInicio = new Date(); hoyInicio.setHours(0,0,0,0);
    const hoyFin = new Date(); hoyFin.setHours(23,59,59,999);

    const [pendientes, registrados, activos, asistencias, inscritosTotal, notificados, anuncios] = await Promise.all([
      prisma.inscripcion.count({ where: { estado: 'pendiente' } }),
      prisma.usuario.count({ where: { activo: true } }),
      prisma.periodo.count({ where: { estado: 'activo' } }),
      prisma.asistencia.count({ where: { fecha: { gte: hoyInicio, lte: hoyFin }, asistio: true } }),
      prisma.inscripcion.count({ where: { estado: 'aprobado' } }),
      prisma.propuesta.count(),
      prisma.anuncio.count({ where: { activo: true } })
    ]);

    const inscripcionesMes = new Array(12).fill(0);
    const interesadosMes = new Array(12).fill(0);
    const unAñoAtras = new Date(ahora.getFullYear() - 1, ahora.getMonth() + 1, 1);

    const historial = await prisma.inscripcion.findMany({
      where: { fecha_inscripcion: { gte: unAñoAtras } },
      select: { fecha_inscripcion: true, estado: true }
    });

    for (let i = 0; i < 12; i++) {
      const d = new Date(ahora.getFullYear(), ahora.getMonth() - (11 - i), 1);
      const enMes = historial.filter(h => h.fecha_inscripcion.getMonth() === d.getMonth() && h.fecha_inscripcion.getFullYear() === d.getFullYear());
      interesadosMes[i] = enMes.length;
      inscripcionesMes[i] = enMes.filter(h => h.estado === 'aprobado').length;
    }

    res.json({
      basicos: { inscripcionesPendientes: pendientes, usuariosRegistrados: registrados, asistenciasHoy: asistencias, serviciosActivos: activos },
      kpis: { interesados: historial.length, notificados, inscritos: inscritosTotal, asistencia: 85, anuncios },
      insights: { conversion: historial.length > 0 ? ((inscritosTotal / historial.length) * 100).toFixed(1) : "0.0" },
      tendencias: { inscripcionesMes, interesadosMes }
    });
  } catch (error) {
    console.error("❌ Error en Dashboard:", error);
    res.status(500).json({ message: "Error en estadísticas" });
  }
};
