const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { empresaDoLogin } = require('../../utils/parametros_cliente');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const { avaliador } = require('../../utils/filtro_avancado_memoria');
const colunasGrid = require('../../utils/colunas_grid');
const unidades = require('../../services/estoque/unidades');
const pp = require('../../services/vendas/produtos_pendentes');
const movimentacao = require('../compra/movimentacao_estoque');
const filtrosPendentes = require('./produtos_pendentes_filtros');

/*
 * Vendas > Relatórios gerenciais > Produtos pendentes (SAX Web; desktop VENDAS/RelProdVendidos.pas, permissão 025).
 * Itens de pedidos de venda que ainda faltam entregar, com o estoque e o que ele atende. As contas ficam em
 * services/vendas/produtos_pendentes.js (decisões de 29/11/2026 lá descritas).
 *
 *   GET /produtos_pendentes                 lista (025.01): texto, tipo_data (cadastro | pedido | previsao),
 *                                           data_inicial, data_final, situacoes (AI,AP,FP), atendimento (atende |
 *                                           parcial | sem | completo), agrupar (pedido | produto | cliente |
 *                                           transportadora | vendedor), cliente, vendedor, transportadora,
 *                                           ult_fornecedor, filial, setor, grupo (1,2), marca (1,2), destacados
 *                                           (mostrar | ocultar | descontar), avancado, colunas, ordem, offset,
 *                                           limit (-1 = todos), somente_total=1
 *   GET /produtos_pendentes/opcoes          setores, empresas, padrões, casas decimais, rótulos e permissões da tela
 *   GET /produtos_pendentes/filtros         catálogo do filtro avançado (produtos_pendentes_filtros.js)
 *   GET /produtos_pendentes/estoque/:produto  estoque do produto por setor (setores liberados) e o pendente dele
 *
 * Sem tabela própria e só leitura (sem auditoria). Os itens pendentes das empresas liberadas são lidos uma vez (com
 * os dados de pedido e produto) e ficam 60 s em cache por usuário, setor e tratamento dos destacados: o estoque é
 * distribuído entre todos eles e os filtros da tela, o filtro avançado, a paginação e a exportação são aplicados em
 * memória.
 *
 * Visibilidade: só pedidos das empresas liberadas ao usuário (filiais.condicao em cad_orca.FILIAL) e estoque só dos
 * setores dessas empresas (e dos vinculados a ele, como na Movimentação de estoque). Custos só com 009.11 (sem a
 * permissão, a API não devolve último custo nem custo do pendente).
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const lista = (v) => [...new Set(String(v ?? '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0))];
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const dataIso = (v) => {
	if (!v) return '';
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};
const texto = (v) => String(v ?? '').trim();
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Aba Venda e Faturamento > Relatório Gerencial > 025 - Relatório de produtos pendentes (o desktop só tem "Acessar")
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const PERMISSAO = {
	consultar: { codigo: '025.01', nome: 'Acessar', item: 'Relatório Gerencial &gt; 025 - Relatório de produtos pendentes' },
	custos: { codigo: '009.11', nome: 'Visualizar custos', item: 'Cadastros &gt; Produtos &gt; 009 - Cadastro' },
};
const mensagemPermissao = (acao, p) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = (req, chave) => helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId);
async function exigir(req, res) {
	if (await pode(req, 'consultar')) return true;
	res.status(403).json({ message: mensagemPermissao('consultar o relatório de produtos pendentes', PERMISSAO.consultar), permissao: PERMISSAO.consultar.codigo });
	return false;
}

const SITUACOES = filtrosPendentes.SITUACOES;
const TIPOS_DATA = { cadastro: 'Data de cadastro', pedido: 'Data de finalização do pedido', previsao: 'Previsão de entrega' };
const CAMPO_DATA = { cadastro: 'data_cadastro', pedido: 'data_pedido', previsao: 'previsao_entrega' };
const ATENDIMENTOS = { atende: 'O estoque atende o item', parcial: 'Estoque atende em parte', sem: 'Sem estoque', completo: 'Pedidos completos' };
const DESTACADOS = { mostrar: 'Mostrar destacados', ocultar: 'Sem os destacados', descontar: 'Sem os destacados, descontando-os do estoque' };
// Itens que ainda contam como pendentes (os mesmos do desktop)
const APROVADOS = ['A', 'C', 'G', 'P', 'D'];

/** Filtros da tela (fora o avançado e a paginação). */
function lerFiltros(q = {}) {
	const situacoes = String(q.situacoes ?? '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => SITUACOES[s]);
	let dataInicial = dataValida(q.data_inicial);
	let dataFinal = dataValida(q.data_final);
	if (dataInicial && dataFinal && dataInicial > dataFinal) [dataInicial, dataFinal] = [dataFinal, dataInicial];
	return {
		texto: texto(q.texto).slice(0, 100),
		tipo_data: TIPOS_DATA[q.tipo_data] ? q.tipo_data : 'pedido',
		data_inicial: dataInicial,
		data_final: dataFinal,
		situacoes: situacoes.length ? [...new Set(situacoes)] : Object.keys(SITUACOES),
		atendimento: ATENDIMENTOS[q.atendimento] ? q.atendimento : '',
		agrupar: pp.AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'pedido',
		cliente: inteiro(q.cliente),
		vendedor: inteiro(q.vendedor),
		transportadora: inteiro(q.transportadora),
		ult_fornecedor: inteiro(q.ult_fornecedor),
		filial: inteiro(q.filial),
		setor: inteiro(q.setor),
		grupo: lista(q.grupo),
		marca: lista(q.marca),
		destacados: DESTACADOS[q.destacados] ? q.destacados : 'mostrar',
	};
}

/* ---------------------------------------------------------------- setores, parâmetros e leitura */

/**
 * Setores liberados ao usuário (empresas liberadas e vinculados) e os do estoque: o escolhido no filtro ou os do
 * "estoque atual" (EST_ATUAL = 'X'), como no desktop; sem nenhum marcado assim, todos os liberados.
 */
async function setoresDoEstoque(req, setor = 0) {
	const base = await movimentacao.comum.lerFiltros({}, req.userId);
	if (!base.setores.length) return { disponiveis: [], escolhidos: [] };
	const linhas = await consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial, s.EST_ATUAL est_atual,
			COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa
		FROM ${PRINCIPAL()}.setores s LEFT JOIN ${PRINCIPAL()}.empresas e ON e.FILIAL = s.FILIAL
		WHERE s.CODIGO IN (:setores) AND COALESCE(s.ATIVO, 'S') <> 'N' ORDER BY s.FILIAL, s.NOME`, { setores: base.setores });
	const disponiveis = linhas.map((s) => ({ codigo: numero(s.codigo), nome: s.nome || `Setor ${s.codigo}`, filial: numero(s.filial), empresa: s.empresa || '', estoque_atual: s.est_atual === 'X' }));
	let escolhidos = setor ? disponiveis.filter((s) => s.codigo === setor) : disponiveis.filter((s) => s.estoque_atual);
	if (!setor && !escolhidos.length) escolhidos = disponiveis;
	return { disponiveis, escolhidos };
}

/** Casas decimais da quantidade e do valor unitário nas vendas (empresa do login; em branco, as gerais da empresa). */
async function casasDecimais() {
	const e = await empresaDoLogin().catch(() => null);
	const filial = e ? numero(e.filial) : 0;
	const [p] = filial ? await consultar(`SELECT * FROM ${PRINCIPAL()}.empresas WHERE FILIAL = :filial`, { filial }).catch(() => []) : [];
	const casa = (...valores) => {
		for (const v of valores) {
			if (v === null || v === undefined || String(v).trim() === '') continue;
			const n = parseInt(v, 10);
			if (Number.isFinite(n)) return Math.min(Math.max(n, 0), 7);
		}
		return null;
	};
	return {
		quantidade: casa(p && p.DECIMAL_PROD_QTDE_VENDAS, p && p.DECIMAL_PROD_QTDE) ?? 3,
		unitario: casa(p && p.DECIMAL_PROD_UNIT_VENDAS, p && p.DECIMAL_PROD_UNIT) ?? 2,
	};
}

const NOME_CLIENTE = (a) => `IF(${a}.APELIDO REGEXP '[0-9A-Za-z]', TRIM(${a}.APELIDO), TRIM(${a}.NOME))`;
const NOME_FORN = (a) => `IF(${a}.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(${a}.NOME_FANTASIA), TRIM(${a}.RAZAO_SOCIAL))`;
const SQL_PENDENTE = `IF(PO.QTDE_SEPARADA > (PO.QUANTIDADE - PO.QTDE_MOV), PO.QTDE_SEPARADA, (PO.QUANTIDADE - PO.QTDE_MOV))
	* IF(PO.FATOR_QTDE > 0, PO.FATOR_QTDE, 1) * IF(CO.TIPO = '5', -1, 1)`;

/**
 * Itens pendentes (pedido × produto × referência da grade) das empresas liberadas, nas três situações do relatório,
 * com os dados de pedido e produto. Só o que tem pendência maior que zero (pedido do tipo 5 entra negativo, como no
 * desktop, e anula o item).
 */
async function lerItens(req) {
	const cond = await filiais.condicao(req, 'CO.FILIAL');
	return consultar(`SELECT CO.CODIGO pedido, CO.FILIAL filial, CO.SITUACAO situacao, CO.DATA_CADASTRO data_cadastro, CO.HORA_CADASTRO hora_cadastro,
			CO.DATA_PEDIDO data_pedido, CO.PREVISAO_ENTREGA previsao_entrega, IF(CO.DESTACAR = 'S', 'S', 'N') destacado,
			CO.CLIENTE cliente, CO.VENDEDOR vendedor, CO.TRANSPORTADORA transportadora,
			CONCAT_WS(' ', NULLIF(TRIM(CO.OBSERVACOES), ''), NULLIF(TRIM(CO.OBSERVACOES2), '')) observacoes,
			PO.PRODUTO produto, IFNULL(PO.LIG_PROD_REFERENCIA, 0) ref, SUM(${SQL_PENDENTE}) pendente,
			GROUP_CONCAT(DISTINCT NULLIF(TRIM(PO.COMPLEMENTO), '') SEPARATOR ' / ') complemento
		FROM ${PRINCIPAL()}.pro_orca PO
		JOIN ${PRINCIPAL()}.cad_orca CO ON CO.CODIGO = PO.ORCAMENTO
		WHERE CO.SITUACAO IN ('AI', 'AP', 'FP') AND PO.APROVADO IN (:aprovados)${cond}
		GROUP BY CO.CODIGO, PO.PRODUTO, IFNULL(PO.LIG_PROD_REFERENCIA, 0)
		HAVING pendente > 0.0000001`, { aprovados: APROVADOS });
}

/** Cadastros ligados aos itens (produtos, clientes, vendedores, transportadoras, empresas), em consultas separadas. */
async function lerCadastros(itens) {
	const unicos = (campo) => [...new Set(itens.map((i) => numero(i[campo])).filter((x) => x > 0))];
	const produtos = unicos('produto');
	const clientes = unicos('cliente');
	const vendedores = unicos('vendedor');
	const transportadoras = unicos('transportadora');
	const refs = unicos('ref');
	const vazio = Promise.resolve([]);
	const [prod, clie, vend, transp, ref, emp] = await Promise.all([
		produtos.length ? consultar(`SELECT P.CODIGO codigo, TRIM(P.DESCRICAO) descricao, TRIM(P.NUM_ORIGINAL) id1, TRIM(P.OUTRO_COD) id2, TRIM(P.NUM_FABRICANTE) barras,
				P.GRUPO grupo, P.SUBGRUPO subgrupo, P.MARCA marca, P.ULT_FORNECEDOR ult_fornecedor, P.ULT_COMPRA ult_compra, P.ULT_CUSTO ult_custo,
				TRIM(G.NOME) grupo_nome, TRIM(M.DESCRICAO) marca_nome, ${NOME_FORN('F')} ult_fornecedor_nome, ${unidades.sql.siglaBase('P.CODIGO')} unidade
			FROM ${PUBLICO()}.cad_prod P
			LEFT JOIN ${PUBLICO()}.cad_pgru G ON G.CODIGO = P.GRUPO
			LEFT JOIN ${PUBLICO()}.cad_pmar M ON M.CODIGO = P.MARCA
			LEFT JOIN ${PUBLICO()}.cad_forn F ON F.CODIGO = P.ULT_FORNECEDOR AND P.ULT_FORNECEDOR <> 0
			WHERE P.CODIGO IN (:produtos)`, { produtos }) : vazio,
		clientes.length ? consultar(`SELECT C.CODIGO codigo, ${NOME_CLIENTE('C')} nome, TRIM(C.NOME) razao, TRIM(C.CIDADE) cidade, TRIM(C.ESTADO) uf
			FROM ${PUBLICO()}.cad_clie C WHERE C.CODIGO IN (:clientes)`, { clientes }) : vazio,
		vendedores.length ? consultar(`SELECT V.CODIGO codigo, IF(V.APELIDO REGEXP '[0-9A-Za-z]', TRIM(V.APELIDO), TRIM(V.NOME)) nome
			FROM ${PUBLICO()}.cad_vend V WHERE V.CODIGO IN (:vendedores)`, { vendedores }) : vazio,
		transportadoras.length ? consultar(`SELECT F.CODIGO codigo, ${NOME_FORN('F')} nome FROM ${PUBLICO()}.cad_forn F WHERE F.CODIGO IN (:transportadoras)`, { transportadoras }) : vazio,
		refs.length ? consultar(`SELECT COD_PROD_REFERENCIA codigo, TRIM(REFERENCIA) referencia FROM ${PUBLICO()}.cad_prod_referencia WHERE COD_PROD_REFERENCIA IN (:refs)`, { refs }) : vazio,
		consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ, RAZAO_SOCIAL) nome FROM ${PRINCIPAL()}.empresas`).catch(() => []),
	]);
	const mapa = (linhas) => new Map(linhas.map((l) => [numero(l.codigo), l]));
	return { produtos: mapa(prod), clientes: mapa(clie), vendedores: mapa(vend), transportadoras: mapa(transp), refs: mapa(ref), empresas: mapa(emp) };
}

/** Estoque de cada produto (unidade base) somando os setores escolhidos, só da referência 0 (como todo o SAX Web). */
async function estoquePorProduto(setores, produtos) {
	const mapa = new Map();
	if (!setores.length || !produtos.length) return mapa;
	const linhas = await consultar(`SELECT ps.PRODUTO produto, SUM(${unidades.sql.saldoBase('ps', 'ups')}) qtd
		FROM ${PRINCIPAL()}.prod_setor ps LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
		WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores) AND ps.PRODUTO IN (:produtos)
		GROUP BY ps.PRODUTO`, { setores, produtos });
	for (const l of linhas) mapa.set(numero(l.produto), numero(l.qtd));
	return mapa;
}

/** Produtos ligados ao setor escolhido (o filtro de setor do desktop só mostra os produtos do setor). */
async function produtosDoSetor(setor) {
	const linhas = await consultar(`SELECT DISTINCT PRODUTO produto FROM ${PRINCIPAL()}.prod_setor WHERE SETOR = :setor`, { setor });
	return new Set(linhas.map((l) => numero(l.produto)));
}

/** Monta a linha do relatório (campos usados pela grid, pelo filtro avançado e pela exportação). */
function montarLinha(i, cad, estoque, distribuicao) {
	const p = cad.produtos.get(numero(i.produto)) || {};
	const c = cad.clientes.get(numero(i.cliente)) || {};
	const v = cad.vendedores.get(numero(i.vendedor)) || {};
	const t = cad.transportadoras.get(numero(i.transportadora)) || {};
	const r = cad.refs.get(numero(i.ref)) || {};
	const e = cad.empresas.get(numero(i.filial)) || {};
	const chave = `${i.pedido}:${i.produto}:${numero(i.ref)}`;
	const d = distribuicao.porItem.get(chave) || { atendimento: 'sem', atendivel: 0 };
	const pendente = pp.arred(i.pendente);
	const custo = numero(p.ult_custo);
	return {
		chave,
		pedido: numero(i.pedido),
		filial: numero(i.filial),
		empresa_nome: e.nome || (i.filial ? `Empresa ${i.filial}` : ''),
		situacao: i.situacao,
		situacao_nome: SITUACOES[i.situacao] || i.situacao,
		data_cadastro: dataIso(i.data_cadastro),
		hora_cadastro: String(i.hora_cadastro || ''),
		data_pedido: dataIso(i.data_pedido),
		previsao_entrega: dataIso(i.previsao_entrega),
		destacado: i.destacado === 'S' ? 'S' : 'N',
		observacoes: texto(i.observacoes),
		cliente: numero(i.cliente),
		cliente_nome: c.nome || (i.cliente ? `Cliente ${i.cliente}` : ''),
		cliente_razao: c.razao && c.razao !== c.nome ? c.razao : '',
		cliente_cidade: c.cidade || '',
		cliente_uf: c.uf || '',
		cliente_local: [c.cidade, c.uf].filter(Boolean).join('/'),
		vendedor: numero(i.vendedor),
		vendedor_nome: v.nome || '',
		transportadora: numero(i.transportadora),
		transportadora_nome: t.nome || '',
		produto: numero(i.produto),
		descricao: p.descricao || `Produto ${i.produto}`,
		identificacao_1: p.id1 || '',
		identificacao_2: p.id2 || '',
		codigo_barras: p.barras || '',
		ref: numero(i.ref),
		referencia: r.referencia || '',
		complemento: texto(i.complemento),
		unidade: p.unidade || '',
		grupo: numero(p.grupo),
		grupo_nome: p.grupo_nome || '',
		subgrupo: numero(p.subgrupo),
		marca: numero(p.marca),
		marca_nome: p.marca_nome || '',
		ult_fornecedor: numero(p.ult_fornecedor),
		ult_fornecedor_nome: p.ult_fornecedor_nome || '',
		ult_compra: dataIso(p.ult_compra),
		ult_custo: custo,
		pendente,
		estoque: pp.arred(estoque.get(numero(i.produto)) || 0),
		atendimento: d.atendimento,
		atendivel: d.atendivel,
		pedido_completo: distribuicao.completos.get(numero(i.pedido)) ? 'S' : 'N',
		custo_total: pp.arred(pendente * custo, 4),
	};
}

/* ---------------------------------------------------------------- cache e lista */

let cacheMapa = null;
const cache = () => {
	if (!cacheMapa) cacheMapa = bancoEmpresa.porEmpresa(() => new Map());
	return cacheMapa();
};
const SEGUNDOS_CACHE = 60;

/**
 * Todos os itens pendentes das empresas liberadas já com estoque e atendimento (cache de 60 s por usuário, setor e
 * tratamento dos destacados).
 */
async function universo(req, f) {
	const chave = JSON.stringify([req.userId, f.setor, f.destacados]);
	const mapa = cache();
	const guardado = mapa.get(chave);
	if (guardado && Date.now() - guardado.em < SEGUNDOS_CACHE * 1000) return guardado.valor;
	for (const [k, v] of mapa) if (Date.now() - v.em > SEGUNDOS_CACHE * 1000) mapa.delete(k);

	const inicio = Date.now();
	const [todos, setores] = await Promise.all([lerItens(req), setoresDoEstoque(req, f.setor)]);
	const produtos = [...new Set(todos.map((i) => numero(i.produto)))];
	const [cad, estoqueBruto] = await Promise.all([lerCadastros(todos), estoquePorProduto(setores.escolhidos.map((s) => s.codigo), produtos)]);

	// Destacados: "ocultar" tira do relatório e da distribuição; "descontar" tira do relatório e desconta do estoque
	const destacados = todos.filter((i) => i.destacado === 'S');
	const itens = f.destacados === 'mostrar' ? todos : todos.filter((i) => i.destacado !== 'S');
	const estoque = new Map(estoqueBruto);
	if (f.destacados === 'descontar') {
		for (const i of destacados) estoque.set(numero(i.produto), pp.arred((estoque.get(numero(i.produto)) || 0) - numero(i.pendente)));
	}
	const distribuicao = pp.distribuir(itens.map((i) => ({
		chave: `${i.pedido}:${i.produto}:${numero(i.ref)}`, pedido: numero(i.pedido), produto: numero(i.produto), pendente: numero(i.pendente),
		data_cadastro: dataIso(i.data_cadastro), hora_cadastro: String(i.hora_cadastro || ''),
	})), estoque);
	const linhas = itens.map((i) => montarLinha(i, cad, estoque, distribuicao));
	const valor = { linhas, setores, ms: Date.now() - inicio };
	mapa.set(chave, { em: Date.now(), valor });
	return valor;
}

/** Filtros da tela sobre os itens (antes de agrupar). */
function filtrar(linhas, f, produtosSetor) {
	const campoData = CAMPO_DATA[f.tipo_data];
	const termos = semAcento(f.texto).split(/\s+/).filter(Boolean);
	return linhas.filter((l) => {
		if (!f.situacoes.includes(l.situacao)) return false;
		if (f.data_inicial && !(l[campoData] && l[campoData] >= f.data_inicial)) return false;
		if (f.data_final && !(l[campoData] && l[campoData] <= f.data_final)) return false;
		if (f.cliente && l.cliente !== f.cliente) return false;
		if (f.vendedor && l.vendedor !== f.vendedor) return false;
		if (f.transportadora && l.transportadora !== f.transportadora) return false;
		if (f.ult_fornecedor && l.ult_fornecedor !== f.ult_fornecedor) return false;
		if (f.filial && l.filial !== f.filial) return false;
		if (f.grupo.length && !f.grupo.includes(l.grupo)) return false;
		if (f.marca.length && !f.marca.includes(l.marca)) return false;
		if (produtosSetor && !produtosSetor.has(l.produto)) return false;
		if (f.atendimento === 'completo' ? l.pedido_completo !== 'S' : f.atendimento && l.atendimento !== f.atendimento) return false;
		if (termos.length) {
			const alvo = semAcento([l.produto, l.descricao, l.identificacao_1, l.identificacao_2, l.codigo_barras, l.referencia, l.complemento, l.pedido, l.cliente_nome, l.cliente_razao].join(' '));
			if (!termos.every((t) => alvo.includes(t))) return false;
		}
		return true;
	});
}

function ordenar(linhas, q, agrupar) {
	let campo = 'descricao';
	let dir = 1;
	try {
		const [o] = JSON.parse(q.ordem || '[]');
		if (o && filtrosPendentes.ORDENS().has(o.campo)) { campo = o.campo; dir = String(o.ordem).toLowerCase() === 'desc' ? -1 : 1; }
	} catch (e) { /* ordem inválida: a padrão */ }
	const valor = (l) => {
		const v = l[campo];
		if (v === null || v === undefined || v === '') return null;
		return typeof v === 'string' ? v.toLocaleLowerCase('pt-BR') : v;
	};
	const comparar = (x, y) => {
		if (x === null && y === null) return 0;
		if (x === null) return 1; // vazios sempre no fim
		if (y === null) return -1;
		if (typeof x === 'string' && typeof y === 'string') return x.localeCompare(y, 'pt-BR') * dir;
		return (x < y ? -1 : x > y ? 1 : 0) * dir;
	};
	return [...linhas].sort((a, b) => {
		// Nas visões agrupadas, os grupos vêm em ordem alfabética (pedido pelo número) e a ordem escolhida vale dentro deles
		if (agrupar === 'pedido' && a.pedido !== b.pedido) return a.pedido - b.pedido;
		if (a.agrupamento !== b.agrupamento && agrupar !== 'pedido') {
			const g = String(a.agrupamento_nome).localeCompare(String(b.agrupamento_nome), 'pt-BR');
			if (g) return g;
			return String(a.agrupamento).localeCompare(String(b.agrupamento));
		}
		return comparar(valor(a), valor(b)) || a.pedido - b.pedido || a.produto - b.produto;
	});
}

/** Lista final: filtros da tela, filtro avançado (sobre os itens), agrupamento e ordem. Lança ErroFiltro (422). */
async function listaFinal(req, q) {
	const f = lerFiltros(q);
	const [{ linhas: todas, setores, ms }, verCustos, produtosSetor] = await Promise.all([
		universo(req, f), pode(req, 'custos'), f.setor ? produtosDoSetor(f.setor) : Promise.resolve(null),
	]);
	let linhas = filtrar(todas, f, produtosSetor);
	if (q.avancado) {
		const filtro = avaliador(q.avancado, filtrosPendentes.campos(), { permitido: await filtrosPendentes.permitido(req) });
		linhas = linhas.filter(filtro);
	}
	if (f.agrupar === 'produto') linhas = pp.consolidarPorProduto(linhas);
	linhas = linhas.map((l) => ({ ...l, ...pp.grupoDa(l, f.agrupar) }));
	if (!verCustos) linhas = linhas.map((l) => ({ ...l, ult_custo: null, custo_total: null }));
	return { f, linhas: ordenar(linhas, q, f.agrupar), setores, verCustos, ms };
}

/* ---------------------------------------------------------------- rotas */

/** GET /produtos_pendentes */
async function index(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const { f, linhas, setores, verCustos, ms } = await listaFinal(req, req.query);
		if (String(req.query.somente_total) === '1') return res.json({ total: linhas.length });
		const limit = req.query.limit === undefined ? 25 : parseInt(req.query.limit, 10);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const pagina = limit > 0 ? linhas.slice(offset, offset + Math.min(limit, 500)) : linhas;
		// Subtotais só dos grupos da página (na exportação, de todos)
		const gruposPagina = new Set(pagina.map((l) => l.agrupamento).filter(Boolean));
		const grupos = pp.totaisPorGrupo(linhas.filter((l) => gruposPagina.has(l.agrupamento)));
		const totais = pp.totais(linhas);
		if (!verCustos) totais.custo_total = null;
		if (!verCustos) for (const g of Object.values(grupos)) g.custo_total = null;
		res.json({
			total: linhas.length,
			totais,
			grupos,
			contexto: {
				agrupar: f.agrupar, agrupar_nome: pp.AGRUPAMENTOS[f.agrupar], ver_custos: verCustos, ms,
				setores: setores.escolhidos.map(({ codigo, nome, empresa }) => ({ codigo, nome, empresa })),
			},
			data: pagina,
		});
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao montar o relatório de produtos pendentes:', erro);
		res.status(500).json({ message: 'Não foi possível montar o relatório de produtos pendentes agora. Tente novamente.' });
	}
}

/** GET /produtos_pendentes/opcoes: setores, empresas, padrões, casas, rótulos e permissões da tela. */
async function opcoes(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [setores, casas, rotulos, verCustos, empresas, vendedores] = await Promise.all([
			setoresDoEstoque(req, 0), casasDecimais(), filtrosPendentes.rotulos(), pode(req, 'custos'),
			consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ, RAZAO_SOCIAL) nome FROM ${PRINCIPAL()}.empresas
				WHERE COALESCE(ATIVO, 'S') <> 'N'${condFilial} ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO codigo, IF(APELIDO REGEXP '[0-9A-Za-z]', TRIM(APELIDO), TRIM(NOME)) nome FROM ${PUBLICO()}.cad_vend ORDER BY nome`).catch(() => []),
		]);
		res.json({
			setores: setores.disponiveis,
			setores_estoque_atual: setores.escolhidos.map((s) => s.codigo),
			empresas: empresas.map((e) => ({ codigo: numero(e.codigo), nome: e.nome })),
			vendedores: vendedores.filter((v) => v.nome).map((v) => ({ codigo: numero(v.codigo), nome: v.nome })),
			situacoes: SITUACOES, tipos_data: TIPOS_DATA, atendimentos: ATENDIMENTOS, agrupamentos: pp.AGRUPAMENTOS, destacados: DESTACADOS,
			casas, rotulos, permissoes: { custos: verCustos },
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções dos produtos pendentes:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

/** GET /produtos_pendentes/estoque/:produto: estoque por setor liberado e o pendente do produto (empresas liberadas). */
async function estoqueProduto(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const produto = inteiro(req.params.produto);
		if (!produto) return res.status(422).json({ message: 'Produto inválido.' });
		const { disponiveis } = await setoresDoEstoque(req, 0);
		const codigos = disponiveis.map((s) => s.codigo);
		const [linhas, [p], cond] = await Promise.all([
			codigos.length ? consultar(`SELECT ps.SETOR setor, SUM(${unidades.sql.saldoBase('ps', 'ups')}) qtd
				FROM ${PRINCIPAL()}.prod_setor ps LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
				WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.PRODUTO = :produto AND ps.SETOR IN (:codigos) GROUP BY ps.SETOR`, { produto, codigos }) : Promise.resolve([]),
			consultar(`SELECT TRIM(P.DESCRICAO) descricao, ${unidades.sql.siglaBase('P.CODIGO')} unidade FROM ${PUBLICO()}.cad_prod P WHERE P.CODIGO = :produto`, { produto }),
			filiais.condicao(req, 'CO.FILIAL'),
		]);
		if (!p) return res.status(404).json({ message: 'Produto não encontrado.' });
		const [pend] = await consultar(`SELECT SUM(${SQL_PENDENTE}) pendente FROM ${PRINCIPAL()}.pro_orca PO JOIN ${PRINCIPAL()}.cad_orca CO ON CO.CODIGO = PO.ORCAMENTO
			WHERE CO.SITUACAO IN ('AI', 'AP', 'FP') AND PO.APROVADO IN (:aprovados) AND PO.PRODUTO = :produto${cond}`, { produto, aprovados: APROVADOS });
		const saldo = new Map(linhas.map((l) => [numero(l.setor), numero(l.qtd)]));
		const setores = disponiveis.map((s) => ({ ...s, quantidade: pp.arred(saldo.get(s.codigo) || 0) })).filter((s) => s.quantidade !== 0 || s.estoque_atual);
		res.json({
			produto, descricao: p.descricao, unidade: p.unidade || '',
			setores, total_estoque_atual: pp.arred(setores.filter((s) => s.estoque_atual).reduce((t, s) => t + s.quantidade, 0)),
			pendente: pp.arred(Math.max(numero(pend && pend.pendente), 0)),
		});
	} catch (erro) {
		console.error('Erro ao consultar o estoque do produto pendente:', erro);
		res.status(500).json({ message: 'Não foi possível consultar o estoque do produto agora.' });
	}
}

module.exports = { index, opcoes, estoqueProduto, catalogo: filtrosPendentes.catalogo, lerFiltros, filtrar, ordenar };
