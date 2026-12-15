const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidades = require('./unidades');

/*
 * ESTOQUE COMPARATIVO ENTRE SETORES (desktop _Shared/forms_relatorio/uRelEstoqueComparativoSetores.pas +
 * relatorioEstoqueComparativoSetores.fr3).
 *
 * O que o setor de DESTINO tirou do estoque no período (saídas por faturamento e transferência) e quanto o setor de
 * ORIGEM consegue repor: para cada produto, estoque atual, pedidos de venda e estoque real dos dois setores e o saldo a
 * transferir = o menor entre as saídas do destino e o estoque real da origem (nunca negativo).
 *
 * Diferenças de propósito (docs/comparativo_setores/01_levantamento.md):
 *   - só leitura: o desktop gravava a apuração em principal.produto_saldoant (FILIAL 99, por usuário e "lote") para o fr3;
 *   - quantidades na unidade base (ou no padrão de saída, à escolha) em todas as colunas; o desktop misturava a unidade
 *     do movimento (saídas), o padrão de saída (estoque atual) e a unidade base (pedidos);
 *   - estoque dos setores escolhidos mesmo que não componham o estoque atual (o desktop mostrava zero nesses setores);
 *   - movimentos cancelados ficam de fora e "já transferido" só conta transferências efetuadas.
 *
 * `estoqueReal` é a rotina da Movimentação de estoque (controllers/compra/movimentacao_estoque.js): mesma fórmula de
 * Parâmetros (FORMULA_ESTOQUE_REAL) usada na transferência entre setores.
 */

const PRINCIPAL = bancoEmpresa.banco('principal');
const PUBLICO = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 6) => unidades.arredondar(v, casas);

// cmbSituEstoque do desktop: situação do estoque atual do setor de ORIGEM
const SITUACOES_ESTOQUE = { todas: 'Todas', negativo: 'Negativo', positivo: 'Positivo', zerado: 'Zerado' };
const UNIDADES = { base: 'Unidade base (fator 1)', saida: 'Padrão de saída' };
// Tipos de saída do destino considerados (mvto_produtos.TIPO): faturamento e transferência, como o desktop
const TIPOS_SAIDA = ['F', 'T'];
const LOTE_PRODUTOS = 1000;

let estoqueRealModulo = null;
const estoqueReal = () => {
	if (!estoqueRealModulo) estoqueRealModulo = require('../../controllers/compra/movimentacao_estoque').estoqueReal;
	return estoqueRealModulo;
};

const emLotes = (itens, tamanho = LOTE_PRODUTOS) => {
	const lotes = [];
	for (let i = 0; i < itens.length; i += tamanho) lotes.push(itens.slice(i, i + tamanho));
	return lotes;
};

/**
 * Saídas do setor de destino no período, por produto, na unidade base (mvto_produtos.QUANTIDADE já é base).
 * FORCE INDEX (DATA_MVTO): sem ele o MySQL varre o índice de PRODUTO inteiro para evitar a ordenação do GROUP BY
 * (ou junta TIPO/CANCELADA, pouco seletivos); 22 meses numa base de 1,5 milhão de movimentos: de mais de 2 min para 2 s.
 * Base sem o índice (erro 1176): repete sem a dica.
 */
async function saidasDoDestino(f) {
	const sql = (dica) => `SELECT m.PRODUTO produto, SUM(m.QUANTIDADE) quantidade
		FROM ${PRINCIPAL}.mvto_produtos m${dica}
		WHERE m.SETOR = :destino AND m.DATA_MVTO BETWEEN :data_inicial AND :data_final
			AND m.TIPO IN (:tipos) AND m.ENT_SAI = 'S' AND m.CANCELADA = 'N'
		GROUP BY m.PRODUTO
		HAVING SUM(m.QUANTIDADE) > 0`;
	const params = { destino: f.destino, data_inicial: f.data_inicial, data_final: f.data_final, tipos: TIPOS_SAIDA };
	let linhas;
	try {
		linhas = await consultar(sql(' FORCE INDEX (DATA_MVTO)'), params);
	} catch (erro) {
		if (!erro || !erro.original || erro.original.errno !== 1176) throw erro;
		linhas = await consultar(sql(''), params);
	}
	return new Map(linhas.map((l) => [numero(l.produto), numero(l.quantidade)]));
}

/** Quantidade já transferida da origem para o destino no período (transferências efetuadas), por produto, na unidade base. */
async function transferidoNoPeriodo(f) {
	const linhas = await consultar(`SELECT pm.PRODUTO produto, SUM(pm.QUANTIDADE) quantidade
		FROM ${PRINCIPAL}.movinterno mi
		JOIN ${PRINCIPAL}.prod_movint pm ON pm.CODIGO = mi.CODIGO
		WHERE mi.TIPO_MOV = 'T' AND mi.SITUACAO = 'E' AND mi.ORIGEM = :origem AND mi.DESTINO = :destino
			AND mi.DATA_EFETUACAO BETWEEN :data_inicial AND :data_final
		GROUP BY pm.PRODUTO`, { origem: f.origem, destino: f.destino, data_inicial: f.data_inicial, data_final: f.data_final });
	return new Map(linhas.map((l) => [numero(l.produto), numero(l.quantidade)]));
}

/** Cadastro dos produtos: descrição, identificação, ativo, sigla da unidade base e o padrão de saída (sigla e fator). */
async function cadastro(codigos) {
	const mapa = new Map();
	for (const lote of emLotes(codigos)) {
		const linhas = await consultar(`SELECT p.CODIGO produto, TRIM(p.DESCRICAO) descricao, TRIM(p.NUM_ORIGINAL) identificacao_1,
				p.ATIVO ativo, ${unidades.sql.siglaBase('p.CODIGO')} unidade_base,
				(SELECT TRIM(us.SIGLA) FROM ${PUBLICO}.unid_prod us WHERE us.PRODUTO = p.CODIGO AND us.PADR_SAI = 'S' ORDER BY us.ITEM LIMIT 1) unidade_saida,
				(SELECT us.FATOR_QTDE FROM ${PUBLICO}.unid_prod us WHERE us.PRODUTO = p.CODIGO AND us.PADR_SAI = 'S' ORDER BY us.ITEM LIMIT 1) fator_saida
			FROM ${PUBLICO}.cad_prod p WHERE p.CODIGO IN (:codigos)`, { codigos: lote });
		for (const l of linhas) mapa.set(numero(l.produto), l);
	}
	return mapa;
}

/**
 * Estoque atual, pedidos de venda e estoque real dos produtos do setor (unidade base), do setor inteiro: com a lista
 * de produtos o MySQL parte do índice de PRODUTO dos itens de pedido (centenas de milhares de linhas numa base grande,
 * mais de 40 s) em vez dos poucos pedidos aprovados do setor (cerca de 1 s). Só as partes da fórmula e os pedidos de
 * venda (coluna "Pedidos") são calculados.
 */
async function posicaoNoSetor(setor, formula) {
	const { calcularPosicao } = estoqueReal();
	const pos = await calcularPosicao({ setores: [setor], produto: null, produtos: [] }, formula, { somenteFormula: true, extras: ['venda'] });
	return new Map([...pos].map(([codigo, p]) => [numero(codigo), p]));
}

const zerado = { estoque_atual: 0, estoque_real: 0, componentes: {} };
const resumoPosicao = (p = zerado, converter) => ({
	atual: converter(p.estoque_atual),
	pedidos: converter(numero(p.componentes && p.componentes.venda)),
	real: converter(p.estoque_real),
});

/** Saldo a transferir na unidade base: o que o destino tirou, limitado ao estoque real da origem; nunca negativo. */
function saldoATransferir(saidas, realOrigem) {
	return Math.max(0, Math.min(numero(saidas), numero(realOrigem)));
}

/** Situação do estoque atual da origem (arredondado, para resíduo de ponto flutuante não virar saldo). */
function situacao(valor) {
	const v = arred(valor, 7);
	if (v > 0) return 'positivo';
	if (v < 0) return 'negativo';
	return 'zerado';
}

/** Uma linha do relatório. Quantidades convertidas para a unidade escolhida (padrão de saída: ÷ fator da unidade). */
function montarLinha({ produto, cad = {}, saidas, transferido, destino, origem, naOrigem, unidade }) {
	const fator = unidade === 'saida' ? (numero(cad.fator_saida) || 1) : 1;
	const sigla = (unidade === 'saida' ? cad.unidade_saida : cad.unidade_base) || cad.unidade_base || cad.unidade_saida || 'UND';
	const converter = (v) => arred(numero(v) / fator);
	const realOrigem = origem ? origem.estoque_real : 0;
	return {
		produto,
		identificacao_1: cad.identificacao_1 || '',
		descricao: cad.descricao || `Produto ${produto} (sem cadastro)`,
		ativo: cad.ativo !== 'N',
		unidade: String(sigla).trim(),
		fator,
		saidas: converter(saidas),
		transferido: converter(transferido),
		destino: resumoPosicao(destino, converter),
		origem: { ...resumoPosicao(origem, converter), cadastrado: naOrigem },
		a_transferir: converter(saldoATransferir(saidas, realOrigem)),
		situacao_origem: situacao(origem ? origem.estoque_atual : 0),
	};
}

const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Filtros aplicados depois do cálculo: situação do estoque da origem, saldo a transferir zero e busca. */
function filtrar(linhas, f) {
	const busca = normalizar(f.texto);
	return linhas.filter((l) => {
		if (f.situacao !== 'todas' && l.situacao_origem !== f.situacao) return false;
		if (!f.exibir_zero && !(l.a_transferir > 0)) return false;
		if (busca && ![l.produto, l.identificacao_1, l.descricao].some((v) => normalizar(v).includes(busca))) return false;
		return true;
	});
}

/** Ordem do fr3: descrição do produto (e código, para empatar). */
const ordenar = (linhas) => linhas.sort((a, b) => a.descricao.localeCompare(b.descricao, 'pt-BR') || a.produto - b.produto);

/**
 * Relatório inteiro dos filtros (sem paginação): `f` já validado e com origem/destino liberados ao usuário.
 * Devolve as linhas em ordem de descrição e o total de produtos com saída no destino antes dos filtros.
 */
async function apurar(f) {
	const [saidas, transferidos] = await Promise.all([saidasDoDestino(f), transferidoNoPeriodo(f)]);
	// Sem "incluir já transferidos": produtos que já foram da origem para o destino no período ficam de fora (desktop)
	const codigos = [...saidas.keys()].filter((c) => f.incluir_transferidos || !transferidos.has(c));
	if (!codigos.length) return { linhas: [], com_saida: saidas.size };

	const formula = await estoqueReal().lerFormula();
	const [cad, posDestino, posOrigem] = await Promise.all([
		cadastro(codigos), posicaoNoSetor(f.destino, formula), posicaoNoSetor(f.origem, formula),
	]);
	const linhas = codigos.map((produto) => montarLinha({
		produto, cad: cad.get(produto), saidas: saidas.get(produto), transferido: transferidos.get(produto) || 0,
		// no_setor: o produto tem linha em prod_setor na origem (sem ela o desktop nem listava o produto)
		destino: posDestino.get(produto), origem: posOrigem.get(produto), naOrigem: !!(posOrigem.get(produto) || {}).no_setor, unidade: f.unidade,
	}));
	return { linhas: ordenar(filtrar(linhas, f)), com_saida: saidas.size };
}

/** Totais do filtro (contagens: as quantidades estão em unidades diferentes de produto para produto). */
function totais(linhas) {
	return {
		produtos: linhas.length,
		com_saldo: linhas.filter((l) => l.a_transferir > 0).length,
		sem_cadastro_origem: linhas.filter((l) => !l.origem.cadastrado).length,
		ja_transferidos: linhas.filter((l) => l.transferido > 0).length,
	};
}

module.exports = {
	SITUACOES_ESTOQUE, UNIDADES, TIPOS_SAIDA,
	apurar, totais, montarLinha, filtrar, ordenar, saldoATransferir, situacao,
	saidasDoDestino, transferidoNoPeriodo,
};
