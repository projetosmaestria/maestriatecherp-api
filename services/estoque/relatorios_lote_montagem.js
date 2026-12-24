const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const unidades = require('./unidades');

/*
 * Dados dos relatórios de Compras e Estoque > Lotes de montagem (controllers/compra/lote_montagem.js), no lugar dos
 * relatórios próprios do SAX desktop (FastReport cadastrados por empresa em FRM_ConsultaLoteMontagem). Decisões em
 * docs/lote_montagem/relatorios.md:
 *   - ficha do lote: cliente do pedido, lotes/séries separados por componente e estoque atual do componente;
 *   - relação de lotes: um produto por linha, agrupada por lote, produto, cliente ou pedido, com subtotais e, opcional, a
 *     soma dos componentes com o estoque atual.
 * Só leitura. A visibilidade dos lotes (empresa do setor de origem) vem pronta do controller; o estoque soma só os setores
 * das empresas liberadas ao usuário.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const unicos = (lista) => [...new Set(lista.map(numero).filter((x) => x > 0))];
const PARTE = 1000;

/** Lê em partes de 1.000 códigos e junta as linhas. */
async function emPartes(ids, ler) {
	const lista = unicos(ids);
	const linhas = [];
	for (let i = 0; i < lista.length; i += PARTE) linhas.push(...(await ler(lista.slice(i, i + PARTE))));
	return linhas;
}

/**
 * Estoque atual (na unidade base) dos produtos: soma dos setores ativos do estoque atual (EST_ATUAL = 'X') das empresas
 * liberadas. Map produto => saldo; produto sem linha no setor vale 0.
 */
async function estoqueAtual(req, produtos) {
	const mapa = new Map(unicos(produtos).map((p) => [p, 0]));
	if (!mapa.size) return mapa;
	const cond = await filiais.condicao(req, 'st.FILIAL');
	const linhas = await emPartes([...mapa.keys()], (ids) => consultar(`SELECT ps.PRODUTO produto, SUM(${unidades.sql.saldoBase('ps', 'ups')}) estoque
		FROM ${PRI()}.prod_setor ps
		JOIN ${PRI()}.setores st ON st.CODIGO = ps.SETOR AND st.EST_ATUAL = 'X' AND IFNULL(st.ATIVO, 'S') <> 'N'
		LEFT JOIN ${PUB()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
		WHERE ps.PRODUTO IN (:ids) AND IFNULL(ps.LIG_COD_REFERENCIA, 0) = 0${cond}
		GROUP BY ps.PRODUTO`, { ids }));
	linhas.forEach((l) => mapa.set(numero(l.produto), n7(l.estoque)));
	return mapa;
}

/** Cliente, cidade/UF e emissão dos pedidos. Map pedido => { cliente, cliente_nome, cidade, estado, emissao }. */
async function clientesDosPedidos(pedidos) {
	const linhas = await emPartes(pedidos, (ids) => consultar(`SELECT o.CODIGO pedido, o.CLIENTE cliente, TRIM(IFNULL(c.NOME, '')) cliente_nome,
			TRIM(IFNULL(c.CIDADE, '')) cidade, TRIM(IFNULL(c.ESTADO, '')) estado,
			IF(o.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d'), '') emissao
		FROM ${PRI()}.cad_orca o LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE WHERE o.CODIGO IN (:ids)`, { ids }));
	return new Map(linhas.map((l) => [numero(l.pedido), {
		cliente: numero(l.cliente), cliente_nome: l.cliente_nome || (numero(l.cliente) ? `Cliente ${numero(l.cliente)}` : ''),
		cidade: l.cidade || '', estado: l.estado || '', emissao: l.emissao || '',
	}]));
}

const chaveComponente = (lote, item, seq) => `${numero(lote)}/${numero(item)}/${numero(seq)}`;

/** Lotes/séries separados para cada componente. Map "lote/item/seq" => [{ lote, serie, validade, quantidade }]. */
async function separadosDosLotes(codigos) {
	const linhas = await emPartes(codigos, (ids) => consultar(`SELECT x.LOTE lote_montagem, x.ITEM item, x.SEQ seq, x.QTDE_SEPARADA quantidade,
			TRIM(IFNULL(ls.LOTE, '')) lote, TRIM(IFNULL(ls.SERIE, '')) serie, IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), '') validade
		FROM ${PRI()}.lotes_series_comp_lote x LEFT JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = x.LOTE_SERIE
		WHERE x.LOTE IN (:ids) AND x.QTDE_SEPARADA > 0 ORDER BY x.LOTE, x.ITEM, x.SEQ, ls.LOTE, ls.SERIE`, { ids }));
	const mapa = new Map();
	for (const l of linhas) {
		const chave = chaveComponente(l.lote_montagem, l.item, l.seq);
		if (!mapa.has(chave)) mapa.set(chave, []);
		mapa.get(chave).push({ lote: l.lote || '', serie: l.serie || '', validade: l.validade || '', quantidade: n7(l.quantidade) });
	}
	return mapa;
}

/** Componentes iguais somados, na ordem do código. linhas: [{ subproduto, descricao, unidade, quantidade, montada }]. */
function somarComponentes(linhas) {
	const mapa = new Map();
	for (const c of linhas) {
		const id = numero(c.subproduto);
		if (!mapa.has(id)) mapa.set(id, { subproduto: id, descricao: c.descricao || '', unidade: c.unidade || '', quantidade: 0, montada: 0 });
		const x = mapa.get(id);
		x.quantidade = n7(x.quantidade + numero(c.quantidade));
		x.montada = n7(x.montada + numero(c.montada));
		if (c.custo_total !== undefined) x.custo_total = Math.round((numero(x.custo_total) + numero(c.custo_total)) * 100) / 100;
	}
	return [...mapa.values()].sort((a, b) => a.subproduto - b.subproduto);
}

/**
 * Completa os lotes da ficha (lidos pelo controller): cliente de cada produto com pedido, lotes/séries separados de cada
 * componente, `componentes` (somados no lote) e, com `estoque`, o estoque atual de cada componente.
 */
async function completarFicha(req, lotes, { estoque = false } = {}) {
	const produtos = lotes.flatMap((l) => l.produtos);
	const [clientes, separados, saldos] = await Promise.all([
		clientesDosPedidos(produtos.map((p) => p.pedido)),
		separadosDosLotes(lotes.map((l) => l.codigo)),
		estoque ? estoqueAtual(req, produtos.flatMap((p) => p.composicao.map((c) => c.subproduto))) : null,
	]);
	for (const l of lotes) {
		for (const p of l.produtos) {
			const c = clientes.get(p.pedido);
			p.cliente = c ? c.cliente : 0;
			p.cliente_nome = c ? c.cliente_nome : '';
			for (const comp of p.composicao) {
				comp.separados = separados.get(chaveComponente(l.codigo, p.item, comp.seq)) || [];
				if (saldos) comp.estoque = saldos.get(comp.subproduto) || 0;
			}
		}
		l.componentes = somarComponentes(l.produtos.flatMap((p) => p.composicao));
		if (saldos) l.componentes.forEach((c) => { c.estoque = saldos.get(c.subproduto) || 0; });
	}
	return lotes;
}

/* ---------------------------------------------------------------- relação de lotes */

const AGRUPAMENTOS = { lote: 'Lote', produto: 'Produto', cliente: 'Cliente', pedido: 'Pedido' };
// Acima disso o relatório pede um filtro menor (os subtotais são calculados em memória)
const LIMITE_LINHAS = 20000;

/** Chave, título e ordem do grupo de uma linha. Linha sem cliente ou sem pedido fica no último grupo. */
function grupoDaLinha(l, agrupar) {
	if (agrupar === 'produto') return { chave: `p${l.produto}`, titulo: `Produto: ${l.produto} - ${l.descricao}`, ordem: [l.descricao, l.produto] };
	if (agrupar === 'cliente') {
		return l.cliente ? { chave: `c${l.cliente}`, titulo: `Cliente: ${l.cliente} - ${l.cliente_nome}`, ordem: [l.cliente_nome, l.cliente] }
			: { chave: 'c0', titulo: 'Sem cliente (produtos sem pedido de venda)', ordem: null };
	}
	if (agrupar === 'pedido') {
		return l.pedido ? { chave: `o${l.pedido}`, titulo: `Pedido: ${l.pedido}${l.cliente_nome ? ` · ${l.cliente_nome}` : ''}`, ordem: ['', l.pedido] }
			: { chave: 'o0', titulo: 'Sem pedido de venda', ordem: null };
	}
	return { chave: `l${l.lote}`, titulo: `Lote: ${l.lote}${l.setor_nome ? ` · ${l.setor_nome}` : ''}`, ordem: ['', l.lote] };
}

function compararOrdem(a, b) {
	if (!a || !b) return a === b ? 0 : a ? -1 : 1; // sem ordem: por último
	return String(a[0]).localeCompare(String(b[0]), 'pt-BR') || a[1] - b[1];
}

/** Linhas na ordem do agrupamento (dentro do grupo, por lote e item), com os subtotais e o total geral. */
function agrupar(linhas, por) {
	const grupos = new Map();
	for (const l of linhas) {
		const g = grupoDaLinha(l, por);
		if (!grupos.has(g.chave)) grupos.set(g.chave, { ...g, linhas: [] });
		grupos.get(g.chave).linhas.push(l);
	}
	const lista = [...grupos.values()].sort((a, b) => compararOrdem(a.ordem, b.ordem));
	const somar = (itens, campo) => n7(itens.reduce((t, l) => t + l[campo], 0));
	const lotesDe = (itens) => new Set(itens.map((l) => l.lote)).size;
	const data = [];
	for (const g of lista) {
		g.linhas.sort((a, b) => a.lote - b.lote || a.item - b.item);
		g.linhas.forEach((l) => data.push({ ...l, grupo_chave: g.chave }));
	}
	return {
		data,
		grupos: lista.map((g) => ({ chave: g.chave, titulo: g.titulo, registros: g.linhas.length, lotes: lotesDe(g.linhas), quantidade: somar(g.linhas, 'quantidade'), produzido: somar(g.linhas, 'produzido') })),
		totais: { registros: linhas.length, lotes: lotesDe(linhas), quantidade: somar(linhas, 'quantidade'), produzido: somar(linhas, 'produzido') },
	};
}

/**
 * Relação dos produtos dos lotes do filtro. `cond` = { from, where, repl } da listagem; `produto` mostra só as linhas dele.
 * Devolve { limite: n } quando passa de LIMITE_LINHAS, ou { data, grupos, totais, componentes? }.
 */
async function relacao(req, cond, { por = 'lote', produto = 0, composicao = false } = {}) {
	const doProduto = produto ? ' AND pl.PRODUTO = :produto_linha' : '';
	const repl = produto ? { ...cond.repl, produto_linha: produto } : cond.repl;
	const base = `${cond.from} JOIN ${PRI()}.pro_lote pl ON pl.LOTE = l.CODIGO WHERE ${cond.where}${doProduto}`;
	const [contagem] = await consultar(`SELECT COUNT(*) n ${base}`, repl);
	if (numero(contagem && contagem.n) > LIMITE_LINHAS) return { limite: numero(contagem.n) };

	const linhas = await consultar(`SELECT l.CODIGO lote, l.SITUACAO situacao, IF(l.DATA_ABERTURA > '1900-01-01', DATE_FORMAT(l.DATA_ABERTURA, '%Y-%m-%d'), '') data_abertura,
			IF(l.DATA_FECHAMENTO > '1900-01-01', DATE_FORMAT(l.DATA_FECHAMENTO, '%Y-%m-%d'), '') data_fechamento, l.ORIGEM setor, TRIM(IFNULL(s.NOME, '')) setor_nome, s.FILIAL filial,
			pl.ITEM item, pl.PRODUTO produto, pl.QTDE quantidade, pl.PRODUZIDO produzido, pl.PEDIDO pedido, TRIM(IFNULL(pl.OBSERVACAO, '')) observacao,
			(SELECT TRIM(p.DESCRICAO) FROM ${PUB()}.cad_prod p WHERE p.CODIGO = pl.PRODUTO) descricao, ${unidades.sql.siglaBase('pl.PRODUTO')} unidade
		${base}`, repl);
	const lotes = linhas.map((l) => l.lote);
	const [clientes, nomes] = await Promise.all([clientesDosPedidos(linhas.map((l) => l.pedido)), responsaveisDosLotes(lotes)]);
	const prontas = linhas.map((l) => ({
		lote: numero(l.lote), item: numero(l.item), situacao: l.situacao === 'F' ? 'F' : 'A', data_abertura: l.data_abertura || '', data_fechamento: l.data_fechamento || '',
		setor: numero(l.setor), setor_nome: l.setor_nome || '', filial: numero(l.filial), produto: numero(l.produto), descricao: l.descricao || `Produto ${numero(l.produto)}`,
		unidade: l.unidade || 'UN', quantidade: n7(l.quantidade), produzido: n7(l.produzido), pedido: numero(l.pedido), observacao: l.observacao || '',
		responsaveis: nomes.get(numero(l.lote)) || '',
		...(clientes.get(numero(l.pedido)) || { cliente: 0, cliente_nome: '', cidade: '', estado: '', emissao: '' }),
	}));
	const resultado = agrupar(prontas, por);
	if (composicao) resultado.componentes = await componentesDaRelacao(req, prontas);
	return resultado;
}

/** Nomes dos responsáveis de cada lote. */
async function responsaveisDosLotes(codigos) {
	const linhas = await emPartes(codigos, (ids) => consultar(`SELECT r.LOTE lote, GROUP_CONCAT(COALESCE(NULLIF(TRIM(v.APELIDO), ''), NULLIF(TRIM(v.NOME), ''), r.ID_RESPONSAVEL) ORDER BY v.NOME SEPARATOR ', ') nomes
		FROM ${PRI()}.resp_lote r LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = r.ID_RESPONSAVEL WHERE r.LOTE IN (:ids) GROUP BY r.LOTE`, { ids }));
	return new Map(linhas.map((l) => [numero(l.lote), String(l.nomes || '')]));
}

/** Componentes gravados nos lotes (comp_lote), com a descrição e a unidade base. */
async function componentesDosLotes(codigos) {
	const linhas = await emPartes(codigos, (ids) => consultar(`SELECT c.LOTE lote, c.ITEM item, c.SEQ seq, c.SUBPRODUTO subproduto, c.QUANTIDADE quantidade, IFNULL(c.QTDE_MONTADA, 0) montada
		FROM ${PRI()}.comp_lote c WHERE c.LOTE IN (:ids) ORDER BY c.LOTE, c.ITEM, c.SEQ`, { ids }));
	const cadastro = await emPartes(linhas.map((l) => l.subproduto), (ids) => consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, ${unidades.sql.siglaBase('p.CODIGO')} unidade
		FROM ${PUB()}.cad_prod p WHERE p.CODIGO IN (:ids)`, { ids }));
	const produtos = new Map(cadastro.map((p) => [numero(p.codigo), p]));
	return linhas.map((l) => {
		const p = produtos.get(numero(l.subproduto)) || {};
		return { lote: numero(l.lote), item: numero(l.item), seq: numero(l.seq), subproduto: numero(l.subproduto), descricao: p.descricao || `Produto ${numero(l.subproduto)}`, unidade: p.unidade || 'UN', quantidade: n7(l.quantidade), montada: n7(l.montada) };
	});
}

async function componentesDaRelacao(req, linhas) {
	const doFiltro = new Set(linhas.map((l) => `${l.lote}/${l.item}`));
	const somados = somarComponentes((await componentesDosLotes(linhas.map((l) => l.lote))).filter((c) => doFiltro.has(`${c.lote}/${c.item}`)));
	const saldos = await estoqueAtual(req, somados.map((c) => c.subproduto));
	return somados.map((c) => ({ ...c, estoque: saldos.get(c.subproduto) || 0 }));
}

module.exports = { AGRUPAMENTOS, LIMITE_LINHAS, estoqueAtual, clientesDosPedidos, separadosDosLotes, somarComponentes, completarFicha, agrupar, relacao, componentesDosLotes };
