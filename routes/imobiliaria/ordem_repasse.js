var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ordem = require("../../controllers/imobiliaria/ordem_repasse");

/* GET ordens de faturamento de repasse */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as ordens de faturamento de repasse (Imobiliária > Ordens de Faturamento > Repasse) das empresas liberadas ao usuário, com o total do valor das ordens do filtro (<code>total_valor</code> e <code>totais.total_valor</code>). Exige a permissão 456.01.<br><br>
        <b>Exemplo</b>: <code>GET /ordem_repasse?situacao=A,P&referencia_inicio=2026-11-01&referencia_fim=2026-11-30</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número da ordem, descrição, proprietário (razão social ou fantasia) do filtro ou do movimento, ou número do imóvel do movimento.', example: 'novembro' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: A (em aberto), P (prévia), F (faturada), C (cancelada). Vazio = todas.', example: 'A,P' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Data de cadastro a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Data de cadastro até (AAAA-MM-DD).' } */
    /* #swagger.parameters['referencia_inicio'] = { in: 'query', type: 'string', description: 'Mês de referência (último dia do mês) a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['referencia_fim'] = { in: 'query', type: 'string', description: 'Mês de referência até (AAAA-MM-DD).' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da ordem.', example: 1 } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Ordens que têm o proprietário no filtro ou no movimento.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estas ordens (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /ordem_repasse/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e o total.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'qtd_recebidos,qtd_prenotas' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{"campo":"data_refer_fatur","ordem":"desc"}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todas.', example: 100 } */
    ordem.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de ordens de repasse.` */
    ordem.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário, tipos de pagamento ativos, centros de custo ativos, a opção que a ordem nova já traz marcada (<code>opcao_inicial</code>: aluguel garantido quando existe contrato de administração garantido, senão recebidos) e o parâmetro <code>exigir_empresa</code>.` */
    ordem.opcoes(req, res);
});

router.post('/filtrar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `O "Filtrar" do cadastro, sem gravar nada: para cada opção marcada, os itens que podem entrar na ordem (recebidos, aluguel garantido, 13º, 13º de todos, extras do proprietário, repasse de extras, faturamento de loja, Res Sperata e cancelados), da empresa, no período (vencimento do título; extras do proprietário pela data de referência), dos proprietários do filtro, não repassados e sem ordem (ou desta ordem, com <code>codigo</code>), com os totais e os avisos. Exige 456.02 (ou 456.03 com <code>codigo</code>).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, data_pgto_inicial: '2026-11-01', data_pgto_final: '2026-11-30', considerar_titulos: 'N', considerar_aluguel_garantido: 'S', decimo_terceiro: 'N', decimo_todos: 'N', considerar_extras: 'N', repassar_extras: 'N', repassar_faturloja: 'S', repassar_luvas: 'N', repassar_cancelados: 'N', considerar_contratos_inativos: 'N', ordem_locacao: 0, proprietarios: [] } } */
    ordem.filtrar(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo da ordem para a prévia da listagem: cabeçalho, quantidade e soma por tipo de item, movimento do repasse, pré-notas e títulos a pagar (sem a permissão 115.01 o bloco volta com <code>bloqueado</code> e a mensagem).` */
    ordem.resumo(req, res);
});

router.get('/:id/itens/:tipo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Itens de um tipo ligados à ordem: recebidos, garantidos, decimos, decimo_todos, extras, repasse_extras, faturloja, luvas ou cancelados.` */
    ordem.itens(req, res);
});

router.get('/:id/proprietarios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Proprietários do filtro da ordem.` */
    ordem.proprietarios(req, res);
});

router.get('/:id/movimento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Movimento do repasse gerado na prévia ou no faturamento (mvto_contrato_adm), somado por proprietário e tipo de lançamento.` */
    ordem.movimento(req, res);
});

router.get('/:id/prenotas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Pré-notas de serviço da ordem (taxa de administração por proprietário) e a situação da NFS-e de cada uma.` */
    ordem.prenotas(req, res);
});

router.get('/:id/titulos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Títulos do contas a pagar gerados pela ordem (e os a receber do saldo negativo do proprietário). Exige 456.01 e 115.01.` */
    ordem.titulos(req, res);
});

/* GET ordem */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `A ordem, os proprietários do filtro (<code>proprietarios</code>) e os itens ligados (um array por tipo, no formato do filtrar) com os totais. Ordem de empresa não liberada ao usuário responde 404. Exige 456.01.` */
    ordem.read(req, res);
});

/* POST ordem */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui a ordem numa transação (422 com a lista dos problemas). O filtro é refeito no servidor: item que não esteja nele é recusado; item que outro usuário ligou a outra ordem enquanto esta era gravada responde 409 e nada é gravado. O número vem do auto incremento. Resposta: <code>{ codigo, message, avisos }</code>. Exige 456.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, descricao: 'NOVEMBRO/2026', data_refer_fatur: '2026-11-01', data_pgto_inicial: '2026-11-01', data_pgto_final: '2026-11-30', data_lancamento: '2026-11-19', data_vencimento: '2026-11-25', plano_financeiro: 28, tipo_recebimento: 3, centro_custo: 0, considerar_aluguel_garantido: 'S', proprietarios: [], itens: { garantidos: ['1234-5678'], repasse_extras: [{ id: 99, perc_taxa_adm: 10 }] } } } */
    ordem.create(req, res);
});

/* PUT ordem */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a ordem em aberto ou em prévia (mesmo corpo do POST). Faturada ou cancelada responde 409. Em prévia, se os itens mudarem, o movimento e as pré-notas da prévia são apagados e a ordem volta para "Em aberto" (aviso na resposta). Exige 456.03.` */
    ordem.update(req, res);
});

/* DELETE ordem(ns) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias ordens (números separados por vírgula), tudo ou nada: se alguma estiver faturada, tiver movimento definitivo, NFS-e ou títulos a pagar, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Os itens voltam a ficar livres e a prévia (movimento e pré-notas não definitivos) é apagada. Exige 456.04.` */
    ordem.delete(req, res);
});

router.delete('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui as ordens de <code>ids</code> (corpo), tudo ou nada (409 com <code>bloqueados</code>). Exige 456.04.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { ids: [4667, 4668] } } */
    ordem.delete(req, res);
});

module.exports = router;
