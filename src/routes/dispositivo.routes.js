const router = require('express').Router();
const asistencia = require('../controllers/asistenciaCodigo.controller');

// Rutas para la ESP32 del gimnasio. Se autentican con el header
// X-Device-Key (variable ESP32_DEVICE_KEY en Render), no con sesión de usuario.
router.use(asistencia.requireDevice);
router.get('/ping', asistencia.ping);
router.post('/asistencia', asistencia.registrarDesdeDispositivo);

module.exports = router;
