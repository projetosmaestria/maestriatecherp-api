const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const localidade = require('../../controllers/vendas/localidade');

/* Venda e Faturamento > Cadastros > Localidades (permissão 369). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Localidades']
	   #swagger.description = 'Municípios (publico.municipios) em ordem de estado e nome. Filtros: uf (sigla), texto (nome; número também no código IBGE), avancado, ordem, offset, limit, somente_total=1. Sem exigir permissão (consulta dos modais de busca de cidade de outras telas); a tela de Localidades confere 369.01.' */
	localidade.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Localidades']
	   #swagger.description = 'Catálogo do filtro avançado, estados, estado da empresa (padrão do filtro) e se o banco tem a distância em km.' */
	localidade.filtros(req, res);
});
router.get('/ibge', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Localidades']
	   #swagger.description = 'Busca na lista oficial de municípios do IBGE (uf, texto, offset, limit). Devolve 503 sem internet. Exige 369.02.' */
	localidade.ibge(req, res);
});
router.get('/conferencia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Localidades']
	   #swagger.description = 'Compara o cadastro com a lista do IBGE: municípios que faltam, nomes diferentes, capitais a marcar e códigos desconhecidos (só leitura).' */
	localidade.previaConferencia(req, res);
});
router.post('/conferencia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Localidades']
	   #swagger.description = 'Aplica o que foi marcado na conferência: { incluir: [ibge], nomes: [id], capitais: [id] }. Exige 369.02 e 369.03.' */
	localidade.aplicarConferencia(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Localidades']
	   #swagger.description = 'Localidade com o uso do código IBGE (clientes, fornecedores, empresas...). Exige 369.01.' */
	localidade.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Localidades']
	   #swagger.description = 'Nova: nome, uf (sigla), ibge, localidade (CAPITAL|INTERIOR), distancia_km. Recusa (409) código ou nome repetidos no estado. Exige 369.02.' */
	localidade.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Localidades']
	   #swagger.description = 'Altera localidade (capital/interior) e distância; nome, estado e IBGE não mudam (como no desktop). Exige 369.03.' */
	localidade.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Localidades']
	   #swagger.description = 'Exclui (ids separados por vírgula, tudo ou nada). Recusa (409) as usadas e o EXTERIOR (9999999). Exige 369.04.' */
	localidade.delete(req, res);
});

module.exports = router;
