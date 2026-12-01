const b = require('../../financeiro/baixa/banco');

/*
 * Metas de vendas (SAX desktop: VENDAS/forms_consulta/u_consultaMetasVendas, form_cadastro/u_cadastroMetasVendas e
 * data_module/u_dm_metasvendas, permissão 393). A meta tem um período, a empresa (0 = todas), o que entra no valor
 * vendido (impostos, devoluções, fretes), o valor de cada vendedor (metas_vendedor), de cada departamento
 * (metas_departamento) e as transações que contam para a meta (metas_transacao; vazia = todas).
 * O Dashboard de vendedores (API /metas) lê essas mesmas tabelas.
 * Funções puras: conferência e normalização do que a tela manda e a sobreposição de períodos.
 */

const TAMANHO_DESCRICAO = 100;
const MAX_VALOR = 99999999.99; // DECIMAL(10,2)

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sn = (v, padrao = 'N') => (v === undefined || v === null || v === '' ? padrao : v === true || v === 'S' || v === 1 || v === '1' ? 'S' : 'N');
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = texto(v);
	if (!t) return 0;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}

/** Data AAAA-MM-DD válida (aceita também DD/MM/AAAA). '' quando vazia ou inválida. */
function data(v) {
	const t = texto(v);
	const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	if (!m) return '';
	const [a, me, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
	const dt = new Date(Date.UTC(+a, +me - 1, +d));
	return dt.getUTCFullYear() === +a && dt.getUTCMonth() === +me - 1 && dt.getUTCDate() === +d && +a > 1900 ? `${a}-${me}-${d}` : '';
}

/** Lista de { codigo, valor } sem repetir o código; anota os problemas de valor. */
function listaComValor(brutos, rotulo, problemas) {
	const vistos = new Set();
	const saida = [];
	for (const x of Array.isArray(brutos) ? brutos : []) {
		const codigo = inteiro(x && x.codigo);
		if (!codigo) continue;
		if (vistos.has(codigo)) { problemas.push(`${rotulo}: o código ${codigo} aparece mais de uma vez.`); continue; }
		vistos.add(codigo);
		const valor = numero(x.valor);
		if (!Number.isFinite(valor) || !(valor > 0) || valor > MAX_VALOR) problemas.push(`${rotulo} ${codigo}: informe o valor da meta, maior que zero.`);
		saida.push({ codigo, valor: Number.isFinite(valor) ? b.r2(valor) : 0 });
	}
	return saida;
}

/**
 * Meta conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (metas, sem ID e DATA_CADASTRO), vendedores, departamentos, transacoes: [{ codigo, filial }] }.
 */
function normalizar(d) {
	const problemas = [];
	const descricao = texto(d.descricao);
	if (!descricao) problemas.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	const inicial = data(d.data_inicial);
	const final = data(d.data_final);
	if (!inicial || !final) problemas.push('Informe o período da meta (data inicial e final).');
	else if (final < inicial) problemas.push('A data final deve ser igual ou posterior à inicial.');
	const filial = inteiro(d.filial);

	const vendedores = listaComValor(d.vendedores, 'Vendedor', problemas);
	const departamentos = listaComValor(d.departamentos, 'Departamento', problemas);
	if (!vendedores.length && !departamentos.length) problemas.push('Inclua ao menos um vendedor ou um departamento com o valor da meta.');

	const vistas = new Set();
	const transacoes = [];
	for (const x of Array.isArray(d.transacoes) ? d.transacoes : []) {
		const codigo = inteiro(x && x.codigo);
		const filialTransacao = inteiro(x && x.filial);
		if (!codigo) continue;
		if (!filialTransacao) { problemas.push(`Transação ${codigo}: informe a empresa da transação.`); continue; }
		const k = `${codigo}/${filialTransacao}`;
		if (vistas.has(k)) continue;
		vistas.add(k);
		transacoes.push({ codigo, filial: filialTransacao });
	}
	// Como no desktop (btnPesqTransacaoClick): a meta de uma empresa só conta transações dela
	const deOutra = filial ? transacoes.filter((x) => x.filial !== filial) : [];
	if (deOutra.length) problemas.push(`A meta é da empresa ${filial}: as transações ${deOutra.map((x) => `${x.codigo} (empresa ${x.filial})`).join(', ')} são de outra empresa.`);

	if (problemas.length) throw erro(422, problemas.join(' '), [...new Set(problemas)]);
	return {
		colunas: {
			DESCRICAO: descricao, ATIVO: d.ativo === 'N' ? 'N' : 'S', DATA_INICIAL: inicial, DATA_FINAL: final, LIG_ID_FILIAL: filial,
			CONSIDERAR_IMPOSTOS: sn(d.considerar_impostos, 'S'), CONSIDERAR_DEVOLUCOES: sn(d.considerar_devolucoes, 'S'), CONSIDERAR_FRETES: sn(d.considerar_fretes, 'N'),
		},
		vendedores, departamentos, transacoes,
	};
}

const dataIso = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10));

/**
 * Duas metas se sobrepõem quando os períodos se cruzam e valem para a mesma empresa (ou uma delas vale para todas).
 * O desktop só barrava períodos idênticos, e deixava passar a meta de todas as empresas no período de uma meta de
 * empresa; com metas sobrepostas o dashboard soma o valor duas vezes. `outra` = colunas de metas.
 */
function sobrepoe(nova, outra) {
	const filiais = Number(nova.LIG_ID_FILIAL) || 0;
	const deles = Number(outra.LIG_ID_FILIAL) || 0;
	if (filiais && deles && filiais !== deles) return false;
	return nova.DATA_INICIAL <= dataIso(outra.DATA_FINAL) && dataIso(outra.DATA_INICIAL) <= nova.DATA_FINAL;
}

module.exports = { TAMANHO_DESCRICAO, erro, inteiro, numero, data, dataIso, normalizar, sobrepoe };
