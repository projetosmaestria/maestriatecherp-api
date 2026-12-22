const calculo = require('./calculo');
const tabelas = require('./tabelas');
const custoMedio = require('./custo_medio');
const { PUB, PRI, XLOG, consultar, executar, colunas } = require('./banco');

/*
 * Custos dos produtos de uma nota de entrada de compra, como o NF.pas do desktop ao gravar (l. 31445-31465 e
 * 32290-32600). Só transação de compra (TIPO 'C') de entrada (ENT_SAI 'E'):
 *   - último custo (ALT_ULT_CUSTO <> 'N'): unitário menos o desconto, ÷ fator da unidade (e ÷ índice no indexado);
 *   - última compra, último fornecedor e última nota do produto: sempre;
 *   - fornecedor do produto (for_prod): inclui ou atualiza a data e o custo da última compra;
 *   - custo médio (CUSTO A, E, I ou P) dos produtos não bloqueados: regra completa da transação
 *     (custo_medio.novoCustoPelaUltimaCompra), histórico do custo, tabelas de preços e produtos compostos; o item da
 *     nota passa a ter o custo novo. CUSTO 'M' (manual) só bloqueia (bloqueio.marcarPelaNota).
 * Diferenças em relação ao desktop: a média é calculada uma vez por produto, com todos os itens dele; o custo zerado não
 * substitui um custo que existia, e o preço não é zerado por margem de 100 % (avisos); o item do produto indexado é gravado com o índice, como na inclusão da nota.
 *
 * desfazer(): exclusão da nota. Volta ao custo de antes só se ele ainda é o que a nota gravou (o valor exato está na
 * auditoria do produto, campo nota_entrada); se mudou depois, a nota não é excluída (motivoParaNaoDesfazer).
 */

const num = (v) => Number(v) || 0;
const maiuscula = (v) => String(v || '').trim().toUpperCase();
const CUSTOS_QUE_RECALCULAM = ['A', 'E', 'I', 'P'];
const TOLERANCIA = 0.000001;
const igual = (a, b) => Math.abs(num(a) - num(b)) <= TOLERANCIA;

class ErroCustoNaoDesfeito extends Error {
	constructor(motivo) {
		super(`A nota não pode ser excluída: ${motivo}.`);
		this.status = 409;
	}
}

/** A transação atualiza os custos? (compra de entrada) */
const transacaoDeCompra = (t) => Boolean(t) && maiuscula(t.tipo) === 'C' && maiuscula(t.ent_sai) === 'E';
/** A transação recalcula o custo médio? */
const recalculaMedio = (t) => transacaoDeCompra(t) && CUSTOS_QUE_RECALCULAM.includes(maiuscula(t.custo));
/** Resposta de "atualizar o custo médio?": só vale quando a transação pergunta; sem resposta, atualiza. */
function querAtualizarMedio(transacao, resposta) {
	if (maiuscula(transacao && transacao.perguntar_atualizar_custo_medio) !== 'S') return true;
	return !(resposta === false || ['N', 'NAO', 'NÃO', 'FALSE', '0'].includes(maiuscula(resposta === undefined || resposta === null ? '' : resposta)));
}

/** Último custo na unidade base, sem o índice: (unitário − desconto) ÷ fator (NF.pas l. 32486). Puro. */
function ultimoCustoDoItem({ quantidade, unitario, desconto = 0 }, fator = 1) {
	const liquido = num(quantidade) > 0 ? num(unitario) - (num(desconto) / num(quantidade)) : num(unitario);
	return calculo.arredondar(liquido / (num(fator) || 1), 6);
}

/** Colunas do histórico do custo (historico_custo_produto) a partir do cálculo. */
function linhaHistorico(nota, r, novoCusto) {
	const c = r.componentes || {};
	return {
		FATURAMENTO_ID: nota, QUANTIDADE: c.quantidade || 0, VALOR_DESCONTO: c.desconto || 0, VALOR_UNITARIO: c.unitario || 0,
		VALOR_CUSTO_ATUAL: c.unitario || 0, VALOR_CUSTO_MEDIO_ATUAL: r.custoAtual, VALOR_COFINS: c.cofins || 0, VALOR_PIS: c.pis || 0,
		VALOR_ICMS: c.icms || 0, VALOR_ICMS_RECOLHIDO: c.recol || 0, VALOR_ICMS_ST: c.st || 0, VALOR_IPI: c.ipi || 0,
		VALOR_OUTRAS_DESPESAS: c.outras || 0, VALOR_FRETE: c.frete || 0, VALOR_SEGURO: c.seguro || 0,
		VALOR_CUSTO_MEDIO_NOVO: novoCusto, VALOR_DIFAL: c.difal || 0, ESTOQUE_ATUAL: r.estoque || 0,
	};
}

/** Inclui ou atualiza o fornecedor do produto (for_prod não tem chave única: atualiza todas as linhas do par). */
async function gravarFornecedorDoProduto({ fornecedor, produto, data, custo }, transaction) {
	const d = { fornecedor, produto, data, custo };
	const [linha] = await consultar(`SELECT CODIGO FROM ${PRI()}.for_prod WHERE FORNECEDOR = :fornecedor AND PRODUTO = :produto LIMIT 1`, d, transaction);
	if (linha) await executar(`UPDATE ${PRI()}.for_prod SET ULT_COMPRA = :data, ULT_CUSTO = :custo WHERE FORNECEDOR = :fornecedor AND PRODUTO = :produto`, d, transaction);
	else await executar(`INSERT INTO ${PRI()}.for_prod (FORNECEDOR, PRODUTO, ULT_COMPRA, ULT_CUSTO) VALUES (:fornecedor, :produto, :data, :custo)`, d, transaction);
}

const lerProdutos = (codigos, transaction, travar = '') => consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, INDEXADO, CUSTO_MEDIO, ULT_CUSTO,
	DATE_FORMAT(ULT_COMPRA, '%Y-%m-%d') ULT_COMPRA, ULT_FORNECEDOR, ULT_FATUR FROM ${PUB()}.cad_prod WHERE CODIGO IN (:codigos) ORDER BY CODIGO ${travar}`, { codigos }, transaction);

const situacao = (p) => ({
	custo_medio: num(p.CUSTO_MEDIO), ult_custo: num(p.ULT_CUSTO), ult_compra: p.ULT_COMPRA || '', ult_fornecedor: num(p.ULT_FORNECEDOR), ult_fatur: num(p.ULT_FATUR),
});

/**
 * Atualiza os custos dos produtos da nota já gravada (itens, estoque e tributos), na transação dela.
 * @param {{nota:number, itens:Array<{produtoId:number, quantidade:number, unitario:number, desconto?:number, unid?:object}>,
 *   transacao:object, fornecedor?:number, dataEntrada:string, bloqueados?:number[], atualizarMedio?:boolean}} d
 * @returns {Promise<{produtos:Array<{produto:number, descricao:string, antes:object, depois:object, medio:boolean}>, avisos:string[]}>}
 */
async function aplicar(d, { transaction, usuario = 0 } = {}) {
	if (!transaction) throw new Error('services/precos/nota_entrada.aplicar: informe a transação.');
	const resultado = { produtos: [], avisos: [] };
	if (!transacaoDeCompra(d.transacao) || !d.itens.length) return resultado;
	const codigos = [...new Set(d.itens.map((i) => Number(i.produtoId)).filter(Boolean))].sort((a, b) => a - b);
	const antes = await lerProdutos(codigos, transaction, 'FOR UPDATE');
	const [par] = await consultar(`SELECT INDICE FROM ${PRI()}.parametros LIMIT 1`, {}, transaction);
	const indice = num(par && par.INDICE);
	const bloqueados = new Set((d.bloqueados || []).map(Number));
	const alteraUltimo = maiuscula(d.transacao.alt_ult_custo) !== 'N';
	// Bases antigas podem não ter o histórico do custo ou alguma coluna dele
	const colunasHistorico = await colunas(PRI(), 'historico_custo_produto', transaction);
	const medio = d.atualizarMedio !== false && recalculaMedio(d.transacao);

	for (const p of antes) {
		const produto = Number(p.CODIGO);
		const nome = `${produto} - ${p.DESCRICAO || ''}`;
		const doProduto = d.itens.filter((i) => Number(i.produtoId) === produto);
		const item = doProduto[doProduto.length - 1]; // produto repetido: vale o último item, como o desktop
		const unid = item.unid || {};
		const divisor = maiuscula(p.INDEXADO) === 'S' && indice > 0 ? indice : 1;
		const sets = ['ULT_COMPRA = :data', 'ULT_FATUR = :nota'];
		if (d.fornecedor) sets.push('ULT_FORNECEDOR = :fornecedor');
		await executar(`UPDATE ${PUB()}.cad_prod SET ${sets.join(', ')} WHERE CODIGO = :produto`,
			{ data: d.dataEntrada, nota: d.nota, fornecedor: d.fornecedor || 0, produto }, transaction);
		if (alteraUltimo) {
			await custoMedio.gravarCusto({ produto, ultCusto: calculo.arredondar(ultimoCustoDoItem(item, unid.fatorQtde) / divisor, 6) }, { transaction, origem: 'FE' });
		}
		if (d.fornecedor) {
			await gravarFornecedorDoProduto({
				fornecedor: d.fornecedor, produto, data: d.dataEntrada, custo: calculo.arredondar(ultimoCustoDoItem(item, unid.fatorVal) / divisor, 6),
			}, transaction);
		}

		// Depois do último custo: o log de preços sai com os dois valores novos
		const ctx = await tabelas.contexto(produto, { transaction });
		let recalculado = false;
		let precos = [];
		if (medio && !bloqueados.has(produto)) {
			const r = await custoMedio.novoCustoPelaUltimaCompra(produto, { transaction, ctx, custoDoCadastro: true });
			if (!r || !r.compra || Number(r.compra.chave) !== Number(d.nota)) {
				resultado.avisos.push(`O custo médio do produto ${nome} não foi atualizado: a transação não está cadastrada na empresa da nota.`);
			} else if (!(r.novoCusto > 0) && ctx.produto.custo > 0) {
				resultado.avisos.push(`O custo médio do produto ${nome} não foi atualizado: o custo calculado pela nota ficou zerado.`);
			} else {
				const historico = Object.fromEntries(Object.entries({ DATA: d.dataEntrada, ...linhaHistorico(d.nota, r, r.novoCusto) }).filter(([c]) => colunasHistorico.has(c)));
				await custoMedio.gravarCusto({ produto, custoMedio: r.novoCusto, historico: colunasHistorico.size ? historico : undefined }, { transaction, origem: 'FE' });
				const novas = tabelas.semZerarPreco(tabelas.recalcular(ctx, r.novoCusto));
				await tabelas.gravar(ctx, novas.gravar, { transaction, usuario, origem: 'FE', chave: d.nota });
				precos = novas.gravar.filter((n) => Math.abs(n.antes.preco - n.depois.preco) > TOLERANCIA)
					.map((n) => ({ tabela: n.tabela, nome: n.descricao, de: n.antes.preco, para: n.depois.preco }));
				if (novas.mantidas.length) {
					resultado.avisos.push(`O preço do produto ${nome} foi mantido em ${novas.mantidas.map((n) => n.descricao).join(', ')}: a margem cadastrada é de 100% ou mais. Confira o preço.`);
				}
				await custoMedio.atualizarCompostos(produto, { transaction, usuario });
				await executar(`UPDATE ${PRI()}.mvto_produtos MP JOIN ${PUB()}.cad_prod P ON P.CODIGO = MP.PRODUTO
					SET MP.CUSTO_MEDIO = P.CUSTO_MEDIO * :indice, MP.ULT_CUSTO = P.ULT_CUSTO * :indice
					WHERE MP.CHAVE_MVTO = :nota AND MP.TIPO = 'F' AND MP.PRODUTO = :produto`, { indice: divisor, nota: d.nota, produto }, transaction);
				recalculado = true;
			}
		}
		if (!recalculado && alteraUltimo && ctx) {
			for (const l of ctx.linhas) {
				await tabelas.registrarLog({
					produto, tabela: l.TABELA, origem: 'FE', chave: d.nota, usuario, custo: ctx.produto.custo, ultCusto: ctx.produto.ultCusto,
					preco: l.PRECO, comp: num(ctx.composicao[l.TABELA]), lbv: l.LBV, promocao: l.PROMOCAO, validProm: tabelas.dataTexto(l.VALID_PROM), indice: ctx.indice,
				}, transaction);
			}
		}
		resultado.produtos.push({ produto, descricao: p.DESCRICAO, antes: situacao(p), medio: recalculado, precos });
	}
	const depois = new Map((await lerProdutos(codigos, transaction)).map((p) => [Number(p.CODIGO), situacao(p)]));
	for (const r of resultado.produtos) r.depois = depois.get(r.produto);

	if ((await colunas(PRI(), 'cad_nf', transaction)).has('ATUALIZAR_CUSTO_MEDIO')) {
		await executar(`UPDATE ${PRI()}.cad_nf SET ATUALIZAR_CUSTO_MEDIO = :sn WHERE CODIGO = :nota`, { sn: d.atualizarMedio !== false ? 'S' : 'N', nota: d.nota }, transaction);
	}
	return resultado;
}

const ROTULOS = {
	custo_medio: 'Custo médio', ult_custo: 'Último custo', ult_compra: 'Última compra', ult_fornecedor: 'Último fornecedor',
	ult_fatur: 'Última nota de compra', nota_entrada: 'Atualizado pela nota de entrada (código)',
};
/** Registros de auditoria (utils/auditoria) dos produtos; nota_entrada liga a alteração à nota para desfazer(). */
function auditorias(nota, numero, produtos) {
	return produtos.map((p) => ({
		tabela: 'cad_prod', entidade: 'Produto', registroId: p.produto, acao: 'A',
		rotulos: { ...ROTULOS, ...Object.fromEntries((p.precos || []).map((x) => [`preco_${x.tabela}`, `Preço - ${x.nome}`])) },
		antes: { ...p.antes, nota_entrada: '', ...Object.fromEntries((p.precos || []).map((x) => [`preco_${x.tabela}`, x.de])) },
		depois: { ...p.depois, nota_entrada: String(nota), ...Object.fromEntries((p.precos || []).map((x) => [`preco_${x.tabela}`, x.para])) },
		descricao: `${p.descricao || ''} - custos pela nota de entrada nº ${numero}`,
	}));
}

/** O que a nota alterou em cada produto, lido da auditoria: Map(produto → {campo: {de, para}}). */
async function alteracoesDaNota(nota, transaction = null) {
	const codigos = (await consultar(`SELECT DISTINCT PRODUTO p FROM ${PRI()}.mvto_produtos WHERE CHAVE_MVTO = :nota AND TIPO = 'F'`, { nota }, transaction)).map((l) => String(l.p));
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await consultar(`SELECT REGISTRO_ID, ALTERACOES FROM ${XLOG()}.log_alteracao WHERE TABELA = 'cad_prod' AND REGISTRO_ID IN (:codigos)
		AND ALTERACOES LIKE '%nota_entrada%' ORDER BY ID`, { codigos }, transaction).catch(() => []);
	for (const l of linhas) {
		let lista = [];
		try { lista = JSON.parse(Buffer.isBuffer(l.ALTERACOES) ? l.ALTERACOES.toString('utf8') : l.ALTERACOES); } catch (e) { continue; }
		const campos = Object.fromEntries(lista.map((c) => [c.campo, c]));
		if (campos.nota_entrada && String(campos.nota_entrada.para) === String(nota)) mapa.set(Number(l.REGISTRO_ID), campos);
	}
	return mapa;
}

const historicoDaNota = (nota, transaction = null, travar = '') => consultar(`SELECT ID, PRODUTO_ID FROM ${PRI()}.historico_custo_produto WHERE FATURAMENTO_ID = :nota ORDER BY ID ${travar}`, { nota }, transaction);

/**
 * Por que o custo gravado pela nota não pode ser desfeito ('' = pode, ou não há o que desfazer): nota do desktop (sem o
 * valor anterior exato na auditoria) ou custo médio que mudou depois dela.
 */
async function motivoParaNaoDesfazer(nota, transaction = null) {
	const historico = await historicoDaNota(nota, transaction);
	if (!historico.length) return '';
	const alteracoes = await alteracoesDaNota(nota, transaction);
	const codigos = [...new Set(historico.map((h) => Number(h.PRODUTO_ID)))];
	const atuais = new Map((await lerProdutos(codigos, transaction)).map((p) => [Number(p.CODIGO), p]));
	const mudaram = [];
	for (const c of codigos) {
		const a = alteracoes.get(c);
		if (!a) return 'atualização do custo dos produtos';
		// Custo igual antes e depois da nota não aparece na auditoria: nada a voltar
		if (a.custo_medio && !igual(atuais.has(c) ? atuais.get(c).CUSTO_MEDIO : 0, a.custo_medio.para)) mudaram.push(c);
	}
	return mudaram.length ? `atualização do custo dos produtos (o custo médio mudou depois da nota: ${mudaram.join(', ')})` : '';
}

/** Volta os custos dos produtos ao que eram antes da nota (exclusão), na transação da exclusão. Devolve os produtos. */
async function desfazer(nota, { transaction, usuario = 0 } = {}) {
	if (!transaction) throw new Error('services/precos/nota_entrada.desfazer: informe a transação.');
	const alteracoes = await alteracoesDaNota(nota, transaction);
	const historico = await historicoDaNota(nota, transaction, 'FOR UPDATE');
	if (!alteracoes.size && !historico.length) return [];
	const produtos = [];
	const codigos = [...alteracoes.keys()].sort((a, b) => a - b);
	const antes = codigos.length ? await lerProdutos(codigos, transaction, 'FOR UPDATE') : [];
	const motivo = await motivoParaNaoDesfazer(nota, transaction);
	if (motivo) throw new ErroCustoNaoDesfeito(motivo);
	for (const p of antes) {
		const produto = Number(p.CODIGO);
		const a = alteracoes.get(produto);
		// Última compra: só se esta ainda é a última nota do produto
		if (Number(p.ULT_FATUR) === Number(nota)) {
			const de = (campo, atual) => (a[campo] ? a[campo].de : atual);
			await executar(`UPDATE ${PUB()}.cad_prod SET ULT_COMPRA = :data, ULT_FORNECEDOR = :fornecedor, ULT_FATUR = :fatur WHERE CODIGO = :produto`, {
				data: de('ult_compra', p.ULT_COMPRA) || '1899-12-30', fornecedor: num(de('ult_fornecedor', p.ULT_FORNECEDOR)), fatur: num(de('ult_fatur', 0)), produto,
			}, transaction);
			if (a.ult_custo && igual(p.ULT_CUSTO, a.ult_custo.para)) await custoMedio.gravarCusto({ produto, ultCusto: num(a.ult_custo.de) }, { transaction, origem: 'FE' });
		}
		if (a.custo_medio && historico.some((h) => Number(h.PRODUTO_ID) === produto)) {
			const ctx = await tabelas.contexto(produto, { transaction });
			const custo = num(a.custo_medio.de);
			await custoMedio.gravarCusto({ produto, custoMedio: custo }, { transaction, origem: 'FE' });
			// Preço que a nota mudou e ninguém mexeu depois volta ao de antes (a margem da linha é a mesma); o resto, pela regra
			const linhasManuais = {};
			for (const l of ctx.linhas) {
				const x = a[`preco_${l.TABELA}`];
				if (x && igual(l.PRECO, x.para)) linhasManuais[l.TABELA] = { preco: num(x.de), lbv: l.LBV, lbc: l.LBC, comp: num(ctx.composicao[l.TABELA]) };
			}
			const novas = tabelas.recalcular(ctx, custo, { linhasManuais });
			const gravar = [...novas.filter((n) => n.manual), ...tabelas.semZerarPreco(novas.filter((n) => !n.manual)).gravar];
			await tabelas.gravar(ctx, gravar, { transaction, usuario, origem: 'FE', chave: nota });
			await custoMedio.atualizarCompostos(produto, { transaction, usuario });
		}
		produtos.push({ produto, descricao: p.DESCRICAO, antes: situacao(p) });
	}
	for (const h of historico) await custoMedio.excluirHistorico(h.ID, { transaction });
	const depois = new Map((codigos.length ? await lerProdutos(codigos, transaction) : []).map((p) => [Number(p.CODIGO), situacao(p)]));
	for (const r of produtos) r.depois = depois.get(r.produto);
	return produtos;
}

module.exports = { ErroCustoNaoDesfeito, aplicar, desfazer, motivoParaNaoDesfazer, auditorias, transacaoDeCompra, recalculaMedio, querAtualizarMedio, ultimoCustoDoItem, ROTULOS };
