const b = require('../baixa/banco');
const { DIAS_SUGERIDA } = require('./sugestao');

/*
 * Conciliação bancária, aba "Saldos": saldo do banco x saldo do sistema, dia a dia, por conta
 * (docs/conciliacao_bancaria/02_aba_saldos.md, 15 decisões aprovadas em 13/11/2026).
 *
 *   Saldo do banco do dia: reconstruído a partir de um saldo informado (cad_extratobanco_saldo: OFX contábil/disponível,
 *     Open Finance disponível ou digitado) somando ou subtraindo as transações do extrato (linhas lançadas, inclusive as
 *     ignoradas; as pendentes no banco ficam fora). Open Finance: o saldo lido no dia D vale como o fim do dia D-1,
 *     tirando o movimento do próprio dia já no extrato (MOVIMENTO_DIA). Dois saldos do mesmo tipo que não fecham com as
 *     transações entre eles marcam os dias entre eles como "extrato incompleto".
 *     Selo: informado (o dia tem saldo do banco), calculado (caminho todo coberto por extrato), estimado (dia sem extrato
 *     ou extrato incompleto no caminho) ou sem_dado (a conta não tem saldo informado).
 *   Saldo do sistema: conciliado pela data da conciliação (padrão da comparação) e lançado pela data do lançamento.
 *   Causas por dia (seção 3.2 do documento), reaproveitando a ligação da conciliação (MV_CONTA_ID) e a sugestão gravada;
 *     a soma dos efeitos explica a mudança da diferença (banco - conciliado) no dia; o resto é "não explicado".
 *
 * Funções puras (testes em test/financeiro/conciliacao_saldos.test.js): normalizarPontos, reconstruir, categorizar, montarDias.
 */

const DIA_MS = 86400000;
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
const iso = (m) => new Date(m).toISOString().slice(0, 10);
const somaDias = (d, n) => iso(ms(d) + n * DIA_MS);
const entre = (a, c) => Math.round((ms(c) - ms(a)) / DIA_MS);
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const zero = (v) => Math.abs(Number(v) || 0) < 0.005;
const sinal = (tipo, valor) => (tipo === 'D' ? -1 : 1) * (Number(valor) || 0);
const idsDe = (texto) => String(texto || '').split(/[;,\s]+/).map(Number).filter((n) => n > 0);
const moeda = (v) => `R$ ${b.moeda(v)}`;
const dataBr = (d) => b.dataBr(d);

const LIMITE_DIAS = 366;
/** Data e hora local da API (como o restante do SAX Web grava), não o relógio do MySQL. */
const criadoEm = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };
const JANELA_VINCULOS = 90;
const ORIGENS = { O: 'Arquivo OFX', F: 'Open Finance', M: 'Informado à mão' };
const TIPOS = { C: 'contábil', D: 'disponível' };
const PRIORIDADE_ORIGEM = { O: 3, F: 2, M: 1 };
/** Comparação lexicográfica de chaves numéricas (a < c). */
const menor = (a, c) => { for (let i = 0; i < a.length; i += 1) if (a[i] !== c[i]) return a[i] < c[i]; return false; };

const CATEGORIAS = {
	sem_par: { ordem: 1, rotulo: 'No banco e não no sistema', explicacao: 'Linha do extrato sem conciliar e sem par sugerido: lance, baixe o título ou use uma regra.', atalho: { aba: 'extrato', situacao: 'sem_par' } },
	sugerida: { ordem: 2, rotulo: 'Sugerida, ainda não confirmada', explicacao: 'O MaestriaTech achou o par da linha, mas falta confirmar.', atalho: { aba: 'extrato', situacao: 'pendentes' } },
	so_sistema: { ordem: 3, rotulo: 'No sistema e não no banco', explicacao: 'Lançamento não conciliado sem linha do mesmo valor no extrato em até 3 dias (cheque não compensado, lançamento em duplicidade ou na conta errada). Só mexe no lançado.', atalho: { aba: 'lancamentos', situacao: 'pendentes' } },
	sem_extrato: { ordem: 4, rotulo: 'Conciliado sem linha do extrato', explicacao: 'Lançamento conciliado nesta data sem estar ligado a uma linha do extrato (conciliado à mão ou em data errada).', atalho: { aba: 'lancamentos', situacao: 'conciliados' } },
	valor: { ordem: 5, rotulo: 'Valor diferente', explicacao: 'Linha conciliada com lançamentos de valor diferente do banco.', atalho: { aba: 'extrato', situacao: 'conciliadas' } },
	data: { ordem: 6, rotulo: 'Data trocada', explicacao: 'Conciliado em data diferente da do banco: a diferença some nos dias seguintes. Para acertar, desconcilie e concilie de novo na data do banco.', atalho: { aba: 'extrato', situacao: 'conciliadas' } },
	ignorada: { ordem: 7, rotulo: 'Linha ignorada', explicacao: 'Linha do extrato ignorada de propósito: o dinheiro passou no banco, mas não entra no sistema.', atalho: { aba: 'extrato', situacao: 'ignoradas' } },
	pendente: { ordem: 8, rotulo: 'Pendente no banco', explicacao: 'Transação ainda pendente no banco (Open Finance): fica fora do saldo do banco até ser lançada.', atalho: { aba: 'extrato', situacao: 'pendentes' } },
	incompleto: { ordem: 9, rotulo: 'Extrato incompleto', explicacao: 'Dia sem extrato importado ou saldos informados que não fecham com as transações: o saldo do banco fica estimado.', atalho: null },
	anterior: { ordem: 10, rotulo: 'Diferença anterior ao período', explicacao: 'A diferença já existia antes do primeiro dia do período.', atalho: null },
};

// ---------------------------------------------------------------------------------------------------------------
// Funções puras
// ---------------------------------------------------------------------------------------------------------------

/**
 * Saldos informados -> pontos de partida no fim de um dia: { ...ponto, dia, valor }. Open Finance lido no dia D vale
 * como o fim de D-1 (saldo - movimento do próprio dia já no extrato). Para o mesmo dia e tipo fica um ponto só
 * (OFX, depois Open Finance, depois à mão; na mesma origem, a leitura mais recente); valores diferentes no mesmo dia e
 * tipo entram em `conflitos`.
 */
function normalizarPontos(pontos) {
	const porChave = new Map();
	const conflitos = [];
	for (const p of pontos || []) {
		const f = p.origem === 'F';
		const dia = f ? somaDias(p.data, -1) : p.data;
		const n = { ...p, saldo: r2(p.saldo), dia, valor: r2(Number(p.saldo) - (f ? Number(p.movimento_dia) || 0 : 0)) };
		const k = `${dia}|${p.tipo}`;
		const atual = porChave.get(k);
		if (!atual) { porChave.set(k, n); continue; }
		if (!zero(atual.valor - n.valor)) conflitos.push({ dia, tipo: p.tipo, valores: [atual, n] });
		const pa = PRIORIDADE_ORIGEM[atual.origem] || 0;
		const pn = PRIORIDADE_ORIGEM[n.origem] || 0;
		const maisNovo = String(n.momento || '') > String(atual.momento || '') || (String(n.momento || '') === String(atual.momento || '') && Number(n.codigo) > Number(atual.codigo));
		if (pn > pa || (pn === pa && maisNovo)) porChave.set(k, n);
	}
	const lista = [...porChave.values()].sort((x, y) => x.dia.localeCompare(y.dia) || (x.tipo === y.tipo ? 0 : x.tipo === 'C' ? -1 : 1));
	return { pontos: lista, conflitos };
}

/**
 * Saldo do banco no fim de cada dia de [ini - 1, fim].
 * pontos: normalizados; movimento: Map(dia -> { entradas, saidas }) das linhas lançadas; coberto(dia): há extrato do dia.
 * Devolve Map(dia -> { saldo, selo, ponto, coberto, incompleto }).
 */
function reconstruir({ ini, fim, pontos = [], movimento = new Map(), coberto = () => true }) {
	const primeiro = somaDias(ini, -1);
	const saida = new Map();
	if (!pontos.length) {
		for (let d = primeiro; d <= fim; d = somaDias(d, 1)) saida.set(d, { saldo: null, selo: 'sem_dado', ponto: null, coberto: !!coberto(d), incompleto: null });
		return saida;
	}
	const lo = [primeiro, ...pontos.map((p) => p.dia)].sort()[0];
	const hi = [fim, ...pontos.map((p) => p.dia)].sort().pop();
	const n = entre(lo, hi) + 1;
	const idx = (d) => entre(lo, d);
	const P = new Float64Array(n + 1);
	const U = new Int32Array(n + 1);
	const cob = new Array(n);
	for (let i = 0; i < n; i += 1) {
		const d = somaDias(lo, i);
		const m = movimento.get(d);
		P[i + 1] = P[i] + (m ? (Number(m.entradas) || 0) - (Number(m.saidas) || 0) : 0);
		cob[i] = !!coberto(d);
		U[i + 1] = U[i] + (cob[i] ? 0 : 1);
	}
	// soma de (a, c] com a < c
	const somaNet = (a, c) => P[idx(c) + 1] - P[idx(a) + 1];
	// Saldos do mesmo tipo que não fecham com as transações entre eles: dias entre eles ficam "incompleto"
	const marca = new Array(n).fill(null);
	for (const tipo of ['C', 'D']) {
		const lista = pontos.filter((p) => p.tipo === tipo);
		for (let k = 1; k < lista.length; k += 1) {
			const p = lista[k - 1];
			const q = lista[k];
			const gap = r2(q.valor - (p.valor + somaNet(p.dia, q.dia)));
			if (zero(gap)) continue;
			// Com dias sem extrato entre os dois saldos, a falta está neles (o buraco); senão, em todo o intervalo
			const buraco = U[idx(q.dia) + 1] - U[idx(p.dia) + 1] > 0;
			for (let i = idx(p.dia) + 1; i <= idx(q.dia); i += 1) {
				if (buraco && cob[i]) continue;
				if (!marca[i] || Math.abs(gap) > Math.abs(marca[i].valor)) marca[i] = { valor: gap, de: { dia: p.dia, origem: p.origem, tipo: p.tipo, valor: p.valor }, ate: { dia: q.dia, origem: q.origem, tipo: q.tipo, valor: q.valor } };
			}
		}
	}
	const M = new Int32Array(n + 1);
	for (let i = 0; i < n; i += 1) M[i + 1] = M[i] + (marca[i] ? 1 : 0);
	const ruim = (a, c) => (U[idx(c) + 1] - U[idx(a) + 1]) + (M[idx(c) + 1] - M[idx(a) + 1]) > 0;

	for (let d = primeiro; d <= fim; d = somaDias(d, 1)) {
		let melhor = null;
		for (const p of pontos) {
			const dist = Math.abs(entre(p.dia, d));
			const mau = dist === 0 ? false : p.dia < d ? ruim(p.dia, d) : ruim(d, p.dia);
			const chave = [mau ? 1 : 0, dist, p.tipo === 'C' ? 0 : 1, -(PRIORIDADE_ORIGEM[p.origem] || 0)];
			if (!melhor || menor(chave, melhor.chave)) melhor = { p, chave, mau, dist };
		}
		const { p, mau, dist } = melhor;
		const saldo = r2(p.dia <= d ? p.valor + (p.dia < d ? somaNet(p.dia, d) : 0) : p.valor - somaNet(d, p.dia));
		saida.set(d, {
			saldo, selo: dist === 0 ? 'informado' : mau ? 'estimado' : 'calculado',
			ponto: { codigo: p.codigo, dia: p.dia, origem: p.origem, tipo: p.tipo, momento: p.momento || null, valor: p.valor },
			coberto: cob[idx(d)], incompleto: marca[idx(d)],
		});
	}
	return saida;
}

/**
 * Causas por dia de [ini, fim] (Map dia -> [causa]). Cada causa: { categoria, efeito (na diferença banco - conciliado),
 * valor, descricao, detalhe, linha?, lancamento?, ... }.
 *   linhas: do extrato (janela larga, para achar os vínculos); mvs: Map(id -> lançamento) dos ligados às linhas e dos
 *   conciliados no período; conciliados: lançamentos da conta conciliados em [ini, fim]; abertos: não conciliados com
 *   data em [ini, fim]; conta: código; coberto(dia).
 */
function categorizar({ ini, fim, conta, linhas = [], mvs = new Map(), conciliados = [], abertos = [], coberto = () => true }) {
	const causas = new Map();
	const add = (dia, c) => {
		if (dia < ini || dia > fim) return c;
		if (!causas.has(dia)) causas.set(dia, []);
		causas.get(dia).push(c);
		return c;
	};
	const ligados = new Set();
	const itemDaLinha = new Map();
	const daConta = (m) => m && Number(m.conta) === Number(conta) && m.conciliado === 'S' && m.data_conciliacao > '1900-01-01';
	for (const l of linhas) {
		const v = r2(sinal(l.tipo, l.valor));
		const base = { linha: l.codigo, data_linha: l.data, descricao: l.descricao, valor: v };
		if (l.conciliado === 'S') {
			const ids = idsDe(l.mv).filter((i) => !ligados.has(i));
			ids.forEach((i) => ligados.add(i));
			const conc = ids.map((i) => mvs.get(i)).filter(daConta);
			const dif = r2(v - conc.reduce((s, m) => s + sinal(m.tipo, m.valor), 0));
			if (!zero(dif)) {
				add(l.data, { categoria: 'valor', efeito: dif, ...base, lancamentos: ids, detalhe: `Banco ${moeda(v)} × lançamento(s) conciliado(s) ${moeda(r2(v - dif))}: diferença de ${moeda(dif)}` });
			}
			for (const m of conc) {
				if (m.data_conciliacao === l.data) continue;
				const vm = r2(sinal(m.tipo, m.valor));
				add(l.data, { categoria: 'data', efeito: vm, ...base, lancamento: m.id, data_conciliacao: m.data_conciliacao, detalhe: `No banco em ${dataBr(l.data)}, conciliado no sistema em ${dataBr(m.data_conciliacao)} (lançamento ${m.id})` });
				add(m.data_conciliacao, { categoria: 'data', efeito: -vm, linha: l.codigo, data_linha: l.data, lancamento: m.id, descricao: m.historico || l.descricao, valor: vm, data_conciliacao: m.data_conciliacao, detalhe: `Conciliado em ${dataBr(m.data_conciliacao)}, mas no banco em ${dataBr(l.data)} (linha ${l.codigo})` });
			}
			continue;
		}
		if (l.situacao_banco === 'P') { add(l.data, { categoria: 'pendente', efeito: 0, ...base, detalhe: 'Pendente no banco: fora do saldo' }); continue; }
		if (l.ignorada === 'S') { add(l.data, { categoria: 'ignorada', efeito: v, ...base, detalhe: l.ignorada_motivo ? `Motivo: ${l.ignorada_motivo}` : 'Ignorada' }); continue; }
		const item = add(l.data, {
			categoria: l.sug_tipo ? 'sugerida' : 'sem_par', efeito: v, ...base, sugestao_nivel: l.sug_nivel || null,
			detalhe: l.sug_tipo ? `${l.sug_nivel === 'S' ? 'Sugerida' : 'Para revisar'}: ${l.sug_motivo || ''}${l.sug_diferenca && !zero(l.sug_diferenca) ? ` (diferença de ${moeda(l.sug_diferenca)})` : ''}` : 'Sem par no sistema',
		});
		itemDaLinha.set(l.codigo, { l, item, usado: false });
	}
	// Conciliados no período sem linha do extrato; par provável (mesmo valor, até 3 dias) vira "data trocada"
	for (const m of conciliados) {
		if (ligados.has(Number(m.id))) continue;
		const vm = r2(sinal(m.tipo, m.valor));
		const item = add(m.data_conciliacao, { categoria: 'sem_extrato', efeito: -vm, lancamento: m.id, descricao: m.historico, valor: vm, data_conciliacao: m.data_conciliacao, data_mvto: m.data_mvto, detalhe: `Conciliado em ${dataBr(m.data_conciliacao)} sem linha do extrato ligada` });
		const par = [...itemDaLinha.values()].filter((x) => !x.usado && x.l.tipo === m.tipo && zero(Number(x.l.valor) - Number(m.valor)) && Math.abs(entre(x.l.data, m.data_conciliacao)) <= DIAS_SUGERIDA)
			.sort((x, y) => Math.abs(entre(x.l.data, m.data_conciliacao)) - Math.abs(entre(y.l.data, m.data_conciliacao)))[0];
		if (!par) continue;
		par.usado = true;
		if (par.l.data !== m.data_conciliacao) {
			item.categoria = 'data';
			item.linha = par.l.codigo;
			item.data_linha = par.l.data;
			item.detalhe = `Provável par: linha ${par.l.codigo} do banco em ${dataBr(par.l.data)}, ainda pendente. Concilie a linha com este lançamento`;
			if (par.item) { par.item.categoria = 'data'; par.item.lancamento = m.id; par.item.detalhe = `Provável par: lançamento ${m.id} conciliado em ${dataBr(m.data_conciliacao)} sem a linha`; }
		} else {
			item.linha = par.l.codigo;
			item.detalhe += ` · provável par: linha ${par.l.codigo} do mesmo dia, pendente`;
			if (par.item) par.item.detalhe += ` · provável par: lançamento ${m.id} já conciliado`;
		}
	}
	// No sistema e não no banco: só nos dias com extrato
	for (const m of abertos) {
		if (!coberto(m.data_mvto)) continue;
		const temLinha = linhas.some((l) => l.tipo === m.tipo && zero(Number(l.valor) - Number(m.valor)) && Math.abs(entre(l.data, m.data_mvto)) <= DIAS_SUGERIDA);
		if (temLinha) continue;
		add(m.data_mvto, { categoria: 'so_sistema', efeito: 0, lancamento: m.id, descricao: m.historico, valor: r2(sinal(m.tipo, m.valor)), data_mvto: m.data_mvto, detalhe: 'Sem linha do mesmo valor no extrato em até 3 dias' });
	}
	return causas;
}

/** Linhas por dia de [ini, fim], com os saldos, a diferença, a mudança, as causas e as pendências por categoria. */
function montarDias({ ini, fim, banco, movimento = new Map(), conc, lanc, causas = new Map(), comparar = 'conciliado' }) {
	const dias = [];
	let c = r2(conc.base);
	let la = r2(lanc.base);
	let anterior = null;
	const vazio = { entradas: 0, saidas: 0 };
	for (let d = somaDias(ini, -1); d <= fim; d = somaDias(d, 1)) {
		const mc = conc.dias.get(d) || vazio;
		const ml = lanc.dias.get(d) || vazio;
		const mb = movimento.get(d) || vazio;
		c = r2(c + Number(mc.entradas) - Number(mc.saidas));
		la = r2(la + Number(ml.entradas) - Number(ml.saidas));
		const bk = banco.get(d) || { saldo: null, selo: 'sem_dado', ponto: null, coberto: false, incompleto: null };
		const difC = bk.saldo === null ? null : r2(bk.saldo - c);
		const difL = bk.saldo === null ? null : r2(bk.saldo - la);
		const dia = {
			data: d, banco_entradas: r2(mb.entradas), banco_saidas: r2(mb.saidas), banco_saldo: bk.saldo, selo: bk.selo, ponto: bk.ponto, coberto: bk.coberto,
			conc_entradas: r2(mc.entradas), conc_saidas: r2(mc.saidas), conc_saldo: c, lanc_entradas: r2(ml.entradas), lanc_saidas: r2(ml.saidas), lanc_saldo: la,
			a_conciliar: r2(la - c), diferenca_conciliado: difC, diferenca_lancado: difL, diferenca: comparar === 'lancado' ? difL : difC,
		};
		dia.mudanca = dia.diferenca === null || !anterior || anterior.diferenca === null ? null : r2(dia.diferenca - anterior.diferenca);
		if (d >= ini) {
			const lista = (causas.get(d) || []).slice();
			const mudC = difC === null || !anterior || anterior.diferenca_conciliado === null ? null : r2(difC - anterior.diferenca_conciliado);
			const explicado = r2(lista.reduce((s, x) => s + (Number(x.efeito) || 0), 0));
			const naoExplicado = mudC === null ? null : r2(mudC - explicado);
			if (!bk.coberto && bk.saldo !== null) {
				lista.push({ categoria: 'incompleto', efeito: 0, valor: null, descricao: 'Sem extrato neste dia', detalhe: 'Nenhum extrato importado (OFX ou Open Finance) cobre este dia: as entradas e saídas do banco ficam zeradas e o saldo é estimado. Importe o OFX ou sincronize.' });
			}
			if (bk.incompleto) {
				const i = bk.incompleto;
				lista.push({ categoria: 'incompleto', efeito: 0, valor: i.valor, descricao: 'Saldos informados que não fecham', detalhe: `O saldo ${TIPOS[i.de.tipo]} do fim de ${dataBr(i.de.dia)} (${ORIGENS[i.de.origem]}, ${moeda(i.de.valor)}) mais as transações do extrato não chega ao de ${dataBr(i.ate.dia)} (${ORIGENS[i.ate.origem]}, ${moeda(i.ate.valor)}): diferença de ${moeda(i.valor)} — falta transação no extrato (ou há transação repetida) entre essas datas${i.de.tipo === 'D' ? ', ou o valor bloqueado mudou (saldo disponível)' : ''}.` });
			}
			if (naoExplicado !== null && !zero(naoExplicado)) {
				lista.push({ categoria: 'incompleto', efeito: naoExplicado, valor: naoExplicado, descricao: 'Mudança não explicada', detalhe: 'Parte da mudança da diferença não vem das linhas e lançamentos do dia: o saldo do banco deste dia foi refeito a partir de outro saldo informado (extrato incompleto ou saldo informado diferente).' });
			}
			if (d === ini && anterior && anterior.diferenca_conciliado !== null && !zero(anterior.diferenca_conciliado)) {
				lista.push({ categoria: 'anterior', efeito: 0, valor: anterior.diferenca_conciliado, descricao: 'Diferença que já vinha de antes', detalhe: `Em ${dataBr(anterior.data)} a diferença já era de ${moeda(anterior.diferenca_conciliado)}: aumente o período ou confira o saldo informado.` });
			}
			lista.sort((x, y) => CATEGORIAS[x.categoria].ordem - CATEGORIAS[y.categoria].ordem);
			const pendencias = {};
			lista.forEach((x) => { pendencias[x.categoria] = (pendencias[x.categoria] || 0) + 1; });
			Object.assign(dia, {
				mudanca_conciliado: mudC, explicado, nao_explicado: naoExplicado, causas: lista, pendencias,
				anterior: { banco_saldo: anterior ? anterior.banco_saldo : null, conc_saldo: anterior ? anterior.conc_saldo : null, lanc_saldo: anterior ? anterior.lanc_saldo : null, diferenca: anterior ? anterior.diferenca : null, diferenca_conciliado: anterior ? anterior.diferenca_conciliado : null },
			});
			dias.push(dia);
		}
		anterior = dia;
	}
	return dias;
}

/** Dias cobertos por extrato: intervalos [inicio, fim] + dias com linha. */
function coberturaDe(intervalos, diasComLinha = []) {
	const lista = intervalos.filter((x) => x && x[0] && x[1] && x[0] <= x[1]);
	const dias = new Set(diasComLinha);
	return (d) => dias.has(d) || lista.some(([a, c]) => d >= a && d <= c);
}

// ---------------------------------------------------------------------------------------------------------------
// Banco
// ---------------------------------------------------------------------------------------------------------------

const CONTA_LINHA = "(l.CT_MOVTO_ID = :conta OR (l.CT_MOVTO_ID IS NULL AND tb.CT_MOVTO_ID = :conta))";
const DE_LINHAS = () => `FROM ${b.PUB()}.cad_extratobanco_linhas l LEFT JOIN ${b.PUB()}.cad_extratobanco_tabela tb ON tb.CODIGO = l.CAD_EXTRATOBANCO_ID`;

const CAMPOS_PONTO = () => `s.CODIGO AS codigo, s.CT_MOVTO_ID AS conta, DATE_FORMAT(s.DATA, '%Y-%m-%d') AS data, DATE_FORMAT(s.MOMENTO, '%Y-%m-%d %H:%i:%s') AS momento,
	s.TIPO AS tipo, s.ORIGEM AS origem, s.SALDO AS saldo, s.MOVIMENTO_DIA AS movimento_dia, DATE_FORMAT(s.PROXIMA_ATUALIZACAO, '%Y-%m-%d %H:%i:%s') AS proxima,
	s.EXTRATO_ID AS extrato, s.USUARIO_ID AS usuario, (SELECT TRIM(v.APELIDO) FROM ${b.PUB()}.cad_vend v WHERE v.CODIGO = s.USUARIO_ID) AS usuario_nome,
	s.OBSERVACAO AS observacao, DATE_FORMAT(s.CRIADO_EM, '%Y-%m-%d %H:%i:%s') AS criado_em`;

const paraTela = (p) => (p ? {
	...p, saldo: r2(p.saldo), movimento_dia: p.movimento_dia === null || p.movimento_dia === undefined ? null : r2(p.movimento_dia),
	origem_nome: ORIGENS[p.origem] || p.origem, tipo_nome: TIPOS[p.tipo] || p.tipo, pode_excluir: p.origem === 'M',
} : null);

async function lerPontos(conta, t = null) {
	return (await b.consultar(`SELECT ${CAMPOS_PONTO()} FROM ${b.PUB()}.cad_extratobanco_saldo s WHERE s.CT_MOVTO_ID = :conta ORDER BY s.DATA, s.MOMENTO, s.CODIGO`, { conta }, t)).map(paraTela);
}

async function lerPonto(codigo, t = null) {
	const [p] = await b.consultar(`SELECT ${CAMPOS_PONTO()} FROM ${b.PUB()}.cad_extratobanco_saldo s WHERE s.CODIGO = :c`, { c: Number(codigo) || 0 }, t);
	return paraTela(p);
}

async function ultimoOpenFinance(conta, t = null) {
	const [p] = await b.consultar(`SELECT ${CAMPOS_PONTO()} FROM ${b.PUB()}.cad_extratobanco_saldo s WHERE s.CT_MOVTO_ID = :conta AND s.ORIGEM = 'F'
		ORDER BY s.MOMENTO DESC, s.CODIGO DESC LIMIT 1`, { conta }, t);
	return paraTela(p);
}

/** Entradas menos saídas lançadas no banco no dia (sem as pendentes). */
async function movimentoDoDia(t, conta, dia) {
	const [r] = await b.consultar(`SELECT IFNULL(SUM(CASE WHEN l.TIPO = 'C' THEN ABS(l.VALOR) ELSE -ABS(l.VALOR) END), 0) AS v ${DE_LINHAS()}
		WHERE ${CONTA_LINHA} AND l.DATA = :dia AND l.TIPO IN ('C', 'D') AND IFNULL(l.SITUACAO_BANCO, '') <> 'P'`, { conta, dia }, t);
	return r2(r && r.v);
}

/** Saldo do OFX (contábil ou disponível), sem repetir a mesma leitura. Devolve o código ou 0. */
async function registrarOfx(t, { conta, saldo, tipo = 'C', extrato = null, usuario = null }) {
	if (!saldo || !Number.isFinite(Number(saldo.valor)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(saldo.data || ''))) return 0;
	const [ja] = await b.consultar(`SELECT CODIGO AS codigo FROM ${b.PUB()}.cad_extratobanco_saldo WHERE CT_MOVTO_ID = :conta AND DATA = :data AND TIPO = :tipo AND ORIGEM = 'O'
		AND MOMENTO IS NULL AND ABS(SALDO - :valor) < 0.005 LIMIT 1`, { conta, data: saldo.data, tipo, valor: r2(saldo.valor) }, t);
	if (ja) return 0;
	return b.inserir(`INSERT INTO ${b.PUB()}.cad_extratobanco_saldo (CT_MOVTO_ID, DATA, MOMENTO, TIPO, ORIGEM, SALDO, EXTRATO_ID, USUARIO_ID, CRIADO_EM)
		VALUES (:conta, :data, NULL, :tipo, 'O', :valor, :extrato, :usuario, :criado)`, { conta, data: saldo.data, tipo, valor: r2(saldo.valor), extrato: Number(extrato) || null, usuario: Number(usuario) || null, criado: criadoEm() }, t);
}

/** Saldo disponível lido no Open Finance (momento = hora local do banco), com o movimento do dia já no extrato. */
async function registrarOpenFinance(t, { conta, saldo, momento, proxima = null, usuario = null }) {
	const data = String(momento).slice(0, 10);
	const movimento = await movimentoDoDia(t, conta, data);
	await b.executar(`INSERT IGNORE INTO ${b.PUB()}.cad_extratobanco_saldo (CT_MOVTO_ID, DATA, MOMENTO, TIPO, ORIGEM, SALDO, MOVIMENTO_DIA, PROXIMA_ATUALIZACAO, USUARIO_ID, CRIADO_EM)
		VALUES (:conta, :data, :momento, 'D', 'F', :saldo, :movimento, :proxima, :usuario, :criado)`, { conta, data, momento, saldo: r2(saldo), movimento, proxima: proxima || null, usuario: Number(usuario) || null, criado: criadoEm() }, t);
	const [p] = await b.consultar(`SELECT ${CAMPOS_PONTO()} FROM ${b.PUB()}.cad_extratobanco_saldo s WHERE s.CT_MOVTO_ID = :conta AND s.DATA = :data AND s.TIPO = 'D' AND s.ORIGEM = 'F' AND s.MOMENTO = :momento LIMIT 1`, { conta, data, momento }, t);
	return paraTela(p);
}

/** Saldo informado à mão: um por conta, dia e tipo (informar de novo altera). Devolve { codigo, antes, depois }. */
async function informar(t, { conta, data, tipo = 'C', saldo, observacao = '', usuario = null }) {
	const [ja] = await b.consultar(`SELECT CODIGO AS codigo FROM ${b.PUB()}.cad_extratobanco_saldo WHERE CT_MOVTO_ID = :conta AND DATA = :data AND TIPO = :tipo AND ORIGEM = 'M' ORDER BY CODIGO LIMIT 1 FOR UPDATE`, { conta, data, tipo }, t);
	const antes = ja ? await lerPonto(ja.codigo, t) : null;
	let codigo = ja ? ja.codigo : 0;
	const obs = String(observacao || '').trim().slice(0, 200) || null;
	if (ja) {
		await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_saldo SET SALDO = :saldo, OBSERVACAO = :obs, USUARIO_ID = :usuario, CRIADO_EM = :criado WHERE CODIGO = :codigo`, { saldo: r2(saldo), obs, usuario: Number(usuario) || null, codigo, criado: criadoEm() }, t);
	} else {
		codigo = await b.inserir(`INSERT INTO ${b.PUB()}.cad_extratobanco_saldo (CT_MOVTO_ID, DATA, MOMENTO, TIPO, ORIGEM, SALDO, USUARIO_ID, OBSERVACAO, CRIADO_EM)
			VALUES (:conta, :data, NULL, :tipo, 'M', :saldo, :usuario, :obs, :criado)`, { conta, data, tipo, saldo: r2(saldo), usuario: Number(usuario) || null, obs, criado: criadoEm() }, t);
	}
	return { codigo, antes, depois: await lerPonto(codigo, t) };
}

async function excluir(t, codigo) {
	return b.executar(`DELETE FROM ${b.PUB()}.cad_extratobanco_saldo WHERE CODIGO = :c AND ORIGEM = 'M'`, { c: Number(codigo) || 0 }, t);
}

/** Tudo o que o cálculo de [ini, fim] precisa, lido do banco. */
async function carregar(conta, ini, fim) {
	const c = conta.codigo;
	const primeiro = somaDias(ini, -1);
	const todos = await lerPontos(c);
	const { pontos: normalizados, conflitos } = normalizarPontos(todos);
	// Pontos de partida: os de um ano antes até um ano depois do período, mais o mais próximo de cada lado
	const de = somaDias(primeiro, -LIMITE_DIAS);
	const ate = somaDias(fim, LIMITE_DIAS);
	const antes = normalizados.filter((p) => p.dia < de).pop();
	const depois = normalizados.find((p) => p.dia > ate);
	const pontos = [...(antes ? [antes] : []), ...normalizados.filter((p) => p.dia >= de && p.dia <= ate), ...(depois ? [depois] : [])];
	const lo = [primeiro, ...pontos.map((p) => p.dia)].sort()[0];
	const hi = [fim, ...pontos.map((p) => p.dia)].sort().pop();
	const linIni = somaDias(ini, -JANELA_VINCULOS);
	const linFim = somaDias(fim, JANELA_VINCULOS);

	const [mov, cab, linhas, concBase, concDias, lancBase, lancDias, conciliados, abertos, gravado] = await Promise.all([
		b.consultar(`SELECT DATE_FORMAT(l.DATA, '%Y-%m-%d') AS dia, SUM(CASE WHEN l.TIPO = 'C' THEN ABS(l.VALOR) ELSE 0 END) AS entradas,
			SUM(CASE WHEN l.TIPO = 'D' THEN ABS(l.VALOR) ELSE 0 END) AS saidas, SUM(IFNULL(l.SITUACAO_BANCO, '') = 'P') AS pendentes, COUNT(*) AS qtd
			${DE_LINHAS()} WHERE ${CONTA_LINHA} AND l.DATA BETWEEN :lo AND :hi AND l.TIPO IN ('C', 'D') GROUP BY l.DATA`, { conta: c, lo, hi }),
		b.consultar(`SELECT DATE_FORMAT(DATA_INICIO, '%Y-%m-%d') AS inicio, DATE_FORMAT(DATA_FINAL, '%Y-%m-%d') AS fim, ORIGEM AS origem
			FROM ${b.PUB()}.cad_extratobanco_tabela WHERE CT_MOVTO_ID = :conta`, { conta: c }),
		b.consultar(`SELECT l.CODIGO AS codigo, l.TIPO AS tipo, DATE_FORMAT(l.DATA, '%Y-%m-%d') AS data, ABS(l.VALOR) AS valor, CONVERT(l.DESCRICAO USING utf8) AS descricao,
			IFNULL(l.CONCILIADO, 'N') AS conciliado, IFNULL(l.IGNORADA, 'N') AS ignorada, l.IGNORADA_MOTIVO AS ignorada_motivo, l.MV_CONTA_ID AS mv,
			l.SUGESTAO_TIPO AS sug_tipo, l.SUGESTAO_NIVEL AS sug_nivel, l.SUGESTAO_DIFERENCA AS sug_diferenca, l.SUGESTAO_MOTIVO AS sug_motivo,
			IFNULL(l.SITUACAO_BANCO, '') AS situacao_banco
			${DE_LINHAS()} WHERE ${CONTA_LINHA} AND l.DATA BETWEEN :ini AND :fim AND l.TIPO IN ('C', 'D') ORDER BY l.DATA, l.CODIGO`, { conta: c, ini: linIni, fim: linFim }),
		b.consultar(`SELECT IFNULL(SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)), 0) AS v FROM ${b.FIN()}.mv_conta
			WHERE CONTA = :conta AND CONCILIADO = 'S' AND DATA_CONCILIACAO > '1900-01-01' AND DATA_CONCILIACAO < :primeiro`, { conta: c, primeiro }),
		b.consultar(`SELECT DATE_FORMAT(DATA_CONCILIACAO, '%Y-%m-%d') AS dia, SUM(IF(CREDITO_DEBITO = 'C', VALOR, 0)) AS entradas, SUM(IF(CREDITO_DEBITO = 'D', VALOR, 0)) AS saidas
			FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta AND CONCILIADO = 'S' AND DATA_CONCILIACAO BETWEEN :primeiro AND :fim GROUP BY DATA_CONCILIACAO`, { conta: c, primeiro, fim }),
		b.consultar(`SELECT IFNULL(SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)), 0) AS v FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta AND DATA_MVTO < :primeiro`, { conta: c, primeiro }),
		b.consultar(`SELECT DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS dia, SUM(IF(CREDITO_DEBITO = 'C', VALOR, 0)) AS entradas, SUM(IF(CREDITO_DEBITO = 'D', VALOR, 0)) AS saidas
			FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta AND DATA_MVTO BETWEEN :primeiro AND :fim GROUP BY DATA_MVTO`, { conta: c, primeiro, fim }),
		b.consultar(`SELECT CODIGO AS id, CONTA AS conta, CREDITO_DEBITO AS tipo, VALOR AS valor, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data_mvto, CONCILIADO AS conciliado,
			DATE_FORMAT(DATA_CONCILIACAO, '%Y-%m-%d') AS data_conciliacao, CONVERT(HISTORICO USING utf8) AS historico
			FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta AND CONCILIADO = 'S' AND DATA_CONCILIACAO BETWEEN :ini AND :fim`, { conta: c, ini, fim }),
		b.consultar(`SELECT CODIGO AS id, CONTA AS conta, CREDITO_DEBITO AS tipo, VALOR AS valor, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data_mvto, CONVERT(HISTORICO USING utf8) AS historico
			FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta AND IFNULL(CONCILIADO, 'N') <> 'S' AND DATA_MVTO BETWEEN :ini AND :fim`, { conta: c, ini, fim }),
		b.consultar(`SELECT C.SALDO_CONCILIADO AS gravado, (SELECT IFNULL(SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)), 0) FROM ${b.FIN()}.mv_conta m
			WHERE m.CONTA = C.CODIGO AND m.CONCILIADO = 'S' AND m.DATA_CONCILIACAO > '1900-01-01') AS soma,
			DATE_FORMAT(C.OPENFINANCE_SINCRONIZADO_ATE, '%Y-%m-%d') AS of_ate FROM ${b.FIN()}.ct_mvto C WHERE C.CODIGO = :conta`, { conta: c }),
	]);
	const idsLigados = [...new Set(linhas.filter((l) => l.conciliado === 'S').flatMap((l) => idsDe(l.mv)))];
	const ligadosLidos = idsLigados.length ? await b.consultar(`SELECT CODIGO AS id, CONTA AS conta, CREDITO_DEBITO AS tipo, VALOR AS valor, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data_mvto,
		CONCILIADO AS conciliado, DATE_FORMAT(DATA_CONCILIACAO, '%Y-%m-%d') AS data_conciliacao, CONVERT(HISTORICO USING utf8) AS historico
		FROM ${b.FIN()}.mv_conta WHERE CODIGO IN (:ids)`, { ids: idsLigados }) : [];
	const mvs = new Map([...ligadosLidos, ...conciliados].map((m) => [Number(m.id), { ...m, id: Number(m.id), valor: r2(m.valor) }]));

	// Cobertura: períodos dos extratos importados e, no Open Finance, do primeiro extrato até a última data sincronizada
	const g = gravado[0] || {};
	const intervalos = cab.map((x) => [x.inicio, x.fim]);
	const inicioOf = cab.filter((x) => x.origem === 'F').map((x) => x.inicio).filter(Boolean).sort()[0];
	if (inicioOf && g.of_ate) intervalos.push([inicioOf, g.of_ate]);
	const coberto = coberturaDe(intervalos, mov.map((x) => x.dia));
	const movimento = new Map(mov.map((x) => [x.dia, { entradas: r2(x.entradas) - 0, saidas: r2(x.saidas) }]));
	// O movimento do saldo do banco não leva as pendentes (a soma acima leva todas): refaz sem elas
	if (mov.some((x) => Number(x.pendentes) > 0)) {
		const semPend = await b.consultar(`SELECT DATE_FORMAT(l.DATA, '%Y-%m-%d') AS dia, SUM(CASE WHEN l.TIPO = 'C' THEN ABS(l.VALOR) ELSE 0 END) AS entradas,
			SUM(CASE WHEN l.TIPO = 'D' THEN ABS(l.VALOR) ELSE 0 END) AS saidas ${DE_LINHAS()}
			WHERE ${CONTA_LINHA} AND l.DATA BETWEEN :lo AND :hi AND l.TIPO IN ('C', 'D') AND IFNULL(l.SITUACAO_BANCO, '') <> 'P' GROUP BY l.DATA`, { conta: c, lo, hi });
		movimento.clear();
		semPend.forEach((x) => movimento.set(x.dia, { entradas: r2(x.entradas), saidas: r2(x.saidas) }));
	}
	return {
		todos, pontos, conflitos, movimento, coberto, linhas: linhas.map((l) => ({ ...l, valor: r2(l.valor) })), mvs,
		conc: { base: r2(concBase[0] && concBase[0].v), dias: new Map(concDias.map((x) => [x.dia, x])) },
		lanc: { base: r2(lancBase[0] && lancBase[0].v), dias: new Map(lancDias.map((x) => [x.dia, x])) },
		conciliados: conciliados.map((m) => ({ ...m, id: Number(m.id), valor: r2(m.valor) })), abertos: abertos.map((m) => ({ ...m, id: Number(m.id), valor: r2(m.valor) })),
		gravado: { saldo_conciliado_gravado: r2(g.gravado), soma_conciliados: r2(g.soma), divergencia: r2(r2(g.gravado) - r2(g.soma)) },
	};
}

/** Erro de pedido (status + mensagem). */
class ErroSaldos extends Error {
	constructor(status, mensagem) { super(mensagem); this.status = status; }
}

/** Período validado: padrão últimos 30 dias, até 366 dias. */
function periodo(q, hoje) {
	const ok = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(ms(v)) ? String(v) : '');
	const fim = ok(q.data_final) || hoje;
	const ini = ok(q.data_inicial) || somaDias(fim, -29);
	if (ini > fim) throw new ErroSaldos(422, 'A data inicial é depois da data final.');
	if (entre(ini, fim) + 1 > LIMITE_DIAS) throw new ErroSaldos(422, 'Escolha um período de até 1 ano (366 dias).');
	return { ini, fim };
}

/**
 * Aba Saldos: dias do período (mais recentes primeiro), resumo e saldos informados.
 * q: { data_inicial, data_final, comparar: conciliado|lancado, so_diferenca: 1, detalhes: 1 (mantém as causas de cada dia) }
 */
async function consultar(conta, q = {}) {
	const { ini, fim } = periodo(q, b.agora().data);
	const comparar = q.comparar === 'lancado' ? 'lancado' : 'conciliado';
	const d = await carregar(conta, ini, fim);
	const banco = reconstruir({ ini, fim, pontos: d.pontos, movimento: d.movimento, coberto: d.coberto });
	const causas = categorizar({ ini, fim, conta: conta.codigo, linhas: d.linhas, mvs: d.mvs, conciliados: d.conciliados, abertos: d.abertos, coberto: d.coberto });
	const todos = montarDias({ ini, fim, banco, movimento: d.movimento, conc: d.conc, lanc: d.lanc, causas, comparar });
	const comDif = todos.filter((x) => x.diferenca !== null && !zero(x.diferenca));
	const ultimoDia = todos[todos.length - 1];
	// Mais recente; na mesma leitura (OFX com os dois), o contábil
	const ultimoPonto = d.todos.filter((p) => p.data <= fim).sort((x, y) => `${x.data}${x.momento || ''}`.localeCompare(`${y.data}${y.momento || ''}`) || (x.tipo === y.tipo ? x.codigo - y.codigo : x.tipo === 'C' ? 1 : -1)).pop() || null;
	let dias = String(q.so_diferenca) === '1' ? comDif : todos;
	dias = dias.slice().reverse();
	if (String(q.detalhes) !== '1') dias = dias.map(({ causas: _c, ...resto }) => resto);
	return {
		periodo: { data_inicial: ini, data_final: fim }, comparar,
		resumo: {
			ultimo_ponto: ultimoPonto, no_fim: ultimoDia ? { data: ultimoDia.data, banco_saldo: ultimoDia.banco_saldo, selo: ultimoDia.selo, conc_saldo: ultimoDia.conc_saldo, lanc_saldo: ultimoDia.lanc_saldo, diferenca: ultimoDia.diferenca } : null,
			dias: todos.length, dias_com_diferenca: comDif.length, dias_sem_extrato: todos.filter((x) => !x.coberto).length,
			dias_estimados: todos.filter((x) => x.selo === 'estimado').length, conflitos: d.conflitos.length, ...d.gravado,
		},
		pontos: d.todos.filter((p) => p.data >= somaDias(ini, -1) && p.data <= somaDias(fim, 1)).reverse(),
		data: dias,
	};
}

/** Prévia de um dia: a conta do banco e do sistema e as causas agrupadas por categoria. */
async function dia(conta, data, q = {}) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) throw new ErroSaldos(422, 'Informe o dia.');
	const r = await consultar(conta, { data_inicial: data, data_final: data, comparar: q.comparar, detalhes: 1 });
	const x = r.data[0];
	// Na prévia de um dia, o que vinha de antes já aparece no indicador "vinha de": a categoria "anterior" sai
	const grupos = Object.entries(CATEGORIAS).filter(([chave]) => chave !== 'anterior').map(([chave, cat]) => {
		const itens = x.causas.filter((c) => c.categoria === chave);
		return itens.length ? { categoria: chave, ...cat, quantidade: itens.length, efeito: r2(itens.reduce((s, i) => s + (Number(i.efeito) || 0), 0)), itens } : null;
	}).filter(Boolean);
	const { causas: _c, ...resto } = x;
	return { ...resto, grupos, pontos: r.pontos.filter((p) => p.data === data || (p.origem === 'F' && p.data === somaDias(data, 1))), comparar: r.comparar };
}

module.exports = {
	CATEGORIAS, ORIGENS, TIPOS, LIMITE_DIAS, ErroSaldos,
	normalizarPontos, reconstruir, categorizar, montarDias, coberturaDe, somaDias, periodo,
	lerPontos, lerPonto, ultimoOpenFinance, movimentoDoDia, registrarOfx, registrarOpenFinance, informar, excluir, consultar, dia,
};
