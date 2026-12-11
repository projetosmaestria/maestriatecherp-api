var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var caixa_padrao = require("../../controllers/vendas/caixa_padrao");

/* GET caixas padronizadas */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as caixas padronizadas (caixas de embalagem com medidas fixas, por empresa) das empresas liberadas ao usuário. Exige 1036.01 (Consultar); sem paginação (<code>limit=-1</code>, usado pela exportação) exige também 1036.05 (Relatórios). Cada registro traz <code>id</code>, <code>empresa_id</code>, <code>empresa_nome</code>, <code>codigo</code>, <code>nome</code>, <code>comprimento</code>, <code>largura</code>, <code>altura</code> (cm), <code>tara</code> (kg ou null), <code>ativo</code> (S/N), <code>medidas</code> (texto C × L × A), <code>volume_litros</code>, <code>data_cadastro</code> e <code>data_alteracao</code>.<br><br>
        <b>Exemplo</b>: <code>GET /caixa_padrao?empresa=1&ativo=S&texto=grade</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras no nome ou no código (todas precisam aparecer), ou o código interno.', example: 'grade' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa (filial).', example: 1 } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ativas, N inativas, vazio todas.', example: 'S' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /caixa_padrao/filtros; 422 se inválido.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (validadas pelo catálogo).', example: 'nome,medidas,tara' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos (exige 1036.05).', example: 100 } */
    caixa_padrao.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (empresas liberadas) e filtros prontos do filtro avançado das caixas padronizadas (1036.01).` */
    caixa_padrao.filtros(req, res);
});

/* GET caixas ativas de uma empresa (antes de /:id) */
router.get('/ativas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Caixas padronizadas <b>ativas</b> da empresa, para escolher a caixa de cada volume (conferência do SAX Separação). Não exige a permissão do cadastro; empresa não liberada ao usuário devolve a lista vazia. Ordem: código (numérico quando for número) e nome.<br><br>
        Resposta: <code>{ empresa, total, data: [{ id, empresa_id, codigo, nome, comprimento, largura, altura, tara, volume_litros, descricao }] }</code> — medidas em cm, <code>tara</code> (peso da caixa vazia) em kg ou null, <code>descricao</code> pronta para a lista (ex.: "Nº 1 Tapa sol (253 × 41 × 55 cm)").<br><br>
        <b>Exemplo</b>: <code>GET /caixa_padrao/ativas?empresa=1</code>` */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, description: 'Empresa (filial); 422 sem ela.', example: 1 } */
    caixa_padrao.ativas(req, res);
});

/* GET caixa padronizada */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma caixa padronizada (1036.01); 404 se não existe ou é de empresa não liberada ao usuário.` */
    caixa_padrao.read(req, res);
});

/* POST caixa padronizada */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma caixa padronizada (1036.02). Empresa liberada obrigatória; nome obrigatório, como digitado, sem repetir na empresa (sem diferenciar maiúsculas); código opcional sem repetir na empresa; comprimento, largura e altura em cm maiores que zero; tara (kg) opcional. 422 com a lista dos problemas em <code>erros</code>.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { empresa_id: 1, codigo: '13', nome: 'Nº 13 Grade maior', comprimento: 220, largura: 15, altura: 90, tara: 1.2, ativo: 'S' } } */
    caixa_padrao.create(req, res);
});

/* PUT caixa padronizada */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a caixa padronizada (1036.03), com as mesmas regras do cadastro. A empresa não muda.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigo: '13', nome: 'Nº 13 Grade maior', comprimento: 220, largura: 15, altura: 90, tara: 1.2, ativo: 'S' } } */
    caixa_padrao.update(req, res);
});

/* DELETE caixa(s) padronizada(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias caixas (códigos separados por vírgula), tudo ou nada (1036.04): se alguma já foi usada em volumes (qualquer tabela do banco principal com a coluna CAIXA_PADRAO_ID), responde 409 com a lista em <code>bloqueados</code> e nada é excluído — o caminho é inativar.<br><br>
        <b>Exemplo</b>: <code>DELETE /caixa_padrao/3,4</code>` */
    caixa_padrao.delete(req, res);
});

module.exports = router;
