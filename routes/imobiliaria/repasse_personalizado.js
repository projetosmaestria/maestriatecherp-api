var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var repasse = require("../../controllers/imobiliaria/repasse_personalizado");

/* GET relatórios de repasse personalizado (Imobiliária > Relatórios gerenciais > Repasse personalizado) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os relatórios de repasse personalizado apurados (ordem_repasse_personalizado), com os filtros da apuração, a quantidade de itens e o valor do repasse (aluguel - desconto - I.R. - taxa). Relatório de uma empresa não liberada ao usuário não aparece; o de todas as empresas aparece, com os totais só das empresas liberadas. Devolve <code>total</code> e <code>totais.repasse</code>. Exige a permissão 457.01.<br><br>
        <b>Exemplo</b>: <code>GET /repasse_personalizado?texto=Cimentex&cadastro_inicio=2026-11-01</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Proprietário (razão social ou fantasia), locatário (nome ou apelido), usuário, descrição da ordem ou número do relatório/ordem de repasse.', example: 'Cimentex' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa do relatório (0 = só os de todas as empresas).' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Proprietário do filtro do relatório.' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer', description: 'Locatário do filtro do relatório.' } */
    /* #swagger.parameters['cadastro_inicio'] = { in: 'query', type: 'string', description: 'Apurado a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['cadastro_fim'] = { in: 'query', type: 'string', description: 'Apurado até (AAAA-MM-DD).' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes relatórios (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /repasse_personalizado/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e o total.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'total_ir,total_taxa' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;id&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    repasse.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado do repasse personalizado.` */
    repasse.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário, o parâmetro <code>exigir_empresa</code> e a empresa inicial da apuração (<code>filial_inicial</code>: a do login com o parâmetro em S, senão 0 = todas).` */
    repasse.opcoes(req, res);
});

router.get('/ordens_repasse', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca das ordens de repasse das empresas liberadas (modal da apuração), mais recentes primeiro, com o período de pagamento de cada uma. Exige 457.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número ou descrição da ordem.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Só as ordens desta empresa.' } */
    repasse.ordensRepasse(req, res);
});

router.post('/apurar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Apura e grava o repasse personalizado (novo, ou reapura o relatório <code>id</code>): títulos de repasse pagos no período (ou da ordem de repasse), um item por imóvel + locação do movimento da ordem, numa transação. Com a ordem de repasse, a empresa e o período são os da ordem. 422 com filtros inválidos ou sem nenhum repasse (nada é gravado); 409 com outro relatório dos mesmos filtros ("Este período já foi apurado no relatório N") ou, no relatório de todas as empresas, itens de empresa não liberada ao usuário. Exige 457.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { id: 0, filial: 1, proprietario: 0, locatario: 0, ordem_repasse: 0, data_pag_inicial: '2026-10-01', data_pag_final: '2026-10-31', exibir_extras: 'S' } } */
    repasse.apurar(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do relatório para a prévia: filtros, período ou ordem, totais por tipo de lançamento e por empresa, tributos das NFS-e, proprietários e quem apurou. Relatório de empresa não liberada: 404. Exige 457.01.` */
    repasse.resumo(req, res);
});

router.get('/:id/itens', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Itens apurados do relatório (das empresas liberadas), por proprietário, empresa e vencimento (ou <code>ordem=referencia</code>). Exige 457.01.` */
    repasse.itens(req, res);
});

router.get('/:id/relatorio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do relatório em PDF (relatorioRepassePersonalizado.fr3): proprietário com subgrupo de empresa, itens, detalhes dos extras, subtotais com os tributos das NFS-e e total geral. Exige 457.01.` */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'vencimento (padrão) ou referencia.' } */
    /* #swagger.parameters['extras'] = { in: 'query', type: 'string', description: 'S ou N: detalhes dos extras (padrão: o gravado no relatório).' } */
    repasse.relatorio(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `O relatório (filtros da apuração e totais), o mesmo de /:id/resumo. Exige 457.01.` */
    repasse.ler(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui os relatórios (números separados por vírgula): itens e relatório numa transação, com a auditoria. Tudo ou nada: se algum não for encontrado ou tiver itens de empresa não liberada ao usuário, nenhum é excluído (409/404). Exige 457.01.` */
    repasse.excluir(req, res);
});

module.exports = router;
