/*
 * Vendas > Relatórios gerenciais > Produtos pendentes (desktop VENDAS/RelProdVendidos.pas, permissão 025): contas
 * feitas em memória sobre os itens pendentes já lidos do banco (controllers/vendas/produtos_pendentes.js). Sem acesso ao
 * banco aqui, para os testes (test/vendas/produtos_pendentes.test.js).
 *
 * Decisões de 29/11/2026 (correções do desktop):
 *  - pendente na unidade base do produto: o maior entre o separado e o que falta faturar (quantidade − movimentado),
 *    vezes o fator da unidade do item (o desktop dividia pelo fator); pedido do tipo 5 entra negativo, como no desktop;
 *  - atendimento pelo estoque distribuído do pedido mais antigo para o mais novo (data de cadastro, hora, pedido), entre
 *    todos os pedidos pendentes das empresas liberadas, mesmo os fora do filtro da tela (para um pedido mais novo não
 *    aparecer como atendido à frente de um mais antigo);
 *  - "pedido completo": o pedido só consome o estoque quando todos os itens dele cabem; o que não cabe não segura
 *    estoque para os seguintes (o desktop continuava descontando);
 *  - totais: estoque de cada produto contado uma vez e custo total = pendente × último custo.
 */

const numero = (v) => Number(v) || 0;
const arred = (v, casas = 6) => Math.round((numero(v) + Number.EPSILON) * 10 ** casas) / 10 ** casas;

const ATENDIMENTOS = { atende: 'Atende', parcial: 'Parcial', sem: 'Sem estoque' };
const AGRUPAMENTOS = {
	produto: 'Produto (consolidado)',
	pedido: 'Pedido',
	cliente: 'Cliente',
	transportadora: 'Transportadora',
	vendedor: 'Vendedor',
};
// Campo da linha que identifica o grupo e o nome mostrado no cabeçalho
const CHAVE_GRUPO = {
	pedido: { chave: 'pedido', nome: (l) => `Pedido ${l.pedido}${l.cliente_nome ? ` · ${l.cliente_nome}` : ''}`, ordem: (l) => String(l.pedido).padStart(12, '0') },
	// Com o código: dois cadastros com o mesmo nome não parecem um grupo só repetido
	cliente: { chave: 'cliente', nome: (l) => (l.cliente ? `${l.cliente} - ${l.cliente_nome}` : 'Sem cliente'), ordem: (l) => l.cliente_nome || '' },
	transportadora: { chave: 'transportadora', nome: (l) => (l.transportadora ? `${l.transportadora} - ${l.transportadora_nome}` : 'Sem transportadora'), ordem: (l) => l.transportadora_nome || '' },
	vendedor: { chave: 'vendedor', nome: (l) => l.vendedor_nome || 'Sem vendedor', ordem: (l) => l.vendedor_nome || '' },
};

/** Quantidade pendente de um item, na unidade base (mesma conta do desktop, com o fator multiplicando). */
function pendenteItem({ quantidade, qtde_mov, qtde_separada, fator, tipo }) {
	const falta = numero(quantidade) - numero(qtde_mov);
	const base = Math.max(numero(qtde_separada), falta);
	const f = numero(fator) > 0 ? numero(fator) : 1;
	return arred(base * f * (String(tipo) === '5' ? -1 : 1));
}

const ordemPedido = (a, b) => String(a.data_cadastro || '').localeCompare(String(b.data_cadastro || ''))
	|| String(a.hora_cadastro || '').localeCompare(String(b.hora_cadastro || ''))
	|| numero(a.pedido) - numero(b.pedido)
	|| numero(a.produto) - numero(b.produto);

/**
 * Distribui o estoque pelos itens (pedido × produto) do mais antigo para o mais novo.
 * itens: [{ chave, pedido, produto, pendente, data_cadastro, hora_cadastro }]; estoque: Map(produto => saldo).
 * Devolve porItem: Map(chave (ou "pedido:produto") => { atendimento, atendivel }) e completos: Map(pedido => boolean).
 */
function distribuir(itens, estoque) {
	const ordenados = [...itens].filter((i) => numero(i.pendente) > 0).sort(ordemPedido);
	const chave = (i) => i.chave || `${i.pedido}:${i.produto}`;

	// 1) Item a item: o que o estoque cobre de cada item
	const saldo = new Map();
	const porItem = new Map();
	for (const i of ordenados) {
		const s = saldo.has(i.produto) ? saldo.get(i.produto) : Math.max(numero(estoque.get(i.produto)), 0);
		const q = numero(i.pendente);
		const atendivel = arred(Math.min(Math.max(s, 0), q));
		porItem.set(chave(i), { atendimento: atendivel >= q - 1e-9 ? 'atende' : atendivel > 0 ? 'parcial' : 'sem', atendivel });
		saldo.set(i.produto, arred(s - atendivel));
	}

	// 2) Pedido inteiro: só consome quando todos os itens cabem no saldo
	const pedidos = new Map();
	for (const i of ordenados) {
		if (!pedidos.has(i.pedido)) pedidos.set(i.pedido, new Map());
		const m = pedidos.get(i.pedido);
		m.set(i.produto, arred((m.get(i.produto) || 0) + numero(i.pendente)));
	}
	const saldoPedido = new Map();
	const completos = new Map();
	for (const [pedido, produtos] of pedidos) { // Map mantém a ordem de inserção (a dos itens ordenados)
		const cabe = [...produtos].every(([p, q]) => (saldoPedido.has(p) ? saldoPedido.get(p) : Math.max(numero(estoque.get(p)), 0)) >= q - 1e-9);
		completos.set(pedido, cabe);
		if (cabe) for (const [p, q] of produtos) saldoPedido.set(p, arred((saldoPedido.has(p) ? saldoPedido.get(p) : Math.max(numero(estoque.get(p)), 0)) - q));
	}
	return { porItem, completos };
}

/** Atendimento de um conjunto de quantidades contra um estoque (linha consolidada por produto). */
const atendimentoDe = (pendente, atendivel) => (atendivel >= pendente - 1e-9 ? 'atende' : atendivel > 0 ? 'parcial' : 'sem');

/**
 * Junta os itens por produto (visão "Produto (consolidado)"). Campos de pedido (cliente, vendedor...) ficam com o valor
 * quando é um só e com a contagem quando são vários.
 */
function consolidarPorProduto(linhas) {
	const mapa = new Map();
	for (const l of linhas) {
		let g = mapa.get(l.produto);
		if (!g) {
			g = { ...l, pendente: 0, atendivel: 0, custo_total: 0, _pedidos: new Set(), _clientes: new Map(), _vendedores: new Map(), _transp: new Map(), _empresas: new Map() };
			mapa.set(l.produto, g);
		}
		g.pendente = arred(g.pendente + numero(l.pendente));
		g.atendivel = arred(g.atendivel + numero(l.atendivel));
		g.custo_total = arred(g.custo_total + numero(l.custo_total), 4);
		g._pedidos.add(l.pedido);
		g._clientes.set(l.cliente, l.cliente_nome);
		g._vendedores.set(l.vendedor, l.vendedor_nome);
		g._transp.set(l.transportadora, l.transportadora_nome);
		g._empresas.set(l.filial, l.empresa_nome);
		for (const campo of ['data_cadastro', 'data_pedido', 'previsao_entrega']) {
			if (l[campo] && (!g[campo] || l[campo] < g[campo])) g[campo] = l[campo];
		}
		if (l.destacado === 'S') g.destacado = 'S';
	}
	const unico = (m, singular, plural) => (m.size === 1 ? [...m.values()][0] || '' : `${m.size} ${plural}`);
	return [...mapa.values()].map((g) => {
		const qtdPedidos = g._pedidos.size;
		const linha = {
			...g,
			pedido: qtdPedidos === 1 ? [...g._pedidos][0] : null,
			pedidos_qtd: qtdPedidos,
			cliente: g._clientes.size === 1 ? [...g._clientes.keys()][0] : null,
			cliente_nome: unico(g._clientes, 'cliente', 'clientes'),
			cliente_razao: g._clientes.size === 1 ? g.cliente_razao : '',
			cliente_cidade: g._clientes.size === 1 ? g.cliente_cidade : '',
			cliente_uf: g._clientes.size === 1 ? g.cliente_uf : '',
			cliente_local: g._clientes.size === 1 ? g.cliente_local : '',
			vendedor: g._vendedores.size === 1 ? [...g._vendedores.keys()][0] : null,
			vendedor_nome: unico(g._vendedores, 'vendedor', 'vendedores'),
			transportadora: g._transp.size === 1 ? [...g._transp.keys()][0] : null,
			transportadora_nome: unico(g._transp, 'transportadora', 'transportadoras'),
			empresa_nome: unico(g._empresas, 'empresa', 'empresas'),
			situacao: qtdPedidos === 1 ? g.situacao : '',
			situacao_nome: qtdPedidos === 1 ? g.situacao_nome : '',
			previsao_entrega: g.previsao_entrega,
			pedido_completo: '',
			observacoes: qtdPedidos === 1 ? g.observacoes : '',
			complemento: qtdPedidos === 1 ? g.complemento : '',
			atendimento: atendimentoDe(g.pendente, g.atendivel),
			chave: String(g.produto),
		};
		for (const k of ['_pedidos', '_clientes', '_vendedores', '_transp', '_empresas']) delete linha[k];
		return linha;
	});
}

/**
 * Totais das linhas: quantidade de linhas, pendente, atendível, custo e estoque (cada produto uma vez).
 */
function totais(linhas) {
	const estoques = new Map();
	let pendente = 0;
	let atendivel = 0;
	let custo = 0;
	for (const l of linhas) {
		pendente += numero(l.pendente);
		atendivel += numero(l.atendivel);
		custo += numero(l.custo_total);
		estoques.set(l.produto, numero(l.estoque));
	}
	const estoque = [...estoques.values()].reduce((s, v) => s + v, 0);
	return { linhas: linhas.length, produtos: estoques.size, pendente: arred(pendente), atendivel: arred(atendivel), custo_total: arred(custo, 2), estoque: arred(estoque) };
}

/** Chave e nome do grupo de uma linha (agrupamento/agrupamento_nome; vazio em "produto"). */
function grupoDa(l, agrupar) {
	const g = CHAVE_GRUPO[agrupar];
	if (!g) return { agrupamento: '', agrupamento_nome: '' };
	const v = l[g.chave];
	// agrupamento_ordem: os grupos vêm pelo nome (sem o código na frente) e "Sem ..." no fim
	return { agrupamento: `${agrupar}:${v ?? 0}`, agrupamento_nome: g.nome(l), agrupamento_ordem: v ? `0${g.ordem(l)}` : '1' };
}

/** Totais por grupo (para o subtotal no cabeçalho dos grupos da grid e no PDF). */
function totaisPorGrupo(linhas) {
	const mapa = new Map();
	for (const l of linhas) {
		if (!l.agrupamento) continue;
		if (!mapa.has(l.agrupamento)) mapa.set(l.agrupamento, []);
		mapa.get(l.agrupamento).push(l);
	}
	return Object.fromEntries([...mapa].map(([k, ls]) => [k, { nome: ls[0].agrupamento_nome, ...totais(ls) }]));
}

module.exports = { ATENDIMENTOS, AGRUPAMENTOS, pendenteItem, distribuir, consolidarPorProduto, totais, grupoDa, totaisPorGrupo, ordemPedido, arred };
