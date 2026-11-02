const b = require('./banco');
const conta = require('./conta');
const titulo = require('./titulo');
const caixa = require('../caixa_balcao');
const comissao = require('./comissao');

/*
 * Serviço único de baixa de títulos (contas a receber e a pagar). Regra do api/CLAUDE.md ("Baixa de títulos"):
 * nenhum outro código grava valor pago, data de pagamento ou COD_CAIXA em ct_receb/ct_pagar, nem os vínculos da
 * baixa (contas_mvtos, caixas_mvtos) e os lançamentos de caixa (mv_caixa). Trava: scripts/verificar_baixas.js.
 *
 *   baixar()          baixa pela tela: com o caixa do usuário aberto, lança no caixa (mv_caixa + caixas_mvtos +
 *                     COD_CAIXA, como o desktop); sem caixa aberto, lança na conta informada (mv_conta + contas_mvtos)
 *   estornar()        desfaz a baixa: tira do caixa (e regrava os saldos da sessão, aberta ou fechada) e/ou da conta
 *   gerarPagamentoBaixado / excluirPagamentoGerado   título a pagar já baixado e conciliado (taxas da conciliadora)
 *   baixarPelaConta / desfazerBaixaDaConta           baixa ligada a um lançamento de conta existente (extrato OFX)
 * Na baixa e no estorno de títulos a receber, a comissão é liberada/bloqueada como no desktop (comissao.js, parâmetros
 * TIPO_PGTO_COMIS e LIBER_COMIS); a baixa de vários títulos segue o parâmetro PERMITIR_BAIXA_MULTIPLA.
 * Primitivas para quem precisa compor (sempre na transação de quem chama): banco, conta, titulo.
 *
 * Fonte no desktop: BAIXAR_RECEBER.pas / BAIXAR_PAGAR.pas (btnBaixarClick), FuncoesFinanceiro.pas (BaixarPagamento,
 * BaixarRecebimento, GerarPagamento, getProximoCodigoBaixa), DADOS.pas (Lanca_Caixa, Lanca_Conta, Saldo_Conta,
 * Gravar_Caixas_Mvtos, Gravar_Contas_Mvtos).
 */

const NOME = { R: { titulo: 'título a receber', baixa: 'Recebimento', pessoa: 'Cliente' }, P: { titulo: 'título a pagar', baixa: 'Pagamento', pessoa: 'Fornecedor' } };
const MAX_TITULOS = 100;

/** Total devido de um título na baixa: valor − desconto + juros + multa + acréscimo (VALOR_PAGO do desktop). */
function totalDevido(t, ajuste = {}) {
	const desconto = ajuste.desconto !== undefined ? Number(ajuste.desconto) || 0 : Number(t.desconto) || 0;
	const juros = ajuste.juros !== undefined ? Number(ajuste.juros) || 0 : Number(t.juros) || 0;
	const multa = ajuste.multa !== undefined ? Number(ajuste.multa) || 0 : Number(t.multa) || 0;
	return b.r2((Number(t.valor) || 0) - desconto + juros + multa + (Number(t.acrescimo) || 0));
}

/**
 * Confere o pedido de baixa (sem banco): tipo, data, espécie, títulos e ajustes. Devolve o pedido normalizado ou
 * lança ErroBaixa 422 com todos os problemas.
 */
function normalizarPedido({ tipo, titulos, data, especie = 'D', conta: contaBaixa, contaPix, historico = '' }) {
	const erros = [];
	if (!NOME[tipo]) erros.push('Tipo de título inválido (R = a receber, P = a pagar).');
	const lista = (Array.isArray(titulos) ? titulos : []).map((x) => (typeof x === 'object' && x ? x : { codigo: x }))
		.map((x) => ({ ...x, codigo: Number(x.codigo) || 0 }));
	if (!lista.length) erros.push('Escolha ao menos um título.');
	if (lista.length > MAX_TITULOS) erros.push(`Baixe até ${MAX_TITULOS} títulos por vez.`);
	if (lista.some((x) => !(x.codigo > 0))) erros.push('Há título sem código na lista.');
	const repetidos = lista.map((x) => x.codigo).filter((c, i, l) => l.indexOf(c) !== i);
	if (repetidos.length) erros.push(`Título repetido na lista: ${[...new Set(repetidos)].join(', ')}.`);
	for (const x of lista) {
		for (const c of ['desconto', 'juros', 'multa', 'valor_pago']) {
			if (x[c] !== undefined && x[c] !== null && x[c] !== '' && !(Number(x[c]) >= 0)) erros.push(`Valor inválido em ${c} do título ${x.codigo}.`);
		}
	}
	const dia = data ? b.dataValida(data) : b.agora().data;
	if (!dia) erros.push('Data do pagamento inválida.');
	if (!['D', 'X'].includes(especie)) erros.push('A baixa pelo SAX Web aceita dinheiro (D) ou Pix (X); cheque, cartão e crédito ainda são baixados no SAX desktop.');
	if (especie === 'X' && !(Number(contaPix) > 0)) erros.push('Informe a conta que recebe o Pix.');
	if (especie === 'X' && tipo === 'P') erros.push('Pagamento com Pix é lançado na conta: informe a conta da baixa (sem caixa aberto).');
	if (erros.length) throw new b.ErroBaixa(422, erros.join(' '), { erros });
	return { tipo, titulos: lista, data: dia, especie, conta: Number(contaBaixa) || 0, contaPix: Number(contaPix) || 0, historico: String(historico || '').trim() };
}

/** Confere os títulos lidos (sem banco): em aberto, não agrupados e sem baixa parcial. */
function conferirTitulos(pedido, lidos) {
	const erros = [];
	const nome = NOME[pedido.tipo].titulo;
	for (const x of pedido.titulos) {
		const t = lidos.get(x.codigo);
		if (!t) { erros.push(`O ${nome} ${x.codigo} não foi encontrado.`); continue; }
		const ident = `O ${nome} ${t.codigo}${t.documento ? ` (doc. ${t.documento})` : ''}`;
		if (t.baixado) erros.push(`${ident} já está baixado${t.data_pagamento ? ` em ${b.dataBr(t.data_pagamento)}` : ''}.`);
		if (Number(t.agrup_destino) > 0) erros.push(`${ident} foi agrupado ou desmembrado e não é baixado diretamente.`);
		// O desktop baixa junto os títulos de origem do agrupamento (proporcionalmente); a baixa do SAX Web ainda não faz isso
		if (pedido.tipo === 'R' && Number(t.agrup_origem) > 0) erros.push(`${ident} foi gerado por agrupamento/desmembramento: a baixa dele ainda é feita no SAX desktop.`);
		const devido = totalDevido(t, x);
		if (!(devido > 0)) erros.push(`${ident} não tem valor a baixar.`);
		const pago = x.valor_pago !== undefined && x.valor_pago !== null && x.valor_pago !== '' ? b.r2(x.valor_pago) : devido;
		if (Math.abs(pago - devido) > 0.004) erros.push(`${ident}: o valor pago (R$ ${b.moeda(pago)}) é diferente do total (R$ ${b.moeda(devido)}); baixa parcial ainda é feita no SAX desktop.`);
	}
	if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });
}

/**
 * Parâmetro do sistema PERMITIR_BAIXA_MULTIPLA (desktop: consulta de recebimentos e de pagamentos): N = um título por vez;
 * SIM_MESMO_PLANO_FINANCEIRO = vários, desde que do mesmo plano financeiro (só nos recebimentos, como o desktop); S = livre.
 */
async function conferirBaixaMultipla(pedido, lidos, t) {
	if (pedido.titulos.length < 2) return;
	const [p] = await b.consultar(`SELECT PERMITIR_BAIXA_MULTIPLA AS v FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	const regra = String((p && p.v) || 'S').trim().toUpperCase();
	if (regra === 'N') {
		throw new b.ErroBaixa(422, 'A baixa de vários títulos de uma vez não é permitida (parâmetro do sistema "Permitir baixa de vários títulos de uma vez"). Baixe um título por vez.');
	}
	if (regra === 'SIM_MESMO_PLANO_FINANCEIRO' && pedido.tipo === 'R') {
		const planos = new Set([...lidos.values()].map((x) => Number(x.plano) || 0));
		if (planos.size > 1) throw new b.ErroBaixa(422, 'Só é permitido baixar juntos títulos do mesmo plano financeiro (parâmetro do sistema "Permitir baixa de vários títulos de uma vez").');
	}
}

function historicoDaBaixa(pedido, t, valor) {
	const n = NOME[pedido.tipo];
	const base = `Baixa do ${n.baixa} - Documento: ${t.documento || t.codigo}; Valor: ${b.moeda(valor)}; ${n.pessoa}: ${t.pessoa}`;
	return pedido.historico ? `${base}. ${pedido.historico}` : base;
}

/**
 * Baixa títulos (tela de baixa do SAX Web). Com o caixa do usuário aberto, a baixa entra no caixa: lançamento de
 * dinheiro (ou Pix, que também entra na conta do Pix) por título — crédito no recebimento, débito no pagamento —,
 * vínculo em caixas_mvtos com o COD_BAIXA e COD_CAIXA no título; os saldos da sessão são regravados. Sem caixa
 * aberto, lança na conta informada (mv_conta + saldo da conta + contas_mvtos). Sem caixa nem conta: 422.
 *
 * pedido: { tipo: 'R'|'P', titulos: [{ codigo, desconto?, juros?, multa?, valor_pago? }], data?, especie?: 'D'|'X',
 *           conta?, contaPix?, historico? }; usuario: código do colaborador (caixa aberto dele).
 * Devolve { cod_baixa, destino: { tipo: 'caixa', sessao, caixa_nome } | { tipo: 'conta', conta, conta_nome }, titulos: [...] }.
 */
async function baixar(pedidoBruto, { usuario, transaction = null } = {}) {
	const pedido = normalizarPedido(pedidoBruto);
	return b.comTravaCodBaixa(() => b.emTransacao(transaction, async (t) => {
		const lidos = new Map();
		for (const x of [...pedido.titulos].sort((p, q) => p.codigo - q.codigo)) {
			const lido = await titulo.ler(t, pedido.tipo, x.codigo, { travar: true });
			if (lido) lidos.set(x.codigo, lido);
		}
		conferirTitulos(pedido, lidos);
		await conferirBaixaMultipla(pedido, lidos, t);
		if (pedido.tipo === 'R') {
			// Título de venda no cartão (contas_cartoes) é baixado pela conciliação de cartões, não no caixa/conta
			const cartao = await b.consultar(`SELECT DISTINCT CT_RECEB AS codigo FROM ${b.FIN()}.contas_cartoes WHERE CT_RECEB IN (:codigos)`, { codigos: [...lidos.keys()] }, t);
			if (cartao.length) {
				throw new b.ErroBaixa(409, `Título(s) a receber de venda no cartão: ${cartao.map((c) => c.codigo).join(', ')}. A baixa deles é feita pela conciliação de cartões.`, { cartao: cartao.map((c) => c.codigo) });
			}
		}

		const sessao = await caixa.abertaDoUsuario(t, usuario, { travar: true });
		let destino;
		if (sessao) {
			destino = { tipo: 'caixa', sessao: sessao.id, caixa_nome: sessao.caixa_nome };
			if (pedido.especie === 'X') {
				const pix = await conta.dados(t, pedido.contaPix);
				if (!pix || pix.tipo === 'C') throw new b.ErroBaixa(422, 'Informe uma conta bancária válida para o Pix.');
				destino.conta_pix = pix.codigo;
				destino.conta_pix_nome = pix.nome;
			}
		} else {
			if (pedido.especie === 'X' && !pedido.conta) pedido.conta = pedido.contaPix;
			if (!pedido.conta) throw new b.ErroBaixa(422, 'Abra o caixa (Financeiro > Movimento de caixa) ou informe a conta em que a baixa será lançada.');
			const c = await conta.dados(t, pedido.conta);
			if (!c) throw new b.ErroBaixa(422, `Conta movimento ${pedido.conta} não encontrada.`);
			if (c.tipo === 'C') throw new b.ErroBaixa(422, `A conta ${c.nome} é um caixa: abra o caixa no Movimento de caixa para baixar por ele.`);
			destino = { tipo: 'conta', conta: c.codigo, conta_nome: c.nome };
		}

		const codBaixa = await b.proximoCodigoBaixa(t);
		const feitos = [];
		for (const x of pedido.titulos) {
			const tit = lidos.get(x.codigo);
			const valor = totalDevido(tit, x);
			const historico = historicoDaBaixa(pedido, tit, valor);
			const ajustes = { desconto: x.desconto, juros: x.juros, multa: x.multa };
			Object.keys(ajustes).forEach((k) => (ajustes[k] === undefined || ajustes[k] === null || ajustes[k] === '') && delete ajustes[k]);
			const feito = { codigo: tit.codigo, documento: tit.documento, valor_pago: valor, antes: { data_pagamento: tit.data_pagamento, valor_pago: b.r2(tit.valor_pago), caixa: Number(tit.cod_caixa) || '' } };
			if (destino.tipo === 'caixa') {
				const credito = pedido.tipo === 'R' ? 'C' : 'D';
				const especie = pedido.especie === 'X' ? 'X' : 'D';
				const mc = await caixa.lancar(t, { sessao: destino.sessao, tipo: credito, especie, valor, historico, contaPix: especie === 'X' ? destino.conta_pix : 0 });
				await titulo.vincularCaixa(t, { tipo: pedido.tipo, titulo: tit.codigo, lancamento: mc, codBaixa });
				feito.lancamento_caixa = mc;
				if (especie === 'X') {
					const mv = await conta.lancar(t, {
						conta: destino.conta_pix, tipo: 'C', valor, plano: tit.plano, centro: tit.centro, data: pedido.data,
						historico: `PIX Transferência do caixa: ${destino.sessao}-${destino.caixa_nome} p/ a conta cod.: ${destino.conta_pix}-${destino.conta_pix_nome}`,
					});
					await titulo.vincularConta(t, { tipo: pedido.tipo, titulo: tit.codigo, lancamento: mv, codBaixa });
					feito.lancamento_conta = mv;
				}
				await titulo.gravarBaixa(t, pedido.tipo, tit.codigo, { data: pedido.data, valorPago: valor, ...ajustes, codCaixa: destino.sessao });
			} else {
				const mv = await conta.lancar(t, {
					conta: destino.conta, tipo: pedido.tipo === 'R' ? 'C' : 'D', valor, plano: tit.plano, centro: tit.centro, data: pedido.data, historico,
					extras: { ID_PROJETO: tit.projeto || null, ID_ATIVIDADE: tit.atividade || null },
				});
				await titulo.vincularConta(t, { tipo: pedido.tipo, titulo: tit.codigo, lancamento: mv, codBaixa });
				feito.lancamento_conta = mv;
				await titulo.gravarBaixa(t, pedido.tipo, tit.codigo, { data: pedido.data, valorPago: valor, ...ajustes });
			}
			if (pedido.tipo === 'R') feito.comissao = await comissao.liberarNaBaixa(t, tit);
			feito.depois = { data_pagamento: pedido.data, valor_pago: valor, caixa: destino.tipo === 'caixa' ? destino.sessao : (Number(tit.cod_caixa) || '') };
			feitos.push(feito);
		}
		if (destino.tipo === 'caixa') destino.saldos = await caixa.gravarSaldos(t, destino.sessao);
		return { cod_baixa: codBaixa, data: pedido.data, destino, titulos: feitos };
	}));
}

/**
 * Estorna a baixa de um título: exclui os lançamentos de caixa e de conta da baixa (com o saldo da conta),
 * os vínculos, e o título volta a ficar em aberto (COD_CAIXA = 0). As sessões de caixa tocadas têm os saldos
 * regravados (aberta ou fechada). Recusa (409): caixa encerrado (estorne o encerramento antes), lançamento de conta
 * já conciliado (desconcilie antes) e baixas com cheque, cartão ou crédito (estorne no SAX desktop).
 */
async function estornar({ tipo, codigo }, { transaction = null } = {}) {
	if (!NOME[tipo]) throw new b.ErroBaixa(422, 'Tipo de título inválido (R = a receber, P = a pagar).');
	return b.emTransacao(transaction, async (t) => {
		const tit = await titulo.ler(t, tipo, codigo, { travar: true });
		if (!tit) throw new b.ErroBaixa(404, `${NOME[tipo].titulo[0].toUpperCase()}${NOME[tipo].titulo.slice(1)} ${codigo} não encontrado.`);
		const ident = `O ${NOME[tipo].titulo} ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''}`;
		if (!tit.baixado) throw new b.ErroBaixa(409, `${ident} não está baixado.`);
		if (tipo === 'R' && Number(tit.agrup_origem) > 0) throw new b.ErroBaixa(409, `${ident} foi gerado por agrupamento/desmembramento: o estorno da baixa dele ainda é feito no SAX desktop.`);

		const [outros] = await b.consultar(`
			SELECT (SELECT COUNT(*) FROM ${b.FIN()}.contas_cheques WHERE CT_PAGAR_RECEB = :c AND PAGAR_RECEB = :tipo) AS cheques,
			       (SELECT COUNT(*) FROM ${b.FIN()}.caixas_cred WHERE CT_PAGAR_RECEB = :c AND PAGAR_RECEB = :tipo) AS creditos_caixa,
			       (SELECT COUNT(*) FROM ${b.FIN()}.contas_cred WHERE CT_PAGAR_RECEB = :c AND PAGAR_RECEB = :tipo) AS creditos_conta,
			       ${tipo === 'R' ? `(SELECT COUNT(*) FROM ${b.FIN()}.contas_cartoes WHERE CT_RECEB = :c)` : '0'} AS cartoes`, { c: tit.codigo, tipo }, t);
		const especiais = [['cheques', 'cheque'], ['cartoes', 'cartão'], ['creditos_caixa', 'crédito'], ['creditos_conta', 'crédito']]
			.filter(([k]) => Number(outros[k]) > 0).map(([, n]) => n);
		if (especiais.length) throw new b.ErroBaixa(409, `${ident} foi baixado com ${[...new Set(especiais)].join(' e ')}: o estorno dessa baixa ainda é feito no SAX desktop.`);

		const vCaixa = await titulo.vinculosCaixa(t, tipo, tit.codigo);
		const sessoes = [...new Set(vCaixa.map((v) => Number(v.sessao)).filter((s) => s > 0))];
		for (const s of sessoes) {
			const sessao = await caixa.ler(t, s, { travar: true });
			if (sessao && sessao.situacao === 'E') {
				throw new b.ErroBaixa(409, `${ident} foi baixado no caixa ${s} (${sessao.caixa_nome}), que já foi encerrado: estorne o encerramento no Resumo de caixa antes.`);
			}
		}
		const vConta = await titulo.vinculosConta(t, tipo, tit.codigo);
		for (const v of vConta) {
			const mv = await conta.ler(t, v.lancamento);
			if (mv && mv.conciliado === 'S' && (await titulo.outrosUsos(t, 'conta', v.lancamento, v.id)) === 0) {
				throw new b.ErroBaixa(409, `${ident} tem o lançamento ${mv.id} conciliado em ${b.dataBr(mv.data_conciliacao)}: desconcilie antes de estornar a baixa.`);
			}
		}

		const desfeitos = { caixa: [], conta: [] };
		for (const v of vCaixa) {
			await titulo.desvincularCaixa(t, v.id);
			if ((await titulo.outrosUsos(t, 'caixa', v.lancamento, v.id)) === 0) {
				await caixa.excluirLancamento(t, v.lancamento);
				desfeitos.caixa.push(v.lancamento);
			}
		}
		for (const v of vConta) {
			await titulo.desvincularConta(t, v.id);
			if ((await titulo.outrosUsos(t, 'conta', v.lancamento, v.id)) === 0) {
				const mv = await conta.excluir(t, v.lancamento);
				if (mv) desfeitos.conta.push(mv.id);
			}
		}
		await titulo.limparBaixa(t, tipo, tit.codigo);
		const comissaoEstorno = tipo === 'R' ? await comissao.bloquearNoEstorno(t, tit) : null;
		const saldos = {};
		for (const s of sessoes) saldos[s] = await caixa.gravarSaldos(t, s);
		return {
			codigo: tit.codigo, documento: tit.documento, sessoes, lancamentos_excluidos: desfeitos, saldos, comissao: comissaoEstorno,
			antes: { data_pagamento: tit.data_pagamento, valor_pago: b.r2(tit.valor_pago), caixa: Number(tit.cod_caixa) || '' },
			depois: { data_pagamento: '', valor_pago: '', caixa: '' },
		};
	});
}

/**
 * GerarPagamento(..., Baixar = True, Concilia) + BaixarPagamento do desktop: título a pagar já baixado na conta
 * (lançamento de débito conciliado na data, saldos sistema e conciliado, contas_mvtos com COD_BAIXA próprio).
 * Usado pelas taxas e antecipações da conciliadora. Devolve o CODIGO do ct_pagar; `logs` recebe as linhas do log do desktop.
 */
async function gerarPagamentoBaixado(t, logs, { data, centro, valor, plano, filial, fornecedor, conta: contaId, tipoPagamento, documento, historico }) {
	const codigo = await titulo.inserirPagar(t, { filial, documento, fornecedor, valor, data, historico, plano, centro, tipoPagamento });
	logs.push(['1', `PAGAMENTO - Cód.: ${codigo}; Documento: ${documento}; Fornecedor: ${fornecedor}; Valor: ${b.moeda(valor)}`]);
	await titulo.gravarBaixa(t, 'P', codigo, { data, valorPago: valor });
	const [tipo] = await b.consultar(`SELECT NOME AS nome FROM ${b.FIN()}.tip_rece WHERE CODIGO = :tipoPagamento`, { tipoPagamento: tipoPagamento || 0 }, t);
	logs.push(['5', `BAIXA DE PAGAMENTO - Documento: ${documento}; Valor Pago: ${b.moeda(valor)}; Data do Pgto.: ${b.dataBr(b.agora().data)}`]);
	const lancamento = await conta.lancar(t, {
		conta: contaId, tipo: 'D', valor, plano, centro, data: b.agora().data, conciliacao: data,
		historico: `Baixa do Pagamento - Documento: ${documento}; Valor: ${b.moeda(valor)}; Fornecedor: ${fornecedor} ${tipo ? String(tipo.nome || '').trim() : ''}`,
	});
	await titulo.vincularConta(t, { tipo: 'P', titulo: codigo, lancamento, codBaixa: await b.proximoCodigoBaixa(t) });
	return codigo;
}

/** Desfaz um título a pagar gerado por gerarPagamentoBaixado: lançamento(s) de débito, saldos, contas_mvtos e o título. */
async function excluirPagamentoGerado(t, codigo) {
	for (const v of await titulo.vinculosConta(t, 'P', codigo)) {
		await conta.excluir(t, v.lancamento);
		await titulo.desvincularConta(t, v.id);
	}
	await titulo.excluirPagarGerado(t, codigo);
}

/**
 * Baixa ligada a um lançamento de conta (conciliação do extrato OFX/Open Finance): cria o lançamento já conciliado
 * (quando não vem um existente), grava o vínculo e, se o título está em aberto, a baixa (data/valor e ajustes).
 * `saldo: false` mantém o comportamento da conciliação do extrato, que nunca mexeu nos saldos da conta (ver pontos
 * em aberto). Devolve { lancamento, baixou }.
 */
async function baixarPelaConta(t, { tipo, codigo, lancamento = null, novoLancamento = null, data, valorPago, ajuste = null, baixar: gravar = true, codBaixa = 0, saldo = false }) {
	let mv = lancamento;
	if (!mv && novoLancamento) {
		mv = await conta.lancar(t, { ...novoLancamento, saldo });
		await titulo.vincularConta(t, { tipo, titulo: codigo, lancamento: mv, codBaixa });
	}
	if (gravar) {
		await titulo.gravarBaixa(t, tipo, codigo, { data, valorPago, ...(ajuste ? { desconto: ajuste.desconto, juros: ajuste.juros, multa: ajuste.multa } : {}) });
	}
	return { lancamento: mv, baixou: !!gravar };
}

/**
 * Desfaz a baixa feita por baixarPelaConta: tira o vínculo, devolve o título para em aberto (se `limpar`) e exclui
 * o lançamento quando nenhum outro título o usa. Devolve o lançamento excluído (ou null).
 */
async function desfazerBaixaDaConta(t, { tipo, codigo, vinculo, lancamento, limpar = true, saldo = false }) {
	await titulo.desvincularConta(t, vinculo);
	if (limpar) await titulo.limparBaixa(t, tipo, codigo);
	if ((await titulo.outrosUsos(t, 'conta', lancamento, vinculo)) === 0) return conta.excluir(t, lancamento, { saldo });
	return null;
}

module.exports = {
	banco: b, conta, titulo, caixa, ErroBaixa: b.ErroBaixa,
	totalDevido, normalizarPedido, conferirTitulos, conferirBaixaMultipla, baixar, estornar, comissao,
	gerarPagamentoBaixado, excluirPagamentoGerado, baixarPelaConta, desfazerBaixaDaConta,
};
