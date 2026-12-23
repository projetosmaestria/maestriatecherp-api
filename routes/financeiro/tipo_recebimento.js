var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo_receb = require("../../controllers/financeiro/tipo_recebimento");
var impressao = require("../../controllers/financeiro/tipo_recebimento_impressao");

/* GET tipos recebimento */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os tipos de recebimento cadastrados (ex.: boleto, cartão, dinheiro).<br><br>
            <b>Exemplo</b> — tipos de recebimento aceitos pelo cliente 340: <code>GET /tipo_recebimento?cliente=340</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Padrão: codigo desc.', example: '[{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre por código (PK, sujeita ao hashing configurado) ou nome do tipo de recebimento.', example: 'boleto' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra pelo campo ativo (S ou N).', example: 'S' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Código do cliente. Quando informado, retorna apenas os tipos de recebimento vinculados a esse cliente (tabela cliente_tipos_recebimento).', example: 340 } */
        /* #swagger.parameters['filial_id'] = { in: 'query', type: 'string', description: 'Filtra pela filial do tipo de pagamento/recebimento.', example: 1 } */
        /* #swagger.parameters['especie'] = { in: 'query', type: 'string', description: 'Filtra pela espécie marcada: dinheiro, cheque, cartao ou cobranca.', example: 'cobranca' } */
	tipo_receb.index(req, res);
});

/* GET tipo recebimento */
router.get('/filtros', verificarjwt, (req, res) => {
	tipo_receb.filtros(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os dados gerais e financeiros de um tipo de pagamento/recebimento pelo código, com os nomes da filial, das contas e dos lançamentos de juros, multa e desconto. A configuração de cobrança bancária (layouts, integrações, credenciais) não é devolvida. Responde 404 quando o código não existe.` */
	tipo_receb.read(req, res);
});

/* Configuração de impressão de cobrança */
router.get('/:id/impressao', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Configuração de impressão de cobrança de um tipo de recebimento (exige a permissão 101.06): modelo (RECEBIMENTO, FATURAMENTO ou MATRICIAL), texto do recibo do pagador, ordem dos produtos, opções da matricial e a lista de variáveis de cada modelo. Em cada variável, web = false indica que só o SAX desktop a preenche. Responde 404 quando o tipo não existe ou é de uma empresa não liberada ao usuário.` */
	impressao.read(req, res);
});

router.put('/:id/impressao', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava a configuração de impressão de cobrança (exige a permissão 101.06), usada pelo SAX Web e pelo SAX desktop.<br><br>
            <b>Corpo da requisição:</b> modelo, texto, ordem_prod (I, C, B, R ou D), local_impressao (obrigatório na matricial), sexto_oitavo (S ou O), condensado e negrito (S ou N). Campo que não vem no corpo fica como está.<br><br>
            Responde 422 com a lista dos campos inválidos.` */
	impressao.update(req, res);
});

router.post('/:id/impressao/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Mostra como o texto (modelo e texto no corpo) fica no recibo do pagador, com dados de exemplo e sem gravar (exige a permissão 101.06). Devolve as linhas em trechos (t = texto, b = negrito), a quantidade de linhas cortadas, o limite da área e as variáveis que só o SAX desktop preenche.` */
	impressao.previa(req, res);
});

/* PUT tipo recebimento */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza os dados gerais e financeiros de um tipo de pagamento/recebimento (exige a permissão 101.03). A configuração de cobrança bancária feita no SAX desktop não é alterada.<br><br>
            <b>Corpo da requisição:</b> nome, filial, conta, conta_dinheiro, conta_cartao, dinheiro/cheque/cartao/cobranca (S/N), tipo_juros (S/C), juros e multa (percentual, até 4 casas), dias_multa, acrescimo, tarifa_bancaria, movimento_conta, usa_pag_rec_antecipado, considerar_apenas_dias_uteis, dias_para_compensacao, tipo_dias_compensacao (U/C), no_site, integracao_forca_vendas, codigo_externo, tipo_recebimento_xml (tPag da NF-e), plano_financeiro_*_id, centro_custo_*_id, tipo_pagamento_*_id e conta_corrente_*_id (juros, multa e desconto), ativo.<br><br>
            Responde 422 com a lista dos campos inválidos (filial ou contas inexistentes, nome repetido na filial).` */
	tipo_receb.update(req, res);
});

/* POST tipo recebimento */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um tipo de pagamento/recebimento (exige a permissão 101.02). Aceita os mesmos campos do PUT; a data de cadastro é preenchida pela API. Responde 422 com a lista dos campos inválidos.` */
	tipo_receb.create(req, res);
});

/* DELETE tipo recebimento */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais tipos de pagamento/recebimento (exige a permissão 101.04).<br><br>
            <b>Exclusão em lote:</b> informe múltiplos códigos separados por vírgula, por exemplo <code>DELETE /tipo_recebimento/12,15</code>.<br><br>
            Tipo usado em contas a pagar/receber, formas de pagamento, clientes, fornecedores, orçamentos e afins não é removido: a API responde 409 com os vínculos e o caminho é inativar.` */
	tipo_receb.delete(req, res);
});

module.exports = router;
