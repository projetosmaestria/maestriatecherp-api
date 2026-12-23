const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const consultas = require('../../services/estoque/lotes_consultas');
const { ErroEstoque } = require('../../services/estoque/erro');
const filtros = require('./lote_serie_filtros');

/*
 * Lotes e séries (somente consulta; a gravação é só pela rotina única de estoque, services/estoque/movimento.js).
 *   GET /lotes_series/saldos?produto=&setor=&com_saldo=1   lotes do produto com saldo no setor, ordem FEFO (modal das notas;
 *                                                         sem permissão própria, como as buscas usadas por outras telas)
 *   GET /lotes_series/:id/rastreio                         cadastro, saldo por setor e movimentos (051.03)
 *   GET /lotes_series                                      listagem da tela Compras > Estoque > Lotes e séries (051.03):
 *       texto, produto, setor, saldo (com_saldo | zerado | todos), validade (vencido | a_vencer | valido | sem_validade),
 *       divergencia=S, avancado, colunas, ordem, offset, limit, somente_total=1
 *   GET /lotes_series/filtros                              catálogo do filtro avançado
 *   GET /lotes_series/divergencias                         produtos com lote em que o saldo do setor difere da soma dos lotes
 * Visibilidade por empresa: saldos só dos setores das empresas liberadas ao usuário (Liberação de filial).
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > 051 - Produtos nos setores
const PERMISSAO_LOTES = '051.03'; // Distribuição do estoque deste produto nas séries/lotes
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; 051 - Produtos nos setores';

async function exigir(req, res, codigo, nome) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${nome}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${codigo}</small>` });
	return false;
}

function erro(res, e, contexto) {
	if (e instanceof ErroEstoque) return res.status(e.status).json({ message: e.message, problemas: e.problemas });
	console.error(`[lotes_series] ${contexto}:`, e);
	return res.status(500).json({ message: `Erro ao consultar ${contexto}.` });
}

module.exports.saldos = async function (req, res) {
	try {
		const produto = helper.verificarDecodificarPk(req.query.produto);
		// orcamento (opcional, com setor): separação do pedido de venda — o saldo desconta o separado em outros pedidos
		res.json(await consultas.saldos(req, {
			produto, setor: req.query.setor, somenteComSaldo: ['1', 'S', 'true'].includes(String(req.query.com_saldo || '')),
			orcamento: req.query.orcamento ? helper.verificarDecodificarPk(req.query.orcamento) : 0,
			// producao, item e separacao (com setor): ordem de produção — o saldo desconta o separado para outras ordens
			producao: req.query.producao ? helper.verificarDecodificarPk(req.query.producao) : 0,
			item: req.query.item === undefined || req.query.item === '' ? -1 : req.query.item, separacao: String(req.query.separacao || '') === '1',
		}));
	} catch (e) {
		erro(res, e, 'os lotes do produto');
	}
};

module.exports.rastreio = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_LOTES, 'consultar os lotes/séries')) return;
		res.json(await consultas.rastreio(req, helper.verificarDecodificarPk(req.params.id)));
	} catch (e) {
		erro(res, e, 'o rastreio do lote');
	}
};

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { type: QueryTypes.SELECT, replacements });
const n7 = (v) => Math.round((Number(v) || 0) * 1e7) / 1e7;

/** Saldo por lote nos setores liberados (com o do setor filtrado) e divergência por produto. */
async function juncoes(req, setor) {
	const cond = await filiais.condicao(req, 's.FILIAL');
	return `
		LEFT JOIN (SELECT lss.LOTE_SERIE, SUM(lss.ESTOQUE) saldo, SUM(IF(lss.SETOR = ${Number(setor) || 0}, lss.ESTOQUE, 0)) saldo_setor,
				GROUP_CONCAT(IF(lss.ESTOQUE <> 0, CONCAT(lss.SETOR, '|', TRIM(s.NOME), '|', lss.ESTOQUE + 0), NULL) ORDER BY lss.SETOR SEPARATOR ';') setores
			FROM ${PRI()}.lote_serie_setor lss JOIN ${PRI()}.setores s ON s.CODIGO = lss.SETOR${cond}
			GROUP BY lss.LOTE_SERIE) sal ON sal.LOTE_SERIE = ls.CODIGO
		LEFT JOIN (SELECT ps.PRODUTO, SUM(ABS(ps.ESTOQUE - IFNULL(l.soma, 0)) > 0.0001) setores
			FROM ${PRI()}.prod_setor ps JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = ps.PRODUTO AND cp.CONTR_LOTE_SERIE = 'S'
			JOIN ${PRI()}.setores s ON s.CODIGO = ps.SETOR${cond}
			LEFT JOIN (SELECT PRODUTO, SETOR, SUM(ESTOQUE) soma FROM ${PRI()}.lote_serie_setor GROUP BY PRODUTO, SETOR) l ON l.PRODUTO = ps.PRODUTO AND l.SETOR = ps.SETOR
			WHERE ps.LIG_COD_REFERENCIA = 0 GROUP BY ps.PRODUTO) dv ON dv.PRODUTO = ls.PRODUTO`;
}

const BASE = () => `FROM ${PUB()}.lotes_series ls
	JOIN ${PUB()}.cad_prod p ON p.CODIGO = ls.PRODUTO
	LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = ls.FORNECEDOR AND ls.FORNECEDOR > 0`;

/** Condições da listagem (filtros rápidos + avançado). */
function condicoes(q) {
	const where = ['ls.CODIGO > 0'];
	const repl = {};
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, i) => {
		repl[`t${i}`] = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`ls.LOTE LIKE :t${i}`, `ls.SERIE LIKE :t${i}`, `p.DESCRICAO LIKE :t${i}`, `p.NUM_ORIGINAL LIKE :t${i}`, `f.RAZAO_SOCIAL LIKE :t${i}`, `f.NOME_FANTASIA LIKE :t${i}`];
		if (/^\d+$/.test(t)) { repl[`n${i}`] = Number(t); ou.push(`ls.PRODUTO = :n${i}`, `ls.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const produto = Number(helper.verificarDecodificarPk(q.produto)) || 0;
	if (produto) { where.push('ls.PRODUTO = :produto'); repl.produto = produto; }
	const setor = Number(q.setor) || 0;
	const saldo = setor ? 'IFNULL(sal.saldo_setor, 0)' : filtros.SALDO;
	if (q.saldo === 'com_saldo' || q.saldo === undefined || q.saldo === '') where.push(`${saldo} > 0`);
	else if (q.saldo === 'zerado') where.push(`${saldo} = 0`);
	if (['vencido', 'a_vencer', 'valido', 'sem_validade'].includes(q.validade)) { where.push(`${filtros.SITUACAO} = :validade`); repl.validade = q.validade; }
	if (q.divergencia === 'S') where.push(`${filtros.DIVERGENCIA} = 'S'`);
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
	}
	return { where: where.join(' AND '), repl, setor };
}

const ORDENACOES = {
	produto: 'p.DESCRICAO', lote: "CONCAT(ls.LOTE, ' ', ls.SERIE)", validade: `IFNULL(${filtros.VALIDADE}, '9999-12-31')`, saldo: filtros.SALDO,
	fornecedor: filtros.FORNECEDOR, divergencia: filtros.DIVERGENCIA, fabricacao: filtros.FABRICACAO, codigo: 'ls.CODIGO',
};

const setoresDe = (texto) => String(texto || '').split(';').filter(Boolean).map((x) => {
	const [setor, nome, saldo] = x.split('|');
	return { setor: Number(setor), nome, saldo: n7(saldo) };
});

module.exports.index = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_LOTES, 'consultar os lotes/séries')) return;
		const q = req.query;
		let cond;
		try {
			cond = condicoes(q);
		} catch (e) {
			if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
			throw e;
		}
		const from = `${BASE()} ${await juncoes(req, cond.setor)}`;
		const [contagem] = await consultar(`SELECT COUNT(*) total ${from} WHERE ${cond.where}`, cond.repl);
		const total = Number(contagem.total);
		if (q.somente_total === '1') return res.json({ total });

		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		let ordem = `IFNULL(${filtros.VALIDADE}, '9999-12-31') ASC, ls.CODIGO ASC`;
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}, ls.CODIGO ${direcao}`;
			else if (pedida && extras.includes(pedida.campo)) ordem = `col_${pedida.campo} ${direcao}, ls.CODIGO ${direcao}`;
		} catch (e) { /* ordem inválida: FEFO */ }
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT ls.CODIGO codigo, ls.PRODUTO produto, TRIM(p.DESCRICAO) produto_descricao, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie,
				DATE_FORMAT(${filtros.VALIDADE}, '%Y-%m-%d') validade, DATE_FORMAT(${filtros.FABRICACAO}, '%Y-%m-%d') fabricacao, ${filtros.DIAS} dias_para_vencer,
				ls.FORNECEDOR fornecedor, ${filtros.FORNECEDOR} fornecedor_nome, IF(ls.ATIVO = 'N', 'N', 'S') ativo,
				${filtros.SALDO} saldo, IFNULL(sal.saldo_setor, 0) saldo_setor, sal.setores, ${filtros.DIVERGENCIA} divergencia,
				IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') produto_controla
				${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${from} WHERE ${cond.where} ORDER BY ${ordem} ${pagina}`, cond.repl);
		const data = linhas.map((l) => ({
			...l, saldo: n7(l.saldo), saldo_setor: n7(l.saldo_setor), setores: setoresDe(l.setores),
			dias_para_vencer: l.dias_para_vencer === null ? null : Number(l.dias_para_vencer), vencido: l.dias_para_vencer !== null && Number(l.dias_para_vencer) < 0,
		}));
		res.json({ total, data, setor: cond.setor });
	} catch (e) {
		erro(res, e, 'os lotes e séries');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

module.exports.divergencias = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_LOTES, 'consultar os lotes/séries')) return;
		const cond = await filiais.condicao(req, 's.FILIAL');
		const linhas = await consultar(`SELECT ps.PRODUTO produto, TRIM(p.DESCRICAO) descricao, ps.SETOR setor, TRIM(s.NOME) setor_nome, s.FILIAL filial,
				ps.ESTOQUE saldo_produto, IFNULL(l.soma, 0) soma_lotes, IFNULL(l.lotes, 0) lotes
			FROM ${PRI()}.prod_setor ps JOIN ${PUB()}.cad_prod p ON p.CODIGO = ps.PRODUTO AND p.CONTR_LOTE_SERIE = 'S'
			JOIN ${PRI()}.setores s ON s.CODIGO = ps.SETOR${cond}
			LEFT JOIN (SELECT PRODUTO, SETOR, SUM(ESTOQUE) soma, SUM(ESTOQUE <> 0) lotes FROM ${PRI()}.lote_serie_setor GROUP BY PRODUTO, SETOR) l ON l.PRODUTO = ps.PRODUTO AND l.SETOR = ps.SETOR
			WHERE ps.LIG_COD_REFERENCIA = 0 AND ABS(ps.ESTOQUE - IFNULL(l.soma, 0)) > 0.0001
			ORDER BY p.DESCRICAO, ps.SETOR LIMIT 1000`);
		res.json({ data: linhas.map((l) => ({ ...l, saldo_produto: n7(l.saldo_produto), soma_lotes: n7(l.soma_lotes), diferenca: n7(l.saldo_produto - l.soma_lotes), lotes: Number(l.lotes) })) });
	} catch (e) {
		erro(res, e, 'as divergências de lotes');
	}
};

module.exports.PERMISSAO_LOTES = PERMISSAO_LOTES;
module.exports.exigir = exigir;
module.exports.erro = erro;
