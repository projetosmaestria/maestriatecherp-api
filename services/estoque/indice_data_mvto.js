/*
 * Dica do índice de data (DATA_MVTO) para consultas de mvto_produtos filtradas por período.
 *
 * Sem ela o MySQL 5.6 costuma cruzar os índices de TIPO e CANCELADA (centenas de milhares de linhas) em vez de partir
 * da data: numa base grande, 4,9 s contra 0,66 s. Base sem o índice (erro 1176) repete a consulta sem a dica.
 */

const DICA = ' FORCE INDEX (DATA_MVTO)';
const INDICE_INEXISTENTE = 1176;

/**
 * Executa `montarSql(dica)` com a dica do índice de data; se a base não tiver o índice, executa de novo sem ela.
 * `usar = false` (ex.: filtro por um produto, quando o índice de PRODUTO é melhor) executa direto sem a dica.
 */
async function consultarComIndiceDeData(consultar, montarSql, params, usar = true) {
	if (!usar) return consultar(montarSql(''), params);
	try {
		return await consultar(montarSql(DICA), params);
	} catch (erro) {
		const errno = erro && (erro.original ? erro.original.errno : erro.errno);
		if (errno !== INDICE_INEXISTENTE) throw erro;
		return consultar(montarSql(''), params);
	}
}

module.exports = { DICA, consultarComIndiceDeData };
