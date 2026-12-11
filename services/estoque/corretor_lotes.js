const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { quantidadeNoSetor } = require('./movimento');

/*
 * CORRETOR DE LOTES/SÉRIES: apuração (somente leitura). A gravação é da rotina única (movimento.js:
 * corrigirSaldosLotes e vincularLotesMovimento), chamada por controllers/compra/corretor_lotes.js.
 *
 * Desktop: _Shared/forms_cadastro/u_cadastroCorretorLotesSeries.pas (Compras > Estoque > Corretor Lotes/Séries). O
 * desktop adivinhava o setor do lote pela última entrada em nota e pela existência de uma saída em nota; aqui
 * (decisões de 10/12/2026):
 *   1. saldo do lote no setor = entradas − saídas dos movimentos de lote (mvto_lotes_series ligado ao movimento do produto,
 *      todos os tipos: nota, produção, transferência, requisição, acerto, balanço, corretor...). A quantidade de cada lote
 *      vai para a unidade do setor pela mesma fórmula da rotina (quantidadeNoSetor, repartida entre os lotes do movimento
 *      na proporção de cada um), para a soma dos lotes andar junto com o saldo do produto. Linha antiga de lote sem setor
 *      ou sem sentido vale para a ponta do movimento (como o estorno da rotina). Movimento cancelado, sem saldo (X) ou
 *      de inventário (I) não conta.
 *   3a. só os lotes com algum movimento são corrigidos; lote sem movimento nenhum fica como está e aparece marcado.
 *   7. movimentos E/S do produto sem lote ligado (todos os tipos que registram lote), para ligar pela rotina.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const igual = (a, b) => Math.abs(numero(a) - numero(b)) < 0.0000001;
const dataIso = (v) => {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
	const t = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : null;
};

/** Até quantas linhas com diferença uma correção grava (decisão 13) e quantos movimentos sem lote a lista traz. */
const LIMITE = 5000;

const MOVIMENTO_VALIDO = "m.ENT_SAI IN ('E', 'S') AND IFNULL(m.CANCELADA, 'N') <> 'S' AND m.TIPO <> 'I' AND m.SETOR > 0";
const TIPOS_COM_LOTE = ['A', 'B', 'E', 'F', 'P', 'PU', 'PP', 'PSD', 'PST', 'R', 'C', 'Q', 'T', 'J'];
// A mesma ponta do movimento (setor e E/S); as linhas antigas sem SETOR valem para as duas (FILTRO_PONTA da rotina)
const MESMA_PONTA = '(l.SETOR IS NULL OR l.SETOR = 0 OR (l.SETOR = m.SETOR AND (l.ENT_SAI IS NULL OR l.ENT_SAI = m.ENT_SAI)))';

/** Produto do corretor: código, descrição e se controla lote/série. */
async function produtoDoCorretor(produto, transaction) {
	const [p] = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, CONTR_LOTE_SERIE controla
		FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto }, transaction);
	if (!p) return null;
	return { codigo: numero(p.codigo), descricao: p.descricao || '', controla: String(p.controla || '').toUpperCase() === 'S' };
}

/** Tipo do controle de lote/série dos Parâmetros do sistema (L, S ou A; L quando vazio). */
async function tipoControle() {
	const [p] = await consultar(`SELECT CONTR_LOTE_SERIE tipo FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	const t = String((p && p.tipo) || 'L').toUpperCase();
	return ['L', 'S', 'A'].includes(t) ? t : 'L';
}

/** Saldo do produto e unidade (fórmula da rotina) de cada setor: Map setor → { saldo, calc }. */
async function linhasDosSetores(produto, setores, transaction) {
	const mapa = new Map();
	if (!setores.length) return mapa;
	const linhas = await consultar(`SELECT ps.SETOR setor, ps.ESTOQUE saldo, u.FATOR_QTDE fator, u.PADR_ENT padr_ent, u.PADR_SAI padr_sai, TRIM(u.SIGLA) sigla
		FROM ${PRI()}.prod_setor ps LEFT JOIN ${PUB()}.unid_prod u ON u.CODIGO = ps.ID_UNID_PROD
		WHERE ps.PRODUTO = :produto AND ps.SETOR IN (:setores) AND ps.LIG_COD_REFERENCIA = 0`, { produto, setores }, transaction);
	for (const l of linhas) {
		mapa.set(numero(l.setor), {
			saldo: arred(l.saldo), sigla: l.sigla || '',
			calc: { existe: true, fatorUnidade: numero(l.fator), padrEnt: l.padr_ent || null, padrSai: l.padr_sai || null },
		});
	}
	return mapa;
}

/**
 * Apuração dos saldos dos lotes do produto nos setores escolhidos.
 *   setores: códigos dos setores a conferir (já limitados às empresas liberadas pelo chamador)
 * Devolve { linhas: [{ setor, lote_serie, lote, serie, validade, atual, calculado, diferenca, situacao }],
 *   setores: [{ setor, saldo_produto, soma_atual, soma_depois }], totais }.
 *   situacao: 'corrigir' (tem movimento e o saldo difere), 'ok' ou 'sem_movimento' (lote sem movimento nenhum: fica como está).
 */
async function apurar({ produto, setores = [], transaction } = {}) {
	produto = numero(produto);
	setores = [...new Set((setores || []).map(numero).filter((s) => s > 0))];
	if (!produto || !setores.length) return { linhas: [], setores: [], totais: { corrigir: 0, sem_movimento: 0, ok: 0 } };

	// Lotes ligados a movimentos válidos do produto (em qualquer setor: "sem movimento" é do lote, não do setor)
	const movs = await consultar(`SELECT m.CODIGO mvto, m.SETOR setor, m.ENT_SAI ent_sai, m.QUANTIDADE quantidade, m.FATOR_QTDE fator,
			l.LOTE_SERIE lote_serie, ABS(l.QUANTIDADE) qtd_lote
		FROM ${PRI()}.mvto_produtos m
		JOIN ${PRI()}.mvto_lotes_series l ON l.CHAVE_MVTO = m.CHAVE_MVTO AND l.ITEM = m.ITEM AND l.TIPO = m.TIPO AND ${MESMA_PONTA}
		JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = l.LOTE_SERIE AND ls.PRODUTO = m.PRODUTO
		WHERE m.PRODUTO = :produto AND ${MOVIMENTO_VALIDO}`, { produto }, transaction);
	const comMovimento = new Set(movs.map((m) => numero(m.lote_serie)));

	const setoresMovs = [...new Set(movs.map((m) => numero(m.setor)))].filter((s) => setores.includes(s));
	const linhasSetor = await linhasDosSetores(produto, [...new Set([...setores, ...setoresMovs])], transaction);

	// Movimento → lotes, para repartir a quantidade do setor na proporção de cada lote (repartir da rotina)
	const porMvto = new Map();
	for (const m of movs) {
		if (!setores.includes(numero(m.setor))) continue;
		if (!porMvto.has(m.mvto)) porMvto.set(m.mvto, { m, lotes: [] });
		porMvto.get(m.mvto).lotes.push({ lote: numero(m.lote_serie), qtd: numero(m.qtd_lote) });
	}
	const calculado = new Map();
	for (const { m, lotes } of porMvto.values()) {
		const setor = numero(m.setor);
		const fator = numero(m.fator) || 1;
		const qDoc = Math.abs(numero(m.quantidade)) / fator;
		const linha = linhasSetor.get(setor);
		const qSetor = quantidadeNoSetor({ quantidade: qDoc, fatorMovimento: fator, entSai: m.ent_sai, linha: linha ? linha.calc : {} });
		const total = qDoc || lotes.reduce((s, l) => s + l.qtd, 0) || 1;
		const sinal = m.ent_sai === 'E' ? 1 : -1;
		for (const l of lotes) {
			const chave = `${setor}:${l.lote}`;
			calculado.set(chave, arred((calculado.get(chave) || 0) + sinal * (qSetor * l.qtd) / total));
		}
	}

	const atuais = await consultar(`SELECT lss.SETOR setor, lss.LOTE_SERIE lote_serie, lss.ESTOQUE estoque
		FROM ${PRI()}.lote_serie_setor lss JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = lss.LOTE_SERIE AND ls.PRODUTO = :produto
		WHERE lss.SETOR IN (:setores)`, { produto, setores }, transaction);
	const atual = new Map(atuais.map((a) => [`${numero(a.setor)}:${numero(a.lote_serie)}`, arred(a.estoque)]));

	const cadastro = await consultar(`SELECT CODIGO codigo, TRIM(LOTE) lote, TRIM(SERIE) serie, DATA_VALID validade
		FROM ${PUB()}.lotes_series WHERE PRODUTO = :produto`, { produto }, transaction);
	const lotes = new Map(cadastro.map((c) => [numero(c.codigo), c]));
	const nomes = new Map((await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial FROM ${PRI()}.setores WHERE CODIGO IN (:setores)`, { setores }, transaction))
		.map((s) => [numero(s.codigo), s]));

	const linhas = [];
	for (const chave of new Set([...calculado.keys(), ...atual.keys()])) {
		const [setor, lote] = chave.split(':').map(Number);
		const a = atual.get(chave) || 0;
		const temMov = comMovimento.has(lote);
		const c = temMov ? (calculado.get(chave) || 0) : a;
		if (!temMov && igual(a, 0)) continue;
		if (temMov && igual(a, 0) && igual(c, 0)) continue;
		const cad = lotes.get(lote) || {};
		const s = nomes.get(setor) || {};
		linhas.push({
			setor, setor_nome: s.nome || '', filial: numero(s.filial), lote_serie: lote, lote: cad.lote || '', serie: cad.serie || '', validade: dataIso(cad.validade),
			existe: atual.has(chave), atual: a, calculado: c, diferenca: arred(c - a),
			situacao: !temMov ? 'sem_movimento' : (igual(a, c) ? 'ok' : 'corrigir'),
		});
	}
	linhas.sort((x, y) => (x.setor_nome || '').localeCompare(y.setor_nome || '') || x.setor - y.setor
		|| `${x.lote} ${x.serie}`.localeCompare(`${y.lote} ${y.serie}`, 'pt-BR', { numeric: true }) || x.lote_serie - y.lote_serie);

	const resumo = setores.filter((s) => nomes.has(s)).map((setor) => {
		const daqui = linhas.filter((l) => l.setor === setor);
		const linha = linhasSetor.get(setor);
		const somaAtual = arred(daqui.reduce((t, l) => t + l.atual, 0));
		const somaDepois = arred(daqui.reduce((t, l) => t + l.calculado, 0));
		const saldo = linha ? linha.saldo : 0;
		return {
			setor, setor_nome: (nomes.get(setor) || {}).nome || '', filial: numero((nomes.get(setor) || {}).filial), unidade: linha ? linha.sigla : '',
			saldo_produto: saldo, soma_atual: somaAtual, soma_depois: somaDepois, diferenca_depois: arred(saldo - somaDepois),
		};
	}).filter((r) => r.saldo_produto || r.soma_atual || r.soma_depois);

	const totais = { corrigir: 0, sem_movimento: 0, ok: 0 };
	for (const l of linhas) totais[l.situacao] += 1;
	return { linhas, setores: resumo, totais };
}

/**
 * Movimentos E/S do produto sem lote/série ligado, nos setores escolhidos (decisão 7), do mais antigo para o mais novo
 * (ligar as entradas antes das saídas). Filtros: data_inicial, data_final (DATA_MVTO), ent_sai (E | S), tipo.
 * Devolve { total, data: [{ codigo, chave, item, tipo, ent_sai, setor, setor_nome, data, quantidade, unidade }] }.
 */
async function movimentosSemLote({ produto, setores = [], dataInicial = '', dataFinal = '', entSai = '', tipo = '', limite = LIMITE } = {}) {
	produto = numero(produto);
	setores = [...new Set((setores || []).map(numero).filter((s) => s > 0))];
	if (!produto || !setores.length) return { total: 0, data: [] };
	const r = { produto, setores, tipos: TIPOS_COM_LOTE };
	let filtro = '';
	if (dataIso(dataInicial)) { filtro += ' AND m.DATA_MVTO >= :dataInicial'; r.dataInicial = dataIso(dataInicial); }
	if (dataIso(dataFinal)) { filtro += ' AND m.DATA_MVTO <= :dataFinal'; r.dataFinal = dataIso(dataFinal); }
	if (['E', 'S'].includes(String(entSai).toUpperCase())) { filtro += ' AND m.ENT_SAI = :entSai'; r.entSai = String(entSai).toUpperCase(); }
	if (TIPOS_COM_LOTE.includes(String(tipo).toUpperCase())) { filtro += ' AND m.TIPO = :tipo'; r.tipo = String(tipo).toUpperCase(); }
	const base = `FROM ${PRI()}.mvto_produtos m
		WHERE m.PRODUTO = :produto AND ${MOVIMENTO_VALIDO} AND m.SETOR IN (:setores) AND m.TIPO IN (:tipos)${filtro}
		AND NOT EXISTS (SELECT 1 FROM ${PRI()}.mvto_lotes_series l WHERE l.CHAVE_MVTO = m.CHAVE_MVTO AND l.ITEM = m.ITEM AND l.TIPO = m.TIPO AND ${MESMA_PONTA})`;
	const [t] = await consultar(`SELECT COUNT(*) total ${base}`, r);
	const data = await consultar(`SELECT m.CODIGO codigo, m.CHAVE_MVTO chave, m.ITEM item, m.TIPO tipo, m.ENT_SAI ent_sai, m.SETOR setor,
			(SELECT TRIM(s.NOME) FROM ${PRI()}.setores s WHERE s.CODIGO = m.SETOR) setor_nome, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data,
			ABS(m.QUANTIDADE) / IFNULL(NULLIF(m.FATOR_QTDE, 0), 1) quantidade, TRIM(m.UNIDADE) unidade
		${base} ORDER BY m.DATA_MVTO, m.CODIGO LIMIT ${Math.max(1, Math.min(numero(limite) || LIMITE, LIMITE))}`, r);
	return {
		total: numero(t && t.total),
		data: data.map((d) => ({ ...d, codigo: numero(d.codigo), chave: numero(d.chave), item: numero(d.item), setor: numero(d.setor), quantidade: arred(d.quantidade) })),
	};
}

module.exports = { apurar, movimentosSemLote, produtoDoCorretor, tipoControle, LIMITE, TIPOS_COM_LOTE };
