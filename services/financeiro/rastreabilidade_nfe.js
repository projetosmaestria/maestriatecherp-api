const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Rastro da NF-e (grupo "rastro" do item: nLote, qLote, dFab, dVal) a partir dos lotes do item da nota de saída.
 *
 * O XML da NF-e é montado pelo SAX desktop (VENDAS/NFe.pas, também usado pelo serviço de transmissão que o SAX Web
 * chama em POST /faturamentos/transmitir): ele lê o rastro de mvto_produtos_rastreabilidade com
 * "left join ... on NOTA_FISCAL_ID = CHAVE_MVTO AND ITEM = ITEM" (NFe.pas 6993-7007 e 9144-9151) e põe um rastro por
 * item. No desktop o rastro é digitado à parte (uFrmRastreabilidadeItem, uma linha por item) quando
 * parametros.INFORMAR_RASTREABILIDADE_VENDAS = 'S' (NF.pas 20291, gravação em 31696).
 *
 * Para continuar compatível, o SAX Web grava no máximo UMA linha por item (duas linhas fariam o join repetir o item no
 * XML) e só quando ela é válida para a NF-e (o leiaute exige nLote, qLote, dFab e dVal):
 *   - parâmetro INFORMAR_RASTREABILIDADE_VENDAS = 'S' e item de SAÍDA com lotes (produto com "Controla lote/série");
 *   - um único lote (séries do mesmo lote, com as mesmas datas, contam como um), com o número do lote (série sozinha
 *     não é lote) de até 20 caracteres (NUMERO_LOTE varchar(20)), fabricação e validade cadastradas no lote;
 *   - qLote = quantidade do item (a do documento), como o desktop digita.
 * Fora disso nada é gravado e volta um aviso explicando como informar pelo SAX desktop (Alterar a rastreabilidade).
 * A linha some junto com a nota (chave estrangeira ON DELETE CASCADE em cad_nf).
 */

const P = () => bancoEmpresa.prefixo();
const dataIso = (v) => {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	const t = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};
const qtd = (v) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/**
 * Regra pura: rastro de um item a partir dos lotes dele.
 *   lotes: [{ lote, serie, quantidade, fabricacao, validade }] (cadastro do lote), quantidade: do item, rotulo
 * Devolve { linha: { numeroLote, quantidade, fabricacao, validade } | null, aviso: '' }.
 */
function montarRastro({ lotes = [], quantidade = 0, rotulo = 'O item' } = {}) {
	const comLote = (lotes || []).filter((l) => String(l.lote || '').trim());
	if (!comLote.length) return { linha: null, aviso: '' };
	const comoInformar = 'informe o rastro pelo MaestriaTech desktop (nota fiscal > Alterar a rastreabilidade) antes de transmitir';
	// Séries do mesmo lote (controle "lote e série") contam como um lote só
	const numeros = new Set(comLote.map((l) => `${String(l.lote).trim().toLowerCase()}|${dataIso(l.fabricacao)}|${dataIso(l.validade)}`));
	if (numeros.size > 1 || comLote.length !== (lotes || []).length) {
		return { linha: null, aviso: `${rotulo} saiu de ${numeros.size > 1 ? numeros.size : lotes.length} lotes e a NF-e do MaestriaTech leva um rastro por item: ${comoInformar}.` };
	}
	const l = comLote[0];
	const numeroLote = String(l.lote).trim();
	if (numeroLote.length > 20) return { linha: null, aviso: `${rotulo}: o lote ${numeroLote} tem mais de 20 caracteres (limite do rastro da NF-e); ${comoInformar}.` };
	const fabricacao = dataIso(l.fabricacao);
	const validade = dataIso(l.validade);
	if (!fabricacao || !validade) {
		const falta = [!fabricacao && 'fabricação', !validade && 'validade'].filter(Boolean).join(' e ');
		return { linha: null, aviso: `${rotulo}: o lote ${numeroLote} não tem ${falta} no cadastro e a NF-e exige as duas datas no rastro; ${comoInformar}.` };
	}
	return { linha: { numeroLote, quantidade: Math.round((Number(quantidade) || 0) * 1000) / 1000, fabricacao, validade }, aviso: '' };
}

/** parametros.INFORMAR_RASTREABILIDADE_VENDAS = 'S'? (cache na transação) */
async function ativo(transaction) {
	const estado = transaction.__rastroNfe || (transaction.__rastroNfe = {});
	if (estado.ativo !== undefined) return estado.ativo;
	const [p] = await transaction.sequelize.query(`SELECT INFORMAR_RASTREABILIDADE_VENDAS v FROM ${P()}_principal.parametros LIMIT 1`,
		{ type: QueryTypes.SELECT, transaction }).catch(() => [null]);
	estado.ativo = String((p && p.v) || 'N').toUpperCase() === 'S';
	return estado.ativo;
}

/**
 * Grava o rastro do item (mvto_produtos_rastreabilidade) na mesma transação da nota, quando o parâmetro está ligado.
 *   { nota, item, entSai, quantidade, lotes: [{ lote_serie | loteSerie }] (os gravados pela rotina de estoque), rotulo }
 * Devolve { gravado: bool, aviso: '' }.
 */
async function gravarDoItem({ nota, item, entSai, quantidade, lotes, rotulo }, { transaction }) {
	if (String(entSai || '').toUpperCase() !== 'S' || !Array.isArray(lotes) || !lotes.length) return { gravado: false, aviso: '' };
	if (!(await ativo(transaction))) return { gravado: false, aviso: '' };
	const ids = [...new Set(lotes.map((l) => Number(l.lote_serie || l.loteSerie) || 0).filter(Boolean))];
	if (!ids.length) return { gravado: false, aviso: '' };
	const cadastro = await transaction.sequelize.query(`SELECT CODIGO, TRIM(LOTE) LOTE, TRIM(SERIE) SERIE,
			IF(DATA_FABRIC > '1900-01-01', DATE_FORMAT(DATA_FABRIC, '%Y-%m-%d'), NULL) FABRIC,
			IF(DATA_VALID > '1900-01-01', DATE_FORMAT(DATA_VALID, '%Y-%m-%d'), NULL) VALID
		FROM ${P()}_publico.lotes_series WHERE CODIGO IN (:ids)`, { type: QueryTypes.SELECT, replacements: { ids }, transaction });
	const porId = new Map(cadastro.map((c) => [Number(c.CODIGO), c]));
	const lista = ids.map((id) => porId.get(id)).filter(Boolean).map((c) => ({ lote: c.LOTE, serie: c.SERIE, fabricacao: c.FABRIC, validade: c.VALID }));
	const { linha, aviso } = montarRastro({ lotes: lista, quantidade, rotulo: rotulo || `O item ${item} (quantidade ${qtd(quantidade)})` });
	if (!linha) return { gravado: false, aviso };
	await transaction.sequelize.query(`INSERT INTO ${P()}_principal.mvto_produtos_rastreabilidade
			(NOTA_FISCAL_ID, ITEM, NUMERO_LOTE, QUANTIDADE_LOTE, DATA_FABRICACAO, DATA_VALIDADE)
		VALUES (:nota, :item, :numero, :quantidade, :fabricacao, :validade)`, {
		replacements: { nota: Number(nota), item: Number(item), numero: linha.numeroLote, quantidade: linha.quantidade, fabricacao: linha.fabricacao, validade: linha.validade },
		transaction,
	});
	return { gravado: true, aviso: '' };
}

module.exports = { montarRastro, gravarDoItem, ativo };
