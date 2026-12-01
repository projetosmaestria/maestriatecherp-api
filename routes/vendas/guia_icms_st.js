const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const guia = require('../../controllers/vendas/guia_icms_st');

/* Venda e Faturamento > Vendas > Informações p/Guia Recolhimento ICMS-ST. Gerar pagamento: 115.02; excluir: 115.04. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Guia ICMS-ST']
	   #swagger.description = 'Empresas liberadas, situações da guia e se o usuário pode gerar (115.02) e excluir (115.04) o pagamento.' */
	guia.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Guia ICMS-ST']
	   #swagger.description = `Notas de compra (entrada) não canceladas das empresas liberadas: empresa, de/ate (emissão), fornecedor,
	   texto (nome, número, código ou chave), situacao (todas|sem_guia|com_valores|com_pagamento), ordem, offset, limit (-1 = até 5.000).` */
	guia.index(req, res);
});
router.get('/:nota', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Guia ICMS-ST']
	   #swagger.description = 'A nota de compra com os itens (ICMS-ST e alíquota da guia, origem, se pode alterar), os totais e os pagamentos gerados.' */
	guia.nota(req, res);
});
router.post('/:nota', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Guia ICMS-ST']
	   #swagger.description = `Grava a guia: { itens: [{ item, produto, valor, aliquota }], gerar_pagamento: true|false, pagamento: { empresa,
	   fornecedor, tipo_pagamento, plano, centro, lancamento, vencimento, competencia (MM/AAAA) } }. Só itens livres (sem título). Com
	   gerar_pagamento (115.02) cria o título GENRE+competência com o total dos itens livres.` */
	guia.gravar(req, res);
});
router.delete('/:nota/pagamentos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Guia ICMS-ST']
	   #swagger.description = 'Exclui os pagamentos da guia { titulos: [códigos] } (vazio = todos da nota) e zera os itens ligados. Exige 115.04.' */
	guia.excluirPagamentos(req, res);
});

module.exports = router;
