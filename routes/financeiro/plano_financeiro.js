var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var plano_financ = require("../../controllers/financeiro/plano_financeiro");

/* GET planos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os planos financeiros (plano_financeiro).<br><br>
            <b>Exemplo</b> — planos ativos cadastrados em julho/2026: <code>GET /plano_financeiro?ativo=S&data_inicial=2026-07-01&data_final=2026-07-31</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Padrão: codigo desc.', example: '[{campo:nome,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre por código (PK, sujeita ao hashing configurado), início do código contábil (ex.: 03.02) ou nome do plano.', example: 'despesas' } */
        /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'T (titular, agrupa outros planos) ou O (operacional, recebe lançamentos).', example: 'O' } */
        /* #swagger.parameters['tipo_conta'] = { in: 'query', type: 'string', description: 'A (ativo), P (passivo) ou R (resultado).', example: 'R' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada ao campo data_cadastro.', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada ao campo data_cadastro.', example: '2026-07-31' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra pelo campo ativo (S ou N).', example: 'S' } */
	plano_financ.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado da listagem do plano financeiro: <code>campos</code> (rótulo, grupo, tipo, operadores e opções das listas) e <code>atalhos</code> (filtros prontos). A listagem aceita <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code> e <code>colunas=a,b,c</code> (catálogo em grid_preferencia/planos_financeiros).` */
	plano_financ.filtros(req, res);
});

/* GET plano */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os dados de um plano financeiro pelo código, incluindo o plano contábil de despesa (plano_contabil) e o plano contábil de receita (plano_contabil_receita) associados.` */
	plano_financ.read(req, res);
});

/* POST plano */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cadastra um plano financeiro. Exige a permissão 064.02 (Novo). O código contábil define a posição na árvore (01.01.001 fica abaixo de 01.01), não pode repetir e o plano superior precisa existir, ser titular e ativo, com o mesmo tipo de conta. Receita/despesa só em conta de Resultado (422).<br><br>
            <b>Exemplo</b>: <code>{ "cod_contabil": "16.03.020", "nome": "MATERIAL DE ESCRITÓRIO", "tipo": "O", "tipo_conta": "R", "receita_despesa": "D" }</code>` */
	plano_financ.create(req, res);
});

/* PUT plano */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera um plano financeiro (descrição, tipos, situação etc.). Exige a permissão 064.03 (Alterar). Com <code>cod_contabil</code> troca o código e/ou o plano superior (o superior é o código sem o último segmento) mantendo o mesmo ID, ao qual os lançamentos estão ligados: código único, superior existente, titular e ativo, sem ciclo e com o mesmo tipo de conta. Se o plano tiver planos abaixo, eles mudam junto (mesmo ID, código com o novo início) só com <code>levar_subplanos: true</code>; os modelos de DRE acompanham a troca. Receita/despesa só em conta de Resultado (422). Conta da Receita Federal (plano referencial): <code>receita_id</code> com o ID de uma conta analítica de GET /plano_contabil_receita (422 se não existir ou for sintética); vazio, 0 ou null tira a conta.` */
	plano_financ.update(req, res);
});

/* DELETE planos */
router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui um ou mais planos (permissão Excluir, 064.06), tudo ou nada: plano com lançamentos, vínculos (tipos de recebimento, fornecedores, clientes, integrações, modelos de DRE...) ou com planos abaixo que não estão entre os selecionados não é excluído (409 com <code>bloqueados</code>, nenhum excluído; o caminho é inativar). Ex.: <code>DELETE /plano_financeiro/12,13</code>` */
	plano_financ.delete(req, res);
});

module.exports = router;
