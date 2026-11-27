const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const parametros = require('../../controllers/vendas/parametros_gestao_vendas');

/* Venda e Faturamento > Gestão de Vendas > Parâmetros (permissão 709.01 - Parâmetros > Acessar). */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gestão de Vendas']
	   #swagger.description = 'Parâmetros da Gestão de Vendas (principal.parametros_gestaovendas): qtde_minima_etiquetas e registrar_contato_venda (S/N); sem linha gravada, os padrões (0 e N). Exige 709.01.' */
	parametros.ler(req, res);
});
router.put('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gestão de Vendas']
	   #swagger.description = 'Grava os parâmetros: qtde_minima_etiquetas (inteiro de 0 a 9999) e registrar_contato_venda (S/N). Cria a linha quando ainda não existe. Exige 709.01.' */
	parametros.gravar(req, res);
});

module.exports = router;
