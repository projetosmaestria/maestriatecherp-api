const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * "Locado" no cadastro do box (boxes.STATUS_LOCACAO: 1 = locado, 0 = livre), usado pela Imobiliária e pelo Shopping. O
 * mesmo box pode estar nos dois módulos e, no Shopping, em mais de uma empresa: ele só fica livre quando não sobra
 * nenhuma locação ativa em nenhum deles.
 */

const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const semTabela = (e) => (TABELA_AUSENTE.includes(e && (e.original || e).code) ? [] : Promise.reject(e));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction }).catch(semTabela);

/** O box está em locação ativa do Shopping? ignorar: locação que está saindo dele. */
async function locadoNoShopping(box, { ignorar = 0, transaction } = {}) {
	const linhas = await consultar(`SELECT sl.ID_LOCACAO codigo FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO
		WHERE sb.ID_BOX = :box AND sl.ATIVO = 'S' AND sl.ID_LOCACAO <> :ignorar LIMIT 1`, { box, ignorar }, transaction);
	return linhas.length > 0;
}

/** O box está em contrato de locação ativo da Imobiliária? */
async function locadoNaImobiliaria(box, { transaction } = {}) {
	const linhas = await consultar(`SELECT L.ID_LOCACAO codigo FROM locacao_imoveis LI JOIN locacoes L ON L.ID_LOCACAO = LI.LIG_ID_LOCACAO
		WHERE LI.LIG_ID_IMOVEL = :box AND LI.TIPO_IMOVEL = 'B' AND L.ATIVO = 'True' LIMIT 1`, { box }, transaction);
	return linhas.length > 0;
}

const gravar = (box, status, transaction) => principal.query('UPDATE boxes SET STATUS_LOCACAO = :status WHERE ID_BOX = :box', { replacements: { box, status }, transaction });

/** Locação ativa do Shopping: marca os boxes como locados. */
async function marcarLocados(boxes, transaction) {
	for (const box of boxes) await gravar(box, 1, transaction);
}

/** Depois de retirar os boxes de uma locação do Shopping (ou de inativá-la/excluí-la): livres só os que não têm outra ativa. */
async function liberar(boxes, transaction) {
	for (const box of boxes) {
		if (await locadoNoShopping(box, { transaction }) || await locadoNaImobiliaria(box, { transaction })) continue;
		await gravar(box, 0, transaction);
	}
}

module.exports = { locadoNoShopping, locadoNaImobiliaria, marcarLocados, liberar };
