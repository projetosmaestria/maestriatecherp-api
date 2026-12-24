const principal = require('../../../databases/sq_principal');

/*
 * Lançamentos enviados em cada lote de exportação (contabil_lote_exportacao_envio). O lançamento alterado volta a ficar
 * pendente (LOTE_EXPORTACAO = 0) e é por aqui que a próxima geração avisa em que lote ele já tinha ido.
 */

const semTabela = (erro) => {
	const codigo = erro && (erro.original || erro.parent || erro).code;
	if (codigo !== 'ER_NO_SUCH_TABLE') throw erro;
	return null; // base sem o script_exportacao_cordilheira.sql: só não guarda o lote anterior
};

/**
 * Guarda o envio dos lançamentos já exportados, inclusive pelo SAX desktop. Chamar na transação, antes de alterar ou
 * excluir os lançamentos. `filtro`: { ids } (lançamentos) ou { lote } (lote contábil).
 */
async function registrar(filtro, transaction) {
	const ids = (filtro.ids || []).map(Number).filter((id) => id > 0);
	if (!ids.length && !(Number(filtro.lote) > 0)) return;
	await principal.query(`INSERT IGNORE INTO contabil_lote_exportacao_envio (ID_LOTE, ID_MVTO, ID_LOTE_CONTABIL, VALOR)
		SELECT LOTE_EXPORTACAO, ID_MVTO, LIG_ID_LOTE, VALOR FROM contabil_lote_mvto
		WHERE LOTE_EXPORTACAO > 0 AND ${ids.length ? 'ID_MVTO IN (:ids)' : 'LIG_ID_LOTE = :lote'}`,
	{ replacements: { ids, lote: Number(filtro.lote) || 0 }, transaction }).catch(semTabela);
}

module.exports = { registrar };
