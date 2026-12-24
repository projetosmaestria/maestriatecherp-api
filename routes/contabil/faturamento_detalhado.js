var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var faturamento = require("../../controllers/contabil/faturamento_detalhado");

/* Contábil e Escrita > Escrita fiscal > Apurações > Faturamento detalhado (as rotas fixas ficam antes de /:id) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Notas de entrada e de saída do período, com os valores e os impostos de cada uma. O imposto é a soma dos itens ou, sem valor neles, o da nota; <code>divergencias</code> traz os impostos em que os dois são diferentes. <code>totais</code> soma entradas, saídas e geral, sem as canceladas. IBS e CBS só têm valor nas notas emitidas a partir de 2027. Exige 021.01 (403); 422 sem o período ou com mais de 366 dias.<br><br><b>Exemplo</b>: <code>GET /contabil_faturamento_detalhado?data_inicial=2026-12-01&data_final=2026-12-31&operacao=S</code>` */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', required: true, description: 'Data de saída/entrada a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', required: true, description: 'Data de saída/entrada até (AAAA-MM-DD).' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas ao usuário).' } */
    /* #swagger.parameters['operacao'] = { in: 'query', type: 'string', description: 'E = entradas; S = saídas.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'Tipo da transação: V venda, C compra, D devolução, T transferência, H conhecimento de transporte, L complemento, P permuta, O outra.' } */
    /* #swagger.parameters['cancelada'] = { in: 'query', type: 'string', description: 'S = só canceladas; N = sem as canceladas.' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número da nota, nome ou CPF/CNPJ do cliente ou fornecedor.' } */
    /* #swagger.parameters['codigos'] = { in: 'query', type: 'string', description: 'Só estas notas (códigos internos separados por vírgula, até 1.000).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_faturamento_detalhado/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só a quantidade.' } */
    faturamento.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado do faturamento detalhado. Exige 021.01.` */
    faturamento.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário e tipos de transação, para os filtros. Exige 021.01.` */
    faturamento.opcoes(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `A nota com os itens e cada imposto em três valores: o da nota, a soma dos itens e o que vale no relatório. Exige 021.01; 404 se não existe ou é de empresa não liberada.` */
    faturamento.read(req, res);
});

module.exports = router;
