const t = require('./tabelas');

/*
 * Regras puras da Separação de Faturamento (sem banco): filtros da lista e a separação dos produtos, como o
 * TForm_SeparFatur do desktop.
 *
 * Quantidades de mvto_produtos (TIPO "F", o faturamento):
 * - QUANTIDADE, QTDE_EXPEDIDA e QTDE_SEPARADA ficam na unidade base; a tela mostra na unidade do item
 *   (dividido por FATOR_QTDE), como o desktop;
 * - a disponível para separar é QUANTIDADE - QTDE_EXPEDIDA; a separada fica entre 0 e a disponível;
 * - a situação da separação (cad_nf.SIT_SEPAR) é N sem nada separado, P com algo por separar, I com tudo separado.
 *
 * Diferenças do desktop (erros corrigidos):
 * - a quantidade digitada (na unidade do item) é gravada na unidade base (o desktop gravava o número da tela, o que
 *   errava a separação dos itens com fator de quantidade diferente de 1);
 * - a situação é calculada com todos os itens e com as quantidades do banco no momento de gravar, não com a grade
 *   aberta (uma expedição entregue nesse meio-tempo não deixa a separação acima do disponível).
 */

const fator = (f) => (Number(f) > 0 ? Number(f) : 1);
const arredondar = (v, casas = t.CASAS_QUANTIDADE) => { const m = 10 ** casas; return Math.round((Number(v) || 0) * m) / m; };
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? String(v) : '');
const inteiro = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);

// ---------------------------------------------------------------- consulta

const ORDENACOES = {
	saida: 'n.DATA_SAIDA_ENTRADA', numero: 'n.NUMERO_NF', empresa: 'n.FILIAL', cliente: 'nome', total: 'n.TOTAL_NF',
	expedicao: 'n.SIT_EXPED', separacao: 'n.SIT_SEPAR',
};

/** Filtros da lista (os do desktop e a situação da separação). Sem datas, o período do desktop: hoje. */
function normalizarFiltros(q = {}, hoje) {
	const lista = (v, validos) => [...new Set(String(v || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => validos[s]))];
	const termos = (v) => String(v || '').trim().split(/\s+/).filter(Boolean).slice(0, t.TERMOS_BUSCA);
	const expedicao = lista(q.expedicao, t.SITUACOES_EXPEDICAO);
	const separacao = lista(q.separacao, t.SITUACOES_SEPARACAO);
	const semPeriodo = q.sem_periodo === 'S';
	const semDatas = q.de === undefined && q.ate === undefined;
	let ordem = { campo: 'saida', direcao: 'desc' };
	try {
		const o = typeof q.ordem === 'string' && q.ordem.startsWith('[') ? JSON.parse(q.ordem)[0] : null;
		if (o && ORDENACOES[o.campo]) ordem = { campo: o.campo, direcao: o.ordem === 'asc' ? 'asc' : 'desc' };
	} catch (e) { /* ordem inválida: a do desktop */ }
	const transacao = /^\d+-\d+$/.test(String(q.transacao || '')) ? String(q.transacao).split('-').map(Number) : null;
	return {
		texto: termos(q.texto), produto: termos(q.produto),
		empresa: inteiro(q.empresa), tipo: t.TIPOS[String(q.tipo || '').toUpperCase()] ? String(q.tipo).toUpperCase() : '',
		transacao: transacao ? { empresa: transacao[0], codigo: transacao[1] } : null, serie: inteiro(q.serie),
		de: semPeriodo ? '' : (dataIso(q.de) || (semDatas ? hoje : '')), ate: semPeriodo ? '' : (dataIso(q.ate) || (semDatas ? hoje : '')),
		expedicao: expedicao.length ? expedicao : ['N', 'P', 'I'], separacao,
		ordem, offset: Math.max(parseInt(q.offset, 10) || 0, 0),
		limit: Number(q.limit) === -1 ? -1 : Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500),
	};
}

/**
 * Transações da lista: as de saída com produtos (venda, devolução, transferência, outra) que passam nos filtros de
 * empresa, tipo e transação. `todas` = [{ empresa, codigo, tipo }] já com a base do desktop.
 */
function transacoesDoFiltro(todas, f) {
	return todas.filter((x) => (!f.empresa || x.empresa === f.empresa) && (!f.tipo || x.tipo === f.tipo)
		&& (!f.transacao || (x.empresa === f.transacao.empresa && x.codigo === f.transacao.codigo)));
}

/**
 * WHERE da lista (aliases n = cad_nf, c/f = cliente/fornecedor, v = veículo). A base é a do desktop: não cancelado e
 * transação de saída com produtos (venda, devolução, transferência, outra), dada pela lista `transacoes` (empresa e
 * código): o filtro por par (FILIAL, TRANSACAO) usa os índices de cad_nf, o que a junção com transacoes não fazia
 * (em um banco com 400 mil notas a contagem caiu de 17 s para 1,4 s).
 */
function condicoes(f, transacoes) {
	const pares = transacoes.map((x) => `(${Number(x.empresa)}, ${Number(x.codigo)})`);
	const partes = [`n.CANCELADA = 'N'`, pares.length ? `(n.FILIAL, n.TRANSACAO) IN (${pares.join(', ')})` : '1 = 0', 'n.SIT_EXPED IN (:expedicao)'];
	const params = { expedicao: f.expedicao };
	f.texto.forEach((termo, i) => {
		const k = `t${i}`;
		params[k] = `%${termo}%`;
		const numerico = /^\d+$/.test(termo);
		if (numerico) params[`n${i}`] = Number(termo);
		// Placa, nome do cliente/fornecedor e, com número, o faturamento, o código do cliente e o pedido (também pelos pedidos_nf)
		partes.push(`(v.PLACA LIKE :${k} OR IF(n.CLI_FOR = 'C', c.NOME, f.RAZAO_SOCIAL) LIKE :${k}${numerico
			? ` OR n.NUMERO_NF = :n${i} OR n.CODIGO_CLI_FOR = :n${i} OR n.PEDIDO = :n${i} OR n.CODIGO IN (SELECT pn.NF FROM {PRI}.pedidos_nf pn WHERE pn.PEDIDO = :n${i})` : ''})`);
	});
	if (f.produto.length) {
		const conds = f.produto.map((termo, i) => {
			params[`p${i}`] = `%${termo}%`;
			return `(p.DESCRICAO LIKE :p${i} OR p.NUM_FABRICANTE LIKE :p${i} OR p.NUM_ORIGINAL LIKE :p${i} OR p.OUTRO_COD LIKE :p${i}${/^\d+$/.test(termo) ? ` OR p.CODIGO = ${Number(termo)}` : ''})`;
		});
		partes.push(`EXISTS (SELECT 1 FROM {PRI}.mvto_produtos mp JOIN {PUB}.cad_prod p ON p.CODIGO = mp.PRODUTO WHERE mp.CHAVE_MVTO = n.CODIGO AND mp.TIPO = 'F' AND ${conds.join(' AND ')})`);
	}
	if (f.de) { partes.push('n.DATA_SAIDA_ENTRADA >= :de'); params.de = f.de; }
	if (f.ate) { partes.push('n.DATA_SAIDA_ENTRADA <= :ate'); params.ate = f.ate; }
	if (f.serie) { partes.push('n.SERIE = :serie'); params.serie = f.serie; }
	if (f.separacao.length) { partes.push('n.SIT_SEPAR IN (:separacao)'); params.separacao = f.separacao; }
	return { where: partes.join(' AND '), params };
}

const ordenacao = (f) => {
	const dir = f.ordem.direcao === 'asc' ? 'ASC' : 'DESC';
	return `${ORDENACOES[f.ordem.campo]} ${dir}, n.CODIGO ${dir}`;
};

// ---------------------------------------------------------------- separação

/** Item do faturamento na unidade da tela: quantidade, expedida, disponível, separada e por separar. */
function itemParaTela(l) {
	const fq = fator(l.fator_qtde);
	const quantidade = Number(l.quantidade) || 0;
	const expedida = Number(l.qtde_expedida) || 0;
	const separada = Number(l.qtde_separada) || 0;
	const disponivel = Math.max(quantidade - expedida, 0);
	return {
		item: Number(l.item), fator_qtde: fq,
		quantidade: arredondar(quantidade / fq), expedida: arredondar(expedida / fq), disponivel: arredondar(disponivel / fq),
		separada: arredondar(separada / fq), por_separar: arredondar(Math.max(disponivel - separada, 0) / fq),
	};
}

/** Situação da separação pelas quantidades na unidade base (Expedicoes.pas/SeparFatur.pas). */
function situacaoSeparacao(itens) {
	let separada = 0;
	let porSeparar = 0;
	for (const i of itens) {
		const disponivel = Math.max((Number(i.quantidade) || 0) - (Number(i.qtde_expedida) || 0), 0);
		const sep = Math.min(Math.max(Number(i.qtde_separada) || 0, 0), disponivel);
		separada += sep;
		porSeparar += Math.max(disponivel - sep, 0);
	}
	if (arredondar(separada) <= 0) return 'N';
	return arredondar(porSeparar) > 0 ? 'P' : 'I';
}

/**
 * Nova separação: `atuais` = itens do banco (unidade base: item, quantidade, qtde_expedida, qtde_separada, fator_qtde),
 * `pedidos` = [{ item, separada }] na unidade da tela. Item não enviado fica como está; o valor é limitado à
 * disponível. Devolve os itens alterados (unidade base), todos os itens com o valor novo e os avisos de limite.
 */
function planejarSeparacao(atuais, pedidos) {
	const porItem = new Map();
	const erros = [];
	for (const p of Array.isArray(pedidos) ? pedidos : []) {
		const item = Number(p && p.item);
		const valor = Number(String(p && p.separada).replace(',', '.'));
		if (!Number.isInteger(item) || !Number.isFinite(valor)) { erros.push(`Quantidade separada inválida no item ${p && p.item}.`); continue; }
		porItem.set(item, valor);
	}
	const desconhecidos = [...porItem.keys()].filter((i) => !atuais.some((a) => Number(a.item) === i));
	if (desconhecidos.length) erros.push(`Item(ns) que não são deste faturamento: ${desconhecidos.join(', ')}.`);
	const avisos = [];
	const alterados = [];
	const todos = atuais.map((a) => {
		if (!porItem.has(Number(a.item))) return { ...a };
		const fq = fator(a.fator_qtde);
		const disponivel = Math.max((Number(a.quantidade) || 0) - (Number(a.qtde_expedida) || 0), 0);
		let base = arredondar(porItem.get(Number(a.item)) * fq);
		if (base < 0) base = 0;
		if (base > disponivel) {
			avisos.push(`Item ${a.item}: a separação foi limitada ao disponível (${arredondar(disponivel / fq).toLocaleString('pt-BR')}).`);
			base = arredondar(disponivel);
		}
		if (Math.abs(base - (Number(a.qtde_separada) || 0)) > 1e-7) alterados.push({ item: Number(a.item), qtde_separada: base, antes: Number(a.qtde_separada) || 0 });
		return { ...a, qtde_separada: base };
	});
	return { erros, avisos, alterados, todos, situacao: situacaoSeparacao(todos) };
}

/** Número do faturamento como o desktop mostra (série-000000000). */
const numeroFaturamento = (serie, numero) => `${serie || ''}-${String(Number(numero) || 0).padStart(9, '0')}`;

module.exports = { ORDENACOES, fator, arredondar, normalizarFiltros, transacoesDoFiltro, condicoes, ordenacao, itemParaTela, situacaoSeparacao, planejarSeparacao, numeroFaturamento };
