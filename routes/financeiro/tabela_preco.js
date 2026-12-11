var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tabela_preco = require("../../controllers/financeiro/tabela_preco");

/* GET tabela de preços */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compra'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as tabelas de preço (tabela tab_precos).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Exemplo</b> — tabelas do cliente 340: <code>GET /tabela_preco?cliente=340</code><br>
            <b>Exemplo</b> — tabelas do vendedor 12 (só é usado se <code>cliente</code> não for informado ou não retornar nenhuma tabela): <code>GET /tabela_preco?vendedor=12</code><br><br>
            <b>Importante:</b> se, após aplicar os filtros, nenhuma tabela for encontrada, a API retorna como fallback as tabelas cadastradas como padrão (<code>ativo=S</code> e <code>padrao=S</code>).` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Padrão: codigo desc.', example: '[{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo de data_cadastro (AAAA-MM-DD).', example: '2026-01-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo de data_cadastro (AAAA-MM-DD).', example: '2026-12-31' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra por situação de ativo. Valores: S ou N.', example: 'S' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre por descrição. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas para buscar por código exato em vez de texto.', example: 'Atacado' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Código do cliente. Retorna as tabelas de preço vinculadas a esse cliente.', example: 340 } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Código do vendedor (colaborador). Só é considerado quando o filtro cliente não é informado ou não retorna nenhuma tabela vinculada.', example: 12 } */
        /* #swagger.parameters['padrao'] = { in: 'query', type: 'string', description: 'Filtra pelas tabelas marcadas como padrão. Valores: S ou N.', example: 'S' } */
	tabela_preco.index(req, res);
});

/* GET tabela de preços de clientes */
router.get('/produto/:opc/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compra'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as tabelas de preço que possuem um vínculo específico com um cliente ou com um vendedor.<br><br>
            <b>Como funciona:</b> o parâmetro <code>opc</code> na URL define o que <code>id</code> representa — use <code>opc=cliente</code> para buscar pelas tabelas vinculadas ao código de cliente informado em <code>id</code>; qualquer outro valor de <code>opc</code> (normalmente <code>vendedor</code>) busca pelas tabelas vinculadas ao código de vendedor informado em <code>id</code>.<br><br>
            <b>Exemplo</b> — tabelas vinculadas ao cliente 340: <code>GET /tabela_preco/produto/cliente/340</code><br>
            <b>Exemplo</b> — tabelas vinculadas ao vendedor 12: <code>GET /tabela_preco/produto/vendedor/12</code>` */
        /* #swagger.parameters['opc'] = { in: 'path', type: 'string', required: true, description: 'Define o tipo do vínculo pesquisado: cliente ou vendedor.', example: 'cliente' } */
        /* #swagger.parameters['id'] = { in: 'path', type: 'string', required: true, description: 'Código do cliente (quando opc=cliente) ou do vendedor (qualquer outro valor de opc).', example: 340 } */
	tabela_preco.produto(req, res);
});

/* GET tabela de preços */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compra'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os detalhes de uma tabela de preço, incluindo os clientes, vendedores e produtos vinculados a ela.<br><br>
            <b>Importante:</b> se a tabela não for marcada como padrão (padrao != S) e os parâmetros cliente ou vendedor forem informados, o registro só é retornado caso o cliente/vendedor informado esteja de fato vinculado a essa tabela; caso contrário a resposta vem vazia (null).` */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Código do cliente, usado para validar o vínculo em tabelas não padrão.', example: 340 } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Código do vendedor, usado para validar o vínculo em tabelas não padrão (só é considerado se cliente não for informado).', example: 12 } */
	tabela_preco.read(req, res);
});

/* PUT tabela de preços */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compra'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza uma tabela de preço existente.<br><br>
            <b>Corpo da requisição:</b> aceita os campos da tabela (descricao, padrao, ativo, consulta1, consulta2) e, opcionalmente, os arrays <code>clientes</code> e <code>produtos</code> com os vínculos a atualizar/criar (cada item existente é atualizado pelo código; os demais são criados vinculados a esta tabela).` */
	tabela_preco.update(req, res);
});

/* POST tabela de preços */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compra'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma nova tabela de preço.<br><br>
            <b>Corpo da requisição:</b> descricao, padrao (S/N), ativo (S/N), consulta1 (S/N), consulta2 (S/N) e, opcionalmente, os arrays <code>clientes</code> e <code>produtos</code> com os vínculos a criar junto com a tabela. A data de cadastro é preenchida automaticamente pela API.` */
	tabela_preco.create(req, res);
});

/* DELETE tabela de preços */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Compra'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove uma ou mais tabelas de preço.<br><br>
            <b>Exclusão em lote:</b> informe múltiplos códigos separados por vírgula no parâmetro id, por exemplo <code>DELETE /tabela_preco/12,15,20</code>.` */
	tabela_preco.delete(req, res);
});

module.exports = router;
