const { QueryTypes } = require('sequelize');
const db_xlog = require('../../databases/sq_xlog');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosOcorrencia = require('./separacao_ocorrencia_filtros');
const { montarResumo, TIPOS, RESULTADOS, TIPOS_PEDIDO, rotuloTipo } = require('../../services/vendas/separacao_ocorrencia_resumo');

/*
 * Vendas > Relatórios gerenciais > Ocorrências da separação: consulta do log gravado pela aplicação SAX Separação
 * (xlog.separacao_sessao e xlog.separacao_ocorrencia, script_separacao_ocorrencias.sql). Só leitura. Desde 13/11/2026
 * também as ocorrências da conferência do recebimento do pedido de compra (TIPO_PEDIDO = 'C', fornecedor no lugar do
 * cliente; script_conferencia_recebimento.sql); filtro tipo_pedido = V | C.
 *
 * Filtros (querystring, combináveis; valem para a listagem e para o resumo):
 *   data_inicial / data_final (AAAA-MM-DD), tipo (lista separada por vírgula), usuario (lista), produto, orcamento,
 *   empresa, sessao, texto (código lido, descrição/referência do produto, cliente, mensagem ou nº do pedido), avancado.
 * As sessões (leituras aceitas) seguem só os filtros que existem nelas: período, colaborador, pedido e empresa.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Relatório Gerencial > 1017 - Ocorrências da separação
const PERMISSAO_CONSULTAR = '1017.01';
const PERMISSAO_RELATORIOS = '1017.02';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 1017 - Ocorrências da separação';

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} as ocorrências da separação.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`,
	});
}

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_xlog.query(sql, { type: QueryTypes.SELECT, replacements });

const ORDENACOES = {
	id: 'oc.ID', data_hora: 'oc.DATA_HORA', tipo: 'oc.TIPO', produto: 'oc.PRODUTO', produto_descricao: 'p.DESCRICAO',
	produto_referencia: 'p.REFERENCIA', colaborador: 'v.NOME', orcamento: 'oc.ORCAMENTO', mensagem: 'oc.MENSAGEM',
	codigo_lido: 'oc.CODIGO_LIDO', sequencia: 'oc.SEQUENCIA', qtde_pedido: 'oc.QTDE_PEDIDO', qtde_separada: 'oc.QTDE_SEPARADA',
	fator_qtde: 'oc.FATOR_QTDE', cliente_nome: 'cliente_nome', tipo_pedido: 'oc.TIPO_PEDIDO', empresa_id: 'oc.EMPRESA_ID', estacao: 'oc.ESTACAO',
	resultado: 's.RESULTADO', sessao_id: 'oc.SESSAO_ID',
};

const FROM = () => `
	  FROM ${P()}_xlog.separacao_ocorrencia oc
	  LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = oc.PRODUTO AND oc.PRODUTO > 0
	  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = oc.USUARIO_ID
	  LEFT JOIN ${P()}_principal.cad_orca o ON o.CODIGO = oc.ORCAMENTO AND oc.TIPO_PEDIDO = 'V'
	  LEFT JOIN ${P()}_publico.cad_clie c ON c.CODIGO = o.CLIENTE
	  LEFT JOIN ${P()}_principal.cad_comp cc ON cc.CODIGO = oc.ORCAMENTO AND oc.TIPO_PEDIDO = 'C'
	  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = cc.FORNECEDOR
	  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = oc.EMPRESA_ID
	  LEFT JOIN ${P()}_xlog.separacao_sessao s ON s.ID = oc.SESSAO_ID`;

const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const inteiros = (v) => String(v || '').split(',').map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x) && x > 0);
const tiposValidos = (v) => String(v || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => TIPOS[x]);
const escaparLike = (t) => String(t).replace(/[\\%_]/g, (c) => '\\' + c);

/**
 * Condições da consulta a partir da querystring. Devolve { oc, sessao, repl, soOcorrencia } — oc: WHERE das ocorrências
 * (apelidos da listagem), sessao: WHERE das sessões (apelido "s"), soOcorrencia: há filtros que não existem na sessão.
 * Lança ErroFiltro para filtro avançado inválido.
 */
async function condicoes(req) {
	const q = req.query;
	const oc = ['1 = 1'];
	const sessao = ['1 = 1'];
	const repl = {};
	let soOcorrencia = false;

	// Empresas liberadas para o usuário (Colaboradores > Liberação de filial)
	oc.push(`1 = 1${await filiais.condicao(req, 'oc.EMPRESA_ID')}`);
	sessao.push(`1 = 1${await filiais.condicao(req, 's.EMPRESA_ID')}`);

	const di = dataIso(q.data_inicial);
	const df = dataIso(q.data_final);
	if (di) { repl.di = `${di} 00:00:00`; oc.push('oc.DATA_HORA >= :di'); sessao.push('s.INICIO >= :di'); }
	if (df) { repl.df = `${df} 23:59:59`; oc.push('oc.DATA_HORA <= :df'); sessao.push('s.INICIO <= :df'); }

	const usuarios = inteiros(q.usuario);
	if (usuarios.length) { repl.usuarios = usuarios; oc.push('oc.USUARIO_ID IN (:usuarios)'); sessao.push('s.USUARIO_ID IN (:usuarios)'); }
	const orcamento = parseInt(q.orcamento, 10);
	if (orcamento > 0) { repl.orcamento = orcamento; oc.push('oc.ORCAMENTO = :orcamento'); sessao.push('s.ORCAMENTO = :orcamento'); }
	const empresa = parseInt(q.empresa, 10);
	if (empresa > 0) { repl.empresa = empresa; oc.push('oc.EMPRESA_ID = :empresa'); sessao.push('s.EMPRESA_ID = :empresa'); }
	// Venda (separação) ou compra (conferência do recebimento)
	const tipoPedido = String(q.tipo_pedido || '').trim().toUpperCase();
	if (TIPOS_PEDIDO[tipoPedido]) { repl.tipoPedido = tipoPedido; oc.push('oc.TIPO_PEDIDO = :tipoPedido'); sessao.push('s.TIPO_PEDIDO = :tipoPedido'); }
	const sessaoId = parseInt(q.sessao, 10);
	if (sessaoId > 0) { repl.sessao = sessaoId; oc.push('oc.SESSAO_ID = :sessao'); sessao.push('s.ID = :sessao'); }

	// Só nas ocorrências
	const tipos = tiposValidos(q.tipo);
	if (tipos.length) { repl.tipos = tipos; oc.push('oc.TIPO IN (:tipos)'); soOcorrencia = true; }
	if (q.produto !== undefined && q.produto !== '' && Number.isInteger(Number(q.produto)) && Number(q.produto) >= 0) {
		repl.produto = Number(q.produto); oc.push('oc.PRODUTO = :produto'); soOcorrencia = true;
	}
	const texto = String(q.texto || '').trim().slice(0, 100);
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		const partes = ['oc.CODIGO_LIDO LIKE :texto', 'p.DESCRICAO LIKE :texto', 'p.REFERENCIA LIKE :texto', 'c.NOME LIKE :texto', 'f.RAZAO_SOCIAL LIKE :texto', 'f.NOME_FANTASIA LIKE :texto', 'oc.MENSAGEM LIKE :texto'];
		if (/^\d{1,9}$/.test(texto)) { repl.textoNumero = Number(texto); partes.push('oc.ORCAMENTO = :textoNumero', 'oc.PRODUTO = :textoNumero'); }
		oc.push(`(${partes.join(' OR ')})`);
		soOcorrencia = true;
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtrosOcorrencia.campos(), { permitido: await filtrosOcorrencia.permitido(req) });
		if (compilado.sql) { oc.push(compilado.sql); Object.assign(repl, compilado.repl); soOcorrencia = true; }
	}
	return { oc: oc.join(' AND '), sessao: sessao.join(' AND '), repl, soOcorrencia };
}

async function podeConsultar(req, res) {
	if (await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId)) return true;
	semPermissao(res, 'consultar', 'Consultar (1017.01)');
	return false;
}

function erroFiltro(res, erro) {
	if (erro instanceof ErroFiltro) {
		res.status(422).json({ message: erro.message, erros: [erro.message] });
		return true;
	}
	return false;
}

/** GET /separacao_ocorrencia — listagem paginada das ocorrências. */
module.exports.index = async function (req, res) {
	try {
		if (!await podeConsultar(req, res)) return;
		const q = req.query;
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		// Sem paginação = exportação (XLSX, CSV e PDF): exige Relatórios
		if (limit === -1 && !await helper.verificarPermissao(PERMISSAO_RELATORIOS, req.userId)) {
			return semPermissao(res, 'exportar', 'Relatórios (1017.02)');
		}

		let filtro;
		try { filtro = await condicoes(req); } catch (erro) { if (erroFiltro(res, erro)) return; throw erro; }

		const [{ total }] = await consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${filtro.oc}`, filtro.repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		// Colunas escolhidas (todas vêm na listagem base; a lista só valida as chaves)
		const catalogo = filtrosOcorrencia.colunas();
		const escolhidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : [];

		let ordem = 'oc.DATA_HORA DESC, oc.ID DESC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}, oc.ID DESC`;
		} catch (e) { /* ordem inválida: usa a padrão */ }

		let paginacao = '';
		if (limit !== -1) {
			paginacao = ` LIMIT ${limit > 0 ? Math.min(limit, 1000) : 100} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;
		}
		const linhas = await consultar(`
			SELECT oc.ID id, DATE_FORMAT(oc.DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora, oc.TIPO tipo, oc.SESSAO_ID sessao_id,
			       oc.ORCAMENTO orcamento, oc.EMPRESA_ID empresa_id, e.NOME_REDUZ empresa_nome,
			       oc.USUARIO_ID usuario_id, oc.APELIDO apelido, v.NOME colaborador, oc.ESTACAO estacao,
			       oc.CODIGO_LIDO codigo_lido, oc.PRODUTO produto, p.DESCRICAO produto_descricao, p.REFERENCIA produto_referencia,
			       oc.SEQUENCIA sequencia, oc.QTDE_PEDIDO qtde_pedido, oc.QTDE_SEPARADA qtde_separada, oc.FATOR_QTDE fator_qtde,
			       oc.MENSAGEM mensagem, oc.TIPO_PEDIDO tipo_pedido, COALESCE(o.CLIENTE, cc.FORNECEDOR) cliente_id,
			       COALESCE(c.NOME, NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL) cliente_nome, s.RESULTADO resultado, s.VERSAO_APP versao_app
			${FROM()}
			 WHERE ${filtro.oc}
			 ORDER BY ${ordem}${paginacao}`, filtro.repl);

		const data = linhas.map((l) => ({
			...l,
			id: helper.verificarCodificarPk(l.id),
			tipo_rotulo: rotuloTipo(l.tipo, l.tipo_pedido),
			tipo_pedido_rotulo: TIPOS_PEDIDO[l.tipo_pedido] || '',
			colaborador: String(l.colaborador || l.apelido || '').trim(),
			produto_descricao: l.produto_descricao ? String(l.produto_descricao).trim() : '',
			produto_referencia: l.produto_referencia ? String(l.produto_referencia).trim() : '',
			cliente_nome: l.cliente_nome ? String(l.cliente_nome).trim() : '',
			empresa_nome: l.empresa_id ? `${l.empresa_id} - ${String(l.empresa_nome || '').trim()}` : '',
			resultado_rotulo: RESULTADOS[l.resultado] || '',
			qtde_pedido: Number(l.qtde_pedido), qtde_separada: Number(l.qtde_separada), fator_qtde: Number(l.fator_qtde),
		}));
		res.json({ total: Number(total), colunas: escolhidas, data });
	} catch (erro) {
		console.error('Erro ao listar as ocorrências da separação:', erro);
		res.status(500).json({ message: 'Erro ao listar as ocorrências da separação.' });
	}
};

/** GET /separacao_ocorrencia/filtros — catálogo do filtro avançado. */
module.exports.filtros = async function (req, res) {
	if (!await podeConsultar(req, res)) return;
	return filtrosOcorrencia.catalogo(req, res);
};

/** GET /separacao_ocorrencia/resumo — estatísticas do período e dos filtros. */
module.exports.resumo = async function (req, res) {
	try {
		if (!await podeConsultar(req, res)) return;
		let filtro;
		try { filtro = await condicoes(req); } catch (erro) { if (erroFiltro(res, erro)) return; throw erro; }
		const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 10, 1), 50);
		const { oc, sessao, repl } = filtro;
		const SESSOES = `FROM ${P()}_xlog.separacao_sessao s WHERE ${sessao}`;

		const [[sessoes], [{ total }], porTipo, produtos, colabOcorrencias, colabSessoes, diasOcorrencias, diasSessoes] = await Promise.all([
			consultar(`SELECT COUNT(*) sessoes, COALESCE(SUM(s.LEITURAS), 0) leituras, COALESCE(SUM(s.OCORRENCIAS), 0) ocorrencias ${SESSOES}`, repl),
			consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${oc}`, repl),
			consultar(`SELECT oc.TIPO tipo, COUNT(*) qtd ${FROM()} WHERE ${oc} GROUP BY oc.TIPO`, repl),
			consultar(`
				SELECT oc.PRODUTO produto, MAX(p.DESCRICAO) descricao, MAX(p.REFERENCIA) referencia, COUNT(*) qtd,
				       COUNT(DISTINCT oc.USUARIO_ID) colaboradores, COUNT(DISTINCT oc.ORCAMENTO) pedidos,
				       DATE_FORMAT(MAX(oc.DATA_HORA), '%Y-%m-%d %H:%i:%s') ultima
				${FROM()} WHERE ${oc} AND oc.PRODUTO > 0
				 GROUP BY oc.PRODUTO ORDER BY qtd DESC, MAX(oc.DATA_HORA) DESC LIMIT ${limite}`, repl),
			consultar(`
				SELECT oc.USUARIO_ID usuario, MAX(v.NOME) nome, MAX(oc.APELIDO) apelido, COUNT(*) qtd,
				       DATE_FORMAT(MAX(oc.DATA_HORA), '%Y-%m-%d %H:%i:%s') ultima
				${FROM()} WHERE ${oc} GROUP BY oc.USUARIO_ID`, repl),
			consultar(`
				SELECT s.USUARIO_ID usuario, MAX(v.NOME) nome, MAX(s.APELIDO) apelido, COUNT(*) sessoes,
				       COALESCE(SUM(s.LEITURAS), 0) leituras, COALESCE(SUM(s.OCORRENCIAS), 0) ocorrencias
				  FROM ${P()}_xlog.separacao_sessao s
				  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = s.USUARIO_ID
				 WHERE ${sessao} GROUP BY s.USUARIO_ID`, repl),
			consultar(`SELECT DATE_FORMAT(oc.DATA_HORA, '%Y-%m-%d') dia, COUNT(*) qtd ${FROM()} WHERE ${oc} GROUP BY DATE(oc.DATA_HORA)`, repl),
			consultar(`SELECT DATE_FORMAT(s.INICIO, '%Y-%m-%d') dia, COALESCE(SUM(s.LEITURAS), 0) leituras, COALESCE(SUM(s.OCORRENCIAS), 0) ocorrencias ${SESSOES} GROUP BY DATE(s.INICIO)`, repl),
		]);

		const ids = produtos.map((p) => Number(p.produto)).filter((x) => x > 0);
		const produtosTipos = ids.length
			? await consultar(`SELECT oc.PRODUTO produto, oc.TIPO tipo, COUNT(*) qtd ${FROM()} WHERE ${oc} AND oc.PRODUTO IN (:idsRanking) GROUP BY oc.PRODUTO, oc.TIPO`, { ...repl, idsRanking: ids })
			: [];

		res.json(montarResumo({
			sessoes, totalOcorrencias: total, porTipo, produtos, produtosTipos, colabOcorrencias, colabSessoes,
			diasOcorrencias, diasSessoes, limite, filtrosSoOcorrencia: filtro.soOcorrencia,
			// Só compra: "acima do vendido" aparece como "acima do pedido"
			tipoPedido: String(req.query.tipo_pedido || '').toUpperCase(),
		}));
	} catch (erro) {
		console.error('Erro ao montar o resumo das ocorrências da separação:', erro);
		res.status(500).json({ message: 'Erro ao montar as estatísticas das ocorrências da separação.' });
	}
};
