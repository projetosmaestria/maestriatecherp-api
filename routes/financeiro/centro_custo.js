var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var centro_custo = require("../../controllers/financeiro/centro_custo");

/* GET centro de custos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os centros de custo.<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Exemplo</b> — centros de custo ativos: <code>GET /centro_custo?ativo=S</code><br>
            <b>Exemplo de busca textual</b> — por nome: <code>GET /centro_custo?texto=Administrativo</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Campos: codigo, nome, ativo, data_cadastro, data_alteracao, qtd_lancamentos ou uma das colunas pedidas em <code>colunas</code>. Padrão: codigo desc.', example: '[{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo de data_cadastro (AAAA-MM-DD).', example: '2026-01-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo de data_cadastro (AAAA-MM-DD).', example: '2026-12-31' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra por situação de ativo. Valores: S ou N.', example: 'S' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre por nome. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas para buscar por código exato em vez de texto.', example: 'Administrativo' } */
	centro_custo.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado da listagem de centros de custo: <code>campos</code> (rótulo, grupo, tipo e operadores) e <code>atalhos</code> (filtros prontos). A listagem aceita <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code> e <code>colunas=a,b,c</code> (catálogo em grid_preferencia/centros_custo). Os números de movimento (contas a pagar/receber, compras, notas) contam só as empresas liberadas para o usuário.` */
	centro_custo.filtros(req, res);
});

/* GET centro de custo */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os detalhes de um centro de custo pelo código.` */
	centro_custo.read(req, res);
});

/* PUT centro de custo */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza um centro de custo existente.<br><br>
            <b>Corpo da requisição:</b> nome (até 50 caracteres, gravado como digitado), ativo (S/N).<br><br>Exige a permissão 146.03 (403). Descrição vazia ou repetida responde 422. A alteração é registrada no log de auditoria.` */
	centro_custo.update(req, res);
});

/* POST centro de custo */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um novo centro de custo.<br><br>
            <b>Corpo da requisição:</b> nome, ativo (S/N). A data de cadastro é preenchida automaticamente pela API.<br><br>Exige a permissão 146.02 (403). Descrição vazia ou repetida responde 422. A inclusão é registrada no log de auditoria.` */
	centro_custo.create(req, res);
});

/* DELETE centro de custo */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais centros de custo.<br><br>
            <b>Exclusão em lote:</b> informe múltiplos códigos separados por vírgula no parâmetro id, por exemplo <code>DELETE /centro_custo/12,15,20</code>.<br><br>Exige a permissão 146.04 (403). Centro de custo usado em contas a pagar/receber, notas, compras, orçamentos ou outros cadastros (coluna DEPART do desktop) responde 409 com os vínculos: o caminho é inativar.` */
	centro_custo.delete(req, res);
});

module.exports = router;
