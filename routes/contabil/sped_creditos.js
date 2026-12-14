var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var creditos = require("../../controllers/contabil/sped_creditos");

/* GET regras de crédito do SPED Fiscal */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Lista as regras de crédito do SPED Fiscal (principal.sped_fiscal_creditos) das empresas liberadas ao usuário: por empresa, transação de entrada, série e CFOP, se o ICMS, o ICMS ST e o IPI das notas de entrada são creditados no arquivo (sem regra, os três são creditados). Exige 692.01 (403).<br><br>
        <b>Exemplo</b>: <code>GET /contabil_sped_creditos?filial=1&texto=1.102</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código ou nome da transação, série, CFOP (com ou sem ponto) ou descrição do CFOP.', example: '1.102' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas ao usuário).', example: 1 } */
    /* #swagger.parameters['creditar_icms'] = { in: 'query', type: 'string', description: 'S = creditam o ICMS; N = não creditam.', example: 'N' } */
    /* #swagger.parameters['creditar_icmsst'] = { in: 'query', type: 'string', description: 'S ou N.' } */
    /* #swagger.parameters['creditar_ipi'] = { in: 'query', type: 'string', description: 'S ou N.' } */
    /* #swagger.parameters['fora_da_transacao'] = { in: 'query', type: 'string', description: 'S = série ou CFOP que não estão mais na transação.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_sped_creditos/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_sped_creditos).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total (contagem do filtro avançado).' } */
    creditos.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado das regras de crédito do SPED Fiscal. Exige 692.01.` */
    creditos.filtros(req, res);
});

/* GET opções do formulário (antes de /:id) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Opções do formulário da regra de crédito: empresas liberadas, transações de entrada da empresa com as séries e os CFOPs de cada uma (cada CFOP da transação em 1.xxx, 2.xxx e 3.xxx, como o desktop) e todas as séries da empresa. Exige 692.01; empresa não liberada responde 404.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (padrão: a primeira liberada).', example: 1 } */
    creditos.opcoes(req, res);
});

/* GET regra */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Regra de crédito com os avisos de conferência (série ou CFOP que não estão mais na transação). Exige 692.01; 404 se não existe ou é de empresa não liberada.` */
    creditos.read(req, res);
});

/* POST regra */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Inclui a regra de crédito. Exige 692.02 (403). 422 com todos os problemas (empresa, transação de entrada da empresa, série da empresa e CFOP de entrada existentes; pelo menos um dos três créditos desmarcado); 404 com empresa não liberada; 409 se já existe regra para a mesma empresa, transação, série e CFOP. Série ou CFOP fora da transação são aceitos e voltam em <code>avisos</code>.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, transacao: 2, serie: 1, cfop: '1.102', creditar_icms: 'S', creditar_icmsst: 'N', creditar_ipi: 'N', icmsst_outras_despesas: 'S', ipi_outras_despesas: 'N' } } */
    creditos.create(req, res);
});

/* PUT regra */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Altera a regra de crédito (mesmo corpo da inclusão). Exige 692.03 (403); 404, 409 e 422 como na inclusão.` */
    creditos.update(req, res);
});

/* DELETE regra(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil - SPED Fiscal'] */
    /* #swagger.description = `Exclui uma ou várias regras (códigos separados por vírgula), tudo ou nada: 404 se alguma não existe ou é de empresa não liberada (nada é excluído). Exige 692.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /contabil_sped_creditos/3,4</code>` */
    creditos.delete(req, res);
});

module.exports = router;
