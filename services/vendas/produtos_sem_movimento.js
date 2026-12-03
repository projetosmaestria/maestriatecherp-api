/*
 * Vendas > Relatórios gerenciais > Produtos sem movimentação (desktop _Shared/forms_relatorio/u_relProdutosSemMovimentacao.pas,
 * permissão 1044): contas feitas em memória sobre os números já somados no banco
 * (controllers/vendas/produtos_sem_movimento.js). Sem acesso ao banco aqui, para os testes
 * (test/vendas/produtos_sem_movimento.test.js).
 *
 * Decisões de 02/12/2026 (api/docs/estoque/produtos_sem_movimento.md), com as correções do desktop:
 *  - tudo na unidade base (mvto_produtos.QUANTIDADE já está nela; o desktop dividia pelo fator de cada nota);
 *  - giro = vendas × 100 ÷ (saldo anterior + compras), como no desktop; vendas e compras são as notas faturadas
 *    (transação do tipo V ou C); "outras saídas" do período é só informativa e não entra no giro (decisão 3b);
 *  - o produto entra quando o giro fica igual ou abaixo do mínimo (0 = nenhuma venda no período, decisão 9b);
 *  - sem base (saldo anterior + compras ≤ 0): giro 0 sem venda e 100 com venda (vendeu o que entrou por outro
 *    caminho, ex.: produção) — o desktop dava 0 e listava como parado um produto que vendeu.
 */

const numero = (v) => Number(v) || 0;
const arred = (v, casas = 6) => Math.round((numero(v) + Number.EPSILON) * 10 ** casas) / 10 ** casas;

const AGRUPAMENTOS = { nenhum: 'Sem agrupamento', marca: 'Marca', grupo: 'Grupo', subgrupo: 'Subgrupo' };
const SITUACOES_ESTOQUE = { todas: 'Todas', positivo: 'Positivo', zerado: 'Zerado', negativo: 'Negativo' };
const SITUACOES_CADASTRO = { ativos: 'Ativos', inativos: 'Inativos', todos: 'Todos' };

const CHAVE_GRUPO = {
	marca: { chave: (l) => l.marca, nome: (l) => (l.marca ? l.marca_nome || `Marca ${l.marca}` : 'Sem marca') },
	grupo: { chave: (l) => l.grupo, nome: (l) => (l.grupo ? l.grupo_nome || `Grupo ${l.grupo}` : 'Sem grupo') },
	// O código do subgrupo só vale dentro do grupo
	subgrupo: {
		chave: (l) => (l.subgrupo ? `${l.grupo}:${l.subgrupo}` : 0),
		nome: (l) => (l.subgrupo ? [l.grupo_nome, l.subgrupo_nome || `Subgrupo ${l.subgrupo}`].filter(Boolean).join(' › ') : 'Sem subgrupo'),
	},
};

/** % de giro no período (duas casas). */
function giro({ anterior, compras, vendas }) {
	const base = numero(anterior) + numero(compras);
	const v = numero(vendas);
	if (base <= 0) return v > 0 ? 100 : 0;
	return arred((v * 100) / base, 2);
}

/** Estoque bate com a situação escolhida (todas | positivo | zerado | negativo). */
function situacaoEstoque(estoque, filtro) {
	const e = arred(estoque);
	if (filtro === 'positivo') return e > 0;
	if (filtro === 'negativo') return e < 0;
	if (filtro === 'zerado') return e === 0;
	return true;
}

/** Dias entre a última venda e a data final do período (null quando nunca vendeu). */
function diasSemVenda(ultimaVenda, dataFinal) {
	if (!ultimaVenda || !dataFinal) return null;
	const d = Math.round((Date.parse(`${dataFinal}T00:00:00Z`) - Date.parse(`${ultimaVenda}T00:00:00Z`)) / 86400000);
	return Number.isFinite(d) ? Math.max(d, 0) : null;
}

/** Data inicial = data final − dias (o dia final conta: 30 dias até 30/06 começam em 01/06). */
function dataInicialPorDias(dataFinal, dias) {
	const t = Date.parse(`${dataFinal}T00:00:00Z`) - (Math.max(numero(dias), 1) - 1) * 86400000;
	return new Date(t).toISOString().slice(0, 10);
}

/**
 * Números de um produto: saldo anterior, compras, vendas, outras saídas, estoque, giro, dias sem venda e valor parado.
 * mov: { anterior, compras, vendas, outras_saidas, ult_compra, ult_venda } (unidade base); custoMedio por unidade base.
 */
function numerosDoProduto(mov, estoque, custoMedio, dataFinal) {
	const m = mov || {};
	const anterior = arred(m.anterior);
	const compras = arred(m.compras);
	const vendas = arred(m.vendas);
	const est = arred(estoque);
	return {
		anterior,
		compras,
		vendas,
		outras_saidas: arred(m.outras_saidas),
		estoque: est,
		giro: giro({ anterior, compras, vendas }),
		ult_compra: m.ult_compra || '',
		ult_venda: m.ult_venda || '',
		dias_sem_venda: diasSemVenda(m.ult_venda, dataFinal),
		// Estoque negativo não "para" dinheiro
		valor_parado: arred(Math.max(est, 0) * numero(custoMedio), 2),
	};
}

/** O produto entra no relatório: giro até o mínimo e estoque na situação escolhida. */
function entra(linha, { giro_minimo, estoque }) {
	return numero(linha.giro) <= numero(giro_minimo) && situacaoEstoque(linha.estoque, estoque);
}

/** Campos de agrupamento da linha (agrupamento = chave, agrupamento_nome e agrupamento_ordem). */
function grupoDa(l, agrupar) {
	const g = CHAVE_GRUPO[agrupar];
	if (!g) return { agrupamento: '', agrupamento_nome: '', agrupamento_ordem: '' };
	const chave = g.chave(l);
	const nome = g.nome(l);
	// "Sem ..." sempre no fim
	return { agrupamento: String(chave || 0), agrupamento_nome: nome, agrupamento_ordem: `${chave ? '0' : '1'}${nome.toLocaleLowerCase('pt-BR')}` };
}

/** Total geral: quantidade de produtos, estoque e valor parado. */
function totais(linhas) {
	return linhas.reduce((t, l) => ({
		produtos: t.produtos + 1,
		estoque: arred(t.estoque + numero(l.estoque)),
		valor_parado: arred(t.valor_parado + numero(l.valor_parado), 2),
	}), { produtos: 0, estoque: 0, valor_parado: 0 });
}

/** Subtotais por grupo (agrupamento => { nome, produtos, estoque, valor_parado }). */
function totaisPorGrupo(linhas) {
	const grupos = {};
	for (const l of linhas) {
		if (!l.agrupamento) continue;
		const g = grupos[l.agrupamento] || (grupos[l.agrupamento] = { nome: l.agrupamento_nome, produtos: 0, estoque: 0, valor_parado: 0 });
		g.produtos += 1;
		g.estoque = arred(g.estoque + numero(l.estoque));
		g.valor_parado = arred(g.valor_parado + numero(l.valor_parado), 2);
	}
	return grupos;
}

module.exports = {
	arred, giro, situacaoEstoque, diasSemVenda, dataInicialPorDias, numerosDoProduto, entra, grupoDa, totais, totaisPorGrupo,
	AGRUPAMENTOS, SITUACOES_ESTOQUE, SITUACOES_CADASTRO,
};
