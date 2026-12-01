var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var forma_pagamento = require("../../controllers/financeiro/forma_pagamento");

/* GET formas de pagamento */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as formas de pagamento (tabela cad_fpgt). Filtros opcionais e combináveis: <code>texto</code> (código ou descrição; terminado em ponto busca pelo código), <code>ativo=S|N</code>, <code>site=S|N</code>, <code>parcelamento=V</code> (à vista) ou <code>P</code> (parcelada), <code>cliente</code> (só as liberadas para o cliente, quando ele tiver formas vinculadas), <code>data_inicial</code>/<code>data_final</code> (cadastro), <code>offset</code>, <code>limit</code> (-1 = todos) e <code>ordem=[{"campo":"descricao","ordem":"asc"}]</code> (codigo, descricao, num_parcelas, prazo_medio, acrescimo, desconto, ativo). Consulta sem permissão (usada pelos modais de busca).` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a descricao e ordem igual a asc. Padrão: codigo desc.', example: '[{campo:descricao,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca por código exato ou por trecho da descrição (LIKE).', example: 'boleto' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada ao campo data_cadastro.', example: '2026-01-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada ao campo data_cadastro.', example: '2026-12-31' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra pela situação de ativação (S ou N).', example: 'S' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Código do cliente. Quando informado, retorna apenas as formas de pagamento vinculadas a este cliente na tabela de formas de pagamento por cliente; se o cliente não tiver nenhuma forma específica vinculada, o filtro é ignorado e a listagem completa é retornada.', example: 340 } */
	forma_pagamento.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado da listagem de formas de pagamento: <code>campos</code> (rótulo, grupo, tipo, operadores e opções das listas) e <code>atalhos</code> (filtros prontos). A listagem aceita <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code> e <code>colunas=a,b,c</code> (catálogo em grid_preferencia/formas_pagamento).` */
	forma_pagamento.filtros(req, res);
});

/* GET forma de pagamento */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna a forma de pagamento com <code>taxas: [{ tipo_rec, nome, filial, nome_filial, ativo, taxa }]</code> por tipo de recebimento. Responde <code>null</code> (200) quando o código não existe.` */
	forma_pagamento.read(req, res);
});

/* PUT forma de pagamento */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera a forma de pagamento (004.03). Campos: descricao, num_parcelas, dias_entrada, intervalo, acrescimo, desconto, desc_maximo, ativo (S/N), site (S/N: marcar exige 004.06, desmarcar 004.07), codigo_externo e, opcional, <code>taxas: [{ tipo_rec, taxa }]</code> — quando enviado, vira a lista de tipos vinculados (os que faltarem são removidos); sem ele as taxas não são alteradas. O prazo médio é calculado pela API. 422 com a lista de problemas (inclusive descrição repetida, sem diferenciar maiúsculas). Auditoria em cad_fpgt.` */
	forma_pagamento.update(req, res);
});

/* POST forma de pagamento */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cadastra a forma de pagamento (004.02). Mesmos campos e regras do PUT; data de cadastro e prazo médio preenchidos pela API.` */
	forma_pagamento.create(req, res);
});

/* DELETE forma de pagamento */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui uma ou mais formas de pagamento (004.04), tudo ou nada: forma usada em faturamentos, pedidos, compras, clientes, fornecedores, integrações ou SPED não é excluída (409 com <code>bloqueados</code>, nenhuma excluída; o caminho é inativar). As taxas por tipo de recebimento saem junto. Ex.: <code>DELETE /forma_pagamento/12,13</code>` */
	forma_pagamento.delete(req, res);
});

module.exports = router;
