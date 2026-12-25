const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Notas e CT-e do mês fiscal: a foto tirada ao fechar e a comparação com o que está no faturamento agora. São os mesmos
 * documentos que o espelho fiscal copia (série que gera livro fiscal, pela data de saída ou entrada).
 */

const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const centavos = (v) => Math.round(n(v) * 100);
const LOTE = 1000;
const COLUNAS = ['ORIGEM', 'DOCUMENTO', 'NUMERO', 'SERIE', 'DATA_SAIDA_ENTRADA', 'CANCELADO', 'TOTAL', 'ICMS', 'ICMS_ST', 'IPI', 'ITENS', 'RESUMO_ITENS'];

const SELECT_NOTA = () => `SELECT 'NOTA' ORIGEM, N.CODIGO DOCUMENTO, N.NUMERO_NF NUMERO, LEFT(TRIM(IFNULL(S.SERIE, '')), 10) SERIE, DATE_FORMAT(N.DATA_SAIDA_ENTRADA, '%Y-%m-%d') DATA_SAIDA_ENTRADA,
	IF(N.CANCELADA = 'S' OR N.SITUACAO_NFE = 'C', 'S', 'N') CANCELADO, IFNULL(N.TOTAL_NF, 0) TOTAL, IFNULL(N.VALOR_ICMS, 0) ICMS, IFNULL(N.VALOR_ICMS_SUB, 0) ICMS_ST, IFNULL(N.VALOR_IPI, 0) IPI,
	(SELECT COUNT(*) FROM ${PRI()}.mvto_produtos i WHERE i.CHAVE_MVTO = N.CODIGO AND i.TIPO = 'F') + (SELECT COUNT(*) FROM ${PRI()}.mvto_servicos i WHERE i.CHAVE_MVTO = N.CODIGO) ITENS,
	(SELECT IFNULL(SUM(CRC32(CONCAT_WS('|', i.ITEM, i.PRODUTO, i.QUANTIDADE, i.TOTAL, i.CFOP, i.CST, i.CST_IPI, i.CST_PIS, i.CST_COFINS))), 0) FROM ${PRI()}.mvto_produtos i WHERE i.CHAVE_MVTO = N.CODIGO AND i.TIPO = 'F')
	+ (SELECT IFNULL(SUM(CRC32(CONCAT_WS('|', t.PROD_SERV, t.ITEM, t.BASE_ICMS, t.VALOR_ICMS, t.VALOR_SUBST, t.VALOR_IPI, t.VALOR_PIS, t.VALOR_COFINS))), 0) FROM ${PRI()}.mvto_tributos t WHERE t.CHAVE_MVTO = N.CODIGO) RESUMO_ITENS
	FROM ${PRI()}.cad_nf N JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL`;
const DO_MES_NOTA = "N.FILIAL = :filial AND N.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate AND S.GERAR = 'S' AND N.ERRO_GRAV <> 'S' AND N.NUMERO_NF <> 0";

const SELECT_CTE = () => `SELECT 'CTE' ORIGEM, N.ID_CTE DOCUMENTO, N.NUMERO_CTE NUMERO, LEFT(TRIM(IFNULL(S.SERIE, '')), 10) SERIE, DATE_FORMAT(N.DATA_SAIDA_ENTRADA, '%Y-%m-%d') DATA_SAIDA_ENTRADA,
	IF(N.CANCELADA = 'S' OR N.SITUACAO_CTE = 'C', 'S', 'N') CANCELADO, IFNULL(N.TOTAL_PRESTACAO_SERVICO, 0) TOTAL, IFNULL(N.VALOR_ICMS, 0) ICMS, 0 ICMS_ST, 0 IPI, 0 ITENS,
	CRC32(CONCAT_WS('|', N.CFOP, N.COD_CST, N.VALOR_BC_ICMS, N.ALIQ_ICMS)) RESUMO_ITENS
	FROM ${PRI()}.cad_cte N JOIN ${PRI()}.series S ON S.CODIGO = N.LIG_ID_SERIE AND S.FILIAL = N.LIG_ID_FILIAL`;
const DO_MES_CTE = "N.LIG_ID_FILIAL = :filial AND N.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate AND S.GERAR = 'S' AND N.NUMERO_CTE <> 0";

/** Documentos do mês, como estão agora. */
async function atuais({ filial, de, ate }, transaction) {
	const repl = { filial, de, ate };
	return [...await b.consultar(`${SELECT_NOTA()} WHERE ${DO_MES_NOTA}`, repl, transaction), ...await b.consultar(`${SELECT_CTE()} WHERE ${DO_MES_CTE}`, repl, transaction)];
}

/** Troca a foto do mês. Devolve a quantidade de documentos. */
async function gravarFoto(id, lista, transaction) {
	await b.executar(`DELETE FROM ${PRI()}.fiscal_fechamento_documento WHERE FECHAMENTO_ID = :id`, { id }, transaction);
	for (let i = 0; i < lista.length; i += LOTE) {
		const linhas = lista.slice(i, i + LOTE).map((d) => [id, ...COLUNAS.map((c) => d[c])]);
		await b.executar(`INSERT INTO ${PRI()}.fiscal_fechamento_documento (FECHAMENTO_ID, ${COLUNAS.join(', ')}) VALUES :linhas`, { linhas }, transaction);
	}
	return lista.length;
}

const CAMPOS = [['TOTAL', 'Total'], ['ICMS', 'ICMS'], ['ICMS_ST', 'ICMS ST'], ['IPI', 'IPI']];
const moeda = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (d) => String(d || '').split('-').reverse().join('/');
const chave = (d) => `${d.ORIGEM}|${n(d.DOCUMENTO)}`;

/**
 * Compara a foto com o mês atual. fora: os documentos da foto que saíram do mês mas ainda existem (com a data de agora).
 * Devolve [{ tipo: 'MUDOU' | 'ENTROU' | 'SAIU', origem, documento, numero, serie, data, mudancas: [texto] }].
 */
function comparar(foto, agora, fora = []) {
	const [antes, depois, sairam] = [foto, agora, fora].map((l) => new Map(l.map((d) => [chave(d), d])));
	const saida = [];
	const anotar = (tipo, d, mudancas) => saida.push({ tipo, origem: d.ORIGEM, documento: n(d.DOCUMENTO), numero: n(d.NUMERO), serie: d.SERIE, data: d.DATA_SAIDA_ENTRADA, total: n(d.TOTAL), mudancas });
	for (const [k, a] of antes) {
		const d = depois.get(k);
		if (!d) {
			const onde = sairam.get(k);
			const outroMes = onde && onde.DATA_SAIDA_ENTRADA !== a.DATA_SAIDA_ENTRADA;
			anotar('SAIU', a, [!onde ? 'Excluído depois do fechamento' : outroMes ? `Data de saída ou entrada mudou para ${dataBr(onde.DATA_SAIDA_ENTRADA)}` : 'Não entra mais na escrita fiscal do mês']);
			continue;
		}
		const mudancas = [];
		if (a.CANCELADO !== d.CANCELADO) mudancas.push(d.CANCELADO === 'S' ? 'Cancelado depois do fechamento' : 'Cancelamento desfeito');
		if (n(a.NUMERO) !== n(d.NUMERO) || a.SERIE !== d.SERIE) mudancas.push(`Número: de ${n(a.NUMERO)}/${a.SERIE} para ${n(d.NUMERO)}/${d.SERIE}`);
		if (a.DATA_SAIDA_ENTRADA !== d.DATA_SAIDA_ENTRADA) mudancas.push(`Data: de ${dataBr(a.DATA_SAIDA_ENTRADA)} para ${dataBr(d.DATA_SAIDA_ENTRADA)}`);
		for (const [c, rotulo] of CAMPOS) if (centavos(a[c]) !== centavos(d[c])) mudancas.push(`${rotulo}: de ${moeda(a[c])} para ${moeda(d[c])}`);
		if (n(a.ITENS) !== n(d.ITENS)) mudancas.push(`Itens: de ${n(a.ITENS)} para ${n(d.ITENS)}`);
		else if (String(a.RESUMO_ITENS) !== String(d.RESUMO_ITENS)) mudancas.push('Produto, CFOP, CST ou imposto de algum item');
		if (mudancas.length) anotar('MUDOU', d, mudancas);
	}
	for (const [k, d] of depois) if (!antes.has(k)) anotar('ENTROU', d, ['Entrou no mês depois do fechamento']);
	return saida.sort((x, y) => String(x.data).localeCompare(String(y.data)) || x.numero - y.numero);
}

/** O que mudou desde o fechamento. ctx: { filial, de, ate }. */
async function mudancas(id, ctx) {
	const foto = await b.consultar(`SELECT ${COLUNAS.map((c) => (c === 'DATA_SAIDA_ENTRADA' ? `DATE_FORMAT(${c}, '%Y-%m-%d') ${c}` : c)).join(', ')} FROM ${PRI()}.fiscal_fechamento_documento WHERE FECHAMENTO_ID = :id`, { id });
	const agora = await atuais(ctx);
	const presentes = new Set(agora.map(chave));
	const faltam = (origem) => foto.filter((d) => d.ORIGEM === origem && !presentes.has(chave(d))).map((d) => n(d.DOCUMENTO));
	const [notas, ctes] = [faltam('NOTA'), faltam('CTE')];
	const fora = [
		...(notas.length ? await b.consultar(`${SELECT_NOTA()} WHERE N.CODIGO IN (:notas)`, { notas }) : []),
		...(ctes.length ? await b.consultar(`${SELECT_CTE()} WHERE N.ID_CTE IN (:ctes)`, { ctes }) : []),
	];
	return comparar(foto, agora, fora);
}

module.exports = { atuais, gravarFoto, comparar, mudancas };
