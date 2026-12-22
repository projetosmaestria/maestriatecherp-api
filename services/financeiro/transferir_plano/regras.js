/*
 * Transferir plano financeiro: regras sem banco (decisões de 22/12/2026, docs/transferir_plano_financeiro).
 *
 * Tipos: R = título a receber (ct_receb), P = título a pagar (ct_pagar), L = lançamento de conta (mv_conta).
 */

const LIMITE = 5000;
const TIPOS = { R: 'recebimentos', P: 'pagamentos', L: 'lancamentos' };
const SITUACOES = ['todos', 'pagos', 'abertos'];
const CONCILIACOES = ['todos', 'conciliados', 'pendentes'];
const NATUREZAS = ['todos', 'D', 'C'];

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const inteiro = (v) => (/^\d{1,9}$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const chave = (tipo, codigo) => `${tipo}-${codigo}`;
const milhar = (v) => n(v).toLocaleString('pt-BR');

function dataValida(v) {
	const t = String(v || '');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || t <= '1900-01-01') return '';
	const d = new Date(`${t}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : '';
}

/** Códigos por tipo ({ R: [1], P: [], L: [] }), só inteiros positivos e sem repetir. */
function codigosPorTipo(v) {
	return Object.fromEntries(Object.keys(TIPOS).map((t) => [t,
		[...new Set((v && Array.isArray(v[t]) ? v[t] : []).map(inteiro).filter((c) => c > 0))].sort((a, b) => a - b)]));
}

/** Lê o corpo do pedido. Devolve { pedido, problemas }. */
function lerPedido(corpo) {
	const c = corpo && typeof corpo === 'object' ? corpo : {};
	const problemas = [];
	const escolha = (campo, lista, rotulo) => {
		const v = c[campo] === undefined || c[campo] === '' ? lista[0] : String(c[campo]);
		if (!lista.includes(v)) problemas.push(`${rotulo}: opção inválida.`);
		return v;
	};
	const pedido = {
		origem: inteiro(c.origem), destino: inteiro(c.destino),
		ini: dataValida(c.data_inicial), fim: dataValida(c.data_final),
		filial: inteiro(c.filial), cliente: inteiro(c.cliente), fornecedor: inteiro(c.fornecedor),
		tipos: c.tipos === undefined ? Object.keys(TIPOS) : Object.keys(TIPOS).filter((t) => Array.isArray(c.tipos) && c.tipos.includes(t)),
		receber: escolha('situacao_receber', SITUACOES, 'Recebimentos'),
		pagar: escolha('situacao_pagar', SITUACOES, 'Pagamentos'),
		conciliacao: escolha('conciliacao', CONCILIACOES, 'Conciliação'),
		natureza: escolha('natureza', NATUREZAS, 'Débito/crédito'),
		junto: c.junto === undefined || c.junto === true || c.junto === 'S',
		desmarcados: codigosPorTipo(c.desmarcados),
	};
	if (!pedido.origem) problemas.push('Escolha o plano de origem.');
	if (!pedido.destino) problemas.push('Escolha o plano de destino.');
	if (pedido.origem && pedido.origem === pedido.destino) problemas.push('O plano de destino precisa ser diferente do plano de origem.');
	if (!pedido.ini || !pedido.fim) problemas.push('Informe o período (data inicial e data final).');
	else if (pedido.fim < pedido.ini) problemas.push('A data final é anterior à inicial.');
	if (!pedido.tipos.length) problemas.push('Marque ao menos um: recebimentos, pagamentos ou lançamentos de conta.');
	return { pedido, problemas };
}

/** Confere os planos lidos do cadastro. Devolve { problemas, avisos }. */
function conferirPlanos(pedido, origem, destino) {
	const problemas = [];
	const avisos = [];
	if (pedido.origem && !origem) problemas.push(`O plano de origem ${pedido.origem} não existe.`);
	if (pedido.destino && !destino) problemas.push(`O plano de destino ${pedido.destino} não existe.`);
	if (destino) {
		if (destino.ativo !== 'S') problemas.push(`O plano de destino (${destino.nome}) está inativo. Escolha um plano ativo.`);
		if (destino.tipo !== 'O') problemas.push(`O plano de destino (${destino.nome}) é titular (só agrupa outros planos). Escolha um plano operacional.`);
	}
	const nome = { R: 'receita', D: 'despesa' };
	if (origem && destino && nome[origem.receita_despesa] && nome[destino.receita_despesa] && origem.receita_despesa !== destino.receita_despesa) {
		avisos.push(`O plano de origem é de ${nome[origem.receita_despesa]} e o de destino é de ${nome[destino.receita_despesa]}: os relatórios de resultado mudam de lado. Confira se é isso mesmo.`);
	}
	return { problemas, avisos };
}

/**
 * Decide o que muda. `titulos`: linhas de R e P no plano de origem; `lancamentos`: linhas de L no plano de origem
 * (direto = atende aos filtros; senão veio só pelo título); `ligacoes`: [{ lancamento, tipo, titulo, plano }].
 * Cada linha ganha estado 'muda' | 'ignorado' | 'desmarcado' e, quando não muda, o motivo.
 */
function decidir({ titulos, lancamentos, ligacoes, pedido, semNota = {} }) {
	const desmarcados = new Set(Object.keys(TIPOS).flatMap((t) => pedido.desmarcados[t].map((c) => chave(t, c))));
	const marcar = (l, motivo) => {
		const k = chave(l.tipo, l.codigo);
		return { ...l, chave: k, estado: motivo ? 'ignorado' : desmarcados.has(k) ? 'desmarcado' : 'muda', motivo: motivo || null };
	};

	const itensTitulos = titulos.map((t) => {
		let motivo = null;
		if (n(t.rateios) > 0) motivo = 'Título com rateio: ajuste o plano pelo Ratear (Mais ações do título).';
		else if (t.descontado) motivo = 'Título descontado no banco: o plano não muda.';
		else if (t.nota && semNota[t.tipo]) motivo = `Título de nota fiscal: falta a permissão ${semNota[t.tipo]} para alterar o plano financeiro.`;
		return marcar(t, motivo);
	});
	const mudam = new Set(itensTitulos.filter((t) => t.estado === 'muda').map((t) => t.chave));

	const porLancamento = new Map();
	for (const l of ligacoes) {
		if (!porLancamento.has(l.lancamento)) porLancamento.set(l.lancamento, new Map());
		porLancamento.get(l.lancamento).set(chave(l.tipo, l.titulo), l);
	}
	const itensLancamentos = [];
	let separados = 0;
	let presos = 0;
	for (const l of lancamentos) {
		const ligados = [...(porLancamento.get(l.codigo) || new Map()).entries()];
		const temTituloMudando = ligados.some(([k]) => mudam.has(k));
		// O que só chegou aqui pelo título aparece quando o título dele muda
		if (!l.direto && !(pedido.junto && temTituloMudando)) continue;
		let motivo = null;
		if (!l.liberado) motivo = 'Conta ou empresa não liberada para você: o lançamento fica no plano de origem.';
		else if (n(l.rateios) > 0) motivo = 'Lançamento com rateio: ajuste o plano pelo Ratear do título.';
		else if (pedido.junto && ligados.length) {
			const ficam = ligados.filter(([k, x]) => !mudam.has(k) && x.plano !== pedido.destino);
			if (ligados.length > 1 && ficam.length) {
				motivo = `Pagou ${ligados.length} títulos e ${ficam.length === ligados.length ? 'nenhum deles muda' : ficam.length === 1 ? 'um deles não muda' : `${ficam.length} deles não mudam`} de plano.`;
			} else if (ligados.length === 1 && ficam.length && ficam[0][1].plano === pedido.origem) {
				motivo = `O título ${ficam[0][1].titulo} deste lançamento continua no plano de origem.`;
				presos += 1;
			}
		}
		const item = { ...marcar(l, motivo), titulos: ligados.length, pelo_titulo: !l.direto };
		if (item.estado !== 'muda' && temTituloMudando) separados += 1;
		itensLancamentos.push(item);
	}
	itensLancamentos.sort((a, z) => String(a.data || '').localeCompare(String(z.data || '')) || a.codigo - z.codigo);
	return { itens: [...itensTitulos, ...itensLancamentos], separados, presos };
}

/** Quantidade e valor por tipo e estado; nos lançamentos, entradas e saídas separadas (não se somam). */
function resumir(itens) {
	const resumo = {};
	for (const t of Object.keys(TIPOS)) {
		const doTipo = itens.filter((i) => i.tipo === t);
		const mudam = doTipo.filter((i) => i.estado === 'muda');
		const soma = (l) => r2(l.reduce((s, i) => s + n(i.valor), 0));
		resumo[t] = {
			total: doTipo.length, mudam: mudam.length, valor: soma(mudam),
			ignorados: doTipo.filter((i) => i.estado === 'ignorado').length,
			desmarcados: doTipo.filter((i) => i.estado === 'desmarcado').length,
		};
		if (t === 'L') {
			resumo[t].entradas = soma(mudam.filter((i) => i.natureza === 'C'));
			resumo[t].saidas = soma(mudam.filter((i) => i.natureza === 'D'));
		}
	}
	return resumo;
}

/** O que a gravação precisa encontrar igual: códigos por tipo e o valor de cada tipo. */
function esperadoDe(itens) {
	const mudam = itens.filter((i) => i.estado === 'muda');
	const resumo = resumir(itens);
	return {
		...Object.fromEntries(Object.keys(TIPOS).map((t) => [t, mudam.filter((i) => i.tipo === t).map((i) => i.codigo).sort((a, b) => a - b)])),
		valores: Object.fromEntries(Object.keys(TIPOS).map((t) => [t, resumo[t].valor])),
	};
}

/** Diferenças entre a prévia e o que está no banco agora: [{ tipo, codigo, item }] (vazio = igual) e se o valor mudou. */
function diferencas(esperado, itens) {
	const agora = esperadoDe(itens);
	const porChave = new Map(itens.map((i) => [i.chave, i]));
	const antes = codigosPorTipo(esperado);
	const lista = [];
	for (const t of Object.keys(TIPOS)) {
		const a = new Set(antes[t]);
		const b = new Set(agora[t]);
		for (const c of a) if (!b.has(c)) lista.push({ tipo: t, codigo: c, saiu: true, item: porChave.get(chave(t, c)) || null });
		for (const c of b) if (!a.has(c)) lista.push({ tipo: t, codigo: c, saiu: false, item: porChave.get(chave(t, c)) });
	}
	const valores = (esperado && esperado.valores) || {};
	const valorMudou = !lista.length && Object.keys(TIPOS).some((t) => r2(valores[t]) !== agora.valores[t]);
	return { lista, valorMudou };
}

module.exports = {
	LIMITE, TIPOS, SITUACOES, CONCILIACOES, NATUREZAS, n, r2, inteiro, chave, milhar, dataValida,
	codigosPorTipo, lerPedido, conferirPlanos, decidir, resumir, esperadoDe, diferencas,
};
