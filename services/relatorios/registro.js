const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/* Registro das execuções dos relatórios (relatorio_personalizado_execucao), guardado por 90 dias. */

const EXEC = () => `${bancoEmpresa.prefixo()}_principal.relatorio_personalizado_execucao`;
const DIAS_EXECUCAO = 90;
const PREVIA_LENTA_MS = 5000;

/** Uma falha aqui nunca derruba o relatório. A prévia só é anotada quando demora ou falha. */
async function anotar(dados) {
	if (dados.previa && dados.situacao === 'CONCLUIDA' && dados.duracao < PREVIA_LENTA_MS) return;
	try {
		await db_principal.query(`INSERT INTO ${EXEC()} (RELATORIO_ID, FONTE, USUARIO_ID, INICIO, DURACAO_MS, LINHAS, ORIGEM, SITUACAO)
			VALUES (:relatorio, :fonte, :usuario, :inicio, :duracao, :linhas, :origem, :situacao)`, { replacements: dados, type: QueryTypes.INSERT });
		await db_principal.query(`DELETE FROM ${EXEC()} WHERE INICIO < DATE_SUB(NOW(), INTERVAL ${DIAS_EXECUCAO} DAY) LIMIT 500`);
	} catch (erro) { console.error('Meus relatórios: falha ao registrar a execução:', erro.message); }
}

module.exports = { anotar };
