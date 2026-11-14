const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const config = require('./config');
const regras = require('./regras');

/*
 * Avaliação de fornecedores: registro por recebimento (principal.fornecedor_avaliacao_item), uma linha por pedido de
 * compra e categoria de compra, calculada a partir do que o SAX já grava (sem digitação):
 *   - previsão: cad_comp.DATA_RECEB (sem valor ou igual ao dia do pedido = sem previsão, não conta no prazo);
 *   - entrega: fim da primeira conferência do recebimento (xlog.separacao_sessao, TIPO_PEDIDO = 'C') ou, sem ela, a
 *     entrada da primeira nota do pedido (itens_ped_fatur → cad_nf.DATA_SAIDA_ENTRADA) — decisão 5;
 *   - completo: soma do movimentado (pro_comp/ser_comp.QTDE_MOV) ≥ pedido, item a item (unidade base);
 *   - recebido e valor: itens das notas do pedido (mvto_produtos / mvto_servicos);
 *   - rejeitado: devoluções que referenciam essas notas (NF_DEVOLVIDA ou CODIGO_NF_REFERENCIADA);
 *   - divergências: produto da nota fora do pedido, preço unitário diferente do pedido (> 1%) ou quantidade acima;
 *   - avarias e itens fora do pedido: ocorrências da conferência (xlog.separacao_ocorrencia, TIPO_PEDIDO = 'C');
 *   - preço: preço pago × referência = média das cotações do produto nos 12 meses anteriores dos OUTROS fornecedores ou, sem
 *     cotação, o último preço pago a OUTRO fornecedor (nota de compra) — decisão 7; nota pela faixa 'preco'.
 *     Os dois lados são líquidos do desconto (cotação: VALOR - DESCONTO por unidade; nota: VALOR_DESCONTO da linha).
 * A categoria vem do grupo do produto/serviço (Parametrização; sem ligação, a categoria padrão). A justificativa de
 * atraso causado pela empresa (ATRASO_EMPRESA) é preservada ao recalcular. Só pedidos com nota a partir do início.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const XLOG = () => `${P()}_xlog`;
const consultar = (sql, replacements = {}) => db.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db.query(sql, { replacements });
const n = (v) => Number(v) || 0;
const r4 = (v) => Math.round(n(v) * 10000) / 10000;
const fator = (v) => (n(v) > 0 ? n(v) : 1);
const LOTE = 200;

const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400000);
const iso = (v) => {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	return config.dataIso(v);
};

/** Pedidos com nota de entrada a partir do início (ou só os informados / com nota cadastrada desde `alteradosDesde`). */
async function pedidosParaColetar({ inicio, pedidos = null, alteradosDesde = null, fornecedor = null }) {
	const repl = { inicio };
	const filtros = [];
	if (pedidos && pedidos.length) { filtros.push('c.CODIGO IN (:pedidos)'); repl.pedidos = pedidos; }
	if (fornecedor) { filtros.push('c.FORNECEDOR = :fornecedor'); repl.fornecedor = fornecedor; }
	let having = 'MIN(n.DATA_SAIDA_ENTRADA) >= :inicio';
	if (alteradosDesde) {
		repl.alterados = alteradosDesde;
		having += ` AND (MAX(n.DATA_CADASTRO) >= :alterados OR c.CODIGO IN (SELECT s.ORCAMENTO FROM ${XLOG()}.separacao_sessao s
			WHERE s.TIPO_PEDIDO = 'C' AND s.FIM >= :alterados))`;
	}
	return consultar(`
		SELECT c.CODIGO pedido, c.FORNECEDOR fornecedor, c.FILIAL filial,
		       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) prevista,
		       IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d')) data_pedido,
		       DATE_FORMAT(MIN(n.DATA_SAIDA_ENTRADA), '%Y-%m-%d') entrada, MIN(n.CODIGO) nota
		  FROM ${PRI()}.cad_comp c
		  JOIN ${PRI()}.itens_ped_fatur i ON i.PEDIDO = c.CODIGO AND i.COMP_VEND = 'C'
		  JOIN ${PRI()}.cad_nf n ON n.CODIGO = i.FATUR AND n.CANCELADA <> 'S' AND n.DATA_SAIDA_ENTRADA > '1900-01-01'
		 WHERE c.FORNECEDOR > 0${filtros.length ? ` AND ${filtros.join(' AND ')}` : ''}
		 GROUP BY c.CODIGO
		HAVING ${having}`, repl);
}

/** Referência de preço (por unidade base) de um produto/serviço numa data, com cache na coleta. */
function criarReferencias() {
	const cache = new Map();
	return async function referencia({ tipo, codigo, fornecedor, data }) {
		const chave = `${tipo}:${codigo}:${fornecedor}:${String(data).slice(0, 7)}`;
		if (cache.has(chave)) return cache.get(chave);
		const [cot] = await consultar(`SELECT AVG(v.VALOR - v.DESCONTO) media, COUNT(*) qtd
			FROM ${PRI()}.valor_cota v JOIN ${PRI()}.cad_cota k ON k.CODIGO = v.COTACAO
			WHERE v.PROD_SERV = :tipo AND v.COD_PROD_SERV = :codigo AND v.VALOR - v.DESCONTO > 0 AND v.FORNECEDOR <> :fornecedor
			  AND k.DATA_CADASTRO BETWEEN DATE_SUB(:data, INTERVAL 12 MONTH) AND :data`, { tipo, codigo, fornecedor, data });
		let r = null;
		if (cot && n(cot.qtd) > 0 && n(cot.media) > 0) r = { valor: n(cot.media), origem: 'cotacao' };
		else if (tipo === 'P') {
			const [u] = await consultar(`SELECT (mp.VALOR_UNITARIO - IF(mp.QUANTIDADE > 0, mp.VALOR_DESCONTO / mp.QUANTIDADE, 0)) / IF(mp.FATOR_QTDE > 0, mp.FATOR_QTDE, 1) valor
				FROM ${PRI()}.mvto_produtos mp
				JOIN ${PRI()}.cad_nf n ON n.CODIGO = mp.CHAVE_MVTO AND n.CANCELADA <> 'S'
				JOIN ${PRI()}.transacoes t ON t.CODIGO = n.TRANSACAO AND t.TIPO = 'C' AND t.ENT_SAI = 'E'
				WHERE mp.PRODUTO = :codigo AND mp.TIPO = 'F' AND mp.CANCELADA <> 'S' AND mp.VALOR_UNITARIO > 0
				  AND n.CODIGO_CLI_FOR <> :fornecedor AND n.DATA_SAIDA_ENTRADA < :data
				ORDER BY n.DATA_SAIDA_ENTRADA DESC, n.CODIGO DESC LIMIT 1`, { codigo, fornecedor, data });
			if (u && n(u.valor) > 0) r = { valor: n(u.valor), origem: 'ultima_compra' };
		} else {
			const [u] = await consultar(`SELECT ms.VALOR_UNITARIO - IF(ms.QUANTIDADE > 0, ms.VALOR_DESCONTO / ms.QUANTIDADE, 0) valor
				FROM ${PRI()}.mvto_servicos ms
				JOIN ${PRI()}.cad_nf n ON n.CODIGO = ms.CHAVE_MVTO AND n.CANCELADA <> 'S'
				JOIN ${PRI()}.transacoes t ON t.CODIGO = n.TRANSACAO AND t.TIPO = 'C' AND t.ENT_SAI = 'E'
				WHERE ms.SERVICO = :codigo AND ms.CANCELADA <> 'S' AND ms.VALOR_UNITARIO > 0
				  AND n.CODIGO_CLI_FOR <> :fornecedor AND n.DATA_SAIDA_ENTRADA < :data
				ORDER BY n.DATA_SAIDA_ENTRADA DESC, n.CODIGO DESC LIMIT 1`, { codigo, fornecedor, data });
			if (u && n(u.valor) > 0) r = { valor: n(u.valor), origem: 'ultima_compra' };
		}
		cache.set(chave, r);
		return r;
	};
}

/** Monta os registros (um por categoria) de um lote de pedidos. */
async function montar(lista, ctx) {
	const pedidos = lista.map((p) => Number(p.pedido));
	const [itensP, itensS, notasPedido, conferencias, ocorr] = await Promise.all([
		consultar(`SELECT pc.ORDEM pedido, pc.PRODUTO codigo, pc.QUANTIDADE qtd, pc.QTDE_MOV mov, pc.UNITARIO unitario, pc.FATOR_QTDE fator, cp.GRUPO grupo
			FROM ${PRI()}.pro_comp pc LEFT JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = pc.PRODUTO
			WHERE pc.ORDEM IN (:pedidos) AND pc.APROVADO = 'A'`, { pedidos }),
		consultar(`SELECT sc.ORDEM pedido, sc.SERVICO codigo, sc.QUANTIDADE qtd, sc.QTDE_MOV mov, sc.UNITARIO unitario, cs.GRUPO grupo
			FROM ${PRI()}.ser_comp sc LEFT JOIN ${PUB()}.cad_serv cs ON cs.CODIGO = sc.SERVICO
			WHERE sc.ORDEM IN (:pedidos) AND sc.APROVADO = 'A'`, { pedidos }),
		consultar(`SELECT DISTINCT i.PEDIDO pedido, n.CODIGO nota, DATE_FORMAT(n.DATA_SAIDA_ENTRADA, '%Y-%m-%d') data
			FROM ${PRI()}.itens_ped_fatur i JOIN ${PRI()}.cad_nf n ON n.CODIGO = i.FATUR AND n.CANCELADA <> 'S'
			WHERE i.COMP_VEND = 'C' AND i.PEDIDO IN (:pedidos)`, { pedidos }),
		consultar(`SELECT ORCAMENTO pedido, DATE_FORMAT(MIN(FIM), '%Y-%m-%d') data FROM ${XLOG()}.separacao_sessao
			WHERE TIPO_PEDIDO = 'C' AND RESULTADO IN ('I', 'P') AND FIM IS NOT NULL AND ORCAMENTO IN (:pedidos) GROUP BY ORCAMENTO`, { pedidos }).catch(() => []),
		consultar(`SELECT o.ORCAMENTO pedido, o.PRODUTO produto, o.TIPO tipo, COUNT(*) qtd, MAX(cp.GRUPO) grupo FROM ${XLOG()}.separacao_ocorrencia o
			LEFT JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = o.PRODUTO AND o.PRODUTO > 0
			WHERE o.TIPO_PEDIDO = 'C' AND o.TIPO IN ('AVARIA', 'FORA_DO_PEDIDO') AND o.ORCAMENTO IN (:pedidos) GROUP BY o.ORCAMENTO, o.PRODUTO, o.TIPO`, { pedidos }).catch(() => []),
	]);
	const notas = [...new Set(notasPedido.map((x) => Number(x.nota)))];
	const [nfP, nfS, devol] = notas.length ? await Promise.all([
		consultar(`SELECT mp.CHAVE_MVTO nota, mp.PRODUTO codigo, mp.QUANTIDADE qtd, mp.FATOR_QTDE fator, mp.VALOR_UNITARIO unitario, mp.VALOR_DESCONTO desconto, cp.GRUPO grupo
			FROM ${PRI()}.mvto_produtos mp LEFT JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = mp.PRODUTO
			WHERE mp.CHAVE_MVTO IN (:notas) AND mp.TIPO = 'F' AND mp.CANCELADA <> 'S'`, { notas }),
		consultar(`SELECT ms.CHAVE_MVTO nota, ms.SERVICO codigo, ms.QUANTIDADE qtd, ms.VALOR_UNITARIO unitario, ms.VALOR_DESCONTO desconto, cs.GRUPO grupo
			FROM ${PRI()}.mvto_servicos ms LEFT JOIN ${PUB()}.cad_serv cs ON cs.CODIGO = ms.SERVICO
			WHERE ms.CHAVE_MVTO IN (:notas) AND ms.CANCELADA <> 'S'`, { notas }).catch(() => []),
		consultar(`SELECT COALESCE(NULLIF(mp.CODIGO_NF_REFERENCIADA, 0), n.NF_DEVOLVIDA) origem, mp.PRODUTO codigo,
				SUM(mp.QUANTIDADE * IF(mp.FATOR_QTDE > 0, mp.FATOR_QTDE, 1)) qtd
			FROM ${PRI()}.mvto_produtos mp JOIN ${PRI()}.cad_nf n ON n.CODIGO = mp.CHAVE_MVTO AND n.CANCELADA <> 'S'
			WHERE mp.TIPO = 'F' AND mp.CANCELADA <> 'S' AND n.CODIGO NOT IN (:notas)
			  AND (n.NF_DEVOLVIDA IN (:notas) OR mp.CODIGO_NF_REFERENCIADA IN (:notas))
			GROUP BY origem, mp.PRODUTO`, { notas }),
	]) : [[], [], []];

	const registros = [];
	for (const p of lista) {
		const pedido = Number(p.pedido);
		const notasDoPedido = notasPedido.filter((x) => Number(x.pedido) === pedido).map((x) => Number(x.nota));
		const conf = conferencias.find((x) => Number(x.pedido) === pedido);
		const entrega = (conf && conf.data) || p.entrada;
		const prevista = p.prevista && p.prevista > p.data_pedido ? p.prevista : null;
		const atraso = prevista ? Math.max(0, diasEntre(prevista, entrega)) : 0;
		const doPedido = [
			...itensP.filter((x) => Number(x.pedido) === pedido).map((x) => ({ ...x, tipo: 'P' })),
			...itensS.filter((x) => Number(x.pedido) === pedido).map((x) => ({ ...x, tipo: 'S', fator: 1 })),
		];
		const daNota = [
			...nfP.filter((x) => notasDoPedido.includes(Number(x.nota))).map((x) => ({ ...x, tipo: 'P' })),
			...nfS.filter((x) => notasDoPedido.includes(Number(x.nota))).map((x) => ({ ...x, tipo: 'S', fator: 1 })),
		];
		const categorias = new Map();
		const cat = (tipo, grupo) => {
			const id = ctx.mapa.categoriaDe(tipo, grupo);
			if (!categorias.has(id)) {
				categorias.set(id, {
					pedida: 0, recebida: 0, rejeitada: 0, completoBase: 0, completoMov: 0, itens: new Set(), divergentes: new Set(),
					avarias: 0, fora: 0, valor: 0, preco: [],
				});
			}
			return categorias.get(id);
		};
		// Pedido: quantidade e completo (por item, unidade base)
		for (const it of doPedido) {
			const c = cat(it.tipo, it.grupo);
			const q = n(it.qtd) * fator(it.fator);
			c.pedida += q;
			c.completoBase += q;
			c.completoMov += Math.min(q, n(it.mov) * fator(it.fator));
		}
		// Nota: recebido, valor, divergência e preço
		const somaNota = new Map();
		for (const it of daNota) {
			const c = cat(it.tipo, it.grupo);
			const q = n(it.qtd) * fator(it.fator);
			const chave = `${it.tipo}:${it.codigo}`;
			c.recebida += q;
			c.valor += n(it.qtd) * n(it.unitario);
			c.itens.add(chave);
			somaNota.set(chave, (somaNota.get(chave) || 0) + q);
			const ped = doPedido.find((x) => x.tipo === it.tipo && Number(x.codigo) === Number(it.codigo));
			const unitBase = n(it.unitario) / fator(it.fator);
			if (!ped) c.divergentes.add(chave);
			else {
				const pedBase = n(ped.unitario) / fator(ped.fator);
				if (pedBase > 0 && Math.abs(unitBase - pedBase) / pedBase > 0.01) c.divergentes.add(chave);
			}
			// Preço pago líquido do desconto da nota (o desconto do item é o total da linha), como a referência.
			const liquido = n(it.qtd) > 0 ? n(it.unitario) - n(it.desconto) / n(it.qtd) : n(it.unitario);
			const liquidoBase = liquido / fator(it.fator);
			if (liquidoBase > 0) {
				const ref = await ctx.referencia({ tipo: it.tipo, codigo: Number(it.codigo), fornecedor: Number(p.fornecedor), data: entrega });
				if (ref) c.preco.push({ valor: n(it.qtd) * liquido, relativo: (liquidoBase / ref.valor) * 100 });
			}
		}
		for (const [chave, q] of somaNota) {
			const [tipo, codigo] = chave.split(':');
			const ped = doPedido.filter((x) => x.tipo === tipo && Number(x.codigo) === Number(codigo)).reduce((s, x) => s + n(x.qtd) * fator(x.fator), 0);
			const it = daNota.find((x) => `${x.tipo}:${x.codigo}` === chave);
			if (ped > 0 && q > ped * 1.001) cat(it.tipo, it.grupo).divergentes.add(chave);
		}
		// Devoluções (rejeitado)
		for (const d of devol.filter((x) => notasDoPedido.includes(Number(x.origem)))) {
			const it = daNota.find((x) => x.tipo === 'P' && Number(x.codigo) === Number(d.codigo)) || doPedido.find((x) => x.tipo === 'P' && Number(x.codigo) === Number(d.codigo));
			cat('P', it ? it.grupo : 0).rejeitada += n(d.qtd);
		}
		// Conferência: avarias e itens fora do pedido
		// A ocorrência vai para a categoria do produto lido (grupo do cadastro); se o pedido não tem essa categoria, para a
		// primeira categoria do pedido — nunca cria um recebimento novo só por causa dela
		for (const o of ocorr.filter((x) => Number(x.pedido) === pedido)) {
			if (!categorias.size) break;
			const idProduto = ctx.mapa.categoriaDe('P', o.grupo);
			const c = categorias.get(idProduto) || categorias.values().next().value;
			if (o.tipo === 'AVARIA') c.avarias += n(o.qtd);
			else c.fora += n(o.qtd);
		}
		for (const [categoria, c] of categorias) {
			const precoBase = c.preco.reduce((s, x) => s + Math.max(x.valor, 0.01), 0);
			const relativo = c.preco.length ? c.preco.reduce((s, x) => s + Math.max(x.valor, 0.01) * x.relativo, 0) / precoBase : null;
			registros.push({
				fornecedor: Number(p.fornecedor), filial: Number(p.filial) || 0, pedido, nota: Number(p.nota), categoria,
				prevista, entrega, origem: conf && conf.data ? 'C' : 'N', atraso, no_prazo: prevista ? (atraso <= 0 ? 'S' : 'N') : 'S',
				pedida: r4(c.pedida), recebida: r4(c.recebida), rejeitada: r4(c.rejeitada),
				completo: c.completoBase > 0 && c.completoMov / c.completoBase >= 0.999 ? 'S' : 'N',
				itens: c.itens.size, divergentes: c.divergentes.size, avarias: c.avarias, fora: c.fora, valor: Math.round(c.valor * 100) / 100,
				preco_relativo: relativo === null ? null : Math.round(relativo * 100) / 100,
				nota_preco: relativo === null ? null : regras.notaPreco(relativo, ctx.faixas.preco),
			});
		}
	}
	return registros;
}

async function gravar(registros, pedidos) {
	for (const r of registros) {
		await executar(`INSERT INTO ${PRI()}.fornecedor_avaliacao_item
			(FORNECEDOR, FILIAL, PEDIDO, NOTA, CATEGORIA_ID, DATA_PREVISTA, DATA_ENTREGA, ORIGEM_ENTREGA, DIAS_ATRASO, NO_PRAZO,
			 QTD_PEDIDA, QTD_RECEBIDA, QTD_REJEITADA, COMPLETO, ITENS, ITENS_DIVERGENTES, AVARIAS, FORA_PEDIDO, VALOR, NOTA_PRECO,
			 PRECO_RELATIVO, CALCULADO_EM)
			VALUES (:fornecedor, :filial, :pedido, :nota, :categoria, :prevista, :entrega, :origem, :atraso, :no_prazo,
			 :pedida, :recebida, :rejeitada, :completo, :itens, :divergentes, :avarias, :fora, :valor, :nota_preco, :preco_relativo, NOW())
			ON DUPLICATE KEY UPDATE FORNECEDOR = VALUES(FORNECEDOR), FILIAL = VALUES(FILIAL), NOTA = VALUES(NOTA),
			 DATA_PREVISTA = VALUES(DATA_PREVISTA), DATA_ENTREGA = VALUES(DATA_ENTREGA), ORIGEM_ENTREGA = VALUES(ORIGEM_ENTREGA),
			 DIAS_ATRASO = VALUES(DIAS_ATRASO), NO_PRAZO = VALUES(NO_PRAZO), QTD_PEDIDA = VALUES(QTD_PEDIDA),
			 QTD_RECEBIDA = VALUES(QTD_RECEBIDA), QTD_REJEITADA = VALUES(QTD_REJEITADA), COMPLETO = VALUES(COMPLETO),
			 ITENS = VALUES(ITENS), ITENS_DIVERGENTES = VALUES(ITENS_DIVERGENTES), AVARIAS = VALUES(AVARIAS),
			 FORA_PEDIDO = VALUES(FORA_PEDIDO), VALOR = VALUES(VALOR), NOTA_PRECO = VALUES(NOTA_PRECO),
			 PRECO_RELATIVO = VALUES(PRECO_RELATIVO), CALCULADO_EM = VALUES(CALCULADO_EM)`, r);
	}
	// Categoria que deixou de existir no pedido (item reprovado, grupo trocado) sai
	for (const pedido of pedidos) {
		const cats = registros.filter((r) => r.pedido === pedido).map((r) => r.categoria);
		await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_item WHERE PEDIDO = :pedido${cats.length ? ' AND CATEGORIA_ID NOT IN (:cats)' : ''}`, { pedido, cats });
	}
}

/**
 * Coleta os recebimentos. { pedidos, fornecedor, alteradosDesde (AAAA-MM-DD HH:MM:SS) }. Sem a avaliação ligada ou sem
 * a data de início, não faz nada. Devolve { pedidos, registros, fornecedores }.
 */
async function coletar(opcoes = {}) {
	const par = await config.parametros();
	if (!par.ativa || !par.inicio) return { pedidos: 0, registros: 0, fornecedores: [] };
	const param = await config.parametrizacao();
	const ctx = { mapa: config.mapaCategorias(param), faixas: param.faixas, referencia: criarReferencias() };
	const lista = await pedidosParaColetar({ inicio: par.inicio, ...opcoes });
	let total = 0;
	// Coleta completa: recebimento cujo pedido não tem mais nota válida desde o início (nota cancelada, pedido apagado,
	// fornecedor trocado) sai da avaliação
	if (!opcoes.pedidos && !opcoes.alteradosDesde && !opcoes.fornecedor) {
		const validos = lista.map((p) => Number(p.pedido));
		await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_item${validos.length ? ' WHERE PEDIDO NOT IN (:validos)' : ''}`, { validos });
	}
	for (let i = 0; i < lista.length; i += LOTE) {
		const lote = lista.slice(i, i + LOTE);
		const registros = await montar(lote, ctx);
		await gravar(registros, lote.map((p) => Number(p.pedido)));
		total += registros.length;
	}
	return { pedidos: lista.length, registros: total, fornecedores: [...new Set(lista.map((p) => Number(p.fornecedor)))] };
}

module.exports = { coletar, montar, iso };
