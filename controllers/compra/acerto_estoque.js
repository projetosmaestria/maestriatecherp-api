const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const unidades = require('../../services/estoque/unidades');
const balanco = require('../../services/estoque/balanco');
const acerto = require('../../services/estoque/acerto');
const { ErroEstoque } = require('../../services/estoque/erro');
const filtros = require('./acerto_estoque_filtros');

/*
 * Compras > Estoque > Acertos de estoque (desktop VENDAS/ACERTOS.pas, CADACERTOS.pas e RELACERTOS.pas).
 * Um acerto = um produto num setor: principal.mvto_produtos (TIPO 'A', CHAVE_MVTO 0, ITEM = nº do acerto) + o histórico
 * em principal.ace_hist. Gravação SEMPRE pela rotina única de estoque (services/estoque/movimento.js, via
 * services/estoque/acerto.js). Não há alterar nem excluir (como o desktop): a correção é o estorno, um novo acerto no
 * sentido oposto com o histórico "Estorno do acerto N: motivo".
 *
 *   GET  /acerto_estoque                     listagem (049.01): texto, setor, ent_sai, usuario, situacao, data_inicial,
 *                                            data_final, avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1
 *   GET  /acerto_estoque/filtros             catálogo do filtro avançado (049.01)
 *   GET  /acerto_estoque/setores             setores ativos em que o usuário pode acertar (empresas liberadas e setores
 *                                            do usuário em setores_vendedor)
 *   GET  /acerto_estoque/produtos?setor=&produtos=1,2   dados das linhas do Novo acerto (unidade padrão de entrada e de
 *                                            saída, saldo no setor, lote, inativo, balanço)
 *   GET  /acerto_estoque/grade/:id?setor=     produtos da grade (itens_grade) no mesmo formato
 *   GET  /acerto_estoque/relatorio           relatório analítico ou sintético (049.03) com os filtros da listagem
 *   GET  /acerto_estoque/:item               acerto com os lotes, o saldo atual e o estorno (049.01); /:item/resumo igual
 *   POST /acerto_estoque                     novo acerto (049.02): { setor, historico, grade, itens: [{ produto, ent_sai,
 *                                            quantidade, lotes, da_grade }] } — um acerto por linha com quantidade, tudo ou nada
 *   POST /acerto_estoque/:item/estornar      estorno (049.02): { motivo, lotes }
 *
 * Regras (decisões de 08/11/2026): setor ativo, das empresas liberadas (Liberação de filial) e, para quem tem setores
 * vinculados, só esses; histórico obrigatório (gravado com " ENTRADA"/" SAÍDA" no fim, como o desktop); quantidade > 0
 * na unidade padrão de entrada (entrada) ou de saída (saída), com as casas de DECIMAL_PROD_QTDE da empresa do setor e
 * inteira em unidade não fracionável; balanço aberto ou encerrado depois de agora recusa (services/estoque/balanco.js);
 * produto inativo é aceito com aviso; lotes obrigatórios em produto que controla (também nas linhas da grade); saída que
 * deixaria o saldo negativo segue "Permitir estoque negativo" da empresa (a rotina confere; o desktop não conferia);
 * o custo do produto é só gravado no movimento (× índice no produto indexado), sem alterar o cadastro.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > 049 - Acertos de estoque
const PERMISSAO_CONSULTAR = '049.01';
const PERMISSAO_NOVO = '049.02';       // Novo (e Estornar, que é um novo acerto no sentido oposto)
const PERMISSAO_RELATORIOS = '049.03';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; 049 - Acertos de estoque';
const NOMES_PERMISSAO = { [PERMISSAO_CONSULTAR]: 'Consultar', [PERMISSAO_NOVO]: 'Novo', [PERMISSAO_RELATORIOS]: 'Relatórios' };

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const numero = (v) => Number(v) || 0;
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const MAX_HISTORICO = 1000;

class ErroAcerto extends Error {
	constructor(status, message, extra = {}) {
		super(message);
		this.status = status;
		this.extra = extra;
	}
}

async function exigir(req, res, codigo, acao) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${codigo} - ${NOMES_PERMISSAO[codigo] || ''}</small>` });
	return false;
}

function responderErro(res, e, contexto) {
	if (e instanceof ErroAcerto) return res.status(e.status).json({ message: e.message, ...e.extra });
	if (e instanceof ErroEstoque) return res.status(e.status).json({ message: e.message, problemas: e.problemas });
	if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
	console.error(`[acerto_estoque] ${contexto}:`, e);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/* ------------------------------------------------------------------ setores do usuário */

/** Setores vinculados ao usuário (publico.setores_vendedor); null = sem restrição (supervisor, acesso restrito ou nenhum vínculo). */
async function setoresVinculados(req) {
	if (req._setoresAcerto !== undefined) return req._setoresAcerto;
	let lista = null;
	if (!req.restrito && !helper.ehSupervisor(req.supervisor)) {
		const linhas = await consultar(`SELECT COD_SETOR setor FROM ${PUB()}.setores_vendedor WHERE VENDEDOR = :u`, { u: numero(req.userId) }).catch(() => []);
		lista = linhas.length ? linhas.map((l) => numero(l.setor)) : null;
	}
	req._setoresAcerto = lista;
	return lista;
}

/** Condição SQL dos setores visíveis (empresa liberada e setor vinculado), sobre a coluna do setor e a da empresa. */
async function condicaoSetores(req, colunaSetor, colunaFilial) {
	let cond = await filiais.condicao(req, colunaFilial);
	const vinculados = await setoresVinculados(req);
	if (vinculados) cond += ` AND ${colunaSetor} IN (${vinculados.join(',')})`;
	return cond;
}

/** Setores ativos em que o usuário pode lançar acerto. */
async function setoresPermitidos(req) {
	const cond = await condicaoSetores(req, 's.CODIGO', 's.FILIAL');
	return consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial FROM ${PRI()}.setores s WHERE s.ATIVO = 'S'${cond} ORDER BY s.NOME`);
}

async function setorDoAcerto(req, codigo) {
	const setor = numero(codigo);
	if (!setor) throw new ErroAcerto(422, 'Escolha o setor do acerto.', { campos: ['setor'] });
	const [s] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial, ATIVO ativo FROM ${PRI()}.setores WHERE CODIGO = :setor`, { setor });
	if (!s) throw new ErroAcerto(422, `O setor ${setor} não existe.`, { campos: ['setor'] });
	if (s.ativo !== 'S') throw new ErroAcerto(422, `O setor ${setor} - ${s.nome} está inativo: escolha um setor ativo.`, { campos: ['setor'] });
	const permitidos = await setoresPermitidos(req);
	if (!permitidos.some((p) => numero(p.codigo) === setor)) {
		throw new ErroAcerto(403, `Você não tem acesso ao setor ${setor} - ${s.nome} (empresa ${s.filial}): ele é de uma empresa não liberada para você em Colaboradores &gt; Liberação de filial ou não está entre os seus setores.`);
	}
	return s;
}

async function casasDaEmpresa(filial) {
	const [e] = await consultar(`SELECT DECIMAL_PROD_QTDE d FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: numero(filial) }).catch(() => []);
	return unidades.casasQuantidade({ empresa: e ? { decimal_prod_qtde: e.d } : null });
}

async function indiceSistema() {
	const [p] = await consultar(`SELECT INDICE FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	return numero(p && p.INDICE);
}

/* ------------------------------------------------------------------ dados dos produtos (linhas do Novo acerto) */

/** Unidade padrão de entrada (E) e de saída (S) como o desktop (LocalizaProduto); sem unidade, UND fator 1. */
function unidadePadrao(lista, entSai) {
	const u = (lista || []).find((x) => (entSai === 'S' ? x.padr_sai : x.padr_ent) === 'S');
	if (!u) return { sigla: 'UND', item: 0, id: 0, fator_qtde: 1, fator_val: 1, fracionavel: 'S', descricao: '' };
	return { sigla: u.sigla || 'UND', item: u.item, id: u.id, fator_qtde: u.fator_qtde, fator_val: u.fator_val, fracionavel: u.fracionavel, descricao: u.descricao };
}

/** Produtos com unidade padrão, saldo no setor (na unidade padrão de entrada e de saída) e o bloqueio de balanço. */
async function dadosProdutos(ids, setor) {
	const lista = [...new Set(ids.map(numero).filter(Boolean))].slice(0, 500);
	if (!lista.length) return [];
	const produtos = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, IF(p.ATIVO = 'N', 'N', 'S') ativo, IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote,
			p.GRADE grade, p.MARCA marca, p.GRUPO grupo, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia, NULLIF(TRIM(p.NUM_FABRICANTE), '') num_fabricante,
			p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo, p.INDEXADO indexado
		FROM ${PUB()}.cad_prod p WHERE p.CODIGO IN (:lista)`, { lista });
	const unids = await unidades.doProdutos(principal, lista);
	const saldos = numero(setor) ? await consultar(`SELECT ps.PRODUTO produto, ps.ESTOQUE estoque, ps.FATOR_QTDE fator, u.FATOR_QTDE fator_unidade, TRIM(u.SIGLA) sigla
		FROM ${PRI()}.prod_setor ps LEFT JOIN ${PUB()}.unid_prod u ON u.CODIGO = ps.ID_UNID_PROD
		WHERE ps.SETOR = :setor AND ps.PRODUTO IN (:lista) AND ps.LIG_COD_REFERENCIA = 0`, { setor: numero(setor), lista }) : [];
	const saldoDe = new Map(saldos.map((s) => [numero(s.produto), s]));
	const porCodigo = new Map(produtos.map((p) => [numero(p.codigo), p]));
	const saida = [];
	for (const codigo of lista) {
		const p = porCodigo.get(codigo);
		if (!p) continue;
		const us = unids.get(codigo) || [];
		const ent = unidadePadrao(us, 'E');
		const sai = unidadePadrao(us, 'S');
		const base = us.find((u) => Math.abs(numero(u.fator_qtde) - 1) < 1e-7) || us[0];
		const s = saldoDe.get(codigo);
		// Saldo do setor na unidade base: ESTOQUE × fator da linha (ou da unidade ligada, ou 1), como a Movimentação de estoque
		const saldoBase = s ? n7(numero(s.estoque) * (numero(s.fator) > 0 ? numero(s.fator) : (numero(s.fator_unidade) || 1))) : 0;
		const bloqueio = numero(setor) ? await balanco.bloqueio({ marca: p.marca, grupo: p.grupo, setor, produto: codigo }) : null;
		saida.push({
			codigo, descricao: p.descricao, ativo: p.ativo, controla_lote: p.controla_lote, grade: numero(p.grade), referencia: p.referencia, num_fabricante: p.num_fabricante,
			unidades: { E: ent, S: sai }, unidade_base: base ? base.sigla : ent.sigla,
			saldo_base: saldoBase, saldo: { E: n7(saldoBase / (numero(ent.fator_qtde) || 1)), S: n7(saldoBase / (numero(sai.fator_qtde) || 1)) },
			bloqueio_balanco: bloqueio,
		});
	}
	return saida;
}

module.exports.setores = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar os acertos de estoque')) return;
		res.json({ data: await setoresPermitidos(req) });
	} catch (e) {
		responderErro(res, e, 'consultar os setores');
	}
};

module.exports.produtos = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar os acertos de estoque')) return;
		const setor = numero(req.query.setor);
		let casas = 7;
		if (setor) casas = await casasDaEmpresa((await setorDoAcerto(req, setor)).filial);
		const ids = String(req.query.produtos || '').split(',').map((x) => numero(helper.verificarDecodificarPk(x.trim())));
		res.json({ casas, data: await dadosProdutos(ids, setor) });
	} catch (e) {
		responderErro(res, e, 'consultar os produtos do acerto');
	}
};

module.exports.grade = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar os acertos de estoque')) return;
		const id = numero(helper.verificarDecodificarPk(req.params.id));
		const [g] = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${PUB()}.grades WHERE CODIGO = :id`, { id });
		if (!g) return res.status(404).json({ message: 'Grade não encontrada.' });
		const setor = numero(req.query.setor);
		let casas = 7;
		if (setor) casas = await casasDaEmpresa((await setorDoAcerto(req, setor)).filial);
		const itens = await consultar(`SELECT DISTINCT PRODUTO produto FROM ${PUB()}.itens_grade WHERE GRADE = :id ORDER BY PRODUTO`, { id });
		res.json({ grade: g, casas, data: await dadosProdutos(itens.map((i) => i.produto), setor) });
	} catch (e) {
		responderErro(res, e, 'consultar os produtos da grade');
	}
};

/* ------------------------------------------------------------------ listagem */

const FROM = () => `FROM ${PRI()}.mvto_produtos m
	LEFT JOIN ${PRI()}.ace_hist h ON h.ITEM = m.ITEM AND h.TIPO = m.TIPO
	LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
	LEFT JOIN ${PRI()}.setores s ON s.CODIGO = m.SETOR
	LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.USUARIO
	LEFT JOIN (SELECT ${filtros.NUMERO_ESTORNADO('e')} de, MIN(e.ITEM) por FROM ${PRI()}.ace_hist e
		WHERE e.TIPO = 'A' AND e.HISTORICO LIKE '${filtros.PREFIXO_ESTORNO}%' GROUP BY 1) est ON est.de = m.ITEM`;

/** Condições da listagem (filtros rápidos, visibilidade e avançado). */
async function condicoes(req, q, permitido) {
	const where = ["m.TIPO = 'A'", 'm.CHAVE_MVTO = 0'];
	const repl = {};
	const palavras = texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, i) => {
		repl[`t${i}`] = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`p.DESCRICAO LIKE :t${i}`, `p.NUM_ORIGINAL LIKE :t${i}`, `p.NUM_FABRICANTE LIKE :t${i}`, `s.NOME LIKE :t${i}`, `h.HISTORICO LIKE :t${i}`];
		if (/^\d+$/.test(t)) { repl[`n${i}`] = Number(t); ou.push(`m.PRODUTO = :n${i}`, `m.ITEM = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (numero(q.setor)) { where.push('m.SETOR = :setor'); repl.setor = numero(q.setor); }
	if (['E', 'S'].includes(q.ent_sai)) { where.push('m.ENT_SAI = :ent_sai'); repl.ent_sai = q.ent_sai; }
	if (numero(q.usuario)) { where.push('h.USUARIO = :usuario'); repl.usuario = numero(q.usuario); }
	const produto = numero(helper.verificarDecodificarPk(q.produto));
	if (produto) { where.push('m.PRODUTO = :produto'); repl.produto = produto; }
	if (filtros.SITUACOES[q.situacao]) { where.push(`${filtros.SQL.SITUACAO} = :situacao`); repl.situacao = q.situacao; }
	if (dataIso(q.data_inicial)) { where.push('m.DATA_MVTO >= :data_inicial'); repl.data_inicial = q.data_inicial; }
	if (dataIso(q.data_final)) { where.push('m.DATA_MVTO <= :data_final'); repl.data_final = q.data_final; }
	if (q.itens) {
		const itens = String(q.itens).split(',').map(numero).filter(Boolean).slice(0, 1000);
		if (itens.length) { where.push('m.ITEM IN (:itens)'); repl.itens = itens; }
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
	}
	// Visibilidade: setores das empresas liberadas e, para quem tem setores vinculados, só esses (acerto sem setor
	// cadastrado só aparece para quem vê todas as empresas)
	return { where: where.join(' AND ') + await condicaoSetores(req, 'm.SETOR', 's.FILIAL'), repl };
}

const ORDENACOES = {
	item: 'm.ITEM {d}', data: 'm.DATA_MVTO {d}, m.HORA_MVTO {d}, m.ITEM {d}', produto: 'p.DESCRICAO {d}, m.ITEM DESC', setor: `${filtros.SQL.SETOR} {d}, m.ITEM DESC`,
	ent_sai: 'm.ENT_SAI {d}, m.ITEM DESC', quantidade: `${filtros.SQL.QTD_DOC} {d}, m.ITEM DESC`, quantidade_base: 'm.QUANTIDADE {d}, m.ITEM DESC',
	usuario: `${filtros.SQL.USUARIO} {d}, m.ITEM DESC`, situacao: `${filtros.SQL.SITUACAO} {d}, m.ITEM DESC`, empresa: 's.FILIAL {d}, m.ITEM DESC',
};

function ordemDaListagem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return ORDENACOES[pedida.campo].replace(/\{d\}/g, direcao);
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, m.ITEM DESC`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'm.ITEM DESC';
}

const COLUNAS_BASE = () => `m.ITEM item, m.CODIGO mvto, ${filtros.SQL.DATA} data, TIME_FORMAT(m.HORA_MVTO, '%H:%i') hora,
	m.PRODUTO produto, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) produto_descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') produto_referencia,
	IF(p.CODIGO IS NULL, 'N', IF(p.ATIVO = 'N', 'N', 'S')) produto_ativo, m.SETOR setor, ${filtros.SQL.SETOR} setor_nome, s.FILIAL filial, m.ENT_SAI ent_sai,
	${filtros.SQL.QTD_DOC} quantidade, TRIM(m.UNIDADE) unidade, IFNULL(NULLIF(m.FATOR_QTDE, 0), 1) fator, m.QUANTIDADE quantidade_base, ${filtros.SQL.UNIDADE_BASE()} unidade_base,
	h.USUARIO usuario, ${filtros.SQL.USUARIO} usuario_nome, h.HISTORICO historico, IF(h.OPCAO_GRADE = 'S', 'S', 'N') por_grade,
	${filtros.SQL.SITUACAO} situacao, ${filtros.SQL.ESTORNO_DE} estorno_de, est.por estornado_por`;

/** Lotes/séries dos acertos (ITEM → [{ lote_serie, lote, serie, validade, quantidade }]). */
async function lotesDosAcertos(itens) {
	const mapa = new Map();
	if (!itens.length) return mapa;
	const linhas = await consultar(`SELECT mls.ITEM item, ls.CODIGO lote_serie, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie,
			IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), NULL) validade, SUM(ABS(mls.QUANTIDADE)) quantidade
		FROM ${PRI()}.mvto_lotes_series mls LEFT JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE
		WHERE mls.CHAVE_MVTO = 0 AND mls.TIPO = 'A' AND mls.ITEM IN (:itens)
		GROUP BY mls.ITEM, mls.LOTE_SERIE ORDER BY mls.ITEM, ls.DATA_VALID, ls.CODIGO`, { itens });
	for (const l of linhas) {
		if (!mapa.has(numero(l.item))) mapa.set(numero(l.item), []);
		mapa.get(numero(l.item)).push({ lote_serie: numero(l.lote_serie), lote: l.lote || '', serie: l.serie || '', validade: l.validade, quantidade: n7(l.quantidade) });
	}
	return mapa;
}

const formatarLinha = (l, lotes) => ({
	...l, item: numero(l.item), quantidade: n7(l.quantidade), fator: n7(l.fator), quantidade_base: n7(l.quantidade_base),
	historico: texto(l.historico), estorno_de: l.estorno_de ? numero(l.estorno_de) : null, estornado_por: l.estornado_por ? numero(l.estornado_por) : null,
	lotes: lotes.get(numero(l.item)) || [],
});

module.exports.index = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar os acertos de estoque')) return;
		const q = req.query;
		const permitido = await filtros.permitido(req);
		const cond = await condicoes(req, q, permitido);
		const [contagem] = await consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${cond.where}`, cond.repl);
		const total = numero(contagem.total);
		if (q.somente_total === '1') return res.json({ total });

		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido) : colunasGrid.colunasPadrao(catalogo, permitido);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT ${COLUNAS_BASE()}${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${FROM()} WHERE ${cond.where} ORDER BY ${ordemDaListagem(q, extras)} ${pagina}`, cond.repl);
		const lotes = await lotesDosAcertos(linhas.map((l) => numero(l.item)));
		res.json({ total, data: linhas.map((l) => formatarLinha(l, lotes)), ver_custos: permitido('custo_medio', { permissao: filtros.PERMISSAO_CUSTOS }) });
	} catch (e) {
		responderErro(res, e, 'consultar os acertos de estoque');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/* ------------------------------------------------------------------ relatório (botão Relatórios do desktop) */

module.exports.relatorio = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_RELATORIOS, 'emitir relatórios de acertos de estoque')) return;
		const q = req.query;
		const permitido = await filtros.permitido(req);
		const custos = permitido('custo_medio', { permissao: filtros.PERMISSAO_CUSTOS });
		const cond = await condicoes(req, q, permitido);
		const valores = custos ? `, SUM(IF(m.ENT_SAI = 'E', m.CUSTO_MEDIO * m.QUANTIDADE, 0)) medio_e, SUM(IF(m.ENT_SAI = 'S', m.CUSTO_MEDIO * m.QUANTIDADE, 0)) medio_s,
			SUM(IF(m.ENT_SAI = 'E', m.ULT_CUSTO * m.QUANTIDADE, 0)) ultimo_e, SUM(IF(m.ENT_SAI = 'S', m.ULT_CUSTO * m.QUANTIDADE, 0)) ultimo_s` : '';
		const somas = `SUM(IF(m.ENT_SAI = 'E', m.QUANTIDADE, 0)) entradas, SUM(IF(m.ENT_SAI = 'S', m.QUANTIDADE, 0)) saidas, COUNT(*) acertos${valores}`;
		const [totais] = await consultar(`SELECT ${somas} ${FROM()} WHERE ${cond.where}`, cond.repl);
		const arredTotais = (t) => Object.fromEntries(Object.entries(t || {}).map(([k, v]) => [k, n7(v)]));
		if (q.tipo === 'sintetico') {
			// Sintético por produto (no desktop o filtro de setor não valia aqui; no SAX Web vale)
			const produtos = await consultar(`SELECT m.PRODUTO produto, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) descricao,
					NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia, ${filtros.SQL.UNIDADE_BASE()} unidade_base, ${somas}
				${FROM()} WHERE ${cond.where} GROUP BY m.PRODUTO ORDER BY 2, m.PRODUTO`, cond.repl);
			return res.json({ tipo: 'sintetico', custos, totais: arredTotais(totais), data: produtos.map(arredTotais).map((p, i) => ({ ...p, descricao: produtos[i].descricao, referencia: produtos[i].referencia, unidade_base: produtos[i].unidade_base })) });
		}
		const linhas = await consultar(`SELECT ${COLUNAS_BASE()}${custos ? ', m.CUSTO_MEDIO custo_medio, m.ULT_CUSTO ult_custo' : ''}
			${FROM()} WHERE ${cond.where} ORDER BY ${ordemDaListagem(q, [])}`, cond.repl);
		const lotes = await lotesDosAcertos(linhas.map((l) => numero(l.item)));
		res.json({
			tipo: 'analitico', custos, totais: arredTotais(totais),
			data: linhas.map((l) => {
				const r = formatarLinha(l, lotes);
				if (custos) { r.valor_medio = n7(numero(l.custo_medio) * numero(l.quantidade_base)); r.valor_ultimo = n7(numero(l.ult_custo) * numero(l.quantidade_base)); }
				return r;
			}),
		});
	} catch (e) {
		responderErro(res, e, 'gerar o relatório de acertos de estoque');
	}
};

/* ------------------------------------------------------------------ um acerto */

/** Acerto visível ao usuário (empresa liberada / setor vinculado) ou null. */
async function lerAcerto(req, item, transaction) {
	const cond = await condicaoSetores(req, 'm.SETOR', 's.FILIAL');
	const [l] = await consultar(`SELECT ${COLUNAS_BASE()}, m.ITEM_UNID item_unid, m.FATOR_VAL fator_val, m.GRADE grade, m.CUSTO_MEDIO custo_medio, m.ULT_CUSTO ult_custo,
			IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote, NULLIF(TRIM(p.NUM_FABRICANTE), '') num_fabricante
		${FROM()} WHERE m.TIPO = 'A' AND m.CHAVE_MVTO = 0 AND m.ITEM = :item${cond} ORDER BY m.CODIGO LIMIT 1`, { item }, transaction);
	return l || null;
}

async function saldoAtual(produto, setor) {
	const [s] = await consultar(`SELECT ps.ESTOQUE estoque, TRIM(u.SIGLA) sigla FROM ${PRI()}.prod_setor ps LEFT JOIN ${PUB()}.unid_prod u ON u.CODIGO = ps.ID_UNID_PROD
		WHERE ps.PRODUTO = :produto AND ps.SETOR = :setor AND ps.LIG_COD_REFERENCIA = 0`, { produto: numero(produto), setor: numero(setor) });
	return s ? { saldo: n7(s.estoque), unidade: s.sigla || '' } : { saldo: 0, unidade: '' };
}

module.exports.detalhe = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'consultar os acertos de estoque')) return;
		const item = numero(helper.verificarDecodificarPk(req.params.item));
		const l = await lerAcerto(req, item);
		if (!l) return res.status(404).json({ message: `Acerto ${item} não encontrado ou de um setor que você não pode consultar.` });
		const custos = await helper.verificarPermissao(filtros.PERMISSAO_CUSTOS, req.userId);
		const lotes = await lotesDosAcertos([item]);
		const r = formatarLinha(l, lotes);
		delete r.custo_medio;
		delete r.ult_custo;
		if (custos) {
			Object.assign(r, { custo_medio: n7(l.custo_medio), ult_custo: n7(l.ult_custo), valor_medio: n7(numero(l.custo_medio) * numero(l.quantidade_base)), valor_ultimo: n7(numero(l.ult_custo) * numero(l.quantidade_base)) });
		}
		res.json({ ...r, ver_custos: !!custos, saldo_atual: await saldoAtual(l.produto, l.setor), pode_estornar: r.situacao === 'normal' });
	} catch (e) {
		responderErro(res, e, 'consultar o acerto de estoque');
	}
};

/* ------------------------------------------------------------------ gravar */

const ROTULOS = {
	produto: 'Produto', setor: 'Setor', ent_sai: 'Entrada/saída', quantidade: 'Quantidade', unidade: 'Unidade', historico: 'Histórico', lotes: 'Lotes/séries', estorno_de: 'Estorno do acerto', situacao: 'Situação',
};

const nomeLotes = (lotes) => (lotes || []).map((l) => `${[l.lote, l.serie].filter(Boolean).join(' / ') || l.lote_serie}: ${l.quantidade}`).join('; ');

/** Grava e audita uma lista de acertos já validados; devolve os gravados. */
async function gravarAcertos(req, { setor, linhas, conferir }) {
	const usuario = numero(req.userId);
	const gravados = await principal.transaction(async (transaction) => {
		if (conferir) await conferir(transaction);
		// Balanço de inventário (marca, grupo e setor de cada produto), dentro da transação
		const problemas = [];
		for (const l of linhas) {
			const msg = await balanco.bloqueio({ marca: l.marca, grupo: l.grupo, setor: setor.codigo, produto: l.produto }, { transaction });
			if (msg) problemas.push(`${l.produto} - ${l.descricao}: ${msg}`);
		}
		if (problemas.length) throw new ErroAcerto(422, [...new Set(problemas)].join(' '), { problemas });
		return acerto.gravar(linhas, { transaction, req, setor: setor.codigo, usuario });
	});
	for (const [i, g] of gravados.entries()) {
		const l = linhas[i];
		await auditoria.registrar(req, {
			tabela: 'ace_hist', entidade: 'Acerto de estoque', registroId: g.item, acao: 'I', rotulos: ROTULOS,
			descricao: `${l.entSai === 'S' ? 'saída' : 'entrada'} de ${l.quantidade} ${l.unidade.sigla} do produto ${l.produto}`,
			depois: {
				produto: `${l.produto} - ${l.descricao}`, setor: `${setor.codigo} - ${setor.nome}`, ent_sai: l.entSai === 'S' ? 'Saída' : 'Entrada',
				quantidade: l.quantidade, unidade: l.unidade.sigla, historico: l.historico, lotes: nomeLotes(g.lotes.map((x) => ({ ...x, quantidade: x.quantidade }))),
				...(l.estornoDe ? { estorno_de: l.estornoDe } : {}),
			},
		});
	}
	return gravados;
}

/** Confere uma linha do Novo acerto e devolve os dados para a gravação (ou a lista de problemas). */
function prepararLinha(it, p, { casas, indice, historico, n }) {
	const problemas = [];
	const rotulo = `Linha ${n}${p ? ` (${p.codigo} - ${p.descricao})` : ''}`;
	const entSai = String(it.ent_sai || it.entSai || '').toUpperCase();
	if (!p) problemas.push(`Linha ${n}: escolha um produto existente.`);
	if (!['E', 'S'].includes(entSai)) problemas.push(`${rotulo}: escolha entrada ou saída.`);
	const quantidade = Number(String(it.quantidade ?? '').replace(',', '.'));
	if (!Number.isFinite(quantidade) || !(quantidade > 0)) problemas.push(`${rotulo}: a quantidade deve ser maior que zero.`);
	if (problemas.length || !p) return { problemas };
	const unidade = p.unidades[entSai];
	const msg = unidades.conferirQuantidade({ quantidade, unidade, casas, rotulo: `${rotulo}: a quantidade` });
	if (msg) problemas.push(msg);
	const lotes = Array.isArray(it.lotes) && it.lotes.length ? it.lotes : null;
	if (p.controla_lote === 'S' && !lotes) problemas.push(`${rotulo}: o produto controla lote/série; informe os lotes da quantidade ${quantidade}.`);
	if (p.controla_lote !== 'S' && lotes) problemas.push(`${rotulo}: o produto não controla lote/série; retire os lotes.`);
	const custo = unidades.custoDoMovimento(p, { indice });
	return {
		problemas,
		linha: {
			produto: p.codigo, descricao: p.descricao, marca: p.marca, grupo: p.grupo, entSai, quantidade,
			unidade: { sigla: unidade.sigla, item: unidade.item, fatorQtde: unidade.fator_qtde, fatorVal: unidade.fator_val },
			custoMedio: custo.custoMedio, ultCusto: custo.ultCusto,
			grade: numero(it.da_grade && it.grade ? it.grade : p.grade), opcaoGrade: !!it.da_grade,
			lotes: p.controla_lote === 'S' ? lotes : undefined, historico: acerto.historicoGravado(historico, entSai), ativo: p.ativo,
		},
	};
}

module.exports.criar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_NOVO, 'lançar acertos de estoque')) return;
		const b = req.body || {};
		const problemas = [];
		const historico = texto(b.historico);
		let setor = null;
		try {
			setor = await setorDoAcerto(req, b.setor);
		} catch (e) {
			if (!(e instanceof ErroAcerto) || e.status === 403) throw e;
			problemas.push(e.message);
		}
		if (!historico) problemas.push('Informe o histórico do acerto (o motivo).');
		if (historico.length > MAX_HISTORICO) problemas.push(`O histórico aceita até ${MAX_HISTORICO} caracteres.`);
		// Linhas da grade com quantidade zerada ficam de fora, como o desktop (acerto só para quantidade > 0)
		const itens = (Array.isArray(b.itens) ? b.itens : []).filter((it) => !(it && it.da_grade && !(Number(String(it.quantidade ?? '').replace(',', '.')) > 0)));
		if (!itens.length) problemas.push('Informe ao menos um produto com quantidade maior que zero.');
		if (itens.length > 500) problemas.push('Um acerto aceita até 500 produtos por vez.');
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), problemas });

		const casas = await casasDaEmpresa(setor.filial);
		const indice = await indiceSistema();
		const ids = itens.map((it) => numero(helper.verificarDecodificarPk(it.produto)));
		const dados = new Map((await dadosProdutosParaGravar(ids)).map((p) => [p.codigo, p]));
		const linhas = [];
		itens.forEach((it, i) => {
			const r = prepararLinha(it, dados.get(numero(helper.verificarDecodificarPk(it.produto))), { casas, indice, historico, n: i + 1 });
			problemas.push(...r.problemas);
			if (r.linha) linhas.push(r.linha);
		});
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), problemas });

		const gravados = await gravarAcertos(req, { setor, linhas });
		const avisos = [
			...linhas.filter((l) => l.ativo === 'N').map((l) => `O produto ${l.produto} - ${l.descricao} está inativo (o acerto foi gravado).`),
			...gravados.flatMap((g) => g.avisos),
		];
		res.status(201).json({
			message: gravados.length === 1 ? `Acerto ${gravados[0].item} gravado.` : `${gravados.length} acertos gravados (nº ${gravados[0].item} a ${gravados[gravados.length - 1].item}).`,
			acertos: gravados.map((g) => ({ item: g.item, produto: g.produto, ent_sai: g.entSai, saldo_antes: g.saldoAntes, saldo_depois: g.saldoDepois })),
			avisos,
		});
	} catch (e) {
		responderErro(res, e, 'gravar o acerto de estoque');
	}
};

/** Produtos com as unidades padrão e os custos (sem setor). */
async function dadosProdutosParaGravar(ids) {
	const lista = [...new Set(ids.filter(Boolean))];
	if (!lista.length) return [];
	const produtos = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, IF(ATIVO = 'N', 'N', 'S') ativo, IF(CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote,
			GRADE grade, MARCA marca, GRUPO grupo, CUSTO_MEDIO custo_medio, ULT_CUSTO ult_custo, INDEXADO indexado
		FROM ${PUB()}.cad_prod WHERE CODIGO IN (:lista)`, { lista });
	const unids = await unidades.doProdutos(principal, lista);
	return produtos.map((p) => {
		const us = unids.get(numero(p.codigo)) || [];
		return { ...p, codigo: numero(p.codigo), unidades: { E: unidadePadrao(us, 'E'), S: unidadePadrao(us, 'S') } };
	});
}

module.exports.estornar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_NOVO, 'estornar acertos de estoque')) return;
		const item = numero(helper.verificarDecodificarPk(req.params.item));
		const b = req.body || {};
		const motivo = texto(b.motivo);
		const original = await lerAcerto(req, item);
		if (!original) return res.status(404).json({ message: `Acerto ${item} não encontrado ou de um setor que você não pode consultar.` });
		if (original.estornado_por) return res.status(409).json({ message: `O acerto ${item} já foi estornado pelo acerto ${original.estornado_por}.` });
		if (original.estorno_de) return res.status(409).json({ message: `O acerto ${item} é o estorno do acerto ${original.estorno_de} e não pode ser estornado. Se precisar, lance um novo acerto.` });
		if (!motivo) return res.status(422).json({ message: 'Informe o motivo do estorno.', campos: ['motivo'] });
		if (motivo.length > MAX_HISTORICO - 40) return res.status(422).json({ message: `O motivo aceita até ${MAX_HISTORICO - 40} caracteres.` });
		const setor = await setorDoAcerto(req, original.setor).catch((e) => {
			if (e instanceof ErroAcerto && e.status === 422) throw new ErroAcerto(422, `Não é possível estornar: ${e.message}`);
			throw e;
		});
		const [p] = await dadosProdutosParaGravar([numero(original.produto)]);
		if (!p) return res.status(422).json({ message: `O produto ${original.produto} do acerto não existe mais: o estorno não pode ser feito.` });

		const oposto = original.ent_sai === 'S' ? 'E' : 'S';
		const quantidade = n7(original.quantidade);
		const lotesOriginais = (await lotesDosAcertos([item])).get(item) || [];
		let lotes;
		if (p.controla_lote === 'S') {
			lotes = Array.isArray(b.lotes) && b.lotes.length ? b.lotes : lotesOriginais.map((l) => ({ loteSerie: l.lote_serie, quantidade: l.quantidade }));
			if (!lotes.length) {
				return res.status(422).json({
					message: `O produto ${p.codigo} - ${p.descricao} controla lote/série e o acerto ${item} foi gravado sem lotes: informe os lotes do estorno.`,
					lotes_necessarios: [{ tipo: 'acerto', ent_sai: oposto, item, produto: p.codigo, descricao: p.descricao, unidade: texto(original.unidade), quantidade, setor: setor.codigo, lotes: [] }],
				});
			}
		}
		const custo = unidades.custoDoMovimento(p, { indice: await indiceSistema() });
		const linha = {
			produto: p.codigo, descricao: p.descricao, marca: p.marca, grupo: p.grupo, entSai: oposto, quantidade,
			// Mesma unidade e fator do acerto estornado, para desfazer exatamente a quantidade
			unidade: { sigla: texto(original.unidade) || 'UND', item: numero(original.item_unid), fatorQtde: numero(original.fator) || 1, fatorVal: numero(original.fator_val) || 1 },
			custoMedio: custo.custoMedio, ultCusto: custo.ultCusto, grade: numero(original.grade), opcaoGrade: false, lotes,
			historico: acerto.historicoGravado(acerto.textoEstorno(item, motivo), oposto), estornoDe: item,
		};
		const gravados = await gravarAcertos(req, {
			setor, linhas: [linha],
			// Trava o histórico do acerto estornado e confere de novo que ninguém o estornou ao mesmo tempo
			conferir: async (transaction) => {
				await consultar(`SELECT CODIGO FROM ${PRI()}.ace_hist WHERE ITEM = :item AND TIPO = 'A' FOR UPDATE`, { item }, transaction);
				const [ja] = await consultar(`SELECT ITEM FROM ${PRI()}.ace_hist WHERE TIPO = 'A' AND HISTORICO LIKE :prefixo LIMIT 1 FOR UPDATE`,
					{ prefixo: `${acerto.textoEstorno(item, '').trim()}%` }, transaction);
				if (ja) throw new ErroAcerto(409, `O acerto ${item} já foi estornado pelo acerto ${ja.ITEM}.`);
			},
		});
		const novo = gravados[0];
		await auditoria.registrar(req, {
			tabela: 'ace_hist', entidade: 'Acerto de estoque', registroId: item, acao: 'A', rotulos: ROTULOS, descricao: `estornado pelo acerto ${novo.item}`,
			antes: { situacao: 'Acerto' }, depois: { situacao: `Estornado pelo acerto ${novo.item}: ${motivo}` },
		});
		res.status(201).json({ message: `Acerto ${item} estornado pelo acerto ${novo.item}.`, item: novo.item, saldo_antes: novo.saldoAntes, saldo_depois: novo.saldoDepois, avisos: novo.avisos });
	} catch (e) {
		responderErro(res, e, 'estornar o acerto de estoque');
	}
};

module.exports.PERMISSOES = { PERMISSAO_CONSULTAR, PERMISSAO_NOVO, PERMISSAO_RELATORIOS };
// Usados pelo Acerto MPT (controllers/compra/acerto_mpt.js), que pode acertar o estoque na mesma gravação
module.exports.compartilhado = { setorDoAcerto, dadosProdutosParaGravar, indiceSistema, casasDaEmpresa, ErroAcerto, ROTULOS, CAMINHO_PERMISSAO };
module.exports._teste = { prepararLinha, unidadePadrao, ErroAcerto };
