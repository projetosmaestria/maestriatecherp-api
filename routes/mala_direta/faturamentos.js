var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var faturamentos = require('../../controllers/mala_direta/faturamentos');

/*
 * Mala direta de faturamentos (SAX desktop: TForm_EtiqFatur; permissão 112). As etiquetas saem por POST /etiquetas/gerar
 * com a origem FATURAMENTO. As rotas fixas vêm antes da listagem.
 */

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Faturamentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções dos filtros da mala direta de faturamentos: empresas liberadas, transações e séries delas, cidades e estados dos clientes e os valores aceitos de localidade, sim/não e ordem. Exige a permissão 112.01.` */
    faturamentos.opcoes(req, res);
});

/* GET notas da mala direta */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Faturamentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Notas não canceladas das empresas liberadas que atendem aos filtros (até 5.000; <code>truncado</code> avisa quando há mais). É obrigatório um período (emissão ou vencimento), a expedição ou o texto. O <code>id</code> e os <code>volumes</code> (etiquetas por nota) de cada linha vão em <code>registros</code> de POST /etiquetas/gerar (origem FATURAMENTO).<br><br><b>Exemplo</b>: <code>GET /mala_direta/faturamentos?emissao_de=22/12/2026&emissao_ate=22/12/2026&danfe_impressa=N</code>. Exige a permissão 112.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras do destinatário; número também na nota, no código do faturamento e no pedido.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada).' } */
    /* #swagger.parameters['emissao_de'] = { in: 'query', type: 'string', description: 'Emissão: de (dd/mm/aaaa ou aaaa-mm-dd).' } */
    /* #swagger.parameters['emissao_ate'] = { in: 'query', type: 'string', description: 'Emissão: até.' } */
    /* #swagger.parameters['vencimento_de'] = { in: 'query', type: 'string', description: 'Vencimento da 1ª parcela: de (sem parcela, vale a emissão).' } */
    /* #swagger.parameters['vencimento_ate'] = { in: 'query', type: 'string', description: 'Vencimento da 1ª parcela: até.' } */
    /* #swagger.parameters['transacao'] = { in: 'query', type: 'string', description: 'Transação no formato empresa:código.', example: '1:5' } */
    /* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Série (código).' } */
    /* #swagger.parameters['cidade'] = { in: 'query', type: 'string', description: 'Cidade do destinatário.' } */
    /* #swagger.parameters['estado'] = { in: 'query', type: 'string', description: 'Estado (UF) do destinatário.' } */
    /* #swagger.parameters['localidade'] = { in: 'query', type: 'string', description: 'IGUAL (só a cidade/UF) ou DIFERENTE (todas menos ela).', example: 'IGUAL' } */
    /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Vendedor da nota.' } */
    /* #swagger.parameters['transportadora'] = { in: 'query', type: 'string', description: 'Transportadora da nota.' } */
    /* #swagger.parameters['expedicao'] = { in: 'query', type: 'string', description: 'Expedição que tem a nota.' } */
    /* #swagger.parameters['danfe_impressa'] = { in: 'query', type: 'string', description: 'DANFE simplificado impresso: TODOS, S ou N.' } */
    /* #swagger.parameters['etiqueta_impressa'] = { in: 'query', type: 'string', description: 'Etiqueta impressa: TODOS, S ou N.' } */
    /* #swagger.parameters['etiqueta_marketplace'] = { in: 'query', type: 'string', description: 'Tem etiqueta de marketplace: TODOS, S ou N.' } */
    /* #swagger.parameters['etiqueta_correios'] = { in: 'query', type: 'string', description: 'Etiqueta dos Correios impressa (notas com código de rastreamento): TODOS, S ou N.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'EMISSAO, CLIENTE, NUMERO ou VENCIMENTO.', example: 'EMISSAO' } */
    faturamentos.listar(req, res);
});

module.exports = router;
