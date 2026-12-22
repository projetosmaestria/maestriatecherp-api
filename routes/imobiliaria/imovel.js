var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var imovel = require("../../controllers/imobiliaria/imovel");

/* GET imóveis */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os imóveis (boxes) das empresas liberadas ao usuário, com proprietário principal, locatário atual e valor sugerido. Com o módulo Shopping, <code>locacoes</code> traz todas as locações ativas do box (uma por empresa), só das empresas liberadas ao usuário.<br><br>
        <b>Exemplo</b>: <code>GET /imovel?texto=sala&ativo=S&locacao=N</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Identificação, código, proprietário ou locatário.', example: 'sala 10' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da empresa.', example: 1 } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S (ativos) ou N (inativos).', example: 'S' } */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'string', description: 'S (com contrato de locação ativo) ou N (sem).', example: 'N' } */
    /* #swagger.parameters['tipo_admin'] = { in: 'query', type: 'string', description: 'P (Própria), A (Administrada) ou sem (sem tipo).', example: 'A' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Código do fornecedor proprietário.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /imovel/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'anexos,data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;identificacao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    imovel.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de imóveis.` */
    imovel.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções do cadastro: empresas liberadas (<code>empresas</code>), empresa sugerida (<code>padrao</code>), tipos de administração (<code>tipos</code>) e se o cliente tem o módulo Shopping (<code>shopping</code>).` */
    imovel.opcoes(req, res);
});

router.get('/repetidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Imóveis da empresa com a mesma identificação (sem diferenciar maiúsculas), para o aviso do cadastro. Não bloqueia a gravação.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
    /* #swagger.parameters['identificacao'] = { in: 'query', type: 'string', example: 'Sala 10' } */
    /* #swagger.parameters['codigo'] = { in: 'query', type: 'integer', description: 'Imóvel em edição (fica fora da conferência).' } */
    imovel.repetidos(req, res);
});

router.get('/coeficientes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Soma dos coeficientes de condomínio, publicidade e chamada de capital dos outros imóveis ativos da empresa (módulo Shopping).` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
    /* #swagger.parameters['codigo'] = { in: 'query', type: 'integer', description: 'Imóvel em edição (fica fora da soma).' } */
    imovel.coeficientes(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados dos relatórios de imóveis (Relação de imóveis e Imóveis por proprietário): os imóveis dos mesmos filtros da listagem (ou só os de <code>ids</code>), com os proprietários de cada um. Exige a permissão 445.05.` */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Códigos dos imóveis selecionados, separados por vírgula.', example: '10,12' } */
    imovel.relatorio(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do imóvel para a prévia da listagem. Com o módulo Shopping, <code>locacao.atuais</code> traz as locações ativas do box, uma por empresa, e <code>locacao.outras_empresas</code> a quantidade em empresas não liberadas. Os blocos de locação (449.01 ou, no Shopping, 706.01), contrato de administração (448.01) e reajuste (454.01) voltam com <code>bloqueado</code> e a mensagem quando o usuário não tem a permissão.` */
    imovel.resumo(req, res);
});

router.get('/:id/anexo/:anexo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Arquivo do anexo do imóvel (JPG, BMP ou PDF). Com <code>baixar=1</code> vem como download.` */
    imovel.anexo(req, res);
});

router.get('/:id/reajustes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Histórico de reajustes do aluguel do imóvel. Exige a permissão 454.01.` */
    imovel.reajustes(req, res);
});

router.get('/:id/historico', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Histórico do box (módulo Shopping): mudanças de coeficiente, de sócio e de loja. Exige a permissão 705.01.` */
    imovel.historico(req, res);
});

router.put('/:id/situacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Ativa ou inativa o imóvel. Imóvel com contrato de locação ativo não é inativado (422), mesmo que a locação seja de uma empresa não liberada ao usuário. Exige a permissão 445.03 ou 704.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { ativo: 'N' } } */
    imovel.situacao(req, res);
});

/* GET imóvel */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o imóvel com proprietários, anexos (sem o conteúdo) e a locação ativa mais recente (<code>locacao</code>). <code>locacoes</code> traz todas as ativas (no Shopping, uma por empresa) e <code>locacoes_outras_empresas</code>, quantas são de empresas não liberadas ao usuário. Imóvel de empresa não liberada ao usuário responde 404.` */
    imovel.read(req, res);
});

/* POST imóvel */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um imóvel com proprietários e anexos (422 com a lista dos problemas). Identificação repetida na empresa volta em <code>avisos</code>, sem bloquear. Exige a permissão 445.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { identificacao: 'Sala 10', filial: 1, tipo_admin_codigo: 2, ativo: 'S', area_interna: 30, area_frontal: 5, valor_locacao_sugerido: 1500, observacao: '', proprietarios: [{ fornecedor: 10, quota: 100, taxa_decimo: 20, principal: 'S' }], anexos_novos: [{ descricao: 'Planta', tipo: '.PDF', conteudo: '<base64>' }] } } */
    imovel.create(req, res);
});

/* PUT imóvel */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o imóvel (mesmo corpo do POST, mais <code>anexos_remover</code> com os códigos dos anexos a apagar). Não inativa imóvel com locação ativa nem retira proprietário com contrato de administração ativo (422). Exige a permissão 445.03.` */
    imovel.update(req, res);
});

/* DELETE imóvel(is) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários imóveis (códigos separados por vírgula), tudo ou nada: se algum tiver contrato, locação, parcela, reajuste ou outro movimento, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 445.04.` */
    imovel.delete(req, res);
});

module.exports = router;
