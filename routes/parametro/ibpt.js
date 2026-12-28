var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ibpt = require("../../controllers/parametro/ibpt");

/* Parâmetros e Configurações > Tabela IBPT */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Percentuais aproximados dos tributos por NCM, NBS e serviço (tabela do IBPT, Lei 12.741). Exige 1072.01 (403). Aceita texto (código com ou sem pontos, ou descrição), tipo (0 = NCM, 1 = NBS, 2 = serviço), avancado (JSON), colunas=a,b, ordem, offset, limit e somente_total=1.' */
	ibpt.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Catálogo do filtro avançado da Tabela IBPT. Exige 1072.01.' */
	ibpt.filtros(req, res);
});
router.get('/situacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Tabela que está valendo: quantidade de itens por tipo, UF, versão, vigência e quem importou. situacao: VIGENTE, A_VENCER (até 15 dias), FUTURA, VENCIDA, SEM_VIGENCIA, SEM_REGISTRO (nunca importada pelo SAX Web, ou trocada depois pelo SAX desktop: trocada_fora = true) ou VAZIA. Exige 1072.01.' */
	ibpt.situacao(req, res);
});
router.get('/importacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'As 20 últimas importações da Tabela IBPT feitas no SAX Web. Exige 1072.01.' */
	ibpt.importacoes(req, res);
});
router.post('/conferir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Confere o arquivo sem gravar: UF, versão e vigência lidas, itens por tipo, comparação com a tabela atual (incluídos, alterados, iguais e retirados) e avisos. Aceita o CSV por UF do IBPT ou XLS/XLSX com as 8 colunas do SAX desktop. Exige 1072.02; 422 com linhas (os problemas de cada linha).'
	   #swagger.parameters['body'] = { in: 'body', schema: { nome: 'TabelaIBPTaxSC26.2.A.csv', conteudo: 'arquivo em base64', uf: 'SC', vigencia_inicio: '2026-12-01', vigencia_fim: '2027-01-31' } } */
	ibpt.conferir(req, res);
});
router.post('/importar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Troca a tabela inteira pelo arquivo, numa transação só (se falhar, a anterior continua). uf e vigencia_fim são obrigatórias quando o arquivo não as traz; as do arquivo têm preferência. Exige 1072.02; 409 com codigo = reducao quando o arquivo tem menos de 80% dos itens atuais de um tipo (envie confirmar_reducao = S para trocar assim mesmo); 422 com os problemas.'
	   #swagger.parameters['body'] = { in: 'body', schema: { nome: 'TabelaIBPTaxSC26.2.A.csv', conteudo: 'arquivo em base64', uf: 'SC', vigencia_inicio: '2026-12-01', vigencia_fim: '2027-01-31', confirmar_reducao: 'N' } } */
	ibpt.importar(req, res);
});

module.exports = router;
