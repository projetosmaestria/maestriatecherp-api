const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const projuris = require('../../controllers/parametro/integracao_projuris');

/* Integração com o ProJuris: listas da integração (títulos com erro, diferenças) e busca nos cadastros do ProJuris.
   Configuração e "Sincronizar agora" ficam em /empresa/:id/integracao_projuris. */

router.get('/titulos_erro', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Títulos do ProJuris que a importação não conseguiu gravar, com o motivo (projuris_titulo_erro). Filtros: situacao (P pendentes, R resolvidos), empresa, busca; start/length. 433.107 ou 1014.01. Só empresas liberadas.' */
	projuris.titulosErro(req, res);
});
router.post('/titulos_erro/reprocessar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Tenta importar de novo os títulos escolhidos (ids, até 50). 433.107.' */
	projuris.reprocessarTitulos(req, res);
});
router.get('/diferencas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Diferenças da conferência SAX × ProJuris (projuris_diferenca): título ou parcela que sumiu, baixado lá e aberto aqui, valor e vencimento. Filtros: situacao (P a conferir, C confirmadas, R resolvidas), tipo, empresa. 433.107 ou 1014.01.' */
	projuris.diferencas(req, res);
});
router.put('/diferencas/confirmar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Confirma (marca como conferidas) as diferenças escolhidas: { ids, observacao }. Nada é alterado nem excluído nos títulos. 433.107.' */
	projuris.confirmarDiferencas(req, res);
});
router.get('/ativa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Se alguma empresa liberada ao usuário tem a integração com o ProJuris ligada: { ativa }. Os cadastros mostram o campo &quot;Código no ProJuris&quot; só quando ativa (como as abas ProJuris do desktop).' */
	projuris.ativa(req, res);
});
router.get('/cadastros/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Lista do ProJuris para os campos &quot;Código ProJuris&quot; dos cadastros: contas, planos, usuarios, unidades (nivel 1 centro de custo, 2 projeto, 3 atividade) e tipos_pagamento. Filtros: busca, empresa, start/length. Guardada por 10 minutos.' */
	projuris.cadastros(req, res);
});

module.exports = router;
