const b = require('../financeiro/baixa/banco');
const calculo = require('./comissao_calculo');

const { r2 } = b;
const TOL = 0.005;

/*
 * "Recalcular pela regra" das Comissões por item do Gerenciador de comissões (desktop: botão "Recalcular" do
 * ComisProdServ.pas, que copia para a grade a base e o % da regra atual). Usa o motor de cálculo (como o Gerador de
 * comissões, docs/comissoes/motor_calculo.md) e devolve, por item, o antes e o depois; a gravação é a mesma da edição
 * manual (services/vendas/comissao_itens.js), com as mesmas travas.
 *
 * O escopo é o da análise das Comissões por item (`analise`, de comissao_itens.analisar):
 *   faturamento, modo 'titulo'  só as linhas do título a receber da comissão;
 *   faturamento, modo 'nota'    todas as linhas da nota do vendedor;
 *   pedido                       os itens do pedido (comis_gerorca), como o Gerador s/pedido.
 * Cada linha gravada (comis_ger por título; comis_gerorca) recebe a base e a comissão da linha calculada do mesmo
 * título; sem correspondência (títulos criados depois do cálculo, por exemplo), o total do item é dividido pela base de
 * hoje de cada linha.
 */

const MOTIVOS_FORA = {
	cancelada: 'O faturamento está cancelado: o cálculo pela regra não se aplica.',
	denegada: 'A NF-e foi denegada: o cálculo pela regra não se aplica.',
	transacao_sem_comissao: 'A transação do faturamento não permite cálculo de comissão.',
	sem_vendedor_comissionado: 'Nenhum vendedor deste faturamento é comissionado hoje (cadastro do colaborador).',
};
const AVISOS = {
	faixa_de_valor: 'A regra usa faixa de valores e o "Calcular a comissão por faixa de valores" está ligado: o % da faixa depende do total do mês, que só o Gerador de comissões do MaestriaTech desktop recalcula. Aqui vale o % da regra sem a faixa; rode o Gerador depois para acertar a faixa.',
	empate_de_regras: 'Mais de uma regra com a mesma prioridade atende a algum item: foi usada a de menor código (o MaestriaTech desktop pode escolher outra). Revise as regras de comissão.',
	credito_cliente: 'A regra de algum item gera crédito ao cliente em vez de comissão: no recálculo, esse item fica sem comissão (o crédito continua sendo lançado só pelo MaestriaTech desktop).',
	pedido_sem_parcelas: 'O pedido não tem parcelas e a comissão é por parcela: o Gerador s/pedido não calcula os itens.',
};

const chaveLinha = (tipo, item, titulo) => `${tipo}-${Number(item)}-${Number(titulo) || 0}`;

/** Agrupa as linhas calculadas por item (chave igual à da análise) e por título. */
function agruparCalculo(linhas, { pedido = false } = {}) {
	const itens = new Map();
	for (const l of linhas) {
		const chave = pedido ? `${l.pedido}-${l.tipo}-${l.item}` : `${l.tipo}-${l.item}`;
		if (!itens.has(chave)) itens.set(chave, { base: 0, comissao: 0, regra: l.regra, percentual: l.percentual, bloqueio: l.bloqueio, empate: false, faixa: false, credito: false, porTitulo: new Map() });
		const i = itens.get(chave);
		i.base += l.base;
		i.comissao += l.comissao;
		i.empate = i.empate || !!l.empate;
		i.faixa = i.faixa || !!l.faixa;
		i.credito = i.credito || !!l.credito;
		if (!i.regra && l.regra) { i.regra = l.regra; i.percentual = l.percentual; }
		const k = pedido ? Number(l.parcela) || 0 : Number(l.titulo) || 0;
		const x = i.porTitulo.get(k) || { base: 0, comissao: 0 };
		x.base += l.base;
		x.comissao += l.comissao;
		i.porTitulo.set(k, x);
	}
	return itens;
}

/**
 * Calcula a proposta para a análise (t = transação ou null). Devolve { aplicavel, motivo, itens: [...], avisos,
 * novos: Map(chave -> { comissao, base, linhas: Map(codigo da linha -> { base, comissao }) }) }.
 */
async function propor(t, analise) {
	const vendedor = analise.vendedor;
	const linhasCalc = [];
	let regras = [];
	const avisos = new Set();
	if (analise.origem === 'pedido') {
		for (const pedido of analise.pedidos) {
			const r = await calculo.pedido(t, pedido, { vendedor });
			if (!r) continue;
			regras = r.dados.regras;
			r.avisos.forEach((a) => avisos.add(a));
			linhasCalc.push(...r.gravadas.filter((l) => l.vendedor === vendedor).map((l) => ({ ...l, pedido })));
		}
	} else {
		const r = await calculo.nota(t, analise.nota, { vendedor });
		if (!r) return { aplicavel: false, motivo: 'Faturamento não encontrado.', itens: [], avisos: [], novos: new Map() };
		if (!r.elegivel) return { aplicavel: false, motivo: MOTIVOS_FORA[r.motivo] || 'O faturamento não entra no cálculo da comissão.', itens: [], avisos: [], novos: new Map() };
		if (r.motivo) return { aplicavel: false, motivo: MOTIVOS_FORA[r.motivo] || r.motivo, itens: [], avisos: [], novos: new Map() };
		regras = r.dados.regras;
		r.avisos.forEach((a) => avisos.add(a));
		let gravadas = r.gravadas.filter((l) => l.vendedor === vendedor);
		if (analise.modo === 'titulo') gravadas = gravadas.filter((l) => l.titulo === analise.titulo);
		linhasCalc.push(...gravadas);
	}
	const nomeRegra = new Map(regras.map((x) => [Number(x.CODIGO), String(x.DESCRICAO || '').trim()]));
	const calc = agruparCalculo(linhasCalc, { pedido: analise.origem === 'pedido' });
	const novos = new Map();
	const itens = analise.itens.map((i) => {
		const c = calc.get(i.chave);
		const antes = { base: r2(Math.abs(i.base)), comissao: r2(Math.abs(i.comissao)), percentual: Math.abs(i.percentual) };
		if (!c) {
			return { chave: i.chave, tipo: i.tipo, tipo_texto: i.tipo_texto, sequencia: i.item, pedido: i.pedido || null, codigo: i.codigo, descricao: i.descricao, antes, depois: antes, regra: null, sem_calculo: true };
		}
		const base = r2(c.base);
		const comissao = r2(c.comissao);
		// Cada linha gravada recebe a do mesmo título (ou parcela); sem correspondência, divide pela base de hoje
		const porLinha = new Map();
		const todasCasam = analise.origem !== 'pedido' && i.linhas.every((l) => c.porTitulo.has(Number(l.titulo) || 0)) && i.linhas.length === c.porTitulo.size;
		if (todasCasam) for (const l of i.linhas) { const x = c.porTitulo.get(Number(l.titulo) || 0); porLinha.set(l.codigo, { base: r2(x.base), comissao: r2(x.comissao) }); }
		novos.set(i.chave, { comissao, base, linhas: porLinha });
		return {
			chave: i.chave, tipo: i.tipo, tipo_texto: i.tipo_texto, sequencia: i.item, pedido: i.pedido || null, codigo: i.codigo, descricao: i.descricao,
			antes, depois: { base, comissao, percentual: c.percentual },
			regra: c.regra ? { codigo: c.regra, descricao: nomeRegra.get(c.regra) || null } : null,
			bloqueio: c.bloqueio, empate: c.empate, faixa: c.faixa, credito: c.credito,
			mudou: Math.abs(base - antes.base) > 0.004 || Math.abs(comissao - antes.comissao) > 0.004,
		};
	});
	return { aplicavel: true, motivo: null, itens, avisos: [...avisos].map((a) => ({ codigo: a, texto: AVISOS[a] || a })), novos };
}

/**
 * Os mesmos limites da edição manual (comissao_itens.validar), sobre a base nova: comissão do item até a base do item e,
 * por aba, o total até a base dos itens (com LIMIT_COMIS = S, menos a comissão dos outros vendedores). Devolve os erros.
 */
function validar(analise, proposta) {
	const erros = [];
	for (const i of proposta.itens) {
		if (i.sem_calculo) continue;
		if (i.depois.comissao > i.depois.base + TOL) erros.push(`${i.tipo_texto} ${i.sequencia}: a comissão (${b.moeda(i.depois.comissao)}) passa da base do item (${b.moeda(i.depois.base)}).`);
	}
	for (const tipo of ['P', 'S']) {
		const itens = proposta.itens.filter((i) => i.tipo === tipo);
		if (!itens.length) continue;
		const base = r2(itens.reduce((s, i) => s + i.depois.base, 0));
		const total = r2(itens.reduce((s, i) => s + i.depois.comissao, 0));
		const outros = Math.abs((analise.limites[tipo] || {}).outros || 0);
		const teto = r2(analise.limitar ? Math.max(base - outros, 0) : base);
		if (total > teto + TOL) {
			erros.push(`${tipo === 'P' ? 'Produtos' : 'Serviços'}: o total de comissão pela regra (${b.moeda(total)}) passa do máximo disponível (${b.moeda(teto)}${analise.limitar && outros ? ` = base ${b.moeda(base)} menos ${b.moeda(outros)} dos outros vendedores` : ''}).`);
		}
	}
	return erros;
}

/** Confere se a proposta gravada é a que a tela mostrou (`esperado`: [{ chave, base, comissao }]). */
function conferirEsperado(proposta, esperado) {
	if (!Array.isArray(esperado)) return false;
	const mapa = new Map(esperado.map((e) => [String(e.chave), e]));
	return proposta.itens.filter((i) => !i.sem_calculo).every((i) => {
		const e = mapa.get(i.chave);
		return e && Math.abs(Number(e.base) - i.depois.base) < 0.005 && Math.abs(Number(e.comissao) - i.depois.comissao) < 0.005;
	});
}

/**
 * Outras comissões a pagar (além da própria) que a gravação pela regra de fato muda: as das notas com algum item que
 * mudou (sobre o pedido, as notas que têm a cópia do item; sobre o faturamento, as outras parcelas da própria nota). Nota
 * com a comissão por título só muda a própria. Sem item mudando, nenhuma. Devolve os códigos.
 */
function alvosAfetados(analise, proposta) {
	const mudaram = new Set((proposta.itens || []).filter((i) => i.mudou).map((i) => i.chave));
	if (!mudaram.size) return [];
	const notas = new Set();
	if (analise.origem === 'pedido') {
		for (const c of analise.copias || []) if (mudaram.has(`${Number(c.pedido)}-${c.tipo}-${Number(c.item)}`)) notas.add(Number(c.nota));
	} else notas.add(Number(analise.nota));
	const porTitulo = (n) => ((analise.planos && analise.planos.get(n)) || {}).plano === 'titulo';
	return (analise.alvos || [])
		.filter((c) => Number(c.codigo) !== Number(analise.codigo) && notas.has(Number(c.nota)) && !porTitulo(Number(c.nota)))
		.map((c) => Number(c.codigo));
}

/**
 * "Exibir regra" do relatório (decisão 7 da seção 5): anota em cada item listado a regra que o motor aplica hoje
 * (código e %), como a coluna "Regra" da janela por item do desktop. `linhas`: comissões do relatório; `porComissao`:
 * Map(código -> itens do relatório, com tipo 'Produto'|'Serviço', sequencia e pedido). Regras e parâmetros lidos uma vez.
 */
async function regrasParaRelatorio(t, linhas, porComissao) {
	const leitor = calculo.leitor(t);
	const regras = await leitor.regras();
	const parametros = await leitor.parametros();
	const opcoes = { regrasCarregadas: regras, parametrosCarregados: parametros };
	const nomes = new Map(regras.map((x) => [Number(x.CODIGO), String(x.DESCRICAO || '').trim()]));
	const notas = new Map();
	const pedidos = new Map();
	const daNota = async (nota) => {
		if (!notas.has(nota)) {
			const d = await leitor.nota(nota, opcoes);
			const r = d ? calculo.calcularNota(d, {}) : null;
			notas.set(nota, r && r.elegivel ? r.gravadas : []);
		}
		return notas.get(nota);
	};
	const doPedido = async (pedido) => {
		if (!pedidos.has(pedido)) {
			const d = await leitor.pedido(pedido, opcoes);
			pedidos.set(pedido, d ? calculo.calcularPedido(d, {}).gravadas : []);
		}
		return pedidos.get(pedido);
	};
	for (const l of linhas) {
		const itens = porComissao.get(Number(l.codigo)) || [];
		for (const it of itens) {
			const tipo = it.tipo === 'Serviço' ? 'S' : 'P';
			const calc = it.pedido ? await doPedido(Number(it.pedido)) : await daNota(Number(l.nota));
			const titulo = Number(l.titulo_receber) || 0;
			const doItem = calc.filter((x) => x.vendedor === Number(l.vendedor) && x.tipo === tipo && x.item === Number(it.sequencia));
			const m = doItem.find((x) => !it.pedido && x.titulo === titulo) || doItem[0];
			it.regra = m ? { codigo: m.regra || 0, descricao: m.regra ? nomes.get(m.regra) || null : null, percentual: m.percentual } : null;
		}
	}
}

module.exports = { propor, validar, conferirEsperado, alvosAfetados, agruparCalculo, regrasParaRelatorio, AVISOS, chaveLinha };
