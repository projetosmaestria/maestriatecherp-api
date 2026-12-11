var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo_administracao = require("../../controllers/imobiliaria/tipo_administracao");

/* GET tipos de administração */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os tipos de administração dos imóveis (box_tipoadmin) das empresas liberadas ao usuário, com a quantidade de imóveis de cada um.<br><br>
        <b>Exemplo</b>: <code>GET /tipo_administracao?tipo=A&filial=1</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome da empresa, &quot;Própria&quot;/&quot;Administrada&quot;, código do tipo ou da empresa.', example: 'administrada' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'P (Própria) ou A (Administrada).', example: 'A' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da empresa.', example: 1 } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /tipo_administracao/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'data_alteracao' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;filial&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    tipo_administracao.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de tipos de administração.` */
    tipo_administracao.filtros(req, res);
});

/* GET empresas do formulário (antes de /:id) */
router.get('/empresas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário, com os tipos que cada uma já tem (<code>tipos: { P: código, A: código }</code>) e a empresa do login em <code>padrao</code>.` */
    tipo_administracao.empresas(req, res);
});

/* GET tipo de administração */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um tipo de administração com as opções, as datas e a quantidade de imóveis. Tipo de empresa não liberada ao usuário responde 404.` */
    tipo_administracao.read(req, res);
});

/* PUT tipo de administração */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a empresa e as opções (S/N) do tipo. O tipo (Própria/Administrada) não muda. Opções que dependem de outra desligada são gravadas como N. Exige a permissão 444.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, aluguel_gerar_receber: 'S', aluguel_contabilizar_recebimento: 'S', repasse_gerar: 'S', repasse_contabilizar_pagamento: 'S', taxa_contabilizar_repasse: 'N' } } */
    tipo_administracao.update(req, res);
});

/* POST tipo de administração */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um tipo de administração: tipo P ou A e empresa liberada ao usuário obrigatórios, um de cada tipo por empresa (422 com a lista dos problemas). Exige a permissão 444.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { tipo: 'A', filial: 1, aluguel_gerar_receber: 'S', aluguel_contabilizar_recebimento: 'S', repasse_gerar: 'S', repasse_contabilizar_pagamento: 'S', taxa_contabilizar_repasse: 'S' } } */
    tipo_administracao.create(req, res);
});

/* DELETE tipo(s) de administração */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários tipos (códigos separados por vírgula), tudo ou nada: se algum for usado em imóveis ou sub-imóveis, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 444.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /tipo_administracao/3,4</code>` */
    tipo_administracao.delete(req, res);
});

module.exports = router;
