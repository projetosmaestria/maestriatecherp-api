var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ordem = require("../../controllers/imobiliaria/ordem_repasse");
var acoes = require("../../controllers/imobiliaria/ordem_repasse_acoes");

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
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data_refer_fatur&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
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

/* Relatórios (456.05): movimento da ordem e recibo do proprietário */
router.get('/:id/relatorio_movimento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do relatório "Movimento da ordem de repasse" (desktop: relatorioMvtoOrdemContratoAdm.fr3): todos os lançamentos do movimento da ordem (definitivos ou não), agrupados por proprietário e locação, com o subtotal por locação, os totais de cada proprietário (com os tributos da pré-nota e o documento do título a pagar, se faturada) e o total geral. Traz também a empresa da ordem (cabeçalho) e as opções dos filtros (<code>opcoes</code>). Exige 456.05.` */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Só este proprietário.' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer', description: 'Só as locações deste locatário.' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer', description: 'Só este box/imóvel.' } */
    ordem.relatorioMovimento(req, res);
});

router.get('/:id/recibo/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Tela do recibo do proprietário: data do faturamento e texto da referência iniciais, proprietários com taxa de administração na pré-nota (e-mail, título a pagar, NFS-e gerada, datas de emissão e envio) e os modelos de e-mail (tipo C). Exige 456.05.` */
    /* #swagger.parameters['tipo_pessoa'] = { in: 'query', type: 'integer', description: '0 todos, 1 jurídica, 2 física.', example: 0 } */
    ordem.reciboOpcoes(req, res);
});

router.get('/:id/recibo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados dos recibos do proprietário (desktop: relatorioReciboProprietario.fr3), um por proprietário do movimento da ordem: demonstrativo por locação, totais, número do recibo (título a pagar), resumo da pré-nota, valor líquido e por extenso. Não grava nada (a emissão é gravada em POST /:id/recibo/emissao). 422 sem a data do pagamento. Exige 456.05.` */
    /* #swagger.parameters['data_pagamento'] = { in: 'query', type: 'string', required: true, description: 'Data do pagamento (AAAA-MM-DD).', example: '2026-11-25' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Só este proprietário (vazio = todos).' } */
    /* #swagger.parameters['tipo_pessoa'] = { in: 'query', type: 'integer', description: '0 todos, 1 jurídica, 2 física.' } */
    /* #swagger.parameters['data_faturamento'] = { in: 'query', type: 'string', description: 'Data do faturamento do título (padrão: mês de referência da ordem).' } */
    /* #swagger.parameters['referencia'] = { in: 'query', type: 'string', description: 'Texto &quot;Este recibo refere-se a...&quot; (padrão: Ref.Crédito de Aluguel - Repasse Mes <descrição>).' } */
    ordem.recibo(req, res);
});

router.post('/:id/recibo/emissao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava a emissão do recibo (data de hoje e usuário em contrato_adm_ct_pagar), só com a ordem faturada, para os proprietários do filtro; com a referência alterada grava o log do desktop. Exige 456.05.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { proprietario: 0, tipo_pessoa: 0, referencia: 'Ref.Crédito de Aluguel - Repasse Mes NOVEMBRO/2026', data_faturamento: '2026-11-30' } } */
    ordem.reciboEmissao(req, res);
});

router.post('/:id/recibo/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Envia o recibo de um proprietário por e-mail, pelo servidor do financeiro da empresa da ordem: assunto "Recibo Proprietário: <cód>/Ordem <id>", corpo do modelo de e-mail (marcadores da empresa e do proprietário) ou de <code>mensagem</code>, e o PDF (<code>pdf</code> em base64) anexo. Sucesso grava a data do envio. <code>somente_montar</code> devolve a mensagem sem enviar. 422 com e-mail inválido ou servidor não configurado. Exige 456.05.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { proprietario: 712, modelo: 3, mensagem: '', pdf: 'JVBERi0...', somente_montar: false } } */
    ordem.reciboEnviar(req, res);
});

/* Faturamento, estornos e ações do menu (controllers/imobiliaria/ordem_repasse_acoes.js) */
router.get('/:id/faturar/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados da nota de serviço da taxa administrativa pedidos antes da prévia e do faturamento definitivo (tela "Dados adicionais" do desktop, que aparece nos dois): listas <code>filiais</code>, <code>transacoes</code> (de venda, saída e ativas da empresa, liberadas ao usuário, cada uma com a <code>filial</code> e as <code>series</code>), <code>series</code> (da transação inicial) e <code>planos</code>, todas com <code>{ id, nome }</code>; os valores iniciais na raiz (<code>filial_nf</code>, <code>transacao</code>, <code>serie</code>, <code>plano_financeiro</code>, <code>plano_nome</code>, <code>numero_nf</code>, <code>numero_editavel</code>); <code>exige_nota</code> (false quando a ordem não tem tipo que gera pré-nota) e <code>ordens_faturadas_hoje</code>. Exige 456.01.` */
    /* #swagger.parameters['filial_nf'] = { in: 'query', type: 'integer', description: 'Outra empresa para a nota.' } */
    /* #swagger.parameters['transacao'] = { in: 'query', type: 'integer', description: 'Transação escolhida (as séries dela vêm em series).' } */
    /* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Série escolhida (próximo número).' } */
    acoes.opcoesFaturar(req, res);
});

router.post('/:id/faturar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia (<code>definitivo: false</code>, 456.06) ou faturamento definitivo (456.07) da ordem: movimento do repasse, pré-notas da taxa administrativa e, no definitivo, os títulos a pagar (e a receber do saldo negativo). Outra ordem já faturada hoje: 409 <code>{ confirmar: true, ordens_faturadas_hoje, message }</code>; repita com <code>confirmar: true</code>. 422 com <code>erros</code>. Resposta: <code>{ codigo, situacao, message, movimento, prenotas, titulos, nf, avisos, antes, depois }</code>.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { definitivo: true, confirmar: false, filial_nf: 1, transacao: 1, serie: 4, plano_financeiro: 28, numero_nf: 0 } } */
    acoes.faturar(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna o faturamento definitivo da ordem (desktop: "Estornar esta Ordem"). 409 se não está faturada, se há título a pagar pago ou agrupado, título a receber do saldo negativo recebido ou agrupado, ou NFS-e transmitida (autorizada, transmitida ou pendente), com <code>bloqueados</code>. Apaga os títulos, as notas não transmitidas, o movimento e as pré-notas; a ordem volta para "Em aberto" com os itens ligados. Resposta: <code>{ message, avisos, situacao, excluidos }</code>. Exige 456.08.` */
    acoes.estornar(req, res);
});

router.get('/:id/estornos/:tipo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Proprietários que podem ter o repasse estornado (estorno individual do desktop), pela aba: <code>garantidos</code> (aluguel garantido), <code>recebidos</code> (títulos recebidos), <code>faturloja</code> (repasse do faturamento de loja) ou <code>repasse_extras</code> (repasse de extras). <code>itens</code> (e <code>data</code>): <code>{ id (proprietário), titulo, subtitulo, valor (títulos), documentos, itens, lancamentos, notas, bloqueado, motivos }</code>. Exige 456.04.` */
    acoes.estornaveis(req, res);
});

router.post('/:id/estornos/:tipo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna o repasse dos proprietários de <code>ids</code> na ordem, tudo ou nada (409 com <code>bloqueados</code> se algum tem título pago ou agrupado ou NFS-e transmitida): títulos, notas não transmitidas, movimento e pré-notas dele saem e os itens dele ficam livres. Sem movimento definitivo a ordem volta a "Em aberto"; sem nenhum movimento ela é excluída (<code>ordem_excluida</code>). Exige 456.04.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { ids: [712, 4] } } */
    acoes.estornarIndividual(req, res);
});

router.post('/:id/recalcular_prenota', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Refaz as pré-notas da ordem com os dados da nota da primeira pré-nota (definitivas se a ordem está faturada) e passa as ligações dos títulos para as pré-notas novas. 409 se alguma já tem NFS-e. O título a pagar e o total da ordem não mudam (avisos). Exige 456.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: {} } */
    acoes.recalcularPrenota(req, res);
});

router.post('/:id/recalcular_total', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Recalcula o total da ordem pelo movimento e pelas retenções das pré-notas e grava em TOTAL_VALOR. Exige 456.03.` */
    acoes.recalcularTotal(req, res);
});

router.post('/:id/corrigir_ligacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Liga a cada pré-nota sem título o título a pagar do mesmo proprietário que aponta para uma pré-nota que não existe mais (sobra de recálculo feito no desktop). Exige 456.03.` */
    acoes.corrigirLigacao(req, res);
});

router.get('/:id/ibscbs', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `IBS/CBS de cada pré-nota da ordem (o gravado ou, sem registro, o calculado pela regra): <code>{ itens: [{ id (pré-nota), proprietario_nome, editavel (sem NFS-e), ...campos }], campos: [{ chave, rotulo, tipo, editavel }], opcoes: { situacoes, classificacoes } }</code>. 422 se a tabela prenota_servico_ibscbs não existe. Exige 456.03.` */
    acoes.lerIbsCbs(req, res);
});

router.put('/:id/ibscbs', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava o IBS/CBS informado nas pré-notas sem NFS-e (campos não enviados ficam como estão) e recalcula base, alíquotas efetivas e valores; a regra deixa de valer. 422 com <code>erros</code>; pré-nota com NFS-e: 409. Exige 456.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { itens: [{ id: 70043, situacao_tributaria: '000', classificacao_tributaria: '000001', aliquota_ibs_estadual: 0.1, aliquota_ibs_municipal: 0, aliquota_cbs: 0.9 }] } } */
    acoes.gravarIbsCbs(req, res);
});

router.post('/:id/nfse', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera as NFS-e das pré-notas sem nota da ordem faturada (desktop: "Gerar NFS-e desta ordem"), com a empresa e a transação da pré-nota (outras: 422) e a série dela ou a informada (da mesma transação). Número: o próximo da série, ou <code>numero_nf</code> nas séries de número digitado; número já usado: 409. A nota fica não transmitida: a transmissão à prefeitura é feita no gerenciador de faturamentos. Exige 456.07.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial_nf: 1, transacao: 1, serie: 4, numero_nf: 0 } } */
    acoes.gerarNfse(req, res);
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
