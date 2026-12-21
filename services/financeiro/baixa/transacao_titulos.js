const b = require('./banco');
const titulo = require('./titulo');
const conta = require('./conta');
const caixa = require('../caixa_balcao');
const alcada = require('../alcada/motor');

/*
 * Baixa e estorno da "Transação de pagamentos com recebimentos" (encontro de contas entre um cliente e um fornecedor
 * que são a mesma pessoa): os recebimentos baixam os pagamentos até o menor dos dois totais. Portado do desktop
 * (FINANCEIRO/forms_consulta/u_consultaTransacaoPagamentoComRecebimento.pas, btnEfetuarClick e btnEstornarClick).
 * Faz parte do serviço único de baixa (regra "Baixa de títulos" do api/CLAUDE.md); a transação em si (transacao_pgto
 * e os vínculos) fica em services/financeiro/transacao_recebimento.js, que chama estas funções na transação dele.
 *
 * Como o desktop: em cada lado, os títulos em ordem crescente de valor são baixados até o valor compensado; o que passa
 * fica num título só (baixa parcial) e os que sobram não entram. Cada baixa lança no caixa aberto do usuário (espécie
 * dinheiro) ou, sem caixa, na conta escolhida, com um COD_BAIXA só para a transação toda.
 * Diferenças de propósito:
 *   - a baixa parcial divide o título (dividirParcial: o original fica com o valor pago e o restante vira um título novo
 *     em aberto, com o vencimento escolhido); o desktop trocava o VALOR do original pelo pago e abria um título à parte
 *     na janela de cadastro, e o estorno dele não devolvia o valor ao original;
 *   - o lançamento na conta é na data da baixa e com o plano financeiro e o centro de custo do título (o desktop usava a
 *     data do dia e plano/centro zerados);
 *   - o estorno passa pelo estorno de baixa de cada título (recusa lançamento conciliado e caixa encerrado);
 *   - o valor de cada título é o devido (valor − desconto + juros + multa + acréscimo já gravados), não só o VALOR.
 */

const HISTORICO = (id) => `Código da transação de Contas a Pagar com Contas a Receber: ${id}`;
const NOME = { R: 'título a receber', P: 'título a pagar' };

/** Valor devido do título (mesma conta da baixa parcial). */
function devido(tit) {
	return b.r2((Number(tit.valor) || 0) - (Number(tit.desconto) || 0) + (Number(tit.juros) || 0) + (Number(tit.multa) || 0) + (Number(tit.acrescimo) || 0));
}

/**
 * Distribui o valor compensado num lado (títulos em ordem crescente de valor, depois de código): baixa inteiro enquanto
 * couber, o que passa vira baixa parcial e os demais ficam de fora. Devolve [{ codigo, valor, pago, restante }].
 */
function distribuir(lista, compensado) {
	let falta = b.r2(compensado);
	return [...lista]
		.sort((x, y) => b.r2(x.valor) - b.r2(y.valor) || Number(x.codigo) - Number(y.codigo))
		.map((x) => {
			const valor = b.r2(x.valor);
			const pago = falta > 0 ? Math.min(valor, falta) : 0;
			falta = b.r2(falta - pago);
			return { codigo: Number(x.codigo), valor, pago: b.r2(pago), restante: b.r2(valor - pago) };
		});
}

/**
 * Plano da baixa (regra pura): receber e pagar = [{ codigo, valor }]. O compensado é o menor dos dois totais; o lado
 * maior fica com no máximo um título parcial (restante > 0 e pago > 0) e com os que não entram (pago = 0).
 */
function planejar(receber, pagar) {
	const totalReceber = b.r2(receber.reduce((s, x) => s + b.r2(x.valor), 0));
	const totalPagar = b.r2(pagar.reduce((s, x) => s + b.r2(x.valor), 0));
	const compensado = Math.min(totalReceber, totalPagar);
	const lados = { R: distribuir(receber, compensado), P: distribuir(pagar, compensado) };
	const resumo = (tipo) => ({
		baixados: lados[tipo].filter((x) => x.pago > 0),
		parcial: lados[tipo].find((x) => x.pago > 0 && x.restante > 0) || null,
		fora: lados[tipo].filter((x) => !(x.pago > 0)),
	});
	return { total_receber: totalReceber, total_pagar: totalPagar, compensado: b.r2(compensado), diferenca: b.r2(totalReceber - totalPagar), receber: resumo('R'), pagar: resumo('P') };
}

/** Lê e trava os títulos (em ordem de código, para não cruzar travas); 404/409 quando algum não serve mais. */
async function lerTitulos(t, tipo, codigos, pessoa) {
	const lidos = new Map();
	for (const c of [...new Set(codigos.map(Number))].sort((x, y) => x - y)) {
		const tit = await titulo.ler(t, tipo, c, { travar: true });
		if (!tit) throw new b.ErroBaixa(404, `O ${NOME[tipo]} ${c} não existe mais: tire-o da transação.`);
		if (Number(pessoa) > 0 && Number(tit.pessoa) !== Number(pessoa)) {
			throw new b.ErroBaixa(409, `O ${NOME[tipo]} ${c}${tit.documento ? ` (doc. ${tit.documento})` : ''} não é mais do ${tipo === 'R' ? 'cliente' : 'fornecedor'} da transação: tire-o da transação.`);
		}
		if (tit.baixado) throw new b.ErroBaixa(409, `O ${NOME[tipo]} ${c}${tit.documento ? ` (doc. ${tit.documento})` : ''} já foi baixado: tire-o da transação.`);
		lidos.set(c, { ...tit, devido: devido(tit) });
	}
	return lidos;
}

/** Bloqueios que a baixa comum também confere: alçada do pagar e título a receber de venda no cartão. */
async function conferirBloqueios(t, receber, pagar) {
	const erros = [];
	for (const c of pagar.keys()) {
		const bloqueio = await alcada.bloqueioDoTitulo(c, t);
		if (bloqueio) erros.push(bloqueio.mensagem);
	}
	if (receber.size) {
		const cartao = await b.consultar(`SELECT DISTINCT CT_RECEB AS codigo FROM ${b.FIN()}.contas_cartoes WHERE CT_RECEB IN (:codigos)`, { codigos: [...receber.keys()] }, t);
		if (cartao.length) erros.push(`Título(s) a receber de venda no cartão: ${cartao.map((c) => c.codigo).join(', ')}. A baixa deles é feita pela conciliação de cartões.`);
	}
	if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });
}

/** Caixa aberto do usuário ou a conta informada (que não pode ser um caixa). */
async function destinoDaBaixa(t, { usuario, conta: contaId }) {
	const sessao = await caixa.abertaDoUsuario(t, usuario, { travar: true });
	if (sessao) return { tipo: 'caixa', sessao: sessao.id, caixa_nome: sessao.caixa_nome };
	if (!(Number(contaId) > 0)) throw new b.ErroBaixa(422, 'Você não tem caixa aberto: informe a conta em que a transação será lançada.');
	const c = await conta.dados(t, contaId);
	if (!c) throw new b.ErroBaixa(422, `Conta movimento ${contaId} não encontrada.`);
	if (c.tipo === 'C') throw new b.ErroBaixa(422, `A conta ${c.nome} é um caixa: abra o caixa no Movimento de caixa para lançar por ele.`);
	return { tipo: 'conta', conta: c.codigo, conta_nome: c.nome };
}

/** Lança a baixa de um título no destino e liga o lançamento ao título com o COD_BAIXA da transação. */
async function lancarBaixa(t, { destino, tipo, tit, pago, data, historico, codBaixa }) {
	const credito = tipo === 'R' ? 'C' : 'D';
	if (destino.tipo === 'caixa') {
		const mc = await caixa.lancar(t, { sessao: destino.sessao, tipo: credito, especie: 'D', valor: pago, historico });
		await titulo.vincularCaixa(t, { tipo, titulo: tit.codigo, lancamento: mc, codBaixa });
		return;
	}
	const mv = await conta.lancar(t, { conta: destino.conta, tipo: credito, valor: pago, historico, plano: tit.plano, centro: tit.centro, data });
	await titulo.vincularConta(t, { tipo, titulo: tit.codigo, lancamento: mv, codBaixa, rateio: pago });
}

/**
 * Efetua a compensação na transação de quem chama (dentro de b.comTravaCodBaixa). Pedido:
 *   { transacao (ID, para o histórico), receber: [códigos], pagar: [códigos], cliente, fornecedor (conferidos em cada
 *     título), data (da baixa), usuario,
 *     conta (sem caixa aberto), vencimentoRestante (do título com o restante da baixa parcial) }
 * Devolve { destino, cod_baixa, plano, baixados: [{ tipo, codigo, documento, valor, pago, parcial? }], fora: { R, P },
 *   gerado: { tipo, codigo, valor, vencimento } | null }.
 */
async function compensar(t, { transacao, receber, pagar, cliente, fornecedor, data, usuario, conta: contaId, vencimentoRestante }) {
	const dia = b.dataValida(data);
	if (!dia) throw new b.ErroBaixa(422, 'Informe a data da baixa da transação.');
	if (!receber.length || !pagar.length) throw new b.ErroBaixa(422, 'A transação precisa de pelo menos um título a receber e um a pagar.');
	const lidos = { R: await lerTitulos(t, 'R', receber, cliente), P: await lerTitulos(t, 'P', pagar, fornecedor) };
	await conferirBloqueios(t, lidos.R, lidos.P);
	const lista = (tipo) => [...lidos[tipo].values()].map((x) => ({ codigo: x.codigo, valor: x.devido }));
	const plano = planejar(lista('R'), lista('P'));
	if (!(plano.compensado > 0)) throw new b.ErroBaixa(422, 'Não há valor a compensar: os títulos selecionados somam zero.');

	const destino = await destinoDaBaixa(t, { usuario, conta: contaId });
	const codBaixa = await b.proximoCodigoBaixa(t);
	const historico = HISTORICO(transacao);
	const baixados = [];
	let gerado = null;
	for (const tipo of ['R', 'P']) {
		const lado = tipo === 'R' ? plano.receber : plano.pagar;
		for (const item of lado.baixados) {
			const tit = lidos[tipo].get(item.codigo);
			let parcial = null;
			if (item.restante > 0) {
				parcial = await titulo.dividirParcial(t, tipo, tit, { pago: item.pago, vencimentoRestante, refazerRateio: tipo === 'P' });
				gerado = { tipo, codigo: parcial.novo, valor: parcial.restante, vencimento: parcial.vencimento, original: tit.codigo };
			}
			await titulo.gravarBaixa(t, tipo, tit.codigo, { data: dia, valorPago: item.pago, codCaixa: destino.tipo === 'caixa' ? destino.sessao : 0 });
			await lancarBaixa(t, { destino, tipo, tit, pago: item.pago, data: dia, historico, codBaixa });
			baixados.push({ tipo, codigo: tit.codigo, documento: tit.documento, valor: item.valor, pago: item.pago, parcial });
		}
	}
	if (destino.tipo === 'caixa') await caixa.gravarSaldos(t, destino.sessao);
	return {
		destino, cod_baixa: codBaixa, plano, baixados, gerado,
		fora: { R: plano.receber.fora.map((x) => x.codigo), P: plano.pagar.fora.map((x) => x.codigo) },
	};
}

/**
 * Título original da baixa parcial que gerou o restante: o da lista do mesmo lado com PARCIAL = 'S' e o mesmo documento
 * (dividirParcial copia o documento). Transações efetuadas no desktop abriam o título da diferença à parte (documento
 * + "A") e não têm esse par: null.
 */
async function originalDoRestante(t, tipo, codigos, restante) {
	if (!codigos.length) return null;
	const linhas = await b.consultar(`SELECT o.CODIGO AS codigo FROM ${b.FIN()}.${tipo === 'R' ? 'ct_receb' : 'ct_pagar'} o
		JOIN ${b.FIN()}.${tipo === 'R' ? 'ct_receb' : 'ct_pagar'} g ON g.CODIGO = :restante AND TRIM(g.DOCUMENTO) = TRIM(o.DOCUMENTO)
		WHERE o.CODIGO IN (:codigos) AND o.PARCIAL = 'S'`, { restante: Number(restante), codigos: codigos.map(Number) }, t);
	return linhas.length === 1 ? Number(linhas[0].codigo) : null;
}

/**
 * Desfaz a compensação na transação de quem chama (dentro de b.comTravaCodBaixa): o título gerado pela diferença
 * precisa estar em aberto (409 com o código para estornar antes); cada título baixado tem a baixa estornada (com as
 * conferências do estorno comum) e o restante da baixa parcial volta ao título original.
 *   { receber: [códigos], pagar: [códigos], gerado: { tipo, codigo } | null, estornarTitulo }
 * estornarTitulo = estornarNaTransacao do serviço de baixa (passado por quem chama, sem dependência circular).
 */
async function desfazer(t, { receber, pagar, gerado, estornarTitulo }) {
	let original = null;
	if (gerado && Number(gerado.codigo) > 0) {
		const g = await titulo.ler(t, gerado.tipo, gerado.codigo, { travar: true });
		if (g && g.baixado) {
			throw new b.ErroBaixa(409, `A transação não pode ser estornada: estorne antes a baixa do ${NOME[gerado.tipo]} ${g.codigo}${g.documento ? ` (doc. ${g.documento})` : ''}, gerado pela diferença.`);
		}
		if (g) {
			original = await originalDoRestante(t, gerado.tipo, gerado.tipo === 'R' ? receber : pagar, g.codigo);
			if (!original) {
				throw new b.ErroBaixa(409, `Esta transação foi efetuada no MaestriaTech desktop com o ${NOME[gerado.tipo]} ${g.codigo} aberto pela diferença: o estorno dela ainda é feito no MaestriaTech desktop.`);
			}
		}
	}
	const estornos = [];
	for (const [tipo, codigos] of [['R', receber], ['P', pagar]]) {
		for (const c of codigos) {
			const tit = await titulo.ler(t, tipo, c);
			if (!tit || !tit.baixado) continue;
			estornos.push({ tipo, ...(await estornarTitulo({ tipo, codigo: c }, { transaction: t })) });
		}
	}
	const juntou = original ? await titulo.juntarParcial(t, original, gerado.codigo, { tipo: gerado.tipo }) : null;
	return { estornos, juntou };
}

module.exports = { HISTORICO, devido, distribuir, planejar, compensar, desfazer, originalDoRestante };
