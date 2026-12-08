var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var receita = require("../../controllers/contabil/plano_contabil_receita");

/* GET plano contábil da Receita Federal */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista as contas do plano de contas referencial da Receita Federal (principal.plano_contabil_receita), em ordem de código. Só consulta: o vínculo com a empresa é a conta da Receita escolhida no plano financeiro (<code>receita_id</code> em PUT /plano_financeiro/:id).<br><br>
        <b>Exemplo</b>: <code>GET /plano_contabil_receita?texto=3.01.01&tipo=A&ligada=S</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Começo do código (com ou sem pontos), parte da descrição, das orientações ou o código da conta superior.', example: '3.01.01' } */
    /* #swagger.parameters['sem_orientacoes'] = { in: 'query', type: 'string', description: '1 = a busca por texto não olha as orientações (modal de busca).' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'A = analíticas; S = sintéticas (grupos).', example: 'A' } */
    /* #swagger.parameters['natureza'] = { in: 'query', type: 'string', description: '1 = Ativo; 2 = Passivo; 3 = Patrimônio líquido; 4 = Resultado.', example: '4' } */
    /* #swagger.parameters['ligada'] = { in: 'query', type: 'string', description: 'S = ligadas a conta do plano financeiro; N = sem ligação.', example: 'S' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estas contas (IDs separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /plano_contabil_receita/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/plano_contabil_receita).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total (contagem do filtro avançado).' } */
    receita.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado do plano contábil da Receita Federal.` */
    receita.filtros(req, res);
});

/* GET conta */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Conta do plano da Receita pelo ID, com o caminho (contas superiores), a quantidade de subcontas e as contas do plano financeiro ligadas.` */
    receita.read(req, res);
});

/* GET resumo (prévia) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Prévia da conta na listagem: a mesma resposta de GET /plano_contabil_receita/:id.` */
    receita.read(req, res);
});

module.exports = router;
