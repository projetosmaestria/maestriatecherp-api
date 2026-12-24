var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var regra = require("../../controllers/geral/regra_fcp");

/* GET regras de FCP */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as regras de tributação do FCP (Fundo de Combate à Pobreza) na ordem de prioridade do SAX (específica, condicional, geral). Exige a permissão 391.01.<br><br>
        <b>Exemplo</b>: <code>GET /regra_fcp?texto=RJ</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição, UF de destino ou o código.', example: 'RJ' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /regra_fcp/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'uf_dest,produtos' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}]. Sem ordem, usa a prioridade do SAX.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todas.', example: 100 } */
    regra.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de regras de FCP.` */
    regra.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas fixas do formulário (transações, UFs, atividades, aplicações, bases e os 10 tipos de produto).` */
    regra.opcoes(req, res);
});

router.get('/produtos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca de produtos (descrição, nº do fabricante, nº original ou código) para a aplicação específica.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'cadeira' } */
    regra.produtos(req, res);
});

router.get('/grupos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca de grupos de produtos (aplicação condicional e específica).` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'moveis' } */
    regra.grupos(req, res);
});

router.get('/subgrupos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Subgrupos de um grupo de produtos (aplicação condicional).` */
    /* #swagger.parameters['grupo'] = { in: 'query', type: 'string', description: 'Código do grupo.', example: '3' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'cozinha' } */
    regra.subgrupos(req, res);
});

router.get('/marcas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca de marcas de produtos (aplicação condicional).` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'tramontina' } */
    regra.marcas(req, res);
});

router.get('/classificacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca de classificações fiscais (NCM, descrição ou código) para a aplicação condicional e específica.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: '9403' } */
    regra.classificacoes(req, res);
});

/* GET regra de FCP */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna a regra de FCP com as condições do produto e os itens da aplicação específica.` */
    regra.read(req, res);
});

/* PUT regra de FCP */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a regra de FCP (regra e itens na mesma transação). 200 gravada; 202 programada ou aguardando aprovação; 409 se já há alteração pendente. Não aceita outra regra com as mesmas condições para os mesmos produtos. Exige a permissão 391.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'FCP RJ 2%', tipo_trans: 'V', uf_dest: 'RJ', contribuinte: '*', consumidor_final: 'S', atividade_empresa: '*', aplic_prod: 'C', grupo: '3', subgrupo: 0, marca: '', class_fiscal: '', tipo_prod: [7, 8], aliquota: '2.00', base_aliquota: 'BASE_ICMS', somar_total_nota: 'N' } } */
    regra.update(req, res);
});

/* POST regra de FCP */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma regra de FCP (regra e itens na mesma transação). Também recebe vigencia_inicio (AAAA-MM-DD, vazio = hoje) e simulacao (comprovante de POST /regra_imposto/FCP/simular, obrigatório para o contador). 201 gravada; 202 programada para a data ou aguardando aprovação. Exige a permissão 391.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'FCP RJ 2%', tipo_trans: 'V', uf_dest: 'RJ', aplic_prod: 'E', subaplic_prod: 'P', itens: ['12', '15'], aliquota: '2.00', base_aliquota: 'BASE_ICMSST_DIFAL', somar_total_nota: 'S' } } */
    regra.create(req, res);
});

/* DELETE regra(s) de FCP */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias regras (códigos separados por vírgula) com os itens, tudo ou nada: se alguma estiver gravada em vendas, espelhos de nota ou orçamentos, responde 409 com a lista em bloqueados e nada é excluído. Exige a permissão 391.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /regra_fcp/3,4</code>` */
    regra.delete(req, res);
});

module.exports = router;
