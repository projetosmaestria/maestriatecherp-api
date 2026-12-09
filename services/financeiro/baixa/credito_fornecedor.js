const b = require('./banco');

/*
 * Crédito do fornecedor, como o SAX desktop:
 *   Lanca_CreditoFornec (DADOS.pas)    INSERT em financeiro.cred_forn (C = crédito, D = débito/uso)
 *   Saldo_CreditoFornec                publico.cad_forn.CREDITO ± valor (o fornecedor não tem "crédito liberado")
 *   Gravar_Contas_Cred / Caixa_Cred    vínculo título a pagar ↔ lançamento (contas_cred / caixas_cred com PAGAR_RECEB = 'P'),
 *                                      gravado pela baixa de pagamentos do desktop (BAIXAR_PAGAR.pas)
 *   Recalcular_Creditos('F')           saldo = soma dos créditos − soma dos débitos (RecalcCredito.pas)
 *
 * Lançamentos manuais da tela Financeiro > Fornecedores > Créditos de fornecedores (TForm_CreditosFornec /
 * TCad_CreditoFornec do desktop): Novo com a data de hoje; Alterar só o histórico (como o desktop); Excluir só o
 * lançamento que não veio de uma baixa de pagamento (o desktop excluía qualquer um e deixava o vínculo órfão).
 * O SAX Web lança em reais: MOEDA_ID/INDICE_MOEDA (várias moedas, só no desktop) ficam nulos e só são mostrados.
 * HISTORICO de cred_forn é BLOB lido pelo desktop em latin1: gravado convertido para latin1.
 * O saldo do fornecedor é travado (SELECT ... FOR UPDATE) na transação antes de gravar.
 */

const HISTORICO_MAX = 255;
const HISTORICO = 'CONVERT(CONVERT(cr.HISTORICO USING latin1) USING utf8)';

/*
 * Lançamentos gerados pelas notas (NF.pas e a exclusão da nota em FuncoesVendas.pas): cred_forn não guarda a nota,
 * então a origem é reconhecida pelo histórico que o desktop grava.
 */
const PADROES_NOTA = [
	'Crédito referente ao Faturamento%', 'Débito referente ao Faturamento%',
	'Estorno do crédito referente a exclusão do Fatur%', 'Estorno do débito referente a exclusão do Fatur%',
];
const NOTA_SQL = (historico = HISTORICO) => `(${PADROES_NOTA.map((p) => `${historico} LIKE '${p}'`).join(' OR ')})`;
// Como o LIKE do MySQL (utf8_general_ci): sem diferença de maiúsculas nem de acentos
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ehDeNota = (historico) => PADROES_NOTA.some((p) => semAcento(historico).startsWith(semAcento(p.slice(0, -1))));

/** Fornecedor e saldo de crédito (com `travar`, FOR UPDATE). */
async function ler(t, fornecedor, { travar = false } = {}) {
	const [f] = await b.consultar(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) AS nome,
		IFNULL(CREDITO, 0) AS credito
		FROM ${b.PUB()}.cad_forn WHERE CODIGO = :fornecedor ${travar ? 'FOR UPDATE' : ''}`, { fornecedor: Number(fornecedor) || 0 }, t);
	return f ? { ...f, credito: b.r2(f.credito) } : null;
}

/** Lanca_CreditoFornec + Saldo_CreditoFornec: grava o lançamento e acerta o saldo. Devolve o CODIGO do cred_forn. */
async function lancar(t, { fornecedor, valor, data, historico, tipo }) {
	const v = b.r2(valor);
	if (!(v > 0)) return 0;
	if (!['C', 'D'].includes(tipo)) throw new b.ErroBaixa(422, 'Tipo do lançamento de crédito inválido.');
	const id = await b.inserir(`INSERT INTO ${b.FIN()}.cred_forn (FORNECEDOR, VALOR, DATA, HISTORICO, CREDITO_DEBITO)
		VALUES (:fornecedor, :valor, :data, CONVERT(:historico USING latin1), :tipo)`,
	{ fornecedor: Number(fornecedor) || 0, valor: v, data: b.dataValida(data) || b.agora().data, historico: String(historico || '').slice(0, 1000), tipo }, t);
	await b.executar(`UPDATE ${b.PUB()}.cad_forn SET CREDITO = IFNULL(CREDITO, 0) ${tipo === 'C' ? '+' : '-'} :valor WHERE CODIGO = :fornecedor`,
		{ valor: v, fornecedor: Number(fornecedor) }, t);
	return id;
}

/** Desfaz o efeito de um lançamento excluído no saldo do fornecedor (crédito tirado diminui, débito tirado devolve). */
async function reverter(t, { fornecedor, tipo, valor }) {
	const v = b.r2(valor);
	if (!(v > 0) || !(Number(fornecedor) > 0)) return;
	await b.executar(`UPDATE ${b.PUB()}.cad_forn SET CREDITO = IFNULL(CREDITO, 0) ${tipo === 'C' ? '-' : '+'} :valor WHERE CODIGO = :fornecedor`,
		{ valor: v, fornecedor: Number(fornecedor) }, t);
}

/** Gravar_Contas_Cred (conta) / Gravar_Caixa_Cred (caixa): vínculo do título a pagar com o lançamento de crédito. */
async function vincular(t, { destino, titulo, credito, codBaixa }) {
	if (!(Number(credito) > 0)) return 0;
	const tabela = destino === 'caixa' ? 'caixas_cred' : 'contas_cred';
	return b.inserir(`INSERT INTO ${b.FIN()}.${tabela} (CT_PAGAR_RECEB, CREDITO, PAGAR_RECEB, COD_BAIXA) VALUES (:titulo, :credito, 'P', :codBaixa)`,
		{ titulo: Number(titulo) || 0, credito: Number(credito), codBaixa: Number(codBaixa) || 0 }, t);
}

/** Vínculos de crédito (contas_cred e caixas_cred) dos títulos a pagar, com o lançamento (fornecedor, valor, C/D). */
async function vinculos(t, titulos) {
	const lista = [...new Set((titulos || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return [];
	return b.consultar(`
		SELECT 'contas_cred' AS tabela, X.CODIGO AS id, X.CT_PAGAR_RECEB AS titulo, X.CREDITO AS credito, X.COD_BAIXA AS cod_baixa,
		       CF.FORNECEDOR AS fornecedor, CF.VALOR AS valor, CF.CREDITO_DEBITO AS tipo
		  FROM ${b.FIN()}.contas_cred X LEFT JOIN ${b.FIN()}.cred_forn CF ON CF.CODIGO = X.CREDITO
		 WHERE X.PAGAR_RECEB = 'P' AND X.CT_PAGAR_RECEB IN (:lista)
		UNION ALL
		SELECT 'caixas_cred', X.CODIGO, X.CT_PAGAR_RECEB, X.CREDITO, X.COD_BAIXA, CF.FORNECEDOR, CF.VALOR, CF.CREDITO_DEBITO
		  FROM ${b.FIN()}.caixas_cred X LEFT JOIN ${b.FIN()}.cred_forn CF ON CF.CODIGO = X.CREDITO
		 WHERE X.PAGAR_RECEB = 'P' AND X.CT_PAGAR_RECEB IN (:lista)`, { lista }, t);
}

/** Quantos vínculos (contas_cred + caixas_cred de pagamentos) um lançamento de crédito ainda tem. */
async function vinculosDoLancamento(t, credito) {
	const [r] = await b.consultar(`SELECT (SELECT COUNT(*) FROM ${b.FIN()}.contas_cred WHERE PAGAR_RECEB = 'P' AND CREDITO = :c)
		+ (SELECT COUNT(*) FROM ${b.FIN()}.caixas_cred WHERE PAGAR_RECEB = 'P' AND CREDITO = :c) AS qtd`, { c: Number(credito) || 0 }, t);
	return Number(r && r.qtd) || 0;
}

/** Exclui um vínculo de crédito (estorno da baixa). */
async function desvincular(t, v) {
	await b.executar(`DELETE FROM ${b.FIN()}.${v.tabela === 'caixas_cred' ? 'caixas_cred' : 'contas_cred'} WHERE CODIGO = :id`, { id: Number(v.id) }, t);
}

/** Exclui o lançamento de crédito e desfaz o efeito dele no saldo do fornecedor (estorno da baixa). */
async function excluirLancamento(t, { credito, fornecedor, tipo, valor }) {
	await b.executar(`DELETE FROM ${b.FIN()}.cred_forn WHERE CODIGO = :c`, { c: Number(credito) || 0 }, t);
	await reverter(t, { fornecedor, tipo: String(tipo || '').toUpperCase(), valor });
}

/** Lançamentos (com `travar`, FOR UPDATE), histórico já como texto. */
async function lancamentos(t, codigos, { travar = false } = {}) {
	const ids = [...new Set((codigos || []).map(Number).filter((n) => n > 0))];
	if (!ids.length) return [];
	const linhas = await b.consultar(`SELECT cr.CODIGO AS codigo, cr.FORNECEDOR AS fornecedor, cr.VALOR AS valor, DATE_FORMAT(cr.DATA, '%Y-%m-%d') AS data,
		${HISTORICO} AS historico, cr.CREDITO_DEBITO AS tipo, cr.MOEDA_ID AS moeda_id, cr.INDICE_MOEDA AS indice_moeda
		FROM ${b.FIN()}.cred_forn cr WHERE cr.CODIGO IN (:ids) ${travar ? 'FOR UPDATE' : ''}`, { ids }, t);
	return linhas.map((l) => ({
		...l, valor: b.r2(l.valor), historico: l.historico || '', moeda_id: Number(l.moeda_id) > 0 ? Number(l.moeda_id) : null,
		indice_moeda: l.indice_moeda === null || l.indice_moeda === undefined ? null : Number(l.indice_moeda),
	}));
}

/** Baixas de pagamento em que cada lançamento foi gerado ou usado (contas_cred na conta, caixas_cred no caixa). */
async function usos(t, codigos) {
	const ids = [...new Set((codigos || []).map(Number).filter((n) => n > 0))];
	const mapa = new Map(ids.map((id) => [id, { baixas: [] }]));
	if (!ids.length) return mapa;
	const baixas = await b.consultar(`
		SELECT X.CREDITO AS credito, 'conta' AS origem, X.CT_PAGAR_RECEB AS titulo, X.COD_BAIXA AS cod_baixa, p.DOCUMENTO AS documento, p.FILIAL AS filial,
		       DATE_FORMAT(p.DATA_PGTO, '%Y-%m-%d') AS data_pagamento
		  FROM ${b.FIN()}.contas_cred X LEFT JOIN ${b.FIN()}.ct_pagar p ON p.CODIGO = X.CT_PAGAR_RECEB
		 WHERE X.PAGAR_RECEB = 'P' AND X.CREDITO IN (:ids)
		UNION ALL
		SELECT X.CREDITO, 'caixa', X.CT_PAGAR_RECEB, X.COD_BAIXA, p.DOCUMENTO, p.FILIAL, DATE_FORMAT(p.DATA_PGTO, '%Y-%m-%d')
		  FROM ${b.FIN()}.caixas_cred X LEFT JOIN ${b.FIN()}.ct_pagar p ON p.CODIGO = X.CT_PAGAR_RECEB
		 WHERE X.PAGAR_RECEB = 'P' AND X.CREDITO IN (:ids)`, { ids }, t);
	for (const x of baixas) {
		const uso = mapa.get(Number(x.credito));
		if (uso) uso.baixas.push({ ...x, credito: undefined, documento: (x.documento || '').trim(), existe: x.filial !== null && x.filial !== undefined });
	}
	return mapa;
}

/** Texto do bloqueio de um lançamento vinculado a uma baixa, ou '' quando pode ser excluído. */
function motivoVinculo(uso) {
	if (!uso || !uso.baixas.length) return '';
	const docs = [...new Set(uso.baixas.map((x) => x.documento || `título ${x.titulo}`))].slice(0, 3).join(', ');
	return `vinculado à baixa de ${docs} (estorne a baixa em Contas a pagar)`;
}

function validarHistorico(historico) {
	const texto = String(historico ?? '').trim();
	return { texto, problemas: texto.length > HISTORICO_MAX ? [`O histórico deve ter até ${HISTORICO_MAX} caracteres`] : [] };
}

/** Novo lançamento manual (crédito ou débito) com a data de hoje. Devolve o lançamento e o fornecedor antes e depois. */
async function lancarManual({ fornecedor, tipo, valor, historico }, transaction = null) {
	const { texto, problemas } = validarHistorico(historico);
	const v = b.r2(valor);
	if (!['C', 'D'].includes(tipo)) problemas.push('Informe se é crédito ou débito');
	if (!(Number(fornecedor) > 0)) problemas.push('Informe o fornecedor');
	if (!(v > 0)) problemas.push('Informe um valor maior que zero');
	else if (v > 99999999.99) problemas.push('O valor deve ser de até 99.999.999,99');
	if (problemas.length) throw new b.ErroBaixa(422, problemas.join('; '), problemas);
	return b.emTransacao(transaction, async (t) => {
		const dono = await ler(t, fornecedor, { travar: true });
		if (!dono) throw new b.ErroBaixa(422, 'Fornecedor não encontrado', ['Fornecedor não encontrado']);
		const id = await lancar(t, { fornecedor: dono.codigo, tipo, valor: v, data: b.agora().data, historico: texto });
		const [gravado] = await lancamentos(t, [id]);
		return { lancamento: gravado, antes: dono, depois: await ler(t, dono.codigo) };
	});
}

/** Alterar: só o histórico (valor, tipo, fornecedor, data e moeda não mudam, como no desktop). */
async function alterarManual(codigo, { historico }, transaction = null) {
	const { texto, problemas } = validarHistorico(historico);
	if (problemas.length) throw new b.ErroBaixa(422, problemas.join('; '), problemas);
	return b.emTransacao(transaction, async (t) => {
		const [antes] = await lancamentos(t, [codigo], { travar: true });
		if (!antes) throw new b.ErroBaixa(404, 'Lançamento de crédito não encontrado.');
		await b.executar(`UPDATE ${b.FIN()}.cred_forn SET HISTORICO = CONVERT(:historico USING latin1) WHERE CODIGO = :codigo`,
			{ historico: historico === undefined ? antes.historico : texto, codigo: antes.codigo }, t);
		const [depois] = await lancamentos(t, [codigo]);
		return { antes, depois };
	});
}

/**
 * Exclui lançamentos, tudo ou nada: se algum veio de uma baixa de pagamento, nenhum é excluído (409 com a lista).
 * O saldo do fornecedor volta pelo valor de cada lançamento (crédito tirado diminui, débito tirado devolve).
 */
async function excluirManual(codigos, transaction = null) {
	return b.emTransacao(transaction, async (t) => {
		const lista = await lancamentos(t, codigos, { travar: true });
		if (!lista.length) throw new b.ErroBaixa(404, 'Lançamento(s) de crédito não encontrado(s).');
		const mapa = await usos(t, lista.map((l) => l.codigo));
		const bloqueados = lista.map((l) => ({ l, motivo: motivoVinculo(mapa.get(l.codigo)) })).filter((x) => x.motivo);
		if (bloqueados.length) {
			const detalhes = bloqueados.map((x) => `Lançamento ${x.l.codigo}: ${x.motivo}`);
			throw new b.ErroBaixa(409, `Nenhum lançamento foi excluído: lançamento gerado ou usado por uma baixa de pagamento não pode ser excluído aqui; desmarque-o. ${detalhes.join('; ')}`, detalhes);
		}
		for (const fornecedor of [...new Set(lista.map((l) => l.fornecedor))].sort((x, y) => x - y)) await ler(t, fornecedor, { travar: true });
		for (const l of lista) await reverter(t, { fornecedor: l.fornecedor, tipo: l.tipo, valor: l.valor });
		await b.executar(`DELETE FROM ${b.FIN()}.cred_forn WHERE CODIGO IN (:ids)`, { ids: lista.map((l) => l.codigo) }, t);
		return lista;
	});
}

/** Recalcular_Creditos('F') do desktop para um fornecedor: saldo = créditos − débitos. Devolve o saldo antes e depois. */
async function recalcular(fornecedor, transaction = null) {
	return b.emTransacao(transaction, async (t) => {
		const antes = await ler(t, fornecedor, { travar: true });
		if (!antes) throw new b.ErroBaixa(404, 'Fornecedor não encontrado.');
		const [s] = await b.consultar(`SELECT IFNULL(SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)), 0) AS total FROM ${b.FIN()}.cred_forn WHERE FORNECEDOR = :fornecedor`, { fornecedor: antes.codigo }, t);
		const total = b.r2(s.total);
		await b.executar(`UPDATE ${b.PUB()}.cad_forn SET CREDITO = :total WHERE CODIGO = :fornecedor`, { total, fornecedor: antes.codigo }, t);
		return { antes, depois: await ler(t, antes.codigo) };
	});
}

/**
 * Conferência do Recalcular créditos dos fornecedores (RecalcCredito.pas, Tag 1): fornecedores cujo saldo gravado
 * (cad_forn.CREDITO) difere da soma dos lançamentos (cred_forn). Com `fornecedor`, só ele.
 */
async function divergencias({ fornecedor = 0, limite = 5000 } = {}, transaction = null) {
	const codigo = Number(fornecedor) || 0;
	const linhas = await b.consultar(`
		SELECT f.CODIGO AS codigo, COALESCE(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), TRIM(f.NOME_FANTASIA)) AS nome, TRIM(f.NOME_FANTASIA) AS fantasia,
		       IFNULL(f.CREDITO, 0) AS credito, IFNULL(s.total, 0) AS soma, IFNULL(s.qtd, 0) AS lancamentos
		  FROM ${b.PUB()}.cad_forn f
		  LEFT JOIN (SELECT FORNECEDOR, ROUND(SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)), 2) AS total, COUNT(*) AS qtd
		               FROM ${b.FIN()}.cred_forn ${codigo ? 'WHERE FORNECEDOR = :codigo' : ''} GROUP BY FORNECEDOR) s ON s.FORNECEDOR = f.CODIGO
		 WHERE ABS(IFNULL(f.CREDITO, 0) - IFNULL(s.total, 0)) >= 0.01 ${codigo ? 'AND f.CODIGO = :codigo' : ''}
		 ORDER BY nome, f.CODIGO LIMIT ${Number(limite) || 5000}`, { codigo }, transaction);
	const [n] = codigo ? [{ qtd: 1 }] : await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.PUB()}.cad_forn`, {}, transaction);
	return {
		conferidos: Number(n && n.qtd) || 0,
		data: linhas.map((l) => ({ codigo: l.codigo, nome: l.nome || '', fantasia: l.fantasia || '', credito: b.r2(l.credito), soma: b.r2(l.soma), diferenca: b.r2(b.r2(l.credito) - b.r2(l.soma)), lancamentos: Number(l.lancamentos) || 0 })),
	};
}

/** Recalcula vários fornecedores numa transação. Devolve só os que mudaram: [{ antes, depois }]. */
async function recalcularVarios(fornecedores, transaction = null) {
	const lista = [...new Set((fornecedores || []).map(Number).filter((x) => x > 0))].sort((x, y) => x - y);
	return b.emTransacao(transaction, async (t) => {
		const alterados = [];
		for (const fornecedor of lista) {
			const r = await recalcular(fornecedor, t).catch((e) => { if (e.status === 404) return null; throw e; });
			if (r && r.antes.credito !== r.depois.credito) alterados.push(r);
		}
		return alterados;
	});
}

module.exports = {
	divergencias, recalcularVarios,
	HISTORICO_MAX, PADROES_NOTA, NOTA_SQL, ehDeNota,
	ler, lancar, reverter, lancamentos, usos, vincular, vinculos, vinculosDoLancamento, desvincular, excluirLancamento, motivoVinculo, lancarManual, alterarManual, excluirManual, recalcular,
};
