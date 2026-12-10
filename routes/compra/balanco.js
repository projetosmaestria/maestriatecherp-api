var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var balanco = require("../../controllers/compra/balanco");

/* GET Listagem dos balanços */
router.get('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'texto, setor, situacao (A | E | R), data_inicial, data_final, codigos, avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1. Permissão 088.01.'
	balanco.index(req, res);
});

/* GET Catálogo do filtro avançado e das colunas */
router.get('/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	balanco.filtros(req, res);
});

/* GET Setores permitidos, grupos, subgrupos, marcas e colaboradores */
router.get('/opcoes', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'Permissão 088.01.'
	balanco.opcoes(req, res);
});

/* GET Produtos do setor sem balanço no período */
router.get('/relatorio/faltantes', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'setor, data_inicial, data_final, ordem (descricao | local | codigo). Permissão 088.05.'
	balanco.faltantes(req, res);
});

/* POST Prévia da abertura */
router.post('/previa', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = '{ setor, grupo, subgrupo, marca, produtos }: quantos produtos entram, inativos com estoque, em outro balanço aberto e balanço igual aberto. Permissão 088.02.'
	balanco.previa(req, res);
});

/* POST Abrir balanço */
router.post('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = '{ setor, grupo, subgrupo, marca, produtos, previsao_data, previsao_hora, colaboradores, observacao }. Permissão 088.02.'
	balanco.criar(req, res);
});

/* GET Resumo do balanço (prévia da listagem) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'Permissão 088.01, 089.01 ou 090.01.'
	balanco.resumo(req, res);
});

/* GET Itens do balanço */
router.get('/:id/itens', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'texto, situacao (contados | nao_contados | recontados | divergentes | com_diferenca | sem_diferenca), produtos, ordem, offset, limit. Permissão 088.01, 089.01 ou 090.01.'
	balanco.itens(req, res);
});

/* GET Produto para a contagem */
router.get('/:id/produto', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'busca: código, código de barras, referência, outro código ou descrição. Permissão 089.01 ou 090.01.'
	balanco.produto(req, res);
});

/* GET Prévia do encerramento */
router.get('/:id/encerramento', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'Permissão 088.03.'
	balanco.previaEncerramento(req, res);
});

/* GET Relatórios do balanço */
router.get('/:id/relatorio', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'tipo: contagem (091.01), branco (088.05), acompanhamento (088.05), final (094.01), diferenca (095.01), pedidos (088.05), lotes (088.05).'
	balanco.relatorio(req, res);
});

/* GET Balanço */
router.get('/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'Permissão 088.01, 089.01 ou 090.01.'
	balanco.resumo(req, res);
});

/* PUT Previsão de encerramento e colaboradores do balanço aberto */
router.put('/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'Permissão 088.02.'
	balanco.alterar(req, res);
});

/* POST Lançar contagem ou recontagem */
router.post('/:id/contagem', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = '{ produto, etapa (contagem | recontagem), modo (somar | substituir), quantidade, unidade, lotes, incluir }. Permissão 089.01 (contagem) ou 090.01 (recontagem).'
	balanco.lancar(req, res);
});

/* DELETE Zerar a contagem do produto */
router.delete('/:id/contagem/:produto', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'etapa=contagem | recontagem. Permissão 089.01 ou 090.01.'
	balanco.zerar(req, res);
});

/* POST Resolver divergências entre contagem e recontagem */
router.post('/:id/divergencias', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = '{ produtos, usar (contagem | recontagem) }. Permissão 090.01.'
	balanco.divergencias(req, res);
});

/* POST Importar contagem de planilha */
router.post('/:id/importar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = '{ etapa, modo, linhas: [{ linha, codigo, quantidade }], gravar }. Sem gravar, devolve a prévia. Permissão 089.01 ou 090.01.'
	balanco.importar(req, res);
});

/* POST Encerrar balanço */
router.post('/:id/encerrar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = '{ aceitar_divergencias }. Grava o movimento de estoque das diferenças. Permissão 088.03.'
	balanco.encerrar(req, res);
});

/* POST Estornar balanço encerrado */
router.post('/:id/estornar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = '{ motivo }. Desfaz o movimento e reabre o balanço. Permissão 088.04.'
	balanco.estornar(req, res);
});

/* DELETE Excluir balanço aberto */
router.delete('/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Balanços']
	// #swagger.description = 'Permissão 088.04.'
	balanco.excluir(req, res);
});

module.exports = router;
