var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var banco = require("../../controllers/financeiro/banco");

/* GET bancos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os bancos cadastrados.<br><br>
            <b>Exemplo</b> — buscar por nome ou código: <code>GET /banco?texto=itau</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Padrão: codigo desc.', example: '[{campo:nome,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre por código ou nome do banco.', example: 'itau' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Situação: S (ativos) ou N (inativos). Também aceita situacao=A|I.', example: 'S' } */
	banco.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado da listagem de bancos: <code>campos</code> (rótulo, grupo, tipo e operadores) e <code>atalhos</code> (filtros prontos). A listagem aceita <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code> e <code>colunas=a,b,c</code> (catálogo em grid_preferencia/bancos).` */
	banco.filtros(req, res);
});

/* GET banco */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os dados de um banco pelo código (ex.: <code>GET /banco/001-9</code>).` */
	banco.read(req, res);
});

/* POST banco */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cadastra um banco. Exige a permissão 114.02 (Novo). O código é o COMPE com dígito, no formato 999-9, e não pode repetir.<br><br>
            <b>Exemplo</b>: <code>{ "codigo": "341-7", "nome": "ITAÚ UNIBANCO S.A.", "ativo": "S" }</code>` */
	banco.create(req, res);
});

/* PUT banco */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera o nome e a situação de um banco. Exige a permissão 114.03 (Alterar). O código não muda, pois fica gravado em contas, fornecedores e cheques.` */
	banco.update(req, res);
});

/* DELETE bancos */
router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui um ou mais bancos (códigos separados por vírgula). Exige a permissão 114.04 (Excluir). Banco em uso em contas movimento, fornecedores, cheques ou extratos responde 409: deve ser inativado.` */
	banco.delete(req, res);
});

module.exports = router;
