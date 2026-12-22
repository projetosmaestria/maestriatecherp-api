const Sequelize = require('sequelize');
const db_financeiro = require('../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Histórico de cobrança automático (desktop: inserirHistoricoDeCobranca, FuncoesFinanceiro.pas): quando a empresa usa
 * "Inserir histórico de cobrança automaticamente", a impressão e o envio do boleto gravam uma linha em hist_cob.
 * Na impressão, com o status configurado na empresa (STATUS_HISTORICO_IMPRIME_BOLETO), grava também o contato no
 * histórico do cliente (cad_clie_auditoria), como o desktop.
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: Sequelize.QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ').slice(0, 19);

async function automatico(filial) {
	const [e] = await consultar(`SELECT HISTORICO_COBRANCA_AUTOMATICO v FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: filial }).catch(() => [null]);
	return t(e && e.v).toUpperCase() === 'S';
}

async function gravar(req, codigo, texto) {
	const momento = agora();
	await db_financeiro.query(`INSERT INTO ${FIN()}.hist_cob (CODIGO_CR, DATA_LANCAMENTO, HORA_LANCAMENTO, historico_cobranca, COD_USUARIO)
		VALUES (:codigo, :data, :hora, :texto, :usuario)`, { replacements: { codigo, data: momento.slice(0, 10), hora: momento.slice(11), texto, usuario: n(req.userId) } });
}

/** Descrição do status da impressão do boleto na empresa ('' quando não há). */
async function statusImpressao(filial) {
	const [s] = await consultar(`SELECT TRIM(s.DESCRICAO) d FROM ${PRI()}.empresas e JOIN ${PUB()}.cad_status s ON s.CODIGO = e.STATUS_HISTORICO_IMPRIME_BOLETO
		WHERE e.FILIAL = :f AND e.STATUS_HISTORICO_IMPRIME_BOLETO > 0`, { f: filial }).catch(() => [null]);
	return t(s && s.d).slice(0, 30);
}

const TEXTO_IMPRESSAO = 'O BOLETO FOI GERADO/IMPRESSO';

/** Impressão dos boletos dos títulos: uma linha por título das empresas com o histórico automático. */
async function impressao(req, titulos) {
	const empresas = new Map();
	let gravados = 0;
	for (const x of titulos) {
		const filial = n(x.filial);
		if (!empresas.has(filial)) {
			const usa = await automatico(filial);
			empresas.set(filial, { usa, status: usa ? await statusImpressao(filial) : '' });
		}
		const e = empresas.get(filial);
		if (!e.usa) continue;
		await gravar(req, n(x.codigo), TEXTO_IMPRESSAO);
		gravados++;
		if (e.status && n(x.cliente) && n(req.userId)) {
			const momento = agora();
			const valor = n(x.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
			await db_financeiro.query(`INSERT INTO ${PUB()}.cad_clie_auditoria (LIG_ID_USUARIO, LIG_ID_CLIENTE, REGISTRO, STATUS, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
				VALUES (:usuario, :cliente, 'True', :status, :mensagem, :data, :hora)`, { replacements: {
				usuario: n(req.userId), cliente: n(x.cliente), status: e.status, data: momento.slice(0, 10), hora: momento.slice(11),
				mensagem: `HISTÓRICO COBRANÇA ${n(x.codigo)}, documento = ${t(x.documento)}, cliente = ${n(x.cliente)} valor = ${valor} Informação: ${TEXTO_IMPRESSAO}`,
			} }).catch((erro) => console.error('Histórico do cliente (impressão do boleto):', erro.message));
		}
	}
	return gravados;
}

module.exports = { automatico, gravar, impressao, TEXTO_IMPRESSAO };
