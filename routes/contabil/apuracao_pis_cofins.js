var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var apuracao = require("../../controllers/contabil/apuracao_fiscal");

/* GET opções do relatório (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, as transações e as séries delas (cada transação com as séries que usa), os tipos (saídas, entradas), os agrupamentos (CST, CFOP) e o período inicial (mês atual). Exige 1051.01 (403).` */
    apuracao.pisCofinsOpcoes(req, res);
});

/* GET itens da apuração (todos ou de um grupo) */
router.get('/itens', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Itens da apuração do PIS/PASEP e da COFINS, um por linha (como o relatório do desktop): nota, modelo, chave, produto, NCM, CFOP, CST, base, alíquota e valor de cada imposto, e se o item não tem os impostos gravados. Sem <code>grupo</code>, todos os itens dos filtros (usado na exportação). Exige 1051.01 (403); 422 com os problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_apuracao_pis_cofins/itens?filial=1&inicio=2026-11-01&fim=2026-11-30&tipo=S&agrupar=cst&grupo=01|01</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa liberada ao usuário (0 ou vazio = todas as liberadas).', example: 1 } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', example: '2026-11-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', example: '2026-11-30' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'S (saídas, pela data de emissão) | E (entradas, pela data de entrada).', example: 'S' } */
    /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'cst | cfop.', example: 'cst' } */
    /* #swagger.parameters['grupo'] = { in: 'query', type: 'string', description: 'Grupo da apuração: &quot;CST do PIS|CST da COFINS&quot; ou o CFOP.', example: '01|01' } */
    /* #swagger.parameters['transacoes'] = { in: 'query', type: 'string', description: 'FILIAL/CODIGO separados por vírgula.', example: '1/5' } */
    /* #swagger.parameters['series'] = { in: 'query', type: 'string', description: 'FILIAL/CODIGO separados por vírgula.', example: '1/1' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500.', example: 50 } */
    apuracao.pisCofinsItens(req, res);
});

/* GET apuração do PIS/PASEP e da COFINS */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Apuração do PIS/PASEP e da COFINS (SAX desktop: Apuração PIS/PASEP e Apuração COFINS): itens de produto das notas (não canceladas, série que gera livro fiscal, transação de saída ou de entrada) somados por CST (par CST do PIS + CST da COFINS) ou por CFOP, com o total dos itens e a base e o valor de cada imposto (de mvto_tributos; sem a base do imposto, a base combinada). Informa quantos itens não têm os impostos gravados. Exige 1051.01 (403); 422 com os problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_apuracao_pis_cofins?filial=1&inicio=2026-11-01&fim=2026-11-30&tipo=S&agrupar=cst</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa liberada ao usuário (0 ou vazio = todas as liberadas).', example: 1 } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Data inicial (AAAA-MM-DD). Período de até um ano.', example: '2026-11-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Data final (AAAA-MM-DD).', example: '2026-11-30' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'S (saídas, pela data de emissão) | E (entradas, pela data de entrada).', example: 'S' } */
    /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'cst | cfop.', example: 'cst' } */
    /* #swagger.parameters['transacoes'] = { in: 'query', type: 'string', description: 'FILIAL/CODIGO separados por vírgula.', example: '1/5' } */
    /* #swagger.parameters['series'] = { in: 'query', type: 'string', description: 'FILIAL/CODIGO separados por vírgula.', example: '1/1' } */
    apuracao.pisCofins(req, res);
});

module.exports = router;
