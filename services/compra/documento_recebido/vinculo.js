const { PRI, consultar, executar } = require('../xml_nota/banco');
const { motivoParaNaoLancar } = require('./regras');

/*
 * Ligação da nota de entrada com o documento recebido (nfe_destinadas): NOTA_FISCAL_CTE_ID e IMPORTOU_XML, as mesmas
 * colunas do desktop. Vale para qualquer nota com a chave (aberta por Documentos recebidos ou com o arquivo XML).
 * Base sem a tabela: nada a ligar.
 */

const semTabela = (e) => /doesn't exist|Unknown column/i.test(String(e && e.message));

/** Motivo de a NF-e da chave não poder ser lançada na empresa ('' = pode, ou não está em Documentos recebidos). */
async function motivoDaChave(chave, filial, tipo = 'NFE') {
	try {
		const [d] = await consultar(`SELECT SITUACAO_NFE S, SITUACAO_MANIFESTO M FROM ${PRI()}.nfe_destinadas WHERE EMPRESA = :filial AND TIPO_NFE = :tipo AND CHAVE_NFE = :chave`, { filial, tipo, chave });
		return d ? motivoParaNaoLancar({ tipo, situacao: d.S, situacao_manifesto: d.M }) : '';
	} catch (e) {
		if (semTabela(e)) return '';
		throw e;
	}
}

/** Marca o documento da chave como lançado na nota. */
async function ligar({ chave, filial, nota, tipo = 'NFE' }, transaction) {
	try {
		await executar(`UPDATE ${PRI()}.nfe_destinadas SET NOTA_FISCAL_CTE_ID = :nota, IMPORTOU_XML = 'S' WHERE EMPRESA = :filial AND TIPO_NFE = :tipo AND CHAVE_NFE = :chave`,
			{ nota, filial, tipo, chave }, transaction);
	} catch (e) {
		if (!semTabela(e)) throw e;
	}
}

/**
 * Nota excluída: o documento volta a ficar sem lançamento. IMPORTOU_XML volta a N só na NF-e sem o XML completo baixado
 * pelo SAX Web: nos demais casos ele também diz que o XML está gravado.
 */
async function soltar(nota, transaction) {
	const desmarcar = (extra) => executar(`UPDATE ${PRI()}.nfe_destinadas n SET n.IMPORTOU_XML = 'N' WHERE n.NOTA_FISCAL_CTE_ID = :nota AND n.TIPO_NFE = 'NFE'${extra}`, { nota }, transaction);
	try {
		try {
			await desmarcar(` AND NOT EXISTS (SELECT 1 FROM ${PRI()}.dfe_documento_xml x WHERE x.NFE_DESTINADAS_ID = n.ID AND x.TIPO = 'COMPLETO')`);
		} catch (e) {
			if (!semTabela(e)) throw e;
			await desmarcar('');
		}
		await executar(`UPDATE ${PRI()}.nfe_destinadas SET NOTA_FISCAL_CTE_ID = NULL WHERE NOTA_FISCAL_CTE_ID = :nota`, { nota }, transaction);
	} catch (e) {
		if (!semTabela(e)) throw e;
	}
}

module.exports = { motivoDaChave, ligar, soltar };
