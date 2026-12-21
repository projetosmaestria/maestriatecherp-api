const b = require('../../financeiro/baixa/banco');
const { r2 } = require('../../../utils/valores');
const regras = require('./regras');
const calculo = require('./calculo');
const consulta = require('./consulta');
const t = require('./tabelas');

/*
 * Recálculo das comissões marketplace (o "Recálculo" do desktop, permissão 696.02), em duas etapas: simular (mostra,
 * pedido a pedido, a comissão atual calculada pela regra e a recalculada, sem gravar) e aplicar.
 *
 * Diferenças de propósito em relação ao desktop, que apagava todas as comissões do filtro e recalculava os pedidos:
 *   - só as comissões calculadas pela regra são trocadas; os lançamentos manuais e os da conciliação ficam (o desktop
 *     apagava e não recriava);
 *   - o pedido com comissão da regra já usada na conciliação financeira não é recalculado (perderia o vínculo);
 *   - os pedidos vêm pelo período de cadastro do pedido, só os de marketplace (Precode, Xkey Marketplace, AnyMarket)
 *     ou que já tenham comissão, nas situações AI/AP/FI/FP (o desktop só pegava pedidos que já tinham comissão na data
 *     do filtro e, com o filtro de tipo, apagava só aquele tipo mas recriava todos, duplicando o outro);
 *   - a API de integração vem do pedido (o desktop gravava os pedidos do Xkey Marketplace como PRECODE);
 *   - cada pedido é gravado numa transação (apaga e recria juntos).
 */

const lista = () => new Set();
const add = (mapa, regra, chave) => { if (mapa.has(regra)) mapa.get(regra).add(chave); };

/** Regras de comissão marketplace ativas, com as listas de aplicação em Set (para calculo.js). */
async function regrasDoCalculo() {
	const linhas = await b.consultar(`SELECT r.*, DATE_FORMAT(NULLIF(r.DATA_VALIDADE_INICIO, '0000-00-00'), '%Y-%m-%d') AS inicio_iso,
		DATE_FORMAT(NULLIF(r.DATA_VALIDADE_FIM, '0000-00-00'), '%Y-%m-%d') AS fim_iso FROM ${b.PRI()}.regra_comis_marketplace r WHERE r.ATIVO = 'S' AND r.ID > 0`);
	const r = linhas.map((l) => ({
		id: Number(l.ID), tipo_regra: l.TIPO_REGRA || 'PRODUTO', ativo: true, inicio: l.inicio_iso || '', fim: l.fim_iso || '',
		considerar_cancelamento: l.CONSIDERAR_CANCELAMENTO === 'S', permitir_aplicacao_conjunta: l.PERMITIR_APLICACAO_CONJUNTA === 'S',
		aplic_empresa: l.APLIC_EMPRESA, aplic_regiao: l.APLIC_REGIAO, aplic_formapgto: l.APLIC_FORMAPGTO, aplic_vendedor: l.APLIC_VENDEDOR || 'G',
		aplic_produto: l.APLIC_PRODUTO, subaplic: l.SUBAPLIC_PROD || 'N', perc_comissao: Number(l.PERC_COMISSAO) || 0,
		frete_por_conta: l.FRETE_POR_CONTA || 'C', perc_rateio_frete: Number(l.PERC_RATEIO_FRETE_EMPRESA) || 0,
		coparticipacao_desconto: Number(l.PERCENTUAL_COPARTICIP_DESCONTO) || 0,
		condicional: { grupo: Number(l.GRUPO_ID) || 0, subgrupo: Number(l.SUBGRUPO_ID) || 0, marca: Number(l.MARCA_ID) || 0, class_fiscal: Number(l.CLASS_FISCAL_ID) || 0, fornecedor: Number(l.FORNECEDOR_ID) || 0 },
		listas: { empresas: lista(), regioes: lista(), formas: lista(), vendedores: lista(), produtos: lista(), classificacoes: lista(), marcas: lista(), grupos: lista(), subgrupos: lista() },
	}));
	const porId = (k) => new Map(r.map((x) => [x.id, x.listas[k]]));
	const FILHAS = [['empresa', 'EMPRESA_ID', 'empresas'], ['regiao', 'REGIAO_ID', 'regioes'], ['formapgto', 'FORMAPGTO_ID', 'formas'], ['vendedor', 'VENDEDOR_ID', 'vendedores'],
		['produto', 'PRODUTO_ID', 'produtos'], ['clasfiscal', 'CLASFISCAL_ID', 'classificacoes'], ['marca', 'MARCA_ID', 'marcas'], ['grupo', 'GRUPO_ID', 'grupos']];
	for (const [tabela, coluna, chave] of FILHAS) {
		const mapa = porId(chave);
		(await b.consultar(`SELECT REGRA_ID AS r, ${coluna} AS v FROM ${b.PRI()}.regra_comis_marketplace_${tabela}`)).forEach((x) => add(mapa, Number(x.r), Number(x.v)));
	}
	const sub = porId('subgrupos');
	(await b.consultar(`SELECT REGRA_ID AS r, GRUPO_ID AS g, SUBGRUPO_ID AS s FROM ${b.PRI()}.regra_comis_marketplace_subgrupo`)).forEach((x) => add(sub, Number(x.r), `${Number(x.g)}/${Number(x.s)}`));
	return r;
}

/** Pedidos do recálculo (no máximo LIMITE_RECALCULO; acima disso, 422 para refinar o filtro). */
async function pedidosDoRecalculo(f, { filiais = '' } = {}) {
	const e = await consulta.estrutura();
	const col = (c, padrao) => (e.pedido.has(c) ? `co.${c}` : padrao);
	const sql = ['co.CODIGO > 0', 'co.SITUACAO IN (:situacoes)', 'co.DATA_CADASTRO BETWEEN :de AND :ate',
		`(${col('PRECODE', "'N'")} = 'S' OR ${col('ANYMARKET', "'N'")} = 'S' OR COALESCE(${col('PLUG4MARKET_ID', "''")}, '') <> ''
			OR EXISTS (SELECT 1 FROM ${b.PRI()}.comissao_marketplace cx WHERE cx.PEDIDO_ID = co.CODIGO))`];
	const params = { situacoes: t.SITUACOES_RECALCULO, de: `${f.de} 00:00:00`, ate: `${f.ate} 23:59:59` };
	if (f.empresa) { sql.push('co.FILIAL = :empresa'); params.empresa = f.empresa; }
	if (f.vendedor) { sql.push('co.VENDEDOR = :vendedor'); params.vendedor = f.vendedor; }
	if (f.pedido) {
		sql.push(`(co.CODIGO = :pedido_num${e.pedido.has('ID_INTERNA') ? ' OR co.ID_INTERNA = :pedido' : ''})`);
		params.pedido = f.pedido;
		params.pedido_num = /^\d{1,10}$/.test(f.pedido) ? Number(f.pedido) : -1;
	}
	const linhas = await b.consultar(`SELECT ${colunasPedido(col)} FROM ${b.PRI()}.cad_orca co WHERE ${sql.join(' AND ')}${filiais} ORDER BY co.CODIGO LIMIT ${t.LIMITE_RECALCULO + 1}`, params);
	if (linhas.length > t.LIMITE_RECALCULO) {
		throw regras.erro(422, `O filtro pega mais de ${t.LIMITE_RECALCULO.toLocaleString('pt-BR')} pedidos. Diminua o período ou filtre a empresa ou o vendedor.`);
	}
	return linhas.map(pedidoDoCalculo);
}

/** Colunas do pedido usadas no cálculo (col: coluna de cad_orca ou o valor padrão quando a base não a tem). */
const colunasPedido = (col) => `co.CODIGO AS codigo, ${col('ID_INTERNA', "''")} AS id_interna, co.FILIAL AS filial, co.VENDEDOR AS vendedor,
	DATE_FORMAT(co.DATA_CADASTRO, '%Y-%m-%d') AS data, ${col('FORMA_PAGAMENTO', '0')} AS forma_pagamento, ${col('VALOR_FRETE', '0')} AS valor_frete,
	co.SITUACAO AS situacao, ${col('PRECODE', "'N'")} AS precode, ${col('ANYMARKET', "'N'")} AS anymarket, ${col('PLUG4MARKET_ID', "''")} AS plug4market_id`;

const pedidoDoCalculo = (p) => ({
	codigo: Number(p.codigo), id_interna: p.id_interna ? String(p.id_interna).trim() : '', filial: Number(p.filial) || 0, vendedor: Number(p.vendedor) || 0,
	data: p.data, forma_pagamento: Number(p.forma_pagamento) || 0, valor_frete: Number(p.valor_frete) || 0, cancelado: p.situacao === 'CA', api: calculo.apiDoPedido(p),
});

/** Itens dos pedidos com a classificação do produto e os fornecedores: Map pedido -> itens (na ordem do desktop). */
async function itensDosPedidos(codigos) {
	const mapa = new Map(codigos.map((c) => [c, []]));
	if (!codigos.length) return mapa;
	const e = await consulta.estrutura();
	const itens = await b.consultar(`SELECT po.ORCAMENTO AS pedido, po.CODIGO AS codigo, po.SEQUENCIA AS sequencia, po.PRODUTO AS produto, po.TOTAL_LIQ AS total_liquido,
			po.DESCONTO AS desconto, p.GRUPO AS grupo, p.SUBGRUPO AS subgrupo, p.MARCA AS marca, p.CLASS_FISCAL AS class_fiscal
		FROM ${b.PRI()}.pro_orca po LEFT JOIN ${b.PUB()}.cad_prod p ON p.CODIGO = po.PRODUTO WHERE po.ORCAMENTO IN (:codigos) ORDER BY po.ORCAMENTO, po.CODIGO`, { codigos });
	const produtos = [...new Set(itens.map((i) => Number(i.produto)))];
	const fornecedores = new Map();
	if (e.fornecedores && produtos.length) {
		(await b.consultar(`SELECT PRODUTO AS p, FORNECEDOR AS f FROM ${b.PRI()}.for_prod WHERE PRODUTO IN (:produtos)`, { produtos }))
			.forEach((x) => { if (!fornecedores.has(Number(x.p))) fornecedores.set(Number(x.p), new Set()); fornecedores.get(Number(x.p)).add(Number(x.f)); });
	}
	for (const i of itens) {
		mapa.get(Number(i.pedido)).push({
			sequencia: Number(i.sequencia) || 0, produto: Number(i.produto) || 0, total_liquido: Number(i.total_liquido) || 0, desconto: Number(i.desconto) || 0,
			grupo: Number(i.grupo) || 0, subgrupo: Number(i.subgrupo) || 0, marca: Number(i.marca) || 0, class_fiscal: Number(i.class_fiscal) || 0,
			fornecedores: fornecedores.get(Number(i.produto)) || new Set(),
		});
	}
	return mapa;
}

/** Comissões gravadas dos pedidos: Map pedido -> { regra: [lançamentos da regra], outros: qtd, conciliada: bool }. */
async function comissoesAtuais(codigos, tr = null, { travar = false } = {}) {
	const mapa = new Map(codigos.map((c) => [c, { regra: [], outros: 0, conciliada: false }]));
	if (!codigos.length) return mapa;
	const linhas = await b.consultar(`SELECT ID AS id, PEDIDO_ID AS pedido, TIPO AS tipo, COALESCE(TIPO_LANCAMENTO_ID, 0) AS tl, VALOR_BASE_CALCULO AS base,
			VALOR_COMISSAO AS comissao, COALESCE(CONCILIACAO_FINANCEIRO_MKTP_ID, 0) AS conc, IDENTIFICADO_CONCILIACAO AS ident
		FROM ${b.PRI()}.comissao_marketplace WHERE PEDIDO_ID IN (:codigos) ORDER BY ID ${travar ? 'FOR UPDATE' : ''}`, { codigos }, tr);
	for (const l of linhas) {
		const m = mapa.get(Number(l.pedido));
		if (Number(l.tl) > 0) { m.outros += 1; continue; }
		if (Number(l.conc) > 0 || l.ident === 'S') m.conciliada = true;
		m.regra.push({ id: Number(l.id), tipo: l.tipo, base: r2(l.base), comissao: r2(l.comissao) });
	}
	return mapa;
}

const somar = (lancamentos) => r2(lancamentos.reduce((s, x) => s + x.comissao, 0));
const assinatura = (lancamentos) => lancamentos.map((x) => `${x.tipo}:${x.base.toFixed(2)}:${x.comissao.toFixed(2)}`).sort().join('|');

/** Pedidos com a comissão atual e a recalculada, sem gravar: { resumo, pedidos: [...] }. */
async function simular(q = {}, opcoesUsuario = {}) {
	const f = regras.normalizarRecalculo(q);
	const pedidos = await pedidosDoRecalculo(f, opcoesUsuario);
	const codigos = pedidos.map((p) => p.codigo);
	const [regrasAtivas, itens, atuais] = await Promise.all([regrasDoCalculo(), itensDosPedidos(codigos), comissoesAtuais(codigos)]);
	const linhas = pedidos.map((p) => {
		const novo = calculo.calcularPedido(p, itens.get(p.codigo) || [], regrasAtivas);
		const atual = atuais.get(p.codigo);
		const situacao = atual.conciliada ? 'conciliado' : assinatura(atual.regra) === assinatura(novo) ? 'igual' : 'diferente';
		return {
			pedido: p.codigo, id_interna: p.id_interna, data: p.data, api: p.api, api_nome: t.APIS[p.api], atual: somar(atual.regra), novo: somar(novo),
			lancamentos_atuais: atual.regra.length, lancamentos_novos: novo.length, outros: atual.outros, situacao, calculados: novo,
		};
	});
	const conta = (s) => linhas.filter((l) => l.situacao === s).length;
	return {
		filtros: f,
		resumo: {
			pedidos: linhas.length, iguais: conta('igual'), diferentes: conta('diferente'), conciliados: conta('conciliado'),
			atual: r2(linhas.reduce((s, l) => s + l.atual, 0)), novo: r2(linhas.filter((l) => l.situacao !== 'conciliado').reduce((s, l) => s + l.novo, 0)
				+ linhas.filter((l) => l.situacao === 'conciliado').reduce((s, l) => s + l.atual, 0)),
		},
		pedidos: linhas.map(({ calculados, ...l }) => l),
		calculados: new Map(linhas.map((l) => [l.pedido, l.calculados])),
	};
}

/** Apaga os lançamentos calculados pela regra (com os itens); os manuais e os da conciliação (TIPO_LANCAMENTO_ID > 0) ficam. */
async function apagarDaRegra(ids, tr) {
	if (!ids.length) return;
	await b.executar(`DELETE FROM ${b.PRI()}.item_comissao_produto_marketplace WHERE COMISSAO_MARKETPLACE_ID IN (:ids)`, { ids }, tr);
	await b.executar(`DELETE FROM ${b.PRI()}.item_comissao_frete_marketplace WHERE COMISSAO_MARKETPLACE_ID IN (:ids)`, { ids }, tr);
	await b.executar(`DELETE FROM ${b.PRI()}.comissao_marketplace WHERE ID IN (:ids) AND COALESCE(TIPO_LANCAMENTO_ID, 0) = 0`, { ids }, tr);
}

/**
 * Calcula a comissão de um pedido pelas regras (integrações de marketplace, ao importar, aprovar ou cancelar o pedido):
 * troca só os lançamentos da regra, numa transação, e não mexe no pedido com comissão da regra já conciliada.
 * Devolve { resultado: calculada | igual | conciliada | sem_pedido, antes, total, lancamentos }.
 */
async function recalcularPedido(codigo) {
	const e = await consulta.estrutura();
	const col = (c, padrao) => (e.pedido.has(c) ? `co.${c}` : padrao);
	const [linha] = await b.consultar(`SELECT ${colunasPedido(col)} FROM ${b.PRI()}.cad_orca co WHERE co.CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
	if (!linha) return { resultado: 'sem_pedido' };
	const p = pedidoDoCalculo(linha);
	const [regrasAtivas, itens] = await Promise.all([regrasDoCalculo(), itensDosPedidos([p.codigo])]);
	const novo = calculo.calcularPedido(p, itens.get(p.codigo) || [], regrasAtivas);
	return b.emTransacao(null, async (tr) => {
		const atual = (await comissoesAtuais([p.codigo], tr, { travar: true })).get(p.codigo);
		const base = { antes: somar(atual.regra), total: somar(novo), lancamentos: novo.length };
		if (atual.conciliada) return { resultado: 'conciliada', ...base, total: base.antes };
		if (assinatura(atual.regra) === assinatura(novo)) return { resultado: 'igual', ...base };
		await apagarDaRegra(atual.regra.map((x) => x.id), tr);
		await gravarLancamentos(p.codigo, novo, tr);
		return { resultado: 'calculada', ...base };
	});
}

/** Grava os lançamentos recalculados de um pedido (já sem os antigos da regra). */
async function gravarLancamentos(pedido, lancamentos, tr) {
	for (const l of lancamentos) {
		const id = Number(await b.inserir(`INSERT INTO ${b.PRI()}.comissao_marketplace (PEDIDO_ID, TIPO, TIPO_LANCAMENTO_ID, VENDEDOR_MARKETPLACE_ID, API_INTEGRACAO, PARCELA,
			VALOR_BASE_CALCULO, VALOR_COMISSAO, DATA_CADASTRO, IDENTIFICADO_CONCILIACAO) VALUES (:pedido, :tipo, 0, :vendedor, :api, 1, :base, :comissao, NOW(), 'N')`,
		{ pedido, tipo: l.tipo, vendedor: l.vendedor, api: l.api, base: l.base, comissao: l.comissao }, tr));
		for (const i of l.itens) {
			if (l.tipo === 'FRETE') {
				await b.executar(`INSERT INTO ${b.PRI()}.item_comissao_frete_marketplace (COMISSAO_MARKETPLACE_ID, REGRA_COMISSAO_ID, VALOR_BASE_CALCULO, VALOR_COMISSAO)
					VALUES (:id, :regra, :base, :comissao)`, { id, regra: i.regra, base: i.base, comissao: i.comissao }, tr);
			} else {
				await b.executar(`INSERT INTO ${b.PRI()}.item_comissao_produto_marketplace (COMISSAO_MARKETPLACE_ID, REGRA_COMISSAO_ID, PRODUTO_ID, ITEM_PEDIDO, VALOR_BASE_CALCULO, VALOR_COMISSAO)
					VALUES (:id, :regra, :produto, :item, :base, :comissao)`, { id, regra: i.regra, produto: i.produto, item: i.item, base: i.base, comissao: i.comissao }, tr);
			}
		}
	}
}

/**
 * Aplica o recálculo: para cada pedido com diferença, numa transação, confere de novo que nenhuma comissão da regra foi
 * conciliada, apaga as da regra (com os itens) e grava as recalculadas. Devolve { resumo, alterados: [pedido...] }.
 */
async function aplicar(q = {}, opcoesUsuario = {}) {
	const s = await simular(q, opcoesUsuario);
	const alterados = [];
	const ignorados = [];
	for (const p of s.pedidos.filter((x) => x.situacao === 'diferente')) {
		const gravou = await b.emTransacao(null, async (tr) => {
			const atual = (await comissoesAtuais([p.pedido], tr, { travar: true })).get(p.pedido);
			if (atual.conciliada) return false;
			await apagarDaRegra(atual.regra.map((x) => x.id), tr);
			await gravarLancamentos(p.pedido, s.calculados.get(p.pedido), tr);
			return true;
		});
		(gravou ? alterados : ignorados).push(p.pedido);
	}
	return { resumo: { ...s.resumo, alterados: alterados.length, ignorados: ignorados.length }, alterados, ignorados, filtros: s.filtros };
}

module.exports = { regrasDoCalculo, pedidosDoRecalculo, itensDosPedidos, comissoesAtuais, simular, aplicar, gravarLancamentos, assinatura, recalcularPedido, apagarDaRegra };
