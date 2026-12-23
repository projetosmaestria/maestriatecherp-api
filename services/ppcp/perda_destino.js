const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('../estoque/movimento');
const ajusteEmpenho = require('./ajuste_empenho');

/*
 * Entrada no estoque da perda com produto destino (sucata, retalho ou o produto em que a perda se transformou), no
 * encerramento total da OP — decisões de 23/12/2026 (docs/ppcp_op/perda_produto_destino.md):
 *   - uma entrada (TIPO PED, "entrada da perda", com a chave da OP e o item da perda) para cada perda do ajuste de
 *     empenho cujo produto destino não é o próprio componente; a perda apontada na operação não tem destino;
 *   - quantidade da perda, na unidade base do destino, sem arredondar; no setor do produto acabado;
 *   - sem valor: o custo do produto acabado e o custo médio do destino não mudam;
 *   - destino que controla lote/série entra no lote informado na perda; sem lote, o encerramento é recusado;
 *   - o estorno do encerramento desfaz cada entrada pela rotina única (services/ppcp/ordem_producao_reversao.js).
 * O desktop (Producoes.pas) dá a entrada só da primeira perda da OP, arredondada para número inteiro e sem gravar o
 * movimento.
 */

// mvto_lotes_series.TIPO não tem o PED: o destino que controla lote entra como P, igual ao retalho (services/ppcp/retalho.js)
const tipoDaEntrada = (p) => (p.lote_serie ? 'P' : 'PED');
const PUB = () => bancoEmpresa.banco('publico');
const numero = (v) => Number(v) || 0;

/** Perdas da OP que viram entrada de outro produto, com os dados do destino. */
async function listar(id, t = null) {
	const perdas = (await ajusteEmpenho.lerPerdas(id, t)).filter((p) => p.origem === 'ajuste' && p.quantidade > 0 && p.destino && p.destino !== p.produto);
	if (!perdas.length) return [];
	const produtos = await dbPrincipal.query(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, p.CONTR_LOTE_SERIE lote_serie, p.MARCA marca, p.GRUPO grupo,
		u.SIGLA sigla, u.ITEM item_unid, u.FATOR_VAL fator_val, u.FATOR_QTDE fator_qtde
		FROM ${PUB()}.cad_prod p LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1
		WHERE p.CODIGO IN (:destinos) ORDER BY p.CODIGO, u.ITEM`, { type: QueryTypes.SELECT, replacements: { destinos: [...new Set(perdas.map((p) => p.destino))] }, transaction: t });
	const porCodigo = new Map();
	for (const p of produtos) if (!porCodigo.has(numero(p.codigo))) porCodigo.set(numero(p.codigo), p);
	return perdas.map((p) => {
		const d = porCodigo.get(p.destino);
		return {
			item: p.item, componente: p.produto, componente_descricao: p.descricao, produto: p.destino, descricao: d ? d.descricao : '', quantidade: p.quantidade, lote: p.lote,
			cadastrado: !!d, lote_serie: !!d && String(d.lote_serie || '').toUpperCase() === 'S', unidade: (d && d.sigla) || 'UND',
			marca: numero(d && d.marca), grupo: numero(d && d.grupo), item_unid: numero(d && d.item_unid), fator_val: numero(d && d.fator_val) || 1, fator_qtde: numero(d && d.fator_qtde) || 1,
		};
	});
}

/** O que impede a entrada (textos; vazio = pode encerrar). */
function problemas(perdas) {
	const onde = 'em PPCP > Ajuste de empenho > Motivos de perda';
	return perdas.flatMap((p) => {
		if (!p.cadastrado) return [`O produto destino ${p.produto} da perda ${p.item} não está cadastrado: remova a perda e registre de novo ${onde}.`];
		if (p.lote_serie && !p.lote) return [`O produto destino ${p.produto} - ${p.descricao} controla lote/série e a perda ${p.item} está sem lote: remova a perda e registre de novo com o lote ${onde}.`];
		return [];
	});
}

/** Dá a entrada de cada perda no setor, na transação do encerramento. Devolve os movimentos. */
async function darEntrada(id, perdas, { setor, momento, filial, req = null, transaction }) {
	const movimentos = [];
	for (const p of perdas) {
		const g = await estoque.movimentar({
			chave: id, item: p.item, tipo: tipoDaEntrada(p), entSai: 'E', produto: p.produto, setor, quantidade: p.quantidade,
			unidade: p.unidade, itemUnid: p.item_unid, fatorVal: p.fator_val, fatorQtde: p.fator_qtde, valor: 0, custoMedio: 0, ultCusto: 0,
			dia: momento.dia, hora: momento.hora, complemento: `Perda com destino - Ordem Produção: ${id} (ref. ${p.componente})`,
			documento: { tipo: 'PPCP', chave: id, item: p.item },
			...(p.lote_serie ? { lotes: [{ lote: p.lote, quantidade: p.quantidade, producaoId: id }] } : {}),
		}, { transaction, req, origem: req ? undefined : 'API', filial });
		movimentos.push({ tipo: tipoDaEntrada(p), produto: p.produto, setor, quantidade: p.quantidade, estoque: g.diferenca });
	}
	return movimentos;
}

module.exports = { listar, problemas, darEntrada };
