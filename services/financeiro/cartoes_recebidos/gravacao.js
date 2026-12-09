const b = require('../baixa/banco');
const cartaoBaixa = require('../baixa/cartao');
const conciliacao = require('../baixa/cartao_conciliacao');
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Gravações dos cartões recebidos. Toda escrita em cartao_mvtos, mv_conta, saldos e ct_pagar passa pelo serviço único
 * de baixa (services/financeiro/baixa/cartao.js e cartao_conciliacao.js); aqui ficam a conferência (lançamento travado,
 * conta liberada, situação, cadastros) e os logs do desktop. Cada função devolve { ..., logs } — o controller grava os
 * logs e a auditoria depois do commit.
 *
 * Erros: b.ErroBaixa(status, mensagem, { erros }) — 404 lançamento fora do alcance, 409 situação que não permite
 * (já conciliado, antecipação...), 422 dados da tela.
 */

const ErroBaixa = b.ErroBaixa;
const recusar = (status, mensagem, erros) => { throw new ErroBaixa(status, mensagem, erros ? { erros } : undefined); };
const p2 = (n) => String(n).padStart(2, '0');
const horaAgora = () => { const d = new Date(); return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };

/** Lançamento travado e visível ao usuário (404 senão). */
async function lerTravado(t, codigo, acesso) {
	const rec = await consulta.ler(codigo, acesso, { t, travar: true });
	if (!rec) recusar(404, `Lançamento de cartão ${codigo} não encontrado ou de uma conta não liberada para você.`);
	return rec;
}

/** Barra a ação que o lançamento não permite, com o motivo do desktop (409). */
function exigir(rec, acao) {
	const a = rec.acoes[acao];
	if (!a.pode) recusar(409, a.motivo);
}

// ------------------------------------------------------------------ cadastros da conciliação

async function plano(t, codigo, rotulo, problemas) {
	const [p] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TIPO AS tipo, ATIVO AS ativo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :codigo`, { codigo }, t);
	if (!p) problemas.push(`${rotulo}: plano financeiro ${codigo} não encontrado.`);
	else if (p.tipo !== 'O') problemas.push(`${rotulo}: escolha um plano financeiro operacional (o ${codigo} - ${p.nome} é totalizador).`);
	else if (p.ativo === 'N') problemas.push(`${rotulo}: o plano financeiro ${codigo} - ${p.nome} está inativo.`);
	return p || null;
}

async function centro(t, codigo, rotulo, problemas) {
	if (!codigo) return null;
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, ATIVO AS ativo FROM ${b.PRI()}.centro_custo WHERE CODIGO = :codigo`, { codigo }, t);
	if (!c) problemas.push(`${rotulo}: centro de custo ${codigo} não encontrado.`);
	else if (c.ativo === 'N') problemas.push(`${rotulo}: o centro de custo ${codigo} - ${c.nome} está inativo.`);
	return c || null;
}

/** Fornecedor, plano, centro, tipo de pagamento e empresa do título da taxa (ConciliaCartao: Localiza*). */
async function conferirPagamentoTaxa(t, p, problemas) {
	const antes = problemas.length;
	problemas.push(...regras.exigenciasTaxa(p));
	if (problemas.length > antes) return;
	const [[f], [tp], [e]] = await Promise.all([
		b.consultar(`SELECT CODIGO AS codigo FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: p.fornecedor }, t),
		b.consultar(`SELECT CODIGO AS codigo FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') <> 'N'`, { c: p.tipo_pagamento }, t),
		b.consultar(`SELECT FILIAL AS filial FROM ${b.PRI()}.empresas WHERE FILIAL = :c`, { c: p.filial }, t),
	]);
	if (!f) problemas.push(`Fornecedor ${p.fornecedor} não encontrado.`);
	await plano(t, p.plano, 'Taxa', problemas);
	await centro(t, p.centro, 'Taxa', problemas);
	if (!tp) problemas.push(`Tipo de pagamento ${p.tipo_pagamento} não encontrado ou inativo.`);
	if (!e) problemas.push(`Empresa ${p.filial} não encontrada.`);
}

/** Parâmetro "Permitir baixa múltipla" = N libera o "usar plano e centro do título original" (cbxOriginal do desktop). */
async function permiteTituloOriginal(t) {
	const [p] = await b.consultar(`SELECT PERMITIR_BAIXA_MULTIPLA AS multipla FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	return String(p && p.multipla || '').trim() === 'N';
}

// ------------------------------------------------------------------ conciliar e estornar

/**
 * Concilia os lançamentos selecionados (ConciliaCartao.btnEfetuarClick): para cada um, o crédito do bruto na conta
 * (conciliado na data), a taxa como título a pagar já pago e o cartão marcado como baixado. Tudo ou nada.
 * Devolve { data, itens: [{ codigo, conta, bruto, percentual, taxa, liquido, mv_conta, ct_pagar }], totais, logs }.
 */
async function conciliar(body, acesso) {
	const { dados, problemas } = regras.normalizarConciliacao(body);
	if (problemas.length) recusar(422, 'Confira os dados da conciliação.', problemas);
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const codigos = dados.itens.map((i) => i.codigo).sort((x, y) => x - y);
		// Trava em ordem crescente (duas conciliações ao mesmo tempo não se cruzam)
		await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.cartao_mvtos WHERE CODIGO IN (:codigos) ORDER BY CODIGO FOR UPDATE`, { codigos }, t);
		const situacao = [];
		const calculo = [];
		const lidos = [];
		for (const item of dados.itens) {
			const rec = await consulta.ler(item.codigo, acesso, { t });
			if (!rec) { situacao.push(`Lançamento ${item.codigo}: não encontrado ou de uma conta não liberada para você.`); continue; }
			if (!rec.acoes.conciliar.pode) { situacao.push(`Lançamento ${item.codigo}: ${rec.acoes.conciliar.motivo}`); continue; }
			const c = regras.calcularTaxa(rec.bruto, { percentual: item.percentual, liquido: item.liquido, taxaAtual: rec.taxa });
			if (c.erro) { calculo.push(`Lançamento ${item.codigo}: ${c.erro}.`); continue; }
			lidos.push({ rec, ...c });
		}
		if (situacao.length) recusar(409, 'Alguns lançamentos não podem ser conciliados. Consulte de novo.', situacao);
		if (calculo.length) recusar(422, 'Confira a taxa e o líquido dos lançamentos.', calculo);

		const erros = [];
		if (dados.usar_titulo) {
			if (!(await permiteTituloOriginal(t))) erros.push('O plano e o centro do título original só valem com o parâmetro "Permitir baixa múltipla" desligado.');
			const semTitulo = lidos.filter((l) => !l.rec.lista_titulos.length).map((l) => l.rec.codigo);
			if (semTitulo.length) erros.push(`Não encontrado o título originador do lançamento ${semTitulo.join(', ')}. Informe o plano financeiro e o centro de custo para conciliar.`);
		} else {
			await plano(t, dados.plano, 'Valor recebido', erros);
			await centro(t, dados.centro, 'Valor recebido', erros);
		}
		const comTaxa = lidos.some((l) => l.taxa > 0);
		if (comTaxa) await conferirPagamentoTaxa(t, dados.pagamento, erros);
		if (erros.length) recusar(422, 'Confira os dados da conciliação.', erros);

		const comissao = await conciliacao.comissaoPeloCartao(t);
		const logs = [];
		const itens = [];
		for (const l of lidos) {
			const origem = dados.usar_titulo ? l.rec.lista_titulos[0] : null;
			const r = await conciliacao.conciliar(t, logs, {
				codigo: l.rec.codigo, conta: l.rec.conta, bruto: l.rec.bruto,
				historico: l.rec.historico || `Conciliação do cartão ${l.rec.codigo} - ${l.rec.cartao_nome}`.trim(),
			}, {
				data: dados.data, plano: origem ? origem.plano : dados.plano, centro: origem ? origem.centro : dados.centro,
				percentual: l.percentual, liquido: l.liquido, taxa: l.taxa, comissao,
				pagamentoTaxa: { ...dados.pagamento, tipoPagamento: dados.pagamento.tipo_pagamento },
				origem: origem ? { titulo: origem.titulo, plano: origem.plano, centro: origem.centro } : null,
			});
			itens.push({ codigo: l.rec.codigo, conta: l.rec.conta, conta_nome: l.rec.conta_nome, cartao_nome: l.rec.cartao_nome, bruto: l.rec.bruto,
				percentual: l.percentual, taxa: l.taxa, liquido: l.liquido, taxa_antes: l.rec.taxa, ...r });
		}
		const soma = (k) => b.r2(itens.reduce((s, i) => s + i[k], 0));
		return { data: dados.data, itens, totais: { quantidade: itens.length, bruto: soma('bruto'), taxa: soma('taxa'), liquido: soma('liquido') }, logs };
	}));
}

/** Estorna a conciliação de um lançamento (ppEstornarClick). Devolve { antes, logs }. */
async function estornar(codigo, acesso) {
	return b.emTransacao(null, async (t) => {
		const rec = await lerTravado(t, codigo, acesso);
		exigir(rec, 'estornar');
		const logs = [];
		const comissao = await conciliacao.comissaoPeloCartao(t);
		await conciliacao.estornar(t, logs, { codigo: rec.codigo, bruto: rec.bruto, din: rec.mvto_din, jur: rec.mvto_jur }, { comissao });
		return { antes: rec, logs };
	});
}

// ------------------------------------------------------------------ manutenção do lançamento

const IDENTIFICACAO = {
	nsu: { coluna: 'doc', nome: 'NSU', log: 'NSU' },
	autorizacao: { coluna: 'autorizacao', nome: 'código de autorização', log: 'CÓDIGO DE AUTORIZAÇÃO' },
};

/** Altera o NSU ou o código de autorização (uAlteraNSU / uAlteraCodigoAutorizacao). Devolve { antes, depois, logs }. */
async function alterarIdentificacao(codigo, campo, valor, acesso) {
	const cfg = IDENTIFICACAO[campo];
	if (!cfg) recusar(404, 'Campo não encontrado.');
	const r = regras.identificacao(valor, cfg.nome);
	if (r.erro) recusar(422, r.erro, [r.erro]);
	return b.emTransacao(null, async (t) => {
		const rec = await lerTravado(t, codigo, acesso);
		exigir(rec, campo);
		const antes = rec[campo];
		await cartaoBaixa.alterarIdentificacao(t, rec.codigo, { [cfg.coluna]: r.valor });
		const log = `ALTERAÇÃO DE ${cfg.log}: Número Lançamento: ${rec.codigo}; ${cfg.log} Anterior: ${antes}; ${cfg.log} Novo : ${r.valor}; Data : ${b.dataBr(b.agora().data)}; Hora: ${horaAgora()}`;
		return { antes, depois: r.valor, logs: [['5', log]] };
	});
}

/**
 * Lançamentos que mudam junto na troca de cartão (TListaMovimentoCartao.getListaParcelas): as outras parcelas do
 * mesmo cartão, NSU e data, do mesmo título; só as ainda em aberto e sem antecipação. Sempre inclui o próprio.
 */
async function parcelasDoMovimento(t, rec) {
	if (!rec.titulos) return [rec.codigo];
	const linhas = await b.consultar(`SELECT DISTINCT cmx.CODIGO AS codigo FROM ${b.FIN()}.cartao_mvtos cm
		JOIN ${b.FIN()}.contas_cartoes cc ON cc.CARTAO = cm.CODIGO
		JOIN ${b.FIN()}.cartao_mvtos cmx ON cmx.CONTA = cm.CONTA AND cmx.CARTAO = cm.CARTAO AND cmx.DOC_CARTAO <=> cm.DOC_CARTAO
			AND cmx.DATA_LANCAMENTO = cm.DATA_LANCAMENTO AND cmx.BAIXADO = 'N' AND cmx.COD_ANTECIPACAO = 0
		JOIN ${b.FIN()}.contas_cartoes ccx ON ccx.CARTAO = cmx.CODIGO AND ccx.CT_RECEB = cc.CT_RECEB
		WHERE cm.CODIGO = :codigo ORDER BY cmx.CODIGO FOR UPDATE`, { codigo: rec.codigo }, t);
	return [...new Set([rec.codigo, ...linhas.map((l) => Number(l.codigo))])].sort((x, y) => x - y);
}

/**
 * Troca a conta/cartão do lançamento e das parcelas dele (Alterar Cartão/Bandeira). Cartão que integra com a XKEY
 * Conciliação gera a pendência do título. Devolve { codigos, antes, cartao, logs }.
 */
async function trocarCartao(codigo, cartaoId, acesso) {
	const id = regras.codigo(cartaoId);
	if (!id) recusar(422, 'Escolha o novo cartão.', ['Escolha o novo cartão.']);
	return b.emTransacao(null, async (t) => {
		const rec = await lerTravado(t, codigo, acesso);
		exigir(rec, 'trocar_cartao');
		const [novo] = await consulta.cartoes(acesso, { codigo: id, t });
		if (!novo) recusar(422, 'Cartão não encontrado, inativo ou de uma conta não liberada para você.', ['Cartão não encontrado, inativo ou de uma conta não liberada para você.']);
		if (novo.conta === rec.conta && novo.cartao === rec.cartao) recusar(422, 'O lançamento já é deste cartão.', ['O lançamento já é deste cartão.']);
		const codigos = await parcelasDoMovimento(t, rec);
		await cartaoBaixa.trocarCartao(t, codigos, novo);
		const logs = codigos.map((c) => ['5', `ALTERACAO DO CARTAO DO MOVIMENTO DE CARTAO ${c} CONTA=${novo.conta_nome}; CARTAO=${novo.nome}; JUROS=${b.moeda(novo.taxa)}`]);
		if (novo.integrar_conciliadora === 'S') {
			for (const tit of rec.lista_titulos) await cartaoBaixa.pendenciaConciliadora(t, tit.titulo);
		}
		return { codigos, antes: rec, cartao: novo, logs };
	});
}

/**
 * Lançamento de cartão feito à mão (CADCARTAO.pas, Gravar): uma linha (débito ou crédito administradora) ou uma por
 * parcela (crédito loja), com a data de hoje e o crédito a partir do vencimento informado. Devolve { codigos, logs }.
 */
async function novo(body, acesso) {
	const { dados, problemas } = regras.normalizarNovo(body);
	if (problemas.length) recusar(422, 'Confira os dados do lançamento.', problemas);
	return b.emTransacao(null, async (t) => {
		const erros = [];
		const [cartao] = await consulta.cartoes(acesso, { codigo: dados.cartao, t });
		if (!cartao) erros.push('Cartão não encontrado, inativo ou de uma conta não liberada para você.');
		const [cliente] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: dados.cliente }, t);
		if (!cliente) erros.push(`Cliente ${dados.cliente} não encontrado.`);
		if (erros.length) recusar(422, 'Confira os dados do lançamento.', erros);
		const hoje = b.agora().data;
		const parcelas = cartaoBaixa.parcelas(cartao, { valor: dados.valor, quantidade: dados.parcelas, vencimento: dados.vencimento, data: hoje });
		const historico = `Cartão cadastrado manualmente. Cliente ${cliente.codigo}-${cliente.nome}. ${dados.historico}`.trim();
		const codigos = [];
		const logs = [];
		for (const p of parcelas) {
			codigos.push(await cartaoBaixa.inserir(t, cartao, p, { data: hoje, doc: dados.nsu, autorizacao: dados.autorizacao, historico, cliente: cliente.codigo }));
			logs.push(['1', `CONTA/CARTÃO: ${cartao.conta}/${String(cartao.cartao).padStart(4, '0')}/${cartao.nome}, Cliente = ${cliente.codigo} Valor = ${b.moeda(p.bruto)}`]);
		}
		return { codigos, parcelas, cartao, logs };
	});
}

/** Exclui um lançamento feito à mão, em aberto (Excluir do desktop). Devolve { antes, logs }. */
async function excluir(codigo, acesso) {
	return b.emTransacao(null, async (t) => {
		const rec = await lerTravado(t, codigo, acesso);
		exigir(rec, 'excluir');
		if (!(await cartaoBaixa.excluirAvulso(t, rec.codigo))) recusar(409, 'O lançamento mudou enquanto você excluía. Consulte de novo.');
		return { antes: rec, logs: [['3', `LANÇAMENTO DE CARTÃO - Cód.: ${rec.codigo}; Conta: ${rec.conta_nome}; CARTÃO: ${rec.cartao_nome}`]] };
	});
}

module.exports = { ErroBaixa, conciliar, estornar, alterarIdentificacao, trocarCartao, novo, excluir, parcelasDoMovimento };
