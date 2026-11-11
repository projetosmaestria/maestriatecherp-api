const banco = require('../banco');
const { asc, desc, especifico, prioridade, primeira, texto, numero } = require('./ordenacao');

/*
 * Regra do FCP (Fundo de Combate à Pobreza) do item — RegraFCP (uFuncoesRegrasImpostos.pas:1063; levantamento
 * 01_regras.md, seção 7).
 *
 * Tabelas: `regras_fcp` e `itens_regra_fcp` do banco **público** (a função usa a conexão CAD.PUBLICO; a `regras_fcp` do
 * banco principal não é lida pelo cálculo).
 *
 * Como no desktop:
 * - UF de destino direto no cabeçalho da regra (sem tabela de UFs), a do destinatário; o chamador pode informar outra
 *   (`item.ufDestino`) para usar a mesma UF do DIFAL (decisão 6: "FCP do destino").
 * - Contribuinte e atividade do destinatário; consumidor final da operação; sem filtro de empresa.
 * - O desktop só busca a regra quando o item tem ICMS ou ST (NF.pas l. 7100 e 8987): essa condição fica com o chamador.
 * Diferença do desktop:
 * - Itens filtrados por `TIPO = 'P'` (decisão 11): no desktop um item de localidade/transação com o mesmo código casava
 *   como produto.
 * - `ATIVIDADE_EMPRESA` entra no fim da ordem (no desktop ficava fora do ORDER BY: empate sem critério).
 * - `BASE_ALIQUOTA` nula usa a base do ICMS.
 */

/** Valores de `regras_fcp.BASE_ALIQUOTA` (uEnumBaseAliquotaFCP.pas). */
const BASE_ALIQUOTA = Object.freeze({ ICMS: 'BASE_ICMS', ICMSST_DIFAL: 'BASE_ICMSST_DIFAL' });

const SEM_REGRA = Object.freeze({ regraId: 0, aliquota: 0, baseAliquota: BASE_ALIQUOTA.ICMS, somarTotalNota: false });

/** Valores da busca a partir do cabeçalho e do item. Puro. */
function parametros(ctx, item = {}) {
	const p = item.produto || {};
	const destino = ctx.destino || {};
	return {
		tipoTrans: texto(ctx.transacao && ctx.transacao.tipo) || 'V',
		ufDestino: texto(item.ufDestino || destino.uf),
		contribuinte: texto(destino.contribuinte) || 'N',
		consumidorFinal: texto(ctx.consumidorFinal) || 'N',
		atividade: texto(destino.atividade),
		produto: numero(p.codigo || item.produtoId),
		grupo: numero(p.grupo),
		subgrupo: numero(p.subgrupo),
		marca: numero(p.marca),
		classe: numero(p.classFiscal),
		posicaoTipo: numero(p.tipo) + 1,
	};
}

function sql() {
	const PUB = banco.PUB();
	return `SELECT r.CODIGO, r.TIPO_TRANS, r.UF_DEST, r.CONTRIBUINTE, r.CONSUMIDOR_FINAL, r.ATIVIDADE_EMPRESA, r.APLIC_PROD,
		r.SUBAPLIC_PROD, r.GRUPO, r.SUBGRUPO, r.MARCA, r.CLASS_FISCAL, r.ALIQUOTA, r.BASE_ALIQUOTA, r.SOMAR_TOTAL_NOTA
	FROM ${PUB}.regras_fcp r
	WHERE r.TIPO_TRANS IN ('*', :tipoTrans)
		AND r.UF_DEST IN ('*', :ufDestino)
		AND r.CONTRIBUINTE IN ('*', :contribuinte)
		AND r.CONSUMIDOR_FINAL IN ('*', :consumidorFinal)
		AND r.ATIVIDADE_EMPRESA IN ('*', :atividade)
		AND (r.APLIC_PROD = 'G'
			OR (r.APLIC_PROD = 'C' AND r.GRUPO IN (0, :grupo) AND r.SUBGRUPO IN (0, :subgrupo) AND r.MARCA IN (0, :marca)
				AND r.CLASS_FISCAL IN (0, :classe) AND SUBSTRING(r.TIPO_PROD, :posicaoTipo, 1) = 'S')
			OR (r.APLIC_PROD = 'E' AND (
				(r.SUBAPLIC_PROD = 'P' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_fcp i WHERE i.TIPO = 'P' AND i.COD_ITEM = :produto))
				OR (r.SUBAPLIC_PROD = 'C' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_fcp i WHERE i.TIPO = 'P' AND i.COD_ITEM = :classe))
				OR (r.SUBAPLIC_PROD = 'G' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_fcp i WHERE i.TIPO = 'P' AND i.COD_ITEM = :grupo)))))`;
}

const CRITERIOS = [
	asc((l) => prioridade({ E: 1, C: 2, G: 3 }, 4)(l.APLIC_PROD)),
	asc((l) => prioridade({ P: 1, C: 2, G: 3, S: 4 }, 5)(l.SUBAPLIC_PROD)),
	especifico('TIPO_TRANS'), especifico('UF_DEST'),
	desc('GRUPO'), desc('SUBGRUPO'), desc('MARCA'), desc('CLASS_FISCAL'),
	especifico('CONSUMIDOR_FINAL'), especifico('CONTRIBUINTE'),
	especifico('ATIVIDADE_EMPRESA'), // acrescentado no Node
];

/** Escolhe a regra entre as candidatas (já filtradas pelo SQL). Puro. */
function escolher(linhas) {
	return primeira(linhas, CRITERIOS);
}

/** Converte a linha da regra no resultado (ou o padrão "sem regra"). Puro. */
function montar(linha) {
	if (!linha) return { ...SEM_REGRA };
	const base = texto(linha.BASE_ALIQUOTA);
	return {
		regraId: numero(linha.CODIGO),
		aliquota: numero(linha.ALIQUOTA),
		baseAliquota: base === BASE_ALIQUOTA.ICMSST_DIFAL ? BASE_ALIQUOTA.ICMSST_DIFAL : BASE_ALIQUOTA.ICMS,
		somarTotalNota: texto(linha.SOMAR_TOTAL_NOTA) === 'S',
	};
}

/**
 * Busca a regra de FCP do produto.
 * @param {object} ctx cabeçalho (contexto.montarCabecalho)
 * @param {object} item `{ produto }`; `ufDestino` opcional (UF usada no DIFAL)
 * @returns {Promise<object>} `{ regraId, aliquota, baseAliquota ('BASE_ICMS' | 'BASE_ICMSST_DIFAL'), somarTotalNota }`
 */
async function buscar(ctx, item = {}, { transaction = null } = {}) {
	const linhas = await banco.consultar(sql(), parametros(ctx, item), transaction);
	return montar(escolher(linhas));
}

module.exports = { buscar, parametros, escolher, montar, SEM_REGRA, BASE_ALIQUOTA, CRITERIOS };
