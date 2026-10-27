// Archivo: src/routes/inscripcion.routes.js
const express = require('express');
const router = express.Router();
const inscripcionController = require('../controllers/inscripcion.controller');
const { requireSession, requireRoles } = require('../lib/session');
router.use(requireSession, requireRoles(3, 4));

// Rutas para /api/inscripciones/...
router.get('/pendientes', inscripcionController.obtenerPendientes);
router.put('/aceptar', inscripcionController.aceptarInscripcion);
router.put('/rechazar', inscripcionController.rechazarInscripcion);

module.exports = router;
