const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');

/*
 * Etapa de uma ordem de produção que pertence à célula de trabalho do usuário (cad_vend.CELULA_TRABALHO).
 * Usada pela leitura do RFID (apontamento) e pela etiqueta: o código de barras da etapa identifica a OP e a etapa
 * no apontamento. Vale uma só etapa: a primeira que ainda não terminou, na ordem de execução; se todas as da célula
 * já terminaram, a primeira delas mesmo assim (a etiqueta continua sendo daquela etapa).
 */

/** Devolve { cod_barras, situacao, finalizada } ou null (célula sem etapa na OP, ou OP/célula inválidas). */
async function etapaDaCelula(opId, celulaId) {
	const producao = Number(opId);
	const celula = Number(celulaId);
	if (!Number.isSafeInteger(producao) || producao <= 0 || !Number.isSafeInteger(celula) || celula <= 0) return null;

	const [etapa] = await dbProducao.query(
		`SELECT TRIM(a.COD_BARRAS) cod_barras, a.SITUACAO situacao
		 FROM apontamento a
		 JOIN operacao_producao op ON op.ID = a.OPERACAO_PRODUCAO_ID
		 WHERE a.PRODUCAO = :producao AND op.COD_CELULA_TER = :celula AND TRIM(COALESCE(a.COD_BARRAS, '')) <> ''
		 ORDER BY (a.SITUACAO = 'FINALIZADO'), a.PRIORIDADE, a.ID_REGISTRO
		 LIMIT 1`,
		{ type: QueryTypes.SELECT, replacements: { producao, celula } }
	);
	if (!etapa || !etapa.cod_barras) return null;
	return { cod_barras: String(etapa.cod_barras), situacao: String(etapa.situacao || ''), finalizada: String(etapa.situacao || '') === 'FINALIZADO' };
}

module.exports = { etapaDaCelula };
