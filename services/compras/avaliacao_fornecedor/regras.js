/*
 * Avaliação de fornecedores (IQF): regras puras do cálculo, sem banco (testadas em test/compra/avaliacao_fornecedor.test.js).
 * Decisões de 13/11/2026: saxweb-ia/decisoes/compras/avaliacao_fornecedores.md; contrato: docs/avaliacao_fornecedores.md.
 *
 * Por fornecedor e categoria de compra, numa janela de N meses que termina na data de referência:
 *   - cada recebimento pesa 1, e os dos últimos 3 meses pesam `pesoRecentes` (decisão 3);
 *   - Prazo / OTIF = média das notas de OTD e de OTIF (faixas 'otd' e 'otif'); no prazo = atraso ≤ tolerância ou atraso
 *     causado pela empresa (decisão 13);
 *   - Qualidade = nota da aceitação (faixa 'aceitacao', 100 × (1 − rejeitado ÷ recebido)) menos as penalidades por avaria,
 *     reclamação e não conformidade (faixa 'penalidade', pontos por gravidade), entre 0 e 100 (decisão 6);
 *   - Preço = média das notas de preço dos recebimentos, ponderada pelo valor (decisão 7);
 *   - Atendimento = média das notas manuais "A" (1 a 5 → 0 a 100);
 *   - Conformidade = nota da faixa 'divergencia' (% de recebimentos sem divergência com o pedido nem item fora do pedido),
 *     com a média das notas manuais "C" quando houver;
 *   - IQF = Σ nota × peso ÷ Σ peso dos critérios que têm nota (critério sem dado não conta e os pesos se redistribuem);
 *   - classe pelas faixas 'classe'; abaixo do mínimo de recebimentos fica "em observação" (sem classe);
 *   - não conformidade gravíssima ou fraude na janela = classe D (eliminatório, decisão 10).
 */

const n = (v) => {
	const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
	return Number.isFinite(x) ? x : 0;
};
const r2 = (v) => Math.round(n(v) * 100) / 100;
const CRITERIOS = ['qualidade', 'prazo', 'preco', 'atendimento', 'conformidade'];
const ROTULOS = { qualidade: 'Qualidade', prazo: 'Prazo / OTIF', preco: 'Preço', atendimento: 'Atendimento', conformidade: 'Conformidade' };

/** Nota de um indicador "quanto maior, melhor" (faixas: valor ≥ limite → nota; a de maior limite atendida vale). */
function notaPorFaixa(valor, faixas = []) {
	if (valor === null || valor === undefined || !Number.isFinite(Number(valor))) return null;
	const ordenadas = [...faixas].sort((a, b) => n(b.limite) - n(a.limite));
	const f = ordenadas.find((x) => n(valor) >= n(x.limite));
	return f ? n(f.nota) : (ordenadas.length ? n(ordenadas[ordenadas.length - 1].nota) : null);
}

/** Nota do preço pago em % da referência ("quanto menor, melhor": a faixa de menor limite que comporta o valor). */
function notaPreco(percentual, faixas = []) {
	if (percentual === null || percentual === undefined || !Number.isFinite(Number(percentual))) return null;
	const ordenadas = [...faixas].sort((a, b) => n(a.limite) - n(b.limite));
	const f = ordenadas.find((x) => n(percentual) <= n(x.limite));
	return f ? n(f.nota) : (ordenadas.length ? n(ordenadas[ordenadas.length - 1].nota) : null);
}

/** Classe pelo IQF (faixas 'classe': IQF ≥ limite → rótulo). */
function classeDo(iqf, faixasClasse = []) {
	if (iqf === null || iqf === undefined) return '';
	const ordenadas = [...faixasClasse].sort((a, b) => n(b.limite) - n(a.limite));
	const f = ordenadas.find((x) => n(iqf) >= n(x.limite));
	return f ? String(f.rotulo || '') : (ordenadas.length ? String(ordenadas[ordenadas.length - 1].rotulo || '') : '');
}

/** Nota manual 1 a 5 → 0 a 100. */
const notaManual = (v) => r2((Math.min(5, Math.max(1, n(v))) - 1) * 25);

const somaPesos = (lista, f) => lista.reduce((s, x) => s + x.peso * f(x), 0);

/**
 * Calcula o IQF de um fornecedor numa categoria.
 *   itens: registros de fornecedor_avaliacao_item da janela [{ data_prevista, data_entrega, dias_atraso, atraso_empresa, completo,
 *          qtd_recebida, qtd_rejeitada, itens_divergentes, fora_pedido, avarias, valor, nota_preco, preco_relativo }]
 *   notas: notas manuais [{ tipo: 'A' | 'C', nota }]
 *   ocorrencias: [{ tipo, gravidade }]
 *   cfg: { pesos: { qualidade, prazo, preco, atendimento, conformidade }, faixas: { otd, otif, aceitacao, divergencia,
 *          preco, classe, penalidade }, tolerancia, pesoRecentes, minimo, referencia (AAAA-MM-DD) }
 * Devolve { recebimentos, otd, otif, atraso_medio, aceitacao, notas: {criterio: nota|null}, iqf, classe, situacao,
 *           eliminatorio, detalhe }.
 */
function calcular({ itens = [], notas = [], ocorrencias = [], cfg = {} } = {}) {
	const faixas = cfg.faixas || {};
	const tolerancia = Math.max(0, n(cfg.tolerancia));
	const pesoRecentes = n(cfg.pesoRecentes) > 0 ? n(cfg.pesoRecentes) : 1;
	const referencia = cfg.referencia ? new Date(`${cfg.referencia}T12:00:00Z`) : new Date();
	const limiteRecentes = new Date(referencia);
	limiteRecentes.setUTCMonth(limiteRecentes.getUTCMonth() - 3);
	const recentes = limiteRecentes.toISOString().slice(0, 10);

	const lista = itens.map((i) => {
		const atrasoEmpresa = String(i.atraso_empresa || 'N') === 'S';
		const noPrazo = atrasoEmpresa || n(i.dias_atraso) <= tolerancia;
		return {
			...i,
			peso: String(i.data_entrega || '') > recentes ? pesoRecentes : 1,
			no_prazo: noPrazo,
			atrasado: !noPrazo,
			otif: noPrazo && String(i.completo || 'S') === 'S',
			sem_divergencia: n(i.itens_divergentes) === 0 && n(i.fora_pedido) === 0,
		};
	});
		const pct = (f, base = lista) => {
		const total = base.reduce((s, x) => s + x.peso, 0);
		return total > 0 ? r2((somaPesos(base, f) / total) * 100) : null;
	};

	// Prazo só dos recebimentos com previsão de entrega (sem previsão não conta nem como no prazo nem como atraso)
	const comPrevisao = lista.filter((x) => x.data_prevista);
	const otd = pct((x) => (x.no_prazo ? 1 : 0), comPrevisao);
	const otif = pct((x) => (x.otif ? 1 : 0), comPrevisao);
	const atrasados = comPrevisao.filter((x) => x.atrasado);
	const atrasoMedio = atrasados.length ? r2(atrasados.reduce((s, x) => s + n(x.dias_atraso), 0) / atrasados.length) : (comPrevisao.length ? 0 : null);
	const recebido = somaPesos(lista, (x) => n(x.qtd_recebida));
	const rejeitado = somaPesos(lista, (x) => n(x.qtd_rejeitada));
	const aceitacao = recebido > 0 ? r2(Math.max(0, 100 * (1 - rejeitado / recebido))) : null;
	const semDivergencia = pct((x) => (x.sem_divergencia ? 1 : 0));

	// Prazo / OTIF
	const nOtd = notaPorFaixa(otd, faixas.otd);
	const nOtif = notaPorFaixa(otif, faixas.otif);
	const prazo = nOtd === null && nOtif === null ? null : r2(((nOtd ?? nOtif) + (nOtif ?? nOtd)) / 2);

	// Qualidade: aceitação menos penalidades
	const pontos = Object.fromEntries((faixas.penalidade || []).map((f) => [String(f.rotulo || '').toUpperCase(), n(f.limite)]));
	const avarias = lista.reduce((s, x) => s + n(x.avarias), 0);
	const penalidades = [];
	if (avarias && pontos.AVARIA) penalidades.push({ motivo: `${avarias} avaria(s) na conferência`, pontos: avarias * pontos.AVARIA });
	for (const o of ocorrencias) {
		const tipo = String(o.tipo || '').toUpperCase();
		const grav = String(o.gravidade || '').toUpperCase();
		if (tipo === 'NAO_CONFORMIDADE' && pontos[grav]) penalidades.push({ motivo: `Não conformidade ${grav.toLowerCase()}`, pontos: pontos[grav] });
		else if (tipo === 'RECLAMACAO' && pontos.RECLAMACAO) penalidades.push({ motivo: 'Reclamação', pontos: pontos.RECLAMACAO });
	}
	const totalPenalidade = penalidades.reduce((s, p) => s + p.pontos, 0);
	const nAceitacao = notaPorFaixa(aceitacao, faixas.aceitacao);
	const qualidade = nAceitacao === null && !penalidades.length ? null : r2(Math.min(100, Math.max(0, (nAceitacao ?? 100) - totalPenalidade)));

	// Preço: ponderado pelo valor (e pelo peso dos recentes)
	const comPreco = lista.filter((x) => x.nota_preco !== null && x.nota_preco !== undefined && x.nota_preco !== '');
	const basePreco = comPreco.reduce((s, x) => s + x.peso * Math.max(n(x.valor), 0.01), 0);
	const preco = comPreco.length ? r2(comPreco.reduce((s, x) => s + x.peso * Math.max(n(x.valor), 0.01) * n(x.nota_preco), 0) / basePreco) : null;
	const precoRelativo = comPreco.length ? r2(comPreco.reduce((s, x) => s + x.peso * Math.max(n(x.valor), 0.01) * n(x.preco_relativo), 0) / basePreco) : null;

	// Atendimento e conformidade (manuais)
	const media = (tipo) => {
		const l = notas.filter((x) => String(x.tipo).toUpperCase() === tipo);
		return l.length ? r2(l.reduce((s, x) => s + notaManual(x.nota), 0) / l.length) : null;
	};
	const atendimento = media('A');
	const conformidadeManual = media('C');
	const nDivergencia = notaPorFaixa(semDivergencia, faixas.divergencia);
	const conformidade = nDivergencia === null && conformidadeManual === null ? null
		: r2(((nDivergencia ?? conformidadeManual) + (conformidadeManual ?? nDivergencia)) / 2);

	const notasCriterios = { qualidade, prazo, preco, atendimento, conformidade };
	const pesos = cfg.pesos || {};
	const usados = CRITERIOS.filter((c) => notasCriterios[c] !== null && n(pesos[c]) > 0);
	const somaUsados = usados.reduce((s, c) => s + n(pesos[c]), 0);
	const iqf = somaUsados > 0 ? r2(usados.reduce((s, c) => s + notasCriterios[c] * n(pesos[c]), 0) / somaUsados) : null;

	const eliminatorias = ocorrencias.filter((o) => String(o.tipo).toUpperCase() === 'FRAUDE'
		|| (String(o.tipo).toUpperCase() === 'NAO_CONFORMIDADE' && String(o.gravidade).toUpperCase() === 'GRAVISSIMA'));
	const eliminatorio = eliminatorias.length
		? eliminatorias.map((o) => (String(o.tipo).toUpperCase() === 'FRAUDE' ? 'Fraude' : 'Não conformidade gravíssima')).filter((v, i, a) => a.indexOf(v) === i).join(', ')
		: '';
	const minimo = Math.max(0, n(cfg.minimo));
	const situacao = lista.length >= minimo ? 'D' : 'O';
	let classe = situacao === 'D' ? classeDo(iqf, faixas.classe) : '';
	if (eliminatorio) classe = 'D';

	const detalhe = {
		recebimentos: lista.length,
		recebimentos_com_previsao: comPrevisao.length,
		peso_recentes: pesoRecentes,
		minimo,
		tolerancia,
		criterios: CRITERIOS.map((c) => ({
			criterio: c,
			rotulo: ROTULOS[c],
			nota: notasCriterios[c],
			peso: n(pesos[c]),
			peso_efetivo: usados.includes(c) && somaUsados > 0 ? r2((n(pesos[c]) / somaUsados) * 100) : 0,
			contribuicao: usados.includes(c) && somaUsados > 0 ? r2((notasCriterios[c] * n(pesos[c])) / somaUsados) : 0,
			sem_dados: notasCriterios[c] === null,
		})),
		indicadores: {
			otd, nota_otd: nOtd, otif, nota_otif: nOtif, atraso_medio: atrasoMedio,
			aceitacao, nota_aceitacao: nAceitacao, penalidades, avarias,
			preco_relativo: precoRelativo, recebimentos_com_preco: comPreco.length,
			sem_divergencia: semDivergencia, nota_divergencia: nDivergencia, conformidade_manual: conformidadeManual,
			notas_atendimento: notas.filter((x) => String(x.tipo).toUpperCase() === 'A').length,
			notas_conformidade: notas.filter((x) => String(x.tipo).toUpperCase() === 'C').length,
		},
		eliminatorio,
	};
	return {
		recebimentos: lista.length, otd, otif, atraso_medio: atrasoMedio, aceitacao,
		notas: notasCriterios, iqf, classe, situacao, eliminatorio, detalhe,
	};
}

/**
 * Geral (todas as categorias): média dos IQF das categorias com nota, ponderada pelo número de recebimentos; os
 * indicadores também ponderados; eliminatório de qualquer categoria vale para o geral.
 */
function combinar(porCategoria = [], cfg = {}) {
	const com = porCategoria.filter((c) => c.iqf !== null && c.recebimentos > 0);
	const total = porCategoria.reduce((s, c) => s + c.recebimentos, 0);
	const pond = (campo, lista = porCategoria.filter((c) => c[campo] !== null && c.recebimentos > 0)) => {
		const base = lista.reduce((s, c) => s + c.recebimentos, 0);
		return base > 0 ? r2(lista.reduce((s, c) => s + n(c[campo]) * c.recebimentos, 0) / base) : null;
	};
	const iqf = pond('iqf', com);
	const notasGerais = Object.fromEntries(CRITERIOS.map((c) => {
		const l = porCategoria.filter((x) => x.notas && x.notas[c] !== null && x.recebimentos > 0);
		const base = l.reduce((s, x) => s + x.recebimentos, 0);
		return [c, base > 0 ? r2(l.reduce((s, x) => s + x.notas[c] * x.recebimentos, 0) / base) : null];
	}));
	const eliminatorio = [...new Set(porCategoria.map((c) => c.eliminatorio).filter(Boolean).join(', ').split(', ').filter(Boolean))].join(', ');
	const minimo = Math.max(0, n(cfg.minimo));
	const situacao = total >= minimo ? 'D' : 'O';
	let classe = situacao === 'D' ? classeDo(iqf, (cfg.faixas || {}).classe) : '';
	if (eliminatorio) classe = 'D';
	return {
		recebimentos: total, otd: pond('otd'), otif: pond('otif'), atraso_medio: pond('atraso_medio'), aceitacao: pond('aceitacao'),
		notas: notasGerais, iqf, classe, situacao, eliminatorio,
		detalhe: {
			recebimentos: total, minimo, eliminatorio,
			categorias: porCategoria.map((c) => ({ categoria_id: c.categoria_id, nome: c.nome, recebimentos: c.recebimentos, iqf: c.iqf, classe: c.classe })),
		},
	};
}

/** Nota da cotação (decisão 12): pesoPreco × nota do preço ofertado + pesoIqf × IQF; sem IQF, só o preço. */
function notaCotacao({ preco, menorPreco, iqf, pesoPreco = 60 }) {
	const pp = Math.min(100, Math.max(0, n(pesoPreco)));
	const notaDoPreco = n(preco) > 0 && n(menorPreco) > 0 ? r2(Math.min(100, (n(menorPreco) / n(preco)) * 100)) : null;
	if (notaDoPreco === null) return { nota: null, nota_preco: null, iqf: iqf ?? null, peso_preco: pp, peso_iqf: 100 - pp };
	if (iqf === null || iqf === undefined) return { nota: notaDoPreco, nota_preco: notaDoPreco, iqf: null, peso_preco: 100, peso_iqf: 0 };
	return { nota: r2((notaDoPreco * pp + n(iqf) * (100 - pp)) / 100), nota_preco: notaDoPreco, iqf: n(iqf), peso_preco: pp, peso_iqf: 100 - pp };
}

module.exports = { calcular, combinar, notaPorFaixa, notaPreco, classeDo, notaManual, notaCotacao, CRITERIOS, ROTULOS };
