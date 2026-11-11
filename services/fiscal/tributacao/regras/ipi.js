const banco = require('../banco');
const { asc, desc, especifico, prioridade, primeira, texto, numero } = require('./ordenacao');

/*
 * Regra de IPI e II do item — RegraIPIeII_New (uFuncoesRegrasImpostos.pas:125; levantamento 01_regras.md, seção 2).
 *
 * Tabelas (banco público): regras_ipi_ii, itens_regra_ipi_ii (TIPO L localidade, P produto/classe/grupo, O origem,
 * T transação) e itens_regra_ipi_ii_uf (a regra precisa ter a UF de destino ou "*"; regra sem UF nunca casa).
 *
 * Como no desktop:
 * - UF de destino = a do destinatário (sem a UF efetiva do consumidor final presencial sem frete); localidade = código
 *   IBGE da cidade do destino; `DOMINIO` 'I' quando origem ou destino é EX, senão 'N'.
 * - `APLIC_TRANS = 'N'` (não aplicável) vale só quando a operação não tem transação (decisão 12: "N" como o desktop).
 * - Os itens já filtram o TIPO (decisão 11 já atendida no desktop).
 * Diferença do desktop:
 * - O item de transação (TIPO 'T') tem FILIAL e o código da transação é por empresa: aqui exige `FILIAL IN (0, empresa)`
 *   (no desktop a transação 5 de uma empresa casava com a regra feita para a transação 5 de outra).
 * - Campos CHAR(1) vazios usam o padrão de "sem regra" (o desktop lia lixo com `AsString[1]`); TEC nulo = 0.
 */

const SEM_REGRA = Object.freeze({
	regraId: 0,
	credito: 'S',
	cst: '',
	tipoTributacao: 'A',
	aliquota: 0,
	fretePorDentro: false,
	subtrairDescontoBase: false,
	justificativa: '',
	tec: 0,
	classeEnquadramento: '',
	enquadramento: '',
	iiIncideTotalProdutos: true,
});

/**
 * Sentido da regra de IPI/II (NF.pas l. 6846, RecalcTributos): 'E' na entrada que não é devolução e na saída de
 * devolução (devolução de compra repete o sentido da compra); 'S' na saída normal e na entrada de devolução (devolução de
 * venda repete a venda). Decisão 3 da etapa 1 (devolução sem nota de origem: a mesma busca da operação original),
 * conferida na etapa 4 — antes o Node usava o ENT_SAI da transação. Puro.
 */
function sentido(ctx) {
	const t = (ctx && ctx.transacao) || {};
	const entSai = texto(t.entSai) || 'S';
	const devolucao = texto(t.tipo) === 'D';
	return (entSai === 'E' && !devolucao) || (entSai === 'S' && devolucao) ? 'E' : 'S';
}

/** Valores da busca a partir do cabeçalho e do item. Puro. */
function parametros(ctx, item = {}) {
	const p = item.produto || {};
	const origem = ctx.origem || {};
	const destino = ctx.destino || {};
	const exterior = origem.uf === 'EX' || destino.uf === 'EX';
	return {
		entSai: texto(item.entSai) || sentido(ctx),
		dominio: exterior ? 'I' : 'N',
		filial: numero(ctx.empresaId),
		tipoTrans: texto(ctx.transacao && ctx.transacao.tipo) || 'V',
		regimeEmit: texto(origem.regime),
		sufrEmit: texto(origem.suframa) ? 'S' : 'N',
		ativEmit: texto(origem.atividade),
		regimeDest: texto(destino.regime),
		consumidorFinal: texto(ctx.consumidorFinal) || 'N',
		sufrDest: texto(destino.suframa) ? 'S' : 'N',
		ativDest: texto(destino.atividade),
		ufDestino: texto(destino.uf),
		localidade: numero(destino.ibge),
		codTransacao: numero(ctx.transacao && ctx.transacao.codigo),
		produto: numero(p.codigo || item.produtoId),
		grupo: numero(p.grupo),
		subgrupo: numero(p.subgrupo),
		marca: numero(p.marca),
		classe: numero(p.classFiscal),
		origemProduto: numero(p.origem),
		posicaoTipo: numero(p.tipo) + 1,
	};
}

function sql() {
	const PUB = banco.PUB();
	return `SELECT r.CODIGO, r.DOMINIO, r.TIPO_TRANS, r.REGIME_EMIT, r.SUFR_EMIT, r.ATIV_EMIT, r.REGIME_DEST, r.CONSUM_FINAL,
		r.SUFR_DEST, r.ATIV_DEST, r.APLIC_LOCAL, r.APLIC_TRANS, r.APLIC_PROD, r.SUBAPLIC_PROD, r.GRUPO, r.SUBGRUPO, r.MARCA,
		r.CLASS_FISCAL, r.FILIAL, r.CREDITAR_IPI, r.CST_IPI, r.TIPO_TRIBUT_IPI, r.ALIQ_VAL_IPI, r.FRETE_BASE,
		r.SUBTRAI_DESCONTO_BASE_IPI, r.JUST_IPI, r.TEC, r.CLASSE_ENQ, r.ENQ_LEGAL, r.II_INCIDE_TOTAL_PRODUTOS
	FROM ${PUB}.regras_ipi_ii r
	WHERE r.ENT_SAI = :entSai
		AND r.DOMINIO IN ('*', :dominio)
		AND r.FILIAL IN (0, :filial)
		AND r.TIPO_TRANS IN ('*', :tipoTrans)
		AND r.REGIME_EMIT IN ('*', :regimeEmit)
		AND r.SUFR_EMIT IN ('*', :sufrEmit)
		AND r.ATIV_EMIT IN ('*', :ativEmit)
		AND r.REGIME_DEST IN ('*', :regimeDest)
		AND r.CONSUM_FINAL IN ('*', :consumidorFinal)
		AND r.SUFR_DEST IN ('*', :sufrDest)
		AND r.ATIV_DEST IN ('*', :ativDest)
		AND r.CODIGO IN (SELECT u.REGRA_IPI_II_ID FROM ${PUB}.itens_regra_ipi_ii_uf u WHERE u.UF IN ('*', :ufDestino))
		AND (r.APLIC_LOCAL = 'G'
			OR (r.APLIC_LOCAL = 'E' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_ipi_ii i WHERE i.TIPO = 'L' AND i.COD_ITEM = :localidade)))
		AND (r.APLIC_TRANS = 'G'
			OR (r.APLIC_TRANS = 'N' AND :codTransacao = 0)
			OR (r.APLIC_TRANS = 'E' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_ipi_ii i
				WHERE i.TIPO = 'T' AND i.COD_ITEM = :codTransacao AND COALESCE(i.FILIAL, 0) IN (0, :filial))))
		AND (r.APLIC_PROD = 'G'
			OR (r.APLIC_PROD = 'C' AND r.GRUPO IN (0, :grupo) AND r.SUBGRUPO IN (0, :subgrupo) AND r.MARCA IN (0, :marca)
				AND r.CLASS_FISCAL IN (0, :classe) AND COALESCE(r.ORIGEM_CST, -1) IN (-1, :origemProduto)
				AND SUBSTRING(r.TIPO_PROD, :posicaoTipo, 1) = 'S')
			OR (r.APLIC_PROD = 'E' AND (
				(r.SUBAPLIC_PROD = 'P' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_ipi_ii i WHERE i.TIPO = 'P' AND i.COD_ITEM = :produto))
				OR (r.SUBAPLIC_PROD = 'C' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_ipi_ii i WHERE i.TIPO = 'P' AND i.COD_ITEM = :classe))
				OR (r.SUBAPLIC_PROD = 'O' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_ipi_ii i WHERE i.TIPO = 'O' AND i.COD_ITEM = :origemProduto))
				OR (r.SUBAPLIC_PROD = 'G' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_ipi_ii i WHERE i.TIPO = 'P' AND i.COD_ITEM = :grupo)))))`;
}

/** Ordem do desktop: transação, produto, subaplicação, localidade e depois "mais específica primeiro". */
const CRITERIOS = [
	asc((l) => prioridade({ E: 1, C: 2, G: 3 }, 4)(l.APLIC_TRANS)),
	asc((l) => prioridade({ E: 1, C: 2, G: 3 }, 4)(l.APLIC_PROD)),
	asc((l) => prioridade({ P: 1, C: 2, G: 3, S: 4 }, 5)(l.SUBAPLIC_PROD)),
	asc((l) => prioridade({ E: 1 }, 2)(l.APLIC_LOCAL)),
	especifico('DOMINIO'), especifico('TIPO_TRANS'), especifico('REGIME_EMIT'), especifico('SUFR_EMIT'),
	especifico('ATIV_EMIT'), especifico('REGIME_DEST'), especifico('CONSUM_FINAL'), especifico('SUFR_DEST'),
	especifico('ATIV_DEST'),
	desc('GRUPO'), desc('SUBGRUPO'), desc('MARCA'), desc('CLASS_FISCAL'), desc('FILIAL'),
];

/** Escolhe a regra entre as candidatas (já filtradas pelo SQL). Puro. */
function escolher(linhas) {
	return primeira(linhas, CRITERIOS);
}

/** Converte a linha da regra no resultado (ou o padrão "sem regra"). Puro. */
function montar(linha) {
	if (!linha) return { ...SEM_REGRA };
	const letra = (v, padrao) => texto(v).charAt(0) || padrao;
	return {
		regraId: numero(linha.CODIGO),
		credito: letra(linha.CREDITAR_IPI, 'S'),
		cst: texto(linha.CST_IPI),
		tipoTributacao: letra(linha.TIPO_TRIBUT_IPI, 'A') === 'V' ? 'V' : 'A',
		aliquota: numero(linha.ALIQ_VAL_IPI),
		fretePorDentro: letra(linha.FRETE_BASE, 'N') === 'S',
		subtrairDescontoBase: texto(linha.SUBTRAI_DESCONTO_BASE_IPI) === 'S',
		justificativa: String(linha.JUST_IPI || '').trim(),
		tec: numero(linha.TEC),
		classeEnquadramento: texto(linha.CLASSE_ENQ),
		enquadramento: texto(linha.ENQ_LEGAL),
		iiIncideTotalProdutos: texto(linha.II_INCIDE_TOTAL_PRODUTOS) === 'S',
	};
}

/**
 * CST do IPI convertido para o outro sentido (NF.pas l. 22374-22383, carga da nota de origem): entrada (00-49) ↔ saída
 * (50-99), somando ou subtraindo 50. Vazio continua vazio. Puro.
 * @param {string} cst
 * @returns {string}
 */
function inverterCstIpi(cst) {
	const c = texto(cst);
	if (!c) return '';
	const n = Number(c);
	if (!Number.isFinite(n)) return c;
	return String('01234'.includes(c.charAt(0)) ? n + 50 : n - 50).padStart(2, '0');
}

/**
 * Busca a regra de IPI/II do produto.
 * Devolução (sentido da regra diferente do ENT_SAI da transação): a regra é a da operação original e o CST é convertido
 * para o sentido da nota (inverterCstIpi). Diferença do desktop: o RecalcTributos gravava o CST da regra da operação
 * original (ex.: 49 de entrada numa devolução de compra, que é saída); só a carga da nota de origem convertia.
 * @param {object} ctx cabeçalho (contexto.montarCabecalho)
 * @param {object} item `{ produto }` (linha de contexto.carregarProdutos); `entSai` opcional para forçar o sentido
 * @returns {Promise<object>} `{ regraId, credito, cst, tipoTributacao ('A' alíquota % | 'V' valor por unidade), aliquota,
 *   fretePorDentro, subtrairDescontoBase, justificativa, tec (alíquota do II), classeEnquadramento, enquadramento,
 *   iiIncideTotalProdutos }`
 */
async function buscar(ctx, item = {}, { transaction = null } = {}) {
	const p = parametros(ctx, item);
	const linhas = await banco.consultar(sql(), p, transaction);
	const r = montar(escolher(linhas));
	const entSaiNota = texto(ctx && ctx.transacao && ctx.transacao.entSai) || 'S';
	if (!texto(item.entSai) && p.entSai !== entSaiNota && r.cst) r.cst = inverterCstIpi(r.cst);
	return r;
}

module.exports = { buscar, parametros, sentido, inverterCstIpi, escolher, montar, SEM_REGRA, CRITERIOS };
