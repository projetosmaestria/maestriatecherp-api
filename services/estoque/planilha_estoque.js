/*
 * Compras > Estoque > Relatórios > Planilha do estoque geral (desktop VENDAS/RelEstoqueGeral.pas, permissão 061):
 * contas feitas em memória sobre os números já somados no banco (controllers/compra/planilha_estoque.js). Sem acesso ao
 * banco aqui, para os testes (test/compra/planilha_estoque.test.js).
 *
 * Decisões de 05/12/2026 (api/docs/estoque/planilha_estoque_geral.md), com as correções do desktop:
 *  - quantidades guardadas na unidade base e exibidas na unidade escolhida (base, padrão de entrada ou de saída) em
 *    TODAS as colunas (o desktop convertia só o estoque e deixava os movimentos na base);
 *  - preço e custos unitários na unidade exibida (valor da unidade base × fator da unidade); os totais valorizados são
 *    valor da unidade base × quantidade na unidade base, então não mudam com a unidade escolhida;
 *  - vendas do período: venda líquida = total − descontos (notas de saída somam, de entrada/devolução subtraem, como o
 *    desktop); custo = último custo gravado no movimento × quantidade; LBC = lucro bruto sobre o custo (markup, como o
 *    desktop) e LBV = lucro bruto sobre a venda (o desktop mostrava a venda líquida no lugar do lucro).
 */

const numero = (v) => Number(v) || 0;
const arred = (v, casas = 6) => Math.round((numero(v) + Number.EPSILON) * 10 ** casas) / 10 ** casas;

const AGRUPAMENTOS = {
	nenhum: 'Sem agrupamento (um produto por linha)',
	setor: 'Setor',
	grupo: 'Grupo',
	subgrupo: 'Subgrupo',
	marca: 'Marca',
	categoria: 'Categoria',
	fornecedor: 'Fornecedor (último)',
	ncm: 'NCM',
};
const SITUACOES_ESTOQUE = { todas: 'Todas', positivo: 'Positivo', negativo: 'Negativo', zerado: 'Zerado' };
const TIPOS_ESTOQUE = { atual: 'Estoque atual', real: 'Estoque real', inventario: 'Estoque inventariado' };
const SITUACOES_CADASTRO = { todos: 'Todos', ativos: 'Ativos', inativos: 'Inativos' };
const UNIDADES = { saida: 'Padrão de saída', entrada: 'Padrão de entrada', base: 'Unidade base (fator 1)' };

// Quantidades da linha (todas guardadas na unidade base e convertidas pela unidade exibida)
const QUANTIDADES = [
	'estoque_atual', 'estoque_geral', 'estoque_real', 'estoque_inventario', 'a_receber', 'pedidos_venda', 'geral_menos_vendas',
	'saldo_mais_compras', 'estoque_min', 'saldo_anterior', 'entradas', 'saidas', 'saldo_periodo', 'venda_quantidade',
];

/*
 * Movimentos do período por tipo (relatório 056 do desktop, "Movimentação de produtos por tipo de movimento",
 * VENDAS/RelSaidasEntradasProd.pas): entradas − saídas de cada tipo de mvto_produtos.TIPO. O desktop mostrava só seis
 * tipos e somava todos no saldo acumulado, então a linha não fechava; aqui transferência, corretor e os demais têm coluna
 * e saldo anterior + soma dos tipos = saldo no fim do período. Requisição inclui o 'Q' (tipo gravado pelas requisições
 * desde o desktop atual), que o 056 deixava de fora (só contava o 'R', requerimento), e produção inclui o 'PED' (consumo
 * da ordem de produção).
 */
const MOVIMENTOS_POR_TIPO = {
	mov_faturamento: { rotulo: 'Faturamento', tipos: ['F'] },
	mov_acerto: { rotulo: 'Acertos', tipos: ['A'] },
	mov_producao: { rotulo: 'Produção', tipos: ['P', 'PU', 'PP', 'PSD', 'PST', 'PED'] },
	mov_requisicao: { rotulo: 'Requisições', tipos: ['Q', 'R'] },
	mov_balanco: { rotulo: 'Balanço', tipos: ['B'] },
	mov_expedicao: { rotulo: 'Expedição', tipos: ['E'] },
	mov_transferencia: { rotulo: 'Transferências', tipos: ['T'] },
	mov_corretor: { rotulo: 'Corretor de estoque', tipos: ['C'] },
	mov_inventario: { rotulo: 'Inventário (contábil)', tipos: ['I'] },
	mov_outros: { rotulo: 'Outros tipos', tipos: null }, // os que não estão acima (ex.: ajuste de empenho)
};
QUANTIDADES.push(...Object.keys(MOVIMENTOS_POR_TIPO));
// Valores somados no total e nos grupos
const SOMAS = [
	...QUANTIDADES.filter((q) => q !== 'estoque_min'), 'peso_estoque',
	'valor_preco', 'valor_ultimo_custo', 'valor_custo_medio', 'valor_custo_medio_real',
	'venda_total', 'venda_descontos', 'venda_liquida', 'venda_custo', 'lucro_bruto',
];
// Campos de custo (só com 009.11)
const CUSTOS = ['custo_medio', 'ult_custo', 'valor_ultimo_custo', 'valor_custo_medio', 'valor_custo_medio_real', 'venda_custo', 'lucro_bruto', 'lbc_perc', 'lbv_perc'];

/** Situação de um saldo: positivo, negativo ou zerado (abaixo de 0,0000001 é zero). */
function situacao(valor) {
	const v = arred(valor, 7);
	if (v > 0) return 'positivo';
	if (v < 0) return 'negativo';
	return 'zerado';
}

/**
 * Unidade exibida do produto: { sigla, fator } (fator = quantas unidades base cabem nela). Sem a unidade padrão
 * pedida, a base (o desktop tirava do relatório o produto sem unidade padrão de entrada).
 */
function unidadeExibida(p, escolha) {
	const base = { sigla: String(p.unidade_base || '').trim(), fator: 1 };
	const u = escolha === 'entrada' ? p.unidade_entrada : escolha === 'saida' ? p.unidade_saida : null;
	if (!u || !(numero(u.fator) > 0)) return base;
	return { sigla: String(u.sigla || '').trim() || base.sigla, fator: numero(u.fator) };
}

/**
 * Lucro das vendas do período. venda_total e venda_descontos já com sinal (devolução subtrai); custo = último custo
 * gravado × quantidade. LBC % = (venda líquida ÷ custo − 1) × 100; LBV % = lucro ÷ venda líquida × 100.
 */
function lucroDasVendas({ venda_total = 0, venda_descontos = 0, venda_custo = 0 } = {}) {
	const liquida = arred(numero(venda_total) - numero(venda_descontos), 2);
	const custo = arred(venda_custo, 2);
	const lucro = arred(liquida - custo, 2);
	return {
		venda_liquida: liquida,
		lucro_bruto: lucro,
		// Margens só com venda e custo positivos (período só com devoluções não tem margem)
		lbc_perc: custo > 0 && liquida > 0 ? arred((liquida / custo - 1) * 100, 3) : null,
		lbv_perc: liquida > 0 ? arred((lucro / liquida) * 100, 3) : null,
	};
}

/**
 * Números do produto, convertidos para a unidade exibida.
 * q: quantidades na unidade base (estoque_atual, estoque_geral, estoque_real, estoque_inventario, a_receber,
 *    pedidos_venda, saldo_anterior, entradas, saidas, venda_quantidade); v: valores das vendas (venda_total,
 *    venda_descontos, venda_custo); p: cadastro (preco, custo_medio, ult_custo, peso, estoque_min, unidades).
 */
function numerosDoProduto(p, q, v, unidade = 'saida') {
	const u = unidadeExibida(p, unidade);
	const geralMenosVendas = numero(q.estoque_geral) - numero(q.pedidos_venda);
	const base = {
		estoque_atual: numero(q.estoque_atual),
		estoque_geral: numero(q.estoque_geral),
		estoque_real: numero(q.estoque_real),
		estoque_inventario: numero(q.estoque_inventario),
		a_receber: numero(q.a_receber),
		pedidos_venda: numero(q.pedidos_venda),
		geral_menos_vendas: geralMenosVendas,
		saldo_mais_compras: geralMenosVendas + numero(q.a_receber),
		estoque_min: numero(p.estoque_min),
		saldo_anterior: numero(q.saldo_anterior),
		entradas: numero(q.entradas),
		saidas: numero(q.saidas),
		saldo_periodo: numero(q.saldo_anterior) + numero(q.entradas) - numero(q.saidas),
		venda_quantidade: numero(q.venda_quantidade),
	};
	for (const k of Object.keys(MOVIMENTOS_POR_TIPO)) base[k] = numero(q[k]);
	const linha = { unidade: u.sigla, fator_unidade: u.fator };
	for (const [k, valor] of Object.entries(base)) linha[k] = arred(valor / u.fator, 7);

	const preco = numero(p.preco);
	const custoMedio = numero(p.custo_medio);
	const ultCusto = numero(p.ult_custo);
	Object.assign(linha, {
		preco: arred(preco * u.fator, 7),
		custo_medio: arred(custoMedio * u.fator, 7),
		ult_custo: arred(ultCusto * u.fator, 7),
		peso_unitario: arred(numero(p.peso) * u.fator, 7),
		peso_estoque: arred(numero(p.peso) * base.estoque_atual, 4),
		valor_preco: arred(preco * base.estoque_atual, 2),
		valor_ultimo_custo: arred(ultCusto * base.estoque_atual, 2),
		valor_custo_medio: arred(custoMedio * base.estoque_atual, 2),
		valor_custo_medio_real: arred(custoMedio * base.estoque_real, 2),
		venda_total: arred(v.venda_total, 2),
		venda_descontos: arred(v.venda_descontos, 2),
		venda_custo: arred(v.venda_custo, 2),
		...lucroDasVendas(v),
	});
	linha.situacao_atual = situacao(linha.estoque_atual);
	linha.situacao_real = situacao(linha.estoque_real);
	linha.situacao_inventario = situacao(linha.estoque_inventario);
	return linha;
}

/** O produto entra no filtro de situação do estoque (pelo tipo escolhido: atual, real ou inventariado)? */
function entraNaSituacao(linha, { estoque = 'todas', tipo_estoque = 'atual' } = {}) {
	if (!estoque || estoque === 'todas') return true;
	const campo = { atual: 'situacao_atual', real: 'situacao_real', inventario: 'situacao_inventario' }[tipo_estoque] || 'situacao_atual';
	return linha[campo] === estoque;
}

// Chave e nome do grupo de cada agrupamento (o de setor é montado pelo controller, setor a setor)
const CHAVE_GRUPO = {
	grupo: { chave: (l) => l.grupo, nome: (l) => (l.grupo ? l.grupo_nome || `Grupo ${l.grupo}` : 'Sem grupo') },
	// O código do subgrupo só vale dentro do grupo
	subgrupo: {
		chave: (l) => (l.subgrupo ? `${l.grupo}:${l.subgrupo}` : 0),
		nome: (l) => (l.subgrupo ? `${l.grupo_nome || `Grupo ${l.grupo}`} › ${l.subgrupo_nome || `Subgrupo ${l.subgrupo}`}` : 'Sem subgrupo'),
	},
	marca: { chave: (l) => l.marca, nome: (l) => (l.marca ? l.marca_nome || `Marca ${l.marca}` : 'Sem marca') },
	categoria: { chave: (l) => l.categoria, nome: (l) => (l.categoria ? l.categoria_nome || `Categoria ${l.categoria}` : 'Sem categoria') },
	fornecedor: { chave: (l) => l.ult_fornecedor, nome: (l) => (l.ult_fornecedor ? l.ult_fornecedor_nome || `Fornecedor ${l.ult_fornecedor}` : 'Sem fornecedor') },
	ncm: { chave: (l) => l.class_fiscal, nome: (l) => (l.class_fiscal ? [l.ncm, l.ncm_descricao].filter(Boolean).join(' - ') || `NCM ${l.class_fiscal}` : 'Sem NCM') },
};

/** Chave do grupo da linha ('' sem agrupamento; '0' = "Sem ..."). */
function chaveDoGrupo(l, agrupar) {
	const g = CHAVE_GRUPO[agrupar];
	return g ? String(g.chave(l) || 0) : '';
}

/** Soma os campos de SOMAS das linhas (as quantidades já estão na unidade de cada produto, como no desktop). */
function somar(linhas) {
	const t = { produtos: 0 };
	for (const k of SOMAS) t[k] = 0;
	for (const l of linhas) {
		t.produtos += 1;
		for (const k of SOMAS) t[k] += numero(l[k]);
	}
	for (const k of SOMAS) t[k] = arred(t[k], k.startsWith('valor_') || k.startsWith('venda_') || k === 'lucro_bruto' ? 2 : 7);
	Object.assign(t, lucroDasVendas(t));
	t.positivos = linhas.filter((l) => l.situacao_atual === 'positivo').length;
	t.negativos = linhas.filter((l) => l.situacao_atual === 'negativo').length;
	t.zerados = linhas.filter((l) => l.situacao_atual === 'zerado').length;
	return t;
}

/**
 * Resumo agrupado: uma linha por grupo com as somas dos produtos dele (chave, nome, produtos, ...). "Sem ..." no fim.
 */
function resumoPorGrupo(linhas, agrupar) {
	const g = CHAVE_GRUPO[agrupar];
	if (!g) return [];
	const mapa = new Map();
	for (const l of linhas) {
		const chave = String(g.chave(l) || 0);
		if (!mapa.has(chave)) mapa.set(chave, { chave, nome: g.nome(l), linhas: [] });
		mapa.get(chave).linhas.push(l);
	}
	return [...mapa.values()].map(({ chave, nome, linhas: doGrupo }) => ({ chave, nome, ...somar(doGrupo) }));
}

/** Tira os custos da linha (sem 009.11). */
function semCustos(l) {
	const copia = { ...l };
	for (const k of CUSTOS) if (k in copia) copia[k] = null;
	return copia;
}

module.exports = {
	arred, situacao, unidadeExibida, lucroDasVendas, numerosDoProduto, entraNaSituacao, chaveDoGrupo, somar, resumoPorGrupo, semCustos,
	AGRUPAMENTOS, SITUACOES_ESTOQUE, TIPOS_ESTOQUE, SITUACOES_CADASTRO, UNIDADES, QUANTIDADES, SOMAS, CUSTOS, MOVIMENTOS_POR_TIPO,
};
