const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const f = require('./produtos_locados_filtros');

/*
 * Vendas > Relatórios gerenciais > Produtos locados (SAX Web). No desktop: Relatórios > Relatório de produtos locados
 * (RelProdutosLocados.pas). Lista as séries (lotes_series) que saíram em nota de locação: a tabela produtos_locados
 * é gravada pelo faturamento quando a transação tem "Controla locação por número de série" — a nota de saída cria a
 * linha e a nota de entrada grava a devolução (NF.pas); excluir ou estornar a nota desfaz (DADOS.pas, Funcoes.pas).
 * Três visões: itens (uma linha por série locada), produto e cliente (somadas).
 *
 * Diferenças intencionais em relação ao desktop (decisões aprovadas em 29/11/2026), sem alterar o banco:
 *   - série que voltou por nota de entrada não cancelada sem a devolução registrada (transação de retorno sem o
 *     controle) é "Retorno sem registro" e conta como devolvida; a tela avisa quais transações estão sem o controle;
 *   - série locada de novo sem nenhuma volta: vale a locação mais recente; as anteriores são "Devolução não registrada";
 *   - devolução por nota cancelada (ou que não existe mais) não vale;
 *   - saída por transação de venda (tipo V) é "Vendido", fora dos locados;
 *   - situação padrão "Locados" e sem período (a locação pode ser antiga).
 *
 * Permissão 1042 - Relatório de produtos locados (Aba Venda e Faturamento > Relatório Gerencial): .01 Consultar,
 * .02 Relatórios (exportar). O desktop não tinha permissão para este relatório.
 * Visibilidade por empresa (filial): só as notas das empresas liberadas ao usuário.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const PERMISSAO = '1042.01';
const PERMISSAO_RELATORIOS = '1042.02';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 1042 - Relatório de produtos locados';

function semPermissao(res, codigo = PERMISSAO) {
	const acao = codigo === PERMISSAO ? 'consultar o relatório de produtos locados' : 'exportar o relatório de produtos locados';
	const funcao = codigo === PERMISSAO ? 'Consultar' : 'Relatórios';
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`,
	});
}

const { SQL_SITUACAO, SQL_DATA_RETORNO, SQL_DIAS, SITUACOES, SITUACOES_FILTRO } = f;
const AGRUPAMENTOS = {
	produto: { rotulo: 'Produto', chave: 'b.produto', nome: "COALESCE(b.produto_descricao, '')", outros: 'COUNT(DISTINCT b.cliente)' },
	cliente: { rotulo: 'Cliente', chave: 'b.cliente', nome: "COALESCE(TRIM(b.cliente_nome), '')", outros: 'COUNT(DISTINCT b.produto)' },
};

const dataSql = (coluna) => `IF(${coluna} > '1900-01-01', DATE(${coluna}), NULL)`;

/**
 * Tabela derivada "b": uma linha por produtos_locados de nota de locação não cancelada, com a devolução registrada
 * (válida só com nota não cancelada), o retorno encontrado (1ª nota de entrada não cancelada da série depois da
 * locação, quando não há devolução válida) e se a série foi locada de novo depois. `onde` = condições simples
 * aplicadas já aqui (empresa, período, produto...), para não calcular o retorno de linhas que vão sair.
 */
/** Nota da locação seguinte da mesma série (o retorno precisa ser anterior a ela). */
const PROXIMA_LOCACAO = () => `SELECT MIN(p3.CHAVE_MVTO_LOCACAO) FROM ${PRI()}.produtos_locados p3
	  JOIN ${PRI()}.cad_nf n3 ON n3.CODIGO = p3.CHAVE_MVTO_LOCACAO AND n3.CANCELADA <> 'S'
	 WHERE p3.SERIE = pl.SERIE AND p3.CODIGO > pl.CODIGO`;
/** Devolução registrada que vale (nota de entrada que existe e não está cancelada). */
const DEVOLUCAO_VALIDA = "(pl.CHAVE_MVTO_DEVOLUCAO <> 0 AND dv.CODIGO IS NOT NULL AND dv.CANCELADA <> 'S')";

const BASE = (onde) => `(
	SELECT pl.CODIGO id, pl.SERIE serie_id, TRIM(ls.SERIE) serie, TRIM(ls.LOTE) lote,
		ls.PRODUTO produto, p.DESCRICAO produto_descricao, p.NUM_FABRICANTE num_fabricante, p.GRUPO grupo, p.MARCA marca,
		TRIM(g.NOME) grupo_nome, TRIM(m.DESCRICAO) marca_nome,
		nf.CODIGO nota_id, nf.NUMERO_NF numero_nf, nf.SERIE nota_serie, nf.FILIAL filial,
		COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa_nome,
		nf.TRANSACAO transacao, TRIM(t.NOME) transacao_nome, t.TIPO transacao_tipo, ${dataSql('nf.DATA_EMISSAO')} data_emissao,
		nf.CODIGO_CLI_FOR cliente, cl.NOME cliente_nome, cl.CIDADE cidade, cl.ESTADO uf, cl.ATIVO cliente_ativo,
		cl.CELULAR celular, cl.TELEFONE_COM telefone_com, cl.TELEFONE_RES telefone_res,
		${dataSql('pl.DATA_LOCACAO')} data_locacao,
		IF(${DEVOLUCAO_VALIDA}, 1, 0) devolucao_valida,
		IF(pl.CHAVE_MVTO_DEVOLUCAO <> 0, pl.CHAVE_MVTO_DEVOLUCAO, NULL) devolucao_chave, dv.NUMERO_NF devolucao_numero,
		dv.FILIAL devolucao_filial, dv.CANCELADA devolucao_cancelada, ${dataSql('pl.DATA_DEVOLUCAO')} devolucao_data,
		IF(${DEVOLUCAO_VALIDA}, NULL, (
			SELECT MIN(n.CODIGO) FROM ${PRI()}.mvto_lotes_series ms
			  JOIN ${PRI()}.cad_nf n ON n.CODIGO = ms.CHAVE_MVTO
			  LEFT JOIN ${PRI()}.transacoes tn ON tn.FILIAL = n.FILIAL AND tn.CODIGO = n.TRANSACAO
			 WHERE ms.LOTE_SERIE = pl.SERIE AND ms.TIPO = 'F' AND COALESCE(ms.ENT_SAI, tn.ENT_SAI) = 'E'
			   AND n.CANCELADA <> 'S' AND n.CODIGO > pl.CHAVE_MVTO_LOCACAO
			   AND n.CODIGO < COALESCE((${PROXIMA_LOCACAO()}), 2147483647))) retorno_id,
		IF(EXISTS (SELECT 1 FROM ${PRI()}.produtos_locados p2
			  JOIN ${PRI()}.cad_nf n2 ON n2.CODIGO = p2.CHAVE_MVTO_LOCACAO AND n2.CANCELADA <> 'S'
			 WHERE p2.SERIE = pl.SERIE AND p2.CODIGO > pl.CODIGO), 1, 0) relocado
	  FROM ${PRI()}.produtos_locados pl
	  JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = pl.CHAVE_MVTO_LOCACAO AND nf.CANCELADA <> 'S'
	  LEFT JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = pl.SERIE
	  LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = ls.PRODUTO
	  LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = p.GRUPO
	  LEFT JOIN ${PUB()}.cad_pmar m ON m.CODIGO = p.MARCA
	  LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = nf.CODIGO_CLI_FOR
	  LEFT JOIN ${PRI()}.transacoes t ON t.FILIAL = nf.FILIAL AND t.CODIGO = nf.TRANSACAO
	  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = nf.FILIAL
	  LEFT JOIN ${PRI()}.cad_nf dv ON dv.CODIGO = pl.CHAVE_MVTO_DEVOLUCAO AND pl.CHAVE_MVTO_DEVOLUCAO <> 0
	 WHERE pl.CHAVE_MVTO_LOCACAO <> 0 AND ${onde}
) b`;

/** FROM completo: a tabela derivada e a nota de retorno encontrada (rt) com a transação dela (rtt). */
const FROM = (onde) => `FROM ${BASE(onde)}
	  LEFT JOIN ${PRI()}.cad_nf rt ON rt.CODIGO = b.retorno_id
	  LEFT JOIN ${PRI()}.transacoes rtt ON rtt.FILIAL = rt.FILIAL AND rtt.CODIGO = rt.TRANSACAO`;

const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const inteiros = (v) => String(v || '').split(',').map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x) && x > 0);
// Código como as buscas devolvem (codificado quando a empresa usa COD_HASHED)
const codigos = (v) => inteiros(String(v || '').split(',').map((x) => helper.verificarDecodificarPk(x.trim())).join(','));
const escaparLike = (t) => String(t).replace(/[\\%_]/g, (c) => '\\' + c);

/** Situações pedidas (locados, devolvidos ou todos; padrão: locados). */
const situacoesPedidas = (q) => SITUACOES_FILTRO[q.situacao] || SITUACOES_FILTRO.locados;

/**
 * Condições a partir da querystring: `base` vai para dentro da tabela derivada (aliases reais), `externa` para fora
 * (sobre b, com a situação, a busca e o filtro avançado). Lança ErroFiltro para filtro avançado inválido.
 */
async function condicoes(req) {
	const q = req.query;
	const base = [`1 = 1${await filiais.condicao(req, 'nf.FILIAL')}`];
	const externa = ['1 = 1'];
	const repl = {};

	const di = dataIso(q.data_inicial);
	const df = dataIso(q.data_final);
	if (di) { repl.di = di; base.push('pl.DATA_LOCACAO >= :di'); }
	if (df) { repl.df = df; base.push('pl.DATA_LOCACAO <= :df'); }
	const empresas = inteiros(q.empresa);
	if (empresas.length) { repl.empresas = empresas; base.push('nf.FILIAL IN (:empresas)'); }
	const transacoes = inteiros(q.transacao);
	if (transacoes.length) { repl.transacoes = transacoes; base.push('nf.TRANSACAO IN (:transacoes)'); }
	const produtos = codigos(q.produto);
	if (produtos.length) { repl.produtos = produtos; base.push('ls.PRODUTO IN (:produtos)'); }
	const grupos = inteiros(q.grupo);
	if (grupos.length) { repl.grupos = grupos; base.push('p.GRUPO IN (:grupos)'); }
	const clientes = codigos(q.cliente);
	if (clientes.length) { repl.clientes = clientes; base.push('nf.CODIGO_CLI_FOR IN (:clientes)'); }

	repl.situacoes = situacoesPedidas(q);
	externa.push(`(${SQL_SITUACAO}) IN (:situacoes)`);
	// Sem "Devolvido" na situação, as devoluções registradas já saem na tabela derivada (evita calcular o retorno delas)
	if (!repl.situacoes.includes('D')) base.push(`NOT ${DEVOLUCAO_VALIDA}`);

	const texto = String(q.texto || '').trim().slice(0, 100);
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		const ou = ['b.serie LIKE :texto', 'b.lote LIKE :texto', 'b.produto_descricao LIKE :texto', 'b.num_fabricante LIKE :texto', 'b.cliente_nome LIKE :texto'];
		if (/^\d{1,10}$/.test(texto)) { repl.textoNumero = Number(texto); ou.push('b.numero_nf = :textoNumero', 'b.produto = :textoNumero'); }
		externa.push(`(${ou.join(' OR ')})`);
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, f.campos(), { permitido: await f.permitido(req) });
		if (compilado.sql) { externa.push(compilado.sql); Object.assign(repl, compilado.repl); }
	}
	return { base: base.join(' AND '), externa: externa.join(' AND '), repl };
}

// ---------------------------------------------------------------- visão "itens"

const ORDENACOES_ITENS = {
	serie: 'b.serie', produto_descricao: 'b.produto_descricao', produto: 'b.produto', cliente_nome: 'b.cliente_nome', situacao: 'situacao',
	data_locacao: 'b.data_locacao', dias: 'dias', numero_nf: 'b.numero_nf', data_retorno: 'data_retorno', lote: 'b.lote',
	num_fabricante: 'b.num_fabricante', grupo_nome: 'b.grupo_nome', marca_nome: 'b.marca_nome', filial: 'b.filial', transacao: 'b.transacao',
	data_emissao: 'b.data_emissao', cidade: 'b.cidade',
};

const SELECT_ITENS = `SELECT b.*, (${SQL_SITUACAO}) situacao, DATE_FORMAT(${SQL_DATA_RETORNO}, '%Y-%m-%d') data_retorno, (${SQL_DIAS}) dias,
	rt.NUMERO_NF retorno_numero, rt.FILIAL retorno_filial, rt.TRANSACAO retorno_transacao, TRIM(rtt.NOME) retorno_transacao_nome,
	DATE_FORMAT(b.data_locacao, '%Y-%m-%d') data_locacao_iso, DATE_FORMAT(b.data_emissao, '%Y-%m-%d') data_emissao_iso`;

const limpo = (v) => String(v ?? '').trim();
const num = (v) => Number(v) || 0;
/** Telefone útil: ignora os de preenchimento como (00)0000-0000 ou "(  )    -". */
function telefoneUtil(...valores) {
	for (const v of valores) {
		const t = limpo(v);
		const digitos = t.replace(/\D/g, '');
		if (digitos.length >= 8 && /[1-9]/.test(digitos.slice(-8))) return t;
	}
	return '';
}

function linhaItem(l) {
	const cidade = limpo(l.cidade);
	const uf = limpo(l.uf);
	const situacao = l.situacao;
	let retorno = null;
	if (situacao === 'D') {
		retorno = { tipo: 'registrada', nota_id: l.devolucao_chave, numero: l.devolucao_numero, filial: l.devolucao_filial, data: l.data_retorno };
	} else if (situacao === 'R') {
		retorno = {
			tipo: 'nota', nota_id: l.retorno_id, numero: l.retorno_numero, filial: l.retorno_filial, data: l.data_retorno,
			transacao: l.retorno_transacao, transacao_nome: limpo(l.retorno_transacao_nome),
		};
	}
	return {
		id: l.id, serie_id: l.serie_id, serie: limpo(l.serie) || `Série ${l.serie_id}`, lote: limpo(l.lote),
		produto: l.produto, produto_descricao: limpo(l.produto_descricao) || (l.produto ? `Produto ${l.produto}` : 'Série sem cadastro'),
		num_fabricante: limpo(l.num_fabricante), grupo_nome: limpo(l.grupo_nome), marca_nome: limpo(l.marca_nome),
		nota_id: l.nota_id, numero_nf: l.numero_nf, nota_serie: limpo(l.nota_serie), filial: l.filial,
		empresa_nome: l.filial ? `${l.filial} - ${limpo(l.empresa_nome)}` : '',
		transacao: l.transacao, transacao_nome: l.transacao ? `${l.transacao} - ${limpo(l.transacao_nome)}` : '', venda: l.transacao_tipo === 'V',
		data_emissao: l.data_emissao_iso, data_locacao: l.data_locacao_iso,
		cliente: l.cliente, cliente_nome: limpo(l.cliente_nome), cliente_ativo: limpo(l.cliente_ativo) !== 'N',
		cidade, uf, cidade_uf: cidade && uf ? `${cidade}/${uf}` : cidade || uf,
		telefone: telefoneUtil(l.celular, l.telefone_com, l.telefone_res),
		situacao, situacao_texto: SITUACOES[situacao] || situacao,
		dias: l.dias === null || l.dias === undefined ? null : num(l.dias),
		data_retorno: l.data_retorno || null, retorno,
		// Devolução gravada que não vale (nota cancelada ou que não existe mais)
		devolucao_invalida: !!l.devolucao_chave && Number(l.devolucao_valida) !== 1,
	};
}

// ---------------------------------------------------------------- visões somadas

const ORDENACOES_RESUMO = {
	agrupamento_nome: 'agrupamento_nome', agrupamento: 'agrupamento', series: 'series', locados: 'locados', devolvidos: 'devolvidos',
	media_dias: 'media_dias', ultima_locacao: 'ultima_locacao', nao_registrados: 'nao_registrados', vendidos: 'vendidos',
	maior_dias: 'maior_dias', primeira_locacao: 'primeira_locacao', outros: 'outros',
};

function selectResumo(visao) {
	const a = AGRUPAMENTOS[visao];
	const sit = `(${SQL_SITUACAO})`;
	return `SELECT ${a.chave} agrupamento, MAX(${a.nome}) agrupamento_nome,
		${visao === 'produto' ? 'MAX(b.num_fabricante) num_fabricante,' : "MAX(CONCAT_WS('/', NULLIF(TRIM(b.cidade), ''), NULLIF(TRIM(b.uf), ''))) cidade_uf,"}
		COUNT(*) series, SUM(${sit} = 'L') locados, SUM(${sit} IN ('D', 'R')) devolvidos, SUM(${sit} = 'N') nao_registrados,
		SUM(${sit} = 'V') vendidos, ROUND(AVG(${SQL_DIAS})) media_dias, MAX(${SQL_DIAS}) maior_dias,
		DATE_FORMAT(MIN(b.data_locacao), '%Y-%m-%d') primeira_locacao, DATE_FORMAT(MAX(b.data_locacao), '%Y-%m-%d') ultima_locacao,
		${a.outros} outros`;
}

function linhaResumo(l, visao) {
	const vazio = visao === 'produto' ? 'Série sem cadastro' : 'Cliente sem cadastro';
	return {
		id: String(l.agrupamento ?? 0), agrupamento: l.agrupamento, agrupamento_nome: limpo(l.agrupamento_nome) || (l.agrupamento ? `${l.agrupamento}` : vazio),
		num_fabricante: limpo(l.num_fabricante), cidade_uf: limpo(l.cidade_uf),
		series: num(l.series), locados: num(l.locados), devolvidos: num(l.devolvidos), nao_registrados: num(l.nao_registrados), vendidos: num(l.vendidos),
		media_dias: l.media_dias === null ? null : num(l.media_dias), maior_dias: l.maior_dias === null ? null : num(l.maior_dias),
		primeira_locacao: l.primeira_locacao, ultima_locacao: l.ultima_locacao, outros: num(l.outros),
	};
}

// ---------------------------------------------------------------- endpoints

function ordemPedida(q, mapa, padrao, desempate) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && mapa[pedida.campo]) return `${mapa[pedida.campo]} ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/** Totais dos filtros (por situação) e as transações de retorno sem o controle de locação (aviso da tela). */
async function totaisEAvisos(filtro, comAvisos) {
	const sit = `(${SQL_SITUACAO})`;
	const [tot] = await consultar(`SELECT COUNT(*) series, COUNT(DISTINCT b.produto) produtos, COUNT(DISTINCT b.cliente) clientes,
		SUM(${sit} = 'L') locados, SUM(${sit} IN ('D', 'R')) devolvidos, SUM(${sit} = 'R') retornos_sem_registro,
		SUM(${sit} = 'N') nao_registrados, SUM(${sit} = 'V') vendidos
		${FROM(filtro.base)} WHERE ${filtro.externa}`, filtro.repl);
	const totais = Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, num(v)]));
	if (!comAvisos || !totais.retornos_sem_registro) return { totais, avisos: { transacoes_sem_controle: [] } };
	const transacoes = await consultar(`SELECT rt.FILIAL filial, rt.TRANSACAO codigo, MAX(TRIM(rtt.NOME)) nome, COUNT(*) quantidade
		${FROM(filtro.base)} WHERE ${filtro.externa} AND ${sit} = 'R' AND COALESCE(rtt.CONTROLA_LOCACAO_SERIE, 'N') <> 'S'
		GROUP BY rt.FILIAL, rt.TRANSACAO ORDER BY quantidade DESC LIMIT 10`, filtro.repl);
	return {
		totais,
		avisos: { transacoes_sem_controle: transacoes.map((t) => ({ filial: t.filial, codigo: t.codigo, nome: limpo(t.nome), quantidade: num(t.quantidade) })) },
	};
}

/**
 * GET /produtos_locados — listagem paginada (visao=itens|produto|cliente). Devolve também os totais dos filtros por
 * situação e, fora da contagem, as transações de retorno sem o controle de locação.
 * A exportação (limit=-1) exige também 1042.02.
 */
module.exports.index = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return semPermissao(res);
		const q = req.query;
		const limit = q.limit === undefined ? 25 : parseInt(q.limit, 10);
		if (limit === -1 && !(await helper.verificarPermissao(PERMISSAO_RELATORIOS, req.userId))) return semPermissao(res, PERMISSAO_RELATORIOS);
		const visao = AGRUPAMENTOS[q.visao] ? q.visao : 'itens';
		const filtro = await condicoes(req);
		const paginacao = limit === -1 ? '' : ` LIMIT ${limit > 0 ? Math.min(limit, 1000) : 25} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;
		const somenteTotal = q.somente_total === '1';
		const { totais, avisos } = await totaisEAvisos(filtro, !somenteTotal);

		if (visao === 'itens') {
			if (somenteTotal) return res.json({ total: totais.series, totais });
			const escolhidas = q.colunas ? colunasGrid.colunasValidas(f.colunas(), q.colunas) : [];
			const ordem = ordemPedida(q, ORDENACOES_ITENS, 'b.data_locacao DESC, b.id DESC', 'b.id DESC');
			const linhas = await consultar(`${SELECT_ITENS} ${FROM(filtro.base)} WHERE ${filtro.externa} ORDER BY ${ordem}${paginacao}`, filtro.repl);
			return res.json({ visao, total: totais.series, totais, avisos, colunas: escolhidas, data: linhas.map(linhaItem) });
		}

		const a = AGRUPAMENTOS[visao];
		const [{ grupos }] = await consultar(`SELECT COUNT(DISTINCT ${a.chave}) grupos ${FROM(filtro.base)} WHERE ${filtro.externa}`, filtro.repl);
		if (somenteTotal) return res.json({ total: num(grupos), totais });
		const escolhidas = q.colunas ? colunasGrid.colunasValidas(f.colunasResumo(), q.colunas) : [];
		const ordem = ordemPedida(q, ORDENACOES_RESUMO, 'agrupamento_nome ASC, agrupamento ASC', 'agrupamento_nome ASC, agrupamento ASC');
		const linhas = await consultar(`${selectResumo(visao)} ${FROM(filtro.base)} WHERE ${filtro.externa} GROUP BY ${a.chave} ORDER BY ${ordem}${paginacao}`, filtro.repl);
		res.json({ visao, agrupar_rotulo: a.rotulo, total: num(grupos), totais, avisos, colunas: escolhidas, data: linhas.map((l) => linhaResumo(l, visao)) });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao listar produtos locados:', erro);
		res.status(500).json({ message: 'Erro ao consultar o relatório de produtos locados.' });
	}
};

/** GET /produtos_locados/filtros — catálogo do filtro avançado e opções dos filtros da tela. */
module.exports.filtros = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return semPermissao(res);
	return f.catalogo(req, res);
};

module.exports._interno = { situacoesPedidas, telefoneUtil, AGRUPAMENTOS, ORDENACOES_ITENS };
