/*
 * DRE Gerencial: regras puras (sem banco) — leitura dos filtros, períodos, validação dos blocos do modelo e cálculo
 * das linhas. Usado por services/financeiro/dre.js (apuração e exportação) e pelos testes.
 *
 * O front (public/dist/js/financial/dre/calculo.js no SAX Web) repete calcularPeriodo() para recalcular na hora as
 * linhas quando o usuário digita uma variável; mantenha os dois iguais.
 */

class ErroDre extends Error {
	/** tipo: 'invalido' (422) | 'nao_encontrado' (404) | 'proibido' (403) */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const TIPOS_BLOCO = { contas: 'Contas', variavel: 'Variável', formula: 'Fórmula', misto: 'Misto' };

/** O bloco usa esta parte ("contas", "variavel" ou "formula")? O bloco misto pode juntar as três. */
const usaParte = (bloco, parte) => !!bloco && (bloco.tipo === parte || bloco.tipo === 'misto');

const temLista = (v) => Array.isArray(v) && v.length > 0;

/**
 * Tipo a gravar: o bloco enviado como "misto" com uma só parte preenchida fica com o tipo dela, para o cálculo e os
 * contadores serem os mesmos de sempre.
 */
function tipoDoBloco(b) {
	const tipo = (b && b.tipo) || 'contas';
	if (tipo !== 'misto') return tipo;
	const partes = [temLista(b.contas) && 'contas', (temLista(b.variaveis) || parseInt(b.variavel_id, 10) > 0) && 'variavel', temLista(b.formula) && 'formula'].filter(Boolean);
	return partes.length === 1 ? partes[0] : 'misto';
}
const REGIMES = { competencia: 'Competência', pagamento: 'Pagamento (caixa)', vencimento: 'Vencimento' };
const SITUACOES = { todos: 'Todos os títulos', pagos: 'Só os pagos/recebidos', abertos: 'Só os em aberto' };
const CUSTOS = { medio: 'Custo médio', ultimo: 'Último custo' };
const MAX_MESES = 24;

const listaDeInteiros = (valor) => {
	if (valor === undefined || valor === null || valor === '') return [];
	const partes = Array.isArray(valor) ? valor : String(valor).split(',');
	return [...new Set(partes.map((c) => parseInt(String(c).trim(), 10)).filter((c) => Number.isInteger(c)))];
};

/** 'AAAA-MM' válido ou null. */
function anoMes(valor) {
	const m = /^(\d{4})-(\d{2})$/.exec(String(valor || '').trim());
	if (!m) return null;
	const mes = Number(m[2]);
	return mes >= 1 && mes <= 12 ? `${m[1]}-${m[2]}` : null;
}

/** Meses de 'de' até 'ate' (inclusive), no formato AAAA-MM. */
function mesesEntre(de, ate) {
	const lista = [];
	let [a, m] = de.split('-').map(Number);
	const [af, mf] = ate.split('-').map(Number);
	while (a < af || (a === af && m <= mf)) {
		lista.push(`${a}-${String(m).padStart(2, '0')}`);
		m += 1;
		if (m > 12) { m = 1; a += 1; }
	}
	return lista;
}

const ultimoDia = (periodo) => {
	const [a, m] = periodo.split('-').map(Number);
	return `${periodo}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** 'AAAA-MM' -> 'MM/AAAA' (formato da competência dos títulos). */
const competenciaDoTitulo = (periodo) => `${periodo.slice(5, 7)}/${periodo.slice(0, 4)}`;

/** Transações escolhidas no formato "filial:codigo". */
function lerTransacoes(valor) {
	if (valor === undefined || valor === null || valor === '') return null; // padrão: as de venda/saída ativas
	const partes = Array.isArray(valor) ? valor : String(valor).split(',');
	const lista = [];
	partes.forEach((p) => {
		const m = /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(String(p));
		if (m) lista.push({ filial: Number(m[1]), codigo: Number(m[2]) });
	});
	return lista;
}

/**
 * Filtros da apuração lidos da querystring. Aceita o formato antigo (mes + ano) para um mês só.
 * Lança ErroDre('invalido') com a explicação quando algo não serve.
 */
function lerFiltros(q, { regimePadrao = 'competencia' } = {}) {
	q = q || {};
	let de = anoMes(q.de);
	let ate = anoMes(q.ate);
	if (!de && q.mes && q.ano) {
		const mes = parseInt(q.mes, 10);
		if (/^\d{4}$/.test(String(q.ano)) && mes >= 1 && mes <= 12) de = `${q.ano}-${String(mes).padStart(2, '0')}`;
	}
	if (!ate) ate = de;
	if (!de) throw new ErroDre('invalido', 'Informe o período (mês inicial e final).');
	if (de > ate) [de, ate] = [ate, de];
	const periodos = mesesEntre(de, ate);
	if (periodos.length > MAX_MESES) throw new ErroDre('invalido', `Escolha um período de até ${MAX_MESES} meses.`);

	// Formato antigo: competencia_pagamento=S era o regime de caixa
	let regime = String(q.regime || (q.competencia_pagamento === 'S' ? 'pagamento' : regimePadrao) || 'competencia');
	if (!REGIMES[regime]) throw new ErroDre('invalido', 'Regime inválido: use competência, pagamento ou vencimento.');
	let situacao = String(q.situacao || 'todos');
	if (!SITUACOES[situacao]) throw new ErroDre('invalido', 'Situação inválida: use todos, pagos ou abertos.');
	// No regime de caixa só entram os títulos pagos (o valor é o pago)
	if (regime === 'pagamento') situacao = 'pagos';

	// Empresas e projetos: um código ou uma lista separada por vírgula (filtros padrão do modelo, vários na tela)
	const empresas = listaDeInteiros(q.filial).filter((c) => c > 0);
	const projetos = listaDeInteiros(q.projeto).filter((c) => c > 0);
	const custo = String(q.custo || 'medio');
	if (!CUSTOS[custo]) throw new ErroDre('invalido', 'Custo do CMV inválido: use médio ou último.');

	return {
		de,
		ate,
		periodos,
		regime,
		situacao,
		// filial: a empresa quando só uma foi escolhida (chave dos valores digitados); com várias ou nenhuma, null
		filial: empresas.length === 1 ? empresas[0] : null,
		empresas,
		projeto: projetos.length === 1 ? projetos[0] : null,
		projetos,
		centrosCusto: listaDeInteiros(q.centro_custo),
		transacoes: lerTransacoes(q.transacoes),
		custo,
		descontarDevolucoes: q.descontar_devolucoes !== 'N',
		// Contas do plano com saldo zero no período: ocultas por padrão (exibir_zeradas=S mostra todas)
		exibirZeradas: q.exibir_zeradas === 'S',
	};
}

const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Confere os blocos enviados para gravar; devolve a lista de problemas (vazia se tudo certo).
 * Fórmula só usa blocos anteriores, sem citar a si mesma nem repetir o mesmo bloco.
 */
function validarBlocos(blocos) {
	const problemas = [];
	if (blocos === undefined) return problemas;
	if (!Array.isArray(blocos)) return ['A estrutura do DRE veio em formato inválido.'];
	const ordens = new Set();
	blocos.forEach((b, i) => {
		b = b || {};
		const ordem = parseInt(b.ordem, 10) || (i + 1);
		const rotulo = `Bloco ${ordem}${b.nome ? ` (${String(b.nome).trim()})` : ''}`;
		if (ordens.has(ordem)) problemas.push(`Há mais de um bloco na posição ${ordem}.`);
		ordens.add(ordem);
		if (!String(b.nome || '').trim()) problemas.push(`Bloco ${ordem}: informe o nome.`);
		const tipo = tipoDoBloco(b);
		if (!TIPOS_BLOCO[tipo]) {
			problemas.push(`${rotulo}: tipo inválido.`);
			return;
		}
		const misto = tipo === 'misto';
		const temVariaveis = temLista(b.variaveis) || parseInt(b.variavel_id, 10) > 0;
		if (misto && !temLista(b.contas) && !temVariaveis && !temLista(b.formula)) problemas.push(`${rotulo}: escolha ao menos uma conta, uma variável ou um bloco da fórmula.`);
		if (tipo === 'contas' && (!Array.isArray(b.contas) || !b.contas.length)) problemas.push(`${rotulo}: escolha ao menos uma conta do plano financeiro.`);
		if (tipo === 'variavel' || (misto && temVariaveis)) {
			const lista = Array.isArray(b.variaveis) && b.variaveis.length ? b.variaveis : [b];
			const ids = lista.map((v) => parseInt(v && v.variavel_id, 10));
			if (ids.some((id) => !(id > 0))) problemas.push(`${rotulo}: selecione uma variável cadastrada${ids.length > 1 ? ' em cada linha' : ''}.`);
			if (new Set(ids.filter((id) => id > 0)).size < ids.filter((id) => id > 0).length) problemas.push(`${rotulo}: a mesma variável aparece mais de uma vez no bloco.`);
			if (lista.some((v) => v && v !== b && v.operador && !['+', '-'].includes(v.operador))) problemas.push(`${rotulo}: operação inválida na variável (use + ou -).`);
		}
		if (tipo === 'formula' || (misto && temLista(b.formula))) {
			const refs = Array.isArray(b.formula) ? b.formula : [];
			if (!refs.length) problemas.push(`${rotulo}: a fórmula precisa de ao menos um bloco.`);
			const vistos = new Set();
			refs.forEach((f) => {
				const ref = parseInt(f && f.bloco_ordem, 10);
				if (!ref || ref < 1) problemas.push(`${rotulo}: a fórmula usa um bloco que não existe.`);
				else if (ref === ordem) problemas.push(`${rotulo}: a fórmula não pode usar o próprio bloco.`);
				else if (ref > ordem) problemas.push(`${rotulo}: a fórmula só pode usar blocos anteriores (usa o bloco ${ref}).`);
				else if (vistos.has(ref)) problemas.push(`${rotulo}: o bloco ${ref} aparece mais de uma vez na fórmula.`);
				if (ref) vistos.add(ref);
				if (f && f.operador && !['+', '-'].includes(f.operador)) problemas.push(`${rotulo}: operador inválido na fórmula.`);
			});
		}
	});
	const total = blocos.length;
	[...ordens].forEach((o) => { if (o > total) problemas.push(`As posições dos blocos devem ir de 1 a ${total}.`); });
	return [...new Set(problemas)];
}

/** Quanto um bloco citado na fórmula acrescenta: "+" soma o valor dele, "-" abate (ver calcularPeriodo). */
function valorDaReferencia(bloco, ref, valores, porOrdem) {
	const r = Number(ref.bloco_ordem);
	if (!(r < Number(bloco.ordem))) return 0; // só blocos anteriores (o modelo já é validado ao gravar)
	const v = valores[r] || 0;
	if (ref.operador !== '-') return v;
	const origem = porOrdem.get(r);
	const resultado = usaParte(origem, 'formula') && (origem.tipo === 'formula' || temLista(origem.formula));
	return resultado ? -v : -Math.abs(v);
}

/**
 * Valor final de cada bloco num período. `brutos`: ordem -> valor bruto (contas: receitas − despesas das contas;
 * variável: soma das variáveis do bloco, cada uma somando ou subtraindo). Sinal "-" deixa o bloco sempre negativo (−|valor|); "+" mantém o valor.
 * Na fórmula, "+" soma o valor do bloco e "-" abate: −|valor| de contas/variável e −valor de outro bloco com fórmula
 * (um resultado já com sinal). Bloco misto: contas + variáveis (o bruto) + fórmula, e o sinal vale sobre esse total; o
 * bloco só de fórmula não usa o sinal.
 */
function calcularPeriodo(blocos, brutos) {
	const valores = {};
	const porOrdem = new Map(blocos.map((b) => [Number(b.ordem), b]));
	const somaDaFormula = (b) => (b.formula || []).reduce((soma, ref) => soma + valorDaReferencia(b, ref, valores, porOrdem), 0);
	blocos.forEach((b) => {
		let valor = 0;
		if (b.tipo === 'formula') {
			valor = somaDaFormula(b);
		} else {
			const v = (Number(brutos[b.ordem]) || 0) + (b.tipo === 'misto' ? somaDaFormula(b) : 0);
			valor = b.sinal === '-' ? -Math.abs(v) : v;
		}
		valores[b.ordem] = Math.round(valor * 100) / 100;
	});
	return valores;
}

/** Bloco base do percentual: o marcado no modelo; sem marcação, o primeiro chamado "Receita líquida"; senão o primeiro. */
function blocoBase(blocos) {
	const marcado = blocos.find((b) => b.base_percentual === true || b.base_percentual === 'S');
	if (marcado) return marcado.ordem;
	const pelaPalavra = blocos.find((b) => /receita\s+liquida/.test(normalizar(b.nome)));
	if (pelaPalavra) return pelaPalavra.ordem;
	return blocos.length ? blocos[0].ordem : null;
}

const percentual = (valor, base) => (base ? Math.round((valor / base) * 10000) / 100 : null);

/**
 * Monta as linhas do DRE: valores por período, acumulado e % sobre o bloco base (receita líquida).
 * brutosPorPeriodo: periodo -> (ordem -> valor bruto).
 */
function montarLinhas(blocos, periodos, brutosPorPeriodo) {
	const porPeriodo = {};
	periodos.forEach((p) => { porPeriodo[p] = calcularPeriodo(blocos, brutosPorPeriodo[p] || {}); });
	const base = blocoBase(blocos);
	const totalBase = base === null ? 0 : periodos.reduce((s, p) => s + (porPeriodo[p][base] || 0), 0);
	return {
		base,
		linhas: blocos.map((b) => {
			const valores = {};
			const percentuais = {};
			let acumulado = 0;
			periodos.forEach((p) => {
				valores[p] = porPeriodo[p][b.ordem] || 0;
				percentuais[p] = percentual(valores[p], base === null ? 0 : porPeriodo[p][base]);
				acumulado += valores[p];
			});
			acumulado = Math.round(acumulado * 100) / 100;
			const brutos = {};
			periodos.forEach((p) => { brutos[p] = Number((brutosPorPeriodo[p] || {})[b.ordem]) || 0; });
			return { ...b, valores, brutos, percentuais, acumulado, percentual_acumulado: percentual(acumulado, totalBase) };
		}),
	};
}

/**
 * Composição de um bloco misto, com o sinal do bloco já aplicado: a soma das partes é o valor da linha.
 *   linhas: resultado de montarLinhas; contasBrutas: período -> receitas − despesas das contas do bloco.
 * Devolve { contas, variaveis, formula, totais, referencias }: valores por período de cada parte, o total antes do sinal
 * e a contribuição de cada bloco da fórmula.
 */
function comporMisto(linha, linhas, periodos, contasBrutas) {
	const arred = (v) => Math.round(v * 100) / 100 || 0; // sem -0
	const porOrdem = new Map(linhas.map((l) => [Number(l.ordem), l]));
	const partes = { contas: {}, variaveis: {}, formula: {}, totais: {} };
	const referencias = (linha.formula || []).map((ref) => ({
		ordem: Number(ref.bloco_ordem), nome: (porOrdem.get(Number(ref.bloco_ordem)) || {}).nome || '', operador: ref.operador, valores: {},
	}));
	periodos.forEach((p) => {
		const valores = Object.fromEntries(linhas.map((l) => [l.ordem, l.valores[p]]));
		const refs = (linha.formula || []).map((ref) => valorDaReferencia(linha, ref, valores, porOrdem));
		const contas = Number(contasBrutas[p]) || 0;
		const variaveis = (Number(linha.brutos[p]) || 0) - contas;
		const formula = refs.reduce((s, v) => s + v, 0);
		const total = arred(contas + variaveis + formula);
		const fator = linha.sinal === '-' && total > 0 ? -1 : 1;
		partes.contas[p] = arred(contas * fator);
		partes.variaveis[p] = arred(variaveis * fator);
		partes.formula[p] = arred(formula * fator);
		partes.totais[p] = total;
		refs.forEach((v, i) => { referencias[i].valores[p] = arred(v * fator); });
	});
	return { ...partes, referencias };
}

/**
 * Contas "raiz" de um bloco (sem as que já estão dentro de outra escolhida) e todos os planos que somam nelas:
 * a própria conta e as subcontas (código contábil começando com "<código>."). Evita contar duas vezes.
 */
function planosDoBloco(contasDoBloco, planos) {
	const porCodigo = new Map(planos.map((p) => [Number(p.CODIGO), p]));
	const codigos = contasDoBloco.map((c) => porCodigo.get(Number(c))).filter(Boolean).map((p) => String(p.COD_CONTABIL || ''));
	const raizes = codigos.filter((c) => c && !codigos.some((o) => o !== c && c.startsWith(o + '.')));
	return planos
		.filter((p) => {
			const cod = String(p.COD_CONTABIL || '');
			return raizes.some((r) => cod === r || cod.startsWith(r + '.'));
		})
		.map((p) => Number(p.CODIGO));
}

/**
 * Árvore das contas de um bloco de contas, para a tela mostrar o que compõe a linha. Cada nó traz o valor da conta
 * somado ao das subcontas (por período e acumulado). O sinal segue o do bloco: num bloco "-" com saldo positivo no
 * mês, as contas aparecem com o sinal trocado, para que a soma das contas raiz seja igual ao valor do bloco.
 * Contas sem valor no período ficam de fora, inclusive as escolhidas no modelo (filtro "Contas zeradas" do DRE,
 * padrão ocultar desde 26/11/2026); com exibirZeradas aparecem todas as contas do bloco, mesmo zeradas.
 *   saldos: Map periodo -> Map plano -> saldo (receitas − despesas); brutos: periodo -> bruto do bloco.
 */
function arvoreDoBloco(bloco, planos, saldos, periodos, brutos = {}, { exibirZeradas = false } = {}) {
	const ids = new Set(planosDoBloco(bloco.contas || [], planos));
	const escolhidas = new Set((bloco.contas || []).map(Number));
	const nos = planos.filter((p) => ids.has(Number(p.CODIGO))).map((p) => ({
		codigo: Number(p.CODIGO), cod_contabil: String(p.COD_CONTABIL || ''), nome: p.NOME, ativo: p.ATIVO,
		escolhida: escolhidas.has(Number(p.CODIGO)), filhos: [], valores: {},
	}));
	// Pai: a conta do bloco com o maior código que é prefixo do código desta ("1.01" é pai de "1.01.003")
	const raizes = [];
	nos.forEach((n) => {
		let pai = null;
		nos.forEach((o) => {
			if (o !== n && o.cod_contabil && n.cod_contabil.startsWith(o.cod_contabil + '.') && (!pai || o.cod_contabil.length > pai.cod_contabil.length)) pai = o;
		});
		(pai ? pai.filhos : raizes).push(n);
	});
	const fator = (p) => (bloco.sinal === '-' && (Number(brutos[p]) || 0) > 0 ? -1 : 1);
	const arred = (v) => Math.round(v * 100) / 100;
	const somar = (n) => {
		n.filhos.forEach(somar);
		periodos.forEach((p) => {
			const proprio = ((saldos.get(p) || new Map()).get(n.codigo) || 0) * fator(p);
			n.valores[p] = arred(proprio + n.filhos.reduce((s, f) => s + f.valores[p], 0));
		});
		n.acumulado = arred(periodos.reduce((s, p) => s + n.valores[p], 0));
		// Sem "exibir zeradas": sai a conta sem valor em nenhum mês (e sem subconta com valor), mesmo a escolhida no bloco
		if (!exibirZeradas) n.filhos = n.filhos.filter(temValor);
		return n;
	};
	const temValor = (n) => n.filhos.length > 0 || periodos.some((p) => n.valores[p] !== 0);
	const arvore = raizes.map(somar);
	return (exibirZeradas ? arvore : arvore.filter(temValor)).map(({ escolhida, ...n }) => limpar(n));
}

const limpar = (n) => ({ ...n, filhos: n.filhos.map(({ escolhida, ...f }) => limpar(f)) });

module.exports = {
	ErroDre, TIPOS_BLOCO, REGIMES, SITUACOES, CUSTOS, MAX_MESES,
	anoMes, mesesEntre, ultimoDia, competenciaDoTitulo, lerFiltros, lerTransacoes, listaDeInteiros,
	usaParte, tipoDoBloco, validarBlocos, calcularPeriodo, blocoBase, montarLinhas, comporMisto, planosDoBloco, arvoreDoBloco, normalizar,
};
