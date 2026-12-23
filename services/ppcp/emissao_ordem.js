const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { mensagem } = require('../../middlewares/permissao_ppcp');

/*
 * Emissão da ordem de produção (relatório fixo ou modelo de documento), como o ImprimeRelatorioLOG do SAX desktop: cada
 * emissão fica em impressao_relatorios e, depois da primeira (no desktop ou na web), a reimpressão exige a 424.10.
 *
 *   const { reimpressao, negado } = await conferir(req, id);   negado = mensagem do 403 (sem gravar nada)
 *   await registrar(req, id, 'SAX Web - Ordem de produção');
 */

const DESCRICAO = 'MaestriaTech - Ordem de produção';

async function conferir(req, id) {
	const [anterior] = await dbPrincipal.query(`SELECT COUNT(*) qtd FROM impressao_relatorios
		WHERE MODULO = 'PCP' AND REGISTRO_ID = :registro AND FILTRO_ID = 'codigo' AND (DESCRICAO_RELATORIO = :descricao OR DESCRICAO_RELATORIO LIKE '%rdem de Produ%')`,
	{ type: QueryTypes.SELECT, replacements: { registro: String(id), descricao: DESCRICAO } }).catch(() => [{ qtd: 0 }]);
	const reimpressao = Number(anterior && anterior.qtd) > 0;
	const negado = reimpressao && !(await helper.verificarPermissao('424.10', req.userId))
		? `O relatório desta ordem de produção já foi emitido.<br><br>${mensagem('424.10')}` : null;
	return { reimpressao, negado };
}

async function registrar(req, id, descricao = DESCRICAO) {
	await dbPrincipal.query(`INSERT INTO impressao_relatorios (USUARIO_ID, MODULO, DESCRICAO_RELATORIO, FR3_ID, DATA_IMPRESSAO, COMPUTADOR, REGISTRO_ID, FILTRO_ID)
		VALUES (:usuario, 'PCP', :descricao, 0, NOW(), 'SAX Web', :registro, 'codigo')`,
	{ replacements: { usuario: Number(req.userId) || 0, descricao: descricao.slice(0, 100), registro: String(id) } })
		.catch((e) => console.error('Ordem de produção: não foi possível registrar a emissão', e.message));
}

module.exports = { DESCRICAO, conferir, registrar };
