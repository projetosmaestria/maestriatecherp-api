const b = require('../baixa/banco');
const baixa = require('../baixa');
const caixa = require('../caixa_balcao');
const regrasCheque = require('../cheque_recebido/regras');
const chequesConsulta = require('../cheque_recebido/consulta');
const gCheque = require('../cheque_recebido/gravacao');
const ocorrencias = require('../cheque_recebido/ocorrencias');
const efetivacao = require('./efetivacao');
const consulta = require('./consulta');

/*
 * Na tela de cheques recebidos (permissão 103.08):
 *   Cancelar desconto / efetuar devolução (CancelarDescCheque.pas + DevolucaoCheque.pas): o banco devolveu o cheque
 *     descontado. Numa transação só (no desktop eram duas janelas sem atomicidade): o cheque volta para a carteira, o
 *     desconto dele fica cancelado (sai_desc.DATA_CANCEL), o valor sai da conta (débito com o plano do cheque), os juros
 *     cobrados pelo banco viram um título a pagar já pago ao fornecedor do desconto (cheques.COD_DESC_JUROS) e a
 *     devolução é registrada (alínea, data e, quando escolhidos, os títulos substitutos; com recebimento substituto o
 *     cheque fica "Substituído"). Tudo na data informada.
 *     O débito sai sempre da conta do desconto (o lançamento do débito não fica guardado no cheque, então o estorno só
 *     sabe compensar nessa conta): outra conta é recusada com 422.
 *   Estornar cancelamento de desconto (CHEQUES.pas): o cheque volta a "Descontado" no mesmo desconto, com um crédito
 *     novo na conta do desconto (data igual ou posterior à do cancelamento), o pagamento dos juros do cancelamento é
 *     excluído (o desktop lançava um crédito e deixava o pagamento) e a alínea e a data da devolução são limpas.
 *     Desconto com crédito por cheque: o crédito novo fica em CHAVE_MVTO (o estorno do desconto o exclui no lugar do
 *     crédito original, já compensado pelo débito do cancelamento). Desconto com crédito único (MOVIMENTO): o crédito
 *     novo fica avulso, compensando o débito do cancelamento, e o estorno do desconto exclui só o crédito único.
 *     Recusa (409) cheque com título substituto ("Desfazer substituição" antes) e cheque movimentado depois do
 *     cancelamento (nova devolução, depósito ou outro desconto).
 * Ordem das travas: desconto → sai_desc → cheque → conta.
 * Empresa do desconto não liberada ao usuário: 404.
 */

const n = (v) => Number(v) || 0;
const erro = regrasCheque.erro;
const SEM_DATA = (c) => `(${c} IS NULL OR ${c} <= '1900-01-01')`;
const COM_DATA = (c) => `(${c} > '1900-01-01')`;

/** Desconto do cheque (ativo ou o último cancelado), travado antes do cheque. */
async function descontoDoCheque(t, codigoCheque, acesso, { cancelado = false } = {}) {
	const filtro = cancelado ? COM_DATA('S.DATA_CANCEL') : SEM_DATA('S.DATA_CANCEL');
	const [s] = await b.consultar(`SELECT S.COD_DESC AS desconto FROM ${b.FIN()}.sai_desc S WHERE S.COD_CHEQUE = :c AND ${filtro} ORDER BY S.CODIGO DESC LIMIT 1`,
		{ c: n(codigoCheque) }, t);
	if (!s) return null;
	const [d] = await b.consultar(`SELECT D.CODIGO AS codigo, D.SITUACAO AS situacao, D.FILIAL AS filial, D.CONTA AS conta, D.CONTA_ENTRADA AS plano_dinheiro,
			D.CONTA_JUROS AS plano_juros, IFNULL(D.MOVIMENTO, 0) AS movimento, IFNULL(D.LIG_ID_CENTROCUSTO, 0) AS centro, IFNULL(D.FORNECEDOR, 0) AS fornecedor, TRIM(D.HISTORICO) AS historico,
			DATE_FORMAT(IF(D.DATA_DESCONTO > '1900-01-01', D.DATA_DESCONTO, NULL), '%Y-%m-%d') AS data_desconto,
			DATE_FORMAT(IF(D.DATA_EFETIVACAO > '1900-01-01', D.DATA_EFETIVACAO, NULL), '%Y-%m-%d') AS data_efetivacao
		FROM ${b.FIN()}.desc_cheques D WHERE D.CODIGO = :d ${t ? 'FOR UPDATE' : ''}`, { d: n(s.desconto) }, t);
	if (!d) return null;
	if (Array.isArray(acesso.filiais) && !acesso.filiais.map(Number).includes(n(d.filial))) throw erro(404, `Cheque recebido ${codigoCheque} não encontrado.`);
	const [m] = await b.consultar(`SELECT TRIM(NOME) AS nome, TRIM(AGENCIA) AS agencia, TRIM(CONTA) AS numero FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :c`, { c: n(d.conta) }, t);
	const [f] = n(d.fornecedor) ? await b.consultar(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS nome FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`,
		{ c: n(d.fornecedor) }, t) : [];
	const [linha] = await b.consultar(`SELECT CODIGO AS id, VALOR_JUROS AS juros, DATE_FORMAT(IF(DATA_CANCEL > '1900-01-01', DATA_CANCEL, NULL), '%Y-%m-%d') AS data_cancel
		FROM ${b.FIN()}.sai_desc WHERE COD_DESC = :d AND COD_CHEQUE = :c AND ${cancelado ? COM_DATA('DATA_CANCEL') : SEM_DATA('DATA_CANCEL')}
		ORDER BY CODIGO DESC LIMIT 1 ${t ? 'FOR UPDATE' : ''}`, { d: n(d.codigo), c: n(codigoCheque) }, t);
	return {
		...d, codigo: n(d.codigo), filial: n(d.filial), conta: n(d.conta), movimento: n(d.movimento), plano_dinheiro: n(d.plano_dinheiro), plano_juros: n(d.plano_juros), centro: n(d.centro),
		fornecedor: n(d.fornecedor), fornecedor_nome: f ? f.nome || '' : '', historico: d.historico || '', conta_nome: m ? m.nome || '' : '',
		conta_texto: m ? `${d.conta} - ${m.nome}${m.agencia || m.numero ? ` (${m.agencia || ''}/${m.numero || ''})` : ''}` : String(d.conta), linha: linha || null,
	};
}

const historicoPadrao = (c, d, data) => `Cancelamento do desconto do cheque nº ${c.numero}; Data: ${b.dataBr(data)}; Desconto: ${d.codigo}; Conta: ${d.conta_texto}`;

/** O que a janela do cancelamento precisa (valores iniciais do desktop). 409 quando o cheque não pode ter o desconto cancelado. */
async function previaCancelamento(codigo, acesso) {
	const d = await descontoDoCheque(null, codigo, acesso);
	const c = await chequesConsulta.ler(codigo, acesso);
	if (!c) throw erro(404, `Cheque recebido ${codigo} não encontrado.`);
	if (!c.acoes.cancelar_desconto.pode) throw erro(409, c.acoes.cancelar_desconto.motivo);
	if (!d) throw erro(404, 'Desconto do cheque não encontrado.');
	const hoje = b.agora().data;
	const completo = await consulta.ler(d.codigo, acesso);
	return {
		textos: { plano: completo ? completo.plano_dinheiro_texto : '', plano_juros: completo ? completo.plano_juros_texto : '', centro: completo ? completo.centro_texto : '' },
		cheque: { codigo: c.codigo, numero: c.numero, valor: c.valor, vencimento: c.vencimento, emitente: c.emitente, cliente: c.cliente, cliente_nome: c.cliente_nome,
			situacao: c.situacao, fornecedor: c.fornecedor, fornecedor_nome: c.fornecedor_nome },
		desconto: d, hoje,
		padrao: { data: hoje, conta: d.conta, plano: d.plano_dinheiro, plano_juros: d.plano_juros, centro: d.centro, juros: 0, historico: historicoPadrao(c, d, hoje) },
		alineas: regrasCheque.ALINEAS.filter((a) => n(a.codigo) > 0), alineas_substituto_obrigatorio: regrasCheque.ALINEAS_SUBSTITUTO_OBRIGATORIO.filter((a) => a > 0),
	};
}

/**
 * Cancela o desconto do cheque e registra a devolução. dados: { data, conta, plano, juros, plano_juros, fornecedor (só
 * quando o desconto não tem), centro, historico, alinea, recebimento: {...} | null, pagamento: {...} | null }.
 * Devolve { antes, depois, efeitos, desconto }.
 */
async function cancelar(codigo, dados, acesso) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const d = await descontoDoCheque(t, codigo, acesso);
		const c = await gCheque.exigirCheque(t, codigo, acesso);
		if (!c.acoes.cancelar_desconto.pode) throw erro(409, c.acoes.cancelar_desconto.motivo);
		if (!d || !d.linha || (c.desconto && n(c.desconto.codigo) !== d.codigo)) throw erro(409, 'O desconto deste cheque mudou: atualize a tela e tente de novo.');
		if (d.situacao !== 'D') throw erro(409, `Este cheque está no desconto ${d.codigo}, ainda não efetuado: para cancelar, basta tirá-lo do desconto.`);

		const erros = [];
		const hoje = b.agora().data;
		const data = b.dataValida(dados.data);
		if (!data) erros.push('Informe a data do cancelamento.');
		else if (data > hoje) erros.push('A data do cancelamento não pode ser futura.');
		else if (d.data_efetivacao && data < d.data_efetivacao) erros.push(`A data do cancelamento não pode ser anterior à efetivação do desconto (${b.dataBr(d.data_efetivacao)}).`);
		const contaPedida = n(dados.conta) || d.conta;
		const conta = contaPedida === d.conta ? await chequesConsulta.conta(d.conta, acesso, { caixa: false, t }) : null;
		if (contaPedida !== d.conta) erros.push(`O débito do cancelamento sai da conta do desconto (${d.conta_texto}): escolha essa conta.`);
		else if (!conta) erros.push(`A conta do desconto (${d.conta_texto}) não está mais ativa, é caixa ou não está liberada para você.`);
		const plano = n(dados.plano) > 0 ? await caixa.planoValido(t, dados.plano).catch(() => null) : null;
		if (!plano) erros.push('Informe o plano financeiro do cheque (operacional e ativo).');
		const juros = b.r2(dados.juros);
		let planoJuros = null;
		let fornecedor = d.fornecedor;
		if (juros < 0) erros.push('Os juros cobrados não podem ser negativos.');
		if (juros > 0) {
			planoJuros = n(dados.plano_juros) > 0 ? await caixa.planoValido(t, dados.plano_juros).catch(() => null) : null;
			if (!planoJuros) erros.push('Informe o plano financeiro dos juros (operacional e ativo).');
			if (!fornecedor) fornecedor = n(dados.fornecedor);
			if (!fornecedor) erros.push('Informe o fornecedor dos juros (o desconto está sem fornecedor).');
			else if (!(await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: fornecedor }, t)).length) erros.push(`O fornecedor ${fornecedor} não existe.`);
		}
		const centro = n(dados.centro);
		if (centro && !(await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: centro }, t)).length) erros.push(`O centro de custo ${centro} não existe.`);
		const historico = String(dados.historico ?? '').trim();
		if (!historico) erros.push('Informe o histórico do cancelamento.');
		const alinea = Number(dados.alinea);
		if (!regrasCheque.ALINEA.has(alinea)) erros.push('Informe a alínea da devolução.');
		const rec = dados.recebimento || null;
		const pag = dados.pagamento || null;
		if (regrasCheque.ALINEA.has(alinea) && regrasCheque.ALINEAS_SUBSTITUTO_OBRIGATORIO.includes(alinea) && !rec) {
			erros.push(`Com a alínea ${alinea} o cheque não pode ser reapresentado: gere o recebimento substituto.`);
		}
		if (erros.length) throw erro(422, erros.length === 1 ? erros[0] : 'Confira os dados do cancelamento.', erros);

		const efeitos = { desconto: d.codigo, debito: null, juros: null, recebimento: null, pagamento: null };
		const ok = await b.executar(`UPDATE ${b.FIN()}.cheques SET SITUACAO = 'C', DATA_BAIXA = '0000-00-00', CONTA_DESCONTO = 0, CHAVE_MVTO = 0,
				HISTORICO = CONVERT(CONCAT(IFNULL(HISTORICO, ''), :hist) USING latin1) WHERE CODIGO = :c AND SITUACAO = 'T'`,
		{ hist: ` (${historico})`, c: c.codigo }, t);
		if (ok !== 1) throw erro(409, 'O cheque mudou enquanto o desconto era cancelado. Atualize a tela.');
		const cancelado = await b.executar(`UPDATE ${b.FIN()}.sai_desc SET DATA_CANCEL = :data WHERE CODIGO = :id AND ${SEM_DATA('DATA_CANCEL')}`, { data, id: d.linha.id }, t);
		if (cancelado !== 1) throw erro(409, 'O desconto deste cheque já foi cancelado. Atualize a tela.');
		const debito = await baixa.conta.lancar(t, {
			conta: conta.codigo, tipo: 'D', valor: c.valor, plano: plano.codigo, centro, data,
			historico: `Cancelamento do Desconto do Cheque - Número: ${c.numero} (${historico})`,
		});
		efeitos.debito = { lancamento: debito, valor: c.valor, conta: conta.codigo };
		let codDescJuros = 0;
		if (juros > 0) {
			const logs = [];
			codDescJuros = await baixa.gerarPagamentoBaixado(t, logs, {
				data, dataLancamento: data, centro, valor: juros, plano: planoJuros.codigo, filial: d.filial, fornecedor, conta: conta.codigo,
				tipoPagamento: await efetivacao.tipoPagamento(t, d.filial), documento: String(d.codigo), historico, conciliar: false,
			});
			efeitos.juros = { pagamento: codDescJuros, valor: juros };
			efeitos.logs = logs;
		}
		Object.assign(efeitos, await ocorrencias.gerarSubstitutos(t, c, { data, recebimento: rec, pagamento: pag }, acesso));
		efeitos.situacao = efeitos.recebimento ? 'S' : 'C';
		await b.executar(`UPDATE ${b.FIN()}.cheques SET COD_DESC_JUROS = :juros, RECEB_SUBST = :r, PGTO_SUBST = :p, ALINEA = :alinea, DATA_ULT_DEVOL = :data,
				SITUACAO = :situacao WHERE CODIGO = :c`, {
			juros: codDescJuros, r: efeitos.recebimento ? efeitos.recebimento.codigo : 0, p: efeitos.pagamento ? efeitos.pagamento.codigo : 0, alinea, data,
			situacao: efeitos.situacao, c: c.codigo,
		}, t);
		return { antes: c, depois: await chequesConsulta.ler(c.codigo, acesso, { t }), efeitos, desconto: d };
	}));
}

/**
 * Cheque movimentado depois do cancelamento (409): nova devolução (DATA_ULT_DEVOL posterior), outro desconto (linha de
 * sai_desc mais nova que a do cancelamento) ou depósito cadastrado a partir do dia do cancelamento.
 */
async function recusarMovimentoPosterior(t, c, d) {
	const dataCancel = d.linha.data_cancel;
	const [ch] = await b.consultar(`SELECT DATE_FORMAT(IF(DATA_ULT_DEVOL > '1900-01-01', DATA_ULT_DEVOL, NULL), '%Y-%m-%d') AS devolucao
		FROM ${b.FIN()}.cheques WHERE CODIGO = :c`, { c: c.codigo }, t);
	if (ch && ch.devolucao && dataCancel && ch.devolucao > dataCancel) {
		throw erro(409, `O cheque nº ${c.numero} teve outra devolução (${b.dataBr(ch.devolucao)}) depois do cancelamento do desconto: o cancelamento não pode mais ser estornado.`);
	}
	const [outro] = await b.consultar(`SELECT COD_DESC AS desconto FROM ${b.FIN()}.sai_desc WHERE COD_CHEQUE = :c AND CODIGO > :id ORDER BY CODIGO DESC LIMIT 1`,
		{ c: c.codigo, id: d.linha.id }, t);
	if (outro) throw erro(409, `O cheque nº ${c.numero} entrou no desconto ${outro.desconto} depois do cancelamento: o cancelamento não pode mais ser estornado.`);
	if (dataCancel) {
		const [dep] = await b.consultar(`SELECT D.CODIGO AS deposito FROM ${b.FIN()}.depos_cheques X JOIN ${b.FIN()}.depositos D ON D.CODIGO = X.DEPOSITO
			WHERE X.CHEQUE = :c AND (D.DATA_CADASTRO >= :data OR D.DATA_DEPOSITO >= :data) LIMIT 1`, { c: c.codigo, data: dataCancel }, t);
		if (dep) throw erro(409, `O cheque nº ${c.numero} entrou no depósito ${dep.deposito} depois do cancelamento do desconto: o cancelamento não pode mais ser estornado.`);
	}
}

/**
 * Estorna o cancelamento do desconto do cheque. dados: { data } (do crédito; padrão hoje). Devolve { antes, depois,
 * efeitos, desconto }.
 */
async function estornarCancelamento(codigo, dados, acesso) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const d = await descontoDoCheque(t, codigo, acesso, { cancelado: true });
		const c = await gCheque.exigirCheque(t, codigo, acesso);
		if (!c.acoes.estornar_cancelamento.pode) throw erro(409, c.acoes.estornar_cancelamento.motivo);
		if (!d || !d.linha || n(c.desconto_cancelado.codigo) !== d.codigo) throw erro(409, 'O desconto deste cheque mudou: atualize a tela e tente de novo.');
		if (d.situacao !== 'D') throw erro(409, `O desconto ${d.codigo} deste cheque não está mais efetuado.`);
		const hoje = b.agora().data;
		const data = dados && dados.data ? b.dataValida(dados.data) : hoje;
		if (!data) throw erro(422, 'Informe uma data válida para o crédito do estorno.');
		if (data > hoje) throw erro(422, 'A data do estorno não pode ser futura.');
		const dataCancel = d.linha.data_cancel;
		if (dataCancel && data < dataCancel) throw erro(422, `A data do estorno não pode ser anterior ao cancelamento do desconto (${b.dataBr(dataCancel)}).`);
		await recusarMovimentoPosterior(t, c, d);
		if (!(await chequesConsulta.conta(d.conta, acesso, { caixa: false, t }))) {
			throw erro(422, `A conta do desconto (${d.conta_texto}) não está mais ativa, é caixa ou não está liberada para você: o crédito do estorno não pode ser lançado.`);
		}
		const efeitos = { desconto: d.codigo, credito: null, juros_excluido: null };
		if (n(c.cod_desc_juros) > 0) {
			for (const v of await baixa.titulo.vinculosConta(t, 'P', c.cod_desc_juros)) {
				const mv = await baixa.conta.ler(t, v.lancamento, { travar: true });
				if (mv && mv.conciliado === 'S') throw erro(409, `O pagamento dos juros do cancelamento (${c.cod_desc_juros}) já está conciliado na conta: desfaça a conciliação antes de estornar.`);
			}
			await baixa.excluirPagamentoGerado(t, c.cod_desc_juros);
			efeitos.juros_excluido = c.cod_desc_juros;
		}
		const credito = await baixa.conta.lancar(t, {
			conta: d.conta, tipo: 'C', valor: c.valor, plano: d.plano_dinheiro, centro: d.centro, data,
			historico: `Estorno do Cancelamento do Desconto do Cheque - Número: ${c.numero} (${d.historico})`,
		});
		efeitos.credito = { lancamento: credito, valor: c.valor, conta: d.conta };
		// Crédito único: o crédito novo fica avulso (o estorno do desconto exclui só o MOVIMENTO); por cheque: fica no cheque
		efeitos.credito.avulso = d.movimento > 0;
		const ok = await b.executar(`UPDATE ${b.FIN()}.cheques SET SITUACAO = 'T', DATA_BAIXA = :data_desconto, CONTA_DESCONTO = :conta, COD_DESC_JUROS = 0, ALINEA = 0,
				DATA_ULT_DEVOL = '0000-00-00', CHAVE_MVTO = :mv, HISTORICO = CONVERT(CONCAT(IFNULL(HISTORICO, ''), ' Estorno do cancelamento do desconto') USING latin1)
			WHERE CODIGO = :c AND SITUACAO = 'C' AND IFNULL(RECEB_SUBST, 0) = 0 AND IFNULL(PGTO_SUBST, 0) = 0`,
		{ data_desconto: d.data_desconto, conta: d.conta, mv: d.movimento > 0 ? 0 : credito, c: c.codigo }, t);
		if (ok !== 1) throw erro(409, 'O cheque mudou enquanto o cancelamento era estornado. Atualize a tela.');
		await b.executar(`UPDATE ${b.FIN()}.sai_desc SET DATA_CANCEL = '0000-00-00' WHERE CODIGO = :id`, { id: d.linha.id }, t);
		return { antes: c, depois: await chequesConsulta.ler(c.codigo, acesso, { t }), efeitos, desconto: d };
	}));
}

module.exports = { previaCancelamento, cancelar, estornarCancelamento, descontoDoCheque };
