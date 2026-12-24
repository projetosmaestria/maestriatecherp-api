var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cordilheira = require("../../controllers/contabil/cordilheira");

/* Contábil e Escrita > Exportação > Cordilheira (as rotas fixas ficam antes de /:id) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista os lotes da exportação contábil para o Cordilheira das empresas liberadas; <code>totais</code> soma o filtro. Exige 1070.01 (403).<br><br><b>Exemplo</b>: <code>GET /contabil_cordilheira?filial=1&situacao=A</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número do lote, nome do arquivo ou quem gerou.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas ao usuário).' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A = aberto; E = encerrado.' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Lotes com lançamentos a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Lotes com lançamentos até (AAAA-MM-DD).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_cordilheira/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_cordilheira).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total.' } */
    cordilheira.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado dos lotes do Cordilheira. Exige 1070.01.` */
    cordilheira.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, para os filtros e a geração. Exige 1070.01.` */
    cordilheira.opcoes(req, res);
});

router.get('/arquivos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Arquivos de vários lotes num ZIP (até 200). Exige 1070.01; 409 com os números se algum lote foi gerado no SAX desktop e não tem o arquivo guardado.` */
    /* #swagger.parameters['lotes'] = { in: 'query', type: 'string', required: true, description: 'Números dos lotes, separados por vírgula.', example: '12,13' } */
    cordilheira.arquivos(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O lote: empresa, período, arquivo, situação, quantidade, total, quem gerou e encerrou, e quantos lançamentos foram alterados depois do envio. Exige 1070.01; 404 se não existe ou é de empresa não liberada.` */
    cordilheira.read(req, res);
});

router.get('/:id/lancamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lançamentos que estão no lote, na ordem do arquivo, com as contas e os códigos do Cordilheira. Exige 1070.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número do lançamento ou do lote contábil, histórico, código ou nome da conta.' } */
    cordilheira.lancamentos(req, res);
});

router.get('/:id/contas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Resumo do lote por conta: total a débito e a crédito de cada uma. Exige 1070.01.` */
    cordilheira.contas(req, res);
});

router.get('/:id/arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Arquivo do lote como foi gerado (posições fixas, Windows-1252). Exige 1070.01; 404 se o lote foi gerado ou refeito no SAX desktop.` */
    cordilheira.arquivo(req, res);
});

router.post('/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O que iria em cada arquivo, com os totais, os erros que impedem a geração e os avisos. Não grava nada. Exige 1070.02; 422 se não há lançamentos pendentes no período, com os lotes em que eles estão.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { empresas: [1, 2], data_inicial: '2026-12-01', data_final: '2026-12-31', um_por_dia: 'S' } } */
    cordilheira.previa(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Gera os arquivos e marca os lançamentos: um lote por empresa ou, com um_por_dia = 'S', um por empresa e dia com movimento (até 366 dias e 200 arquivos). Ou gera todos, ou nenhum. Exige 1070.02; 422 com a lista de pendências; 409 se outra pessoa exportou os mesmos lançamentos.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { empresas: [1, 2], data_inicial: '2026-12-01', data_final: '2026-12-31', um_por_dia: 'S' } } */
    cordilheira.gerar(req, res);
});

router.put('/:id/refazer', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Gera de novo o arquivo de um lote aberto, com o mesmo número e os lançamentos pendentes do período (o do lote, se não informado). Exige 1070.02; 409 se está encerrado; 422 se não há lançamentos (o lote continua como estava).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data_inicial: '2026-12-10', data_final: '2026-12-10' } } */
    cordilheira.refazer(req, res);
});

router.post('/:id/encerrar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Encerra o lote já importado no Cordilheira: ele não pode mais ser refeito nem excluído. Exige 1070.04.` */
    cordilheira.encerrar(req, res);
});

router.post('/:id/reabrir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Reabre um lote encerrado. Exige 1070.05.` */
    cordilheira.reabrir(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui um ou mais lotes abertos (números separados por vírgula) e devolve os lançamentos para a fila. Exige 1070.03; 409 com os encerrados, e nenhum é excluído.` */
    cordilheira.delete(req, res);
});

module.exports = router;
