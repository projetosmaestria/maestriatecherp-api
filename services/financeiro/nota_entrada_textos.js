const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Complemento e observações do produto na nota de entrada (entrega 7, 23/12/2026; NF.pas: COMPL_PROD e OBS_PROD).
 * O complemento fica em mvto_produtos.COMPLEMENTO e as observações em obs_mvto_prod (TIPO 'F'), como o desktop grava.
 */

const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const LIMITE_OBSERVACOES = 2000;

/** { complemento, observacoes, erros } do item do corpo. Pura. */
function ler(bruto, rotulo) {
	const erros = [];
	const complemento = texto(bruto && bruto.complemento);
	const observacoes = texto(bruto && bruto.observacoes);
	if (complemento.length > 255) erros.push(`${rotulo}: o complemento deve ter até 255 caracteres.`);
	if (observacoes.length > LIMITE_OBSERVACOES) erros.push(`${rotulo}: as observações devem ter até ${LIMITE_OBSERVACOES} caracteres.`);
	return { complemento, observacoes, erros };
}

/** Grava as observações do item. A tabela só aceita uma linha por documento e item: a de outro movimento não é trocada (aviso). */
async function gravarObservacoes(nota, item, observacoes, transaction) {
	if (!observacoes) return [];
	const tabela = `${bancoEmpresa.prefixo()}_principal.obs_mvto_prod`;
	const consultar = async (sql, replacements) => (await transaction.sequelize.query(sql, { replacements, transaction }))[0];
	const [existente] = await consultar(`SELECT CODIGO, TIPO FROM ${tabela} WHERE CHAVE_MVTO = :nota AND ITEM = :item LIMIT 1`, { nota, item });
	if (existente && existente.TIPO !== 'F') return [`Item ${item}: as observações não foram gravadas, porque outro movimento de estoque já usa esse registro.`];
	if (existente) await consultar(`UPDATE ${tabela} SET OBSERVACOES = :observacoes WHERE CODIGO = :codigo`, { observacoes, codigo: existente.CODIGO });
	else await consultar(`INSERT INTO ${tabela} (CHAVE_MVTO, ITEM, TIPO, OBSERVACOES) VALUES (:nota, :item, 'F', :observacoes)`, { nota, item, observacoes });
	return [];
}

module.exports = { ler, gravarObservacoes, LIMITE_OBSERVACOES };
