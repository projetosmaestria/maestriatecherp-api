var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ordem = require("../../controllers/imobiliaria/ordem_locacao");

/* GET ordens de faturamento de aluguel */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as ordens de faturamento de aluguel (Imobiliária > Ordens de Faturamento > Aluguéis) das empresas liberadas ao usuário, com o total do valor das ordens do filtro (<code>total_valor</code> e <code>totais.total_valor</code>). Exige a permissão 455.01.<br><br>
        <b>Exemplo</b>: <code>GET /ordem_locacao?situacao=A,P&referencia_inicio=2026-11-01&referencia_fim=2026-11-30</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número da ordem, descrição, locatário (nome ou apelido), número do imóvel ou proprietário (razão social ou fantasia).', example: 'novembro' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: A (em aberto), P (prévia), F (faturada), C (cancelada). Vazio = todas.', example: 'A,P' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Data de cadastro a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Data de cadastro até (AAAA-MM-DD).' } */
    /* #swagger.parameters['referencia_inicio'] = { in: 'query', type: 'string', description: 'Mês de referência (último dia do mês) a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['referencia_fim'] = { in: 'query', type: 'string', description: 'Mês de referência até (AAAA-MM-DD).' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da ordem.', example: 1 } */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'integer', description: 'Ordens que têm a locação no filtro ou nas parcelas.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estas ordens (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /ordem_locacao/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e o total.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'qtd_parcelas,qtd_extras' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data_refer_fatur&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todas.', example: 100 } */
    ordem.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de ordens de aluguel.` */
    ordem.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário, tipos de recebimento ativos e, por empresa, o parâmetro <code>considerar_tiprece_parcelas</code> (S: o título usa o tipo de recebimento da parcela e o tipo da ordem é opcional) e se os serviços de faturamento estão configurados (<code>servicos_configurados</code>, só informação).` */
    ordem.opcoes(req, res);
});

router.get('/locacoes_periodo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Locações que já estão em outra ordem do mesmo período de vencimento (ordens com vencimento inicial e final dentro de <code>inicio</code>–<code>fim</code>), para o aviso do cadastro (não bloqueia). Resposta: <code>{ data: [{ locacao, ordem, descricao, filial, situacao, situacao_nome }] }</code>. Exige 455.01.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', example: '2026-12-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', example: '2026-12-31' } */
    /* #swagger.parameters['codigo'] = { in: 'query', type: 'integer', description: 'Ordem em alteração (fica de fora).' } */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'string', description: 'Opcional: só estas locações (separadas por vírgula).' } */
    ordem.locacoesPeriodo(req, res);
});

router.post('/filtrar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `O "Filtrar" do cadastro, sem gravar nada: parcelas, 13º, extras e faturamento de loja que podem entrar na ordem (locação ativa e aprovada da empresa, no período, não faturados nem cancelados, sem ordem ou desta ordem na alteração), com os totais (extras = créditos − débitos; faturamento de loja pelo valor calculado). Exige 455.02 (ou 455.03 com <code>codigo</code>).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, vencimento_inicial: '2026-12-01', vencimento_final: '2026-12-31', considerar_parcelas: 'S', considerar_extras: 'N', considerar_faturloja: 'N', decimo_terceiro: 'N', tipo_recebimento_filtro: 0, locacoes: [] } } */
    ordem.filtrar(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo da ordem para a prévia da listagem: cabeçalho, quantidades e somas por tipo de item, locações, movimento gerado, títulos (sem a permissão 102.01 o bloco volta com <code>bloqueado</code> e a mensagem) e uso no repasse.` */
    ordem.resumo(req, res);
});

router.get('/:id/parcelas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Parcelas do aluguel ligadas à ordem.` */
    ordem.parcelas(req, res);
});

router.get('/:id/decimos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Parcelas do 13º ligadas à ordem.` */
    ordem.decimos(req, res);
});

router.get('/:id/extras', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lançamentos extras ligados à ordem (com os totais de crédito e débito).` */
    ordem.extras(req, res);
});

router.get('/:id/faturloja', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Faturamento de loja ligado à ordem.` */
    ordem.faturloja(req, res);
});

router.get('/:id/irrf', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Imposto de renda retido do movimento da ordem (lançamentos IR).` */
    ordem.irrf(req, res);
});

router.get('/:id/titulos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Títulos do contas a receber gerados pela ordem: código, documento, vencimento, valor, valor pago, data do pagamento, situação, agrupado e em repasse. Exige 455.01 e 102.01.` */
    ordem.titulos(req, res);
});

router.get('/:id/relatorio_movimento/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções da janela do relatório "Movimento das locações" (relatorioMvtoOrdemLocacoes.fr3 do desktop): ordens de impressão e os locatários, proprietários e imóveis da ordem. Exige 455.05.` */
    ordem.relatorioOpcoes(req, res);
});

router.get('/:id/relatorio_movimento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do relatório "Movimento das locações" da ordem: cabeçalho da ordem, grupos (pela ordem de impressão), proprietários, locações e lançamentos com bruto, desconto, valor, repassar e títulos gerados (só com 102.01), e os totais (bruto, desconto, locação, outros, I.R. e taxa). Exige 455.05.` */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'imovel (padrão), locatario, fantasia ou proprietario.', example: 'imovel' } */
    /* #swagger.parameters['subtotal_proprietario'] = { in: 'query', type: 'string', description: 'S para subtotal por proprietário.' } */
    /* #swagger.parameters['observacao'] = { in: 'query', type: 'string', description: 'S para mostrar o histórico de observação de cada lançamento.' } */
    /* #swagger.parameters['taxa'] = { in: 'query', type: 'string', description: 'S para mostrar a taxa de administração.' } */
    /* #swagger.parameters['decimo'] = { in: 'query', type: 'string', description: 'S para só o 13º.' } */
    /* #swagger.parameters['irrf'] = { in: 'query', type: 'string', description: 'S para só as locações que tiveram imposto de renda.' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer', description: 'Só este locatário.' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Só este proprietário.' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer', description: 'Só as locações que têm este imóvel.' } */
    ordem.relatorioMovimento(req, res);
});

router.get('/:id/locacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Locações do filtro da ordem, com locatário e imóveis.` */
    ordem.locacoes(req, res);
});

router.get('/:id/proprietarios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Proprietários (sócios) dos imóveis de uma locação da ordem (<code>locacao</code>) ou de todas as locações dela.` */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'integer' } */
    ordem.proprietarios(req, res);
});

/* POST faturamento (prévia ou definitivo) */
router.post('/:id/faturar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Fatura a ordem como o SAX desktop, numa transação só: refaz o movimento (mvto_locacoes) das parcelas, do 13º, do faturamento de loja e dos extras na competência do mês anterior ao de referência da ordem, com taxa de administração e IRRF. <code>definitivo: false</code> gera a prévia (pode ser refeita; exige 455.06). <code>definitivo: true</code> gera também os títulos do contas a receber, a ligação título x movimento e o agrupamento aluguel + 13º, e a ordem fica faturada (exige 455.07).<br><br>
        Respostas: 200 <code>{ message, situacao, movimento: { qtd, total, ir_total }, titulos: { qtd, valor, agrupados }, avisos }</code>; 403 sem a permissão (com o caminho); 404 ordem inexistente ou de empresa não liberada; 409 ordem já faturada ou cancelada (ou faturamento em andamento); 422 parâmetros de serviço da empresa não configurados ou nenhum lançamento gerado (<code>erros</code>).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { definitivo: false } } */
    ordem.faturar(req, res);
});

/* POST estornos e ajustes da ordem faturada (todos aceitam { simular: true }: só conferem e devolvem o que seria desfeito) */
router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna a ordem faturada como o SAX desktop, numa transação: exclui os títulos em aberto (e o agrupador) e as ligações; a ordem volta para Em aberto com o lote contábil zerado; o movimento volta para prévia; parcelas, 13º, extras, faturamento de loja e luvas continuam na ordem. 409 com título recebido, com remessa ou nosso número, em ordem de repasse, I.R. alterado, lote contábil ou ordem de res sperata; 422 ordem não faturada. Exige 455.08.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { simular: true } } */
    ordem.estornar(req, res);
});

router.post('/:id/estornar_item', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorno individual (parcela, decimo, extra ou faturloja): tira a locação daquele imóvel da ordem (títulos, ligações e movimento de todos os proprietários excluídos; itens voltam para Em aberto fora da ordem). Extra e faturamento de loja só quando faturados isoladamente. Se a ordem ficar vazia, volta para Em aberto. 409 com os bloqueios; 422 item não faturado. Exige 455.08.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { tipo: 'parcela', locacao: 81, imovel: 100, parcela: 18, simular: true } } */
    ordem.estornarItem(req, res);
});

router.post('/:id/irrf', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `IRRF "empresa assume": <code>acao: zerar</code> zera o I.R. de um proprietário (a empresa assume) e <code>recalcular</code> volta o valor original; refaz o valor e o histórico do título (e do agrupador) e grava locacao_auditoria. 409 com título recebido, com cobrança ou em repasse. Exige 455.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { acao: 'zerar', locacao: 81, imovel: 100, proprietario: 3, decimo: 'N', simular: true } } */
    ordem.editarIrrf(req, res);
});

router.post('/:id/corrigir_ligacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Refaz a ligação dos títulos da ordem com o movimento (locacao_ct_receb e mvto_locacoes) e com o repasse (mvto_contrato_adm, situação e ordem de repasse), como o "Corrigir ligação desta ordem" do desktop. Exige 455.08.` */
    ordem.corrigirLigacao(req, res);
});

/* GET ordem */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `A ordem, as locações do filtro (<code>locacoes</code>) e os itens ligados (<code>parcelas</code>, <code>decimos</code>, <code>extras</code>, <code>faturloja</code>, no formato do filtrar) com os totais. Ordem de empresa não liberada ao usuário responde 404. Exige 455.01.` */
    ordem.read(req, res);
});

/* POST ordem */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui a ordem numa transação (422 com a lista dos problemas). O filtro é refeito no servidor: item que não esteja nele é recusado. <code>data_refer_fatur</code> aceita qualquer dia do mês (grava o último). Resposta: <code>{ codigo, message, aviso?, avisos }</code>. Exige 455.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, descricao: 'Dezembro/2026', data_refer_fatur: '2026-12-01', vencimento_inicial: '2026-12-01', vencimento_final: '2026-12-31', considerar_parcelas: 'S', considerar_extras: 'N', considerar_faturloja: 'N', decimo_terceiro: 'N', tipo_recebimento_filtro: 0, tipo_recebimento: 3, plano_financeiro: 28, data_vencimento_extras: '', locacoes: [], itens: { parcelas: [101, 102], decimos: [], extras: [], faturloja: [] } } } */
    ordem.create(req, res);
});

/* PUT ordem */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a ordem em aberto ou em prévia (mesmo corpo do POST; o período de vencimento não muda). Faturada ou cancelada responde 409. Em prévia, se os itens mudarem, o movimento não definitivo é apagado e a ordem volta para "Em aberto" (aviso na resposta). Exige 455.03.` */
    ordem.update(req, res);
});

/* DELETE ordem(ns) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias ordens (números separados por vírgula), tudo ou nada: se alguma estiver faturada, tiver itens faturados, títulos, movimento definitivo ou uso no repasse, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Os itens voltam a ficar livres (em aberto). Exige 455.04.` */
    ordem.delete(req, res);
});

router.delete('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui as ordens de <code>ids</code> (corpo), tudo ou nada (409 com <code>bloqueados</code>). Exige 455.04.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { ids: [7814, 7815] } } */
    ordem.delete(req, res);
});

module.exports = router;
