const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidadesEstoque = require('./unidades');
const pedidosVenda = require('./pedidos_venda');

/*
 * RELATÓRIO EXTRATO DE PRODUTOS (desktop _Shared/forms_relatorio/u_relExtratoProdutos.pas, TFRM_RelExtratoProdutos;
 * relatórios relatorioExtratoProdutos.fr3 e relatorioMapaMovimentoProdutos.fr3). Só leitura.
 *
 * Dois modos, como as "Opções de relatório" do desktop:
 *   extrato  por setor e produto: saldo anterior, cada movimento do período (mvto_produtos) com o saldo acumulado,
 *            os totais do produto, o estoque atual do setor e, se pedido, os pedidos de venda a entregar;
 *   mapa     uma linha por setor e produto: estoque anterior, entradas, saídas, saldo, estoque atual, custos das
 *            compras do período, última entrada, preço médio de venda e preço da tabela padrão.
 *
 * Regras (decisões em docs/extrato_produtos/01_levantamento.md):
 *   - quantidades e valores de mvto_produtos estão na unidade base; a tela mostra na unidade padrão de entrada
 *     (padrão do desktop), de saída ou na base: quantidade ÷ fator e valor por unidade × fator;
 *   - saldo anterior = estoque atual do setor (prod_setor) − movimentos de estoque a partir da data inicial, a mesma
 *     conta da Movimentação de estoque (o histórico antigo não está todo em mvto_produtos). O desktop gravava a
 *     tabela produto_saldoant a partir do último balanço e aplicava nela os filtros da tela;
 *   - movimento que não mexe no estoque (ENT_SAI X) ou cancelado aparece na lista mas não muda o saldo;
 *   - nota fiscal (cad_nf) só é ligada ao movimento de faturamento (TIPO F): os filtros de transação, série,
 *     vendedor, cliente e fornecedor restringem o extrato às notas.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const arred = (v, casas = 6) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const chave = (setor, produto) => `${numero(setor)}:${numero(produto)}`;

const MODOS = { extrato: 'Extrato de produtos', mapa: 'Mapa do movimento de estoque' };
const UNIDADES = { entrada: 'Unidade padrão de entrada', saida: 'Unidade padrão de saída', base: 'Unidade base (fator 1)' };
const SITUACOES = { normal: 'Normal', cancelada: 'Cancelada', todas: 'Todas' };
const ESTOQUE = { movimentou: 'Só o que movimentou estoque', nao_movimentou: 'Só o que não movimentou estoque', ambos: 'Ambos' };
const CUSTOS = { medio: 'Custo médio', ultimo: 'Último custo' };
const AGRUPAMENTOS = { nenhum: 'Nenhum', grupo: 'Grupo', subgrupo: 'Subgrupo' };

// Entrada ou saída do movimento: o que não mexeu no estoque (X) vale a direção da transação da nota
const DIRECAO = `IF(m.ENT_SAI = 'X', COALESCE(t.ENT_SAI, ''), m.ENT_SAI)`;
const MOVIMENTA = `(m.ENT_SAI IN ('E', 'S') AND m.CANCELADA = 'N')`;

const DE = () => `FROM ${PRINCIPAL()}.mvto_produtos m
	JOIN ${PRINCIPAL()}.setores s ON s.CODIGO = m.SETOR
	LEFT JOIN ${PUBLICO()}.cad_prod p ON p.CODIGO = m.PRODUTO
	LEFT JOIN ${PRINCIPAL()}.cad_nf n ON m.TIPO = 'F' AND n.CODIGO = m.CHAVE_MVTO
	LEFT JOIN ${PRINCIPAL()}.transacoes t ON t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL`;

const ORDEM_GRUPO = { nenhum: '', grupo: 'p.GRUPO, ', subgrupo: 'p.GRUPO, p.SUBGRUPO, ' };

/** Filtros que só existem na nota fiscal (restringem o relatório ao faturamento). */
const temFiltroDeNota = (f) => !!(f.transacao || f.serie || f.vendedor || f.cliente || f.fornecedor);

/** WHERE e valores dos filtros já validados pelo controller. */
function montarFiltro(f) {
	const where = ['m.DATA_MVTO BETWEEN :data_inicial AND :data_final', 'm.SETOR IN (:setores)', 'm.PRODUTO > 0', 'm.QUANTIDADE <> 0'];
	const repl = { data_inicial: f.data_inicial, data_final: f.data_final, setores: f.setores };
	const se = (condicao, valores) => { where.push(condicao); Object.assign(repl, valores); };

	if (f.situacao === 'normal') where.push("m.CANCELADA = 'N'");
	if (f.situacao === 'cancelada') where.push("m.CANCELADA = 'S'");
	if (f.estoque === 'movimentou') where.push("m.ENT_SAI IN ('E', 'S')");
	if (f.estoque === 'nao_movimentou') where.push("m.ENT_SAI = 'X'");
	if (f.tipo) se('m.TIPO = :tipo', { tipo: f.tipo });
	if (f.ent_sai) se(`${DIRECAO} = :ent_sai`, { ent_sai: f.ent_sai });
	if (f.produto) se('m.PRODUTO = :produto', { produto: f.produto });
	if (f.grupo) se('p.GRUPO = :grupo', { grupo: f.grupo });
	if (f.subgrupo) se('p.SUBGRUPO = :subgrupo', { subgrupo: f.subgrupo });
	if (f.marca) se('p.MARCA = :marca', { marca: f.marca });
	if (f.cfop) se("REPLACE(m.CFOP, '.', '') = :cfop", { cfop: f.cfop });
	if (temFiltroDeNota(f)) where.push("m.TIPO = 'F'", 'n.CODIGO IS NOT NULL');
	if (f.transacao) se('n.FILIAL = :transacao_filial AND n.TRANSACAO = :transacao', { transacao: f.transacao.codigo, transacao_filial: f.transacao.filial });
	if (f.serie) se('n.SERIE = :serie', { serie: f.serie });
	if (f.vendedor) se('n.VEND1 = :vendedor', { vendedor: f.vendedor });
	if (f.cliente) se("n.CLI_FOR = 'C' AND n.CODIGO_CLI_FOR = :cliente", { cliente: f.cliente });
	if (f.fornecedor) se("n.CLI_FOR = 'F' AND n.CODIGO_CLI_FOR = :fornecedor", { fornecedor: f.fornecedor });
	return { where: where.join(' AND '), repl };
}

/**
 * Setores e produtos do filtro (um bloco por setor e produto), na ordem do relatório: empresa, setor, agrupamento
 * (grupo/subgrupo) e código do produto; o mapa ordena pela descrição dentro do agrupamento.
 */
async function listarBlocos(f) {
	const { where, repl } = montarFiltro(f);
	const ordemProduto = f.modo === 'mapa' ? 'p.DESCRICAO, m.PRODUTO' : 'm.PRODUTO';
	const linhas = await consultar(`SELECT s.FILIAL filial, m.SETOR setor, TRIM(s.NOME) setor_nome, m.PRODUTO produto,
			IFNULL(p.GRUPO, 0) grupo, IFNULL(p.SUBGRUPO, 0) subgrupo, COUNT(*) movimentos
		${DE()}
		WHERE ${where}
		GROUP BY s.FILIAL, m.SETOR, s.NOME, m.PRODUTO, p.GRUPO, p.SUBGRUPO, p.DESCRICAO
		ORDER BY s.FILIAL, m.SETOR, ${ORDEM_GRUPO[f.agrupar] || ''}${ordemProduto}`, repl);
	return linhas.map((l) => ({
		filial: numero(l.filial), setor: numero(l.setor), setor_nome: l.setor_nome || `Setor ${l.setor}`, produto: numero(l.produto),
		grupo: numero(l.grupo), subgrupo: numero(l.subgrupo), movimentos: numero(l.movimentos),
	}));
}

/** Restrição da consulta aos blocos da página (setores × produtos; o que não é bloco sai depois, em `daPagina`). */
function restricaoDaPagina(blocos) {
	return {
		sql: ' AND m.SETOR IN (:pagina_setores) AND m.PRODUTO IN (:pagina_produtos)',
		repl: { pagina_setores: [...new Set(blocos.map((b) => b.setor))], pagina_produtos: [...new Set(blocos.map((b) => b.produto))] },
	};
}
const daPagina = (blocos) => {
	const chaves = new Set(blocos.map((b) => chave(b.setor, b.produto)));
	return (l) => chaves.has(chave(l.setor, l.produto));
};

/** Movimentos dos blocos, na ordem de data, hora e código. Quantidade e valores na unidade base. */
async function movimentosDosBlocos(f, blocos) {
	if (!blocos.length) return [];
	const { where, repl } = montarFiltro(f);
	const pagina = restricaoDaPagina(blocos);
	const linhas = await consultar(`SELECT m.CODIGO codigo, m.CHAVE_MVTO chave, m.ITEM item, m.TIPO tipo, m.ENT_SAI ent_sai_mov, ${DIRECAO} ent_sai,
			m.CANCELADA cancelada, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data, TIME_FORMAT(m.HORA_MVTO, '%H:%i') hora,
			m.SETOR setor, m.PRODUTO produto, m.QUANTIDADE quantidade, m.CUSTO_MEDIO custo_medio, m.ULT_CUSTO ult_custo,
			m.VALOR_UNITARIO valor_unitario, TRIM(m.CFOP) cfop, IFNULL(n.PEDIDO, 0) pedido, TRIM(t.NOME) transacao_nome
		${DE()}
		WHERE ${where}${pagina.sql}
		ORDER BY m.SETOR, m.PRODUTO, m.DATA_MVTO, m.HORA_MVTO, m.CODIGO`, { ...repl, ...pagina.repl });
	return linhas.filter(daPagina(blocos)).map((l) => ({
		...l, codigo: numero(l.codigo), chave: numero(l.chave), item: numero(l.item), setor: numero(l.setor), produto: numero(l.produto),
		quantidade: numero(l.quantidade), custo_medio: numero(l.custo_medio), ult_custo: numero(l.ult_custo),
		valor_unitario: numero(l.valor_unitario), pedido: numero(l.pedido), transacao_nome: l.transacao_nome || '',
	}));
}

/**
 * Totais por bloco para o mapa (unidade base): entradas e saídas listadas, o líquido do que mexeu no estoque e as
 * compras do período (faturamento de entrada) com o custo médio e o último custo gravados no movimento.
 */
async function totaisDosBlocos(f, blocos) {
	if (!blocos.length) return new Map();
	const { where, repl } = montarFiltro(f);
	const pagina = restricaoDaPagina(blocos);
	const compra = `m.TIPO = 'F' AND ${DIRECAO} = 'E' AND m.CANCELADA = 'N'`;
	const linhas = await consultar(`SELECT m.SETOR setor, m.PRODUTO produto,
			SUM(IF(${DIRECAO} = 'E', m.QUANTIDADE, 0)) entradas, SUM(IF(${DIRECAO} = 'S', m.QUANTIDADE, 0)) saidas,
			SUM(IF(${MOVIMENTA}, IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE, 0)) liquido,
			SUM(IF(${compra}, m.QUANTIDADE, 0)) compra_quantidade,
			SUM(IF(${compra}, m.QUANTIDADE * m.CUSTO_MEDIO, 0)) compra_custo_medio,
			SUM(IF(${compra}, m.QUANTIDADE * m.ULT_CUSTO, 0)) compra_ult_custo
		${DE()}
		WHERE ${where}${pagina.sql}
		GROUP BY m.SETOR, m.PRODUTO`, { ...repl, ...pagina.repl });
	return new Map(linhas.filter(daPagina(blocos)).map((l) => [chave(l.setor, l.produto), l]));
}

/** Vendas listadas de cada bloco por pedido (faturamento de saída), para o preço médio de venda do mapa. */
async function vendasDosBlocos(f, blocos) {
	if (!blocos.length) return [];
	const { where, repl } = montarFiltro(f);
	const pagina = restricaoDaPagina(blocos);
	const linhas = await consultar(`SELECT m.SETOR setor, m.PRODUTO produto, IFNULL(n.PEDIDO, 0) pedido,
			SUM(m.QUANTIDADE) quantidade, SUM(m.QUANTIDADE * m.VALOR_UNITARIO) valor
		${DE()}
		WHERE ${where}${pagina.sql} AND m.TIPO = 'F' AND ${DIRECAO} = 'S' AND m.CANCELADA = 'N'
		GROUP BY m.SETOR, m.PRODUTO, n.PEDIDO`, { ...repl, ...pagina.repl });
	return linhas.filter(daPagina(blocos)).map((l) => ({ setor: numero(l.setor), produto: numero(l.produto), pedido: numero(l.pedido), quantidade: numero(l.quantidade), valor: numero(l.valor) }));
}

/**
 * Estoque atual do setor (prod_setor, na unidade base) e o saldo anterior = estoque atual − movimentos de estoque a
 * partir da data inicial. `periodo` = líquido de todos os movimentos de estoque do período (saldo real no fim dele).
 */
async function saldos(f, blocos) {
	const mapa = new Map();
	if (!blocos.length) return mapa;
	const repl = { setores: [...new Set(blocos.map((b) => b.setor))], produtos: [...new Set(blocos.map((b) => b.produto))], data_inicial: f.data_inicial, data_final: f.data_final };
	const [estoques, movimentos] = await Promise.all([
		consultar(`SELECT ps.SETOR setor, ps.PRODUTO produto, SUM(${unidadesEstoque.sql.saldoBase('ps', 'ups')}) estoque
			FROM ${PRINCIPAL()}.prod_setor ps
			LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
			WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores) AND ps.PRODUTO IN (:produtos)
			GROUP BY ps.SETOR, ps.PRODUTO`, repl),
		consultar(`SELECT m.SETOR setor, m.PRODUTO produto,
				SUM(IF(m.DATA_MVTO <= :data_final, IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE, 0)) periodo,
				SUM(IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE) desde_inicio
			FROM ${PRINCIPAL()}.mvto_produtos m
			WHERE m.DATA_MVTO >= :data_inicial AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')
				AND m.SETOR IN (:setores) AND m.PRODUTO IN (:produtos)
			GROUP BY m.SETOR, m.PRODUTO`, repl),
	]);
	const est = new Map(estoques.map((l) => [chave(l.setor, l.produto), numero(l.estoque)]));
	const mov = new Map(movimentos.map((l) => [chave(l.setor, l.produto), l]));
	for (const b of blocos) {
		const k = chave(b.setor, b.produto);
		const atual = est.get(k) || 0;
		const m = mov.get(k) || {};
		const anterior = atual - numero(m.desde_inicio);
		mapa.set(k, { atual: arred(atual), anterior: arred(anterior), fim_periodo: arred(anterior + numero(m.periodo)) });
	}
	return mapa;
}

/**
 * "Financeiro real": valor unitário médio (unidade base) das notas que geraram financeiro (transação GERA_FINANCEIRO)
 * de cada pedido, produto e direção. Serve para o faturamento cujo valor real está em outra nota do mesmo pedido
 * (ex.: venda para entrega futura ou simples faturamento). Chave pedido:produto:direção.
 */
async function valoresReais(pares) {
	const mapa = new Map();
	const validos = pares.filter((p) => p.pedido > 0);
	if (!validos.length) return mapa;
	const linhas = await consultar(`SELECT n.PEDIDO pedido, m.PRODUTO produto, ${DIRECAO} ent_sai, SUM(m.QUANTIDADE) quantidade, SUM(m.QUANTIDADE * m.VALOR_UNITARIO) valor
		FROM ${PRINCIPAL()}.mvto_produtos m
		JOIN ${PRINCIPAL()}.cad_nf n ON n.CODIGO = m.CHAVE_MVTO
		JOIN ${PRINCIPAL()}.transacoes t ON t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL
		WHERE m.TIPO = 'F' AND n.PEDIDO IN (:pedidos) AND m.PRODUTO IN (:produtos) AND n.CANCELADA <> 'S' AND m.CANCELADA = 'N'
			AND t.GERA_FINANCEIRO = 'S'
		GROUP BY n.PEDIDO, m.PRODUTO, ${DIRECAO}`, {
		pedidos: [...new Set(validos.map((p) => p.pedido))], produtos: [...new Set(validos.map((p) => p.produto))],
	});
	for (const l of linhas) {
		if (numero(l.quantidade) > 0 && numero(l.valor) > 0) mapa.set(`${numero(l.pedido)}:${numero(l.produto)}:${l.ent_sai}`, numero(l.valor) / numero(l.quantidade));
	}
	return mapa;
}

/**
 * Pedidos de venda a entregar de cada bloco (regra única de services/estoque/pedidos_venda.js, a mesma do estoque real),
 * com o vendedor e o cliente do filtro. Quantidade a entregar na unidade base. Parte dos pedidos em aberto (poucos):
 * pelo índice de PRODUTO a consulta lia todos os itens já vendidos (8 s numa base real; STRAIGHT_JOIN, 0,7 s).
 */
async function pedidosAEntregar(f, blocos) {
	const mapa = new Map();
	if (!blocos.length) return mapa;
	const repl = { setores: [...new Set(blocos.map((b) => b.setor))], produtos: [...new Set(blocos.map((b) => b.produto))] };
	let extra = '';
	if (f.vendedor) { extra += ' AND CO.VENDEDOR = :vendedor'; repl.vendedor = f.vendedor; }
	if (f.cliente) { extra += ' AND CO.CLIENTE = :cliente'; repl.cliente = f.cliente; }
	const linhas = await consultar(`SELECT CO.SETOR setor, PO.PRODUTO produto, CO.CODIGO pedido, DATE_FORMAT(CO.DATA_CADASTRO, '%Y-%m-%d') data,
			CO.CLIENTE cliente, COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) cliente_nome, CO.VENDEDOR vendedor,
			SUM(${pedidosVenda.quantidadeAEntregar('PO')} * ${pedidosVenda.sinal('CO')}) quantidade
		FROM ${PRINCIPAL()}.cad_orca CO
		STRAIGHT_JOIN ${PRINCIPAL()}.pro_orca PO ON PO.ORCAMENTO = CO.CODIGO
		${pedidosVenda.joinEmpresa(PRINCIPAL())}
		LEFT JOIN ${PUBLICO()}.cad_clie c ON c.CODIGO = CO.CLIENTE
		WHERE ${pedidosVenda.condicaoItemAberto()} AND CO.SETOR IN (:setores) AND PO.PRODUTO IN (:produtos)${extra}
		GROUP BY CO.SETOR, PO.PRODUTO, CO.CODIGO, CO.DATA_CADASTRO, CO.CLIENTE, c.APELIDO, c.NOME, CO.VENDEDOR
		HAVING quantidade <> 0
		ORDER BY CO.DATA_CADASTRO, CO.CODIGO`, repl);
	const blocosValidos = daPagina(blocos);
	for (const l of linhas) {
		if (!blocosValidos(l)) continue;
		const k = chave(l.setor, l.produto);
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push({ pedido: numero(l.pedido), data: l.data, cliente: numero(l.cliente), cliente_nome: l.cliente_nome || '', vendedor: numero(l.vendedor), quantidade: numero(l.quantidade) });
	}
	return mapa;
}

/** Última compra (faturamento de entrada) de cada produto até a data final, nos setores do filtro. */
async function ultimasEntradas(f, produtos) {
	const mapa = new Map();
	if (!produtos.length) return mapa;
	// Data + código do movimento numa chave só (MySQL 5.6 não tem função de janela); a leitura sai depois pela chave
	// primária: juntar a subconsulta agrupada com mvto_produtos levava dezenas de segundos. Com muitos produtos o índice
	// de PRODUTO lê o histórico inteiro de cada um (13 s para 200 produtos numa base real); sem ele, o de TIPO/ENT_SAI
	// percorre só as compras (1 s)
	const indice = produtos.length > 20 ? ' IGNORE INDEX (PRODUTO)' : '';
	const ultimas = await consultar(`SELECT MAX(CONCAT(DATE_FORMAT(m.DATA_MVTO, '%Y%m%d'), LPAD(m.CODIGO, 12, '0'))) ultima
		FROM ${PRINCIPAL()}.mvto_produtos m${indice}
		WHERE m.PRODUTO IN (:produtos) AND m.SETOR IN (:setores) AND m.TIPO = 'F' AND m.ENT_SAI = 'E' AND m.CANCELADA = 'N'
			AND m.DATA_MVTO <= :data_final
		GROUP BY m.PRODUTO`, { produtos, setores: f.setores, data_final: f.data_final });
	const codigos = ultimas.map((u) => parseInt(String(u.ultima || '').slice(8), 10)).filter((c) => c > 0);
	if (!codigos.length) return mapa;
	const linhas = await consultar(`SELECT m.PRODUTO produto, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data, m.ULT_CUSTO ult_custo
		FROM ${PRINCIPAL()}.mvto_produtos m WHERE m.CODIGO IN (:codigos)`, { codigos });
	for (const l of linhas) mapa.set(numero(l.produto), { data: l.data, ult_custo: numero(l.ult_custo) });
	return mapa;
}

/** Preço de venda na tabela padrão ativa (tab_precos PADRAO = S), por unidade base. */
async function precosTabelaPadrao(produtos) {
	const mapa = new Map();
	if (!produtos.length) return mapa;
	const linhas = await consultar(`SELECT pt.PRODUTO produto, MAX(pt.PRECO) preco
		FROM ${PUBLICO()}.prod_tabprecos pt
		JOIN ${PUBLICO()}.tab_precos tp ON tp.CODIGO = pt.TABELA AND tp.ATIVO = 'S' AND tp.PADRAO = 'S'
		WHERE pt.PRODUTO IN (:produtos)
		GROUP BY pt.PRODUTO`, { produtos }).catch(() => []);
	for (const l of linhas) mapa.set(numero(l.produto), numero(l.preco));
	return mapa;
}

/** Nomes de grupo, subgrupo e marca e os custos atuais do cadastro (cad_prod) de cada produto. */
async function complementosDoCadastro(produtos) {
	const mapa = new Map();
	if (!produtos.length) return mapa;
	const linhas = await consultar(`SELECT p.CODIGO produto, TRIM(g.NOME) grupo_nome, TRIM(sg.DESCRICAO) subgrupo_nome, TRIM(ma.DESCRICAO) marca_nome,
			p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo
		FROM ${PUBLICO()}.cad_prod p
		LEFT JOIN ${PUBLICO()}.cad_pgru g ON g.CODIGO = p.GRUPO
		LEFT JOIN ${PUBLICO()}.subgrupos sg ON sg.CODIGO = p.SUBGRUPO AND sg.COD_GRUPO = p.GRUPO
		LEFT JOIN ${PUBLICO()}.cad_pmar ma ON ma.CODIGO = p.MARCA
		WHERE p.CODIGO IN (:produtos)`, { produtos });
	for (const l of linhas) {
		mapa.set(numero(l.produto), {
			grupo_nome: l.grupo_nome || '', subgrupo_nome: l.subgrupo_nome || '', marca_nome: l.marca_nome || '',
			custo_medio: numero(l.custo_medio), ult_custo: numero(l.ult_custo),
		});
	}
	return mapa;
}

/* ------------------------------------------------------------------ montagem (sem banco) */

/**
 * Um movimento do extrato na unidade exibida. `saldo` é o saldo acumulado depois dele (só o que mexeu no estoque).
 * Valores por unidade exibida: entrada = custo (médio ou último) gravado; saída de faturamento = valor unitário
 * (ou o do financeiro real); `ver_custos` decide se o custo da entrada vai junto.
 */
function linhaDoMovimento(m, ctx) {
	const { fator, custo, verCustos, reais, tipos = {} } = ctx;
	const quantidade = arred(m.quantidade / fator);
	const movimenta = ['E', 'S'].includes(m.ent_sai_mov) && m.cancelada === 'N';
	const linha = {
		codigo: m.codigo, tipo: m.tipo, tipo_nome: tipos[m.tipo] || m.tipo, data: m.data, hora: m.hora, ent_sai: m.ent_sai || '', movimenta_estoque: movimenta,
		cancelada: m.cancelada === 'S', entrada: m.ent_sai === 'E' ? quantidade : 0, saida: m.ent_sai === 'S' ? quantidade : 0,
		sem_direcao: !['E', 'S'].includes(m.ent_sai) ? quantidade : 0,
		documento: m.documento || null, participante: m.participante || '', transacao: m.transacao_nome, cfop: m.cfop || '', pedido: m.pedido,
	};
	if (m.ent_sai === 'E' && verCustos) {
		const unitario = (custo === 'ultimo' ? m.ult_custo : m.custo_medio) * fator;
		linha.valor_unitario = arred(unitario, 4);
		linha.valor_total = arred(unitario * quantidade, 2);
	}
	if (m.ent_sai === 'S' && m.tipo === 'F') {
		const real = reais ? reais.get(`${m.pedido}:${m.produto}:S`) : undefined;
		const unitario = (real !== undefined ? real : m.valor_unitario) * fator;
		linha.valor_unitario = arred(unitario, 4);
		linha.valor_total = arred(unitario * quantidade, 2);
		linha.financeiro_real = real !== undefined;
	}
	return { linha, liquido: movimenta ? (m.ent_sai_mov === 'E' ? m.quantidade : -m.quantidade) : 0 };
}

/**
 * Bloco do extrato (setor e produto): saldo anterior, movimentos com o saldo acumulado, totais e os pedidos a
 * entregar (que baixam o saldo projetado, como no desktop). Tudo na unidade exibida.
 */
function montarBlocoExtrato(bloco, movimentos, ctx) {
	const { fator, saldo, pedidos = [] } = ctx;
	let acumulado = saldo.anterior;
	let entradas = 0; let saidas = 0;
	const linhas = movimentos.map((m) => {
		const { linha, liquido } = linhaDoMovimento(m, ctx);
		acumulado += liquido;
		entradas += linha.entrada;
		saidas += linha.saida;
		return { ...linha, saldo: arred(acumulado / fator) };
	});
	let projetado = acumulado;
	const pedidosLinhas = pedidos.map((p) => {
		projetado -= p.quantidade;
		return { ...p, quantidade: arred(p.quantidade / fator), saldo: arred(projetado / fator) };
	});
	return {
		...bloco,
		saldo_anterior: arred(saldo.anterior / fator),
		movimentos: linhas,
		pedidos: pedidosLinhas,
		totais: {
			movimentos: linhas.length, entradas: arred(entradas), saidas: arred(saidas), saldo: arred(acumulado / fator),
			saldo_fim_periodo: arred(saldo.fim_periodo / fator), estoque_atual: arred(saldo.atual / fator),
			pedidos: arred(pedidosLinhas.reduce((s, p) => s + p.quantidade, 0)), saldo_projetado: arred(projetado / fator),
		},
	};
}

/** Linha do mapa (setor e produto) na unidade exibida. Custos só com `verCustos`. */
function montarLinhaMapa(bloco, ctx) {
	const { fator, saldo, totais = {}, vendas = [], reais, ultima, precoTabela, verCustos } = ctx;
	const venda = vendas.reduce((s, v) => {
		const real = reais && v.pedido > 0 ? reais.get(`${v.pedido}:${v.produto}:S`) : undefined;
		return { quantidade: s.quantidade + v.quantidade, valor: s.valor + (real !== undefined ? real * v.quantidade : v.valor), real: s.real || real !== undefined };
	}, { quantidade: 0, valor: 0, real: false });
	const compraQtd = numero(totais.compra_quantidade);
	const linha = {
		...bloco,
		saldo_anterior: arred(saldo.anterior / fator),
		entradas: arred(numero(totais.entradas) / fator),
		saidas: arred(numero(totais.saidas) / fator),
		saldo: arred((saldo.anterior + numero(totais.liquido)) / fator),
		estoque_atual: arred(saldo.atual / fator),
		ultima_entrada: ultima ? ultima.data : null,
		preco_medio_venda: venda.quantidade > 0 ? arred((venda.valor / venda.quantidade) * fator, 4) : 0,
		financeiro_real: venda.real,
		preco_tabela: arred(numero(precoTabela) * fator, 4),
	};
	if (verCustos) {
		linha.custo_medio_compras = compraQtd > 0 ? arred((numero(totais.compra_custo_medio) / compraQtd) * fator, 4) : 0;
		linha.ultimo_custo = ultima ? arred(ultima.ult_custo * fator, 4) : 0;
	}
	return linha;
}

module.exports = {
	MODOS, UNIDADES, SITUACOES, ESTOQUE, CUSTOS, AGRUPAMENTOS,
	montarFiltro, temFiltroDeNota, listarBlocos, movimentosDosBlocos, totaisDosBlocos, vendasDosBlocos, saldos, valoresReais,
	pedidosAEntregar, ultimasEntradas, precosTabelaPadrao, complementosDoCadastro,
	linhaDoMovimento, montarBlocoExtrato, montarLinhaMapa, chave,
};
