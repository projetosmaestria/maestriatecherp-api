const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const gnre = require('../../controllers/fiscal/gnre');

/* Transmissão da GNRE em lote e parâmetros da empresa (aba Guia GNRE). As guias de cada nota ficam em gnre_faturamento.js. */

router.get('/lote', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - GNRE']
	   #swagger.description = 'Confere as guias GNRE para a transmissão em lote, sem enviar nem gravar: uma linha por guia, com a ação possível (transmitir, consultar ou nenhuma), os motivos e o que será completado com o padrão da UF. Com `notas`, confere as notas informadas (até 200), inclusive as sem guia; sem ele, as notas dos filtros da listagem de faturamentos que têm guia por autorizar (as 200 mais recentes). Exige 710.01.'
	   #swagger.parameters['notas'] = { in: 'query', type: 'string', description: 'Códigos dos faturamentos separados por vírgula' }
	   #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Filtros da listagem de faturamentos: texto, ent_sai, filial, serie, situacao_nfe, data_inicial, data_final e avancado' } */
	gnre.conferirLote(req, res);
});
router.get('/lote/divergencias', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - GNRE']
	   #swagger.description = 'Relação de divergências do lote: guias que não podem ser transmitidas, rejeitadas pelo portal e notas sem guia, com os motivos. Mesmos parâmetros de GET /gnre/lote. Exige 710.02.'
	   #swagger.parameters['notas'] = { in: 'query', type: 'string', description: 'Códigos dos faturamentos separados por vírgula' } */
	gnre.divergenciasLote(req, res);
});
router.post('/lote/:id/:guia/transmitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - GNRE']
	   #swagger.description = 'Transmite uma guia do lote ao Portal GNRE. Receita, documento e produto vazios são gravados com o padrão da UF, quando ele é do mesmo imposto. A guia enviada sem resposta não é reenviada por aqui. O resultado sai na consulta, cerca de 30 segundos depois. Exige 710.01.' */
	gnre.transmitirLote(req, res);
});
router.post('/lote/:id/:guia/consultar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - GNRE']
	   #swagger.description = 'Busca no Portal GNRE o resultado de uma guia do lote e grava a situação. Exige 710.01.' */
	gnre.consultarLote(req, res);
});
router.get('/oferta', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - GNRE']
	   #swagger.description = 'Das notas recém-faturadas, as que devem gerar a guia GNRE (transação que calcula a guia e valor de imposto) e ainda não têm. Exige 033.34.'
	   #swagger.parameters['notas'] = { in: 'query', required: true, type: 'string', description: 'Códigos dos faturamentos separados por vírgula' } */
	gnre.oferta(req, res);
});

router.get('/parametros/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - GNRE']
	   #swagger.description = 'Parâmetros da GNRE da empresa: ambiente, último lote transmitido e padrões por UF de destino, com as opções dos cadastros GNRE. Exige 315.03.' */
	gnre.parametros(req, res);
});
router.put('/parametros/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - GNRE']
	   #swagger.description = 'Grava o ambiente, o último lote e a lista completa de padrões por UF (uma linha por UF; a UF que não vier é retirada). Exige 315.03.'
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { ambiente: 'HOMOLOGACAO', ultimo_lote: 0, padroes: [{ uf: 'PR', tipo_imposto: 'ICMS', receita: 1, documento: 1, produto: 1, detalhamento: 1, transmitir_ie: 'N' }] } } */
	gnre.gravarParametros(req, res);
});

module.exports = router;
