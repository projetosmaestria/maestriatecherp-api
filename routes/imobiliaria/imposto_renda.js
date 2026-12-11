var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ir = require("../../controllers/imobiliaria/imposto_renda");

/* GET ordens IRPF (Imobiliária > Imposto de renda > Consulta imposto de renda) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as ordens IRPF (ordens_irpf: empresa + ano-calendário + exercício) das empresas liberadas ao usuário, com os totais do movimento do ano (mvto_irpf_dimob): linhas, proprietários, locações, aluguel/taxa/I.R. da Dimob e rendimento/taxa/I.R. do informe. Devolve <code>total</code> e <code>totais</code>. Exige a permissão 458.01.<br><br>
        <b>Exemplo</b>: <code>GET /imposto_renda?ano=2025&filial=1</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Empresa (razão social ou fantasia), número da ordem, ano-calendário ou exercício.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Só as ordens desta empresa.' } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', description: 'Ano-calendário.', example: 2025 } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estas ordens (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /imposto_renda/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e os totais.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'qtd_pares,qtd_locatarios' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;ano&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    ir.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da consulta do imposto de renda.` */
    ir.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário, a empresa e o ano-calendário iniciais da nova ordem (ano passado) e se o usuário é supervisor (Corrigir ligações).` */
    ir.opcoes(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Nova ordem IRPF: empresa (liberada ao usuário) e ano-calendário; o exercício é o ano seguinte. Uma ordem por empresa e ano (409). 422 com os campos inválidos. Exige 458.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2025, exercicio_ir: 2026 } } */
    ir.salvar(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia da ordem: empresa, ano, exercício, totais do movimento do ano, pares proprietário × locatário, a última geração pelo SAX Web (quem e quando) e se há uma geração em andamento. Ordem de empresa não liberada: 404. Exige 458.01.` */
    ir.resumo(req, res);
});

router.get('/:id/pares', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Proprietários × Locatários do ano (mvto_irpf_cnpj, o quadro do desktop): CPF/CNPJ do proprietário e do locatário, imóvel, locação e os totais do par. Exige 458.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Proprietário, locatário, documento, imóvel ou código.' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Só os pares deste proprietário.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 50; -1 para todos.', example: 50 } */
    ir.pares(req, res);
});

router.get('/:id/meses', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Linhas do movimento (mvto_irpf_dimob) de um par proprietário × locação, mês a mês: valores da Dimob e do informe, empresa assume e observação. Exige 458.01.` */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', required: true } */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'integer', required: true } */
    ir.meses(req, res);
});

router.get('/:id/andamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Se há uma geração (ou correção das ligações) do ano e da empresa da ordem em andamento. Exige 458.01.` */
    ir.andamento(req, res);
});

router.post('/:id/gerar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera o movimento Dimob e do informe de rendimentos do ano da ordem (todos os proprietários, um proprietário ou um par proprietário × locação), como o "Gerar Mvto Dimob" do desktop: apaga e regrava o movimento do escopo e as marcas dos recebimentos e pagamentos, numa transação. Roda em segundo plano: responde 202 com a notificação e o sino avisa quando terminar. 409 se já houver uma geração da empresa/ano em andamento; 422 com proprietário, locatário ou locação inválidos. Exige 458.04.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { proprietario: 0, locatario: 0, locacao: 0 } } */
    ir.gerar(req, res);
});

router.post('/:id/corrigir_ligacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Corrige as ligações dos recebimentos das ordens de aluguel do ano com o movimento das locações (locacao_ct_receb), como o "Corrigir ligações" do desktop, numa transação e em segundo plano (202 + sino). Só supervisor, com a 458.04.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { proprietario: 0 } } */
    ir.corrigirLigacoes(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `A ordem IRPF com os totais do movimento (o mesmo de /:id/resumo). Exige 458.01.` */
    ir.resumo(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a ordem IRPF. Empresa e ano não mudam numa ordem com movimento gerado (409). Exige 458.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2025, exercicio_ir: 2026 } } */
    ir.salvar(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui as ordens (números separados por vírgula) com o movimento do ano/empresa de cada uma (mvto_irpf_dimob e mvto_irpf_cnpj), numa transação, com a auditoria. Tudo ou nada: ordem não encontrada, de empresa não liberada ou com geração em andamento impede a exclusão de todas (404/409). Exige 458.03.` */
    ir.excluir(req, res);
});

module.exports = router;
