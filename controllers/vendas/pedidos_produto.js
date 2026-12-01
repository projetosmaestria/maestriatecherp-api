const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const f = require('./pedidos_produto_filtros');

/*
 * Vendas > Relatórios gerenciais > Pedidos por produto (SAX Web). No desktop: Relatório Gerencial > Pedidos por
 * produto (PedidosProduto.pas, "Contratos/Devoluções/Pedidos por produto"). Lista os itens de produto (pro_orca) dos
 * pedidos e orçamentos de venda, em duas visões:
 *   itens    uma linha por item (o "Analítico" do desktop), na unidade vendida;
 *   produto  uma linha por produto (o "Sintético"), ou por produto e empresa/vendedor/transportadora/cliente
 *            (o "Agrupar" que no desktop só existia nos modelos FastReport), na unidade do estoque.
 *
 * Diferenças intencionais em relação ao desktop (decisões aprovadas em 29/11/2026):
 *   - período pela data do pedido nos pedidos e pela data de cadastro nos orçamentos (data_base=auto, padrão), ou por
 *     uma data só (cadastro, pedido ou previsão de entrega) — o desktop misturava as duas e, com pedidos e orçamentos
 *     marcados juntos, ligava as datas com "E" (os orçamentos sumiam);
 *   - quantidades em colunas separadas (pedida, saldo a atender, separada, faturada), sem a fórmula misturada;
 *   - "Reprovado" separado por fase (situacao=P:..., O:...); tipos filtráveis (padrão: orçamentos e OS de venda);
 *   - sem situação escolhida valem as situações da fase, nunca "tudo"; empresa sempre limitada às liberadas.
 *
 * Permissão 026 - Relatório de pedidos por produto (Aba Venda e Faturamento > Relatório Gerencial): .01 Acessar vale
 * para a consulta, os valores e a exportação, como no desktop (que só tem essa função).
 * Visibilidade por empresa (filial): só os pedidos das empresas liberadas ao usuário.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const PERMISSAO = '026.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 026 - Relatório de pedidos por produto';

function semPermissao(res) {
	return res.status(403).json({
		message: `Você não tem permissão para consultar o relatório de pedidos por produto.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Acessar (${PERMISSAO})</small>`,
	});
}

const { SQL, SITUACOES, TIPOS, SQL_FASE_PEDIDO, SQL_FASE_ABERTA, nomeColaborador, nomeFornecedor } = f;

const SITUACOES_FASE = { P: ['AI', 'AP', 'FP', 'FI', 'BM', 'CA'], O: ['EA', 'RE', 'CA'] };
const SITUACOES_PADRAO = { P: ['AI', 'AP', 'FP', 'FI'], O: ['EA'] };
const TIPOS_FILTRO = { vendas: ['1', '2', '3'], contratos: ['4'], devolucoes: ['5'], todos: ['1', '2', '3', '4', '5'] };
const DATAS = { cadastro: 'c.DATA_CADASTRO', pedido: 'c.DATA_PEDIDO', previsao: 'c.PREVISAO_ENTREGA' };
const AGRUPAMENTOS = {
	empresa: { rotulo: 'Empresa', chave: 'c.FILIAL', nome: "CONCAT(c.FILIAL, ' - ', COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ, ''))" },
	vendedor: { rotulo: 'Vendedor/técnico', chave: 'c.VENDEDOR', nome: `COALESCE(${nomeColaborador('v')}, '')` },
	transportadora: { rotulo: 'Transportadora', chave: 'COALESCE(c.TRANSPORTADORA, 0)', nome: `COALESCE(${nomeFornecedor('t')}, '')` },
	cliente: { rotulo: 'Cliente', chave: 'c.CLIENTE', nome: "COALESCE(TRIM(cl.NOME), '')" },
};

const FROM = () => `
	  FROM ${PRI()}.pro_orca po
	  JOIN ${PRI()}.cad_orca c ON c.CODIGO = po.ORCAMENTO
	  LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = po.PRODUTO
	  LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
	  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.VENDEDOR
	  LEFT JOIN ${PUB()}.cad_forn t ON t.CODIGO = c.TRANSPORTADORA AND c.TRANSPORTADORA > 0
	  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
	  LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = p.GRUPO
	  LEFT JOIN ${PUB()}.cad_pmar m ON m.CODIGO = p.MARCA
	  LEFT JOIN ${PUB()}.cad_forn uf ON uf.CODIGO = p.ULT_FORNECEDOR AND p.ULT_FORNECEDOR > 0`;

const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const inteiros = (v) => String(v || '').split(',').map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x) && x > 0);
// Código como as buscas devolvem (codificado quando a empresa usa COD_HASHED)
const codigos = (v) => inteiros(String(v || '').split(',').map((x) => helper.verificarDecodificarPk(x.trim())).join(','));
const escaparLike = (t) => String(t).replace(/[\\%_]/g, (c) => '\\' + c);

/** Fases e situações pedidas: { P: [...], O: [...] } (só as fases escolhidas; situação vazia = padrão da fase). */
function fasesPedidas(q) {
	const fase = ['pedidos', 'orcamentos', 'ambos'].includes(q.fase) ? q.fase : 'pedidos';
	const fases = fase === 'ambos' ? ['P', 'O'] : [fase === 'orcamentos' ? 'O' : 'P'];
	const pedidas = String(q.situacao || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
	const resultado = {};
	for (const fs of fases) {
		const desta = pedidas.filter((s) => s.startsWith(`${fs}:`)).map((s) => s.slice(2)).filter((s) => SITUACOES_FASE[fs].includes(s));
		resultado[fs] = desta.length ? [...new Set(desta)] : (pedidas.length ? [] : SITUACOES_PADRAO[fs]);
	}
	// Situações escolhidas só de outra fase: a fase sem nenhuma fica com todas as suas
	for (const fs of fases) if (!resultado[fs].length) resultado[fs] = SITUACOES_FASE[fs];
	return resultado;
}

/** Expressão da data do registro conforme a base escolhida (auto: pedido nos pedidos, cadastro nos orçamentos). */
function dataDoRegistro(base) {
	if (DATAS[base]) return DATAS[base];
	return `IF(${SQL_FASE_PEDIDO}, c.DATA_PEDIDO, c.DATA_CADASTRO)`;
}

/** WHERE da listagem a partir da querystring. Lança ErroFiltro para filtro avançado inválido. */
async function condicoes(req) {
	const q = req.query;
	const w = [`1 = 1${await filiais.condicao(req, 'c.FILIAL')}`, 'po.PRODUTO > 0'];
	const repl = {};

	const tipos = TIPOS_FILTRO[q.tipo] || TIPOS_FILTRO.vendas;
	repl.tipos = tipos;
	w.push('c.TIPO IN (:tipos)');

	// Fase + situação + período (a data da fase quando data_base=auto)
	const fases = fasesPedidas(q);
	const base = DATAS[q.data_base] ? q.data_base : 'auto';
	const di = dataIso(q.data_inicial);
	const df = dataIso(q.data_final);
	if (di) repl.di = di;
	if (df) repl.df = df;
	const periodo = (coluna) => [di ? `${coluna} >= :di` : '', df ? `${coluna} <= :df` : ''].filter(Boolean).join(' AND ');
	const partes = Object.entries(fases).map(([fs, situacoes]) => {
		repl[`sit${fs}`] = situacoes;
		const faseSql = fs === 'P' ? SQL_FASE_PEDIDO : SQL_FASE_ABERTA;
		const coluna = base === 'auto' ? (fs === 'P' ? 'c.DATA_PEDIDO' : 'c.DATA_CADASTRO') : DATAS[base];
		const datas = periodo(coluna);
		return `(${faseSql} AND c.SITUACAO IN (:sit${fs})${datas ? ` AND ${datas}` : ''})`;
	});
	w.push(partes.length === 1 ? partes[0] : `(${partes.join(' OR ')})`);

	const empresas = inteiros(q.empresa);
	if (empresas.length) { repl.empresas = empresas; w.push('c.FILIAL IN (:empresas)'); }
	const vendedores = inteiros(q.vendedor);
	if (vendedores.length) { repl.vendedores = vendedores; w.push('c.VENDEDOR IN (:vendedores)'); }
	const produtos = codigos(q.produto);
	if (produtos.length) { repl.produtos = produtos; w.push('po.PRODUTO IN (:produtos)'); }
	const grupos = inteiros(q.grupo);
	if (grupos.length) { repl.grupos = grupos; w.push('p.GRUPO IN (:grupos)'); }
	const marcas = inteiros(q.marca);
	if (marcas.length) { repl.marcas = marcas; w.push('p.MARCA IN (:marcas)'); }
	const fornecedores = codigos(q.fornecedor);
	if (fornecedores.length) { repl.fornecedores = fornecedores; w.push('p.ULT_FORNECEDOR IN (:fornecedores)'); }
	const clientes = codigos(q.cliente);
	if (clientes.length) { repl.clientes = clientes; w.push('c.CLIENTE IN (:clientes)'); }
	const transportadoras = codigos(q.transportadora);
	if (transportadoras.length) { repl.transportadoras = transportadoras; w.push('c.TRANSPORTADORA IN (:transportadoras)'); }

	const texto = String(q.texto || '').trim().slice(0, 100);
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		const ou = ['p.DESCRICAO LIKE :texto', 'p.NUM_FABRICANTE LIKE :texto', 'p.NUM_ORIGINAL LIKE :texto', 'cl.NOME LIKE :texto'];
		if (/^\d{1,10}$/.test(texto)) { repl.textoNumero = Number(texto); ou.push('c.CODIGO = :textoNumero', 'po.PRODUTO = :textoNumero'); }
		w.push(`(${ou.join(' OR ')})`);
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, f.campos(), { permitido: await f.permitido(req) });
		if (compilado.sql) { w.push(compilado.sql); Object.assign(repl, compilado.repl); }
	}
	return { sql: w.join(' AND '), repl, base };
}

// ---------------------------------------------------------------- visão "itens"

const ORDENACOES_ITENS = {
	pedido: 'c.CODIGO', data: 'data', situacao: 'c.SITUACAO', produto_descricao: 'p.DESCRICAO', produto: 'po.PRODUTO',
	cliente_nome: 'cl.NOME', vendedor_nome: 'vendedor_nome', quantidade: 'po.QUANTIDADE', saldo: 'saldo', unitario: 'po.UNITARIO',
	total: 'total', unidade: 'po.UNIDADE', separada: 'separada', faturada: 'faturada', desconto: 'desconto', peso: 'peso',
	data_cadastro: 'c.DATA_CADASTRO', data_pedido: 'c.DATA_PEDIDO', previsao: 'c.PREVISAO_ENTREGA', tipo: 'c.TIPO', filial: 'c.FILIAL',
	transportadora_nome: 'transportadora_nome', cidade: 'c.CIDADE_CLI', num_fabricante: 'p.NUM_FABRICANTE', num_original: 'p.NUM_ORIGINAL',
	grupo_nome: 'g.NOME', marca_nome: 'm.DESCRICAO', ult_fornecedor_nome: 'ult_fornecedor_nome',
};

const dataSql = (coluna, apelido) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL) ${apelido}`;

const SELECT_ITENS = (base) => `SELECT po.CODIGO id, c.CODIGO pedido, po.SEQUENCIA sequencia, c.TIPO tipo, c.SITUACAO situacao,
	IF(${SQL_FASE_PEDIDO}, 'P', 'O') fase, c.FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa_nome,
	${dataSql(dataDoRegistro(base), 'data')}, ${dataSql('c.DATA_CADASTRO', 'data_cadastro')}, ${dataSql('c.DATA_PEDIDO', 'data_pedido')},
	${dataSql('c.PREVISAO_ENTREGA', 'previsao')},
	po.PRODUTO produto, p.DESCRICAO produto_descricao, p.NUM_FABRICANTE num_fabricante, p.NUM_ORIGINAL num_original,
	TRIM(g.NOME) grupo_nome, TRIM(m.DESCRICAO) marca_nome, p.ULT_FORNECEDOR ult_fornecedor, ${nomeFornecedor('uf')} ult_fornecedor_nome,
	c.CLIENTE cliente, cl.NOME cliente_nome, c.CIDADE_CLI cidade, c.ESTADO_CLI uf, c.VENDEDOR vendedor, ${nomeColaborador('v')} vendedor_nome,
	c.TRANSPORTADORA transportadora, ${nomeFornecedor('t')} transportadora_nome,
	TRIM(po.UNIDADE) unidade, ${SQL.quantidade} quantidade, ${SQL.saldo} saldo, ${SQL.separada} separada, ${SQL.faturada} faturada,
	po.UNITARIO unitario, COALESCE(po.DESCONTO, 0) desconto, ${SQL.total} total, ${SQL.peso} peso`;

const limpo = (v) => String(v ?? '').trim();
const num = (v) => Number(v) || 0;

function linhaItem(l) {
	const cidade = limpo(l.cidade);
	const uf = limpo(l.uf);
	return {
		...l,
		situacao_texto: SITUACOES[l.situacao] || l.situacao,
		tipo_texto: TIPOS[l.tipo] || l.tipo,
		empresa_nome: l.filial ? `${l.filial} - ${limpo(l.empresa_nome)}` : '',
		produto_descricao: limpo(l.produto_descricao) || `Produto ${l.produto}`,
		num_fabricante: limpo(l.num_fabricante), num_original: limpo(l.num_original),
		grupo_nome: limpo(l.grupo_nome), marca_nome: limpo(l.marca_nome), ult_fornecedor_nome: limpo(l.ult_fornecedor_nome),
		cliente_nome: limpo(l.cliente_nome), vendedor_nome: limpo(l.vendedor_nome), transportadora_nome: limpo(l.transportadora_nome),
		cidade_uf: cidade && uf ? `${cidade}/${uf}` : cidade || uf,
		quantidade: num(l.quantidade), saldo: num(l.saldo), separada: num(l.separada), faturada: num(l.faturada),
		unitario: num(l.unitario), desconto: num(l.desconto), total: num(l.total), peso: num(l.peso),
	};
}

// ---------------------------------------------------------------- visão "por produto"

const ORDENACOES_RESUMO = {
	produto_descricao: 'produto_descricao', produto: 'produto', pedidos: 'pedidos', quantidade: 'quantidade', saldo: 'saldo',
	faturada: 'faturada', separada: 'separada', peso: 'peso', total: 'total', unitario_medio: 'unitario_medio', clientes: 'clientes',
	primeira_data: 'primeira_data', ultima_data: 'ultima_data', num_fabricante: 'num_fabricante', num_original: 'num_original',
	grupo_nome: 'grupo_nome', marca_nome: 'marca_nome', ult_fornecedor_nome: 'ult_fornecedor_nome', agrupamento_nome: 'agrupamento_nome',
};

function selectResumo(base, agrupar) {
	const a = AGRUPAMENTOS[agrupar];
	const data = dataDoRegistro(base);
	const qtdBase = (expr) => `SUM(${expr} * ${SQL.fator})`;
	return `SELECT po.PRODUTO produto, MAX(p.DESCRICAO) produto_descricao, MAX(p.NUM_FABRICANTE) num_fabricante, MAX(p.NUM_ORIGINAL) num_original,
		MAX(TRIM(g.NOME)) grupo_nome, MAX(TRIM(m.DESCRICAO)) marca_nome, MAX(${nomeFornecedor('uf')}) ult_fornecedor_nome,
		${a ? `${a.chave} agrupamento, MAX(${a.nome}) agrupamento_nome,` : ''}
		COUNT(DISTINCT c.CODIGO) pedidos, COUNT(DISTINCT c.CLIENTE) clientes, COUNT(*) itens,
		${qtdBase(SQL.quantidade)} quantidade, ${qtdBase(SQL.saldo)} saldo, ${qtdBase(SQL.separada)} separada, ${qtdBase(SQL.faturada)} faturada,
		SUM(${SQL.peso}) peso, SUM(${SQL.total}) total,
		IF(${qtdBase(SQL.quantidade)} > 0, SUM(${SQL.total}) / ${qtdBase(SQL.quantidade)}, 0) unitario_medio,
		DATE_FORMAT(MIN(IF(${data} > '1900-01-01', ${data}, NULL)), '%Y-%m-%d') primeira_data,
		DATE_FORMAT(MAX(IF(${data} > '1900-01-01', ${data}, NULL)), '%Y-%m-%d') ultima_data`;
}

const groupResumo = (agrupar) => (AGRUPAMENTOS[agrupar] ? `GROUP BY po.PRODUTO, ${AGRUPAMENTOS[agrupar].chave}` : 'GROUP BY po.PRODUTO');

function linhaResumo(l, agrupar) {
	return {
		...l,
		id: AGRUPAMENTOS[agrupar] ? `${l.produto}-${l.agrupamento}` : String(l.produto),
		produto_descricao: limpo(l.produto_descricao) || `Produto ${l.produto}`,
		num_fabricante: limpo(l.num_fabricante), num_original: limpo(l.num_original),
		grupo_nome: limpo(l.grupo_nome), marca_nome: limpo(l.marca_nome), ult_fornecedor_nome: limpo(l.ult_fornecedor_nome),
		...(AGRUPAMENTOS[agrupar] ? { agrupamento_nome: limpo(l.agrupamento_nome) || (agrupar === 'transportadora' ? 'Sem transportadora' : '—') } : {}),
		pedidos: num(l.pedidos), clientes: num(l.clientes), itens: num(l.itens),
		quantidade: num(l.quantidade), saldo: num(l.saldo), separada: num(l.separada), faturada: num(l.faturada),
		peso: num(l.peso), total: num(l.total), unitario_medio: num(l.unitario_medio),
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

/**
 * GET /pedidos_produto — listagem paginada (visao=itens|produto). Devolve também os totais dos filtros
 * (itens, pedidos, valor, peso) para o resumo da tela e o rodapé do relatório.
 */
module.exports.index = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return semPermissao(res);
		const q = req.query;
		const visao = q.visao === 'produto' ? 'produto' : 'itens';
		const agrupar = visao === 'produto' && AGRUPAMENTOS[q.agrupar] ? q.agrupar : '';
		const filtro = await condicoes(req);
		const limit = q.limit === undefined ? 25 : parseInt(q.limit, 10);
		const paginacao = limit === -1 ? '' : ` LIMIT ${limit > 0 ? Math.min(limit, 1000) : 25} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;

		const [tot] = await consultar(`SELECT COUNT(*) itens, COUNT(DISTINCT c.CODIGO) pedidos, COUNT(DISTINCT po.PRODUTO) produtos,
			SUM(${SQL.total}) total, SUM(${SQL.peso}) peso ${FROM()} WHERE ${filtro.sql}`, filtro.repl);
		const totais = { itens: num(tot.itens), pedidos: num(tot.pedidos), produtos: num(tot.produtos), total: num(tot.total), peso: num(tot.peso) };

		if (visao === 'itens') {
			if (q.somente_total === '1') return res.json({ total: totais.itens, totais });
			const escolhidas = q.colunas ? colunasGrid.colunasValidas(f.colunas(), q.colunas) : [];
			const ordem = ordemPedida(q, ORDENACOES_ITENS, 'p.DESCRICAO ASC, c.CODIGO ASC, po.SEQUENCIA ASC', 'c.CODIGO ASC, po.SEQUENCIA ASC');
			const linhas = await consultar(`${SELECT_ITENS(filtro.base)} ${FROM()} WHERE ${filtro.sql} ORDER BY ${ordem}${paginacao}`, filtro.repl);
			return res.json({ visao, total: totais.itens, totais, colunas: escolhidas, data: linhas.map(linhaItem) });
		}

		// Por produto: contagem dos grupos
		const [{ grupos }] = await consultar(`SELECT COUNT(*) grupos FROM (SELECT 1 ${FROM()} WHERE ${filtro.sql} ${groupResumo(agrupar)}) x`, filtro.repl);
		if (q.somente_total === '1') return res.json({ total: num(grupos), totais });
		const escolhidas = q.colunas ? colunasGrid.colunasValidas(f.colunasResumo(), q.colunas) : [];
		const ordem = ordemPedida(q, ORDENACOES_RESUMO, `${agrupar ? 'agrupamento_nome ASC, ' : ''}produto_descricao ASC, produto ASC`, 'produto_descricao ASC, produto ASC');
		const linhas = await consultar(`${selectResumo(filtro.base, agrupar)} ${FROM()} WHERE ${filtro.sql} ${groupResumo(agrupar)} ORDER BY ${ordem}${paginacao}`, filtro.repl);
		res.json({
			visao, agrupar, agrupar_rotulo: agrupar ? AGRUPAMENTOS[agrupar].rotulo : '', total: num(grupos), totais, colunas: escolhidas,
			data: linhas.map((l) => linhaResumo(l, agrupar)),
		});
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao listar pedidos por produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar o relatório de pedidos por produto.' });
	}
};

/** GET /pedidos_produto/filtros — catálogo do filtro avançado e opções dos filtros da tela. */
module.exports.filtros = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return semPermissao(res);
	return f.catalogo(req, res);
};

module.exports._interno = { fasesPedidas, AGRUPAMENTOS, SITUACOES_FASE, SITUACOES_PADRAO, TIPOS_FILTRO };
