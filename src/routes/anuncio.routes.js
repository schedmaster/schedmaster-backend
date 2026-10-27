console.log("🔥 RUTAS DE ANUNCIO CARGADAS");

const express = require('express');
const router = express.Router();

const anuncioController = require('../controllers/anuncio.controller');
const upload = require('../middlewares/upload');
const { requireSession, requireRoles } = require('../lib/session');
const adminOnly = [requireSession, requireRoles(3, 4)];

// GET
router.get('/', requireSession, anuncioController.obtenerAnuncios);

// POST
router.post('/', adminOnly, upload.single('imagen'), anuncioController.crearAnuncio);

// 🔥 PRUEBA PRIMERO
router.delete('/test', adminOnly, (req, res) => res.send('DELETE funciona'));

// DELETE REAL
router.delete('/:id', adminOnly, anuncioController.eliminarAnuncio);

router.put('/:id', adminOnly, upload.single('imagen'), anuncioController.actualizarAnuncio);

module.exports = router;
