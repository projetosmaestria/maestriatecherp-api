const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const tipo = require('../../controllers/geral/tipo_veiculo');

/* Venda e Faturamento > Cadastros > Tipos de veículo (sem permissão própria, como no desktop). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Cadastros - Tipos de veículo']
	   #swagger.description = `Tipos de veículo (publico.cad_tipoveiculo, sem o ID 0) com o valor por km e o uso (veículos, previsões de viagem,
	   cargas de produto). Filtros: texto (descrição; número também no código), ativo (S = só os ativos, N = só os inativos), avancado, colunas,
	   ordem, offset, limit, somente_total=1. Devolve { total, valor_km (o banco tem o campo), tem_ativo (o banco tem o campo Ativo),
	   data: [{ codigo, descricao, valor_km, ativo, uso }] }.` */
	tipo.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Cadastros - Tipos de veículo']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e se o banco tem o valor por km e o campo Ativo.' */
	tipo.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Cadastros - Tipos de veículo']
	   #swagger.description = 'Tipo completo: descrição, valor por km, ativo, uso e os primeiros veículos que o usam.' */
	tipo.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Cadastros - Tipos de veículo']
	   #swagger.description = 'Novo tipo: { descricao, valor_km, ativo (S/N, padrão S; inativo fica fora da sugestão de veículos do orçamento) }. A descrição vai em maiúsculas; repetida é recusada (409).' */
	tipo.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Cadastros - Tipos de veículo']
	   #swagger.description = 'Altera o tipo (mesmo corpo do POST).' */
	tipo.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Cadastros - Tipos de veículo']
	   #swagger.description = 'Exclui os tipos (códigos separados por vírgula, tudo ou nada). Recusa (409) o tipo usado em veículos, previsões de viagem ou cargas de produto.' */
	tipo.delete(req, res);
});

module.exports = router;
