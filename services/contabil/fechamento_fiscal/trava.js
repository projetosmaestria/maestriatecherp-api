const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Trava do mês fiscal fechado (docs/contador/01_decisoes.md, etapa 5): a única verificação usada por quem grava em algo que
 * entra na escrita fiscal do mês. Chame dentro da transação da gravação, antes de gravar.
 *
 *   await trava.exigirAberto([{ filial, data }], 'corrigir a nota', (m) => new ErroX('em_uso', m), transaction);
 *
 * Cada período tem a filial e: data ou mes ('AAAA-MM...'), ou inicio e fim. Sem as tabelas, nenhum mês está fechado.
 */

const TABELA = () => `${bancoEmpresa.banco('principal')}.fiscal_fechamento`;
const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE/i.test(String(e && e.message));
/** 'AAAA-MM' de uma data em texto ou Date. */
const mesDe = (v) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 7);
const mesBr = (m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;

function normalizar(periodos) {
	const unicos = new Map();
	for (const p of periodos) {
		const [de, ate] = [mesDe(p.inicio ?? p.data ?? p.mes), mesDe(p.fim ?? p.data ?? p.mes)];
		if (Number(p.filial) > 0 && /^\d{4}-\d{2}$/.test(de) && /^\d{4}-\d{2}$/.test(ate)) unicos.set(`${Number(p.filial)}|${de}|${ate}`, { filial: Number(p.filial), de: `${de}-01`, ate: `${ate}-01` });
	}
	return [...unicos.values()];
}

/** Meses fechados dentro dos períodos: [{ filial, mes: 'AAAA-MM' }]. Na transação, espera um fechamento em andamento. */
async function fechados(periodos, transaction) {
	const lista = normalizar(periodos);
	if (!lista.length) return [];
	const repl = Object.assign({}, ...lista.map((p, i) => ({ [`f${i}`]: p.filial, [`d${i}`]: p.de, [`a${i}`]: p.ate })));
	try {
		return (await b.consultar(`SELECT FILIAL filial, DATE_FORMAT(COMPETENCIA, '%Y-%m') mes, SITUACAO situacao FROM ${TABELA()}
			WHERE ${lista.map((p, i) => `(FILIAL = :f${i} AND COMPETENCIA BETWEEN :d${i} AND :a${i})`).join(' OR ')} ORDER BY COMPETENCIA, FILIAL${transaction ? ' LOCK IN SHARE MODE' : ''}`, repl, transaction))
			.filter((l) => l.situacao === 'FECHADO').map((l) => ({ filial: Number(l.filial), mes: l.mes }));
	} catch (e) {
		if (semTabela(e)) return [];
		throw e;
	}
}

function mensagem(lista, acao) {
	const nomes = lista.slice(0, 5).map((l) => `${mesBr(l.mes)} (empresa ${l.filial})`);
	if (lista.length > 5) nomes.push(`mais ${lista.length - 5}`);
	return `Mês fiscal fechado: ${nomes.join(', ')}. Para ${acao}, reabra o mês em Contábil e Escrita > Gerar e conferir SPED > Conferência do mês.`;
}

/** Lança criarErro(mensagem) se algum dos meses estiver fechado. acao: verbo no infinitivo ("corrigir a nota"). */
async function exigirAberto(periodos, acao, criarErro, transaction) {
	const lista = await fechados(periodos, transaction);
	if (lista.length) throw criarErro(mensagem(lista, acao));
}

module.exports = { TABELA, semTabela, mesDe, mesBr, fechados, exigirAberto };
