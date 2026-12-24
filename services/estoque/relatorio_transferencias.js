const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * RELATÓRIO DE TRANSFERÊNCIAS / MOVIMENTOS INTERNOS (desktop VENDAS/RelMvtoInterno.pas, TRel_MvtoInterno; menu
 * Compras > Estoque > Relatório de Transferências, também aberto pelas telas de Requisições e de Transferências).
 *
 * Lista as movimentações internas (principal.movinterno) do período pela data do movimento, com os mesmos filtros do
 * desktop (tipo, situação, requerente, setor de origem/baixa, setor de destino/requisitante, centro de custo) e a mesma
 * ordem (situação, data do movimento, data da efetivação, código). Com "exibir produtos", cada movimentação traz os
 * produtos (principal.prod_movint) e, conforme o valor pedido, o custo médio gravado no item ou o preço da tabela.
 *
 * Diferença de propósito (docs/relatorio_transferencias/01_levantamento.md): o valor usa a quantidade na unidade base
 * (quantidade × fator da unidade do item), como as telas de Requisições e de Transferências; o desktop multiplicava a
 * quantidade na unidade do item pelo custo da unidade base.
 *
 * Ordem de produção (PRODUCAO_ID) e pedido (PEDIDO_ID): filtro e colunas do relatório "Transferência de Produção" que o
 * desktop tinha como modelo próprio (relatorioTransferenciaProducao.fr3). Com uma OP ou um pedido, o período é opcional.
 *
 * Só leitura. A visibilidade (empresas liberadas) vem pronta do controller em `f.condicaoVisivel`.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');
const PRODUCAO = () => bancoEmpresa.banco('producao');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const arredondar = (v, casas = 2) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;

const TIPOS = { T: 'Transferência', Q: 'Requisição' };
// Rótulos das telas de Requisições e de Transferências (o desktop: Aberto, Efetuado, Cancelado, Canc.Efetuado...)
const SITUACOES = { A: 'Em aberto', R: 'Aguardando entrada de saldo', E: 'Efetuada', C: 'Cancelada', X: 'Estornada' };
const VALORES = { nenhum: 'nenhum', custo: 'custo', preco: 'preco' };

const nomeOuCodigo = (alias, coluna, rotulo) => `COALESCE(NULLIF(TRIM(${alias}.NOME), ''), IF(r.${coluna} > 0, CONCAT('${rotulo} ', r.${coluna}), NULL))`;

const DE = () => `FROM ${PRINCIPAL()}.movinterno r
	LEFT JOIN ${PUBLICO()}.cad_vend rq ON rq.CODIGO = r.REQUERENTE
	LEFT JOIN ${PUBLICO()}.cad_vend rp ON rp.CODIGO = r.RESPONSAVEL AND r.RESPONSAVEL > 0
	LEFT JOIN ${PRINCIPAL()}.setores so ON so.CODIGO = r.ORIGEM
	LEFT JOIN ${PRINCIPAL()}.setores sd ON sd.CODIGO = r.DESTINO
	LEFT JOIN ${PRINCIPAL()}.centro_custo cc ON cc.CODIGO = r.CENTRO_CUSTO AND r.CENTRO_CUSTO > 0`;

const CAMPOS = `r.CODIGO codigo, r.TIPO_MOV tipo, r.SITUACAO situacao, DATE_FORMAT(r.DATA_MOV, '%Y-%m-%d') data_mov,
	IF(r.DATA_EFETUACAO > '1900-01-01', DATE_FORMAT(r.DATA_EFETUACAO, '%Y-%m-%d'), NULL) data_efetuacao,
	r.REQUERENTE requerente, ${nomeOuCodigo('rq', 'REQUERENTE', 'Colaborador')} requerente_nome,
	r.RESPONSAVEL responsavel, IF(r.RESPONSAVEL > 0, ${nomeOuCodigo('rp', 'RESPONSAVEL', 'Colaborador')}, NULL) responsavel_nome,
	IFNULL(r.ORIGEM, 0) origem, ${nomeOuCodigo('so', 'ORIGEM', 'Setor')} origem_nome,
	IFNULL(r.DESTINO, 0) destino, ${nomeOuCodigo('sd', 'DESTINO', 'Setor')} destino_nome,
	r.CENTRO_CUSTO centro_custo, IF(r.CENTRO_CUSTO > 0, ${nomeOuCodigo('cc', 'CENTRO_CUSTO', 'Centro de custo')}, NULL) centro_custo_nome,
	r.HISTORICO historico, r.PEDIDO_ID pedido, r.PRODUCAO_ID producao`;

// Ordem do desktop: situação (ordem do enum), data do movimento, data da efetivação e código
const ORDEM = 'r.SITUACAO, r.DATA_MOV, r.DATA_EFETUACAO, r.CODIGO';

/** WHERE e valores dos filtros já validados pelo controller. */
function montarFiltro(f) {
	const where = ['r.CODIGO <> 0', 'r.TIPO_MOV IN (:tipos)'];
	const repl = { tipos: f.tipos };
	if (f.data_inicial) { where.push('r.DATA_MOV >= :data_inicial'); repl.data_inicial = f.data_inicial; }
	if (f.data_final) { where.push('r.DATA_MOV <= :data_final'); repl.data_final = f.data_final; }
	if (f.situacoes && f.situacoes.length) { where.push('r.SITUACAO IN (:situacoes)'); repl.situacoes = f.situacoes; }
	for (const campo of ['requerente', 'origem', 'destino', 'centro_custo']) {
		if (f[campo]) { where.push(`r.${campo.toUpperCase()} = :${campo}`); repl[campo] = f[campo]; }
	}
	if (f.producao) { where.push('r.PRODUCAO_ID = :producao'); repl.producao = f.producao; }
	else if (f.com_producao) where.push('r.PRODUCAO_ID > 0');
	if (f.pedido) { where.push('r.PEDIDO_ID = :pedido'); repl.pedido = f.pedido; }
	return { where: `WHERE ${where.join(' AND ')}${f.condicaoVisivel || ''}`, repl };
}

/**
 * Valor unitário do item, na unidade base: custo médio gravado no item (prod_movint.CUSTO) ou preço da tabela
 * (prod_tabprecos.PRECO). `valor.modo` = nenhum | custo | preco; `valor.tabela` com o preço.
 */
function valorUnitario(valor) {
	if (valor.modo === VALORES.custo) return { sql: 'pm.CUSTO', join: '' };
	if (valor.modo === VALORES.preco) {
		return { sql: 'IFNULL(pt.PRECO, 0)', join: `LEFT JOIN ${PUBLICO()}.prod_tabprecos pt ON pt.TABELA = :tabela AND pt.PRODUTO = pm.PRODUTO` };
	}
	return { sql: '0', join: '' };
}

// Quantidade na unidade base: a unidade do item pode ter fator (caixa com 12, por exemplo)
const FATOR = 'IFNULL(NULLIF(u.FATOR_QTDE, 0), 1)';
const JOIN_UNIDADE = () => `LEFT JOIN ${PUBLICO()}.unid_prod u ON u.PRODUTO = pm.PRODUTO AND u.SIGLA = pm.UNIDADE`;

function linha(r) {
	return {
		codigo: numero(r.codigo),
		tipo: r.tipo,
		tipo_texto: TIPOS[r.tipo] || r.tipo,
		situacao: r.situacao,
		situacao_texto: SITUACOES[r.situacao] || r.situacao,
		data_mov: r.data_mov,
		data_efetuacao: r.data_efetuacao || null,
		requerente: numero(r.requerente),
		requerente_nome: texto(r.requerente_nome),
		responsavel: numero(r.responsavel),
		responsavel_nome: texto(r.responsavel_nome),
		origem: numero(r.origem),
		origem_nome: texto(r.origem_nome),
		destino: numero(r.destino),
		destino_nome: texto(r.destino_nome),
		centro_custo: numero(r.centro_custo),
		centro_custo_nome: texto(r.centro_custo_nome),
		historico: texto(r.historico),
		pedido: numero(r.pedido),
		producao: numero(r.producao),
		producao_codigo: '',
		producao_produto: 0,
		producao_descricao: '',
	};
}

/** Quantidade de movimentações, de itens e o valor total do filtro inteiro. */
async function totalizar(f, valor = { modo: VALORES.nenhum }) {
	const { where, repl } = montarFiltro(f);
	const [mov] = await consultar(`SELECT COUNT(*) movimentos ${DE()} ${where}`, repl);
	const v = valorUnitario(valor);
	const [itens] = await consultar(`SELECT COUNT(*) itens, SUM(pm.QUANTIDADE * ${FATOR} * ${v.sql}) valor
		FROM ${PRINCIPAL()}.prod_movint pm ${JOIN_UNIDADE()} ${v.join}
		WHERE pm.CODIGO IN (SELECT r.CODIGO ${DE()} ${where})`, { ...repl, tabela: valor.tabela || 0 });
	return {
		movimentos: numero(mov.movimentos),
		itens: numero(itens.itens),
		valor: valor.modo === VALORES.nenhum ? null : arredondar(itens.valor),
	};
}

/**
 * Produto fabricado e código da produção de cada OP das linhas. À parte da consulta principal: a OP excluída continua
 * na movimentação só com o número, e a empresa sem o banco de produção não perde o relatório.
 */
async function comOrdemDeProducao(linhas) {
	const ops = [...new Set(linhas.map((l) => l.producao).filter((c) => c > 0))];
	if (!ops.length) return linhas;
	const mapa = new Map();
	try {
		const achadas = await consultar(`SELECT p.CODIGO codigo, TRIM(IFNULL(p.COD_PRODUCAO, '')) cod_producao, p.PRODUTO produto, TRIM(IFNULL(c.DESCRICAO, '')) descricao
			FROM ${PRODUCAO()}.producoes p LEFT JOIN ${PUBLICO()}.cad_prod c ON c.CODIGO = p.PRODUTO WHERE p.CODIGO IN (:ops)`, { ops });
		achadas.forEach((o) => mapa.set(numero(o.codigo), o));
	} catch (erro) {
		console.error('Relatório de transferências: ordens de produção não consultadas:', erro.message);
	}
	return linhas.map((l) => {
		const op = mapa.get(l.producao);
		return op ? { ...l, producao_codigo: texto(op.cod_producao), producao_produto: numero(op.produto), producao_descricao: texto(op.descricao) } : l;
	});
}

/** Movimentações do filtro na ordem do desktop; limit <= 0 traz todas. */
async function listar(f, { offset = 0, limit = -1 } = {}) {
	const { where, repl } = montarFiltro(f);
	const pagina = limit > 0 ? ` LIMIT ${Number(limit)} OFFSET ${Number(offset) || 0}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS} ${DE()} ${where} ORDER BY ${ORDEM}${pagina}`, repl);
	return comOrdemDeProducao(linhas.map(linha));
}

/**
 * Produtos das movimentações (mapa código -> itens na ordem do item), com o valor pedido. Sem valor, unitario e total
 * vêm nulos (o desktop mostrava só a quantidade quando o usuário não tinha a permissão do custo ou do preço).
 */
async function produtos(codigos, valor = { modo: VALORES.nenhum }) {
	const mapa = new Map(codigos.map((c) => [c, []]));
	if (!codigos.length) return mapa;
	const v = valorUnitario(valor);
	const linhas = await consultar(`SELECT pm.CODIGO codigo, pm.ITEM item, pm.PRODUTO produto, pm.QUANTIDADE quantidade, TRIM(IFNULL(pm.UNIDADE, '')) unidade,
			${FATOR} fator, ${v.sql} unitario, TRIM(IFNULL(p.DESCRICAO, '')) descricao, TRIM(IFNULL(p.NUM_ORIGINAL, '')) referencia,
			TRIM(IFNULL(p.NUM_FABRICANTE, '')) codigo_barras
		FROM ${PRINCIPAL()}.prod_movint pm
		LEFT JOIN ${PUBLICO()}.cad_prod p ON p.CODIGO = pm.PRODUTO
		${JOIN_UNIDADE()} ${v.join}
		WHERE pm.CODIGO IN (:codigos)
		ORDER BY pm.CODIGO, pm.ITEM, pm.ID`, { codigos, tabela: valor.tabela || 0 });
	const comValor = valor.modo !== VALORES.nenhum;
	for (const l of linhas) {
		const quantidadeBase = numero(l.quantidade) * (numero(l.fator) || 1);
		const lista = mapa.get(numero(l.codigo));
		if (!lista) continue;
		lista.push({
			item: numero(l.item),
			produto: numero(l.produto),
			descricao: l.descricao || `Produto ${l.produto}`,
			referencia: l.referencia,
			codigo_barras: l.codigo_barras,
			quantidade: numero(l.quantidade),
			unidade: l.unidade,
			fator: numero(l.fator) || 1,
			unitario: comValor ? arredondar(l.unitario, 7) : null,
			total: comValor ? arredondar(quantidadeBase * numero(l.unitario)) : null,
		});
	}
	return mapa;
}

/** Junta os produtos (e o total de cada movimentação) às linhas. */
async function comProdutos(linhas, valor) {
	const mapa = await produtos(linhas.map((l) => l.codigo), valor);
	return linhas.map((l) => {
		const itens = mapa.get(l.codigo) || [];
		const total = valor.modo === VALORES.nenhum ? null : arredondar(itens.reduce((s, i) => s + numero(i.total), 0));
		return { ...l, produtos: itens, total_itens: itens.length, total_valor: total };
	});
}

/**
 * Tabelas de preço ativas que o usuário pode usar: as ligadas ao vendedor (tabprecos_vendedor); o supervisor vê todas.
 * O desktop listava só as marcadas como padrão (PADRAO = 'S'), o que em muitas bases não deixa nenhuma.
 */
async function tabelasDePreco(usuario, supervisor) {
	const filtro = supervisor ? '' : ` AND t.CODIGO IN (SELECT tv.COD_TABELA FROM ${PUBLICO()}.tabprecos_vendedor tv WHERE tv.VENDEDOR = :usuario)`;
	const linhas = await consultar(`SELECT t.CODIGO codigo, TRIM(t.DESCRICAO) descricao FROM ${PUBLICO()}.tab_precos t
		WHERE t.CODIGO <> 0 AND t.ATIVO = 'S'${filtro} ORDER BY t.CODIGO DESC`, { usuario: numero(usuario) });
	return linhas.map((t) => ({ codigo: numero(t.codigo), descricao: texto(t.descricao) || `Tabela ${t.codigo}` }));
}

/** Setores das empresas liberadas (`condicao` = " AND s.FILIAL IN (...)" ou ""), com os inativos (movimentos antigos). */
async function setores(condicao = '') {
	const linhas = await consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial, IF(s.ATIVO = 'N', 'N', 'S') ativo
		FROM ${PRINCIPAL()}.setores s WHERE s.CODIGO <> 0${condicao} ORDER BY s.NOME`);
	return linhas.map((s) => ({ codigo: numero(s.codigo), nome: texto(s.nome) || `Setor ${s.codigo}`, filial: numero(s.filial), ativo: s.ativo }));
}

async function centrosDeCusto() {
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, IF(ATIVO = 'N', 'N', 'S') ativo
		FROM ${PRINCIPAL()}.centro_custo WHERE CODIGO <> 0 ORDER BY NOME`);
	return linhas.map((c) => ({ codigo: numero(c.codigo), nome: texto(c.nome) || `Centro de custo ${c.codigo}`, ativo: c.ativo }));
}

module.exports = { montarFiltro, totalizar, listar, produtos, comProdutos, tabelasDePreco, setores, centrosDeCusto, linha, TIPOS, SITUACOES, VALORES };
