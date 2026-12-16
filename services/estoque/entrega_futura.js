const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidades = require('./unidades');
const pedidosVenda = require('./pedidos_venda');

/*
 * RELATÓRIO DE ESTOQUE E ENTREGA FUTURA (desktop _Shared/forms_relatorio/u_relEstoqueEntregaFutura.pas +
 * relatorioEstoqueEntregaFutura.fr3).
 *
 * Para cada produto dos setores escolhidos: (1) o estoque na data, (2) o que os pedidos de venda feitos até a data
 * ainda têm a entregar ("a retirar") e (3) o saldo = (1) − (2), com o custo do saldo pelo custo médio ou pelo último
 * custo do produto. Com os detalhes, os pedidos de cada produto.
 *
 * Diferenças de propósito (docs/estoque_entrega_futura/01_levantamento.md):
 *   - só leitura: o desktop gravava a apuração em principal.produto_saldoant e nota_saldoant, por usuário, para o fr3;
 *   - a entregar pela regra do estoque real (services/estoque/pedidos_venda.js, QTDE_MOV mantido pelo SAX): o desktop
 *     somava as notas ligadas pelo campo PEDIDO e contava como "a retirar" pedidos já entregues por outro caminho;
 *   - quantidades na unidade base (ou no padrão de saída): o desktop comparava a quantidade da nota na unidade do
 *     documento com a do pedido na unidade base;
 *   - o estoque é o dos setores escolhidos (o desktop filtrava só a empresa e, sem setor, pegava o primeiro setor dela);
 *   - produtos sem estoque e sem pedido a entregar ficam de fora (o desktop listava todo produto que já teve movimento).
 */

const PRINCIPAL = bancoEmpresa.banco('principal');
const PUBLICO = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 6) => unidades.arredondar(v, casas);
const TOLERANCIA = 0.000001;

// Produtos listados
const EXIBIR = {
	todos: 'Com estoque ou pedidos a entregar',
	com_pedidos: 'Só com pedidos a entregar',
	falta: 'Só com saldo negativo (estoque não cobre os pedidos)',
};
const UNIDADES = { base: 'Unidade base (fator 1)', saida: 'Padrão de saída' };
// rdgCusto do desktop
const CUSTOS = { medio: 'Custo médio', ultimo: 'Último custo' };
// cad_orca.SITUACAO dos pedidos em aberto
const SITUACOES_PEDIDO = { AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial' };
const LOTE_PRODUTOS = 1000;

const emLotes = (itens, tamanho = LOTE_PRODUTOS) => {
	const lotes = [];
	for (let i = 0; i < itens.length; i += tamanho) lotes.push(itens.slice(i, i + tamanho));
	return lotes;
};
const filtroGrupos = (f, coluna) => (f.grupos.length ? ` AND ${coluna} IN (:grupos)` : '');

/** Consulta de mvto_produtos com FORCE INDEX (DATA_MVTO); base sem o índice (erro 1176) repete sem a dica. */
async function comIndiceDeData(sql, params) {
	try {
		return await consultar(sql(' FORCE INDEX (DATA_MVTO)'), params);
	} catch (erro) {
		const errno = erro && (erro.original ? erro.original.errno : erro.errno);
		if (errno !== 1176) throw erro;
		return consultar(sql(''), params);
	}
}

/**
 * Estoque de cada produto nos setores ao fim da data, na unidade base: o estoque atual dos setores (prod_setor, como a
 * coluna Estoque atual da Movimentação de estoque) menos o líquido dos movimentos depois da data (mvto_produtos sem os
 * cancelados), a mesma conta do saldo no fim do período da Movimentação de estoque. Somar todo o histórico de
 * mvto_produtos até a data, como o desktop, leva de 10 a 20 s numa base com 1,3 milhão de movimentos; os movimentos
 * depois da data saem pelo índice de DATA_MVTO (FORCE INDEX: sem ele o MySQL parte do índice de CANCELADA, 600 mil
 * linhas, cerca de 20 s; com ele, 0,1 s para hoje e 1,3 s para seis meses atrás).
 */
async function estoqueNaData(f) {
	const r = { setores: f.setores, data: f.data, grupos: f.grupos };
	const comGrupo = (coluna) => (f.grupos.length ? `JOIN ${PUBLICO}.cad_prod p ON p.CODIGO = ${coluna}${filtroGrupos(f, 'p.GRUPO')}` : '');
	const [atual, depois] = await Promise.all([
		consultar(`SELECT ps.PRODUTO produto, SUM(${unidades.sql.saldoBase('ps', 'ups')}) quantidade
			FROM ${PRINCIPAL}.prod_setor ps
			LEFT JOIN ${PUBLICO}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
			${comGrupo('ps.PRODUTO')}
			WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores)
			GROUP BY ps.PRODUTO`, r),
		comIndiceDeData((dica) => `SELECT m.PRODUTO produto, SUM(IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE) quantidade
			FROM ${PRINCIPAL}.mvto_produtos m${dica}
			${comGrupo('m.PRODUTO')}
			WHERE m.DATA_MVTO > :data AND m.SETOR IN (:setores) AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')
			GROUP BY m.PRODUTO`, r),
	]);
	const mapa = new Map(atual.map((l) => [numero(l.produto), numero(l.quantidade)]));
	for (const l of depois) mapa.set(numero(l.produto), (mapa.get(numero(l.produto)) || 0) - numero(l.quantidade));
	for (const [produto, q] of mapa) if (Math.abs(q) <= TOLERANCIA) mapa.delete(produto);
	return mapa;
}

/**
 * Itens a entregar dos pedidos de venda em aberto feitos até a data nos setores, um por pedido e produto
 * (quantidades na unidade base). Os pedidos em aberto (poucos) saem primeiro, numa tabela derivada: com o setor e a
 * data no mesmo WHERE o MySQL parte do índice de SETOR ou de DATA_PEDIDO e lê quase todo o cad_orca (cerca de 300 mil
 * pedidos numa base grande, de 1,5 a 6 s; assim, 0,2 a 0,6 s). Só 3 de 25 bases têm índice em SITUACAO, por isso
 * não há dica de índice.
 */
async function pedidosAEntregar(f) {
	const tipo = f.tipo_pedido ? ' AND CO.TIPO_PEDIDO = :tipo_pedido' : '';
	const grupos = f.grupos.length ? `JOIN ${PUBLICO}.cad_prod p ON p.CODIGO = PO.PRODUTO${filtroGrupos(f, 'p.GRUPO')}` : '';
	const sinal = pedidosVenda.sinal('CO');
	const linhas = await consultar(`SELECT /*+ NO_MERGE(abertos) */ CO.CODIGO pedido, PO.PRODUTO produto, DATE_FORMAT(CO.DATA_PEDIDO, '%Y-%m-%d') data,
			CO.SITUACAO situacao, CO.SETOR setor, CO.TIPO_PEDIDO tipo_pedido, TRIM(tp.TIPO) tipo_pedido_nome,
			IF(cl.APELIDO REGEXP '[0-9A-Za-z]', TRIM(cl.APELIDO), TRIM(cl.NOME)) cliente,
			IF(CO.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(CO.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao,
			SUM(PO.QUANTIDADE * PO.FATOR_QTDE * ${sinal}) pedida,
			SUM(PO.QTDE_MOV * PO.FATOR_QTDE * ${sinal}) entregue,
			SUM(${pedidosVenda.quantidadeAEntregar('PO')} * ${sinal}) a_entregar
		FROM (SELECT CODIGO FROM ${PRINCIPAL}.cad_orca WHERE SITUACAO IN (:situacoes)) abertos
		JOIN ${PRINCIPAL}.cad_orca CO ON CO.CODIGO = abertos.CODIGO
		JOIN ${PRINCIPAL}.pro_orca PO ON PO.ORCAMENTO = CO.CODIGO
		${pedidosVenda.joinEmpresa(PRINCIPAL)}
		${grupos}
		LEFT JOIN ${PUBLICO}.cad_clie cl ON cl.CODIGO = CO.CLIENTE
		LEFT JOIN ${PUBLICO}.tipos_pedidos tp ON tp.CODIGO = CO.TIPO_PEDIDO AND CO.TIPO_PEDIDO > 0
		WHERE ${pedidosVenda.condicaoItemAberto()}
			AND CO.SETOR IN (:setores) AND CO.DATA_PEDIDO <= :data${tipo}
		GROUP BY CO.CODIGO, PO.PRODUTO
		HAVING ABS(a_entregar) > ${TOLERANCIA}`, {
		setores: f.setores, data: f.data, tipo_pedido: f.tipo_pedido, grupos: f.grupos, situacoes: pedidosVenda.SITUACOES_ABERTAS,
	});
	return linhas.map((l) => ({
		pedido: numero(l.pedido), produto: numero(l.produto), data: l.data, previsao: l.previsao || null,
		situacao: l.situacao, situacao_nome: SITUACOES_PEDIDO[l.situacao] || l.situacao, setor: numero(l.setor),
		tipo_pedido: numero(l.tipo_pedido) || null, tipo_pedido_nome: l.tipo_pedido_nome || '', cliente: l.cliente || '',
		pedida: numero(l.pedida), entregue: numero(l.entregue), a_entregar: numero(l.a_entregar),
	}));
}

/** Cadastro: descrição, identificação, grupo, ativo, unidade base, padrão de saída (sigla e fator) e custos (por unidade base). */
async function cadastro(codigos) {
	const mapa = new Map();
	for (const lote of emLotes(codigos)) {
		const linhas = await consultar(`SELECT p.CODIGO produto, TRIM(p.DESCRICAO) descricao, TRIM(p.NUM_ORIGINAL) identificacao_1,
				p.ATIVO ativo, p.GRUPO grupo, TRIM(g.NOME) grupo_nome, p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo,
				${unidades.sql.siglaBase('p.CODIGO')} unidade_base,
				(SELECT TRIM(us.SIGLA) FROM ${PUBLICO}.unid_prod us WHERE us.PRODUTO = p.CODIGO AND us.PADR_SAI = 'S' ORDER BY us.ITEM LIMIT 1) unidade_saida,
				(SELECT us.FATOR_QTDE FROM ${PUBLICO}.unid_prod us WHERE us.PRODUTO = p.CODIGO AND us.PADR_SAI = 'S' ORDER BY us.ITEM LIMIT 1) fator_saida
			FROM ${PUBLICO}.cad_prod p LEFT JOIN ${PUBLICO}.cad_pgru g ON g.CODIGO = p.GRUPO
			WHERE p.CODIGO IN (:codigos)`, { codigos: lote });
		for (const l of linhas) mapa.set(numero(l.produto), l);
	}
	return mapa;
}

/** Unidade exibida: a base (fator 1) ou o padrão de saída do produto (sem padrão de saída, a base). */
function unidadeExibida(c, unidade) {
	const fator = numero(c && c.fator_saida);
	if (unidade === 'saida' && fator > 0 && c.unidade_saida) return { sigla: c.unidade_saida, fator };
	return { sigla: (c && c.unidade_base) || '', fator: 1 };
}

/**
 * Linha do relatório. Quantidades na unidade exibida (base ÷ fator); o custo unitário acompanha a unidade e o custo
 * do saldo (saldo × custo) não muda com ela. Sem permissão de custos, os custos ficam null.
 */
function montarLinha({ produto, c, estoque, pedidos, f }) {
	const { sigla, fator } = unidadeExibida(c, f.unidade);
	const q = (v) => arred(v / fator);
	const aEntregar = pedidos.reduce((s, p) => s + p.a_entregar, 0);
	const saldo = estoque - aEntregar;
	const custoBase = f.ver_custos ? numero(c && (f.custo === 'ultimo' ? c.ult_custo : c.custo_medio)) : null;
	const linha = {
		produto,
		descricao: (c && c.descricao) || `Produto ${produto} (sem cadastro)`,
		identificacao_1: (c && c.identificacao_1) || '',
		ativo: !c || c.ativo !== 'N',
		grupo: numero(c && c.grupo),
		grupo_nome: (c && c.grupo_nome) || 'Sem grupo',
		unidade: sigla,
		fator,
		estoque: q(estoque),
		a_entregar: q(aEntregar),
		saldo: q(saldo),
		pedidos_qtd: pedidos.length,
		custo: custoBase === null ? null : arred(custoBase * fator, 4),
		custo_total: custoBase === null ? null : arred(saldo * custoBase, 2),
	};
	if (f.detalhes) {
		linha.pedidos = pedidos
			.slice()
			.sort((a, b) => (a.data || '').localeCompare(b.data || '') || a.pedido - b.pedido)
			.map((p) => ({ ...p, pedida: q(p.pedida), entregue: q(p.entregue), a_entregar: q(p.a_entregar) }));
	}
	return linha;
}

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Produtos exibidos (EXIBIR) e busca por código, identificação ou descrição. */
function filtrar(linhas, f) {
	const texto = semAcento(f.texto);
	return linhas.filter((l) => {
		if (f.exibir === 'com_pedidos' && !(l.a_entregar > TOLERANCIA)) return false;
		if (f.exibir === 'falta' && !(l.saldo < -TOLERANCIA)) return false;
		if (!texto) return true;
		return String(l.produto) === texto || semAcento(l.identificacao_1).includes(texto) || semAcento(l.descricao).includes(texto);
	});
}

/** Ordem: por descrição (agrupado: nome do grupo e descrição, como o fr3). */
function ordenar(linhas, f) {
	const porDescricao = (a, b) => a.descricao.localeCompare(b.descricao, 'pt-BR') || a.produto - b.produto;
	return linhas.sort(f.agrupar ? (a, b) => a.grupo_nome.localeCompare(b.grupo_nome, 'pt-BR') || a.grupo - b.grupo || porDescricao(a, b) : porDescricao);
}

/** Soma de um conjunto de linhas (quantidades somadas como no rodapé do grupo do fr3). */
function somar(linhas) {
	const t = { produtos: linhas.length, estoque: 0, a_entregar: 0, saldo: 0, custo_total: null, com_pedidos: 0, em_falta: 0 };
	for (const l of linhas) {
		t.estoque += l.estoque;
		t.a_entregar += l.a_entregar;
		t.saldo += l.saldo;
		if (l.custo_total !== null) t.custo_total = (t.custo_total || 0) + l.custo_total;
		if (l.a_entregar > TOLERANCIA) t.com_pedidos += 1;
		if (l.saldo < -TOLERANCIA) t.em_falta += 1;
	}
	for (const k of ['estoque', 'a_entregar', 'saldo']) t[k] = arred(t[k]);
	if (t.custo_total !== null) t.custo_total = arred(t.custo_total, 2);
	return t;
}

/** Subtotais por grupo, na ordem das linhas (só agrupado). */
function grupos(linhas) {
	const mapa = new Map();
	for (const l of linhas) {
		if (!mapa.has(l.grupo)) mapa.set(l.grupo, { grupo: l.grupo, nome: l.grupo_nome, linhas: [] });
		mapa.get(l.grupo).linhas.push(l);
	}
	return [...mapa.values()].map(({ grupo, nome, linhas: doGrupo }) => ({ grupo, nome, ...somar(doGrupo) }));
}

/**
 * Apuração completa. f: { setores, data, grupos, tipo_pedido, texto, exibir, unidade, custo, ver_custos, detalhes, agrupar }.
 * Devolve as linhas filtradas e ordenadas, os totais e (agrupado) os subtotais por grupo.
 */
async function apurar(f) {
	if (!f.setores.length) return { linhas: [], totais: somar([]), grupos: [], pedidos: 0 };
	const [estoque, itens] = await Promise.all([estoqueNaData(f), pedidosAEntregar(f)]);
	const porProduto = new Map();
	for (const p of itens) {
		if (!porProduto.has(p.produto)) porProduto.set(p.produto, []);
		porProduto.get(p.produto).push(p);
	}
	const codigos = [...new Set([...estoque.keys(), ...porProduto.keys()])];
	const cad = await cadastro(codigos);
	const linhas = ordenar(filtrar(codigos.map((produto) => montarLinha({
		produto, c: cad.get(produto), estoque: estoque.get(produto) || 0, pedidos: porProduto.get(produto) || [], f,
	})), f), f);
	const exibidos = new Set(linhas.map((l) => l.produto));
	const pedidos = new Set(itens.filter((p) => exibidos.has(p.produto)).map((p) => p.pedido)).size;
	return { linhas, totais: { ...somar(linhas), pedidos }, grupos: f.agrupar ? grupos(linhas) : [] };
}

module.exports = {
	EXIBIR, UNIDADES, CUSTOS, SITUACOES_PEDIDO,
	apurar, montarLinha, filtrar, ordenar, somar, grupos, unidadeExibida, estoqueNaData, pedidosAEntregar,
};
