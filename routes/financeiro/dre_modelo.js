var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dre_modelo = require("../../controllers/financeiro/dre_modelo");

/* GET modelos de DRE */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os modelos de DRE cadastrados no banco _financeiro.<br><br>
        <b>Filtros disponíveis:</b> texto (código, nome ou descrição), ativo (S/N), data_inicial, data_final, avancado (filtro avançado em JSON), somente_total=1 e colunas (catálogo de GET /grid_preferencia/dre_modelos).<br><br>
        <b>Exemplo</b> — modelos ativos: <code>GET /dre_modelo?ativo=S</code>` */

    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos.', example: 100 } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: codigo, nome, descricao, data_cadastro, ativo ou uma coluna escolhida. Padrão: nome.', example: '[{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial de cadastro (AAAA-MM-DD).', example: '2026-01-01' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final de cadastro (AAAA-MM-DD).', example: '2026-12-31' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra por situação de ativo. Valores: S ou N.', example: 'S' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca textual em código, nome ou descrição.', example: 'Gerencial' } */
    dre_modelo.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado de Modelos de DRE.` */
    dre_modelo.filtros(req, res);
});

/* GET plano financeiro para o editor de blocos */
router.get('/contas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Todas as contas do plano financeiro (ativas e inativas) com o código interno usado nos blocos dos modelos.` */
    dre_modelo.contas(req, res);
});

/* GET empresas liberadas (card "Filtros padrão no DRE" do cadastro) */
router.get('/empresas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário (Colaboradores > Liberação de filial), para escolher os filtros padrão do modelo no DRE.` */
    dre_modelo.empresas(req, res);
});

/* GET opções do DRE Gerencial */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas para o usuário, transações de venda (CMV), regimes e o regime padrão da empresa. Exige 149.01 (DRE).` */
    dre_modelo.opcoes(req, res);
});

/* GET apuração do DRE */
router.get('/:id/apurar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `DRE Gerencial do modelo no período, mês a mês, com acumulado e % sobre a receita líquida. Exige 149.01.<br><br>
        <b>Exemplo</b>: <code>GET /dre_modelo/1/apurar?de=2025-01&ate=2025-06&regime=competencia&situacao=todos&filial=1</code><br><br>
        <b>Bloco misto</b>: composicao traz, por mês e com o sinal do bloco, o valor das contas, das variaveis e da formula, e referencias com cada bloco da fórmula.` */
    /* #swagger.parameters['de'] = { in: 'query', type: 'string', description: 'Mês inicial (AAAA-MM).', example: '2025-01' } */
    /* #swagger.parameters['ate'] = { in: 'query', type: 'string', description: 'Mês final (AAAA-MM); até 24 meses.', example: '2025-06' } */
    /* #swagger.parameters['regime'] = { in: 'query', type: 'string', description: 'competencia, pagamento (valor pago) ou vencimento. Padrão: o da empresa.', example: 'competencia' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'todos, pagos ou abertos (no regime de pagamento, sempre pagos).', example: 'todos' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'string', description: 'Empresas separadas por vírgula (todas precisam estar liberadas); sem elas, as liberadas. Os valores digitados ficam na empresa quando só uma é escolhida; com várias ou nenhuma, em &quot;todas as empresas&quot;.', example: '1,3' } */
    /* #swagger.parameters['projeto'] = { in: 'query', type: 'string', description: 'Projetos separados por vírgula.', example: '3,8' } */
    /* #swagger.parameters['centro_custo'] = { in: 'query', type: 'string', description: 'Centros de custo separados por vírgula.', example: '1,2' } */
    /* #swagger.parameters['transacoes'] = { in: 'query', type: 'string', description: 'Transações do CMV (filial:código, separadas por vírgula). Padrão: as de venda/saída ativas.', example: '1:2,1:6' } */
    /* #swagger.parameters['custo'] = { in: 'query', type: 'string', description: 'medio ou ultimo (custo do CMV).', example: 'medio' } */
    /* #swagger.parameters['descontar_devolucoes'] = { in: 'query', type: 'string', description: 'N para não abater as devoluções de venda do CMV.', example: 'S' } */
    dre_modelo.apurar(req, res);
});

/* GET filtros padrão do modelo para o DRE Gerencial */
router.get('/:id/filtros_padrao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas, projetos e centros de custo que o DRE Gerencial preenche ao escolher o modelo: só as empresas liberadas ao usuário (as demais contadas em empresas_ignoradas) e os códigos que ainda existem. Exige 149.01.<br><br>
        <b>Resposta</b>: <code>{ disponivel, tem_filtros, empresas: [{ codigo, nome, ativo }], projetos, centros_custo, empresas_ignoradas }</code>` */
    dre_modelo.filtrosPadrao(req, res);
});

/* GET títulos de uma linha do DRE */
router.get('/:id/titulos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Títulos de contas a pagar e a receber que compõem a linha do DRE (bloco com contas; no bloco misto, só a parte das contas), com os mesmos filtros da apuração; paginado (limit/offset). Exige 149.01.` */
    /* #swagger.parameters['bloco'] = { in: 'query', type: 'integer', required: true, description: 'Ordem do bloco no modelo.', example: 1 } */
    /* #swagger.parameters['periodo'] = { in: 'query', type: 'string', description: 'Um mês do período (AAAA-MM); sem ele, o período inteiro.', example: '2025-06' } */
    dre_modelo.titulos(req, res);
});

/* PUT valores das variáveis digitadas */
router.put('/:id/valores', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava os valores das variáveis digitadas no DRE, por modelo, mês e empresa (0 = todas). Corpo: <code>{ filial, valores: [{ variavel_id, periodo: 'AAAA-MM', valor }] }</code>. Exige 149.01.` */
    dre_modelo.valores(req, res);
});

/* GET modelo de DRE por ID */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna os dados completos do modelo de DRE e a listagem estruturada de seus blocos (contas, variaveis com o operador + ou - e formula; tipo misto quando o bloco usa mais de uma parte).` */
    dre_modelo.read(req, res);
});

/* PUT modelo de DRE */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Atualiza um modelo de DRE e sincroniza seus blocos, contas e fórmulas.<br><br>
        <b>Corpo da requisição:</b> nome, descricao, ativo (S/N), blocos (array, como no cadastro; tipo misto junta contas, variaveis: [{ variavel_id, operador }] e formula), filtros_padrao: { empresas, projetos, centros_custo } (listas de códigos; empresa só das liberadas — as não liberadas já gravadas são mantidas; 422 com a lista dos códigos inexistentes).` */
    dre_modelo.update(req, res);
});

/* POST modelo de DRE */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cria um novo modelo de DRE e seus respectivos blocos, contas e fórmulas no banco _financeiro.<br><br>
        <b>Corpo da requisição:</b> nome (obrigatório), descricao, ativo (S/N), blocos: [{ ordem, nome, tipo (contas|variavel|formula|misto; misto junta contas, variaveis e formula no mesmo bloco), sinal (+|-), destaque, base_percentual, contas: [código interno do plano], variaveis: [{ variavel_id, operador (+ soma, - subtrai) }] (uma ou mais, sem repetir; variavel_id sozinho continua aceito), formula: [{ bloco_ordem (só blocos anteriores), operador }] }], filtros_padrao: { empresas, projetos, centros_custo } (opcional: o DRE Gerencial já preenche esses filtros ao escolher o modelo).` */
    dre_modelo.create(req, res);
});

/* DELETE modelo de DRE */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Remove um ou mais modelos de DRE (tudo ou nada) com os blocos e os valores digitados.<br><br>
        <b>Exclusão em lote:</b> envie múltiplos códigos separados por vírgula em :id.` */
    dre_modelo.delete(req, res);
});

module.exports = router;
