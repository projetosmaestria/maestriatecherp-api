const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const parametrosCliente = require('../../utils/parametros_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const unidades = require('../../services/estoque/unidades');
const balanco = require('../../services/estoque/balanco');
const acerto = require('../../services/estoque/acerto');
const { ErroEstoque } = require('../../services/estoque/erro');
const acertoEstoque = require('./acerto_estoque');
const filtros = require('./acerto_mpt_filtros');

/*
 * Compras > Estoque > Acertos MPT (mercadoria em poder de terceiros; desktop VENDAS/AcertosSaldos.pas, CadAcertoSaldo.pas
 * e RelAcertosSaldos.pas, menus "Acertos MPT de Clientes" e "de Fornecedores").
 * Cada movimento é uma linha de principal.mvto_saldos: as notas gravam com CHAVE_MVTO = código da nota; o acerto manual
 * com CHAVE_MVTO 0 e ITEM = maior ITEM dos acertos daquele cliente/fornecedor + 1 (chave única COD_CLI_FOR + CLI_FOR +
 * ITEM + CHAVE_MVTO). O saldo é a soma das entradas menos as saídas (ITEM > 0), como Cad.SaldoProdCliFor do desktop.
 * Não há alterar nem excluir (como o desktop): a correção é o estorno, um novo acerto no sentido oposto com o histórico
 * "Estorno do acerto N: motivo" (N = CODIGO do acerto estornado). O número exibido do movimento é o CODIGO.
 *
 *   GET  /acerto_mpt                  listagem (324.01): cli_for (C | F), texto, origem (acerto | nota), ent_sai, situacao,
 *                                     cod_cli_for, produto, data_inicial, data_final, codigos, avancado, colunas, ordem,
 *                                     offset, limit (-1 = todos), somente_total=1
 *   GET  /acerto_mpt/filtros          catálogo do filtro avançado (324.01)
 *   GET  /acerto_mpt/saldos           saldos (324.01 ou 325.01): agrupar (par = cliente/fornecedor e produto | terceiro |
 *                                     produto), os filtros da listagem, data_inicial (saldo anterior a ela) e data_final
 *                                     (saldo até ela), saldo (com | positivo | negativo | zerado | todos), ordem, offset, limit
 *   GET  /acerto_mpt/extrato          extrato (324.01 ou 325.01): por cliente/fornecedor e produto, saldo anterior, os
 *                                     movimentos do período com o saldo corrido e o saldo final; mesmos filtros, grupos
 *                                     paginados (offset, limit)
 *   GET  /acerto_mpt/produtos         dados das linhas do Novo acerto (324.01): cli_for, cod_cli_for, produtos=1,2
 *   GET  /acerto_mpt/:codigo          movimento com o saldo atual e o estorno (324.01); /:codigo/resumo igual
 *   POST /acerto_mpt                  novo acerto (324.02): { cli_for, cod_cli_for, data, historico, acertar_estoque,
 *                                     setor, itens: [{ produto, ent_sai, quantidade }] } — um movimento por linha, tudo ou nada
 *   POST /acerto_mpt/:codigo/estornar estorno (324.02): { motivo }
 *
 * Regras (decisões de 09/12/2026): histórico obrigatório (até 255 caracteres, o tamanho da coluna); quantidade > 0 na
 * unidade base (fator 1, como o desktop), com as casas de DECIMAL_PROD_QTDE da empresa do login e inteira em unidade não
 * fracionável; data sem ser futura; custo médio do produto gravado (× índice no indexado); saída acima do saldo e
 * produto sem "Movimenta M.P.T." são aceitos com aviso; "acertar também o estoque" grava na mesma transação um acerto de
 * estoque no mesmo sentido (como CadAcertoSaldo.pas abria a tela de acerto), com a 049.02, o setor do usuário e o
 * balanço conferidos, recusando produto que controla lote/série (esse vai pela tela de Acertos de estoque).
 * Empresas (filiais): os movimentos de nota seguem a Liberação de filial pela empresa da nota; os acertos manuais não têm
 * empresa e aparecem para quem tem a 324.01.
 *
 * Relatório 325 do desktop (RelAcertosSaldos.pas, "Movimentação de saldo/R.M.A. do cliente/fornecedor", decisões de
 * 12/12/2026): a mesma tela abre com a 324.01 ou com a 325.01; clientes e fornecedores juntos (cli_for vazio); extrato com
 * saldo anterior e final por cliente/fornecedor + produto; resumos por cliente/fornecedor e por produto; saldo positivo,
 * negativo ou zerado (sem o corte em -1 do desktop); custo médio com 009.11 ou 325.02 e valor unitário com 325.03.
 * Todos os filtros (inclusive o avançado) valem também para o saldo anterior: o saldo final é o anterior mais os
 * movimentos listados.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > 324 - Acertos de saldos/R.M.A.
const PERMISSAO_CONSULTAR = '324.01';
const PERMISSAO_NOVO = '324.02';       // Novo (e Estornar, que é um novo acerto no sentido oposto)
const PERMISSAO_RELATORIOS = '324.03';
const PERMISSAO_ACERTO_ESTOQUE = '049.02';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; 324 - Acertos de saldos/R.M.A.';
const NOMES_PERMISSAO = { [PERMISSAO_CONSULTAR]: 'Consultar', [PERMISSAO_NOVO]: 'Novo', [PERMISSAO_RELATORIOS]: 'Relatórios' };

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const numero = (v) => Number(v) || 0;
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const MAX_HISTORICO = 255;
const MAX_ITENS = 200;
const NOME_TIPO = { C: 'cliente', F: 'fornecedor' };

class ErroMpt extends Error {
	constructor(status, message, extra = {}) {
		super(message);
		this.status = status;
		this.extra = extra;
	}
}

/** Consultar: 324.01 (Acertos de saldos) ou 325.01 (Movimentação de saldo/R.M.A., o relatório do desktop). */
async function exigirConsulta(req, res, acao) {
	if (await filtros.podeConsultar(req)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação de uma das permissões no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${PERMISSAO_CONSULTAR} - Consultar</small><br><small>${CAMINHO_PERMISSAO.replace('324 - Acertos de saldos/R.M.A.', 'Relatórios &gt; 325 - Movimentação de saldo/R.M.A. do cliente/fornecedor (produtos)')} &gt; 325.01 - Acessar</small>` });
	return false;
}

async function exigir(req, res, codigo, acao) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${codigo} - ${NOMES_PERMISSAO[codigo] || ''}</small>` });
	return false;
}

function responderErro(res, e, contexto) {
	if (e instanceof ErroMpt || e instanceof acertoEstoque.compartilhado.ErroAcerto) return res.status(e.status).json({ message: e.message, ...e.extra });
	if (e instanceof ErroEstoque) return res.status(e.status).json({ message: e.message, problemas: e.problemas });
	if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
	console.error(`[acerto_mpt] ${contexto}:`, e);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const cliFor = (v) => (String(v || '').toUpperCase() === 'F' ? 'F' : String(v || '').toUpperCase() === 'C' ? 'C' : '');

/** Casas decimais da quantidade (DECIMAL_PROD_QTDE da empresa do login ou da primeira ativa). */
async function casasQuantidade() {
	const e = await parametrosCliente.empresaDoLogin().catch(() => null);
	if (!e) return 7;
	const [l] = await consultar(`SELECT DECIMAL_PROD_QTDE d FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: numero(e.filial) }).catch(() => []);
	return unidades.casasQuantidade({ empresa: l ? { decimal_prod_qtde: l.d } : null });
}

/** Cliente ou fornecedor do acerto (nome e documento) ou null. */
async function terceiro(tipo, codigo, transaction) {
	const [t] = tipo === 'F'
		? await consultar(`SELECT CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome, TRIM(RAZAO_SOCIAL) razao, NULLIF(TRIM(CNPJ), '') documento
			FROM ${PUB()}.cad_forn WHERE CODIGO = :codigo`, { codigo: numero(codigo) }, transaction)
		: await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, NULL razao, NULLIF(TRIM(CPF), '') documento FROM ${PUB()}.cad_clie WHERE CODIGO = :codigo`, { codigo: numero(codigo) }, transaction);
	return t || null;
}

/** Saldo MPT (entradas − saídas, ITEM > 0) de um cliente/fornecedor por produto: Map produto → saldo na unidade base. */
async function saldosDoTerceiro(tipo, codigo, produtos, transaction) {
	const lista = [...new Set((produtos || []).map(numero).filter(Boolean))];
	if (!lista.length || !numero(codigo)) return new Map();
	const linhas = await consultar(`SELECT PRODUTO produto, SUM(IF(ENT_SAI = 'E', QUANTIDADE, -QUANTIDADE)) saldo FROM ${PRI()}.mvto_saldos
		WHERE ITEM > 0 AND CLI_FOR = :tipo AND COD_CLI_FOR = :codigo AND PRODUTO IN (:lista) GROUP BY PRODUTO`, { tipo, codigo: numero(codigo), lista }, transaction);
	return new Map(linhas.map((l) => [numero(l.produto), n7(l.saldo)]));
}

/** Unidade base do produto (fator 1, como LocalizaProduto do desktop); sem ela, UND. */
function unidadeBase(lista) {
	const u = (lista || []).find((x) => Math.abs(numero(x.fator_qtde) - 1) < 1e-7 && Math.abs(numero(x.fator_val || 1) - 1) < 1e-7)
		|| (lista || []).find((x) => Math.abs(numero(x.fator_qtde) - 1) < 1e-7);
	if (!u) return { sigla: 'UND', item: 0, fator_qtde: 1, fator_val: 1, fracionavel: 'S' };
	return { sigla: String(u.sigla || 'UND').trim().slice(0, 3) || 'UND', item: numero(u.item), fator_qtde: 1, fator_val: 1, fracionavel: u.fracionavel };
}

/** Produtos para as linhas (unidade base, saldo MPT do cliente/fornecedor, inativo, Movimenta M.P.T., custo, lote). */
async function dadosProdutos(ids, { tipo, codigo, transaction } = {}) {
	const lista = [...new Set(ids.map(numero).filter(Boolean))].slice(0, 500);
	if (!lista.length) return [];
	const produtos = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, IF(p.ATIVO = 'N', 'N', 'S') ativo, IF(p.MOV_SALDO = 'S', 'S', 'N') mov_saldo,
			IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia, p.MARCA marca, p.GRUPO grupo,
			p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo, p.INDEXADO indexado
		FROM ${PUB()}.cad_prod p WHERE p.CODIGO IN (:lista)`, { lista }, transaction);
	const unids = await unidades.doProdutos(principal, lista, { transaction, uso: 'base' });
	const saldos = tipo ? await saldosDoTerceiro(tipo, codigo, lista, transaction) : new Map();
	return produtos.map((p) => ({ ...p, codigo: numero(p.codigo), unidade: unidadeBase(unids.get(numero(p.codigo))), saldo: saldos.get(numero(p.codigo)) || 0 }));
}

module.exports.produtos = async function (req, res) {
	try {
		if (!await exigirConsulta(req, res, 'consultar os acertos MPT')) return;
		const tipo = cliFor(req.query.cli_for) || 'C';
		const ids = String(req.query.produtos || '').split(',').map((x) => numero(helper.verificarDecodificarPk(x.trim())));
		const lista = await dadosProdutos(ids, { tipo, codigo: req.query.cod_cli_for });
		res.json({
			casas: await casasQuantidade(),
			data: lista.map(({ custo_medio, ult_custo, indexado, marca, grupo, ...p }) => p),
		});
	} catch (e) {
		responderErro(res, e, 'consultar os produtos do acerto');
	}
};

/* ------------------------------------------------------------------ listagem */

const FROM = () => `FROM ${PRI()}.mvto_saldos m
	LEFT JOIN ${PUB()}.cad_clie cli ON m.CLI_FOR = 'C' AND cli.CODIGO = m.COD_CLI_FOR
	LEFT JOIN ${PUB()}.cad_forn frn ON m.CLI_FOR = 'F' AND frn.CODIGO = m.COD_CLI_FOR
	LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
	LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = m.RESPONSAVEL
	LEFT JOIN ${PRI()}.cad_nf nf ON m.CHAVE_MVTO > 0 AND nf.CODIGO = m.CHAVE_MVTO
	LEFT JOIN ${PRI()}.transacoes tr ON tr.CODIGO = nf.TRANSACAO AND tr.FILIAL = nf.FILIAL
	LEFT JOIN (SELECT ${filtros.NUMERO_ESTORNADO('e')} de, MIN(e.CODIGO) por FROM ${PRI()}.mvto_saldos e
		WHERE e.CHAVE_MVTO = 0 AND e.HISTORICO LIKE '${filtros.PREFIXO_ESTORNO}%' GROUP BY 1) est ON est.de = m.CODIGO AND m.CHAVE_MVTO = 0`;

/** Visibilidade: acertos manuais (sem empresa) para todos; movimentos de nota só das empresas liberadas. */
async function condicaoEmpresas(req) {
	const cond = await filiais.condicao(req, 'nf.FILIAL');
	return cond ? ` AND (m.CHAVE_MVTO = 0 OR (nf.CODIGO IS NOT NULL${cond}))` : '';
}

const escaparLike = (t) => `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;

/** Condições da listagem (filtros rápidos, visibilidade e avançado). */
async function condicoes(req, q, permitido, { comDatas = true } = {}) {
	const where = ['1 = 1'];
	const repl = {};
	const tipo = cliFor(q.cli_for);
	if (tipo) { where.push('m.CLI_FOR = :tipo'); repl.tipo = tipo; }
	const palavras = texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, i) => {
		repl[`t${i}`] = escaparLike(t);
		const ou = [`p.DESCRICAO LIKE :t${i}`, `p.NUM_ORIGINAL LIKE :t${i}`, `p.NUM_FABRICANTE LIKE :t${i}`, `cli.NOME LIKE :t${i}`, `frn.RAZAO_SOCIAL LIKE :t${i}`,
			`frn.NOME_FANTASIA LIKE :t${i}`, `m.HISTORICO LIKE :t${i}`, `v.APELIDO LIKE :t${i}`, `v.NOME LIKE :t${i}`];
		if (/^\d+$/.test(t)) { repl[`n${i}`] = Number(t); ou.push(`m.PRODUTO = :n${i}`, `m.CODIGO = :n${i}`, `m.COD_CLI_FOR = :n${i}`, `nf.NUMERO_NF = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (filtros.ORIGENS[q.origem]) where.push(q.origem === 'acerto' ? 'm.CHAVE_MVTO = 0' : 'm.CHAVE_MVTO <> 0');
	if (['E', 'S'].includes(q.ent_sai)) { where.push('m.ENT_SAI = :ent_sai'); repl.ent_sai = q.ent_sai; }
	if (filtros.SITUACOES[q.situacao]) { where.push(`${filtros.SQL.SITUACAO} = :situacao`); repl.situacao = q.situacao; }
	if (numero(q.cod_cli_for)) { where.push('m.COD_CLI_FOR = :cod_cli_for'); repl.cod_cli_for = numero(q.cod_cli_for); }
	const produto = numero(helper.verificarDecodificarPk(q.produto));
	if (produto) { where.push('m.PRODUTO = :produto'); repl.produto = produto; }
	if (comDatas && dataIso(q.data_inicial)) { where.push('m.DATA_MVTO >= :data_inicial'); repl.data_inicial = q.data_inicial; }
	if (comDatas && dataIso(q.data_final)) { where.push('m.DATA_MVTO <= :data_final'); repl.data_final = q.data_final; }
	if (q.codigos) {
		const codigos = String(q.codigos).split(',').map(numero).filter(Boolean).slice(0, 1000);
		if (codigos.length) { where.push('m.CODIGO IN (:codigos)'); repl.codigos = codigos; }
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
	}
	return { where: where.join(' AND ') + await condicaoEmpresas(req), repl };
}

const ORDENACOES = {
	codigo: 'm.CODIGO {d}', data: 'm.DATA_MVTO {d}, m.HORA_MVTO {d}, m.CODIGO {d}', terceiro: `${filtros.SQL.TERCEIRO} {d}, m.CODIGO DESC`,
	produto: 'p.DESCRICAO {d}, m.CODIGO DESC', ent_sai: 'm.ENT_SAI {d}, m.CODIGO DESC', quantidade: `${filtros.SQL.QTD_DOC} {d}, m.CODIGO DESC`,
	quantidade_base: 'm.QUANTIDADE {d}, m.CODIGO DESC', origem: `${filtros.SQL.ORIGEM} {d}, m.CODIGO DESC`, situacao: `${filtros.SQL.SITUACAO} {d}, m.CODIGO DESC`,
	responsavel: `${filtros.SQL.RESPONSAVEL} {d}, m.CODIGO DESC`, empresa: 'nf.FILIAL {d}, m.CODIGO DESC',
};

function ordemDaListagem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return ORDENACOES[pedida.campo].replace(/\{d\}/g, direcao);
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, m.CODIGO DESC`;
	} catch (e) { /* ordem inválida: a do desktop (data e hora, mais recentes primeiro) */ }
	return 'm.DATA_MVTO DESC, m.HORA_MVTO DESC, m.CODIGO DESC';
}

const COLUNAS_BASE = () => `m.CODIGO codigo, m.CLI_FOR cli_for, m.COD_CLI_FOR cod_cli_for, ${filtros.SQL.TERCEIRO} terceiro_nome, m.ITEM item,
	m.CHAVE_MVTO nota_codigo, IF(m.CHAVE_MVTO = 0, NULL, nf.NUMERO_NF) nota, nf.FILIAL filial, ${filtros.SQL.DATA} data, TIME_FORMAT(m.HORA_MVTO, '%H:%i') hora,
	m.PRODUTO produto, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) produto_descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') produto_referencia,
	IF(p.CODIGO IS NULL, 'N', IF(p.ATIVO = 'N', 'N', 'S')) produto_ativo, m.ENT_SAI ent_sai, ${filtros.SQL.QTD_DOC} quantidade, TRIM(m.UNIDADE) unidade,
	IFNULL(NULLIF(m.FATOR_QTDE, 0), 1) fator, m.QUANTIDADE quantidade_base, m.RESPONSAVEL responsavel, ${filtros.SQL.RESPONSAVEL} responsavel_nome,
	TRIM(m.HISTORICO) historico, ${filtros.SQL.ORIGEM} origem, ${filtros.SQL.SITUACAO} situacao, ${filtros.SQL.ESTORNO_DE} estorno_de, est.por estornado_por`;

const formatarLinha = (l) => ({
	...l, codigo: numero(l.codigo), cod_cli_for: numero(l.cod_cli_for), nota_codigo: numero(l.nota_codigo) || null, quantidade: n7(l.quantidade), fator: n7(l.fator),
	quantidade_base: n7(l.quantidade_base), historico: texto(l.historico), estorno_de: l.estorno_de ? numero(l.estorno_de) : null, estornado_por: l.estornado_por ? numero(l.estornado_por) : null,
});

module.exports.index = async function (req, res) {
	try {
		if (!await exigirConsulta(req, res, 'consultar os acertos MPT')) return;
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
		res.json({ total, data: linhas.map(formatarLinha) });
	} catch (e) {
		responderErro(res, e, 'consultar os acertos MPT');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/* ------------------------------------------------------------------ saldos, resumos e extrato */

const SINAL = "IF(m.ENT_SAI = 'E', m.QUANTIDADE, -m.QUANTIDADE)";
const UNIDADE_BASE = () => `(SELECT TRIM(u.SIGLA) FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = m.PRODUTO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1 LIMIT 1)`;
const AGRUPAMENTOS = { par: 'm.CLI_FOR, m.COD_CLI_FOR, m.PRODUTO', terceiro: 'm.CLI_FOR, m.COD_CLI_FOR', produto: 'm.PRODUTO' };
// Saldo (final) a mostrar: o desktop cortava o negativo em -1 (um saldo de -0,5 sumia)
const FILTROS_SALDO = { com: 'ROUND(saldo, 6) <> 0', positivo: 'ROUND(saldo, 6) > 0', negativo: 'ROUND(saldo, 6) < 0', zerado: 'ROUND(saldo, 6) = 0', todos: '' };
const ORDEM_SALDOS = {
	terceiro: ['terceiro_nome {d}', 'cod_cli_for {d}'], produto: ['produto_descricao {d}', 'produto {d}'], saldo: ['saldo {d}'], anterior: ['anterior {d}'],
	entradas: ['entradas {d}'], saidas: ['saidas {d}'], ultimo: ['ultimo {d}'], movimentos: ['movimentos {d}'], produtos: ['produtos {d}'], terceiros: ['terceiros {d}'],
	valor_custo: ['valor_custo {d}'], valor_unitario: ['valor_unitario {d}'],
};
const COLUNAS_AGRUPAMENTO = {
	par: ['terceiro_nome', 'cod_cli_for', 'produto_descricao', 'produto'], terceiro: ['terceiro_nome', 'cod_cli_for', 'produtos'], produto: ['produto_descricao', 'produto', 'terceiros'],
};

/**
 * Ligações da soma: só as que os filtros usam (a soma sobre 100 mil movimentos com todos os cadastros ligados levava
 * vários segundos); os nomes, a unidade e o controle de lote vêm depois, já por grupo.
 */
function fromDaSoma(where) {
	const usa = (alias) => new RegExp(`\\b${alias}\\.`).test(where);
	const nf = usa('nf') || usa('tr');
	return `FROM ${PRI()}.mvto_saldos m
	${usa('cli') ? `LEFT JOIN ${PUB()}.cad_clie cli ON m.CLI_FOR = 'C' AND cli.CODIGO = m.COD_CLI_FOR` : ''}
	${usa('frn') ? `LEFT JOIN ${PUB()}.cad_forn frn ON m.CLI_FOR = 'F' AND frn.CODIGO = m.COD_CLI_FOR` : ''}
	${usa('p') ? `LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO` : ''}
	${usa('v') ? `LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = m.RESPONSAVEL` : ''}
	${nf ? `LEFT JOIN ${PRI()}.cad_nf nf ON m.CHAVE_MVTO > 0 AND nf.CODIGO = m.CHAVE_MVTO` : ''}
	${usa('tr') ? `LEFT JOIN ${PRI()}.transacoes tr ON tr.CODIGO = nf.TRANSACAO AND tr.FILIAL = nf.FILIAL` : ''}
	${usa('est') ? `LEFT JOIN (SELECT ${filtros.NUMERO_ESTORNADO('e')} de, MIN(e.CODIGO) por FROM ${PRI()}.mvto_saldos e
		WHERE e.CHAVE_MVTO = 0 AND e.HISTORICO LIKE '${filtros.PREFIXO_ESTORNO}%' GROUP BY 1) est ON est.de = m.CODIGO AND m.CHAVE_MVTO = 0` : ''}`;
}

/**
 * Consulta agrupada de saldos (base das visões Saldos, Resumos e Extrato). Com data_inicial, separa o saldo anterior a
 * ela das entradas e saídas do período; com data_final, só conta até ela. Devolve { soma, sql, repl, agrupar, valores }:
 * `soma` são só os números por grupo (para os totais); `sql`, os grupos com nomes e unidade (para a página).
 */
async function montarSaldos(req, q, { extrato = false } = {}) {
	const permitido = await filtros.permitido(req);
	const valores = await filtros.valoresPermitidos(req);
	const cond = await condicoes(req, q, permitido, { comDatas: false });
	const repl = { ...cond.repl };
	const where = [cond.where, 'm.ITEM > 0'];
	const inicial = dataIso(q.data_inicial);
	const final = dataIso(q.data_final);
	if (final) { where.push('m.DATA_MVTO <= :saldo_final'); repl.saldo_final = final; }
	if (inicial) repl.saldo_inicial = inicial;
	const noPeriodo = inicial ? 'm.DATA_MVTO >= :saldo_inicial' : '1 = 1';
	const agrupar = !extrato && AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'par';

	const chaves = [];
	if (agrupar !== 'produto') chaves.push('m.CLI_FOR CLI_FOR', 'm.COD_CLI_FOR COD_CLI_FOR');
	if (agrupar !== 'terceiro') chaves.push('m.PRODUTO PRODUTO');
	const somas = [
		`SUM(IF(${noPeriodo}, 0, ${SINAL})) anterior`,
		`SUM(IF(${noPeriodo} AND m.ENT_SAI = 'E', m.QUANTIDADE, 0)) entradas`,
		`SUM(IF(${noPeriodo} AND m.ENT_SAI = 'S', m.QUANTIDADE, 0)) saidas`,
		`SUM(${SINAL}) saldo`,
		`SUM(IF(${noPeriodo}, 1, 0)) movimentos`,
		`DATE_FORMAT(MAX(IF(${noPeriodo}, m.DATA_MVTO, NULL)), '%Y-%m-%d') ultimo`,
	];
	if (agrupar === 'terceiro') somas.push('COUNT(DISTINCT m.PRODUTO) produtos');
	if (agrupar === 'produto') somas.push('COUNT(DISTINCT m.CLI_FOR, m.COD_CLI_FOR) terceiros');
	// Valor do saldo: quantidade (unidade base) × custo médio ou valor unitário gravados em cada movimento
	if (valores.custo) somas.push(`SUM(${SINAL} * IFNULL(m.CUSTO_MEDIO, 0)) valor_custo`);
	if (valores.unitario) somas.push(`SUM(${SINAL} * m.VALOR_UNITARIO) valor_unitario`);

	const filtroSaldo = FILTROS_SALDO[q.saldo] !== undefined ? FILTROS_SALDO[q.saldo] : (extrato ? '' : FILTROS_SALDO.com);
	const having = [filtroSaldo, extrato ? 'movimentos > 0' : ''].filter(Boolean);
	const whereSql = where.join(' AND ');
	const soma = `SELECT ${[...chaves, ...somas].join(', ')} ${fromDaSoma(whereSql)} WHERE ${whereSql}
		GROUP BY ${AGRUPAMENTOS[agrupar]}${having.length ? ` HAVING ${having.join(' AND ')}` : ''}`;

	// Grupos com os nomes (o derivado se chama "m" para reaproveitar as expressões da listagem)
	const nomes = [];
	const ligacoes = [];
	if (agrupar !== 'produto') {
		nomes.push('m.CLI_FOR cli_for', 'm.COD_CLI_FOR cod_cli_for', `${filtros.SQL.TERCEIRO} terceiro_nome`, `${filtros.SQL.TERCEIRO_DOC} terceiro_doc`);
		ligacoes.push(`LEFT JOIN ${PUB()}.cad_clie cli ON m.CLI_FOR = 'C' AND cli.CODIGO = m.COD_CLI_FOR`, `LEFT JOIN ${PUB()}.cad_forn frn ON m.CLI_FOR = 'F' AND frn.CODIGO = m.COD_CLI_FOR`);
	}
	if (agrupar !== 'terceiro') {
		nomes.push('m.PRODUTO produto', "COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) produto_descricao", "NULLIF(TRIM(p.NUM_ORIGINAL), '') produto_referencia",
			`${UNIDADE_BASE()} unidade`, "IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote");
		ligacoes.push(`LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO`);
	}
	const colunasSoma = somas.map((x) => `m.${x.split(' ').pop()}`);
	const sql = `SELECT ${[...nomes, ...colunasSoma].join(', ')} FROM (${soma}) m ${ligacoes.join(' ')}`;
	return { soma, sql, repl, agrupar, valores };
}

// Ordens que só existem em um agrupamento (ex.: "produtos" só no resumo por cliente/fornecedor)
const ORDEM_DISPONIVEL = { terceiro: (a) => a !== 'produto', produto: (a) => a !== 'terceiro', produtos: (a) => a === 'terceiro', terceiros: (a) => a === 'produto' };

function ordemDosSaldos(q, agrupar) {
	let campo = agrupar === 'produto' ? 'produto' : 'terceiro';
	let direcao = 'ASC';
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		if (pedida && ORDEM_SALDOS[pedida.campo] && (!ORDEM_DISPONIVEL[pedida.campo] || ORDEM_DISPONIVEL[pedida.campo](agrupar))) {
			campo = pedida.campo;
			if (String(pedida.ordem).toLowerCase() === 'desc') direcao = 'DESC';
		}
	} catch (e) { /* ordem padrão */ }
	// Desempate estável: o agrupamento na ordem natural
	const desempate = COLUNAS_AGRUPAMENTO[agrupar].filter((c) => !['produtos', 'terceiros'].includes(c)).map((c) => `${c} ASC`);
	return [...ORDEM_SALDOS[campo].map((x) => x.replace('{d}', direcao)), ...desempate].join(', ');
}

const formatarSaldo = (l) => {
	const r = { ...l, anterior: n7(l.anterior), entradas: n7(l.entradas), saidas: n7(l.saidas), saldo: n7(l.saldo), movimentos: numero(l.movimentos) };
	if (l.cod_cli_for !== undefined) r.cod_cli_for = numero(l.cod_cli_for);
	if (l.produto !== undefined) r.produto = numero(l.produto);
	['produtos', 'terceiros'].forEach((c) => { if (l[c] !== undefined) r[c] = numero(l[c]); });
	['valor_custo', 'valor_unitario'].forEach((c) => { if (l[c] !== undefined) r[c] = Math.round(numero(l[c]) * 100) / 100; });
	return r;
};

/** Contagem e totais de todos os grupos (rodapé da grid e do relatório). */
async function totaisDosSaldos(base) {
	const extras = ['valor_custo', 'valor_unitario'].filter((c) => base.valores[c === 'valor_custo' ? 'custo' : 'unitario']).map((c) => `, SUM(${c}) ${c}`).join('');
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(anterior) anterior, SUM(entradas) entradas, SUM(saidas) saidas, SUM(saldo) saldo, SUM(movimentos) movimentos${extras}
		FROM (${base.soma}) t`, base.repl);
	const totais = formatarSaldo(t || {});
	delete totais.total;
	return { total: numero(t && t.total), totais };
}

const pagina = (q, padrao) => {
	const limit = q.limit === undefined ? padrao : parseInt(q.limit, 10);
	return limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
};

module.exports.saldos = async function (req, res) {
	try {
		if (!await exigirConsulta(req, res, 'consultar os saldos MPT')) return;
		const q = req.query;
		const base = await montarSaldos(req, q);
		const [{ total, totais }, linhas] = await Promise.all([
			totaisDosSaldos(base),
			consultar(`SELECT * FROM (${base.sql}) t ORDER BY ${ordemDosSaldos(q, base.agrupar)} ${pagina(q, 100)}`, base.repl),
		]);
		res.json({ total, totais, agrupar: base.agrupar, valores: base.valores, data: linhas.map(formatarSaldo) });
	} catch (e) {
		responderErro(res, e, 'consultar os saldos MPT');
	}
};

const MAX_MOVIMENTOS_GRUPO = 500;

/**
 * GET /acerto_mpt/extrato — como o relatório analítico do desktop agrupado: cada cliente/fornecedor + produto com
 * movimento no período traz o saldo anterior, os movimentos com o saldo corrido (unidade base) e o saldo final.
 * Na tela, até 500 movimentos por grupo (mais_movimentos diz quantos ficaram de fora); com limit=-1 (exportação), todos.
 */
module.exports.extrato = async function (req, res) {
	try {
		if (!await exigirConsulta(req, res, 'consultar o extrato MPT')) return;
		const q = req.query;
		const base = await montarSaldos(req, q, { extrato: true });
		const [{ total, totais }, linhasGrupos] = await Promise.all([
			totaisDosSaldos(base),
			consultar(`SELECT * FROM (${base.sql}) t ORDER BY ${ordemDosSaldos(q, 'par')} ${pagina(q, 20)}`, base.repl),
		]);
		const grupos = linhasGrupos.map(formatarSaldo);
		if (!grupos.length) return res.json({ total, totais, valores: base.valores, data: [] });

		const permitido = await filtros.permitido(req);
		const cond = await condicoes(req, q, permitido);
		const pares = grupos.map((g) => `('${g.cli_for === 'F' ? 'F' : 'C'}', ${numero(g.cod_cli_for)}, ${numero(g.produto)})`).join(', ');
		const valores = [base.valores.custo ? ', m.CUSTO_MEDIO custo_base' : '', base.valores.unitario ? ', m.VALOR_UNITARIO unitario_base' : ''].join('');
		const movimentos = await consultar(`SELECT ${COLUNAS_BASE()}, ${filtros.SQL.LOTES()} lotes${valores}
			${FROM()} WHERE ${cond.where} AND m.ITEM > 0 AND (m.CLI_FOR, m.COD_CLI_FOR, m.PRODUTO) IN (${pares})
			ORDER BY m.CLI_FOR, m.COD_CLI_FOR, m.PRODUTO, m.DATA_MVTO, m.HORA_MVTO, m.CODIGO`, cond.repl);

		const chave = (x) => `${x.cli_for}|${numero(x.cod_cli_for)}|${numero(x.produto)}`;
		const porGrupo = new Map(grupos.map((g) => [chave(g), { ...g, saldo_final: g.saldo, lista: [], mais_movimentos: 0 }]));
		const semLimite = parseInt(q.limit, 10) < 0;
		const corrido = new Map();
		movimentos.forEach((m) => {
			const g = porGrupo.get(chave(m));
			if (!g) return;
			const saldo = n7((corrido.has(g) ? corrido.get(g) : g.anterior) + (m.ent_sai === 'S' ? -1 : 1) * numero(m.quantidade_base));
			corrido.set(g, saldo);
			if (!semLimite && g.lista.length >= MAX_MOVIMENTOS_GRUPO) { g.mais_movimentos += 1; return; }
			const fator = numero(m.fator) || 1;
			const item = { ...formatarLinha(m), saldo, lotes: m.lotes || null };
			delete item.custo_base;
			delete item.unitario_base;
			if (base.valores.custo) Object.assign(item, { custo: n7(numero(m.custo_base) * fator), valor_custo: Math.round(numero(m.custo_base) * numero(m.quantidade_base) * 100) / 100 });
			if (base.valores.unitario) Object.assign(item, { unitario: n7(numero(m.unitario_base) * fator), valor_unitario: Math.round(numero(m.unitario_base) * numero(m.quantidade_base) * 100) / 100 });
			g.lista.push(item);
		});
		res.json({
			total, totais, valores: base.valores,
			data: grupos.map((g) => {
				const r = porGrupo.get(chave(g));
				const { lista, ...dados } = r;
				return { ...dados, movimentos_lista: lista };
			}),
		});
	} catch (e) {
		responderErro(res, e, 'consultar o extrato MPT');
	}
};

/* ------------------------------------------------------------------ um movimento */

async function lerMovimento(req, codigo, transaction) {
	const [l] = await consultar(`SELECT ${COLUNAS_BASE()}, m.CUSTO_MEDIO custo_medio, m.VALOR_UNITARIO valor_unitario, m.FATOR_VAL fator_val, ${filtros.SQL.TERCEIRO_DOC} terceiro_doc,
			${filtros.SQL.TRANSACAO} transacao, IF(p.MOV_SALDO = 'S', 'S', 'N') mov_saldo
		${FROM()} WHERE m.CODIGO = :codigo${await condicaoEmpresas(req)}`, { codigo }, transaction);
	return l || null;
}

module.exports.detalhe = async function (req, res) {
	try {
		if (!await exigirConsulta(req, res, 'consultar os acertos MPT')) return;
		const codigo = numero(helper.verificarDecodificarPk(req.params.codigo));
		const l = await lerMovimento(req, codigo);
		if (!l) return res.status(404).json({ message: `Movimento ${codigo} não encontrado ou de uma empresa que você não pode consultar.` });
		const { custo: custos, unitario } = await filtros.valoresPermitidos(req);
		const r = formatarLinha(l);
		delete r.custo_medio;
		delete r.valor_unitario;
		if (custos) Object.assign(r, { custo_medio: n7(l.custo_medio), valor_medio: n7(numero(l.custo_medio) * numero(l.quantidade_base)) });
		if (unitario) r.valor_unitario = n7(l.valor_unitario);
		const saldo = (await saldosDoTerceiro(l.cli_for, l.cod_cli_for, [l.produto])).get(numero(l.produto)) || 0;
		res.json({ ...r, ver_custos: !!custos, ver_unitario: !!unitario, saldo_atual: saldo, pode_estornar: r.situacao === 'normal' });
	} catch (e) {
		responderErro(res, e, 'consultar o movimento MPT');
	}
};

/* ------------------------------------------------------------------ gravar */

const ROTULOS = {
	cli_for: 'Cliente/fornecedor', produto: 'Produto', ent_sai: 'Entrada/saída', quantidade: 'Quantidade', unidade: 'Unidade', data: 'Data', historico: 'Histórico',
	estorno_de: 'Estorno do acerto', situacao: 'Situação', acerto_estoque: 'Acerto de estoque',
};

/** Insere os acertos de um cliente/fornecedor (ITEM sequencial a partir do maior, lido com trava). */
async function inserirAcertos(linhas, { tipo, codigo, data, hora, usuario, transaction }) {
	const [m] = await consultar(`SELECT IFNULL(MAX(ITEM), 0) n FROM ${PRI()}.mvto_saldos WHERE COD_CLI_FOR = :codigo AND CLI_FOR = :tipo AND CHAVE_MVTO = 0 FOR UPDATE`,
		{ codigo, tipo }, transaction);
	let item = numero(m && m.n);
	const gravados = [];
	for (const l of linhas) {
		item += 1;
		try {
			const [id] = await principal.query(`INSERT INTO ${PRI()}.mvto_saldos (COD_CLI_FOR, CLI_FOR, PRODUTO, ENT_SAI, CUSTO_MEDIO, QUANTIDADE, UNIDADE, FATOR_VAL, FATOR_QTDE,
					CHAVE_MVTO, DATA_MVTO, HORA_MVTO, RESPONSAVEL, HISTORICO, ITEM)
				VALUES (:codigo, :tipo, :produto, :ent_sai, :custo, :quantidade, :unidade, :fator_val, :fator_qtde, 0, :data, :hora, :usuario, :historico, :item)`, {
				type: QueryTypes.INSERT, transaction,
				replacements: {
					codigo, tipo, produto: l.produto, ent_sai: l.entSai, custo: Math.round(numero(l.custoMedio) * 1e6) / 1e6, quantidade: n7(l.quantidadeBase),
					unidade: l.unidade.sigla, fator_val: n7(l.unidade.fatorVal || 1), fator_qtde: n7(l.unidade.fatorQtde || 1), data, hora, usuario, historico: l.historico, item,
				},
			});
			gravados.push({ codigo: numero(id), item });
		} catch (erro) {
			const e = erro && (erro.parent || erro.original || erro);
			if (e && (e.code === 'ER_DUP_ENTRY' || e.errno === 1062)) throw new ErroMpt(409, 'Outra gravação de acerto MPT deste cliente/fornecedor aconteceu ao mesmo tempo. Grave de novo.');
			throw erro;
		}
	}
	return gravados;
}

const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const agora = () => new Date().toTimeString().slice(0, 8);

module.exports.criar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_NOVO, 'lançar acertos MPT')) return;
		const b = req.body || {};
		const problemas = [];
		const tipo = cliFor(b.cli_for);
		const historico = texto(b.historico);
		const data = b.data ? dataIso(String(b.data).slice(0, 10)) : hoje();
		if (!tipo) problemas.push('Informe se o acerto é de cliente ou de fornecedor.');
		const t = tipo && numero(b.cod_cli_for) ? await terceiro(tipo, b.cod_cli_for) : null;
		if (tipo && !t) problemas.push(numero(b.cod_cli_for) ? `O ${NOME_TIPO[tipo]} ${numero(b.cod_cli_for)} não existe.` : `Escolha o ${NOME_TIPO[tipo]}.`);
		if (!data) problemas.push('Informe uma data válida.');
		else if (data > hoje()) problemas.push('A data do acerto não pode ser futura.');
		else if (data < '2000-01-01') problemas.push('Informe uma data a partir de 01/01/2000.');
		if (!historico) problemas.push('Informe o histórico do acerto (o motivo).');
		if (historico.length > MAX_HISTORICO) problemas.push(`O histórico aceita até ${MAX_HISTORICO} caracteres.`);
		const itens = Array.isArray(b.itens) ? b.itens : [];
		if (!itens.length) problemas.push('Informe ao menos um produto com quantidade maior que zero.');
		if (itens.length > MAX_ITENS) problemas.push(`Um acerto aceita até ${MAX_ITENS} produtos por vez.`);
		const acertarEstoque = b.acertar_estoque === true || b.acertar_estoque === 'S' || b.acertar_estoque === 'true';
		if (acertarEstoque && !await helper.verificarPermissao(PERMISSAO_ACERTO_ESTOQUE, req.userId)) {
			return res.status(403).json({ message: `Você não tem permissão para acertar também o estoque.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${acertoEstoque.compartilhado.CAMINHO_PERMISSAO} &gt; 049.02 - Novo</small>` });
		}
		let setor = null;
		if (acertarEstoque) {
			try {
				setor = await acertoEstoque.compartilhado.setorDoAcerto(req, b.setor);
			} catch (e) {
				if (!(e instanceof acertoEstoque.compartilhado.ErroAcerto) || e.status === 403) throw e;
				problemas.push(e.message);
			}
		}
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), problemas });

		const casas = await casasQuantidade();
		const indice = await acertoEstoque.compartilhado.indiceSistema();
		const ids = itens.map((it) => numero(helper.verificarDecodificarPk(it && it.produto)));
		const dados = new Map((await dadosProdutos(ids, { tipo, codigo: t.codigo })).map((p) => [p.codigo, p]));
		const linhas = [];
		const vistos = new Set();
		itens.forEach((it, i) => {
			const p = dados.get(ids[i]);
			const rotulo = `Linha ${i + 1}${p ? ` (${p.codigo} - ${p.descricao})` : ''}`;
			const entSai = String((it && it.ent_sai) || '').toUpperCase();
			const quantidade = Number(String((it && it.quantidade) ?? '').replace(',', '.'));
			if (!p) { problemas.push(`Linha ${i + 1}: escolha um produto existente.`); return; }
			if (vistos.has(p.codigo)) problemas.push(`${rotulo}: o produto está repetido; junte as quantidades numa linha só.`);
			vistos.add(p.codigo);
			if (!['E', 'S'].includes(entSai)) problemas.push(`${rotulo}: escolha entrada ou saída.`);
			if (!Number.isFinite(quantidade) || !(quantidade > 0)) { problemas.push(`${rotulo}: a quantidade deve ser maior que zero.`); return; }
			const msg = unidades.conferirQuantidade({ quantidade, unidade: p.unidade, casas, rotulo: `${rotulo}: a quantidade` });
			if (msg) problemas.push(msg);
			if (acertarEstoque && p.controla_lote === 'S') problemas.push(`${rotulo}: o produto controla lote/série; para acertar o estoque dele, use a tela Acertos de estoque (que pede os lotes) e desmarque "Acertar também o estoque" aqui.`);
			const custo = unidades.custoDoMovimento(p, { indice });
			linhas.push({
				produto: p.codigo, descricao: p.descricao, marca: p.marca, grupo: p.grupo, entSai, quantidadeBase: quantidade, quantidade,
				unidade: { sigla: p.unidade.sigla, item: p.unidade.item, fatorQtde: 1, fatorVal: 1 }, custoMedio: custo.custoMedio, ultCusto: custo.ultCusto,
				historico, ativo: p.ativo, movSaldo: p.mov_saldo, saldoAntes: p.saldo,
			});
		});
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), problemas });

		const usuario = numero(req.userId);
		const hora = data === hoje() ? agora() : '00:00:00';
		const nomeTerceiro = `${t.codigo} - ${t.nome}`;
		const resultado = await principal.transaction(async (transaction) => {
			const mpt = await inserirAcertos(linhas, { tipo, codigo: numero(t.codigo), data, hora, usuario, transaction });
			let estoque = [];
			if (acertarEstoque) {
				const bloqueios = [];
				for (const l of linhas) {
					const msg = await balanco.bloqueio({ marca: l.marca, grupo: l.grupo, setor: setor.codigo }, { transaction });
					if (msg) bloqueios.push(`${l.produto} - ${l.descricao}: ${msg}`);
				}
				if (bloqueios.length) throw new ErroMpt(422, [...new Set(bloqueios)].join(' '), { problemas: bloqueios });
				// Como o desktop: o mesmo sentido do acerto MPT, com " - MPT <cliente>" no histórico
				estoque = await acerto.gravar(linhas.map((l) => ({
					produto: l.produto, entSai: l.entSai, quantidade: l.quantidade, unidade: l.unidade, custoMedio: l.custoMedio, ultCusto: l.ultCusto,
					grade: 0, opcaoGrade: false, historico: acerto.historicoGravado(`${historico} - MPT ${NOME_TIPO[tipo]} ${nomeTerceiro}`, l.entSai),
				})), { transaction, req, setor: setor.codigo, usuario });
			}
			return { mpt, estoque };
		});

		for (const [i, g] of resultado.mpt.entries()) {
			const l = linhas[i];
			const est = resultado.estoque[i];
			await auditoria.registrar(req, {
				tabela: 'mvto_saldos', entidade: 'Acerto MPT', registroId: g.codigo, acao: 'I', rotulos: ROTULOS,
				descricao: `${l.entSai === 'S' ? 'saída' : 'entrada'} de ${l.quantidade} ${l.unidade.sigla} do produto ${l.produto} (${NOME_TIPO[tipo]} ${t.codigo})`,
				depois: {
					cli_for: `${NOME_TIPO[tipo] === 'cliente' ? 'Cliente' : 'Fornecedor'} ${nomeTerceiro}`, produto: `${l.produto} - ${l.descricao}`, ent_sai: l.entSai === 'S' ? 'Saída' : 'Entrada',
					quantidade: l.quantidade, unidade: l.unidade.sigla, data, historico, ...(est ? { acerto_estoque: `Acerto de estoque ${est.item} no setor ${setor.codigo} - ${setor.nome}` } : {}),
				},
			});
			if (est) {
				await auditoria.registrar(req, {
					tabela: 'ace_hist', entidade: 'Acerto de estoque', registroId: est.item, acao: 'I', rotulos: acertoEstoque.compartilhado.ROTULOS,
					descricao: `${l.entSai === 'S' ? 'saída' : 'entrada'} de ${l.quantidade} ${l.unidade.sigla} do produto ${l.produto} (junto com o acerto MPT ${g.codigo})`,
					depois: { produto: `${l.produto} - ${l.descricao}`, setor: `${setor.codigo} - ${setor.nome}`, ent_sai: l.entSai === 'S' ? 'Saída' : 'Entrada', quantidade: l.quantidade, unidade: l.unidade.sigla, historico },
				});
			}
		}

		const avisos = [];
		linhas.forEach((l) => {
			const depois = n7(l.saldoAntes + (l.entSai === 'S' ? -l.quantidade : l.quantidade));
			if (depois < 0) avisos.push(`${l.produto} - ${l.descricao}: o saldo MPT do ${NOME_TIPO[tipo]} ficou negativo (${depois}).`);
			if (l.movSaldo !== 'S') avisos.push(`${l.produto} - ${l.descricao}: o produto não tem "Movimenta M.P.T." marcado no cadastro; as notas não movimentam o saldo dele.`);
			if (l.ativo === 'N') avisos.push(`${l.produto} - ${l.descricao}: o produto está inativo.`);
		});
		resultado.estoque.forEach((g) => avisos.push(...(g.avisos || [])));
		const n = resultado.mpt.length;
		res.status(201).json({
			message: `${n === 1 ? `Acerto MPT ${resultado.mpt[0].codigo} gravado` : `${n} acertos MPT gravados (nº ${resultado.mpt.map((g) => g.codigo).join(', ')})`}${resultado.estoque.length ? `, com ${resultado.estoque.length === 1 ? `o acerto de estoque ${resultado.estoque[0].item}` : `os acertos de estoque ${resultado.estoque.map((g) => g.item).join(', ')}`} no setor ${setor.codigo} - ${setor.nome}` : ''}.`,
			acertos: resultado.mpt.map((g, i) => ({ codigo: g.codigo, item: g.item, produto: linhas[i].produto, ent_sai: linhas[i].entSai })),
			acertos_estoque: resultado.estoque.map((g) => g.item),
			avisos,
		});
	} catch (e) {
		responderErro(res, e, 'gravar o acerto MPT');
	}
};

module.exports.estornar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_NOVO, 'estornar acertos MPT')) return;
		const codigo = numero(helper.verificarDecodificarPk(req.params.codigo));
		const motivo = texto((req.body || {}).motivo);
		const original = await lerMovimento(req, codigo);
		if (!original) return res.status(404).json({ message: `Movimento ${codigo} não encontrado ou de uma empresa que você não pode consultar.` });
		if (numero(original.nota_codigo)) return res.status(409).json({ message: `O movimento ${codigo} foi gerado pela nota ${original.nota || original.nota_codigo}: só os acertos manuais podem ser estornados aqui. Para desfazer o movimento da nota, cancele ou devolva a nota.` });
		if (original.estornado_por) return res.status(409).json({ message: `O acerto ${codigo} já foi estornado pelo acerto ${original.estornado_por}.` });
		if (original.estorno_de) return res.status(409).json({ message: `O acerto ${codigo} é o estorno do acerto ${original.estorno_de} e não pode ser estornado. Se precisar, lance um novo acerto.` });
		const historico = `${filtros.PREFIXO_ESTORNO}${codigo}: ${motivo}`;
		if (!motivo) return res.status(422).json({ message: 'Informe o motivo do estorno.', campos: ['motivo'] });
		if (historico.length > MAX_HISTORICO) return res.status(422).json({ message: `O motivo aceita até ${MAX_HISTORICO - (historico.length - motivo.length)} caracteres.` });

		const oposto = original.ent_sai === 'S' ? 'E' : 'S';
		const usuario = numero(req.userId);
		const [novo] = await principal.transaction(async (transaction) => {
			// Trava o acerto estornado e confere de novo que ninguém o estornou ao mesmo tempo
			await consultar(`SELECT CODIGO FROM ${PRI()}.mvto_saldos WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
			const [ja] = await consultar(`SELECT CODIGO FROM ${PRI()}.mvto_saldos WHERE CHAVE_MVTO = 0 AND HISTORICO LIKE :prefixo LIMIT 1 FOR UPDATE`,
				{ prefixo: `${filtros.PREFIXO_ESTORNO}${codigo}:%` }, transaction);
			if (ja) throw new ErroMpt(409, `O acerto ${codigo} já foi estornado pelo acerto ${ja.CODIGO}.`);
			// Mesma quantidade, unidade, fator e custo do acerto estornado, para desfazer exatamente o saldo
			return inserirAcertos([{
				produto: numero(original.produto), entSai: oposto, quantidadeBase: numero(original.quantidade_base), custoMedio: numero(original.custo_medio),
				unidade: { sigla: texto(original.unidade) || 'UND', fatorQtde: numero(original.fator) || 1, fatorVal: numero(original.fator_val) || 1 }, historico,
			}], { tipo: original.cli_for, codigo: numero(original.cod_cli_for), data: hoje(), hora: agora(), usuario, transaction });
		});
		await auditoria.registrar(req, {
			tabela: 'mvto_saldos', entidade: 'Acerto MPT', registroId: novo.codigo, acao: 'I', rotulos: ROTULOS, descricao: `estorno do acerto MPT ${codigo}`,
			depois: { produto: `${original.produto} - ${original.produto_descricao}`, ent_sai: oposto === 'S' ? 'Saída' : 'Entrada', quantidade: n7(original.quantidade), unidade: texto(original.unidade), historico, estorno_de: codigo },
		});
		await auditoria.registrar(req, {
			tabela: 'mvto_saldos', entidade: 'Acerto MPT', registroId: codigo, acao: 'A', rotulos: ROTULOS, descricao: `estornado pelo acerto MPT ${novo.codigo}`,
			antes: { situacao: 'Acerto' }, depois: { situacao: `Estornado pelo acerto ${novo.codigo}: ${motivo}` },
		});
		const saldo = (await saldosDoTerceiro(original.cli_for, original.cod_cli_for, [original.produto])).get(numero(original.produto)) || 0;
		res.status(201).json({
			message: `Acerto MPT ${codigo} estornado pelo acerto ${novo.codigo}.`,
			codigo: novo.codigo,
			avisos: [
				...(saldo < 0 ? [`O saldo MPT do ${NOME_TIPO[original.cli_for]} neste produto ficou negativo (${saldo}).`] : []),
				'Se este acerto também acertou o estoque, estorne o acerto de estoque em Compras > Estoque > Acertos de estoque.',
			],
		});
	} catch (e) {
		responderErro(res, e, 'estornar o acerto MPT');
	}
};

module.exports.PERMISSOES = { PERMISSAO_CONSULTAR, PERMISSAO_NOVO, PERMISSAO_RELATORIOS };
module.exports._teste = { unidadeBase, ErroMpt, cliFor };
