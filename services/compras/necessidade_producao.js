const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidades = require('../estoque/unidades');

/*
 * NECESSIDADE DE COMPRA PARA PRODUÇÃO (desktop _Shared/u_necessidadecompra.pas, TFRM_NecessidadeCompraProducao).
 *
 * Dados os produtos a produzir e as quantidades, explode a engenharia (publico.com_prod) em todos os níveis e diz o que
 * produzir de cada subproduto (item com composição) e o que comprar de cada matéria-prima (item sem composição),
 * descontando, se pedido, o estoque real do setor. Só leitura.
 *
 * A conta é a de um MRP simples, por nível:
 *   - cada componente recebe (quantidade + perda) × o que o pai ainda precisa produzir, somado entre todos os pais;
 *   - o estoque real (só a parte positiva) abate a necessidade de cada componente uma única vez;
 *   - o que sobra de um subproduto é produzido e explode para os componentes dele; o de uma matéria-prima é comprado;
 *   - a quantidade pedida dos produtos da lista é produzida inteira (não abate o estoque do próprio produto);
 *   - um componente só é calculado depois de todos os pais (ordem topológica), para somar toda a necessidade antes de
 *     abater o estoque.
 *
 * Diferenças do desktop (decididas no levantamento, docs/necessidade_producao/01_levantamento.md):
 *   - o desktop multiplicava a quantidade de cada nível pela quantidade do produto da lista (ignorando a do pai), não
 *     somava o componente repetido (multiplicava de novo) e só levava para a cotação os componentes do 2º nível;
 *   - a perda da engenharia (com_prod.PERDA, a "quantidade total" do cadastro do produto) entra na necessidade;
 *   - ciclos na engenharia (produto que se compõe dele mesmo, direta ou indiretamente) são ignorados com aviso.
 *
 *   await carregarComposicao([produtos])  → { composicao: Map(produto => [{ subproduto, quantidade, perda }]), excedeu }
 *   explodir({ entradas, composicao, estoque, descontar }) → { produtos, itens, ciclos } (função pura, testada à parte)
 *   await cadastro([produtos])            → Map(produto => { descricao, identificacao_1, ativo, ult_custo, custo_medio, unidade, compra })
 */

const PUBLICO = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => unidades.arredondar(v, casas);
const TOLERANCIA = 1e-7;

// Teto de produtos diferentes na árvore (base com engenharia muito grande ou com erro de cadastro não trava a API)
const LIMITE_PRODUTOS = 20000;
const LOTE = 1000;

const TIPOS = { subproduto: 'Subproduto (produzir)', materia_prima: 'Matéria-prima (comprar)' };

function emLotes(lista, tamanho = LOTE) {
	const lotes = [];
	for (let i = 0; i < lista.length; i += tamanho) lotes.push(lista.slice(i, i + tamanho));
	return lotes;
}

/** Engenharia de todos os níveis a partir dos produtos, em lotes por nível (uma consulta por nível e lote). */
async function carregarComposicao(produtos) {
	const composicao = new Map();
	let fronteira = [...new Set(produtos.map(numero).filter(Boolean))];
	let excedeu = false;
	while (fronteira.length) {
		const proxima = new Set();
		for (const lote of emLotes(fronteira)) {
			const linhas = await consultar(`SELECT c.PRODUTO produto, c.SUBPRODUTO subproduto, c.QUANTIDADE quantidade, COALESCE(c.PERDA, 0) perda
				FROM ${PUBLICO()}.com_prod c WHERE c.PRODUTO IN (:lote) AND c.SUBPRODUTO > 0 ORDER BY c.PRODUTO, c.SEQ`, { lote });
			for (const p of lote) composicao.set(p, []);
			for (const l of linhas) {
				const sub = numero(l.subproduto);
				composicao.get(numero(l.produto)).push({ subproduto: sub, quantidade: numero(l.quantidade), perda: numero(l.perda) });
				if (!composicao.has(sub)) proxima.add(sub);
			}
		}
		if (composicao.size + proxima.size > LIMITE_PRODUTOS) { excedeu = true; break; }
		fronteira = [...proxima].filter((p) => !composicao.has(p));
	}
	return { composicao, excedeu };
}

/**
 * Arestas que fecham um ciclo (o filho já está no caminho até o pai), por busca em profundidade a partir dos produtos
 * da lista. Devolve Set("pai>filho").
 */
function arestasDeCiclo(raizes, composicao) {
	const ciclo = new Set();
	const estado = new Map(); // 1 = no caminho, 2 = concluído
	const visitar = (inicio) => {
		const pilha = [[inicio, 0]];
		estado.set(inicio, 1);
		while (pilha.length) {
			const topo = pilha[pilha.length - 1];
			const [p, i] = topo;
			const filhos = composicao.get(p) || [];
			if (i >= filhos.length) { estado.set(p, 2); pilha.pop(); continue; }
			topo[1] += 1;
			const f = filhos[i].subproduto;
			if (estado.get(f) === 1) ciclo.add(`${p}>${f}`);
			else if (!estado.has(f)) { estado.set(f, 1); pilha.push([f, 0]); }
		}
	};
	for (const r of raizes) if (!estado.has(r)) visitar(r);
	return ciclo;
}

/** Ordem topológica (Kahn) e nível (maior distância até um produto da lista) dos produtos alcançados. */
function ordenarPorNivel(raizes, filhosDe) {
	const entradas = new Map();
	const alcancados = new Set();
	const pilha = [...raizes];
	while (pilha.length) {
		const p = pilha.pop();
		if (alcancados.has(p)) continue;
		alcancados.add(p);
		if (!entradas.has(p)) entradas.set(p, 0);
		for (const f of filhosDe(p)) {
			entradas.set(f, (entradas.get(f) || 0) + 1);
			pilha.push(f);
		}
	}
	const nivel = new Map([...alcancados].map((p) => [p, 0]));
	const fila = [...alcancados].filter((p) => !entradas.get(p));
	const ordem = [];
	while (fila.length) {
		const p = fila.shift();
		ordem.push(p);
		for (const f of filhosDe(p)) {
			nivel.set(f, Math.max(nivel.get(f), nivel.get(p) + 1));
			entradas.set(f, entradas.get(f) - 1);
			if (!entradas.get(f)) fila.push(f);
		}
	}
	return { ordem, nivel };
}

/**
 * Explosão. entradas: [{ produto, quantidade }] (a produzir, unidade base); composicao: Map da carregarComposicao;
 * estoque: Map(produto => estoque real) ou null; descontar: abate o estoque real dos componentes.
 * Devolve:
 *   produtos: [{ produto, quantidade, composto }]   a lista pedida (composto = tem engenharia)
 *   itens:    [{ produto, tipo, nivel, necessario, estoque, usado, quantidade, origens: [{ produto, quantidade }] }]
 *             necessario = soma do que os pais pedem; usado = estoque abatido; quantidade = a produzir (subproduto) ou
 *             a comprar (matéria-prima)
 *   ciclos:   [{ produto, subproduto }]  ligações ignoradas
 */
function explodir({ entradas, composicao, estoque = null, descontar = false }) {
	const pedido = new Map();
	for (const e of entradas) pedido.set(e.produto, (pedido.get(e.produto) || 0) + numero(e.quantidade));
	const raizes = [...pedido.keys()];
	const ciclo = arestasDeCiclo(raizes, composicao);
	const componentesDe = (p) => (composicao.get(p) || []).filter((c) => !ciclo.has(`${p}>${c.subproduto}`));
	const { ordem, nivel } = ordenarPorNivel(raizes, (p) => [...new Set(componentesDe(p).map((c) => c.subproduto))]);

	const necessario = new Map();
	const origens = new Map();
	const itens = [];
	for (const p of ordem) {
		const demanda = necessario.get(p) || 0;
		const disponivel = descontar && estoque ? Math.max(0, numero(estoque.get(p))) : 0;
		const usado = Math.min(disponivel, demanda);
		const liquido = demanda - usado;
		const componentes = componentesDe(p);
		const produzir = liquido + (pedido.get(p) || 0);
		if (produzir > TOLERANCIA) {
			for (const c of componentes) {
				const q = produzir * (c.quantidade + c.perda);
				necessario.set(c.subproduto, (necessario.get(c.subproduto) || 0) + q);
				if (!origens.has(c.subproduto)) origens.set(c.subproduto, new Map());
				const o = origens.get(c.subproduto);
				o.set(p, (o.get(p) || 0) + q);
			}
		}
		if (demanda > TOLERANCIA) {
			itens.push({
				produto: p,
				tipo: componentes.length ? 'subproduto' : 'materia_prima',
				nivel: nivel.get(p),
				necessario: arred(demanda),
				estoque: estoque && descontar ? arred(numero(estoque.get(p))) : null,
				usado: arred(usado),
				quantidade: arred(liquido),
				origens: [...(origens.get(p) || new Map())].map(([produto, quantidade]) => ({ produto, quantidade: arred(quantidade) })),
			});
		}
	}
	return {
		produtos: raizes.map((p) => ({ produto: p, quantidade: arred(pedido.get(p)), composto: componentesDe(p).length > 0 })),
		itens,
		ciclos: [...ciclo].map((a) => { const [produto, subproduto] = a.split('>').map(Number); return { produto, subproduto }; }),
	};
}

/** Cadastro dos produtos: descrição, identificação, ativo, custos (por unidade base), unidade base e de compra. */
async function cadastro(codigos) {
	const mapa = new Map();
	const ids = [...new Set(codigos.map(numero).filter(Boolean))];
	for (const lote of emLotes(ids)) {
		const [linhas, uns] = await Promise.all([
			consultar(`SELECT p.CODIGO produto, TRIM(p.DESCRICAO) descricao, TRIM(p.NUM_ORIGINAL) identificacao_1, p.ATIVO ativo,
					p.ULT_CUSTO ult_custo, p.CUSTO_MEDIO custo_medio FROM ${PUBLICO()}.cad_prod p WHERE p.CODIGO IN (:lote)`, { lote }),
			unidades.doProdutos(db_principal, lote, { uso: 'entrada' }),
		]);
		for (const l of linhas) {
			const p = numero(l.produto);
			const lista = uns.get(p) || [];
			const base = unidades.ordenar(lista, 'base')[0];
			const compra = lista[0];
			mapa.set(p, {
				descricao: l.descricao || '', identificacao_1: l.identificacao_1 || '', ativo: l.ativo !== 'N',
				ult_custo: numero(l.ult_custo), custo_medio: numero(l.custo_medio),
				unidade: base ? base.sigla : '',
				compra: compra ? { sigla: compra.sigla, fator: compra.fator_qtde || 1 } : null,
			});
		}
	}
	return mapa;
}

/** Quantidade na unidade de compra (padrão de entrada), arredondada para cima nas casas pedidas (não falta material). */
function paraUnidadeDeCompra(quantidadeBase, fator, casas = 3) {
	const f = numero(fator) > 0 ? numero(fator) : 1;
	const escala = 10 ** casas;
	return Math.ceil(arred(quantidadeBase / f) * escala - TOLERANCIA) / escala;
}

module.exports = { TIPOS, LIMITE_PRODUTOS, carregarComposicao, explodir, cadastro, paraUnidadeDeCompra, arestasDeCiclo, ordenarPorNivel };
