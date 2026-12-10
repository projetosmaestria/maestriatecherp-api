var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var contrato = require("../../controllers/imobiliaria/contrato_adm");

/* GET contratos de administração */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os contratos de administração das empresas liberadas ao usuário, com imóvel, proprietário principal, vigência, aluguel e taxa.<br><br>
        <b>Exemplo</b>: <code>GET /contrato_adm?texto=sala&situacao=A&vigencia=a_vencer</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número do contrato, imóvel, proprietário ou empresa.', example: 'sala 10' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da empresa.', example: 1 } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A (ativos), I (inativos) ou C (cancelados).', example: 'A' } */
    /* #swagger.parameters['vigencia'] = { in: 'query', type: 'string', description: 'vigente, a_vencer (próximos 90 dias) ou vencida.', example: 'vigente' } */
    /* #swagger.parameters['garantido'] = { in: 'query', type: 'string', description: 'S (com aluguel garantido) ou N (sem).', example: 'S' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer', description: 'Código do imóvel (box).' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Código do fornecedor proprietário (repasse).' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes contratos (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contrato_adm/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'anexos,data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;vigencia_final&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    contrato.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de contratos de administração.` */
    contrato.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções do cadastro: empresas liberadas (<code>empresas</code>), empresa sugerida (<code>padrao</code>) e aluguel garantido sugerido (o do último contrato).` */
    contrato.opcoes(req, res);
});

router.get('/lista_servicos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca na lista de serviços da LC 116 (código 17.12, número ou palavras da descrição), para a nota de serviço do contrato.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: '17.12' } */
    contrato.listaServicos(req, res);
});

router.get('/tributacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Códigos de tributação do município de um item da lista de serviços.` */
    /* #swagger.parameters['item'] = { in: 'query', type: 'integer', description: 'Código interno do item da lista de serviços.', example: 153 } */
    contrato.tributacoes(req, res);
});

router.get('/nbs', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca na lista NBS (código ou palavras da descrição).` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'administração de imóveis' } */
    contrato.nbs(req, res);
});

router.get('/imovel/:imovel', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do imóvel escolhido no cadastro: tipo de administração, proprietários do imóvel, locação ativa, contrato de administração ativo (fora o contrato em edição e o de origem da duplicação) e o aluguel garantido do último contrato do imóvel.` */
    /* #swagger.parameters['contrato'] = { in: 'query', type: 'integer', description: 'Contrato em edição (fica fora da conferência).' } */
    /* #swagger.parameters['duplicado_de'] = { in: 'query', type: 'integer', description: 'Contrato de origem da duplicação (fica fora da conferência).' } */
    contrato.imovel(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do contrato para a prévia da listagem: proprietários, vigência, valores, extras por situação, movimento nas ordens de repasse e títulos a pagar em aberto. A locação atual do imóvel volta com <code>bloqueado</code> sem a permissão 449.01.` */
    contrato.resumo(req, res);
});

router.get('/:id/extras', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lançamentos extras do contrato (serviço, referência, valor, débito/crédito e situação).` */
    contrato.extras(req, res);
});

router.get('/:id/registros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registros do contrato (cancelamento, duplicação e observações gravadas pelo desktop).` */
    contrato.registros(req, res);
});

router.get('/:id/pendencias', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Avisos antes de cancelar: locação ativa do imóvel, lançamentos extras em aberto e títulos a pagar em aberto.` */
    contrato.pendencias(req, res);
});

router.get('/:id/documento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados da ficha, do contrato e da procuração em PDF: contrato, empresa administradora com o representante e proprietários com endereço e documentos. Exige a permissão 448.05.` */
    contrato.documento(req, res);
});

router.get('/:id/anexo/:anexo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Arquivo do anexo do contrato (JPG ou PDF). Com <code>baixar=1</code> vem como download.` */
    contrato.anexo(req, res);
});

router.put('/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cancela o contrato: extras não faturados viram cancelados, o contrato fica inativo com a data do cancelamento e o motivo vai para os registros do contrato. Exige a permissão 448.06.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { motivo: 'Proprietário vendeu o imóvel' } } */
    contrato.cancelar(req, res);
});

router.put('/:id/taxa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera (ou zera, com 0) a taxa de administração de um proprietário do repasse. Exige a permissão 448.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { fornecedor: 10, taxa_adm: 8.5 } } */
    contrato.taxa(req, res);
});

/* GET contrato */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o contrato com proprietários do repasse, anexos (sem o conteúdo), nota de serviço e a locação ativa do imóvel. Contrato de empresa não liberada ao usuário responde 404.` */
    contrato.read(req, res);
});

/* POST contrato */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um contrato de administração (422 com a lista dos problemas). Com <code>duplicado_de</code>, é a duplicação desse contrato (exige também 448.07): o de origem recebe a data da duplicação e os anexos de <code>anexos_copiar</code> vão junto. Títulos a pagar em aberto voltam em <code>avisos</code>. Exige a permissão 448.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, imovel: 10, vigencia_inicial: '2026-12-01', vigencia_final: '2031-11-30', duracao: 5, ativo: 'S', aluguel_garantido: 'N', valor_aluguel: 2500, perc_taxa_adm13: 20, item_servico: 153, tributacao_municipio_id: 278, item_servico_nbs: 559, proprietarios: [{ fornecedor: 10, quota: 100, taxa_adm: 8, principal: 'S', repassar: 'S' }], anexos_novos: [{ descricao: 'Contrato assinado', tipo: '.PDF', conteudo: '<base64>' }] } } */
    contrato.create(req, res);
});

/* PUT contrato */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o contrato (mesmo corpo do POST, mais <code>anexos_remover</code> com os códigos dos anexos a apagar). Contrato com movimento nas ordens de repasse não troca de imóvel nem de empresa (422). Exige a permissão 448.03.` */
    contrato.update(req, res);
});

/* DELETE contrato(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários contratos (números separados por vírgula), tudo ou nada: se algum tiver movimento nas ordens de repasse ou extra faturado, responde 409 com a lista em <code>bloqueados</code> e nada é excluído (o caminho é cancelar). Exige a permissão 448.04.` */
    contrato.delete(req, res);
});

module.exports = router;
