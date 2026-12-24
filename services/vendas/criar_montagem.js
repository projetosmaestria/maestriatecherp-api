const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * "Criar Montagem" (desktop VENDAS/NecProducao.pas e VENDAS/CadLote.pas; docs/necessidade_montagem/02_criar_montagem.md):
 * itens de um pedido de venda viram componentes de um produto montado (o kit). O lote guarda o kit em pro_lote
 * (CRIAR_MONTAGEM = 'S', PEDIDO) e os componentes em comp_lote; ao finalizar o lote, os itens saem do pedido e o kit
 * entra no lugar deles, na mesma transação do estoque.
 *
 *   casarLinhas(componentes, linhas)   quais linhas do pedido correspondem aos componentes do lote (pura)
 *   montarKit(linhas, quantidade)      valor, custo e separação do kit a partir das linhas trocadas (pura)
 *   conferirPedido(cab)                situação e tipo de pedido em que a troca é permitida (pura)
 *   trocar(req, dados, { transaction })   faz a troca; precisa de confirmação quando o total muda ou falta regra fiscal
 *
 * Diferenças do desktop (decisões de 24/12/2026): troca só as linhas do lote (produto e quantidade), e não todas as do
 * mesmo produto; calcula os impostos; o custo do kit é por unidade; tudo na transação da finalização. A composição, a
 * grade e as características do item antigo são apagadas, porque o kit usa a sequência do primeiro item trocado.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const numero = (v) => Number(v) || 0;
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const n2 = (v) => Math.round((numero(v) + Number.EPSILON) * 100) / 100;
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
const moeda = (v) => numero(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const SITUACOES_PERMITIDAS = ['AI', 'AP', 'FP'];
// Dados do item antigo ligados por pedido + sequência (o kit ocupa a sequência do primeiro item trocado)
const TABELAS_DO_ITEM = ['comp_orca', 'carac_orca', 'grad_orca', 'ref_orca', 'pro_orca_cod_barras', 'pro_orca_naolocalizado'];

class ErroTroca extends Error {
	constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

/** Quantidade da linha do pedido na unidade base, a do lote de montagem. */
const quantidadeBase = (l) => n7(numero(l.quantidade) * (numero(l.fator_qtde) > 0 ? numero(l.fator_qtde) : 1));
const chaveDe = (produto, quantidade) => `${numero(produto)}:${n7(quantidade).toFixed(5)}`;

/**
 * Linhas do pedido que correspondem aos componentes ({ subproduto, quantidade }), por produto e quantidade inteira da
 * linha. Linhas iguais e do mesmo valor são equivalentes; sobrando linha igual de outro valor, não dá para saber qual sai.
 */
function casarLinhas(componentes, linhas) {
	const grupos = new Map();
	for (const c of componentes) {
		const k = chaveDe(c.subproduto, c.quantidade);
		if (!grupos.has(k)) grupos.set(k, { produto: numero(c.subproduto), quantidade: n7(c.quantidade), n: 0 });
		grupos.get(k).n++;
	}
	const escolhidas = [];
	const problemas = [];
	for (const [k, g] of grupos) {
		const candidatas = linhas.filter((l) => chaveDe(l.produto, quantidadeBase(l)) === k).sort((a, b) => a.sequencia - b.sequencia);
		if (candidatas.length < g.n) {
			const doProduto = linhas.filter((l) => numero(l.produto) === g.produto);
			problemas.push(doProduto.length
				? `Produto ${g.produto}: o lote usa ${g.n > 1 ? `${g.n} linhas de ` : ''}${qtd(g.quantidade)} e o pedido tem ${doProduto.map((l) => qtd(quantidadeBase(l))).join(' + ')}.`
				: `Produto ${g.produto}: não está mais no pedido.`);
			continue;
		}
		const valores = new Set(candidatas.map((l) => n2(l.total_liq).toFixed(2)));
		if (candidatas.length > g.n && valores.size > 1) {
			problemas.push(`Produto ${g.produto}: o pedido tem ${candidatas.length} linhas de ${qtd(g.quantidade)} com valores diferentes, e não é possível saber qual delas entra no produto montado.`);
			continue;
		}
		escolhidas.push(...candidatas.slice(0, g.n));
	}
	return { linhas: escolhidas.sort((a, b) => a.sequencia - b.sequencia), problemas };
}

/** Valor líquido, custo por unidade e separação do kit. Separado só quando todas as linhas trocadas estavam inteiras. */
function montarKit(linhas, quantidade) {
	const q = n7(quantidade);
	const total = n2(linhas.reduce((t, l) => t + numero(l.total_liq), 0));
	const soma = (campo) => linhas.reduce((t, l) => t + numero(l.quantidade) * numero(l[campo]), 0);
	const separadas = linhas.every((l) => numero(l.separada) + 1e-7 >= numero(l.quantidade));
	return {
		sequencia: Math.min(...linhas.map((l) => l.sequencia)), quantidade: q, unitario: n7(total / q), total,
		custo_medio: n7(soma('custo_medio') / q), ult_custo: n7(soma('ult_custo') / q), separada: linhas.length && separadas ? q : 0,
	};
}

/** Motivo que impede a troca neste pedido ('' = pode). */
function conferirPedido(cab, codigo) {
	if (!cab) return `O pedido ${codigo} não existe mais.`;
	if (!['1', '2', '3'].includes(String(cab.TIPO))) return `O registro ${codigo} não é um pedido de venda (contrato ou devolução).`;
	if (!SITUACOES_PERMITIDAS.includes(cab.SITUACAO)) {
		const { SITUACOES } = require('../../controllers/vendas/pedido_venda').interno;
		return `O pedido ${codigo} está ${String(SITUACOES[cab.SITUACAO] || cab.SITUACAO).toLowerCase()}: a troca só é feita em pedido aprovado e ainda não faturado.`;
	}
	return '';
}

/** Linhas do pedido com o que a conferência e a troca usam. */
async function lerLinhas(pedido, transaction) {
	const [linhas, lotes] = await Promise.all([
		consultar(`SELECT po.SEQUENCIA sequencia, po.PRODUTO produto, TRIM(IFNULL(p.DESCRICAO, '')) descricao, po.QUANTIDADE quantidade, po.FATOR_QTDE fator_qtde, TRIM(po.UNIDADE) unidade,
				po.UNITARIO unitario, po.DESCONTO desconto, po.TOTAL_LIQ total_liq, po.QTDE_SEPARADA separada, po.QTDE_MOV movimentada, po.QTDE_FATURADA faturada,
				po.CUSTO_MEDIO custo_medio, po.ULT_CUSTO ult_custo, po.APROVADO aprovado, po.TABELA tabela, po.AMBIENTE ambiente
			FROM ${PRI()}.pro_orca po LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = po.PRODUTO WHERE po.ORCAMENTO = :pedido ORDER BY po.SEQUENCIA`, { pedido }, transaction),
		consultar(`SELECT DISTINCT SEQUENCIA sequencia FROM ${PRI()}.lotes_series_orca WHERE ORCAMENTO = :pedido AND QTDE_SEPARADA > 0`, { pedido }, transaction),
	]);
	const comLote = new Set(lotes.map((l) => numero(l.sequencia)));
	return linhas.map((l) => ({ ...l, sequencia: numero(l.sequencia), produto: numero(l.produto), com_lote: comLote.has(numero(l.sequencia)) }));
}

/** Motivos que impedem usar as linhas como componentes. */
function conferirLinhas(linhas) {
	const problemas = [];
	for (const l of linhas) {
		const nome = `Item ${l.sequencia} (${l.produto}${l.descricao ? ` - ${l.descricao}` : ''})`;
		if (numero(l.faturada) > 0 || numero(l.movimentada) > 0) problemas.push(`${nome}: já foi faturado.`);
		else if (!['A', 'C', 'G', 'P'].includes(String(l.aprovado || 'A'))) problemas.push(`${nome}: não está aprovado no pedido.`);
		else if (l.com_lote) problemas.push(`${nome}: tem lote/série separado no pedido. Desfaça a separação antes.`);
	}
	return problemas;
}

/** Itens de "Criar Montagem" ainda não produzidos dos lotes abertos do pedido, com os componentes. */
async function lotesAbertosDoPedido(pedido, transaction) {
	const linhas = await consultar(`SELECT pl.LOTE lote, pl.ITEM item, cl.SUBPRODUTO subproduto, cl.QUANTIDADE quantidade
		FROM ${PRI()}.pro_lote pl JOIN ${PRI()}.cad_lote l ON l.CODIGO = pl.LOTE JOIN ${PRI()}.comp_lote cl ON cl.LOTE = pl.LOTE AND cl.ITEM = pl.ITEM
		WHERE l.SITUACAO = 'A' AND pl.CRIAR_MONTAGEM = 'S' AND pl.PEDIDO = :pedido AND pl.PRODUZIDO < pl.QTDE ORDER BY pl.LOTE, pl.ITEM, cl.SEQ`, { pedido }, transaction);
	const mapa = new Map();
	for (const l of linhas) {
		const k = `${l.lote}:${l.item}`;
		if (!mapa.has(k)) mapa.set(k, { lote: numero(l.lote), item: numero(l.item), componentes: [] });
		mapa.get(k).componentes.push({ subproduto: numero(l.subproduto), quantidade: n7(l.quantidade) });
	}
	return [...mapa.values()];
}

/** Unidade em que o kit entra no pedido: a de venda, se a quantidade couber nela; senão a de fator 1. */
async function unidadeDoKit(produto, quantidade, transaction) {
	const unidades = await consultar(`SELECT ITEM item, TRIM(SIGLA) sigla, FATOR_VAL fv, FATOR_QTDE fq, FRACIONAVEL fr, PADR_SAI ps FROM ${PUB()}.unid_prod WHERE PRODUTO = :produto ORDER BY ITEM`, { produto }, transaction);
	const cabe = (u) => {
		const q = numero(quantidade) / (numero(u.fq) || 1);
		return Math.abs(n7(q) * (numero(u.fq) || 1) - numero(quantidade)) < 1e-6 && (u.fr !== 'N' || Math.abs(q - Math.round(q)) < 1e-7);
	};
	const u = unidades.find((x) => x.ps === 'S' && cabe(x)) || unidades.find((x) => n7(x.fq) === 1);
	const fq = (u && numero(u.fq)) || 1;
	return { item: (u && numero(u.item)) || 1, sigla: (u && u.sigla) || 'UN', fv: (u && numero(u.fv)) || 1, fq, quantidade: n7(numero(quantidade) / fq) };
}

/**
 * Troca, nos pedidos, os itens do lote pelo produto montado. itens: [{ item, produto, quantidade, pedido }] (os de
 * CRIAR_MONTAGEM com pedido e ainda não produzidos); confirmacoes: as chaves que a tela mandou de volta. Sem a confirmação pedida, lança
 * 422 { codigo: 'confirmar_montagem', confirmacoes } e nada é gravado. Devolve o que concluir() registra depois do commit.
 */
async function trocar(req, { lote, itens, confirmacoes = [] }, { transaction }) {
	const gravacao = require('../../controllers/vendas/pedido_venda_gravacao').interno;
	const transacaoVenda = require('../fiscal/tributacao/transacao_venda');
	const { situacaoSeparacao } = require('./faturar_pedido/regras');
	const aceitas = new Set((Array.isArray(confirmacoes) ? confirmacoes : []).map(String));
	const confirmar = [];
	const trocas = [];

	const pedidos = [...new Set(itens.map((i) => numero(i.pedido)))].sort((a, b) => a - b);

	for (const pedido of pedidos) {
		const [cab] = await consultar(`SELECT TIPO, SITUACAO, SIT_SEPAR, TOTAL_GERAL, TABELA_PRECO_ID, VALOR_FRETE, VALOR_SEGURO, OUTRAS_DESPESAS, ADIC_FINANCEIRO, FILIAL, CLIENTE, FRETE, TRIBUTOS,
				SUBTR_IRRF, SUBTR_INSS, SUBTR_CSLL, TRANSACAO, CONSUMIDOR_FINAL, INDICADOR_PRESENCA
			FROM ${PRI()}.cad_orca WHERE CODIGO = :pedido FOR UPDATE`, { pedido }, transaction);
		const motivo = conferirPedido(cab, pedido);
		if (motivo) throw new ErroTroca(409, `O lote ${lote} não foi finalizado. ${motivo} Nada foi gravado.`, { criar_montagem: true, pedidos: [pedido] });

		let linhas = await lerLinhas(pedido, transaction);
		const antes = await gravacao.resumoParaLog(pedido, transaction);
		const problemas = [];
		const planos = [];
		const usadas = new Set();
		for (const it of itens.filter((x) => numero(x.pedido) === pedido)) {
			const componentes = await consultar(`SELECT SUBPRODUTO subproduto, QUANTIDADE quantidade FROM ${PRI()}.comp_lote WHERE LOTE = :lote AND ITEM = :item ORDER BY SEQ`, { lote, item: numero(it.item) }, transaction);
			if (!componentes.length) { problemas.push(`Item ${it.item} do lote: não tem componentes.`); continue; }
			const r = casarLinhas(componentes, linhas.filter((l) => !usadas.has(l.sequencia)));
			problemas.push(...r.problemas, ...conferirLinhas(r.linhas));
			r.linhas.forEach((l) => usadas.add(l.sequencia));
			if (r.linhas.length) planos.push({ it, linhas: r.linhas });
		}
		if (problemas.length) {
			throw new ErroTroca(422, `O lote ${lote} não foi finalizado: os itens dele não batem com o pedido ${pedido}. Acerte o pedido, ou exclua o lote e crie a montagem de novo.`, { criar_montagem: true, pedidos: [pedido], problemas });
		}

		const kits = [];
		for (const pl of planos) {
			const unidade = await unidadeDoKit(pl.it.produto, pl.it.quantidade, transaction);
			kits.push({ ...montarKit(pl.linhas, unidade.quantidade), produto: numero(pl.it.produto), unidade, origem: pl.linhas });
		}
		const ficam = linhas.filter((l) => !usadas.has(l.sequencia));
		const item = (l) => ({ sequencia: l.sequencia, produto: l.produto, quantidade: numero(l.quantidade), unitario: numero(l.unitario), desconto: numero(l.desconto), bruto: n2(numero(l.quantidade) * numero(l.unitario)) });
		const produtos = [...ficam.map(item), ...kits.map((k) => ({ sequencia: k.sequencia, produto: k.produto, quantidade: k.quantidade, unitario: k.unitario, desconto: 0, bruto: k.total }))]
			.sort((a, b) => a.sequencia - b.sequencia);
		const servicos = (await consultar(`SELECT SEQUENCIA s, SERVICO v, QUANTIDADE q, UNITARIO u, DESCONTO d FROM ${PRI()}.ser_orca WHERE ORCAMENTO = :pedido`, { pedido }, transaction))
			.map((s) => ({ sequencia: numero(s.s), servico: numero(s.v), quantidade: numero(s.q), unitario: numero(s.u), desconto: numero(s.d), bruto: n2(numero(s.q) * numero(s.u)) }));

		// Impostos pelo serviço único, com a transação do pedido (ou a padrão da empresa, se ele não tem)
		const { codigo: transacao } = transacaoVenda.resolver({ parametro: await transacaoVenda.codigoDoParametro(cab.FILIAL), gravada: cab.TRANSACAO, edicao: true });
		let imp;
		try {
			imp = await gravacao.calcularImpostos(req, { efetivo: cab, produtos, servicos, fiscal: { transacao, presenca: null, consumidor: null }, gravado: cab, transaction });
		} catch (e) {
			if (e.erros) throw new ErroTroca(422, `O lote ${lote} não foi finalizado: não foi possível calcular os impostos do pedido ${pedido}.`, { criar_montagem: true, pedidos: [pedido], problemas: e.erros });
			throw e;
		}
		const anterior = n2(cab.TOTAL_GERAL);
		const novo = n2(imp.totalGeral);
		const mudou = Math.abs(novo - anterior) >= 0.01;
		if (mudou || imp.avisos.length) {
			const chave = `${pedido}:${novo.toFixed(2)}`;
			if (!aceitas.has(chave)) confirmar.push({ chave, pedido, total_anterior: anterior, total_novo: novo, mudou_total: mudou, avisos: imp.avisos });
		}

		// Itens antigos e o que é só deles
		const sequencias = [...usadas];
		for (const tabela of TABELAS_DO_ITEM) {
			if (!(await gravacao.colunasDe(tabela)).has('SEQUENCIA')) continue;
			await executar(`DELETE FROM ${PRI()}.${tabela} WHERE ORCAMENTO = :pedido AND SEQUENCIA IN (:sequencias)`, { pedido, sequencias }, transaction);
		}
		await executar(`DELETE FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :pedido AND SEQUENCIA IN (:sequencias)`, { pedido, sequencias }, transaction);
		for (const k of kits) {
			await gravacao.inserir('pro_orca', {
				ORCAMENTO: pedido, SEQUENCIA: k.sequencia, PRODUTO: k.produto, QUANTIDADE: k.quantidade, UNITARIO: k.unitario, DESCONTO: 0, TOTAL_LIQ: k.total,
				UNIT_ORIG: k.unitario, PRECO_TABELA: k.unitario, TOTAL_MINIMO: 0, CUSTO_MEDIO: k.custo_medio, ULT_CUSTO: k.ult_custo, QTDE_SEPARADA: k.separada,
				UNIDADE: k.unidade.sigla.slice(0, 6), ITEM_UNID: k.unidade.item, FATOR_VAL: k.unidade.fv, FATOR_QTDE: k.unidade.fq,
				APROVADO: k.origem[0].aprovado || 'A', TABELA: numero(k.origem[0].tabela), AMBIENTE: numero(k.origem[0].ambiente), COMPLEMENTO: '', GRADE: 0, PADRONIZADO: 0,
			}, transaction);
		}
		// Separação do pedido: refeita só quando algum item trocado estava separado
		linhas = [...ficam, ...kits.map((k) => ({ ...k, movimentada: 0, faturada: 0 }))];
		const separacao = kits.some((k) => k.origem.some((l) => numero(l.separada) > 0))
			? { SIT_SEPAR: situacaoSeparacao(linhas.map((l) => ({ QUANTIDADE: numero(l.quantidade), QTDE_MOV: numero(l.movimentada), QTDE_SEPARADA: numero(l.separada) }))) } : {};
		await gravacao.atualizar('cad_orca', { ...gravacao.totais(produtos, servicos), TOTAL_GERAL: novo, ...imp.cabecalho, ...separacao }, { CODIGO: pedido }, transaction);
		// Item já faturado mantém os impostos com que saiu na nota
		const faturados = new Set(ficam.filter((l) => numero(l.faturada) > 0 || numero(l.movimentada) > 0).map((l) => l.sequencia));
		await gravacao.gravarImpostosItens(pedido, { ...imp, produtos: new Map([...imp.produtos].filter(([s]) => !faturados.has(s))) }, transaction);

		trocas.push({
			pedido, antes, total_anterior: anterior, total_novo: novo,
			kits: kits.map((k) => ({ produto: k.produto, quantidade: k.quantidade, unidade: k.unidade.sigla, total: k.total, retirados: k.origem.map((l) => ({ sequencia: l.sequencia, produto: l.produto, quantidade: numero(l.quantidade) })) })),
		});
	}

	if (confirmar.length) {
		const varios = confirmar.length > 1;
		throw new ErroTroca(422, `Confirme a troca dos itens ${varios ? 'dos pedidos' : 'do pedido'} ${confirmar.map((c) => c.pedido).join(', ')} pelo produto montado. Nada foi gravado ainda.`, { codigo: 'confirmar_montagem', confirmacoes: confirmar });
	}
	return trocas;
}

/** Depois do commit: histórico de cada pedido e a comissão. Devolve os avisos; falha aqui não desfaz a finalização. */
async function concluir(req, lote, trocas) {
	const auditoria = require('../../utils/auditoria');
	const gravacao = require('../../controllers/vendas/pedido_venda_gravacao').interno;
	const { LOG } = require('../../controllers/vendas/pedido_venda').interno;
	const vendedores = require('./comissao_motor/pedido_vendedores');
	const avisos = [];
	for (const t of trocas) {
		const kits = t.kits.map((k) => `${qtd(k.quantidade)} ${k.unidade} do produto ${k.produto}`).join(' e ');
		const retirados = t.kits.reduce((n, k) => n + k.retirados.length, 0);
		avisos.push(`Pedido ${t.pedido}: ${retirados} ${retirados === 1 ? 'item trocado' : 'itens trocados'} por ${kits}.${Math.abs(t.total_novo - t.total_anterior) >= 0.01 ? ` O total passou de R$ ${moeda(t.total_anterior)} para R$ ${moeda(t.total_novo)}; as parcelas não mudaram.` : ''}`);
		try {
			await auditoria.registrar(req, {
				...LOG, rotulos: { ...LOG.rotulos, ...gravacao.ROTULOS }, entidade: 'Pedido de venda', registroId: t.pedido, acao: 'A', antes: t.antes, depois: await gravacao.resumoParaLog(t.pedido),
				descricao: `nº ${t.pedido}: itens trocados pelo produto montado na finalização do lote de montagem ${lote} (${t.kits.map((k) => `itens ${k.retirados.map((r) => r.sequencia).join(', ')} → produto ${k.produto}`).join('; ')})`,
			});
			const comissao = await vendedores.avisoComissao(t.pedido, { pedido: true });
			if (comissao) avisos.push(comissao);
		} catch (e) {
			console.error('[criar_montagem] registro da troca:', e);
			avisos.push(`Pedido ${t.pedido}: a troca foi gravada, mas o histórico ou a comissão não foi atualizado.`);
		}
	}
	return avisos;
}

module.exports = { ErroTroca, casarLinhas, montarKit, conferirPedido, conferirLinhas, quantidadeBase, lerLinhas, lotesAbertosDoPedido, unidadeDoKit, trocar, concluir };
