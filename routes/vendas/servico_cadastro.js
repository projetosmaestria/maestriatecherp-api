const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const s = require('../../controllers/vendas/servico_cadastro');

/* Venda e Faturamento > Serviços > Cadastro (permissões 013). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Serviços (publico.cad_serv). Filtros: ativo (S/N), texto, grupo, tipo_servico, avancado, colunas, ordem, offset, limit, somente_total=1. Exige 013.01.' */
	s.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos.' */
	s.filtros(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Grupos, tipos de serviço, modelos (empresa oficina) e a tabela de classificação dos modelos 21 e 22.' */
	s.opcoes(req, res);
});
router.post('/inativar/:ids', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Inativa (códigos separados por vírgula, tudo ou nada). Exige 013.03.' */
	s.inativar(req, res);
});
router.post('/reativar/:ids', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Reativa (códigos separados por vírgula, tudo ou nada). Exige 013.03.' */
	s.reativar(req, res);
});
router.get('/:id/clientes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Clientes que compraram o serviço (notas de venda), um por cliente, da última compra para a mais antiga: data_inicial, data_final, texto, offset, limit. Exige 013.06.' */
	s.clientes(req, res);
});
router.get('/:id/fornecedores', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Fornecedores vinculados ao serviço (for_serv), da última compra para a mais antiga: texto. Exige 013.07.' */
	s.fornecedores(req, res);
});
router.post('/:id/fornecedores', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Vincula um fornecedor ao serviço: fornecedor, codigo_fornecedor, ultima_compra (AAAA-MM-DD), ultimo_custo. Já vinculado responde 409. Exige 013.07 e 013.03.' */
	s.gravarFornecedor(req, res);
});
router.put('/:id/fornecedores/:fornecedor', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Altera o vínculo do fornecedor com o serviço: codigo_fornecedor, ultima_compra, ultimo_custo. Exige 013.07 e 013.03.' */
	s.gravarFornecedor(req, res);
});
router.delete('/:id/fornecedores/:fornecedor', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Tira o vínculo do fornecedor com o serviço. Exige 013.07 e 013.03.' */
	s.removerFornecedor(req, res);
});
router.get('/:id/fornecedores_compras', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Fornecedores pelas últimas compras do serviço (notas de compra), um por fornecedor, da última compra para a mais antiga: data_inicial, data_final, texto, offset, limit. Exige 013.07.' */
	s.comprasFornecedores(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Serviço com o uso (notas, orçamentos, compras, estrutura de produtos...). Exige 013.01.' */
	s.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Novo: descricao, grupo, tipo_servico, modelo, valor, custo_medio, ultimo_custo, garantia (meses), ativo, outro_codigo, classificacao. Exige 013.02.' */
	s.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Altera (campos ausentes ficam como estão); custo médio alterado recalcula os produtos que usam o serviço. Exige 013.03.' */
	s.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Cadastro de serviços']
	   #swagger.description = 'Exclui (códigos separados por vírgula, tudo ou nada). Recusa (409) os que têm movimento. Exige 013.04.' */
	s.delete(req, res);
});

module.exports = router;
