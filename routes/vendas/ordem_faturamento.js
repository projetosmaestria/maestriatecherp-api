var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ordens = require("../../controllers/vendas/ordem_faturamento");

/* GET ordens de faturamento */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as ordens de faturamento das empresas liberadas ao usuário, das mais novas para as mais antigas, com o valor total (na ordem de recebimentos, o valor pago dos títulos; nas outras, o total dos pedidos menos o desconto da ordem). <code>resumo</code> traz quantas estão em aberto (A), faturadas (F) e canceladas (C). Exige 330.01.<br><br>
        <b>Exemplo</b>: <code>GET /ordem_faturamento?situacoes=A,F&texto=matriz</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras (todas precisam aparecer): início do código, razão social ou fantasia da empresa, transação ou série.', example: 'matriz' } */
    /* #swagger.parameters['situacoes'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: A (em aberto), F (faturada), C (cancelada). Padrão: A.', example: 'A,F' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /ordem_faturamento/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e o resumo.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'faturamentos,venc_contrato' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;codigo&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos (até 20.000).', example: 100 } */
    ordens.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções (situações e empresas) e filtros prontos do filtro avançado das ordens de faturamento. Exige 330.01.` */
    ordens.filtros(req, res);
});

/* GET opções do cadastro */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções do cadastro: empresas ativas liberadas ao usuário, se o multifaturamento está ligado (abas Garantia, Cortesia e Assinatura), o vencimento padrão dos contratos (mês seguinte), os tipos de seleção e de utilização. Com <code>empresa</code>, traz as transações de saída de cada tipo de faturamento, cada uma com as séries (e o tipo de nota da série: <code>servico</code> pede o item da lista de serviços, <code>comunicacao</code> pede o tipo de utilização) e o plano de contas padrão. Exige 330.01.` */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa (filial) das transações.', example: 1 } */
    /* #swagger.parameters['recebimentos'] = { in: 'query', type: 'string', description: 'S para a ordem de recebimentos (só transações com serviços).', example: 'N' } */
    ordens.opcoes(req, res);
});

/* GET contratos/pedidos disponíveis para uma ordem nova */
router.get('/pedidos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Contratos/pedidos (ou parcelas recebidas, no tipo <code>recebimentos</code>) que podem entrar numa ordem nova, como a grade do cadastro do desktop: fora de outra ordem em aberto e com parcela não faturada, conforme o tipo. Cada linha traz o valor a faturar, o desconto padrão da ordem (o do pedido) e se o desconto pode ser mudado (separação "I"). No máximo 5.000 linhas (<code>limitado</code>). Exige 330.01.` */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'todos, orcamentos, os, contratos, lote, recebimentos ou pedidos.', example: 'pedidos' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'string', description: 'todas, qualquer (pedidos sem empresa) ou o código da empresa.', example: '1' } */
    /* #swagger.parameters['venc_contrato'] = { in: 'query', type: 'string', description: 'Mês dos contratos (MM/AAAA ou AAAA-MM); padrão: mês seguinte.', example: '01/2027' } */
    /* #swagger.parameters['lote'] = { in: 'query', type: 'integer', description: 'Lote de pedidos (tipo lote).', example: 12 } */
    /* #swagger.parameters['emissao_de'] = { in: 'query', type: 'string', format: 'date', description: 'Cadastro do pedido (lançamento do título nos recebimentos) a partir de.' } */
    /* #swagger.parameters['emissao_ate'] = { in: 'query', type: 'string', format: 'date' } */
    /* #swagger.parameters['baixa_de'] = { in: 'query', type: 'string', format: 'date', description: 'Data do pedido (pagamento do título nos recebimentos) a partir de.' } */
    /* #swagger.parameters['baixa_ate'] = { in: 'query', type: 'string', format: 'date' } */
    /* #swagger.parameters['vencimento_de'] = { in: 'query', type: 'string', format: 'date', description: 'Vencimento do título (só recebimentos).' } */
    /* #swagger.parameters['vencimento_ate'] = { in: 'query', type: 'string', format: 'date' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome ou código do cliente, código do pedido ou documento do título.' } */
    /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Vendedor do pedido.' } */
    /* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Série de faturamento escolhida: só pedidos dessa série ou sem série.' } */
    /* #swagger.parameters['id_interna'] = { in: 'query', type: 'string', description: 'Parte da ID interna do pedido.' } */
    ordens.pedidos(req, res);
});

/* GET buscas do cadastro */
router.get('/lotes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lotes de pedidos fechados (descrição ou código), dos mais novos para os mais antigos, com a quantidade de pedidos. Exige 330.01.` */
    ordens.lotes(req, res);
});

router.get('/itens_servico', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Itens da lista de serviços (LC 116) pelo código do serviço ou palavras da descrição. Exige 330.01.` */
    ordens.itensServico(req, res);
});

router.get('/itens_nbs', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Itens da NBS de último nível (código de 12 caracteres), pelo código ou descrição. Exige 330.01.` */
    ordens.itensNbs(req, res);
});

router.get('/tributacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Códigos de tributação do município do item da lista de serviços. Exige 330.01.` */
    /* #swagger.parameters['item'] = { in: 'query', type: 'integer', description: 'Código do item da lista de serviços.', example: 105 } */
    ordens.tributacoes(req, res);
});

/* GET relatório da ordem */
router.get('/:id/relatorio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do Visualizar/imprimir da ordem, como o desktop: <code>por</code>=pedido|produto, <code>valores</code>=S|N, <code>quantidade</code>=pedida|separada, <code>custo</code>=medio|ultimo, <code>rentabilidade</code>=1 e, por pedido, <code>produtos</code>, <code>parcelas</code> e <code>vendedores</code>=1. Exige 330.09.` */
    ordens.relatorio(req, res);
});

/* GET prévia do faturamento da ordem */
router.get('/:id/faturar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia obrigatória do faturamento da ordem, sem gravar: <code>fora_do_escopo</code> (motivos que levam a ordem para o SAX desktop: série modelo 21/22, multifaturamento, distribuição, WMS, agrupar, não faturar o frete, devolução) com a <code>mensagem</code>; por pedido (na ordem das notas: região, cliente...) se <code>entra</code> e o <code>valor</code> estimado (sem os impostos que a nota calcula), se já foi <code>faturado</code> pela ordem (<code>nota</code>) ou o <code>motivo</code> de ficar de fora, os <code>avisos</code> (NBS, título da parcela do contrato) e o bloqueio de <code>credito</code> (<code>pode_liberar</code> com 031.08); no contrato, a <code>parcela</code> do mês. <code>resumo</code>: notas, total, fora, ja_faturados e bloqueados_credito. Na ordem de recebimentos (<code>ordem.recebimentos</code> = true) cada linha é um título recebido (<code>titulo</code>, <code>documento</code>, <code>parcela</code>, <code>data_pagamento</code>) e o <code>valor</code> é o do título (o pago, quando recebido em parte); título não recebido, ligado a outra nota ou de parcela com produtos fica de fora com o motivo. <code>em_execucao</code> quando já há um faturamento, estorno ou cancelamento da ordem rodando. Exige 330.04.` */
    /* #swagger.responses[200] = { description: 'Prévia.', schema: { ordem: { codigo: 'MTI=', codigo_real: 12, situacao: 'A', venc_contrato: '01/2027' }, fora_do_escopo: [], mensagem: '', pedidos: [{ pedido: 345, tipo: '1', contrato: false, situacao: 'AI', cliente: 10, cliente_nome: 'Cliente', valor: 150.5, entra: true, motivo: '', avisos: [], credito: null }], resumo: { notas: 1, total: 150.5, fora: 0, ja_faturados: 0, bloqueados_credito: 0 }, permissoes: { liberar_credito: true }, em_execucao: null } } */
    /* #swagger.responses[403] = { description: 'Sem a permissão 330.04 (mensagem com o caminho).' } */
    /* #swagger.responses[404] = { description: 'Ordem não encontrada ou de empresa não liberada.' } */
    ordens.previaFaturar(req, res);
});

/* POST faturar a ordem (ou os pendentes) */
router.post('/:id/faturar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Fatura a ordem em segundo plano: uma nota por pedido/contrato (na ordem da prévia), cada uma na sua transação, pelo mesmo motor do faturar pedido. Fatura só os pedidos que ainda não têm nota da ordem (serve também para "Faturar os pendentes"). Na ordem de recebimentos, uma nota por título recebido, só com os serviços da parcela e no valor do título; o título fica ligado à nota, sem gerar outro, e a nota sai no nome do responsável financeiro quando a ordem está assim. O andamento fica no sino (notificação tipo ORDEM_FATURAMENTO) e em GET /ordem_faturamento/{id}/andamento. A ordem passa a faturada (F) só quando todos os pedidos têm nota; com pendências continua em aberto. Uma execução por ordem de cada vez. Exige 330.04 (e 031.08 para liberar crédito).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { liberar_credito: [345] }, description: '<code>liberar_credito</code>: pedidos de cliente bloqueado a faturar mesmo assim (031.08).' } */
    /* #swagger.responses[202] = { description: 'Iniciado (na ordem de recebimentos vem também titulos).', schema: { notificacao: 81, total: 3, pedidos: [345, 346, 347], message: 'Faturamento da ordem 12 iniciado: 3 pedido(s). O sino avisa quando terminar.' } } */
    /* #swagger.responses[403] = { description: 'Sem a permissão 330.04, ou pediu liberar crédito sem a 031.08.' } */
    /* #swagger.responses[404] = { description: 'Ordem não encontrada.' } */
    /* #swagger.responses[409] = { description: 'A ordem já está sendo faturada ou estornada.' } */
    /* #swagger.responses[422] = { description: 'Ordem não está em aberto, está fora do escopo do SAX Web (fature no desktop) ou não tem pedidos a faturar.' } */
    ordens.faturar(req, res);
});

/* POST estornar a ordem */
router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna a ordem em segundo plano: exclui as notas que ela gerou, uma a uma, pela mesma exclusão do Gerenciador de faturamentos (estoque, títulos, situação dos pedidos e a parcela do contrato daquela nota). Nota que não pode ser excluída (NF-e transmitida, título pago, balanço sem a 033.43...) fica e é listada, sem impedir as outras. A ordem volta para em aberto só quando não sobra nota. Exige 330.07.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { notas: ['MTIz'] }, description: '<code>notas</code> (opcional): só estas notas da ordem.' } */
    /* #swagger.responses[202] = { description: 'Iniciado.', schema: { notificacao: 82, total: 2, message: 'Estorno da ordem 12 iniciado: 2 nota(s). O sino avisa quando terminar.' } } */
    /* #swagger.responses[403] = { description: 'Sem a permissão 330.07.' } */
    /* #swagger.responses[409] = { description: 'A ordem já está sendo faturada ou estornada.' } */
    /* #swagger.responses[422] = { description: 'Ordem cancelada ou sem notas.' } */
    ordens.estornar(req, res);
});

/* GET prévia do cancelamento da ordem */
router.get('/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia do cancelamento da ordem, sem gravar: cada nota da ordem com o que acontece (<code>acao</code>: <code>orgao</code> cancela no órgão pelo SysNF e desfaz no SAX, <code>so_sax</code> nota sem documento eletrônico, <code>so_sax_orgao_cancelado</code> já cancelada no órgão, <code>ja_cancelada</code> ignorada) ou, com <code>cancela</code> = false, os <code>motivos</code> de ficar (não transmitida: use Estornar; autorizada fora do SysNF: cancele no desktop; título pago; comissão paga; balanço encerrado...). <code>ordem_cancelada_ao_fim</code> diz se a ordem vira cancelada (só quando todas as notas são canceladas). Exige 330.08.` */
    /* #swagger.responses[200] = { description: 'Prévia.', schema: { ordem: { codigo: 'MTI=', codigo_real: 12, situacao: 'F' }, notas: [{ nota: 'NTAx', codigo: 501, descricao: 'NF-15', pedido: 345, total: 150.5, eletronico: { tipo: 'nfe', nome: 'NF-e', situacao: 'A', sysnf: true }, cancela: true, ignorada: false, acao: 'orgao', motivos: [] }], resumo: { notas: 1, cancelam: 1, total: 150.5, no_orgao: 1, ficam: 0, ja_canceladas: 0 }, ordem_cancelada_ao_fim: true, justificativa: { minimo: 15, maximo: 255 }, em_execucao: null } } */
    /* #swagger.responses[403] = { description: 'Sem a permissão 330.08 (mensagem com o caminho).' } */
    /* #swagger.responses[404] = { description: 'Ordem não encontrada ou de empresa não liberada.' } */
    /* #swagger.responses[422] = { description: 'Ordem já cancelada.' } */
    ordens.previaCancelar(req, res);
});

/* POST cancelar a ordem */
router.post('/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cancela a ordem em segundo plano, nota a nota, pelo mesmo cancelamento do Gerenciador de faturamentos (POST /faturamentos/{id}/cancelar): a nota eletrônica autorizada é cancelada no órgão pelo SysNF e, no SAX, o estoque volta, os títulos em aberto saem (o título recebido da ordem de recebimentos e o da parcela do contrato só são desligados), o pedido é recalculado e a nota fica cancelada com a justificativa. Nota que não pode ser cancelada fica e é listada, sem parar as outras. A ordem vira cancelada (C) e os pedidos saem dela só quando todas as notas foram canceladas. O andamento fica no sino e em GET /ordem_faturamento/{id}/andamento. Exige 330.08.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { justificativa: 'Serviço faturado em duplicidade', notas: ['NTAx'] }, description: '<code>justificativa</code> de 15 a 255 caracteres (obrigatória); <code>notas</code> (opcional): só estas notas da ordem.' } */
    /* #swagger.responses[202] = { description: 'Iniciado.', schema: { notificacao: 83, total: 2, message: 'Cancelamento da ordem 12 iniciado: 2 nota(s). O sino avisa quando terminar.' } } */
    /* #swagger.responses[403] = { description: 'Sem a permissão 330.08.' } */
    /* #swagger.responses[409] = { description: 'A ordem já está sendo faturada, estornada ou cancelada.' } */
    /* #swagger.responses[422] = { description: 'Justificativa ausente ou fora do tamanho, ordem já cancelada ou sem notas.' } */
    ordens.cancelar(req, res);
});

/* GET andamento do faturamento/estorno/cancelamento da ordem */
router.get('/:id/andamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Andamento da última execução (faturar, estornar ou cancelar) da ordem: <code>em_execucao</code> e, em <code>ultima</code>, a situação do aviso (P em processamento, C concluído, E erro), total, feitos, notas geradas/excluídas/canceladas e pendências com o motivo. Exige 330.01.` */
    /* #swagger.responses[200] = { description: 'Andamento.', schema: { ordem: 12, situacao_ordem: 'A', em_execucao: null, ultima: { notificacao: 81, situacao: 'C', titulo: 'Ordem 12: 2 nota(s), 1 pendência(s)', operacao: 'faturar', total: 3, feitos: 3, notas: [], pendencias: [] } } } */
    ordens.andamento(req, res);
});

/* GET ordem de faturamento */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Ordem completa: dados de faturamento (com os nomes), contratos/pedidos ou parcelas ligados, faturamentos (notas) gerados e o que a situação permite (<code>permite.alterar</code> só em aberto, <code>permite.excluir</code> só sem faturamentos, <code>permite.faturar</code> em aberto, <code>permite.estornar</code> e <code>permite.cancelar</code> com notas e não cancelada). Exige 330.01.` */
    ordens.read(req, res);
});

/* POST ordem de faturamento */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra a ordem (situação em aberto) e liga os contratos/pedidos (ou as parcelas, no tipo recebimentos). Empresa, transação, série e plano obrigatórios e conferidos na empresa; cada pedido precisa estar disponível para o tipo na hora de gravar; o desconto só muda no pedido com separação "I". Devolve <code>avisos</code> (ex.: transação que fatura pelo valor dos itens). Exige 330.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, transacao: 5, serie: 3, plano: 120, tipo: 'pedidos', venc_contrato: '01/2027', agrupar: 'N', item_servico: 0, tipo_utilizacao: 'OU', nao_faturar_frete: 'N', considerar_frete_recebimento: 'S', pedidos: [{ codigo: 1001, desconto: 0 }] } } */
    ordens.create(req, res);
});

/* PUT ordem de faturamento */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a ordem em aberto (409 se faturada ou cancelada): dados de faturamento, os pedidos que continuam (os tirados ficam livres, com as parcelas ligadas a esta ordem) e os descontos. O tipo, o lote e o vencimento dos contratos não mudam. Exige 330.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, transacao: 5, serie: 3, plano: 120, agrupar: 'N', pedidos: [{ codigo: 1001, desconto: 10 }] } } */
    ordens.update(req, res);
});

/* DELETE ordem de faturamento */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui a ordem sem faturamentos ligados e solta os pedidos e as parcelas. Com faturamentos, responde 409 com a lista em <code>faturamentos</code>: estorne a ordem no SAX desktop antes. Exige 330.05.` */
    ordens.delete(req, res);
});

module.exports = router;
