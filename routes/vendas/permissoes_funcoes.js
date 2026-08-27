var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var permissoes_funcoes = require("../../controllers/vendas/permissoes_funcoes");

/* GET Permissões Funções */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista o catálogo de todas as permissões (funções) possíveis de serem concedidas a um usuário (tabela permissoes_funcoes).<br><br>
            Cada registro representa um código de permissão (campo <code>item_idx</code>, ex.: <code>102.01</code>) que pode ser atribuído a um colaborador via <code>POST /permissoes</code> (campo <code>operacoes</code>) ou a um grupo de usuário via <code>grupo_usuario</code>.<br><br>
            Cada item também traz <code>tipo</code> (menu, submenu ou função, de acordo com o cadastro em <code>permissoes_item</code>) e <code>modulo</code> (id e nome do módulo em <code>permissoes_modulo</code> ao qual a permissão pertence), resolvidos casando <code>item_codigo</code> com <code>permissoes_item.opcao</code>. Quando não há correspondência em <code>permissoes_item</code>, ambos vêm como <code>null</code>. Atenção: esse código de 3 dígitos não é único entre módulos — em cerca de 10% dos casos o mesmo código existe em módulos diferentes; nessas ambiguidades é retornado o módulo de menor id de forma determinística, mas pode não ser o módulo correto.<br><br>
            <b>Exemplo</b> — todas as permissões, sem paginar: <code>GET /permissoes_funcoes?limit=-1</code><br>
            <b>Exemplo de busca textual</b> — por nome/descrição/código: <code>GET /permissoes_funcoes?texto=recebimentos</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todas as permissões, sem paginar.', example: -1 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Padrão: item_idx asc.', example: '[{campo:item_idx,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre em código, número, nome e descrição da permissão.', example: 'recebimentos' } */
	permissoes_funcoes.index(req, res);
});

module.exports = router;
