const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { PRI, dataSql } = require('./leitura');
const { n } = require('./regras');

/*
 * Bloco K com a produção: leitura das ordens e dos lotes de montagem do mês, com os movimentos de estoque deles até o fim do
 * mês (na unidade base). P = entrada do produzido; PU, PP, PST = saídas; PSD e PED = devoluções, que abatem o consumo.
 * O movimento do lote de montagem tem LOTE_MONTAGEM_ID; o da ordem, não. Linhas com quantidade zero, que o desktop grava,
 * não contam. Só setores da empresa, sem os de dropship, como nos saldos.
 */

const PROD = bancoEmpresa.banco('producao');
const TIPOS = "'P', 'PU', 'PP', 'PSD', 'PST', 'PED'";
const DA_PRODUCAO = `m.TIPO IN (${TIPOS}) AND m.ENT_SAI IN ('E', 'S') AND m.QUANTIDADE <> 0 AND IFNULL(m.CANCELADA, 'N') <> 'S' AND m.PRODUTO > 0`;
const LOTE = 500;
const valida = (c) => `IF(${c} > '1900-01-01', ${dataSql(c)}, NULL)`;

async function emLotes(ids, consultar) {
	const saida = [];
	for (let i = 0; i < ids.length; i += LOTE) saida.push(...await consultar(ids.slice(i, i + LOTE)));
	return saida;
}

/** Documentos com movimento no mês, com a empresa dos setores: Map chave → tem setor da empresa. */
async function documentosDoMes(filial, ini, fim, deLote, transaction) {
	const linhas = await b.consultar(`SELECT m.CHAVE_MVTO chave, COUNT(*) movimentos, MAX(s.FILIAL = :filial) da_empresa FROM ${PRI}.mvto_produtos m LEFT JOIN ${PRI}.setores s ON s.CODIGO = m.SETOR
		WHERE m.DATA_MVTO BETWEEN :ini AND :fim AND ${DA_PRODUCAO} AND m.LOTE_MONTAGEM_ID IS ${deLote ? 'NOT ' : ''}NULL GROUP BY m.CHAVE_MVTO`, { filial, ini, fim }, transaction);
	return new Map(linhas.map((l) => [n(l.chave), { movimentos: n(l.movimentos), daEmpresa: n(l.da_empresa) === 1 }]));
}

async function movimentosDe(ids, filial, fim, deLote, transaction) {
	const linhas = await emLotes(ids, (parte) => b.consultar(`SELECT m.CHAVE_MVTO chave, m.ITEM item, m.TIPO tipo, m.PRODUTO produto, ${dataSql('m.DATA_MVTO')} data, SUM(IF(m.ENT_SAI = 'E', m.QUANTIDADE, -m.QUANTIDADE)) quantidade,
			IF(s.FILIAL = :filial AND IFNULL(s.DROPSHIP, 'N') <> 'S', 1, 0) do_setor
		FROM ${PRI}.mvto_produtos m LEFT JOIN ${PRI}.setores s ON s.CODIGO = m.SETOR
		WHERE m.CHAVE_MVTO IN (:parte) AND m.DATA_MVTO <= :fim AND ${DA_PRODUCAO} AND m.LOTE_MONTAGEM_ID IS ${deLote ? 'NOT ' : ''}NULL
		GROUP BY m.CHAVE_MVTO, m.ITEM, m.TIPO, m.PRODUTO, m.DATA_MVTO, do_setor`, { parte, filial, fim }, transaction));
	const mapa = new Map();
	for (const l of linhas) {
		if (!mapa.has(n(l.chave))) mapa.set(n(l.chave), []);
		mapa.get(n(l.chave)).push({ item: n(l.item), tipo: l.tipo, produto: n(l.produto), data: l.data, quantidade: n(l.quantidade), doSetor: n(l.do_setor) === 1 });
	}
	return mapa;
}

/** { ordens, lotes, contagens } para producao.montarProducao. */
async function lerProducao(filial, ini, fim, transaction) {
	const doMes = await documentosDoMes(filial, ini, fim, false, transaction);
	const colunas = `CODIGO codigo, PRODUTO produto, FILIAL filial, SITUACAO situacao, ${valida('INICIO')} inicio, ${valida('TERMINO')} termino`;
	const encerradas = await b.consultar(`SELECT ${colunas} FROM ${PROD}.producoes WHERE SITUACAO = 'E' AND TERMINO >= :ini AND TERMINO < DATE_ADD(:fim, INTERVAL 1 DAY)`, { ini, fim }, transaction);
	const cabecalhos = new Map(encerradas.map((o) => [n(o.codigo), o]));
	const comMovimento = await emLotes([...doMes.keys()], (parte) => b.consultar(`SELECT ${colunas} FROM ${PROD}.producoes WHERE CODIGO IN (:parte)`, { parte }, transaction));
	comMovimento.forEach((o) => cabecalhos.set(n(o.codigo), o));
	const semOrdem = [...doMes].filter(([k, d]) => d.daEmpresa && !cabecalhos.has(k)).reduce((t, [, d]) => t + d.movimentos, 0);
	// Ordem antiga sem empresa: vale a do setor dos movimentos
	const daEmpresa = [...cabecalhos.values()].filter((o) => n(o.filial) === filial || (!n(o.filial) && (doMes.get(n(o.codigo)) || {}).daEmpresa));
	const movimentos = await movimentosDe(daEmpresa.map((o) => n(o.codigo)), filial, fim, false, transaction);
	let outraEmpresa = 0;
	const ordens = daEmpresa.map((o) => {
		const todos = movimentos.get(n(o.codigo)) || [];
		outraEmpresa += todos.filter((m) => !m.doSetor && m.data >= ini).length;
		return { codigo: n(o.codigo), produto: n(o.produto), inicio: o.inicio, termino: o.termino, encerrada: o.situacao === 'E', movimentos: todos.filter((m) => m.doSetor) };
	});

	const lotesDoMes = await documentosDoMes(filial, ini, fim, true, transaction);
	const fechados = await b.consultar(`SELECT CODIGO codigo FROM ${PRI}.cad_lote WHERE SITUACAO = 'F' AND DATA_FECHAMENTO BETWEEN :ini AND :fim`, { ini, fim }, transaction);
	const ids = [...new Set([...lotesDoMes.keys(), ...fechados.map((l) => n(l.codigo))])];
	const cabLotes = await emLotes(ids, (parte) => b.consultar(`SELECT CODIGO codigo, SITUACAO situacao, ${valida('DATA_FECHAMENTO')} termino FROM ${PRI}.cad_lote WHERE CODIGO IN (:parte)`, { parte }, transaction));
	const doLote = await movimentosDe(ids, filial, fim, true, transaction);
	const lotes = cabLotes.map((l) => ({ codigo: n(l.codigo), encerrada: l.situacao === 'F', termino: l.termino, movimentos: (doLote.get(n(l.codigo)) || []).filter((m) => m.doSetor) })).filter((l) => l.movimentos.length);
	return { ordens, lotes, contagens: { semOrdem, outraEmpresa } };
}

module.exports = { lerProducao };
