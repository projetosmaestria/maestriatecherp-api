const b = require('../baixa/banco');
const recebiveisBaixa = require('../baixa/cartao_antecipacao');
const cadastros = require('../transferencia_contas');
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Inclusão, alteração e exclusão da antecipação de cartões (AntecipaCartoes.pas SpeedButton3Click e
 * CadAntecipaCartao.pas btnExcluirClick). A antecipação em aberto só reserva os recebíveis (cartao_mvtos.COD_ANTECIPACAO);
 * o dinheiro e os pagamentos só são lançados ao efetuar (efetivacao.js).
 *
 * Gravações (as do desktop):
 *   antec_cartao  SITUACAO 'A', TOTAL_GERAL = bruto, TOTAL_JUROS = bruto − recebido, VALOR_JUROS = taxas do cartão,
 *                 VALOR_DESMEMBRAMENTO = líquido − recebido, DATA_FINAL e o histórico "Antecipação do cartão: …";
 *   cartao_mvtos  COD_ANTECIPACAO dos recebíveis escolhidos (ao alterar, os que saíram voltam a 0).
 * Acrescentado (*): centro de custo do crédito; DATA_FINAL = o maior crédito dos recebíveis escolhidos (no desktop era o
 * filtro "crédito até" da tela); recebíveis só da conta e do cartão e travados; cadastros conferidos; uma transação.
 */

const ErroAntecipacao = b.ErroBaixa;
const recusar = (status, message, erros) => { throw new ErroAntecipacao(status, erros && erros.length ? `${message}<br>${erros.join('<br>')}` : message, erros ? { erros } : {}); };

/** Antecipação travada (FOR UPDATE) e liberada ao usuário; 404 quando não existe. */
async function lerTravada(t, codigo, acesso) {
	const a = await consulta.ler(codigo, acesso, { t, travar: true });
	if (!a) recusar(404, 'Antecipação não encontrada ou de conta não liberada para você.');
	return a;
}

/** Exige a situação: 'A' (em aberto) ou 'B' (efetuada), com a mensagem do desktop. */
function exigirSituacao(a, situacao, acao) {
	if (a.situacao === situacao) return;
	recusar(409, situacao === 'A'
		? `A antecipação ${a.codigo} já foi efetuada: não é possível ${acao}. Estorne antes.`
		: `A antecipação ${a.codigo} ainda não foi efetuada: não é possível ${acao}.`);
}

async function conferirPlano(t, codigo, rotulo, problemas) {
	const p = await cadastros.lerPlano(codigo, t);
	if (!p) problemas.push(`${rotulo}: plano financeiro ${codigo} não encontrado.`);
	else if (!p.operacional) problemas.push(`${rotulo}: o plano financeiro ${p.codigo} - ${p.nome} não é operacional.`);
	else if (!p.ativo) problemas.push(`${rotulo}: o plano financeiro ${p.codigo} - ${p.nome} está inativo.`);
}

async function conferirPagamento(t, { empresa, fornecedor, tipo }, rotulo, acesso, problemas) {
	const [[e], [f], [tp]] = await Promise.all([
		b.consultar(`SELECT E.FILIAL AS filial FROM ${b.PRI()}.empresas E WHERE E.FILIAL = :f ${acesso.empresas || ''}`, { f: empresa }, t),
		b.consultar(`SELECT CODIGO AS codigo FROM ${b.PUB()}.cad_forn WHERE CODIGO = :f`, { f: fornecedor }, t),
		b.consultar(`SELECT CODIGO AS codigo FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') <> 'N'`, { c: tipo }, t),
	]);
	if (!e) problemas.push(`${rotulo}: empresa ${empresa} não encontrada ou não liberada para você.`);
	if (!f) problemas.push(`${rotulo}: fornecedor ${fornecedor} não encontrado.`);
	if (!tp) problemas.push(`${rotulo}: tipo de pagamento ${tipo} não encontrado ou inativo.`);
}

/** Confere conta, cartão e cadastros; devolve { conta, cartao } ou lança 422 com a lista. */
async function conferirCadastros(t, d, acesso) {
	const problemas = [];
	const [c] = await b.consultar(`SELECT ct.CODIGO AS codigo, TRIM(ct.NOME) AS nome, ct.TIPO_CONTA AS tipo, ct.ATIVA AS ativa FROM ${b.FIN()}.ct_mvto ct
		WHERE ct.CODIGO = :conta ${acesso.contas || ''}`, { conta: d.conta }, t);
	if (!c) problemas.push(`Conta movimento ${d.conta} não encontrada ou não liberada para você.`);
	else if (c.tipo === 'C') problemas.push(`A conta ${c.codigo} - ${c.nome} é do tipo caixa e não recebe antecipação de cartões.`);
	else if (String(c.ativa || 'S').toUpperCase() === 'N') problemas.push(`A conta ${c.codigo} - ${c.nome} está inativa.`);
	const cartao = c ? await consulta.cartaoDaConta(d.conta, d.cartao, t) : null;
	if (c && !cartao) problemas.push(`O cartão ${d.cartao} não existe ou está inativo na conta ${c.codigo} - ${c.nome}.`);

	await conferirPlano(t, d.plano_dinheiro, 'Valor recebido', problemas);
	if (d.centro) {
		const cc = await cadastros.lerCentro(d.centro, t);
		if (!cc) problemas.push(`Centro de custo ${d.centro} não encontrado.`);
		else if (!cc.ativo) problemas.push(`O centro de custo ${cc.codigo} - ${cc.nome} está inativo.`);
	}
	await conferirPagamento(t, { empresa: d.empresa, fornecedor: d.fornecedor, tipo: d.tipo_pagamento }, 'Pagamento das tarifas/juros', acesso, problemas);
	await conferirPlano(t, d.plano_tarifa, 'Pagamento das tarifas/juros', problemas);
	if (d.desmembrar) {
		const dm = d.desmembramento;
		await conferirPagamento(t, { empresa: dm.empresa, fornecedor: dm.fornecedor, tipo: dm.tipo_pagamento }, 'Pagamento dos juros de antecipação', acesso, problemas);
		await conferirPlano(t, dm.plano, 'Pagamento dos juros de antecipação', problemas);
	}
	if (problemas.length) recusar(422, 'Confira os dados da antecipação.', problemas);
	return { conta: c, cartao };
}

/**
 * Trava e confere os recebíveis escolhidos: da conta e do cartão, não conciliados e livres (ou desta antecipação).
 * Devolve [{ codigo, bruto, taxa, credito }].
 */
async function conferirRecebiveis(t, d, antecipacao = 0) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, CONTA AS conta, CARTAO AS cartao, VALOR_BRUTO AS bruto, JUROS AS taxa, BAIXADO AS baixado,
			COD_ANTECIPACAO AS antecipacao, DATE_FORMAT(NULLIF(DATA_CREDITO, '0000-00-00'), '%Y-%m-%d') AS credito
		FROM ${b.FIN()}.cartao_mvtos WHERE CODIGO IN (:lista) ORDER BY CODIGO FOR UPDATE`, { lista: d.recebiveis }, t);
	const achados = new Map(linhas.map((l) => [Number(l.codigo), l]));
	const problemas = [];
	for (const codigo of d.recebiveis) {
		const l = achados.get(codigo);
		if (!l) problemas.push(`Recebível ${codigo} não encontrado.`);
		else if (Number(l.conta) !== d.conta || Number(l.cartao) !== d.cartao) problemas.push(`O recebível ${codigo} não é da conta e do cartão escolhidos.`);
		else if (l.baixado === 'S') problemas.push(`O recebível ${codigo} já foi conciliado.`);
		else if (Number(l.antecipacao) && Number(l.antecipacao) !== antecipacao) problemas.push(`O recebível ${codigo} já está na antecipação ${l.antecipacao}.`);
	}
	if (problemas.length) recusar(409, 'Alguns recebíveis não podem entrar na antecipação. Consulte de novo.', problemas);
	return linhas.map((l) => ({ codigo: Number(l.codigo), bruto: b.r2(l.bruto), taxa: b.r2(l.taxa), credito: l.credito || '' }));
}

/** Colunas gravadas em antec_cartao a partir do pedido conferido. */
function colunas(d, calc, { cartao, dataFinal }) {
	const dm = d.desmembramento;
	return {
		CONTA: d.conta, CARTAO: d.cartao, DATA_ANTECIPACAO: d.data_antecipacao, DATA_FINAL: dataFinal || '0000-00-00',
		TOTAL_JUROS: calc.total_juros, TOTAL_GERAL: calc.bruto, VALOR_JUROS: calc.taxas_cartao, VALOR_DESMEMBRAMENTO: calc.juros_antecipacao,
		PLANO_DINHEIRO: d.plano_dinheiro, PLANO_TARIFA: d.plano_tarifa, LIG_ID_CENTROCUSTO: d.centro || null,
		EMPRESA: d.empresa, FORNEC_PAG: d.fornecedor, TIPO_PAG: d.tipo_pagamento, DESMEMBRAR_JUROS: d.desmembrar ? 'S' : 'N',
		EMPRESA_DESMEMBRAMENTO: d.desmembrar ? dm.empresa : 0, FORNECEDOR_DESMEMBRAMENTO: d.desmembrar ? dm.fornecedor : 0,
		TIPO_PAGAMENTO_DESMEMBRAMENTO: d.desmembrar ? dm.tipo_pagamento : 0, PLANO_TARIFA_DESMEMBRAMENTO: d.desmembrar ? dm.plano : 0,
		HISTORICO: regras.historico({ cartao: cartao.descricao, dataFinal, observacao: d.observacao }),
	};
}

const textoLog = (codigo, d, calc) => `ANTECIPAÇÃO DE CARTÕES RECEBIDOS - Código: ${codigo}; Data da antecipação: ${regras.dataBr(d.data_antecipacao)}; Valor: ${b.moeda(calc.bruto)}`;

/**
 * Inclui (codigo vazio) ou altera (só em aberto) uma antecipação. `acesso` = { contas, empresas } (condições SQL das
 * contas e empresas liberadas). Devolve { codigo, acao: 'I'|'A', antes, depois, logs }.
 */
async function salvar(pedido, acesso = {}, codigo = 0, transacao = null) {
	const { dados: d, problemas } = regras.normalizar(pedido);
	if (problemas.length) recusar(422, 'Confira os dados da antecipação.', problemas);
	return b.emTransacao(transacao, async (t) => {
		const antes = codigo ? await lerTravada(t, codigo, acesso) : null;
		if (antes) exigirSituacao(antes, 'A', 'alterar');
		const { cartao } = await conferirCadastros(t, d, acesso);
		const recebiveis = await conferirRecebiveis(t, d, codigo);
		const calc = regras.calcular(recebiveis, d.recebido);
		const erros = regras.conferirValores(calc, d.desmembrar);
		if (erros.length) recusar(422, 'Confira os valores da antecipação.', erros);
		const dataFinal = recebiveis.map((r) => r.credito).filter(Boolean).sort().pop() || '';
		const valores = colunas(d, calc, { cartao, dataFinal });
		const nomes = Object.keys(valores);

		let id = codigo;
		if (codigo) {
			await b.executar(`UPDATE ${b.FIN()}.antec_cartao SET ${nomes.map((n) => `${n} = :${n}`).join(', ')} WHERE CODIGO = :codigo`, { ...valores, codigo }, t);
			await recebiveisBaixa.liberar(t, codigo, { exceto: d.recebiveis });
		} else {
			const extras = { DATA_CADASTRO: b.agora().data, SITUACAO: 'A', DATA_EFETIVACAO: '0000-00-00', MVTO_DIN: 0, MVTO_TAR: 0, MVTO_DESMEMBRAMENTO: 0 };
			const todas = { ...extras, ...valores };
			id = await b.inserir(`INSERT INTO ${b.FIN()}.antec_cartao (${Object.keys(todas).join(', ')}) VALUES (${Object.keys(todas).map((n) => `:${n}`).join(', ')})`, todas, t);
		}
		await recebiveisBaixa.reservar(t, id, d.recebiveis);
		const depois = await consulta.ler(id, {}, { t });
		return { codigo: id, acao: codigo ? 'A' : 'I', antes, depois, logs: [[codigo ? '2' : '1', textoLog(id, d, calc)]] };
	});
}

/** Exclui uma antecipação em aberto, liberando os recebíveis (btnExcluirClick). Devolve { antes, logs }. */
async function excluir(codigo, acesso = {}, transacao = null) {
	return b.emTransacao(transacao, async (t) => {
		const a = await lerTravada(t, codigo, acesso);
		exigirSituacao(a, 'A', 'excluir');
		await recebiveisBaixa.liberar(t, a.codigo);
		await b.executar(`DELETE FROM ${b.FIN()}.antec_cartao WHERE CODIGO = :codigo`, { codigo: a.codigo }, t);
		const texto = `EXCLUSÃO DA ANTECIPAÇÃO DE CARTÕES - Código: ${a.codigo}; Valor: ${b.moeda(a.bruto)}; Data de cadastro: ${regras.dataBr(a.cadastro)}; Data de efetivação: ${regras.dataBr(a.efetivacao)}`;
		return { antes: a, logs: [['3', texto]] };
	});
}

module.exports = { ErroAntecipacao, recusar, lerTravada, exigirSituacao, salvar, excluir, _interno: { conferirCadastros, conferirRecebiveis, colunas } };
