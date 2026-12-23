const b = require('../financeiro/baixa/banco');
const rateio = require('../financeiro/rateio');

/*
 * Rateio do orçamento/pedido de compra por parcela (plano financeiro, centro de custo, projeto e atividade), como o
 * "Ratear" da consulta de orçamentos e pedidos do SAX desktop (VENDAS/ORCA_PED_COMPRA.pas ppRatearClick e
 * uFrmRateioPagarOrdemCompra.pas). As linhas ficam em ct_rateio com ORDEM_COMPRA_ID e PAGAR_ID, RECEBER_ID e FATURA_ID
 * zerados, uma lista por parcela (PARCELA_PAGAR). A nota de entrada copia essas linhas para o título; as cópias têm
 * PAGAR_ID e nunca são lidas nem alteradas aqui.
 *
 *   ler(t, codigo)                 linhas gravadas do pedido, com os nomes
 *   consultaTela(t, pedido)        dados da janela (parcelas com as linhas, bloqueio e sugestão do cadastro)
 *   salvar(t, { pedido, parcelas, usuario })   todas as parcelas com 100%, ou nenhuma (remove o rateio)
 *   recalcular(t, codigo, usuario) valor ou parcelas do orçamento mudaram: refaz pelos percentuais (decisão de
 *                                  23/12/2026; o desktop desfaz o rateio). Devolve null se nada mudou.
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const r3 = (v) => Math.round(n(v) * 1000) / 1000;
const texto = (v) => (v === null || v === undefined ? '' : String(v));

/** Só as linhas do próprio pedido: sem título e sem nota (como o desktop apaga e lê). */
const DO_PEDIDO = 'ORDEM_COMPRA_ID = :codigo AND PAGAR_ID = 0 AND RECEBER_ID = 0 AND FATURA_ID = 0';

/** O desktop não rateia cancelado, baixado e reprovado; depois de faturado, o rateio já foi para a nota: só leitura. */
const BLOQUEIOS = {
	CA: 'está cancelado', RE: 'está reprovado', BM: 'está baixado',
	FP: 'já foi faturado em parte', FI: 'já foi faturado',
};
function bloqueio(situacao, pedido = true) {
	const motivo = BLOQUEIOS[situacao];
	return motivo ? `O ${pedido ? 'pedido' : 'orçamento'} ${motivo}: o rateio não pode mais ser alterado.` : '';
}

async function parcelasDoPedido(t, codigo) {
	const linhas = await b.consultar(`SELECT PARCELA AS parcela, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento, VALOR AS valor
		FROM ${b.PRI()}.par_comp WHERE ORDEM = :codigo ORDER BY PARCELA`, { codigo: n(codigo) }, t);
	return linhas.map((p) => ({ parcela: n(p.parcela), vencimento: p.vencimento, valor: r2(p.valor) }));
}

async function ler(t, codigo) {
	const linhas = await b.consultar(`SELECT r.ID AS id, r.PARCELA_PAGAR AS parcela, r.PLANO_ID AS plano, r.CENTROCUSTO_ID AS centro, r.PROJETO_ID AS projeto,
		r.ATIVIDADE_ID AS atividade, r.VALOR AS valor, r.PERCENTUAL AS percentual, r.BASE_CALCULO AS base,
		TRIM(SUBSTRING_INDEX(pf.NOME, '\\r', 1)) AS plano_nome, TRIM(cc.NOME) AS centro_nome, TRIM(pj.DESCRICAO) AS projeto_nome, TRIM(pa.DESCRICAO) AS atividade_nome
		FROM ${b.FIN()}.ct_rateio r
		LEFT JOIN ${b.PRI()}.plano_financeiro pf ON pf.CODIGO = r.PLANO_ID AND r.PLANO_ID > 0
		LEFT JOIN ${b.PRI()}.centro_custo cc ON cc.CODIGO = r.CENTROCUSTO_ID AND r.CENTROCUSTO_ID > 0
		LEFT JOIN ${b.PUB()}.projeto pj ON pj.ID_PROJETO = r.PROJETO_ID AND r.PROJETO_ID > 0
		LEFT JOIN ${b.PUB()}.projeto_atividades pa ON pa.ID_ATIVIDADE = r.ATIVIDADE_ID AND r.ATIVIDADE_ID > 0
		WHERE r.${DO_PEDIDO.replace(/ AND /g, ' AND r.')} ORDER BY r.PARCELA_PAGAR, r.ID`, { codigo: n(codigo) }, t);
	return linhas.map((l) => ({
		id: n(l.id), parcela: n(l.parcela), plano: n(l.plano), centro: n(l.centro), projeto: n(l.projeto), atividade: n(l.atividade),
		valor: r2(l.valor), percentual: r3(l.percentual), base: r2(l.base),
		plano_nome: texto(l.plano_nome), centro_nome: texto(l.centro_nome), projeto_nome: texto(l.projeto_nome), atividade_nome: texto(l.atividade_nome),
	}));
}

/** Linhas agrupadas pela parcela: Map(parcela → linhas). */
function porParcela(linhas) {
	const mapa = new Map();
	for (const l of linhas) mapa.set(l.parcela, [...(mapa.get(l.parcela) || []), l]);
	return mapa;
}

/** Campo "Rateio" do log do orçamento: uma parte por parcela. */
const paraLog = (linhas) => [...porParcela(linhas)].map(([parcela, lista]) => `${parcela}ª parcela: ${rateio.paraLog(lista).rateio}`).join(' | ');

/**
 * Percentuais digitados na tela (ex.: 60 e 40), quando fecham 100% e dão exatamente os valores enviados; senão, os
 * calculados pelos valores. Sem isto, 60% de R$ 333,33 seria gravado como 60,001% e o recálculo herdaria a sobra.
 */
function percentuais(enviadas, linhas, total) {
	const lista = enviadas.map((l) => r3((l || {}).percentual));
	const fecha = lista.every((p) => p > 0) && Math.abs(r3(lista.reduce((s, p) => s + p, 0)) - 100) < 0.0005;
	const confere = fecha && rateio.valoresPorPercentual(lista, total).every((v, i) => Math.abs(v - linhas[i].valor) < 0.005);
	return confere ? lista : linhas.map((l) => l.percentual);
}

async function gravar(t, codigo, linhas, usuario) {
	await b.executar(`DELETE FROM ${b.FIN()}.ct_rateio WHERE ${DO_PEDIDO}`, { codigo: n(codigo) }, t);
	for (const l of linhas) {
		await b.inserir(`INSERT INTO ${b.FIN()}.ct_rateio (ORDEM_COMPRA_ID, PAGAR_ID, RECEBER_ID, FATURA_ID, PARCELA_PAGAR, PLANO_ID, CENTROCUSTO_ID, PROJETO_ID, ATIVIDADE_ID,
			VALOR, BASE_CALCULO, PERCENTUAL, USUARIO_ID)
			VALUES (:codigo, 0, 0, 0, :parcela, :plano, :centro, :projeto, :atividade, :valor, :base, :percentual, :usuario)`, {
			codigo: n(codigo), parcela: l.parcela, plano: l.plano, centro: l.centro, projeto: l.projeto, atividade: l.atividade,
			valor: r2(l.valor), base: r2(l.base), percentual: r3(l.percentual), usuario: n(usuario),
		}, t);
	}
}

/** pedido: { codigo, situacao, pedido (é pedido?), plano, centro, projeto, atividade } do cad_comp. */
async function consultaTela(t, pedido) {
	const [parcelas, linhas, nomes] = await Promise.all([parcelasDoPedido(t, pedido.codigo), ler(t, pedido.codigo), rateio.nomes(t, pedido)]);
	const mapa = porParcela(linhas);
	return {
		bloqueio: bloqueio(pedido.situacao, pedido.pedido),
		rateado: linhas.length > 0,
		sugestao: {
			plano: n(pedido.plano), plano_nome: texto(nomes.plano_nome), centro: n(pedido.centro), centro_nome: texto(nomes.centro_nome),
			projeto: n(pedido.projeto), projeto_nome: texto(nomes.projeto_nome), atividade: n(pedido.atividade), atividade_nome: texto(nomes.atividade_nome),
		},
		// Parcela sem valor não tem o que ratear
		parcelas: parcelas.filter((p) => p.valor > 0).map((p) => ({ ...p, linhas: (mapa.get(p.parcela) || []).map(({ base, parcela, ...l }) => l) })),
	};
}

/**
 * Grava o rateio. parcelas: [{ parcela, linhas: [{ plano, centro?, projeto?, atividade?, valor, percentual? }] }]; todas as listas
 * vazias removem o rateio. Senão, toda parcela com valor precisa de rateio e cada uma fecha 100%, como no desktop.
 */
async function salvar(t, { pedido, parcelas: enviadas, usuario = 0 }) {
	const motivo = bloqueio(pedido.situacao, pedido.pedido);
	if (motivo) throw new b.ErroBaixa(409, motivo, { erros: [motivo] });
	const recusar = (erros) => { throw new b.ErroBaixa(422, `Não foi possível gravar o rateio. ${erros.join(' ')}`, { erros }); };
	if (!Array.isArray(enviadas) || enviadas.some((p) => !p || !Array.isArray(p.linhas))) recusar(['Envie as parcelas com as linhas do rateio.']);

	const antes = await ler(t, pedido.codigo);
	const novas = [];
	if (enviadas.some((p) => p.linhas.length)) {
		const parcelas = (await parcelasDoPedido(t, pedido.codigo)).filter((p) => p.valor > 0);
		if (!parcelas.length) recusar(['Não há parcelas com valor para ratear.']);
		const erros = [];
		const recebidas = new Map();
		for (const p of enviadas) {
			if (recebidas.has(n(p.parcela))) erros.push(`A ${n(p.parcela)}ª parcela veio mais de uma vez.`);
			recebidas.set(n(p.parcela), p.linhas);
		}
		for (const codigo of recebidas.keys()) {
			if (!parcelas.some((p) => p.parcela === codigo)) erros.push(`A ${codigo}ª parcela não existe mais: feche a janela e abra o rateio de novo.`);
		}
		for (const p of parcelas) {
			const lista = recebidas.get(p.parcela) || [];
			if (!lista.length) { erros.push(`${p.parcela}ª parcela: falta o rateio. Todas as parcelas precisam ser rateadas.`); continue; }
			const r = rateio.normalizar(lista, p.valor, 'da parcela');
			const problemas = r.erros.length ? r.erros : await rateio.conferirVinculos(t, r.linhas);
			erros.push(...problemas.map((e) => `${p.parcela}ª parcela: ${e}`));
			const perc = percentuais(lista, r.linhas, p.valor);
			novas.push(...r.linhas.map((l, i) => ({ ...l, percentual: perc[i], parcela: p.parcela, base: p.valor })));
		}
		if (erros.length) recusar(erros);
	}
	await gravar(t, pedido.codigo, novas, usuario);
	const depois = await ler(t, pedido.codigo);
	return { linhas: depois.length, antes: paraLog(antes), depois: paraLog(depois) };
}

/**
 * Depois de regravar as parcelas do orçamento: mantém os percentuais de cada parcela sobre o valor novo, a última linha
 * com a diferença. Parcela nova recebe os percentuais da primeira que tinha rateio; a que deixou de existir sai.
 */
async function recalcular(t, codigo, usuario = 0) {
	const antes = await ler(t, codigo);
	if (!antes.length) return null;
	const parcelas = (await parcelasDoPedido(t, codigo)).filter((p) => p.valor > 0);
	const mapa = porParcela(antes);
	const igual = parcelas.length === mapa.size && parcelas.every((p) => {
		const linhas = mapa.get(p.parcela);
		return linhas && Math.abs(r2(linhas.reduce((s, l) => s + l.valor, 0)) - p.valor) < 0.005;
	});
	if (igual) return null;
	const modelo = mapa.values().next().value;
	const novas = parcelas.flatMap((p) => {
		const linhas = mapa.get(p.parcela) || modelo;
		const valores = rateio.valoresPorPercentual(linhas.map((l) => l.percentual), p.valor);
		return linhas.map((l, i) => ({ ...l, parcela: p.parcela, base: p.valor, valor: valores[i] }));
	});
	await gravar(t, codigo, novas, usuario);
	return { removido: !novas.length, antes: paraLog(antes), depois: paraLog(novas) };
}

module.exports = { bloqueio, ler, consultaTela, salvar, recalcular };
