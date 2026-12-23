var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var icmsRs = require("../../controllers/contabil/icms_rs");

/* Contábil e Escrita > SPED > Importação e antecipação (RS) (as rotas fixas ficam antes de /:id) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Lista as notas de entrada lançadas como antecipação ou importação do ICMS nas empresas do RS, com o mês e o valor do débito e do crédito que vão no SPED Fiscal. Situação PENDENTE = falta a guia do imposto pago no desembaraço ou a autorização da compensação. Exige 1068.01 (403).<br><br><b>Exemplo</b>: <code>GET /contabil_icms_rs?tipo=IMPORTACAO&mes_inicial=2026-11</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número ou chave da nota, fornecedor ou número da guia.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas ao usuário).' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'ANTECIPACAO ou IMPORTACAO.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'PENDENTE ou COMPLETO.' } */
    /* #swagger.parameters['mes_inicial'] = { in: 'query', type: 'string', description: 'Débito ou crédito a partir do mês (AAAA-MM).' } */
    /* #swagger.parameters['mes_final'] = { in: 'query', type: 'string', description: 'Débito ou crédito até o mês (AAAA-MM).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_icms_rs/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_icms_rs).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total.' } */
    icmsRs.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado da importação e antecipação do RS. Exige 1068.01.` */
    icmsRs.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Empresas do RS liberadas ao usuário, formas de pagamento da importação, tipos de guia e a alíquota interna usada como sugestão. Exige 1068.01.` */
    icmsRs.opcoes(req, res);
});

router.get('/notas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Notas de entrada do mês que podem ser lançadas e ainda não foram, com o débito sugerido. Antecipação: compras de outro estado para revenda ou industrialização, sem ST, com mais de 6 pontos entre a alíquota interna e a da nota. Importação: itens com CFOP 3 e ICMS. Exige 1068.02; 422 se a empresa não é do RS.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true, description: 'Empresa.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', required: true, description: 'ANTECIPACAO ou IMPORTACAO.' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', required: true, description: 'Mês da entrada (AAAA-MM).' } */
    icmsRs.notas(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Lançamento com os itens, o mês sugerido para o crédito e os meses dele que já foram transmitidos. Exige 1068.01; 404 se não existe ou é de empresa não liberada.` */
    icmsRs.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Inclui as notas escolhidas (até 200, todas ou nenhuma), com os valores sugeridos. Na importação, a forma de pagamento é obrigatória e a data do desembaraço vem da DI da nota quando não informada. Exige 1068.02; 409 se alguma nota já foi lançada.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { tipo: 'IMPORTACAO', forma_pagamento: 'PAGAMENTO_FATO_GERADOR', notas: [{ nota: 123, data_desembaraco: '2026-11-05' }] } } */
    icmsRs.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Grava os valores de cada item, o mês do crédito e, na importação, o desembaraço, a forma de pagamento (PAGAMENTO_FATO_GERADOR, SISTEMA_ESPECIAL ou COMPENSACAO_SALDO), a guia e a autorização da compensação. Valor de débito vazio volta para o sugerido. Exige 1068.03; 422 com os campos a corrigir.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { mes_credito: '2026-11', data_desembaraco: '2026-11-05', forma_pagamento: 'PAGAMENTO_FATO_GERADOR', guia: { tipo: 'DOCUMENTO_ESTADUAL', numero: '0000000000', valor: 1700, vencimento: '2026-11-05', pagamento: '2026-11-05' }, autorizacao: '', observacao: '', itens: [{ item: 1, aliquota_interna: 17, valor_debito: 1700, valor_credito: 1700 }] } } */
    icmsRs.update(req, res);
});

router.delete('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Exclui os lançamentos escolhidos, todos ou nenhum. Exige 1068.04.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [1, 2] } } */
    icmsRs.delete(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Exclui o lançamento. Exige 1068.04; 404 se não existe ou é de empresa não liberada.` */
    icmsRs.delete(req, res);
});

module.exports = router;
