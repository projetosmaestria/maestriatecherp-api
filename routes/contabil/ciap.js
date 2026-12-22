var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ciap = require("../../controllers/contabil/ciap");

/* Contábil e Escrita > SPED > CIAP (as rotas fixas ficam antes de /:id) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Lista os bens do CIAP (sped_efd.prod_ciap) das empresas liberadas, com as parcelas geradas e já usadas em SPED, o saldo a apropriar e a situação (N sem crédito, P sem parcelas, A apropriando, E encerrado, B baixado); <code>totais</code> soma o filtro. Exige 398.01 (403).<br><br><b>Exemplo</b>: <code>GET /contabil_ciap?filial=1&situacao=A</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Produto, código do bem, número da nota, chave de acesso ou fornecedor.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas ao usuário).' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'N, P, A, E ou B (várias separadas por vírgula).' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Entrada a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Entrada até (AAAA-MM-DD).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_ciap/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_ciap).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total.' } */
    ciap.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado do CIAP. Exige 398.01.` */
    ciap.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Empresas liberadas ao usuário, para os filtros e o cadastro do CIAP. Exige 398.01, 398.02 ou 398.03.` */
    ciap.opcoes(req, res);
});

router.get('/periodo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `CIAP do mês: parcelas de cada bem com crédito, índice de participação (saídas tributadas mais exportação, divididas pelo total das saídas do espelho fiscal, sem as devoluções) e o crédito que vai para a apuração do ICMS no bloco G e no E111. Exige 399.01 ou 383.01.<br><br><b>Exemplo</b>: <code>GET /contabil_ciap/periodo?filial=1&ano=2026&mes=11</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.' } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', description: 'Ano.' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', description: 'Mês (1 a 12).' } */
    ciap.periodo(req, res);
});

router.get('/pendentes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Itens de Patrimônio com ICMS ou diferencial de alíquota, das notas de entrada do espelho fiscal no período, que ainda não estão no CIAP (o que POST /contabil_ciap/sincronizar vai incluir). Exige 398.02.` */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas separadas por vírgula.' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Entrada a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Entrada até (AAAA-MM-DD).' } */
    ciap.pendentes(req, res);
});

router.get('/nota/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Dados e itens de uma nota de compra, para preencher o cadastro do bem. Exige 398.02 ou 398.03; 404 se a nota é de empresa não liberada.` */
    ciap.nota(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Bem do CIAP com as parcelas, a baixa e os avisos do que falta para o SPED Fiscal. Exige 398.01; 404 se não existe ou é de empresa não liberada.` */
    ciap.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Inclui um bem. Exige 398.02. 422 com todos os problemas; 409 se o item da nota já está no CIAP. Com <code>creditar: S</code>, as parcelas são geradas na hora.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, produto: 10, nota: 100, numero_nf: 1234, chave: '', serie: 1, fornecedor: 5, data_emissao: '2026-11-03', data_entrada: '2026-11-05', item: 1, quantidade: 1, unidade: 'UN', valor_icms: 4800, valor_difal: 0, total_parcelas: 48, creditar: 'S', plano: 20, centro: 3 } } */
    ciap.create(req, res);
});

router.post('/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Inclui os bens pendentes do espelho fiscal no período, sem crédito. Exige 398.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filiais: [1], data_inicial: '2026-11-01', data_final: '2026-11-30' } } */
    ciap.sincronizar(req, res);
});

router.post('/creditar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Ativa ou desativa o crédito de um ou vários bens, tudo ou nada (422 com o que falta em cada um). Ao ativar, gera as parcelas de quem não tem. Exige 398.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: ['abc'], creditar: 'S' } } */
    ciap.creditar(req, res);
});

router.post('/parcelas/gerar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Gera de novo as parcelas ainda não usadas em SPED: a diferença de centavos fica na última. Um bem exige 399.05; vários, ou <code>todos: true</code> com a empresa (bens com crédito e sem parcelas), 399.06.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: ['abc'] } } */
    ciap.gerar(req, res);
});

router.put('/parcelas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Altera os valores e o tipo de uma parcela ainda não usada em SPED (409 se usada). Exige 399.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { valor_icms: 100, valor_difal: 0, tipo: 'SI' } } */
    ciap.parcelaUpdate(req, res);
});

router.post('/parcelas/:id/duplicar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Copia os valores da parcela para a do mês seguinte, criando-a se não existir. Exige 399.02.` */
    ciap.parcelaDuplicar(req, res);
});

router.delete('/parcelas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Exclui uma parcela ainda não usada em SPED (409 se usada). Exige 399.04.` */
    ciap.parcelaDelete(req, res);
});

router.post('/indice', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Grava o índice e os totais do mês nas parcelas ainda não usadas. Exige 399.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2026, mes: 11 } } */
    ciap.indice(req, res);
});

router.post('/:id/baixa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Baixa o bem: AT venda ou transferência (exige a nota de saída), PE perda ou OT outra saída. As parcelas seguintes ainda não usadas são retiradas; <code>apropriar: S</code> mantém a do mês da baixa. Exige 399.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { tipo: 'AT', data: '2026-11-20', nota: 200, apropriar: 'N' } } */
    ciap.baixar(req, res);
});

router.delete('/:id/baixa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Desfaz a baixa ainda não entregue em SPED e gera de novo as parcelas. Exige 399.04.` */
    ciap.desfazerBaixa(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Altera o bem. Exige 398.03. Com parcela já usada em SPED, não muda empresa, produto, nota, item, entrada, valores nem número de parcelas (409).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { centro: 3, plano: 20, creditar: 'S' } } */
    ciap.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Exclui um ou vários bens (códigos separados por vírgula), tudo ou nada: 409 com os que têm parcela em SPED entregue. Exige 398.04.` */
    ciap.delete(req, res);
});

module.exports = router;
