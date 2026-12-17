const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidadesEstoque = require('./unidades');
const { consultarComIndiceDeData } = require('./indice_data_mvto');

/*
 * RELATÓRIO MOVIMENTAÇÃO DE PRODUTOS (desktop VENDAS/RELMOVIMENTACAO.pas, TRel_Movimentacao; menu Compras > Relatórios
 * Gerenciais > Movimentação de Produtos e o botão do Ajuste de valores). Só leitura.
 *
 * Três agrupamentos, como o desktop:
 *   nenhum      lista de movimentos (mvto_produtos) do período, com o produto em cada linha;
 *   analitico   por produto: saldo anterior, cada movimento com o saldo acumulado, os totais e o estoque atual;
 *   sintetico   uma linha por produto com as entradas e as saídas do período e o custo delas.
 *
 * Regras (decisões em docs/movimentacao_produtos/01_levantamento.md):
 *   - quantidades e custos de mvto_produtos estão na unidade base; a tela mostra na unidade padrão de saída (padrão
 *     do desktop), de entrada ou na base: quantidade ÷ fator e custo por unidade × fator;
 *   - saldo anterior = estoque atual dos setores do filtro (prod_setor) − movimentos de estoque a partir da data
 *     inicial, a mesma conta do Extrato de produtos e da Movimentação de estoque. O desktop somava os movimentos antes
 *     da data com os filtros da tela (tipo, situação, transação...), o que não dá o saldo do estoque;
 *   - movimento que não mexe no estoque (ENT_SAI X) ou cancelado aparece na lista mas não muda o saldo;
 *   - a nota fiscal (cad_nf) só é ligada ao faturamento (TIPO F e o produto de origem ORIGEM): transação e série
 *     restringem o relatório às notas.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 6) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;

const AGRUPAMENTOS = { nenhum: 'Não agrupar (lista de movimentos)', analitico: 'Analítico (por produto)', sintetico: 'Sintético (por produto)' };
const ORDENS = { descricao: 'Descrição do produto', codigo: 'Código do produto' };
const UNIDADES = { saida: 'Unidade padrão de saída', entrada: 'Unidade padrão de entrada', base: 'Unidade base (fator 1)' };
const SITUACOES = { normal: 'Normal', cancelada: 'Cancelada', todas: 'Todas' };
const ESTOQUE = { movimentou: 'Só o que movimentou estoque', nao_movimentou: 'Só o que não movimentou estoque', ambos: 'Ambos' };
const CUSTOS = { medio: 'Custo médio', ultimo: 'Último custo' };
const SITUACOES_LOTE = { ativo: 'Ativos', inativo: 'Inativos', todos: 'Todos' };

// Movimentos da lista do desktop (cmbMovimentos), com os tipos que faltavam nela (inventário, ajuste de empenho e perda)
const MOVIMENTOS = {
	faturamento: { texto: 'Faturamento', tipos: ['F', 'ORIGEM'] },
	acerto: { texto: 'Acerto', tipos: ['A'] },
	balanco: { texto: 'Balanço', tipos: ['B'] },
	inventario: { texto: 'Inventário (contábil)', tipos: ['I'] },
	expedicao: { texto: 'Expedição', tipos: ['E'] },
	producao_acabado: { texto: 'Produção (produto acabado)', tipos: ['P'] },
	producao_utilizado: { texto: 'Produção (produto utilizado)', tipos: ['PU'] },
	producao_perdido: { texto: 'Produção (produto perdido)', tipos: ['PP', 'PED'] },
	producao_substituido: { texto: 'Produção (produto substituído)', tipos: ['PSD'] },
	producao_substituto: { texto: 'Produção (produto substituto)', tipos: ['PST'] },
	requisicao: { texto: 'Requisição', tipos: ['Q', 'R'] },
	correcao: { texto: 'Correção (corretor de estoque)', tipos: ['C'] },
	transferencia: { texto: 'Transferência', tipos: ['T'] },
	ajuste_empenho: { texto: 'Ajuste de empenho', tipos: ['J'] },
	origem: { texto: 'Produto de origem', tipos: ['ORIGEM'] },
};

// Entrada ou saída do movimento: o que não mexeu no estoque (X) vale a direção da transação da nota
const DIRECAO = `IF(m.ENT_SAI = 'X', COALESCE(t.ENT_SAI, ''), m.ENT_SAI)`;
const MOVIMENTA = `(m.ENT_SAI IN ('E', 'S') AND m.CANCELADA = 'N')`;
const TEM_NOTA = `m.TIPO IN ('F', 'ORIGEM')`;

// Ligação do lote com o movimento (mesma de controllers/compra/movimentacao_estoque.js)
const LIGACAO_LOTES = `mls.CHAVE_MVTO = m.CHAVE_MVTO AND mls.ITEM = m.ITEM AND mls.TIPO = m.TIPO
	AND (mls.SETOR IS NULL OR mls.SETOR = 0 OR mls.SETOR = m.SETOR) AND (mls.ENT_SAI IS NULL OR mls.ENT_SAI = '' OR mls.ENT_SAI = m.ENT_SAI)`;

/** FROM do relatório; `dica` = dica de índice de mvto_produtos (ver consultarPeriodo). */
const DE = (dica = '') => `FROM ${PRINCIPAL()}.mvto_produtos m${dica}
	JOIN ${PRINCIPAL()}.setores s ON s.CODIGO = m.SETOR
	LEFT JOIN ${PUBLICO()}.cad_prod p ON p.CODIGO = m.PRODUTO
	LEFT JOIN ${PRINCIPAL()}.cad_nf n ON ${TEM_NOTA} AND n.CODIGO = m.CHAVE_MVTO
	LEFT JOIN ${PRINCIPAL()}.transacoes t ON t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL`;

/** Consulta do filtro inteiro pelo índice de data, exceto com filtro de um produto (o índice de PRODUTO é melhor). */
const consultarPeriodo = (f, montarSql, repl) => consultarComIndiceDeData(consultar, montarSql, repl, !f.produto);

const ORDEM_PRODUTO = { descricao: 'p.DESCRICAO, m.PRODUTO', codigo: 'm.PRODUTO' };

/** Filtros que só existem na nota fiscal (restringem o relatório ao faturamento). */
const temFiltroDeNota = (f) => !!(f.transacao || f.serie);
/** Filtro pelos lotes do movimento (número do lote/série ou situação do lote). */
const temFiltroDeLote = (f) => !!(f.lote || (f.lotes && f.situacao_lote !== 'todos'));

/** WHERE e valores dos filtros já validados pelo controller. */
function montarFiltro(f) {
	const where = ['m.DATA_MVTO BETWEEN :data_inicial AND :data_final', 'm.SETOR IN (:setores)', 'm.PRODUTO > 0', 'm.QUANTIDADE <> 0'];
	const repl = { data_inicial: f.data_inicial, data_final: f.data_final, setores: f.setores };
	const se = (condicao, valores = {}) => { where.push(condicao); Object.assign(repl, valores); };

	if (f.situacao === 'normal') se("m.CANCELADA = 'N'");
	if (f.situacao === 'cancelada') se("m.CANCELADA = 'S'");
	if (f.estoque === 'movimentou') se("m.ENT_SAI IN ('E', 'S')");
	if (f.estoque === 'nao_movimentou') se("m.ENT_SAI = 'X'");
	if (f.movimento) se('m.TIPO IN (:tipos)', { tipos: MOVIMENTOS[f.movimento].tipos });
	if (f.ent_sai) se(`${DIRECAO} = :ent_sai`, { ent_sai: f.ent_sai });
	if (f.produto) se('m.PRODUTO = :produto', { produto: f.produto });
	if (f.grupo) se('p.GRUPO = :grupo', { grupo: f.grupo });
	if (f.subgrupo) se('p.SUBGRUPO = :subgrupo', { subgrupo: f.subgrupo });
	if (f.marca) se('p.MARCA = :marca', { marca: f.marca });
	if (f.categoria) se('p.CATEGORIA = :categoria', { categoria: f.categoria });
	if (f.somente_lote) se("p.CONTR_LOTE_SERIE = 'S'");
	// Produtos do fornecedor: a relação do cadastro (for_prod, como o desktop) ou o último fornecedor
	if (f.fornecedor) {
		se(`(p.ULT_FORNECEDOR = :fornecedor OR m.PRODUTO IN (SELECT fp.PRODUTO FROM ${PRINCIPAL()}.for_prod fp WHERE fp.FORNECEDOR = :fornecedor))`, { fornecedor: f.fornecedor });
	}
	if (temFiltroDeNota(f)) se(`${TEM_NOTA} AND n.CODIGO IS NOT NULL`);
	if (f.transacao) se('n.FILIAL = :transacao_filial AND n.TRANSACAO = :transacao', { transacao: f.transacao.codigo, transacao_filial: f.transacao.filial });
	if (f.serie) se('n.SERIE = :serie', { serie: f.serie });
	if (temFiltroDeLote(f)) {
		const lote = [];
		if (f.lote) { lote.push('(TRIM(ls.LOTE) = :lote OR TRIM(ls.SERIE) = :lote)'); repl.lote = f.lote; }
		if (f.lotes && f.situacao_lote === 'ativo') lote.push("ls.ATIVO <> 'N'");
		if (f.lotes && f.situacao_lote === 'inativo') lote.push("ls.ATIVO = 'N'");
		se(`EXISTS (SELECT 1 FROM ${PRINCIPAL()}.mvto_lotes_series mls JOIN ${PUBLICO()}.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE
			WHERE ${LIGACAO_LOTES} AND ${lote.join(' AND ')})`);
	}
	return { where: where.join(' AND '), repl };
}

/** Produtos do filtro com a quantidade de movimentos, na ordem do relatório. */
async function listarProdutos(f) {
	const { where, repl } = montarFiltro(f);
	const linhas = await consultarPeriodo(f, (dica) => `SELECT m.PRODUTO produto, COUNT(*) movimentos
		${DE(dica)}
		WHERE ${where}
		GROUP BY m.PRODUTO, p.DESCRICAO
		ORDER BY ${ORDEM_PRODUTO[f.ordem]}`, repl);
	return linhas.map((l) => ({ produto: numero(l.produto), movimentos: numero(l.movimentos) }));
}

const CAMPOS_MOVIMENTO = `m.CODIGO codigo, m.CHAVE_MVTO chave, m.ITEM item, m.TIPO tipo, m.ENT_SAI ent_sai_mov, ${DIRECAO} ent_sai,
	m.CANCELADA cancelada, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data, TIME_FORMAT(m.HORA_MVTO, '%H:%i') hora,
	m.SETOR setor, TRIM(s.NOME) setor_nome, s.FILIAL filial, m.PRODUTO produto, m.QUANTIDADE quantidade,
	m.CUSTO_MEDIO custo_medio, m.ULT_CUSTO ult_custo, IFNULL(n.VEND1, 0) vendedor, TRIM(t.NOME) transacao_nome,
	IFNULL(m.LOTE_MONTAGEM_ID, 0) lote_montagem`;

const lerMovimento = (l) => ({
	...l, codigo: numero(l.codigo), chave: numero(l.chave), item: numero(l.item), setor: numero(l.setor), filial: numero(l.filial),
	setor_nome: l.setor_nome || `Setor ${l.setor}`, produto: numero(l.produto), quantidade: numero(l.quantidade),
	custo_medio: numero(l.custo_medio), ult_custo: numero(l.ult_custo), vendedor: numero(l.vendedor), transacao_nome: l.transacao_nome || '',
	lote_montagem: numero(l.lote_montagem),
});

/** Movimentos dos produtos (analítico), na ordem de data, hora e código. Quantidade e custos na unidade base. */
async function movimentosDosProdutos(f, produtos) {
	if (!produtos.length) return [];
	const { where, repl } = montarFiltro(f);
	const linhas = await consultar(`SELECT ${CAMPOS_MOVIMENTO}
		${DE()}
		WHERE ${where} AND m.PRODUTO IN (:pagina_produtos)
		ORDER BY m.PRODUTO, m.DATA_MVTO, m.HORA_MVTO, m.CODIGO`, { ...repl, pagina_produtos: produtos });
	return linhas.map(lerMovimento);
}

/** Uma página da lista de movimentos (sem agrupar), na ordem do produto, data, hora e código. */
async function paginaDeMovimentos(f, { offset, limit }) {
	const { where, repl } = montarFiltro(f);
	const pagina = limit > 0 ? ' LIMIT :limit OFFSET :offset' : '';
	const linhas = await consultarPeriodo(f, (dica) => `SELECT ${CAMPOS_MOVIMENTO}
		${DE(dica)}
		WHERE ${where}
		ORDER BY ${ORDEM_PRODUTO[f.ordem]}, m.DATA_MVTO, m.HORA_MVTO, m.CODIGO${pagina}`, { ...repl, limit, offset });
	return linhas.map(lerMovimento);
}

/** Entradas e saídas de cada produto (sintético), com o custo (médio ou último) gravado no movimento. Unidade base. */
async function totaisDosProdutos(f, produtos) {
	const mapa = new Map();
	if (!produtos.length) return mapa;
	const { where, repl } = montarFiltro(f);
	const custo = f.custo === 'ultimo' ? 'm.ULT_CUSTO' : 'm.CUSTO_MEDIO';
	const linhas = await consultar(`SELECT m.PRODUTO produto,
			SUM(IF(${DIRECAO} = 'E', m.QUANTIDADE, 0)) entradas, SUM(IF(${DIRECAO} = 'E', m.QUANTIDADE * ${custo}, 0)) custo_entradas,
			SUM(IF(${DIRECAO} = 'S', m.QUANTIDADE, 0)) saidas, SUM(IF(${DIRECAO} = 'S', m.QUANTIDADE * ${custo}, 0)) custo_saidas
		${DE()}
		WHERE ${where} AND m.PRODUTO IN (:pagina_produtos)
		GROUP BY m.PRODUTO`, { ...repl, pagina_produtos: produtos });
	for (const l of linhas) {
		mapa.set(numero(l.produto), {
			entradas: numero(l.entradas), custo_entradas: numero(l.custo_entradas), saidas: numero(l.saidas), custo_saidas: numero(l.custo_saidas),
		});
	}
	return mapa;
}

/** Totais gerais do filtro inteiro (entradas e saídas e o custo delas), na unidade base: só para o rodapé. */
async function totaisGerais(f) {
	const { where, repl } = montarFiltro(f);
	const custo = f.custo === 'ultimo' ? 'm.ULT_CUSTO' : 'm.CUSTO_MEDIO';
	const [l = {}] = await consultarPeriodo(f, (dica) => `SELECT COUNT(*) movimentos,
			SUM(IF(${DIRECAO} = 'E', m.QUANTIDADE * ${custo}, 0)) custo_entradas, SUM(IF(${DIRECAO} = 'S', m.QUANTIDADE * ${custo}, 0)) custo_saidas
		${DE(dica)}
		WHERE ${where}`, repl);
	return { movimentos: numero(l.movimentos), custo_entradas: arred(l.custo_entradas, 2), custo_saidas: arred(l.custo_saidas, 2) };
}

/**
 * Estoque atual dos setores do filtro (prod_setor, unidade base) e o saldo anterior = estoque atual − movimentos de
 * estoque a partir da data inicial. `fim_periodo` = saldo real no fim do período (todos os movimentos de estoque).
 */
async function saldos(f, produtos) {
	const mapa = new Map();
	if (!produtos.length) return mapa;
	const repl = { setores: f.setores, produtos, data_inicial: f.data_inicial, data_final: f.data_final };
	const [estoques, movimentos] = await Promise.all([
		consultar(`SELECT ps.PRODUTO produto, SUM(${unidadesEstoque.sql.saldoBase('ps', 'ups')}) estoque
			FROM ${PRINCIPAL()}.prod_setor ps
			LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
			WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores) AND ps.PRODUTO IN (:produtos)
			GROUP BY ps.PRODUTO`, repl),
		consultar(`SELECT m.PRODUTO produto,
				SUM(IF(m.DATA_MVTO <= :data_final, IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE, 0)) periodo,
				SUM(IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE) desde_inicio
			FROM ${PRINCIPAL()}.mvto_produtos m
			WHERE m.DATA_MVTO >= :data_inicial AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')
				AND m.SETOR IN (:setores) AND m.PRODUTO IN (:produtos)
			GROUP BY m.PRODUTO`, repl),
	]);
	const est = new Map(estoques.map((l) => [numero(l.produto), numero(l.estoque)]));
	const mov = new Map(movimentos.map((l) => [numero(l.produto), l]));
	for (const produto of produtos) {
		const atual = est.get(produto) || 0;
		const m = mov.get(produto) || {};
		const anterior = atual - numero(m.desde_inicio);
		mapa.set(produto, { atual: arred(atual), anterior: arred(anterior), fim_periodo: arred(anterior + numero(m.periodo)) });
	}
	return mapa;
}

/**
 * Responsável de cada movimento, como o desktop (BuscaResponsavel): vendedor da nota (F), usuário do acerto (A, em
 * ace_hist), do lote de montagem (P*, cad_lote; só quando o movimento é de montagem: a produção do PPCP usa a mesma
 * chave para a ordem), requerente da requisição/transferência (Q, R, T), responsável pela expedição (E) e pelo corretor
 * de estoque (C). Devolve código do movimento → nome (apelido do colaborador).
 */
async function responsaveis(movimentos) {
	const porTipo = (tipos, campo = 'chave') => [...new Set(movimentos.filter((m) => tipos.includes(m.tipo)).map((m) => m[campo]).filter((v) => v > 0))];
	const consultas = [
		['A', porTipo(['A'], 'item'), (ids) => `SELECT ITEM id, USUARIO usuario FROM ${PRINCIPAL()}.ace_hist WHERE TIPO = 'A' AND ITEM IN (:ids)`],
		['P', [...new Set(movimentos.map((m) => m.lote_montagem).filter((v) => v > 0))], () => `SELECT CODIGO id, USUARIO usuario FROM ${PRINCIPAL()}.cad_lote WHERE CODIGO IN (:ids)`],
		['M', porTipo(['Q', 'R', 'T']), () => `SELECT CODIGO id, REQUERENTE usuario FROM ${PRINCIPAL()}.movinterno WHERE CODIGO IN (:ids)`],
		['E', porTipo(['E']), () => `SELECT CODIGO id, RESPONSAVEL usuario FROM ${PRINCIPAL()}.expedicoes WHERE CODIGO IN (:ids)`],
		['C', porTipo(['C']), () => `SELECT CODIGO id, RESPONSAVEL usuario FROM ${PRINCIPAL()}.corretor_estoque WHERE CODIGO IN (:ids)`],
	];
	const usuarioDe = new Map();
	await Promise.all(consultas.map(async ([grupo, ids, sql]) => {
		if (!ids.length) return;
		const linhas = await consultar(sql(ids), { ids }).catch(() => []);
		for (const l of linhas) usuarioDe.set(`${grupo}:${numero(l.id)}`, numero(l.usuario));
	}));
	const grupoDo = (m) => {
		if (m.tipo === 'A') return usuarioDe.get(`A:${m.item}`);
		if (m.lote_montagem) return usuarioDe.get(`P:${m.lote_montagem}`);
		if (['Q', 'R', 'T'].includes(m.tipo)) return usuarioDe.get(`M:${m.chave}`);
		if (m.tipo === 'E') return usuarioDe.get(`E:${m.chave}`);
		if (m.tipo === 'C') return usuarioDe.get(`C:${m.chave}`);
		return m.vendedor;
	};
	const usuarios = new Map(movimentos.map((m) => [m.codigo, numero(grupoDo(m))]));
	const codigos = [...new Set([...usuarios.values()].filter((v) => v > 0))];
	const nomes = new Map();
	if (codigos.length) {
		const linhas = await consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) nome FROM ${PUBLICO()}.cad_vend WHERE CODIGO IN (:codigos)`, { codigos });
		for (const l of linhas) nomes.set(numero(l.codigo), l.nome || '');
	}
	return new Map([...usuarios].map(([mvto, usuario]) => [mvto, usuario ? nomes.get(usuario) || `Colaborador ${usuario}` : '']));
}

/* ------------------------------------------------------------------ montagem (sem banco) */

/**
 * Um movimento na unidade exibida. Custo (médio ou último, gravado no movimento) por unidade e total só com
 * `verCustos`, como as colunas "Custo médio | Qtde. | Total" do desktop. `nomes`: código do movimento → responsável.
 */
function linhaDoMovimento(m, ctx) {
	const { fator, custo, verCustos, tipos = {}, nomes, lotes } = ctx;
	const quantidade = arred(m.quantidade / fator);
	const movimenta = ['E', 'S'].includes(m.ent_sai_mov) && m.cancelada === 'N';
	const linha = {
		codigo: m.codigo, tipo: m.tipo, tipo_nome: tipos[m.tipo] || m.tipo, data: m.data, hora: m.hora, ent_sai: m.ent_sai || '',
		movimenta_estoque: movimenta, cancelada: m.cancelada === 'S', quantidade,
		entrada: m.ent_sai === 'E' ? quantidade : 0, saida: m.ent_sai === 'S' ? quantidade : 0,
		setor: m.setor, setor_nome: m.setor_nome, documento: m.documento || null, participante: m.participante || '',
		transacao: m.transacao_nome, responsavel: (nomes && nomes.get(m.codigo)) || '',
	};
	if (verCustos) {
		const unitario = (custo === 'ultimo' ? m.ult_custo : m.custo_medio) * fator;
		linha.custo_unitario = arred(unitario, 4);
		linha.custo_total = arred(unitario * quantidade, 2);
	}
	if (lotes) linha.lotes = (lotes.get(m.codigo) || []).map((l) => ({ ...l, quantidade: arred(l.quantidade / fator) }));
	return { linha, liquido: movimenta ? (m.ent_sai_mov === 'E' ? m.quantidade : -m.quantidade) : 0 };
}

/** Produto do analítico: saldo anterior, movimentos com o saldo acumulado e os totais (unidade exibida). */
function montarProdutoAnalitico(produto, movimentos, ctx) {
	const { fator, saldo, verCustos } = ctx;
	let acumulado = saldo.anterior;
	let entradas = 0; let saidas = 0; let custoEntradas = 0; let custoSaidas = 0;
	const linhas = movimentos.map((m) => {
		const { linha, liquido } = linhaDoMovimento(m, ctx);
		acumulado += liquido;
		entradas += linha.entrada;
		saidas += linha.saida;
		if (verCustos && linha.ent_sai === 'E') custoEntradas += linha.custo_total;
		if (verCustos && linha.ent_sai === 'S') custoSaidas += linha.custo_total;
		return { ...linha, saldo: arred(acumulado / fator) };
	});
	const totais = {
		movimentos: linhas.length, entradas: arred(entradas), saidas: arred(saidas), movimento: arred(entradas - saidas),
		saldo: arred(acumulado / fator), saldo_fim_periodo: arred(saldo.fim_periodo / fator), estoque_atual: arred(saldo.atual / fator),
	};
	if (verCustos) Object.assign(totais, { custo_entradas: arred(custoEntradas, 2), custo_saidas: arred(custoSaidas, 2) });
	return { ...produto, saldo_anterior: arred(saldo.anterior / fator), movimentos: linhas, totais };
}

/** Linha do sintético: entradas e saídas do período com o custo unitário médio e o total (unidade exibida). */
function montarLinhaSintetica(produto, ctx) {
	const { fator, totais = {}, verCustos } = ctx;
	const entradas = numero(totais.entradas);
	const saidas = numero(totais.saidas);
	const linha = { ...produto, entradas: arred(entradas / fator), saidas: arred(saidas / fator), saldo: arred((entradas - saidas) / fator) };
	if (verCustos) {
		Object.assign(linha, {
			custo_unitario_entradas: entradas > 0 ? arred((numero(totais.custo_entradas) / entradas) * fator, 4) : 0,
			custo_entradas: arred(totais.custo_entradas, 2),
			custo_unitario_saidas: saidas > 0 ? arred((numero(totais.custo_saidas) / saidas) * fator, 4) : 0,
			custo_saidas: arred(totais.custo_saidas, 2),
		});
	}
	return linha;
}

module.exports = {
	AGRUPAMENTOS, ORDENS, UNIDADES, SITUACOES, ESTOQUE, CUSTOS, SITUACOES_LOTE, MOVIMENTOS,
	montarFiltro, temFiltroDeNota, temFiltroDeLote, listarProdutos, movimentosDosProdutos, paginaDeMovimentos, totaisDosProdutos,
	totaisGerais, saldos, responsaveis, linhaDoMovimento, montarProdutoAnalitico, montarLinhaSintetica,
};
