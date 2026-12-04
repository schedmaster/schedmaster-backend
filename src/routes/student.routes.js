const router = require('express').Router();
const controller = require('../controllers/student.controller');
const asistencia = require('../controllers/asistenciaCodigo.controller');
const { requireSession, requireRoles } = require('../lib/session');

router.use(requireSession, requireRoles(1, 2));
router.get('/convocatorias', controller.getConvocatorias);
router.get('/postulaciones', controller.getPostulaciones);
router.post('/postulaciones', controller.postular);
router.get('/asistencias', controller.getAsistencias);
router.get('/notificaciones', controller.getNotificaciones);

// Asistencia con código (ESP32)
router.get('/asistencia', asistencia.getEstado);
router.post('/asistencia/codigo', asistencia.generarCodigo);
router.get('/asistencia/codigo/:id', asistencia.consultarCodigo);
router.get('/asistencia/prueba', asistencia.getPruebas);
router.post('/asistencia/prueba/codigo', asistencia.generarCodigoPrueba);
router.put('/notificaciones/:id/leer', controller.readNotification);

module.exports = router;
