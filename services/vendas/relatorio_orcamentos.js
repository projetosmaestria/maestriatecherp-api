/*
 * Relatório de orçamentos / OS / pedidos (botão Imprimir da consulta de orçamentos do SAX desktop,
 * _Shared/forms_relatorio/u_relatorioOrcamentos.pas — TFRM_RelatorioOrcamentos), sem FastReport: aqui ficam as partes
 * sem banco (leitura das opções, custo/margem e agrupamento), usadas por controllers/vendas/pedido_venda_relatorio.js.
 *
 * Do desktop vieram: analítico/sintético, agrupar (cliente, status, empresa; aqui também vendedor e tipo de pedido),
 * exibir produtos e serviços, exibir margem (017.42 / 019.23), nome do cliente (razão, fantasia ou os dois), a data
 * exibida (validade/previsão/aprovação), "considerar apenas itens" (faturados, não faturados, separados, não separados),
 * somente destacados e pronta-entrega e os filtros de produto, grupo, transportadora, centro de custo e tipo de pedido.
 * Margem (desktop, 2654-2698): (produtos + serviços − descontos) − custo, com custo = Σ custo médio do item × quantidade +
 * Σ custo médio do serviço × quantidade. O custo do item já é gravado com o índice do produto indexado; o desktop
 * multiplica de novo no relatório, e aqui isso não é repetido.
 */

const LIMITE = 20000;
const TIPOS = ['analitico', 'sintetico'];
const AGRUPAR = ['nenhum', 'cliente', 'status', 'empresa', 'vendedor', 'tipo_pedido', 'estado'];
// Só no relatório de ordens de serviço (relatorioOrdemServico.fr3 do desktop)
const AGRUPAR_OS = [...AGRUPAR, 'tipo_os'];
const NOMES = ['razao', 'fantasia', 'razao_fantasia', 'fantasia_razao'];
const DATAS = ['validade', 'previsao', 'aprovacao'];
const ORDENS = ['codigo', 'data', 'cliente', 'vendedor', 'total'];
const ITENS = ['', 'faturados', 'nao_faturados', 'separados', 'nao_separados'];

const ROTULOS_AGRUPAR = { cliente: 'Cliente', status: 'Status', empresa: 'Empresa', vendedor: 'Vendedor', tipo_pedido: 'Tipo de pedido', estado: 'Estado', tipo_os: 'Tipo de OS' };
const ROTULOS_ITENS = { faturados: 'Itens faturados', nao_faturados: 'Itens não faturados', separados: 'Itens separados', nao_separados: 'Itens não separados' };

const num = (v) => Number(v) || 0;
const arred = (v, casas = 2) => Math.round(num(v) * 10 ** casas) / 10 ** casas;
const escolha = (v, lista, padrao) => {
	const t = String(v ?? '').trim();
	return t && lista.includes(t) ? t : padrao;
};
const sim = (v) => ['S', '1', 'TRUE', 'SIM'].includes(String(v ?? '').trim().toUpperCase());
const inteiro = (v) => {
	const n = parseInt(String(v ?? '').replace(/\D/g, ''), 10);
	return n > 0 ? n : 0;
};

/** Opções do relatório (query da API), já limpas. */
function opcoes(q = {}) {
	const tipo = escolha(q.tipo, TIPOS, 'analitico');
	let agrupar = escolha(q.agrupar, q.tela === 'os' ? AGRUPAR_OS : AGRUPAR, 'nenhum');
	// Sintético é sempre por grupo (desktop: SINT. (CLIENTE), (ATIVIDADE), (VEND./TÉC.)); sem grupo, por cliente
	if (tipo === 'sintetico' && agrupar === 'nenhum') agrupar = 'cliente';
	return {
		tipo,
		agrupar,
		exibir_produtos: tipo === 'analitico' && sim(q.exibir_produtos),
		exibir_servicos: tipo === 'analitico' && sim(q.exibir_servicos),
		margem: sim(q.margem),
		exibir_nome: escolha(q.exibir_nome, NOMES, 'razao'),
		data_exibir: escolha(q.data_exibir, DATAS, 'validade'),
		ordem: escolha(q.ordem, ORDENS, 'codigo'),
		itens: escolha(q.itens, ITENS, ''),
		produto: inteiro(q.produto),
		grupo: inteiro(q.grupo),
		transportadora: inteiro(q.transportadora),
		centro_custo: inteiro(q.centro_custo),
		tipo_pedido: inteiro(q.tipo_pedido),
		destacados: sim(q.destacados),
		pronta_entrega: sim(q.pronta_entrega),
	};
}

/** Condição SQL do "considerar apenas itens" sobre pro_orca com apelido `a`. */
function condicaoItens(itens, a = 'po') {
	switch (itens) {
		case 'faturados': return `${a}.QTDE_FATURADA > 0`;
		case 'nao_faturados': return `${a}.QTDE_FATURADA < ${a}.QUANTIDADE`;
		case 'separados': return `${a}.QTDE_SEPARADA > 0`;
		case 'nao_separados': return `${a}.QTDE_SEPARADA < ${a}.QUANTIDADE`;
		default: return '';
	}
}

/**
 * Condições extras do relatório (além dos filtros da listagem) sobre cad_orca `c`. Devolve { filtros, valores }.
 * `pub`/`pri` = nomes dos bancos (publico/principal).
 */
function condicoes(o, { pub, pri }) {
	const filtros = [];
	const valores = {};
	if (o.transportadora) { filtros.push('c.TRANSPORTADORA = :relTransp'); valores.relTransp = o.transportadora; }
	if (o.centro_custo) { filtros.push('c.DEPART = :relCentro'); valores.relCentro = o.centro_custo; }
	if (o.tipo_pedido) { filtros.push('c.TIPO_PEDIDO = :relTipoPedido'); valores.relTipoPedido = o.tipo_pedido; }
	if (o.destacados) filtros.push("c.DESTACAR = 'S'");
	if (o.pronta_entrega) filtros.push("c.PRONTA_ENTREGA = 'S'");
	const doItem = [];
	if (o.produto) { doItem.push('po.PRODUTO = :relProduto'); valores.relProduto = o.produto; }
	if (o.grupo) { doItem.push(`EXISTS (SELECT 1 FROM ${pub}.cad_prod rp WHERE rp.CODIGO = po.PRODUTO AND rp.GRUPO = :relGrupo)`); valores.relGrupo = o.grupo; }
	const itens = condicaoItens(o.itens);
	if (itens) doItem.push(itens);
	if (doItem.length) filtros.push(`EXISTS (SELECT 1 FROM ${pri}.pro_orca po WHERE po.ORCAMENTO = c.CODIGO AND ${doItem.join(' AND ')})`);
	return { filtros, valores };
}

/** Custo e margem de um registro (valores numéricos de cad_orca + custo dos itens). */
function margem(r) {
	const liquido = arred(num(r.total_produtos) + num(r.total_servicos) - num(r.desc_prod) - num(r.desc_serv));
	const custo = arred(num(r.custo_produtos) + num(r.custo_servicos));
	const valor = arred(liquido - custo);
	return { liquido, custo, margem: valor, margem_perc: liquido > 0 ? arred((valor / liquido) * 100) : 0 };
}

const nomeCliente = (r, exibir) => {
	const razao = String(r.cliente_nome || '').trim() || `Cliente ${r.cliente_codigo || ''}`.trim();
	const fantasia = String(r.cliente_apelido || '').trim();
	switch (exibir) {
		case 'fantasia': return fantasia || razao;
		case 'razao_fantasia': return fantasia && fantasia !== razao ? `${razao} / ${fantasia}` : razao;
		case 'fantasia_razao': return fantasia && fantasia !== razao ? `${fantasia} / ${razao}` : razao;
		default: return razao;
	}
};

/** Chave e rótulo do grupo do registro. */
function grupoDo(r, agrupar) {
	switch (agrupar) {
		case 'cliente': return [`c${r.cliente_codigo}`, r.cliente_exibir || `Cliente ${r.cliente_codigo}`];
		case 'status': return [`s${r.status_codigo || 0}`, r.status_nome || '(sem status)'];
		case 'empresa': return [`e${r.filial || 0}`, r.filial ? `${r.filial} - ${r.empresa || ''}`.trim() : '(sem empresa)'];
		case 'vendedor': return [`v${r.vendedor_codigo || 0}`, r.vendedor_nome || '(sem vendedor)'];
		case 'tipo_pedido': return [`t${r.tipo_pedido_codigo || 0}`, r.tipo_pedido_nome || '(sem tipo de pedido)'];
		case 'estado': return [`u${r.cliente_uf || ''}`, r.cliente_uf || '(sem estado)'];
		case 'tipo_os': return [`o${r.tipo_os_codigo || 0}`, r.tipo_os_nome || '(sem tipo de OS)'];
		default: return ['', ''];
	}
}

const vazio = () => ({ quantidade: 0, total_produtos: 0, total_servicos: 0, descontos: 0, total_geral: 0, liquido: 0, custo: 0, margem: 0 });
function somar(t, r) {
	t.quantidade += 1;
	t.total_produtos = arred(t.total_produtos + num(r.total_produtos));
	t.total_servicos = arred(t.total_servicos + num(r.total_servicos));
	t.descontos = arred(t.descontos + num(r.desc_prod) + num(r.desc_serv));
	t.total_geral = arred(t.total_geral + num(r.total_geral));
	t.liquido = arred(t.liquido + num(r.liquido));
	t.custo = arred(t.custo + num(r.custo));
	t.margem = arred(t.margem + num(r.margem));
}
const fechar = (t) => ({ ...t, margem_perc: t.liquido > 0 ? arred((t.margem / t.liquido) * 100) : 0 });

/**
 * Grupos (na ordem da primeira aparição, com os registros já ordenados pelo grupo) e o total geral.
 * Cada grupo: { chave, rotulo, quantidade, total_produtos, total_servicos, descontos, total_geral, liquido, custo, margem, margem_perc }.
 */
function agrupar(registros, como) {
	const mapa = new Map();
	const total = vazio();
	for (const r of registros) {
		somar(total, r);
		if (como === 'nenhum') continue;
		const [chave, rotulo] = grupoDo(r, como);
		if (!mapa.has(chave)) mapa.set(chave, { chave, rotulo, ...vazio() });
		somar(mapa.get(chave), r);
	}
	return { grupos: [...mapa.values()].map(fechar), total: fechar(total) };
}

/** ORDER BY: o grupo primeiro (para as quebras saírem juntas) e depois a ordem escolhida. */
function ordemSql(o, colunaData) {
	const grupo = {
		cliente: 'cliente_exibir_ordem', status: 'st.DESCRICAO', empresa: 'c.FILIAL', vendedor: 'vendedor_nome', tipo_pedido: 'tp.TIPO',
		estado: "COALESCE(cliente_uf, '')", tipo_os: "COALESCE(tipo_os_nome, '')",
	}[o.agrupar];
	const escolhida = {
		codigo: 'c.CODIGO', data: `${colunaData}, c.CODIGO`, cliente: 'cliente_exibir_ordem, c.CODIGO', vendedor: 'vendedor_nome, c.CODIGO', total: 'c.TOTAL_GERAL DESC, c.CODIGO',
	}[o.ordem];
	return grupo ? `${grupo}, ${escolhida}` : escolhida;
}

/** Descrição curta das opções para o cabeçalho do relatório (filtros aplicados). */
function descreverOpcoes(o) {
	const partes = [o.tipo === 'sintetico' ? 'Sintético' : 'Analítico'];
	if (o.agrupar !== 'nenhum') partes.push(`agrupado por ${o.agrupar === 'tipo_os' ? 'tipo de OS' : ROTULOS_AGRUPAR[o.agrupar].toLowerCase()}`);
	if (o.itens) partes.push(ROTULOS_ITENS[o.itens].toLowerCase());
	if (o.destacados) partes.push('somente destacados');
	if (o.pronta_entrega) partes.push('somente pronta-entrega');
	return partes.join(' · ');
}

module.exports = {
	LIMITE, ROTULOS_AGRUPAR, ROTULOS_ITENS, opcoes, condicoes, condicaoItens, margem, nomeCliente, grupoDo, agrupar, ordemSql, descreverOpcoes,
};
