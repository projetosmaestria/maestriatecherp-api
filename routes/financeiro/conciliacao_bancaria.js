const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const c = require('../../controllers/financeiro/conciliacao_bancaria');

const router = express.Router();

/*
 * Financeiro > Conciliação bancária (extrato OFX/Open Finance e lançamentos), por conta e período.
 * Permissões do desktop (120 Conciliação / Lançamentos, 122.03 regras de texto, 102/115 baixa e estorno, 125.01 transferência);
 * só as contas liberadas ao colaborador (conta_vendedor) nas empresas liberadas a ele.
 */

router.get('/contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = 'Contas que o usuário pode conciliar (não caixa, ativas, liberadas em conta_vendedor e nas empresas liberadas), com linhas pendentes e situação do Open Finance. Permissão 120.01.' */
	c.contas(req, res);
});

router.get('/extrato/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Catálogo do filtro avançado da aba Extrato (campos, operadores, opções e filtros prontos).' */
	c.filtrosExtrato(req, res);
});

router.get('/extrato', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Linhas do extrato da conta no período, com a sugestão gravada (lançamento, título ou regra) ou o vínculo das conciliadas, contagens por situação e saldos (banco x conciliado no SAX).<br>
		Parâmetros: <code>conta</code> (obrigatório), <code>data_inicial</code>, <code>data_final</code>, <code>situacao</code> (pendentes|sugeridas|revisar|sem_par|conciliadas|ignoradas|todas),
		<code>texto</code> (histórico, documento, CPF/CNPJ ou valor 1.250,00), <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code>, <code>offset</code>, <code>limit</code> (-1 = todos), <code>ordem</code>. Permissão 120.01.` */
	c.extrato(req, res);
});

router.get('/extrato/linhas/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Uma linha do extrato (com a sugestão ou o vínculo). Parâmetro conta obrigatório. Permissão 120.01.' */
	c.linha(req, res);
});

router.get('/lancamentos/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Catálogo do filtro avançado da aba Lançamentos.' */
	c.filtrosLancamentos(req, res);
});

router.get('/lancamentos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Lançamentos (mv_conta) da conta: <code>conta</code> (obrigatório), <code>situacao</code> (pendentes|conciliados|todos; conciliados filtram o período pela data da conciliação),
		<code>data_inicial</code>, <code>data_final</code>, <code>tipo</code> (C|D), <code>texto</code>, <code>avancado</code>, <code>somente_total=1</code>, <code>offset</code>, <code>limit</code>, <code>ordem</code>. Permissão 120.01.` */
	c.lancamentos(req, res);
});

router.get('/lancamentos_abertos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Lançamentos não conciliados da conta, para escolher como par de uma linha (conta, tipo, texto, data_inicio, data_fim). conciliados=1 inclui os já conciliados que não estão ligados a nenhuma linha do extrato; referencia (AAAA-MM-DD) põe os mais próximos dessa data primeiro. Permissão 120.01.' */
	c.lancamentosAbertos(req, res);
});

router.get('/titulos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Títulos em aberto das empresas liberadas (tipo R a receber | P a pagar; texto: documento, nome, CPF/CNPJ, valor ou código). Permissão 120.01.' */
	c.titulos(req, res);
});

router.post('/importar_ofx', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = `Importa um arquivo OFX (multipart: arquivo + conta; ou JSON { conteudo, arquivo, conta }). A conta é identificada pelo arquivo (ACCTID) ou informada;
		sem identificar, responde 422 com precisa_conta. Transações únicas por conta + FITID (reimportar não duplica). Recalcula as sugestões. Permissão 120.02.` */
	c.importarOfx(req, res);
});

router.post('/sugestoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Recalcula as sugestões das linhas pendentes da conta no período ({ conta, data_inicial, data_final }). Permissão 120.01.' */
	c.recalcularSugestoes(req, res);
});

router.post('/reprocessar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = `Reprocessar extrato: identifica de novo todas as linhas pendentes da conta, de qualquer data ({ conta }): limpa as sugestões automáticas,
		liga as linhas cujo lançamento já foi conciliado fora da tela (passam a Conciliadas) e refaz as sugestões. Não apaga nem importa linhas;
		conciliadas, ignoradas, sugestões escolhidas pelo usuário e pares desfeitos ficam como estão. Permissão 120.01.` */
	c.reprocessar(req, res);
});

router.post('/confirmar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = `Confirma linhas do extrato, tudo ou nada: { conta, itens: [{ linha, acao: sugestao|lancamento|lancamentos|titulos|regra|novo|transferencia, lancamento, lancamentos: [ids] (vários lançamentos somando a linha; os já conciliados só são ligados), titulos: [{ tipo, codigo, valor }],
		diferenca: juros|multa|desconto|parcial, vencimento_restante, regra, novo: { pessoa, plano, centro, filial, documento, historico, tipo_recebimento }, transferencia: { conta, plano, centro, historico } }] }.
		Baixa pelo serviço único (saldo da conta, saldo conciliado, COD_BAIXA, comissão). Permissões: 120.06 + baixa (102.08/115.07) e as da ação. 409 com o motivo quando alguma linha não pode.` */
	c.confirmar(req, res);
});

router.post('/desfazer', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Desfaz a conciliação das linhas ({ conta, linhas, estornar }): desconcilia e libera a linha; com estornar, desfaz também o que a conciliação lançou. Permissão 120.07 (+ estorno 102.09/115.08).' */
	c.desfazer(req, res);
});

router.post('/ignorar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Ignora linhas pendentes com motivo ({ conta, linhas, motivo }) ou volta a considerá-las ({ desfazer: true }). Permissão 120.06.' */
	c.ignorar(req, res);
});

router.post('/sugestao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Escolhe a sugestão da linha ({ conta, linha, tipo: L|T|R, id }) ou volta ao automático ({ tipo: null, rejeitar }). Permissão 120.06.' */
	c.escolherSugestao(req, res);
});

router.post('/lancamentos/conciliar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Concilia lançamentos ({ lancamentos, data }) com saldo conciliado, cheque e comissão, tudo ou nada. Permissões 120.06, 120.10 (data diferente de hoje), 120.12 (meses anteriores).' */
	c.conciliarLancamentos(req, res);
});

router.post('/lancamentos/desconciliar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Desconcilia lançamentos ({ lancamentos }); a linha do extrato ligada volta a pendente. Permissões 120.07 e 120.12.' */
	c.desconciliarLancamentos(req, res);
});

router.get('/lancamentos/:id(\\d+)', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Um lançamento e a conta (para abrir a tela nele). Permissão 120.01.' */
	c.lancamento(req, res);
});

router.get('/lancamentos/:id(\\d+)/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Prévia do lançamento (painel lateral da tela): dados da grid, empresa, saldo da conta depois dele (conciliados), títulos baixados (bloqueado sem 120.08), origem (bloqueado sem 120.09) e linhas do extrato ligadas. Permissão 120.01.' */
	c.resumoLancamento(req, res);
});

router.get('/extrato/linhas/:id(\\d+)/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Prévia da linha do extrato: a linha (sugestão ou vínculo), a importação de onde veio e, nas pendentes, outros pares com o mesmo valor (títulos em aberto das empresas liberadas e lançamentos não conciliados). Permissão 120.01.' */
	c.resumoLinha(req, res);
});

router.get('/lancamentos/:id/detalhes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Títulos e baixa do lançamento. Permissão 120.08.' */
	c.detalhes(req, res);
});

router.get('/lancamentos/:id/origem', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'De onde veio o lançamento (baixa, cheque, caixa, extrato, direto). Permissão 120.09.' */
	c.origem(req, res);
});

router.put('/lancamentos/:id/documento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Altera o documento do título vinculado ({ documento }). Permissão 120.13.' */
	c.alterarDocumento(req, res);
});

router.put('/lancamentos/:id/plano', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Altera plano financeiro, centro de custo e histórico do lançamento ({ plano, centro, historico }). Permissão 120.03.' */
	c.alterarPlano(req, res);
});

router.delete('/lancamentos/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Exclui um lançamento direto não conciliado (409 se veio de baixa, cheque, caixa ou cartão). Permissão 120.04.' */
	c.excluirLancamento(req, res);
});

router.get('/regras', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Regras de texto do extrato (&quot;Textos padrão&quot; do desktop) e os tipos. Permissão 120.01.' */
	c.regras(req, res);
});

router.post('/regras', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Cria uma regra de texto ({ descricao, tipo, conta, banco, plano, centro, historico, gera_pagar, fornecedor, filial, tipo_recebimento }). Permissão 122.03.' */
	c.gravarRegra(req, res);
});

router.put('/regras/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Altera uma regra de texto. Permissão 122.03.' */
	c.gravarRegra(req, res);
});

router.delete('/regras/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Exclui uma regra de texto. Permissão 122.03.' */
	c.excluirRegra(req, res);
});

router.get('/saldos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = `Aba Saldos: saldo do banco (reconstruído a partir dos saldos informados + transações do extrato), saldo conciliado (data da conciliação) e lançado, diferença e pendências por dia.<br>
		Parâmetros: <code>conta</code> (obrigatório; conta não liberada = 404), <code>data_inicial</code>, <code>data_final</code> (até 366 dias; padrão 30), <code>comparar</code> (conciliado|lancado),
		<code>so_diferenca=1</code>, <code>detalhes=1</code> (causas de cada dia). Permissão 120.01.` */
	c.saldos(req, res);
});

router.get('/saldos/dia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Prévia de um dia da aba Saldos (conta, data, comparar): conta do banco e do sistema e as causas agrupadas por categoria. Permissão 120.01.' */
	c.saldosDia(req, res);
});

router.get('/saldos/informados/:id(\\d+)', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Um saldo informado e a conta (link do Log de usuário). Permissão 120.01.' */
	c.saldoInformado(req, res);
});

router.post('/saldos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Informa o saldo do banco à mão ({ conta, data, saldo, tipo: C contábil|D disponível, observacao }); um por conta, dia e tipo (informar de novo altera). Auditoria. Permissão 120.02.' */
	c.informarSaldo(req, res);
});

router.delete('/saldos/:id(\\d+)', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Exclui um saldo informado à mão (409 para o do OFX ou do Open Finance). Auditoria. Permissão 120.04.' */
	c.excluirSaldo(req, res);
});

router.post('/saldos/buscar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Saldo disponível da conta trazido pela sincronização automática do Open Finance ({ conta }): não chama a TecnoSpeed; devolve a última leitura com lido = false (409 se a automática ainda não trouxe o saldo). Permissão 120.02.' */
	c.buscarSaldo(req, res);
});

router.post('/open_finance/sincronizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Sincronização manual ({ conta }): não chama a TecnoSpeed. Traz o extrato que a sincronização automática do Open Finance já gravou (sugestões refeitas no período dela) e devolve { message, periodo: { inicio, fim }, ultima_sinc, situacao, proxima_automatica }. 409 se a automática ainda não trouxe o extrato da conta. Permissão 120.02.' */
	c.sincronizarOpenFinance(req, res);
});

module.exports = router;
