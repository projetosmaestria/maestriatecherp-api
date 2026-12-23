const b = require('./baixa/banco');
const rateio = require('./rateio');

/*
 * Recalcular o rateio de títulos a pagar (PAGAR.pas, "Recalcular rateio deste pagamento" e "Recalcular 300 rateios dos
 * pagamentos"; uRateioUtils.recalcularRateios): o VALOR de cada linha volta a ser o percentual gravado sobre o valor do
 * título, com os centavos na última. Vale também para título pago; o rateio da baixa (mv_conta_rateio) não muda.
 *
 * Diferenças de propósito do desktop (decisões de 22/12/2026):
 *   - mostra antes e depois, e só grava com a confirmação; o em lote é escolhido numa lista, e não os 300 primeiros;
 *   - a lista traz as divergências para mais e para menos (o desktop só olha uma das duas);
 *   - rateio cujos percentuais não somam 100% não é recalculado: a última linha absorveria a diferença inteira.
 * Agrupado em outro título (AGRUP_DESTINO) fica fora: quem é pago é o título gerado.
 */

const LIMITE = 300;
const TOLERANCIA = 0.01;
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;

/** Motivo que impede recalcular ('' = pode). Pura. */
function motivo(tit, linhas) {
	if (n(tit.agrup_destino) > 0) return 'foi agrupado em outro título: o rateio vale no título gerado';
	if (!linhas.length) return 'não tem rateio';
	if (!(n(tit.valor) > 0)) return 'está sem valor';
	if (linhas.some((l) => !(n(l.percentual) > 0))) return 'tem linha de rateio sem percentual: corrija em Ratear';
	const soma = linhas.reduce((s, l) => s + n(l.percentual), 0);
	if (Math.abs(soma - 100) > 0.05) return `os percentuais do rateio somam ${soma.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}%, e não 100%: corrija em Ratear`;
	return '';
}

/** Linhas com o valor de hoje e o recalculado. Pura. */
function calcular(tit, linhas) {
	const valores = rateio.valoresPorPercentual(linhas.map((l) => l.percentual), tit.valor);
	const depois = linhas.map((l, i) => ({ ...l, valor_novo: valores[i] }));
	const soma = r2(linhas.reduce((s, l) => s + n(l.valor), 0));
	return { linhas: depois, soma, diferenca: r2(n(tit.valor) - soma), muda: depois.some((l) => Math.abs(n(l.valor) - l.valor_novo) > 0.004) };
}

/** Antes e depois do rateio de um título, sem gravar. */
async function previa(codigo) {
	const tit = await rateio.lerTitulo(null, 'P', codigo);
	if (!tit) throw new b.ErroBaixa(404, 'Título não encontrado.');
	const linhas = await rateio.ler(null, 'P', codigo, { nomes: true });
	const impede = motivo(tit, linhas);
	return { titulo: { codigo: n(tit.codigo), documento: tit.documento, valor: r2(tit.valor), pago: n(tit.valor_pago) > 0 }, motivo: impede, ...calcular(tit, linhas) };
}

/**
 * Títulos em que a soma do rateio não bate com o valor, os mais novos primeiro. `visiveis(codigos)` devolve os que o
 * usuário pode ver (empresa, fornecedor, origem e aprovação, conferidos no controller). Devolve { total, limite, data }.
 */
async function divergentes({ visiveis = async (l) => l } = {}) {
	const de = `FROM ${b.FIN()}.ct_pagar t
		JOIN (SELECT PAGAR_ID, SUM(VALOR) AS soma, SUM(PERCENTUAL) AS percentual, COUNT(*) AS linhas, MIN(PERCENTUAL) AS menor
			FROM ${b.FIN()}.ct_rateio WHERE PAGAR_ID > 0 AND RECEBER_ID = 0 GROUP BY PAGAR_ID) r ON r.PAGAR_ID = t.CODIGO
		WHERE IFNULL(t.AGRUP_DESTINO, 0) = 0 AND ABS(t.VALOR - r.soma) > ${TOLERANCIA}`;
	const todos = (await b.consultar(`SELECT t.CODIGO AS codigo ${de} ORDER BY t.CODIGO DESC`)).map((l) => n(l.codigo));
	const vistos = new Set((todos.length ? await visiveis(todos) : []).map(Number));
	const codigos = todos.filter((c) => vistos.has(c));
	if (!codigos.length) return { total: 0, limite: LIMITE, data: [] };
	const linhas = await b.consultar(`SELECT t.CODIGO AS codigo, TRIM(t.DOCUMENTO) AS documento, t.FILIAL AS filial, t.VALOR AS valor, IFNULL(t.VALOR_PAGO, 0) AS valor_pago,
		DATE_FORMAT(t.VENCIMENTO, '%Y-%m-%d') AS vencimento, r.soma, r.percentual, r.linhas, r.menor,
		(SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) FROM ${b.PUB()}.cad_forn f WHERE f.CODIGO = t.FORNECEDOR) AS fornecedor
		${de} AND t.CODIGO IN (:codigos) ORDER BY t.CODIGO DESC`, { codigos: codigos.slice(0, LIMITE) });
	return {
		total: codigos.length, limite: LIMITE,
		data: linhas.map((l) => ({
			codigo: n(l.codigo), documento: l.documento, fornecedor: l.fornecedor || '', filial: l.filial, vencimento: l.vencimento, pago: n(l.valor_pago) > 0,
			valor: r2(l.valor), soma: r2(l.soma), diferenca: r2(n(l.valor) - n(l.soma)), linhas: n(l.linhas),
			// Um percentual só, com a soma, diz o mesmo que as linhas para o motivo
			motivo: motivo({ valor: l.valor, agrup_destino: 0 }, n(l.menor) > 0 ? [{ percentual: l.percentual }] : [{ percentual: 0 }]),
		})),
	};
}

/**
 * Recalcula os títulos numa transação, tudo ou nada: um que não possa ser recalculado recusa o pedido (409 com a lista).
 * Devolve [{ codigo, log }] dos que mudaram.
 */
async function aplicar(codigos) {
	const lista = [...new Set((Array.isArray(codigos) ? codigos : []).map(Number).filter((c) => c > 0))];
	if (!lista.length) throw new b.ErroBaixa(422, 'Marque os títulos a recalcular.');
	if (lista.length > LIMITE) throw new b.ErroBaixa(422, `Recalcule até ${LIMITE} títulos por vez (foram ${lista.length}).`);
	return b.emTransacao(null, async (t) => {
		const impedem = [];
		const feitos = [];
		for (const codigo of lista) {
			const tit = await rateio.lerTitulo(t, 'P', codigo, { travar: true });
			const linhas = tit ? await rateio.ler(t, 'P', codigo) : [];
			const m = tit ? motivo(tit, linhas) : 'não foi encontrado';
			if (m) { impedem.push({ codigo, documento: (tit && tit.documento) || '', motivo: m }); continue; }
			if (!calcular(tit, linhas).muda) continue;
			const r = await rateio.recalcular(t, 'P', codigo);
			if (r) feitos.push({ codigo, log: { ...r.log, descricao: `${tit.documento ? `doc. ${tit.documento} - ` : ''}rateio recalculado pelo valor do título (R$ ${b.moeda(tit.valor)})` } });
		}
		if (impedem.length) {
			throw new b.ErroBaixa(409, `Nenhum rateio foi recalculado. ${impedem.map((i) => `Título ${i.codigo}${i.documento ? ` (doc. ${i.documento})` : ''}: ${i.motivo}.`).join(' ')}`, { impedem });
		}
		return feitos;
	});
}

module.exports = { LIMITE, motivo, calcular, previa, divergentes, aplicar };
