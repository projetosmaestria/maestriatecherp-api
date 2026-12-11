var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var historico = require("../../controllers/contabil/historico");

/* GET históricos contábeis */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista os históricos contábeis (principal.contabil_historico): textos padrão dos lançamentos contábeis, compartilhados por todas as empresas.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_historico?texto=aluguel</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código, parte da descrição ou do código relacional.', example: 'aluguel' } */
    /* #swagger.parameters['imprimir_descricao'] = { in: 'query', type: 'string', description: 'S = imprimem a descrição antes do complemento; N = não imprimem.', example: 'S' } */
    /* #swagger.parameters['em_uso'] = { in: 'query', type: 'string', description: 'S = usados em lançamentos, lotes, contas movimento ou parâmetros; N = sem uso.', example: 'N' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_historico/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/historicos_contabeis).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total (contagem do filtro avançado).' } */
    historico.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de históricos contábeis.` */
    historico.filtros(req, res);
});

/* GET histórico */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Histórico com onde é usado (<code>uso</code>: lançamentos, lotes, contas movimento, parâmetros da integração contábil por empresa e históricos por serviço da imobiliária) e o aviso de código relacional repetido. 404 se não existe.` */
    historico.read(req, res);
});

/* POST histórico */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui o histórico (corpo: <code>{ descricao, cod_relacional, imprimir_descricao }</code>). Exige 172.01 (403); 422 com os problemas (descrição vazia, longa ou repetida). Código relacional repetido não impede: volta em <code>aviso</code>.` */
    historico.create(req, res);
});

/* PUT histórico */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera descrição, código relacional e "imprimir descrição" do histórico. Exige 172.01 (403); 422 com os problemas.` */
    historico.update(req, res);
});

/* DELETE histórico(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui um ou vários históricos (códigos separados por vírgula), tudo ou nada: 409 com os que estão em uso (lançamentos, lotes, contas movimento ou parâmetros). Exige 172.01.<br><br>
        <b>Exemplo</b>: <code>DELETE /contabil_historico/3,4</code>` */
    historico.delete(req, res);
});

module.exports = router;
