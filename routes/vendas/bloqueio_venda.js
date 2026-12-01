const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const bloqueio = require('../../controllers/vendas/bloqueio_venda');

/* Venda e Faturamento > Cadastros > Parâmetros de bloqueio de vendas (permissão 362). */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Parâmetros de bloqueio de vendas']
	   #swagger.description = `Parâmetros de bloqueio de vendas (principal.bloq_venda): { campos: { chave: valor }, momentos: { etapa: { mensagem, bloqueio } },
	   gravado, bloqueio_grupo (parametros.BLOQUEAR_GRUPO), indisponiveis (campos que o banco não tem), grupos e etapas (rótulos) }. Exige 362.01.` */
	bloqueio.read(req, res);
});
router.put('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Parâmetros de bloqueio de vendas']
	   #swagger.description = 'Grava os parâmetros ({ campos, momentos }, o formato do GET). O bloqueio numa etapa liga a mensagem. Inclui a linha quando o banco ainda não tem. Exige 362.01.' */
	bloqueio.update(req, res);
});

module.exports = router;
