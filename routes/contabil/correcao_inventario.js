var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var correcao = require("../../controllers/contabil/correcao_inventario");

/* GET correções */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista os lançamentos de correção do inventário para o SPED (mvto_produtos com TIPO I: as diferenças do bloco K280 gravadas em Inventários e as correções lançadas à mão) dos inventários das empresas liberadas ao usuário, com o inventário (número, empresa, período e situação), o produto, entrada/saída, quantidade, unidade e fatores. O lançamento cujo inventário não existe mais só aparece para supervisor.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_correcao_inventario?inventario=12&ent_sai=S</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código do produto, número do inventário ou do lançamento, data da correção (dd/mm/aaaa) ou palavras da descrição/referência do produto.', example: 'parafuso' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa do inventário.', example: 1 } */
    /* #swagger.parameters['inventario'] = { in: 'query', type: 'integer', description: 'Número do inventário.', example: 12 } */
    /* #swagger.parameters['ent_sai'] = { in: 'query', type: 'string', description: 'E = entrada; S = saída.', example: 'S' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Data da correção a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data da correção até (AAAA-MM-DD).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_correcao_inventario/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_correcao_inventario).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total (contagem do filtro avançado).' } */
    correcao.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado da listagem de correções do inventário SPED.` */
    correcao.filtros(req, res);
});

/* GET opções da tela (antes de /:id) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário com as casas decimais da quantidade, o último inventário encerrado delas (o que o cadastro abre) e a data de hoje.` */
    correcao.opcoes(req, res);
});

/* GET produto como item do inventário (antes de /:id) */
router.get('/produto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O produto como item do inventário: descrição, referência, quantidade no inventário e a unidade padrão de entrada (sigla, item e fatores). 404 se o inventário não existe ou a empresa não é liberada; 422 se o produto não é item do inventário.` */
    /* #swagger.parameters['inventario'] = { in: 'query', type: 'integer', description: 'ID do inventário.', example: 7 } */
    /* #swagger.parameters['produto'] = { in: 'query', type: 'integer', description: 'Código do produto.', example: 101 } */
    correcao.produto(req, res);
});

/* GET lançamento */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O lançamento (pelo número) com o inventário e a quantidade do produto no inventário. 404 se não existe ou a empresa do inventário não é liberada ao usuário.` */
    correcao.read(req, res);
});

/* POST lançamento */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui a correção no inventário encerrado. Corpo: <code>{ inventario_id, produto, quantidade (maior que zero), ent_sai: 'E' | 'S', data_mvto (até a data final do inventário) }</code>. O produto precisa ser item do inventário e ter a unidade padrão de entrada (gravada no lançamento). Exige 096.02 (403); 422 com os problemas; 409 se o número do inventário se repete em outra empresa. Responde 201 com <code>{ codigo, registro }</code>.` */
    correcao.create(req, res);
});

/* PUT lançamento */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera a correção (o mesmo corpo da inclusão). Mantém a unidade do lançamento quando o produto não muda; ao trocar de inventário, o item é renumerado. Exige 096.03 (403); 422 com os problemas; 409 se o lançamento já foi usado no bloco K do SPED.` */
    correcao.update(req, res);
});

/* DELETE lançamento(s) */
router.delete('/:ids', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui um ou vários lançamentos (números separados por vírgula), tudo ou nada: 404 se algum não existe; 409 com os já usados no bloco K do SPED. Exige 096.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /contabil_correcao_inventario/31,32</code>` */
    correcao.delete(req, res);
});

module.exports = router;
