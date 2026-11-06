const express = require('express');
const verificarTokenApi = require('../../middlewares/verificar_token_api');
const filaEtiquetas = require('../../controllers/ppcp/fila_etiquetas');

const router = express.Router();

/* POST reserva e devolve as etiquetas pendentes do serviço de impressão (só token da aplicação, sem JWT) */
router.post('/pendentes', verificarTokenApi, (req, res) => filaEtiquetas.pendentes(req, res));

/* POST confirma a impressão das etiquetas entregues */
router.post('/confirmar', verificarTokenApi, (req, res) => filaEtiquetas.confirmar(req, res));

module.exports = router;
