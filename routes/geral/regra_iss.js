var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var regra = require("../../controllers/geral/regra_iss");

/* GET regras de ISS */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as regras de tributação do ISS na ordem de prioridade do SAX (aplicação específica antes da geral). Exige a permissão 1020.01.<br><br>
        <b>Exemplo</b>: <code>GET /regra_iss?texto=PR</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição, UF (emitente ou destinatário) ou o código.', example: 'PR' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /regra_iss/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'uf_emit,aplicacao_cidade' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}]. Sem ordem, usa a prioridade do SAX.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todas.', example: 100 } */
    regra.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de regras de ISS.` */
    regra.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas fixas do formulário e os recursos do banco desta empresa (recursos.cidades, recursos.tributacao).` */
    regra.opcoes(req, res);
});

router.get('/lista_servicos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca na lista de serviços da LC 116 (código 01.01, número ou palavras da descrição).` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: '14.01' } */
    regra.listaServicos(req, res);
});

router.get('/tributacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Códigos de tributação do município de um item da lista de serviços.` */
    /* #swagger.parameters['item'] = { in: 'query', type: 'integer', description: 'Código interno do item da lista de serviços.', example: 52 } */
    regra.tributacoes(req, res);
});

router.get('/municipios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca de municípios (nome, UF ou código IBGE) para a aplicação específica nas cidades.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'londrina' } */
    regra.municipios(req, res);
});

router.get('/servicos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca de serviços para a aplicação específica.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'instalacao' } */
    regra.servicos(req, res);
});

router.get('/grupos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca de grupos de serviços para a aplicação específica.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'manutencao' } */
    regra.grupos(req, res);
});

router.get('/filiais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Filiais ativas liberadas para o usuário (aplicação específica por filial).` */
    regra.filiais(req, res);
});

/* GET regra de ISS */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna a regra de ISS com os itens (serviços, grupos ou filiais) e as cidades. Na aplicação por filiais vêm só as liberadas ao usuário (itens_ocultos = quantas são as outras).` */
    regra.read(req, res);
});

/* PUT regra de ISS */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a regra de ISS (regra, itens e cidades na mesma transação). 200 gravada; 202 programada ou aguardando aprovação; 409 se já há alteração pendente. Responsável tomador = reter ISS. Não aceita outra regra com as mesmas condições para os mesmos serviços e cidades. As filiais ocultas continuam na regra. Exige a permissão 1020.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'PR 2%', tipo_trans: 'V', uf_emit: 'PR', regime_emit: 'N', aplic_serv: 'E', subaplic_serv: 'S', itens: ['12'], aplicacao_cidade: 'ESPECIFICA', cidades: [{ codigo_ibge: '4113700', codigo_servico_municipio: '', codigo_beneficio_municipio: '' }], aliq_issqn: '2.00', resp_retencao_iss: 'T', item_lista_servico: 52, tributacao_municipio_id: 0, situacao_iss_londrina: 'TP' } } */
    regra.update(req, res);
});

/* POST regra de ISS */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma regra de ISS (regra, itens e cidades na mesma transação). Também recebe vigencia_inicio (AAAA-MM-DD, vazio = hoje) e simulacao (comprovante de POST /regra_imposto/ISS/simular, obrigatório para o contador). 201 gravada; 202 programada para a data ou aguardando aprovação. Exige a permissão 1020.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'PR 2%', tipo_trans: 'V', uf_emit: 'PR', regime_emit: 'N', aplic_serv: 'G', aplicacao_cidade: 'GERAL', aliq_issqn: '2.00', resp_retencao_iss: 'P', item_lista_servico: 52 } } */
    regra.create(req, res);
});

/* DELETE regra(s) de ISS */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias regras (códigos separados por vírgula) com itens e cidades, tudo ou nada: se alguma estiver em ordens de serviço, orçamentos, pré-notas ou importações, responde 409 com a lista em bloqueados e nada é excluído. Exige a permissão 1020.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /regra_iss/3,4</code>` */
    regra.delete(req, res);
});

module.exports = router;
