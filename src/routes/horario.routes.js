const express = require('express');
const router = express.Router();
const horarioController = require('../controllers/horario.controller'); 
const { requireSession, requireRoles } = require('../lib/session');
const adminOnly = [requireSession, requireRoles(3, 4)];

// ==========================================
// RUTAS PARA LEER DATOS (GET)
// ==========================================
// Trae todos los horarios para llenar la tabla
router.get('/', horarioController.getHorarios);

// Trae los días específicos de un horario (¡LA RUTA QUE FALTABA!)
router.get('/:id/dias', horarioController.getDiasPorHorario);

// ==========================================
// RUTAS PARA MODIFICAR DATOS (POST, PUT, DELETE)
// ==========================================

// Crear un nuevo horario (POST)
router.post('/crear', adminOnly, horarioController.createHorario);

// Editar un horario existente (PUT)
router.put('/editar/:id', adminOnly, horarioController.updateHorario);

// Eliminar un horario de la base de datos (DELETE)
router.delete('/eliminar/:id', adminOnly, horarioController.deleteHorario);

module.exports = router;
