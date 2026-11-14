const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const config = require('./config');
const regras = require('./regras');

/*
 * Avaliação de fornecedores: fechamento do período (principal.fornecedor_avaliacao_periodo). Para um mês de referência
 * (o corrente vai até hoje), calcula por fornecedor e categoria o IQF da janela móvel (parâmetros), com as notas
 * manuais e as ocorrências da janela, e o geral (CATEGORIA_ID = 0). Grava o detalhe (JSON) usado em "como foi calculado".
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const consultar = (sql, replacements = {}) => db.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db.query(sql, { replacements });
const pad2 = (x) => String(x).padStart(2, '0');

/** Fim do período (AAAA-MM-DD): último dia do mês ou hoje, se for o mês corrente. */
function fimDoPeriodo(periodo, hoje = new Date()) {
	const [a, m] = periodo.split('-').map(Number);
	const ultimo = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
	const hojeIso = `${hoje.getFullYear()}-${pad2(hoje.getMonth() + 1)}-${pad2(hoje.getDate())}`;
	return ultimo > hojeIso ? hojeIso : ultimo;
}

/** Início da janela: N meses antes do fim (no dia seguinte), nunca antes da data de início do parâmetro. */
function inicioDaJanela(fim, meses, inicioParametro) {
	const d = new Date(`${fim}T12:00:00Z`);
	d.setUTCMonth(d.getUTCMonth() - meses);
	d.setUTCDate(d.getUTCDate() + 1);
	const ini = d.toISOString().slice(0, 10);
	return inicioParametro && inicioParametro > ini ? inicioParametro : ini;
}

const periodoAtual = (hoje = new Date()) => `${hoje.getFullYear()}-${pad2(hoje.getMonth() + 1)}`;

/**
 * Calcula e grava o período. { periodo: 'AAAA-MM' (padrão: mês corrente), fornecedores: [códigos] (padrão: todos com
 * recebimento na janela) }. Devolve { periodo, fornecedores }.
 */
async function fechar({ periodo = periodoAtual(), fornecedores = null } = {}) {
	const par = await config.parametros();
	if (!par.ativa || !par.inicio) return { periodo, fornecedores: 0 };
	const param = await config.parametrizacao();
	const fim = fimDoPeriodo(periodo);
	const inicio = inicioDaJanela(fim, par.janela, par.inicio);
	if (inicio > fim) return { periodo, fornecedores: 0 };
	const repl = { inicio, fim };
	const filtroForn = fornecedores && fornecedores.length ? ' AND FORNECEDOR IN (:fornecedores)' : '';
	if (filtroForn) repl.fornecedores = fornecedores;

	const [itens, notas, ocorrencias] = await Promise.all([
		consultar(`SELECT FORNECEDOR fornecedor, CATEGORIA_ID categoria_id,
				IF(DATA_PREVISTA > '1900-01-01', DATE_FORMAT(DATA_PREVISTA, '%Y-%m-%d'), NULL) data_prevista,
				DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%d') data_entrega, DIAS_ATRASO dias_atraso, ATRASO_EMPRESA atraso_empresa, COMPLETO completo,
				QTD_RECEBIDA qtd_recebida, QTD_REJEITADA qtd_rejeitada, ITENS_DIVERGENTES itens_divergentes, FORA_PEDIDO fora_pedido,
				AVARIAS avarias, VALOR valor, NOTA_PRECO nota_preco, PRECO_RELATIVO preco_relativo, PEDIDO pedido
			FROM ${PRI()}.fornecedor_avaliacao_item
			WHERE DATA_ENTREGA BETWEEN :inicio AND :fim${filtroForn}`, repl),
		consultar(`SELECT FORNECEDOR fornecedor, PEDIDO pedido, TIPO tipo, NOTA nota FROM ${PRI()}.fornecedor_avaliacao_nota
			WHERE DATE(DATA) BETWEEN :inicio AND :fim${filtroForn}`, repl),
		consultar(`SELECT FORNECEDOR fornecedor, PEDIDO pedido, TIPO tipo, GRAVIDADE gravidade FROM ${PRI()}.fornecedor_ocorrencia
			WHERE DATA BETWEEN :inicio AND :fim AND TIPO IN ('NAO_CONFORMIDADE', 'RECLAMACAO', 'FRAUDE')${filtroForn}`, repl),
	]);
	const lista = fornecedores && fornecedores.length ? fornecedores.map(Number) : [...new Set(itens.map((i) => Number(i.fornecedor)))];
	// O período é regravado inteiro (fornecedor que saiu da janela não fica com nota antiga)
	await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_periodo WHERE PERIODO = :periodo${filtroForn}`, { periodo, fornecedores });
	const categorias = new Map(param.categorias.map((c) => [c.id, c]));
	for (const forn of lista) {
		const doForn = itens.filter((i) => Number(i.fornecedor) === forn);
		const porCat = [];
		for (const catId of [...new Set(doForn.map((i) => Number(i.categoria_id)))]) {
			const c = categorias.get(catId);
			if (!c) continue;
			const its = doForn.filter((i) => Number(i.categoria_id) === catId);
			const pedidos = new Set(its.map((i) => Number(i.pedido)));
			const r = regras.calcular({
				itens: its,
				notas: notas.filter((x) => Number(x.fornecedor) === forn && (!Number(x.pedido) || pedidos.has(Number(x.pedido)))),
				// Ocorrência de um pedido conta só nas categorias desse pedido; sem pedido, em todas (fraude vale sempre)
				ocorrencias: ocorrencias.filter((x) => Number(x.fornecedor) === forn
					&& (!Number(x.pedido) || pedidos.has(Number(x.pedido)) || String(x.tipo).toUpperCase() === 'FRAUDE')),
				cfg: { pesos: c.pesos, faixas: param.faixas, tolerancia: par.tolerancia, pesoRecentes: par.pesoRecentes, minimo: par.minimo, referencia: fim },
			});
			porCat.push({ ...r, categoria_id: catId, nome: c.nome });
			await gravarPeriodo(forn, catId, periodo, r, { inicio, fim });
		}
		const geral = porCat.length ? regras.combinar(porCat, { minimo: par.minimo, faixas: param.faixas })
			: regras.calcular({ itens: [], ocorrencias: ocorrencias.filter((x) => Number(x.fornecedor) === forn), cfg: { minimo: par.minimo, faixas: param.faixas } });
		await gravarPeriodo(forn, 0, periodo, geral, { inicio, fim });
	}
	return { periodo, fornecedores: lista.length, inicio, fim };
}

async function gravarPeriodo(fornecedor, categoria, periodo, r, janela) {
	const notas = r.notas || {};
	await executar(`INSERT INTO ${PRI()}.fornecedor_avaliacao_periodo
		(FORNECEDOR, CATEGORIA_ID, PERIODO, RECEBIMENTOS, OTD, OTIF, ATRASO_MEDIO, ACEITACAO, NOTA_QUALIDADE, NOTA_PRAZO, NOTA_PRECO,
		 NOTA_ATENDIMENTO, NOTA_CONFORMIDADE, IQF, CLASSE, SITUACAO, ELIMINATORIO, DETALHE, CALCULADO_EM)
		VALUES (:fornecedor, :categoria, :periodo, :recebimentos, :otd, :otif, :atraso, :aceitacao, :qualidade, :prazo, :preco,
		 :atendimento, :conformidade, :iqf, :classe, :situacao, :eliminatorio, :detalhe, NOW())
		ON DUPLICATE KEY UPDATE RECEBIMENTOS = VALUES(RECEBIMENTOS), OTD = VALUES(OTD), OTIF = VALUES(OTIF), ATRASO_MEDIO = VALUES(ATRASO_MEDIO),
		 ACEITACAO = VALUES(ACEITACAO), NOTA_QUALIDADE = VALUES(NOTA_QUALIDADE), NOTA_PRAZO = VALUES(NOTA_PRAZO), NOTA_PRECO = VALUES(NOTA_PRECO),
		 NOTA_ATENDIMENTO = VALUES(NOTA_ATENDIMENTO), NOTA_CONFORMIDADE = VALUES(NOTA_CONFORMIDADE), IQF = VALUES(IQF), CLASSE = VALUES(CLASSE),
		 SITUACAO = VALUES(SITUACAO), ELIMINATORIO = VALUES(ELIMINATORIO), DETALHE = VALUES(DETALHE), CALCULADO_EM = VALUES(CALCULADO_EM)`, {
		fornecedor, categoria, periodo, recebimentos: r.recebimentos || 0, otd: r.otd, otif: r.otif, atraso: r.atraso_medio, aceitacao: r.aceitacao,
		qualidade: notas.qualidade ?? null, prazo: notas.prazo ?? null, preco: notas.preco ?? null, atendimento: notas.atendimento ?? null,
		conformidade: notas.conformidade ?? null, iqf: r.iqf, classe: r.classe || '', situacao: r.situacao || 'O',
		eliminatorio: String(r.eliminatorio || '').slice(0, 255), detalhe: JSON.stringify({ ...(r.detalhe || {}), janela }),
	});
}

/** Meses (AAAA-MM) de um mês até o corrente, no máximo 60. */
function mesesDesde(desde, hoje = new Date()) {
	const lista = [];
	const d = new Date(`${String(desde).slice(0, 7)}-01T12:00:00Z`);
	const fim = periodoAtual(hoje);
	while (lista.length < 60) {
		const p = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
		if (p > fim) break;
		lista.push(p);
		d.setUTCMonth(d.getUTCMonth() + 1);
	}
	return lista;
}

/**
 * Recalcula um fornecedor depois de uma mudança que afeta a nota (ocorrência, nota manual, justificativa de atraso):
 * do mês da data informada (nunca antes do início do parâmetro) até o mês corrente — a janela móvel de cada mês
 * seguinte também enxerga a mudança. Não faz nada com a avaliação desligada.
 */
async function recalcularFornecedor(fornecedor, desde) {
	const par = await config.parametros();
	if (!par.ativa || !par.inicio || !(Number(fornecedor) > 0)) return 0;
	let inicio = desde && /^\d{4}-\d{2}/.test(String(desde)) ? String(desde).slice(0, 10) : periodoAtual();
	if (inicio < par.inicio) inicio = par.inicio;
	const meses = mesesDesde(inicio);
	for (const periodo of meses) await fechar({ periodo, fornecedores: [Number(fornecedor)] });
	return meses.length;
}

module.exports = { fechar, fimDoPeriodo, inicioDaJanela, periodoAtual, mesesDesde, recalcularFornecedor };
