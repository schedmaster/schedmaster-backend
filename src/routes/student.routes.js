const router = require('express').Router();
const controller = require('../controllers/student.controller');
const { requireSession, requireRoles } = require('../lib/session');

router.use(requireSession, requireRoles(1, 2));
router.get('/convocatorias', controller.getConvocatorias);
router.get('/postulaciones', controller.getPostulaciones);
router.post('/postulaciones', controller.postular);
router.get('/asistencias', controller.getAsistencias);
router.get('/notificaciones', controller.getNotificaciones);
router.put('/notificaciones/:id/leer', controller.readNotification);

module.exports = router;
