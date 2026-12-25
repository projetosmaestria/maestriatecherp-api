const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/geral/regra_imposto');

/* Simulação, vigência e aprovação das regras de imposto (docs/contador/01_decisoes.md, etapa 4). Impostos: services/geral/regra_alteracao/impostos.js. */

router.post('/:imposto/simular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Alterações das regras']
	   #swagger.description = `Recalcula até 50 notas recentes, ou CT-e recentes nas regras do CT-e (só os que o usuário pode ver), com as regras atuais e com a regra enviada, sem gravar nada. Corpo:
	   { codigo (vazio = regra nova), regra (mesmo corpo do POST/PUT da regra), filtros: { inicio, fim, transacao, filial } }. Devolve o documento (NF ou CTE), quantos mudam, os totais
	   por imposto antes e depois, a lista dos que mudam (sem_regra = impostos do CT-e que ficam sem regra) e o comprovante (campo simulacao ao gravar, obrigatório para o contador). Impostos: PIS_COFINS, CFOP, FCP, ISS, CONTRIB_PREV, ICMS, IPI_II, IBS_CBS,
	   CTE_ICMS e CTE_PIS_COFINS. Na regra de uma empresa, só os documentos dela. 404 se a regra é de empresa não liberada ao usuário. Exige a permissão
	   Nova (.02) ou Alterar (.03) da tela da regra.` */
	regra.simular(req, res);
});
router.get('/:imposto/alteracoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Alterações das regras']
	   #swagger.description = 'Alterações programadas ou aguardando aprovação e as últimas concluídas (?regra= só as de uma regra; só as de regras das empresas liberadas ao usuário), e se quem pede precisa simular ou de aprovação para salvar. Exige a permissão Consultar (.01) da tela da regra.' */
	regra.alteracoes(req, res);
});
router.post('/alteracao/:id/aprovar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Alterações das regras']
	   #swagger.description = 'Aprova a alteração: vale na hora se a data de início já chegou; senão, fica programada. Só supervisor.' */
	regra.aprovar(req, res);
});
router.post('/alteracao/:id/recusar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Alterações das regras']
	   #swagger.description = 'Recusa a alteração, com o motivo ({ motivo }). Continua valendo a regra atual. Só supervisor.' */
	regra.recusar(req, res);
});
router.post('/alteracao/:id/cancelar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Alterações das regras']
	   #swagger.description = 'Cancela a alteração programada ou aguardando aprovação. Quem programou ou um supervisor.' */
	regra.cancelar(req, res);
});

module.exports = router;
