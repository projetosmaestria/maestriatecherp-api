const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const pagamentos = require('../../controllers/fiscal/pagamento_cbs');

/*
 * Pagamentos de CBS (Apuração Assistida da Receita): pagamentos e recolhimentos que a Receita informa, ligados ao DARF e
 * ao título do SAX. Permissão 1063; a credencial é a dos créditos (1052.06). Rotas fixas antes de /:id.
 */

router.get('/nota/:chave', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Pagamentos e recolhimentos informados pela Receita com a chave de acesso da nota (prévias de Débitos e de Créditos de CBS): id, origem, número do DARF, arrecadação, principal, total e situação. Exige 1060.01, 1052.01 ou 1063.01. Lista vazia quando o script dos pagamentos ainda não foi aplicado.' */
	pagamentos.porChave(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos da tela de pagamentos. Exige 1063.01.' */
	pagamentos.filtros(req, res);
});
router.get('/estado', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Empresas liberadas e, por raiz de CNPJ e por API (PAGAMENTOS e RECOLHIMENTOS), a última busca concluída, a busca em andamento, a última falha, as buscas usadas hoje (4 por dia em cada API) e se a espera passou de 8 dias. Exige 1063.01.' */
	pagamentos.estado(req, res);
});
router.get('/buscas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Histórico das buscas de pagamentos e recolhimentos na Receita (limit até 200). Exige 1063.01.' */
	pagamentos.buscas(req, res);
});
router.post('/buscar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Pede à Receita os pagamentos e os recolhimentos da raiz do CNPJ { base, api? (PAGAMENTOS ou RECOLHIMENTOS; sem api, as duas) }. Cada API tem a sua cota de 4 por dia. Devolve { buscas: [{ api, id, segundos }], erros: [{ api, mensagem }] }. Sem a Apuração assistida da CBS contratada para a raiz, 403 com licenca: false (503 com licenca_indisponivel quando a Xkey não respondeu). Exige 1063.02.' */
	pagamentos.buscar(req, res);
});
router.post('/buscar/:id/verificar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Confere a busca e, concluída, baixa e grava os pagamentos (com o histórico das mudanças), liga ao DARF do SAX e recalcula a situação. Exige 1063.01.' */
	pagamentos.verificar(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Pagamentos e recolhimentos: de/ate (arrecadação), origem, api, base, empresa, situacao (PENDENTES ou uma situação), texto (nome, CNPJ, número do DARF ou chave da nota), avancado, colunas, ordem, offset, limit, somente_total. Devolve total, totais (arrecadado, pendentes, por situação e por origem) e data. Exige 1063.01.' */
	pagamentos.index(req, res);
});
router.get('/:id/titulos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Títulos a pagar sugeridos para a ligação manual: fornecedor do parâmetro do DARF, empresas da raiz, valor com diferença de até R$ 1,00, vencimento até 45 dias da arrecadação, abertos ou baixados e não ligados a outro pagamento. Exige 1063.03.' */
	pagamentos.titulos(req, res);
});
router.post('/:id/ligar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Liga o pagamento { darf } (DARF do mesmo tipo, raiz e ambiente, que passa a Pago segundo a Receita) ou { titulo } (título a pagar de uma empresa da raiz). Nunca baixa o título. 409 quando já está ligado; 422 com o motivo. Exige 1063.03.' */
	pagamentos.ligar(req, res);
});
router.post('/:id/desligar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Desfaz a ligação do pagamento; o DARF volta a Gerado ou Vencido e não é ligado de novo sozinho. Exige 1063.03.' */
	pagamentos.desligar(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Pagamentos de CBS']
	   #swagger.description = 'Prévia do pagamento: itens (notas, com o título a receber ou o abatimento), DARF e título ligados, DARFs candidatos, avisos e histórico das mudanças. Exige 1063.01.' */
	pagamentos.read(req, res);
});

module.exports = router;
