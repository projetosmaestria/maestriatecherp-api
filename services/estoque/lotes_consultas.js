const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { ErroEstoque } = require('./erro');

/*
 * Consultas de lotes/séries (somente leitura; a gravação é só pela rotina única, services/estoque/movimento.js + lotes.js).
 *
 *   await saldos(req, { produto, setor, somenteComSaldo })   lotes do produto com o saldo no setor, na ordem FEFO
 *       (validade mais próxima primeiro, sem validade no fim, desempate pelo código = ordem de cadastro), com vencido e
 *       dias para vencer; usado pelo modal compartilhado (public/dist/js/helpers/buscas/lote_serie.js) na saída e na entrada
 *   await distribuicao(req, produto)                         saldo do produto por lote/série e setor (janela "Distribuição em
 *       lotes e séries" do Mais ações de Produtos, como LotesSeriesProd.pas do desktop)
 *   await rastreio(req, id)                                   cadastro do lote, saldo por setor e os movimentos (nota,
 *       fornecedor/cliente, data, quantidade, setor, entrada/saída)
 *   sugerirFifo(lotes, quantidade) / await saldosNoSetor(produto, setor, t)   escolha automática FIFO do PPCP (desktop)
 *   sugerirFefo(lotes, quantidade, { semVencidos, dataReferencia })   escolha FEFO (validade mais próxima primeiro); com
 *       semVencidos, os lotes vencidos na data de referência (padrão: hoje) ficam de fora. Sem a opção, como antes: o
 *       vencido vem em primeiro (é o que vence antes)
 *   await saldosNoSetor(produto, setor, t, { semVencidos, dataReferencia, travar })   idem na consulta; travar = leitura
 *       com FOR UPDATE (escolha dentro da transação, depois da trava do produto no setor: services/estoque/montagem.js)
 *       producao, item = ordem de produção (e o item do empenho) que vai usar os lotes: `saldo` desconta o separado para
 *       outras ordens abertas (e outros itens dela) e vem com saldo_setor, outras e ordens
 *   await recusarSeControla(produtos, fluxo)                  422 "faça pelo SAX desktop" quando algum produto controla lote
 *       (fluxos da web que ainda não informam lotes e não passam pela rotina)
 *
 * Visibilidade por empresa: saldos e movimentos só dos setores das empresas liberadas ao usuário (utils/filiais_usuario.js).
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const PROD = () => `${bancoEmpresa.prefixo()}_producao`;
const consultar = (sql, replacements = {}) => principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v) => Math.round(numero(v) * 1e7) / 1e7;
const VALIDADE = (t = 'ls') => `IF(${t}.DATA_VALID > '1900-01-01', DATE_FORMAT(${t}.DATA_VALID, '%Y-%m-%d'), NULL)`;
const FABRICACAO = (t = 'ls') => `IF(${t}.DATA_FABRIC > '1900-01-01', DATE_FORMAT(${t}.DATA_FABRIC, '%Y-%m-%d'), NULL)`;

function hojeIso() {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Dias até a validade (negativo = vencido); null sem validade. */
function diasParaVencer(validade, hoje = hojeIso()) {
	if (!validade) return null;
	return Math.round((Date.parse(`${validade}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86400000);
}

/** Ordem FEFO (pura, para testes e para o modal): validade mais próxima primeiro, sem validade no fim, depois o código. */
function ordenarFefo(lista) {
	return [...lista].sort((a, b) => {
		if (!!a.validade !== !!b.validade) return a.validade ? -1 : 1;
		if (a.validade && b.validade && a.validade !== b.validade) return a.validade < b.validade ? -1 : 1;
		return numero(a.id) - numero(b.id);
	});
}

/** Lote vencido na data de referência (validade anterior a ela; sem validade nunca vence). */
const vencido = (validade, referencia = hojeIso()) => !!validade && String(validade).slice(0, 10) < referencia;

/**
 * Sugestão FEFO: distribui a quantidade pelos lotes na ordem, até o saldo de cada um.
 * opcoes.semVencidos: deixa de fora os lotes vencidos em opcoes.dataReferencia (AAAA-MM-DD, padrão hoje) e devolve
 * os ignorados em `vencidos` ([id]). Sem a opção o resultado é o de sempre (o vencido entra em primeiro).
 */
function sugerirFefo(lotes, quantidade, opcoes = {}) {
	const referencia = opcoes.dataReferencia || hojeIso();
	const ignorados = opcoes.semVencidos ? lotes.filter((l) => vencido(l.validade, referencia)) : [];
	const usaveis = ignorados.length ? lotes.filter((l) => !ignorados.includes(l)) : lotes;
	let falta = numero(quantidade);
	const sugestao = [];
	for (const l of ordenarFefo(usaveis)) {
		if (falta <= 0.0000001) break;
		const usar = Math.min(numero(l.saldo), falta);
		if (usar > 0) {
			sugestao.push({ id: l.id, quantidade: Math.round(usar * 1e7) / 1e7 });
			falta -= usar;
		}
	}
	const resultado = { sugestao, falta: Math.max(0, Math.round(falta * 1e7) / 1e7) };
	if (opcoes.semVencidos) resultado.vencidos = ignorados.map((l) => l.id);
	return resultado;
}

/**
 * Escolha automática do PPCP no desktop (u_selectloteserie.LoteSerieAutomatico, chamada em PCP/CadProducao.pas): FIFO
 * pela ordem da lista, que é a do código do lote (ordem de cadastro, sem ordenar por validade), até o saldo de cada um.
 * lotes: [{ id, saldo }]. Devolve { sugestao: [{ id, quantidade }], falta }.
 */
function sugerirFifo(lotes, quantidade) {
	let falta = numero(quantidade);
	const sugestao = [];
	for (const l of [...lotes].sort((a, b) => numero(a.id) - numero(b.id))) {
		if (falta <= 0.0000001) break;
		const usar = Math.min(numero(l.saldo), falta);
		if (usar > 0) {
			sugestao.push({ id: numero(l.id), quantidade: Math.round(usar * 1e7) / 1e7 });
			falta -= usar;
		}
	}
	return { sugestao, falta: Math.max(0, Math.round(falta * 1e7) / 1e7) };
}

/**
 * Lotes do produto com saldo no setor (sem filtro de empresa: o setor já foi conferido pelo chamador), ordem do código.
 * opcoes: semVencidos (sem os vencidos em dataReferencia, padrão hoje), travar (FOR UPDATE, dentro da transação) e
 * producao/item (desconta o separado para outras ordens de produção; o lote todo separado fica na lista com saldo 0).
 */
async function saldosNoSetor(produto, setor, transaction = null, opcoes = {}) {
	const replacements = { produto: numero(produto), setor: numero(setor) };
	let semVencidos = '';
	if (opcoes.semVencidos) {
		semVencidos = " AND NOT (IFNULL(ls.DATA_VALID, '0000-00-00') > '1900-01-01' AND ls.DATA_VALID < :referencia)";
		replacements.referencia = opcoes.dataReferencia || hojeIso();
	}
	const linhas = await principal.query(`SELECT ls.CODIGO id, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie, ${VALIDADE()} validade, lss.ESTOQUE saldo
		FROM ${PUB()}.lotes_series ls JOIN ${PRI()}.lote_serie_setor lss ON lss.LOTE_SERIE = ls.CODIGO AND lss.SETOR = :setor
		WHERE ls.PRODUTO = :produto AND lss.ESTOQUE > 0${semVencidos} ORDER BY ls.CODIGO${opcoes.travar && transaction ? ' FOR UPDATE' : ''}`, { type: QueryTypes.SELECT, replacements, transaction });
	const lista = linhas.map((l) => ({ ...l, id: numero(l.id), saldo: numero(l.saldo) }));
	if (!opcoes.producao || !lista.length) return lista;
	const reservas = await reservasDasProducoes({ setor, producao: opcoes.producao, item: opcoes.item, ids: lista.map((l) => l.id) }, transaction);
	return lista.map((l) => {
		const r = reservas.get(l.id) || { reservado: 0, outras: 0, ordens: '' };
		return { ...l, saldo: Math.max(0, arred(l.saldo - r.reservado)), saldo_setor: l.saldo, outras: r.outras, ordens: r.ordens };
	});
}

/** Lotes separados para as ordens de produção abertas no setor (lotes.sqlReservaProducoes): Map lote → { reservado, outras, ordens }. */
async function reservasDasProducoes({ setor, producao = 0, item = -1, ids }, transaction = null) {
	const { sqlReservaProducoes } = require('./lotes');
	const linhas = await principal.query(sqlReservaProducoes(PRI(), PROD()), {
		type: QueryTypes.SELECT, replacements: { setor: numero(setor), producao: numero(producao), item: item === undefined || item === null ? -1 : numero(item), ids }, transaction,
	});
	return new Map(linhas.map((r) => [numero(r.lote_serie), { reservado: numero(r.reservado), outras: numero(r.outras), ordens: String(r.ordens || '') }]));
}

/**
 * Separado para os pedidos de venda em aberto e as ordens de produção abertas, por lote no setor: Map lote → quantidade
 * (na unidade do setor; só os que têm reserva). Usado pelo SAX PDV, que não vende o que já foi separado.
 */
async function reservadoNoSetor(ids, setor, transaction = null) {
	const lista = [...new Set((ids || []).map(numero).filter((x) => x > 0))];
	const r = new Map();
	if (!lista.length || !numero(setor)) return r;
	const { sqlReservaPedidos } = require('./lotes');
	const pedidos = await principal.query(sqlReservaPedidos(PRI()), { type: QueryTypes.SELECT, replacements: { setor: numero(setor), orcamento: 0, ids: lista }, transaction });
	pedidos.forEach((x) => r.set(numero(x.lote_serie), Math.max(0, numero(x.reservado))));
	(await reservasDasProducoes({ setor, ids: lista }, transaction)).forEach((x, id) => r.set(id, arred((r.get(id) || 0) + x.reservado)));
	return r;
}

/** Parâmetros do sistema: tipo do controle (L/S/A) e se a validade do lote é obrigatória. */
async function configuracao() {
	let [p] = await consultar(`SELECT CONTR_LOTE_SERIE c, EXIGIR_PRAZO_VALIDADE_LOTE_MONT v FROM ${PRI()}.parametros LIMIT 1`).catch(() => [null]);
	if (!p) [p] = await consultar(`SELECT CONTR_LOTE_SERIE c FROM ${PRI()}.parametros LIMIT 1`).catch(() => [null]);
	const tipo = String((p && p.c) || 'L').toUpperCase();
	return { tipo: ['L', 'S', 'A'].includes(tipo) ? tipo : 'L', exigirValidade: String((p && p.v) || 'N').toUpperCase() === 'S' };
}

/**
 * orcamento (separação do pedido) ou producao (ordem de produção), com o setor: `saldo` passa a ser o disponível para ele
 * (saldo do setor menos o separado para os outros). Na ordem: item = o item do empenho; separacao = também desconta o
 * separado em pedidos de venda (janela Separar estoque) e devolve em `separado` o que a ordem já separou para o item.
 */
async function saldos(req, { produto, setor = 0, somenteComSaldo = false, orcamento = 0, producao = 0, item = -1, separacao = false } = {}) {
	produto = numero(produto);
	setor = numero(setor);
	orcamento = numero(orcamento);
	producao = numero(producao);
	const reserva = !!setor && !!(orcamento || producao);
	if (!produto) throw new ErroEstoque(422, 'Informe o produto.');
	const [p] = await consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, CONTR_LOTE_SERIE FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto });
	if (!p) throw new ErroEstoque(404, `Produto ${produto} não encontrado.`);
	const condFilial = await filiais.condicao(req, 's.FILIAL');
	const linhas = await consultar(`SELECT ls.CODIGO id, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie, ls.FORNECEDOR fornecedor,
			TRIM(COALESCE(NULLIF(f.NOME_FANTASIA, ''), f.RAZAO_SOCIAL, '')) fornecedor_nome,
			${FABRICACAO()} fabricacao, ${VALIDADE()} validade, COALESCE(ls.ATIVO, 'S') ativo,
			COALESCE(SUM(${setor ? 'IF(lss.SETOR = :setor, lss.ESTOQUE, 0)' : 'lss.ESTOQUE'}), 0) saldo,
			COALESCE(SUM(lss.ESTOQUE), 0) saldo_geral
		FROM ${PUB()}.lotes_series ls
		LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = ls.FORNECEDOR AND ls.FORNECEDOR > 0
		LEFT JOIN (${PRI()}.lote_serie_setor lss JOIN ${PRI()}.setores s ON s.CODIGO = lss.SETOR${condFilial})
			ON lss.LOTE_SERIE = ls.CODIGO
		WHERE ls.PRODUTO = :produto
		GROUP BY ls.CODIGO ${somenteComSaldo ? 'HAVING saldo > 0' : ''}`, { produto, setor });
	// Reservado pelos outros pedidos em aberto do setor (regra do desktop, lotes.sqlReservaPedidos) e pelas ordens de produção
	const reservado = new Map();
	const separado = new Map();
	if (reserva && linhas.length) {
		const ids = linhas.map((l) => numero(l.id));
		if (orcamento || separacao) {
			const { sqlReservaPedidos } = require('./lotes');
			const reservas = await consultar(sqlReservaPedidos(PRI()), { setor, orcamento, ids });
			reservas.forEach((r) => reservado.set(numero(r.lote_serie), Math.max(0, numero(r.reservado))));
		}
		(await reservasDasProducoes({ setor, producao, item, ids })).forEach((r, id) => reservado.set(id, (reservado.get(id) || 0) + r.reservado));
		if (producao) {
			(await consultar(`SELECT LOTE_SERIE lote, SUM(QTDE_SEPARADA) quantidade FROM ${PRI()}.lotes_series_orca
				WHERE LIG_ID_PRODUCAO = :producao AND SEQUENCIA = :item AND LOTE_SERIE IN (:ids) GROUP BY LOTE_SERIE`, { producao, item: numero(item), ids }))
				.forEach((s) => separado.set(numero(s.lote), numero(s.quantidade)));
		}
	}
	const hoje = hojeIso();
	const lotes = ordenarFefo(linhas.map((l) => {
		const dias = diasParaVencer(l.validade, hoje);
		const res = reservado.get(numero(l.id)) || 0;
		return {
			id: numero(l.id), lote: l.lote || '', serie: l.serie || '', fornecedor: numero(l.fornecedor), fornecedor_nome: l.fornecedor_nome || '',
			fabricacao: l.fabricacao, validade: l.validade, ativo: l.ativo,
			// Com o pedido ou a ordem, "saldo" é o disponível para ele (saldo do setor menos o separado para os outros)
			saldo: reserva ? Math.max(0, Math.round((numero(l.saldo) - res) * 1e7) / 1e7) : numero(l.saldo),
			...(reserva ? { saldo_setor: numero(l.saldo), reservado_outros: res } : {}),
			...(producao ? { separado: separado.get(numero(l.id)) || 0 } : {}),
			saldo_geral: numero(l.saldo_geral), dias_para_vencer: dias, vencido: dias !== null && dias < 0,
		};
	})).filter((l) => !(reserva && somenteComSaldo && !(l.saldo > 0)));
	return {
		produto: { codigo: numero(p.CODIGO), descricao: p.DESCRICAO || '', controla: String(p.CONTR_LOTE_SERIE || '').toUpperCase() === 'S' },
		...(await configuracao().then((c) => ({ tipo_controle: c.tipo, exigir_validade: c.exigirValidade }))), setor, lotes,
	};
}

/**
 * Distribuição do produto nos lotes/séries por setor, como _Shared/LotesSeriesProd.pas do desktop (aberto por
 * Produtos.pas ppDistribLoteSerieClick com setor 0 e "Exibir estoque zero" desmarcado): uma linha por lote e setor,
 * sem os saldos zerados, na ordem lote, série e código; só os setores das empresas liberadas ao usuário.
 */
async function distribuicao(req, produto) {
	produto = numero(produto);
	if (!produto) throw new ErroEstoque(422, 'Informe o produto.');
	const [p] = await consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, CONTR_LOTE_SERIE FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto });
	if (!p) throw new ErroEstoque(404, `Produto ${produto} não encontrado.`);
	const info = { codigo: numero(p.CODIGO), descricao: p.DESCRICAO || '', controla: String(p.CONTR_LOTE_SERIE || '').toUpperCase() === 'S' };
	const { tipo } = await configuracao();
	if (!info.controla) return { produto: info, tipo_controle: tipo, linhas: [], total: 0 };
	const condFilial = await filiais.condicao(req, 's.FILIAL');
	const linhas = await consultar(`SELECT ls.CODIGO id, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie, ls.FORNECEDOR fornecedor,
			TRIM(COALESCE(NULLIF(f.NOME_FANTASIA, ''), f.RAZAO_SOCIAL, '')) fornecedor_nome,
			${FABRICACAO()} fabricacao, ${VALIDADE()} validade, COALESCE(ls.ATIVO, 'S') ativo,
			lss.SETOR setor, TRIM(s.NOME) setor_nome, s.FILIAL filial, TRIM(u.SIGLA) unidade, SUM(lss.ESTOQUE) saldo
		FROM ${PUB()}.lotes_series ls
		JOIN ${PRI()}.lote_serie_setor lss ON lss.LOTE_SERIE = ls.CODIGO
		JOIN ${PRI()}.setores s ON s.CODIGO = lss.SETOR${condFilial}
		LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = ls.FORNECEDOR AND ls.FORNECEDOR > 0
		LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = ls.PRODUTO AND u.CODIGO = lss.ID_UNID_PROD
		WHERE ls.PRODUTO = :produto
		GROUP BY ls.CODIGO, lss.SETOR HAVING saldo <> 0
		ORDER BY ls.LOTE, ls.SERIE, ls.CODIGO, lss.SETOR`, { produto });
	const hoje = hojeIso();
	const lista = linhas.map((l) => {
		const dias = diasParaVencer(l.validade, hoje);
		return {
			id: numero(l.id), lote: l.lote || '', serie: l.serie || '', fornecedor: numero(l.fornecedor), fornecedor_nome: l.fornecedor_nome || '',
			fabricacao: l.fabricacao, validade: l.validade, ativo: l.ativo, setor: numero(l.setor), setor_nome: l.setor_nome || '', filial: numero(l.filial),
			unidade: l.unidade || '', saldo: numero(l.saldo), dias_para_vencer: dias, vencido: dias !== null && dias < 0,
		};
	});
	return { produto: info, tipo_controle: tipo, linhas: lista, total: Math.round(lista.reduce((t, l) => t + l.saldo, 0) * 1e7) / 1e7 };
}

async function rastreio(req, id) {
	id = numero(id);
	const [ls] = await consultar(`SELECT ls.CODIGO id, ls.PRODUTO produto, TRIM(p.DESCRICAO) produto_descricao, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie,
			ls.FORNECEDOR fornecedor, TRIM(COALESCE(NULLIF(f.NOME_FANTASIA, ''), f.RAZAO_SOCIAL, '')) fornecedor_nome,
			${FABRICACAO()} fabricacao, ${VALIDADE()} validade, COALESCE(ls.ATIVO, 'S') ativo
		FROM ${PUB()}.lotes_series ls LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = ls.PRODUTO
		LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = ls.FORNECEDOR AND ls.FORNECEDOR > 0
		WHERE ls.CODIGO = :id`, { id });
	if (!ls) throw new ErroEstoque(404, `Lote/série ${id} não encontrado.`);
	const condFilial = await filiais.condicao(req, 's.FILIAL');
	const setores = await consultar(`SELECT lss.SETOR setor, TRIM(s.NOME) setor_nome, s.FILIAL filial, lss.ESTOQUE saldo
		FROM ${PRI()}.lote_serie_setor lss JOIN ${PRI()}.setores s ON s.CODIGO = lss.SETOR${condFilial}
		WHERE lss.LOTE_SERIE = :id ORDER BY lss.SETOR`, { id });
	const movimentos = await consultar(`SELECT mls.CODIGO codigo, mls.TIPO tipo, mls.CHAVE_MVTO chave, mls.ITEM item, ABS(mls.QUANTIDADE) quantidade,
			COALESCE(mls.ENT_SAI, m.ENT_SAI, IF(mls.QUANTIDADE < 0, 'S', 'E')) ent_sai, COALESCE(NULLIF(mls.SETOR, 0), m.SETOR) setor, TRIM(s.NOME) setor_nome,
			DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data, TRIM(m.UNIDADE) unidade,
			IF(mls.TIPO = 'F', n.NUMERO_NF, NULL) nota_numero, IF(mls.TIPO = 'F', n.CODIGO, NULL) nota_codigo, TRIM(se.SERIE) nota_serie,
			IF(mls.TIPO = 'F', n.CLI_FOR, NULL) cli_for, IF(mls.TIPO = 'F', n.CODIGO_CLI_FOR, NULL) participante_codigo,
			IF(mls.TIPO = 'F', TRIM(IF(n.CLI_FOR = 'F', COALESCE(NULLIF(f.NOME_FANTASIA, ''), f.RAZAO_SOCIAL), c.NOME)), NULL) participante
		FROM ${PRI()}.mvto_lotes_series mls
		LEFT JOIN ${PRI()}.mvto_produtos m ON m.CHAVE_MVTO = mls.CHAVE_MVTO AND m.ITEM = mls.ITEM AND m.TIPO = mls.TIPO
			AND (mls.SETOR IS NULL OR mls.SETOR = 0 OR m.SETOR = mls.SETOR) AND (mls.ENT_SAI IS NULL OR m.ENT_SAI = mls.ENT_SAI)
		LEFT JOIN ${PRI()}.setores s ON s.CODIGO = COALESCE(NULLIF(mls.SETOR, 0), m.SETOR)
		LEFT JOIN ${PRI()}.cad_nf n ON mls.TIPO = 'F' AND n.CODIGO = mls.CHAVE_MVTO
		LEFT JOIN ${PRI()}.series se ON se.CODIGO = n.SERIE
		LEFT JOIN ${PUB()}.cad_forn f ON n.CLI_FOR = 'F' AND f.CODIGO = n.CODIGO_CLI_FOR
		LEFT JOIN ${PUB()}.cad_clie c ON n.CLI_FOR = 'C' AND c.CODIGO = n.CODIGO_CLI_FOR
		WHERE mls.LOTE_SERIE = :id ${condFilial.replace(/s\.FILIAL/g, 'COALESCE(s.FILIAL, 0)')}
		GROUP BY mls.CODIGO
		ORDER BY m.DATA_MVTO DESC, mls.CODIGO DESC LIMIT 500`, { id });
	const dias = diasParaVencer(ls.validade);
	return {
		lote: { ...ls, id: numero(ls.id), produto: numero(ls.produto), fornecedor: numero(ls.fornecedor), dias_para_vencer: dias, vencido: dias !== null && dias < 0 },
		setores: setores.map((s) => ({ ...s, setor: numero(s.setor), saldo: numero(s.saldo) })),
		saldo: setores.reduce((t, s) => t + numero(s.saldo), 0),
		movimentos: movimentos.map((m) => ({ ...m, quantidade: numero(m.quantidade), setor: numero(m.setor) })),
	};
}

/** 422 quando algum dos produtos controla lote/série (fluxo da web que ainda não informa lotes). */
async function recusarSeControla(produtos, fluxo = 'esta operação') {
	const ids = [...new Set((produtos || []).map(numero).filter(Boolean))];
	if (!ids.length) return;
	const lista = await consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO FROM ${PUB()}.cad_prod WHERE CODIGO IN (:ids) AND CONTR_LOTE_SERIE = 'S'`, { ids });
	if (!lista.length) return;
	const nomes = lista.map((p) => `${p.CODIGO} - ${p.DESCRICAO}`);
	throw new ErroEstoque(422, `${nomes.length > 1 ? 'Os produtos' : 'O produto'} ${nomes.join(', ')} ${nomes.length > 1 ? 'controlam' : 'controla'} lote/série e ${fluxo} do MaestriaTech ainda não informa os lotes: faça pelo MaestriaTech desktop.`,
		lista.map((p) => ({ produto: numero(p.CODIGO), motivo: 'lote/série não informado' })));
}

module.exports = { saldos, distribuicao, rastreio, recusarSeControla, ordenarFefo, sugerirFefo, sugerirFifo, saldosNoSetor, reservadoNoSetor, diasParaVencer, configuracao, vencido };
