const express = require('express');
const router = express.Router();
const propuestaController = require('../controllers/propuestaInscripcion.controller');
const { requireSession, requireRoles } = require('../lib/session');
router.use(requireSession);

// 1. Enviar propuesta (Admin -> Alumno)
router.post('/propuesta-inscripcion', requireRoles(3, 4), propuestaController.enviarPropuesta);

// 2. Obtener propuesta pendiente del alumno
router.get('/usuario/:id_usuario', propuestaController.obtenerPropuestaUsuario);

// 3. Aceptar propuesta (Alumno -> Sistema)
router.post('/aceptar', requireRoles(1, 2), propuestaController.aceptarPropuesta);

// 4. Rechazar propuesta (Alumno -> Sistema)
router.post('/rechazar', requireRoles(1, 2), propuestaController.rechazarPropuesta);

module.exports = router;
