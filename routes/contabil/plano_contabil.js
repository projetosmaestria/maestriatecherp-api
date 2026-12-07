var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var plano = require("../../controllers/contabil/plano_contabil");

/* GET plano contábil */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista as contas do plano contábil (principal.plano_contabil), em ordem de código contábil, com a conta superior pelo código e o titular gravado.<br><br>
        <b>Exemplo</b>: <code>GET /plano_contabil?texto=01.01&tipo_conta=A&ativa=S</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Parte do nome, começo do código contábil (com ou sem pontos) ou o código reduzido.', example: '01.01' } */
    /* #swagger.parameters['tipo_conta'] = { in: 'query', type: 'string', description: 'A = Ativo; P = Passivo; R = Resultado; L = Patrimônio líquido; C = Compensação.', example: 'A' } */
    /* #swagger.parameters['deb_cre'] = { in: 'query', type: 'string', description: 'D = devedora; C = credora; N = não informada.', example: 'D' } */
    /* #swagger.parameters['ativa'] = { in: 'query', type: 'string', description: 'S = ativas; N = inativas.', example: 'S' } */
    /* #swagger.parameters['ana_sin'] = { in: 'query', type: 'string', description: 'A = analíticas; S = sintéticas.', example: 'A' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes códigos reduzidos (separados por vírgula), para relatórios dos selecionados.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /plano_contabil/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/plano_contabil).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total (contagem do filtro avançado).' } */
    plano.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado do plano contábil.` */
    plano.filtros(req, res);
});

/* GET opções da tela (antes de /:id) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Parâmetro do plano idêntico ao financeiro (<code>plano_identico</code>: com ele, incluir, alterar e excluir ficam bloqueados), máscara do código e listas do cadastro.` */
    plano.opcoes(req, res);
});

/* POST ações (antes de /:id) */
router.post('/atualizar_titular', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Atualizar titular das contas: titular (conta superior pelo código), nível e sintética de todas as contas, numa transação. Exige 064.03 (403). Com <code>?simular=1</code> devolve o que mudaria sem gravar.` */
    plano.atualizarTitular(req, res);
});

router.post('/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Sincronizar com o plano financeiro (só com o plano idêntico): atualiza e inclui as contas copiadas do plano financeiro e liga as contas do financeiro à cópia, sem apagar nada. Exige 064.03 (403); 409 com o plano idêntico desligado. Com <code>?simular=1</code> não grava.` */
    plano.sincronizar(req, res);
});

router.post('/gerar_identico', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Gerar plano contábil idêntico ao plano financeiro: apaga e recria o plano contábil, numa transação. Exige 174.01 (403); 409 quando alguma conta contábil em uso não existe no plano financeiro ou o financeiro tem código repetido. Com <code>?simular=1</code> não grava.` */
    plano.gerarIdentico(req, res);
});

router.post('/ajustar_estrutura', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Ajustar a estrutura do código ao padrão 00.00.000.000.0000.0000 (zeros à esquerda em cada grupo). Exige 064.03 (403); 409 se dois códigos ficarem iguais. Com <code>?simular=1</code> não grava.` */
    plano.ajustarEstrutura(req, res);
});

/* GET conta */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Conta contábil pelo código reduzido, com a quantidade de subcontas e as contas do plano financeiro ligadas.` */
    plano.read(req, res);
});

/* GET resumo (prévia) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Prévia da conta: caminho (contas superiores), subcontas, plano financeiro ligado e movimento nos lotes contábeis das empresas liberadas ao usuário.` */
    plano.resumo(req, res);
});

/* POST conta */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui a conta (corpo: <code>{ cod_contabil, nome, tipo_conta, deb_cre, ativa, cod_relacional, relatorios }</code>). Exige 064.02 (403); 409 com o plano idêntico; 422 com os problemas (padrão do código, conta superior, código repetido).` */
    plano.create(req, res);
});

/* PUT conta */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera a conta. Exige 064.03 (403); 409 com o plano idêntico; 422 com os problemas (o código só muda em conta sem subcontas).` */
    plano.update(req, res);
});

/* DELETE conta(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui uma ou várias contas (códigos reduzidos separados por vírgula), tudo ou nada: 409 com as que têm subcontas ou estão em uso (lançamentos, saldos, plano financeiro, parâmetros). Exige 064.06; 409 com o plano idêntico.<br><br>
        <b>Exemplo</b>: <code>DELETE /plano_contabil/31,32</code>` */
    plano.delete(req, res);
});

module.exports = router;
