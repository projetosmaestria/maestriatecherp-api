var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var contas_receber = require("../../controllers/financeiro/contas_receber");
var acoes = require("../../controllers/financeiro/contas_receber_acoes");
var vinculoProjuris = require("../../controllers/financeiro/contas_receber_projuris");
var alteracao = require("../../controllers/financeiro/contas_receber_alteracao");

/* GET Contas Receber */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os títulos de contas a receber (tabela ct_receb), com cliente, empresa, vendedor e nota de origem.<br><br>
            Filtros opcionais e combináveis (AND). <b>Exemplo</b>: pendentes da empresa 1 vencendo em julho/2026: <code>GET /contas_receber?filial=1&data_inicial=2026-07-01&data_final=2026-07-31</code><br>
            <code>avancado</code> (JSON do filtro avançado, catálogo em <code>GET /contas_receber/filtros</code>; 422 se inválido), <code>somente_total=1</code> (só a contagem) e
            <code>colunas=a,b</code> (colunas escolhidas na grid, devolvidas como <code>col_&lt;chave&gt;</code>).<br><br><b>Visibilidade (como o SAX desktop):</b> supervisor e acesso restrito veem tudo. Os demais precisam da 102.01 (sem ela, 403);
            sem a 102.14 veem só os títulos em que são o vendedor; com a 102.14 e sem a 102.39, os dos vendedores do mesmo departamento; com as duas, todos.
            Com 141.07 e 154.01 veem todos os títulos; só com 141.07, os gerados por faturamento; só com 154.01, os lançados à mão; sem as duas, nenhum.
            Com a 142.04, os títulos já baixados nunca aparecem. Só as empresas liberadas em Colaboradores &gt; Liberação de filial.` */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros. Padrão: 100. -1 traz todos.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{campo, ordem}]. Campos: codigo, documento, parcela, num_bloqueto, vencimento, valor, data_lancamento, data_pagamento, filial, cliente, situacao ou uma coluna escolhida. Padrão: vencimento asc.' } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'pendentes (padrão: sem valor recebido e fora de perdido/caução/cartório, como o desktop), recebidos, todos, caucao, cartorio ou perdidos.', example: 'pendentes' } */
        /* #swagger.parameters['agrupamento'] = { in: 'query', type: 'string', description: 'gerado (não agrupados em outro título, como o desktop), originadores (agrupados/desmembrados em outro) ou vazio (todos).', example: 'gerado' } */
        /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'Campo do período: vencimento (padrão), lancamento ou recebimento.', example: 'vencimento' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', example: '2026-07-31' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas; outra responde 403).', example: 1 } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', example: 340 } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Vendedor do título ou um dos vendedores da nota de origem (vend_nf). Não contorna a visibilidade.', example: 12 } */
        /* #swagger.parameters['plano_financeiro'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['centro_custo'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['tipo_recebimento'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['competencia'] = { in: 'query', type: 'string', description: 'MM/AAAA (aceita também MMAAAA e AAAA-MM).', example: '07/2026' } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['id_atividade'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['chave_mvto'] = { in: 'query', type: 'integer', description: 'Código da nota (cad_nf) de origem.' } */
        /* #swagger.parameters['incluir_transferencias'] = { in: 'query', type: 'string', description: 'Use N para tirar os títulos de plano financeiro fora do resultado (total_result diferente de S); por padrão a lista traz todos, como a consulta do desktop.', example: 'N' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Documento, bloqueto, histórico, nome/apelido/CPF-CNPJ do cliente, código ou valor (ex.: 1.234,56). Termine com . , + - * ou aspas para buscar pelo código exato.' } */
    contas_receber.index(req, res);
});

/* Catálogo do filtro avançado (campos, operadores, opções e filtros prontos) */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    contas_receber.filtros(req, res);
});

/* Planilha com rateios e layout RGBsys (controllers/financeiro/titulos_planilhas.js; desktop: RECEBER.pas, menu Exportação) */
var planilhas = require("../../controllers/financeiro/titulos_planilhas");
router.get('/planilha/rateios', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Planilha com rateios: uma linha por parte do rateio (plano, centro de custo, projeto, atividade, valor, percentual e conta da baixa); título sem rateio sai em uma linha.<br>
            Aceita os filtros e a <code>ordem</code> de <code>GET /contas_receber</code>, até 50.000 títulos (mais: 422). Exige 102.01 e 102.05.` */
    planilhas.receberRateios(req, res);
});
router.post('/exportar_rgbsys', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exporta títulos no layout RGBsys (arquivo DP&lt;ddmmaa&gt;.txt, Windows-1252, duas linhas por título). Corpo: <code>{ codigos: [..], conferir }</code>, até 500 títulos.<br>
            Com <code>conferir: true</code> não gera: devolve <code>{ nome, quantidade, valor, ja_exportados }</code>. Sem ele, devolve o arquivo e registra a exportação no histórico de cada título.
            Título fora da visibilidade do usuário: 404. Exige 102.01 e 102.27.` */
    planilhas.exportarRgbsys(req, res);
});

/* Alteração dinâmica dos recebimentos (controllers/financeiro/contas_receber_alteracao.js; desktop: AlteraTipoRecPag.pas, 153) */
router.post('/alteracao_dinamica/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Prévia da alteração dinâmica (153.01): de → para por título, ignorados com o motivo, selos (nota fiscal, enviado ao banco, descontado, rateio, cartório, caução, protesto, perdido, contrato) e avisos.<br>
            Corpo: <code>{ selecao: { codigos: [..] } | { filtros: { ...parâmetros de GET /contas_receber, inclusive avancado } }, alteracoes: { tipo_recebimento, plano_financeiro, centro_custo (0 = limpar), vendedor,
            projeto: { id_projeto (0 = limpar), id_atividade }, vencimento: { modo: dias|meses|data, valor } }, offset, limit (-1 = todos, até 500), somente: alterar|ignorados }</code>.<br>
            Devolve <code>esperado</code> (códigos que serão alterados), que vai de volta na gravação. Até 500 títulos (mais: 422). Código inválido ou inativo: 422 com a lista. Título fora da visibilidade ou de empresa não liberada: 404.<br>
            Só títulos em aberto; baixados, agrupados e de repasse ficam ignorados. Título de nota: vencimento 141.03, plano 141.04, tipo 141.05 e vendedor 153.02. Descontado: tipo, plano e vendedor fixos. Enviado ao banco: tipo e vencimento fixos. Com rateio: plano, centro e projeto pelo Ratear.` */
    alteracao.previa(req, res);
});
router.post('/alteracao_dinamica', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava a alteração dinâmica (153.01) numa transação única: o mesmo corpo da prévia mais <code>esperado</code> (obrigatório, da prévia; sem ele: 422).
            Os títulos são lidos de novo com trava; se algum mudou desde a prévia (baixado, agrupado, alterado ou incluído por outro usuário): 409 com a lista e nada é gravado.
            O acréscimo não é alterado. Ao trocar o vendedor, a comissão ainda não paga do título (comis_pgto) passa para o vendedor novo. Auditoria por título e resumo no log do desktop.` */
    alteracao.efetivar(req, res);
});

/* Situações de cobrança e anexos (controllers/financeiro/titulos_situacoes.js e titulos_anexos.js) */
const situacoes = require('../../controllers/financeiro/titulos_situacoes').receber;
const anexos = require('../../controllers/financeiro/titulos_anexos').receber;
const correcao = require('../../controllers/financeiro/titulos_correcao');
router.post('/situacoes/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Confere a mudança de situação antes de gravar (mesmo corpo de POST /contas_receber/situacoes): <code>total</code>, <code>valor_total</code>,
		<code>impedem</code> (títulos que não podem mudar, com o motivo) e <code>avisos</code> (situação que será encerrada, boleto no banco). Não grava nada.` */
	situacoes.previa(req, res);
});
router.post('/situacoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Muda a situação de cobrança dos títulos a receber. Corpo: <code>{ codigos: [..], acao, data (padrão: hoje), motivo, confirmar }</code>.<br>
		Ações: <code>cartorio_enviar</code>, <code>cartorio_retirar</code>, <code>protesto_enviar</code>, <code>protesto_retirar</code> (102.16), <code>caucao_enviar</code>, <code>caucao_retirar</code> (102.18),
		<code>perdido_marcar</code> (motivo obrigatório) e <code>perdido_estornar</code> (102.11).<br>Tudo ou nada, até 500 títulos: já baixado ou agrupado em outro título impede (409 com <code>impedem</code>). Com avisos (outra situação que será encerrada, boleto no banco), exige <code>confirmar: true</code> (409 com <code>confirmar</code>). Não envia comando ao banco. Título fora da visibilidade: 404.` */
	situacoes.gravar(req, res);
});

/* GET Verificar permissão antes de redirecionar (telas antigas) */
router.get('/permissao/:acao', verificarjwt, (req, res) => {
    contas_receber.verificarPermissaoAcao(req, res);
});

/* Vínculo ProJuris do título (Mais ações; controllers/financeiro/contas_receber_projuris.js) */
router.get('/recibo_modelos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Empresas com modelo de recibo de recebimento que o usuário pode usar (0 = modelo de todas as empresas).' */
	acoes.reciboModelos(req, res);
});
router.get('/:id/projuris', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Vínculo do título com o ProJuris (título e parcela, data da baixa enviada, pendência na fila e a parcela como está no ProJuris). Visibilidade do contas a receber (102.01).' */
	vinculoProjuris.obter(req, res);
});
router.put('/:id/projuris', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Liga ou corrige o vínculo com o ProJuris: { projuris_id, parcela_projuris_id } (102.38 - Alterar Projuris). Com a integração ligada, confere a parcela no ProJuris (422 se não existir); parcela já ligada a outro título: 409.' */
	vinculoProjuris.salvar(req, res);
});
router.delete('/:id/projuris', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Desliga o título do ProJuris (102.38): apaga o vínculo e a pendência dele na fila.' */
	vinculoProjuris.excluir(req, res);
});

/* Juros, índice financeiro e atualização monetária (controllers/financeiro/titulos_correcao.js) */
router.get('/:id/juros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Juros e multa do título em aberto numa data (<code>?data=AAAA-MM-DD</code>, padrão hoje), com o mesmo cálculo da baixa: regra do tipo de recebimento, carência e dias úteis.
		Devolve <code>dias_atraso</code>, <code>juros</code>, <code>multa</code>, <code>total</code> e a <code>regra</code>. Não grava nada (102.01).` */
	correcao.juros(req, res);
});
router.get('/:id/demonstrativo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Demonstrativo da atualização do título: valor original, índice mês a mês, juros, multa, acréscimo, honorários, desconto e total. Título em aberto: calculado até hoje, sem gravar (102.29);
            recebido: o que foi gravado na baixa (102.30). Atualização por índice desligada ou título sem índice: 409.` */
    correcao.demonstrativo(req, res);
});
router.get('/:id/indice/simulacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Simula a correção do título em aberto pelo índice financeiro, mês a mês, dos meses posteriores ao vencimento até o mês atual (102.29). Não grava nada.
		Parâmetro ATUALIZAR_TITULOS_INDICE_FINAN desligado, título sem índice ou já recebido: 409.` */
	correcao.simularIndice(req, res);
});
router.get('/:id/indice', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Correção pelo índice financeiro gravada na baixa do título recebido, mês a mês (102.30). <code>calculo: null</code> quando a baixa não teve correção. Título em aberto: 409.` */
	correcao.verIndice(req, res);
});
router.get('/:id/atualizacao_monetaria', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Prévia da atualização monetária de um título em moeda estrangeira (102.32): <code>moeda</code> (valor na moeda, cotação do título e a última cadastrada),
		<code>calculo</code> (cotação, valor novo e diferença) e <code>impedimento</code> (motivo que bloqueia a gravação). <code>?cotacao=</code> calcula com outra cotação. Não grava nada. Título sem moeda: 409.` */
	correcao.receber.previa(req, res);
});
router.post('/:id/atualizacao_monetaria', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Atualiza o valor do título pela cotação da moeda (102.32). Corpo: <code>{ cotacao, valor_atual, lancar, conta, plano }</code>. Com <code>lancar: true</code>, a diferença
		vira um lançamento na conta (conta liberada ao usuário e plano operacional obrigatórios), na mesma transação. <code>valor_atual</code>: o valor visto na tela; se mudou, 409.
		Só título em aberto; recebido, agrupado, descontado ou com boleto registrado no banco: 409.` */
	correcao.receber.gravar(req, res);
});

/* Prévia e "Mais ações" da listagem (controllers/financeiro/contas_receber_acoes.js) */
const faturarTitulo = require('../../controllers/financeiro/contas_receber_faturar');
router.get('/:id/origem', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Pedido ou contrato que originou o título: { pedido, contrato, parcela, escola, mensagem, faturar: { pode, motivo } }. Sem origem, pedido vem nulo com a mensagem.' */
	faturarTitulo.origem(req, res);
});
router.get('/:id/faturar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Prévia da nota de um título recebido (empresa com FATURAR_AO_RECEBER_PARCELA): ?transacao=&destinatario=CLIENTE|RESPONSAVEL. Devolve título, destinatários, transações, séries com o número, itens da parcela no valor recebido e pendencia (o que impede). 409 quando o título não pode ser faturado. Permissão 019.16.' */
	faturarTitulo.previa(req, res);
});
router.post('/:id/faturar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Gera a nota do título recebido: { transacao, serie, numero_nf, plano, destinatario: CLIENTE|RESPONSAVEL, observacoes, liberar_credito }. Nota no valor recebido, sem movimentar o estoque, sem gerar outro título e sem mudar a situação do pedido; o título fica ligado à nota. 422 com erros, 409 com codigo credito (liberação 017.21). Permissão 019.16.' */
	faturarTitulo.faturar(req, res);
});
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));
router.get('/:id/baixa', verificarjwt, (req, res) => acoes.baixa(req, res));
router.get('/:id/agrupamento', verificarjwt, (req, res) => acoes.agrupamento(req, res));
router.get('/:id/rateios', verificarjwt, (req, res) => acoes.rateios(req, res));
router.put('/:id/rateios', verificarjwt, (req, res) => acoes.salvarRateios(req, res));
router.get('/:id/historico_cobranca', verificarjwt, (req, res) => acoes.historicoCobranca(req, res));
router.post('/:id/historico_cobranca', verificarjwt, (req, res) => acoes.incluirHistoricoCobranca(req, res));
router.delete('/:id/historico_cobranca/:hist', verificarjwt, (req, res) => acoes.excluirHistoricoCobranca(req, res));
router.post('/:id/duplicar', verificarjwt, (req, res) => acoes.duplicar(req, res));

/* Link de pagamento do título (controllers/financeiro/link_pagamento_gerar.js) */
const linkPagamento = require('../../controllers/financeiro/link_pagamento_gerar');
router.get('/:id/link_pagamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = `Dados para gerar o link de pagamento do título: cliente, valor, <code>gateway</code> (XKEY Pagamentos: disponivel, motivo, formas, parcelas e validade do tipo de recebimento), <code>pix</code> (PIX Sicredi), <code>bbpay</code> (BB Pay: disponivel, motivo, formas e validade), <code>bloqueio</code> (motivo de o título não aceitar link) e <code>link</code> (o que já está aguardando, com o QR Code em data URL). Exige 1027.07 (Gerar link) e a consulta do título.` */
	linkPagamento.contextoTitulo(req, res);
});
router.get('/:id/link_pagamento/titulos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Títulos em aberto do mesmo cliente e empresa que podem entrar no mesmo link; bloqueio traz o motivo dos que já estão em outro link. Exige 1027.07.' */
	linkPagamento.titulos(req, res);
});
router.post('/:id/link_pagamento/simular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = `Calcula o link de vários títulos, sem gravar. <code>modo</code> = <code>baixa_direta</code> (cobra todos os títulos: valor_cobrado, juros, desconto) ou <code>desmembrar</code> (cobra valor_link e parcela o restante: parcelas, dias, intervalo, juros, desconto e vencimentos). Devolve os valores e as parcelas; 422 com o motivo. Exige 1027.07.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { modo: 'desmembrar', titulos: [101, 102], valor_link: 100, parcelas: 2, dias: 30, intervalo: 30, juros: 0, desconto: 0 } } */
	linkPagamento.simular(req, res);
});
router.post('/:id/link_pagamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = `Gera o link de pagamento do título: <code>forma</code> = <code>gateway</code> (XKEY Pagamentos), <code>pix</code> (PIX Sicredi) ou <code>bbpay</code> (BB Pay, com <code>metodos</code> PIX e BOLETO). Com <code>agrupamento</code> (mesmo corpo do simular), cobra vários títulos do cliente no mesmo link (não vale para o BB Pay). Se o valor cobrado não bate com títulos + juros - desconto, responde 409 com <code>confirmar: 'diferenca'</code>; repita com <code>confirmar_diferenca: true</code>. 409 também quando um título já está em outro link; 422 com <code>campos</code>; 502 quando o serviço recusa. Exige 1027.07.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { forma: 'gateway', cliente: { nome: 'Cliente', documento: '000.000.000-00', email: 'cliente@exemplo.com.br', celular: '(47) 99999-0000', nascimento: '1990-01-31' }, metodos: ['PIX', 'CREDITO'], parcelas_cartao: 3, juros: 0, desconto: 0, valor: 150.00, agrupamento: { modo: 'baixa_direta', titulos: [101, 102] } } } */
	linkPagamento.gerarTitulo(req, res);
});

router.get('/:id/recibo', verificarjwt, (req, res) => acoes.recibo(req, res));
router.get('/:id/comprovante', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Dados do comprovante de pagamento de um título recebido: os títulos do cliente recebidos na mesma baixa, juros, desconto, formas de pagamento, troco e parcelas ainda em aberto. Títulos de empresa não liberada ficam de fora e parcial volta true. 409 se ainda não foi recebido. Exige 142.02.' */
	acoes.comprovante(req, res);
});
router.get('/:id/recibo/documento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Recibo personalizado (Parâmetros > Modelos de documentos, tipo Recibo de recebimento): HTML pronto para o PDF. Sem modelo, usa o padrão da empresa; 422 quando não há nenhum. 409 se o título ainda não foi recebido. Exige 142.02.' */
	/* #swagger.parameters['modelo'] = { in: 'query', type: 'string', description: 'Código do modelo.' } */
	acoes.reciboDocumento(req, res);
});
router.get('/:id/anexos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Anexos do título, sem o conteúdo, e os limites de envio (102.26).' */
	anexos.listar(req, res);
});
router.post('/:id/anexos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Inclui anexos no título (102.26): { arquivos: [{ nome, descricao, conteudo (base64) }] }. PDF, JPG, PNG, Word, Excel ou texto; até 5 por envio, 20 por título e 10 MB cada (422 com a lista dos problemas).' */
	anexos.incluir(req, res);
});
router.get('/:id/anexos/:anexo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Conteúdo do anexo (102.26); baixar=1 devolve como download.' */
	anexos.abrir(req, res);
});
router.delete('/:id/anexos/:anexo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Remove o anexo do título (102.26). O arquivo só é apagado quando nenhum outro registro o usa.' */
	anexos.remover(req, res);
});

/* GET Contas Receber (por ID) */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Um título com empresa, cliente, vendedor, série, tipo de recebimento, plano financeiro, centro de custo, projeto, atividade e nota de origem,
            e <code>edicao</code> (bloqueio total e campos travados para o usuário, com o motivo). Título fora da visibilidade ou de empresa não liberada: 404.<br><br><b>Visibilidade (como o SAX desktop):</b> supervisor e acesso restrito veem tudo. Os demais precisam da 102.01 (sem ela, 403);
            sem a 102.14 veem só os títulos em que são o vendedor; com a 102.14 e sem a 102.39, os dos vendedores do mesmo departamento; com as duas, todos.
            Com 141.07 e 154.01 veem todos os títulos; só com 141.07, os gerados por faturamento; só com 154.01, os lançados à mão; sem as duas, nenhum.
            Com a 142.04, os títulos já baixados nunca aparecem. Só as empresas liberadas em Colaboradores &gt; Liberação de filial.` */
    contas_receber.read(req, res);
});

/* PUT Contas Receber */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera um título (102.03). Só os campos da tela: filial, documento, cliente, vendedor, valor, vencimento, historico, plano_financeiro, centro_custo, serie,
            tipo_recebimento, competencia (MM/AAAA), data_lancamento (102.13), num_bloqueto, desconto, juros, acrescimo, id_projeto, id_atividade, desconto_pontualidade, prazo_pontualidade e provisao.
            Valor pago, data de pagamento e caixa só pela rota /baixa_titulos. Título baixado: só histórico (142.01) e competência (142.03). Título de faturamento: campos pelo 141.
            Agrupado, descontado e baixado ou de repasse: 409. Campo travado: 403 (permissão) ou 422 (regra). Validação: 422 com a lista.<br><br>
            <b>Troca do tipo de recebimento com boleto registrado no banco</b> (registro pela API do banco ainda não baixado): exige também 102.34 (Baixar boleto manualmente no sistema do banco). Sem <code>baixar_boleto=S</code>, responde 409 com <code>confirmar_boleto: true</code> e a lista <code>boletos</code> para a tela confirmar. Com ele, a baixa do boleto é pedida ao banco antes de gravar e os dados do boleto (nosso número, linha digitável, registro na API) saem do título; se o banco recusar ou não responder, 409 com o motivo e nada é gravado. Boleto que o SAX Web não baixa (tipo sem a cobrança pelo SAX Web, cobrança por arquivo de remessa ou sem a identificação do banco) impede a troca (422).` */
        /* #swagger.parameters['baixar_boleto'] = { in: 'query', description: 'S = confirma a baixa no banco do boleto registrado ao trocar o tipo de recebimento', type: 'string' } */
    contas_receber.update(req, res);
});

/* POST Contas Receber */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Inclui um título (102.02), sempre em aberto. Obrigatórios: filial, cliente, documento, vendedor, valor, vencimento, tipo_recebimento, plano_financeiro e
            competencia (padrão: mês atual); centro_custo quando o parâmetro da empresa CENTRO_CUSTO_OBRIGATORIO = S; serie opcional; bloqueto sem repetição no mesmo banco e cedente;
            data_lancamento diferente de hoje só com 102.13. Aceita também chave_mvto e parcela. Validação: 422 com a lista.` */
    contas_receber.create(req, res);
});

/* POST Contas Receber parcelado (botão "Parcelar" do cadastro do desktop) */
router.post('/parcelado', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um recebimento parcelado (102.02): os dados comuns (filial, cliente, vendedor, tipo_recebimento, plano_financeiro, centro_custo, serie, projeto, histórico, data de lançamento, valores de juros/desconto/acréscimo, provisão) em <b>titulo</b> e cada parcela em <b>parcelas</b> (de 2 a 120), com documento, valor, vencimento, competência (MM/AAAA; sem ela, o mês do vencimento) e centro_custo (sem ele, o de titulo). As parcelas são numeradas de 1 a N na ordem enviada. Tudo numa transação: com qualquer erro nada é gravado e a resposta é 422 com a lista, citando a parcela.<br><br><b>Exemplo</b>: <code>POST /contas_receber/parcelado</code> com <code>{ "titulo": { "filial": 1, "cliente": 10, "vendedor": 3, "tipo_recebimento": 2, "plano_financeiro": 5 }, "parcelas": [{ "documento": "NF 1/01-02", "valor": 50, "vencimento": "2026-12-10" }, { "documento": "NF 1/02-02", "valor": 50, "vencimento": "2027-01-10" }] }</code>` */
        /* #swagger.responses[201] = { description: 'Parcelas criadas: { codigos, quantidade, total }.' } */
    contas_receber.createParcelado(req, res);
});

/* DELETE Contas Receber */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui um ou mais títulos (102.04; códigos separados por vírgula). Tudo ou nada: 409 com os títulos que impedem (recebido, com lançamento de baixa,
            agrupamento, faturamento não rejeitado, descontado, repasse, transação, cartão, comissão paga) — o caminho é estornar a baixa. Auditoria de cada título excluído.<br><br>
            <b>Boleto registrado no banco</b> (registro pela API do banco ainda não baixado): exige também 102.34 (Baixar boleto manualmente no sistema do banco). Sem <code>baixar_boleto=S</code>, responde 409 com <code>confirmar_boleto: true</code> e a lista <code>boletos</code> para a tela confirmar. Com ele, a baixa do boleto, registrado pelo SAX desktop ou pelo SAX Web, é pedida ao banco antes da exclusão; se o banco recusar ou não responder, 409 com o motivo e nada é excluído. Só o boleto do SAX Web cobrado por arquivo de remessa é baixado depois, na próxima remessa. Boleto de um tipo sem a cobrança pelo SAX Web, por arquivo de remessa ou sem a identificação do banco impede a exclusão (409).` */
        /* #swagger.parameters['baixar_boleto'] = { in: 'query', description: 'S = confirma a baixa no banco dos boletos registrados dos títulos', type: 'string' } */
        /* #swagger.parameters['tarefas'] = { in: 'query', description: '1 = confirma a exclusão das tarefas ligadas aos títulos (sem ele, 409 com codigo confirmar_tarefas e a quantidade)', type: 'string' } */
    contas_receber.delete(req, res);
});

module.exports = router;
