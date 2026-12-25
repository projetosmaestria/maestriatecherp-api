const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const guias = require('../../controllers/contabil/contador_guia');

/* Guias e impostos (docs/contador/01_decisoes.md, etapa 6). Permissão 1076. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Guias de impostos das empresas liberadas, no padrão das listagens. Responde <code>{ total, totais: { valor }, data }</code>. A situação vem da conta a pagar: RECEBIDA (sem conta), GERADA (conta em aberto), PAGA, SUBSTITUIDA ou CANCELADA. Permissão 1076.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no nome da guia, na observação e na empresa.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'DAS, PIS_COFINS, IRPJ_CSLL, IRRF, INSS, FGTS, ICMS, ICMS_ST, DIFAL_FCP, ISS ou OUTRA.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Uma das situações, ou A_PAGAR (recebidas e geradas).' } */
    /* #swagger.parameters['mes_inicial'] = { in: 'query', type: 'string', description: 'Mês da guia, AAAA-MM.' } */
    /* #swagger.parameters['mes_final'] = { in: 'query', type: 'string', description: 'Mês da guia, AAAA-MM.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a contagem.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{ campo, ordem }].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 50, até 1000; -1 = todas.' } */
    guias.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Catálogo do filtro avançado das guias. Permissão 1076.01.` */
    guias.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas, tipos, situações e o tamanho máximo do PDF. Permissão 1076.01.` */
    guias.opcoes(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Envia uma guia com o PDF (até 10 MB). O código de barras é opcional; informado, o valor dele precisa ser o da guia (422). Já existindo guia do mesmo tipo, mês e empresa, responde 409 com <code>repetida</code>: envie de novo com <code>substitui</code> (código da guia corrigida) ou <code>confirmar_repetida: true</code>. A substituição exclui a conta a pagar em aberto da guia anterior e é recusada (409) se ela já foi paga. Permissão 1076.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, tipo: 'PIS_COFINS', descricao: '', competencia: '2026-11', vencimento: '2026-12-24', valor: 1250.5, codigo_barras: '', observacao: '', arquivo: { nome: 'darf.pdf', conteudo: 'JVBERi0xLjQK (base64)' }, substitui: null, confirmar_repetida: false } } */
    guias.store(req, res);
});

router.delete('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui as guias escolhidas, todas ou nenhuma. Guia que já teve conta a pagar ou substituição não é excluída (409): cancele. Permissão 1076.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [1, 2] } } */
    guias.destroy(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Uma guia, com o arquivo e a conta a pagar (a conta não vai para o contador). Permissão 1076.01.` */
    guias.show(req, res);
});

router.get('/:id/arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Baixa o PDF da guia. Permissão 1076.01.` */
    guias.arquivo(req, res);
});

router.post('/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Cancela a guia, com o motivo. A conta a pagar em aberto é excluída (pede também a 1076.04); paga, em remessa ou com lançamento, responde 409. Permissão 1076.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { motivo: 'Guia calculada com o faturamento errado' } } */
    guias.cancelar(req, res);
});

router.get('/:id/conta_pagar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Fornecedor, plano financeiro e centro de custo sugeridos para a conta a pagar, dos Parâmetros da empresa. Permissão 1076.04.` */
    guias.padroesDaConta(req, res);
});

router.post('/:id/conta_pagar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Gera a conta a pagar da guia, com o PDF em anexo. O pagamento é feito fora da remessa bancária. 409 se a guia já tem conta. Permissão 1076.04.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { fornecedor: 10, plano: 120, centro: 3 } } */
    guias.gerarConta(req, res);
});

module.exports = router;
