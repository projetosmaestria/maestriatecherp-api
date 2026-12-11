var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var vencDesc = require("../../controllers/financeiro/vencimento_desconto");

/* GET vencimentos/descontos */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os vencimentos/descontos do holerite, pela descrição, com os códigos de cada sistema de folha (<code>referencias</code>, com <code>outros</code> = outros eventos ligados ao mesmo código no mesmo sistema). <code>resumo</code> traz quantos vencimentos e descontos atendem à busca.<br><br>
        <b>Exemplo</b>: <code>GET /vencimento_desconto?texto=salario&tipo=V</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição (todas precisam aparecer), ou o código, a referência ou o código num sistema de folha.', example: 'salario' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'V (vencimentos) ou D (descontos).', example: 'V' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /vencimento_desconto/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'holerites,repetido' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos (até 20.000).', example: 100 } */
    vencDesc.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (tipos e sistemas de folha) e filtros prontos do filtro avançado dos vencimentos/descontos.` */
    vencDesc.filtros(req, res);
});

/* GET vencimento/desconto */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um vencimento/desconto com os códigos nos sistemas de folha e quantos holerites o usam.` */
    vencDesc.read(req, res);
});

/* PUT vencimento/desconto */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o evento e regrava os códigos nos sistemas de folha. Um código novo já ligado a outro evento no mesmo sistema é recusado. Devolve <code>avisos</code> (ex.: tipo trocado num evento usado em holerites). Exige a permissão 139.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'SALARIO', referencia: '30', tipo: 'V', referencias: [{ codigo: '0001', descricao: 'SALARIO BASE', sistema: 1 }] } } */
    vencDesc.update(req, res);
});

/* POST vencimento/desconto */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um vencimento/desconto. Descrição obrigatória (até 50, sem repetir), referência até 10, tipo V ou D; cada código de sistema (até 10) com descrição (até 50) e sistema de folha, sem repetir código no mesmo sistema. Textos gravados em maiúsculas. Exige a permissão 139.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'SALARIO', referencia: '30', tipo: 'V', referencias: [{ codigo: '0001', descricao: 'SALARIO BASE', sistema: 1 }] } } */
    vencDesc.create(req, res);
});

/* DELETE vencimento(s)/desconto(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários eventos (códigos separados por vírgula) com os códigos nos sistemas de folha, tudo ou nada: se algum for usado em holerites, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 139.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /vencimento_desconto/12,13</code>` */
    vencDesc.delete(req, res);
});

module.exports = router;
