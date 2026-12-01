const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras das Regras de Comissão Marketplace (funções puras): conferência e normalização do que a tela manda
 * (btnGravarClick e setRegracomis do desktop), prioridade no cálculo, situação da vigência e condições da busca.
 * Quem lê e grava é consulta.js / gravacao.js.
 */

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sn = (v) => (v === true || v === 'S' || v === 1 || v === '1' || v === 'true' ? 'S' : 'N');
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = String(v ?? '').trim();
	if (!s) return 0;
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}
const umDe = (v, lista, padrao) => (lista.includes(v) ? v : padrao);
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Data ISO (aaaa-mm-dd) válida ou ''. Aceita também dd/mm/aaaa. */
function dataIso(v) {
	const s = texto(v);
	const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/) || s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	if (!m) return '';
	const [a, me, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
	const dt = new Date(`${a}-${me}-${d}T00:00:00Z`);
	return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === `${a}-${me}-${d}` && Number(a) >= 1900 ? `${a}-${me}-${d}` : '';
}

/** Itens de uma lista conferidos: { codigo, grupo, valor }, sem repetir (o desktop recusava o repetido). */
function itensDaLista(brutos, def, rotulo, problemas) {
	const vistos = new Set();
	const saida = [];
	for (const x of Array.isArray(brutos) ? brutos : []) {
		const o = typeof x === 'object' && x !== null ? x : { codigo: x };
		const codigo = inteiro(o.codigo);
		const grupo = def.grupo ? inteiro(o.grupo ?? o.aux) : 0;
		if (!codigo || (def.grupo && !grupo)) { problemas.push(`${rotulo}: há um item sem código${def.grupo ? ' ou sem o grupo' : ''}.`); continue; }
		const chave = `${codigo}/${grupo}`;
		if (vistos.has(chave)) continue;
		vistos.add(chave);
		let valor = 0;
		if (def.valor) {
			valor = numero(o.valor);
			if (!Number.isFinite(valor) || valor < 0 || valor > def.valor.maximo) {
				problemas.push(`${rotulo}: ${def.valor.rotulo.toLowerCase()} inválido no item ${codigo}.`);
				valor = 0;
			}
		}
		saida.push({ codigo, grupo, valor: r2(valor) });
	}
	return saida;
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regra_comis_marketplace, sem DATA_CADASTRO), aplicacao: { chave: { tipo, lista, itens } } }.
 */
function normalizar(d = {}) {
	const problemas = [];
	const descricao = texto(d.descricao);
	if (!descricao) problemas.push('Informe a descrição.');
	if (descricao.length > t.TAMANHO_DESCRICAO) problemas.push(`A descrição vai até ${t.TAMANHO_DESCRICAO} caracteres.`);
	const tipoRegra = umDe(texto(d.tipo_regra).toUpperCase(), Object.keys(t.TIPOS_REGRA), '');
	if (!tipoRegra) problemas.push('Escolha o tipo de regra (produto ou frete).');
	const fretePorConta = tipoRegra === 'FRETE' ? umDe(d.frete_por_conta, Object.keys(t.FRETE_POR_CONTA), '') : 'C';
	if (!fretePorConta) problemas.push('Escolha por conta de quem é o frete.');

	// % de comissão: é o que o cálculo usa nas regras de produto e de frete por conta do canal
	const usaComissao = tipoRegra !== 'FRETE' || fretePorConta === 'C';
	const perc = numero(d.perc_comissao);
	if (!Number.isFinite(perc) || perc < 0 || perc > 100) problemas.push('A comissão vai de 0 a 100%.');
	else if (usaComissao && !(perc > 0)) problemas.push('Informe o % de comissão.');
	const rateio = fretePorConta === 'R' ? numero(d.perc_rateio_frete) : 0;
	if (fretePorConta === 'R' && (!Number.isFinite(rateio) || !(rateio > 0) || rateio > 100)) problemas.push('Informe o % de rateio do frete da empresa (de 0,01 a 100%).');
	const copar = tipoRegra === 'FRETE' ? 0 : numero(d.coparticipacao_desconto);
	if (!Number.isFinite(copar) || copar < 0 || copar > 100) problemas.push('A coparticipação no desconto vai de 0 a 100%.');

	const inicio = dataIso(d.data_inicio);
	const fim = dataIso(d.data_fim);
	if (!inicio) problemas.push('Informe a data de validade inicial.');
	if (!fim) problemas.push('Informe a data de validade final.');
	if (inicio && fim && fim < inicio) problemas.push('A data de validade final deve ser igual ou posterior à inicial.');

	const colunas = {
		TIPO_REGRA: tipoRegra, DESCRICAO: descricao, ATIVO: sn(d.ativo), PERC_COMISSAO: Number.isFinite(perc) ? r2(perc) : 0,
		DATA_VALIDADE_INICIO: inicio, DATA_VALIDADE_FIM: fim, CONSIDERAR_CANCELAMENTO: sn(d.considerar_cancelamento),
		CONSIDERAR_BASE_FRETE: sn(d.considerar_base_frete), PERMITIR_APLICACAO_CONJUNTA: sn(d.permitir_aplicacao_conjunta),
		FRETE_POR_CONTA: fretePorConta || 'C', PERC_RATEIO_FRETE_EMPRESA: Number.isFinite(rateio) ? r2(rateio) : 0,
		PERCENTUAL_COPARTICIP_DESCONTO: Number.isFinite(copar) ? r2(copar) : 0,
	};

	const ap = d.aplicacao || {};
	const aplicacao = {};
	for (const dim of t.DIMENSOES) {
		const a = ap[dim.chave] || {};
		const tipo = umDe(a.tipo, dim.aplicacoes, 'G');
		colunas[dim.coluna] = tipo;
		let lista = '';
		if (dim.sub) {
			lista = tipo === 'E' ? umDe(a.lista, Object.keys(dim.listas), '') : '';
			if (tipo === 'E' && !lista) problemas.push(`${dim.rotulo}: escolha por qual lista a regra é específica.`);
			colunas[dim.sub] = lista || 'N';
		}
		const def = dim.listas[lista];
		const itens = tipo === 'E' && def ? itensDaLista(a.itens, def, dim.rotulo, problemas) : [];
		if (tipo === 'E' && def && !itens.length) problemas.push(`${dim.rotulo}: inclua ao menos um item na lista (aplicação específica).`);
		aplicacao[dim.chave] = { tipo, lista, itens };
	}

	// Produtos condicional: grupo, subgrupo, marca, classificação fiscal e fornecedor (0 = todos)
	const pc = (ap.produtos && ap.produtos.condicional) || {};
	const condicional = colunas.APLIC_PRODUTO === 'C';
	for (const [chave, coluna] of Object.entries(t.CONDICIONAL)) colunas[coluna] = condicional ? inteiro(pc[chave]) : 0;
	if (colunas.SUBGRUPO_ID && !colunas.GRUPO_ID) problemas.push('Produtos (condicional): escolha o grupo do subgrupo.');
	aplicacao.produtos.condicional = Object.fromEntries(Object.entries(t.CONDICIONAL).map(([k, c]) => [k, colunas[c]]));

	if (problemas.length) throw erro(422, problemas.join(' '), [...new Set(problemas)]);
	return { colunas, aplicacao };
}

/** Prioridade da regra no cálculo: 1 específica, 2 condicional, 3 geral, 4 não aplicável (fica fora). */
const prioridade = (aplicProduto) => ({ E: 1, C: 2, G: 3 }[aplicProduto] || 4);

/** Situação da vigência numa data (aaaa-mm-dd): inativa, futura, vencida ou vigente. */
function situacao({ ativo, data_inicio: ini, data_fim: fim }, hoje) {
	if (!ativo) return 'inativa';
	if (ini && ini > hoje) return 'futura';
	if (!fim || fim < hoje) return 'vencida';
	return 'vigente';
}
const SITUACOES = { vigente: 'Vigente', futura: 'Ainda não vigente', vencida: 'Vencida', inativa: 'Inativa' };

/** Condições da busca (apelido "a"): { sql, params }. */
function condicoesBusca(q = {}, hoje = new Date().toISOString().slice(0, 10)) {
	const partes = ['a.ID > 0'];
	const params = { hoje };
	texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		params[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const ou = [`a.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { params[`n${i}`] = Number(p); ou.push(`a.ID = :n${i}`); }
		partes.push(`(${ou.join(' OR ')})`);
	});
	if (Object.keys(t.TIPOS_REGRA).includes(q.tipo_regra)) { params.tipo = q.tipo_regra; partes.push('a.TIPO_REGRA = :tipo'); }
	if (Object.keys(t.APLICACOES).includes(q.aplic_produto)) { params.ap = q.aplic_produto; partes.push('a.APLIC_PRODUTO = :ap'); }
	const sit = {
		vigente: "a.ATIVO = 'S' AND a.DATA_VALIDADE_INICIO <= :hoje AND a.DATA_VALIDADE_FIM >= :hoje",
		futura: "a.ATIVO = 'S' AND a.DATA_VALIDADE_INICIO > :hoje",
		vencida: "a.ATIVO = 'S' AND a.DATA_VALIDADE_FIM < :hoje AND a.DATA_VALIDADE_INICIO <= :hoje",
		inativa: "a.ATIVO <> 'S'",
		ativa: "a.ATIVO = 'S'",
	}[q.situacao];
	if (sit) partes.push(`(${sit})`);
	return { sql: partes.join(' AND '), params };
}

module.exports = { erro, texto, inteiro, numero, sn, r2, moeda, dataIso, itensDaLista, normalizar, prioridade, situacao, SITUACOES, condicoesBusca };
