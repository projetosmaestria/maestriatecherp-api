const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../../databases/sq_financeiro');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Acesso ao banco do serviço de baixa e do caixa/balcão. Toda consulta usa o nome completo da tabela
 * (`${prefixo}_financeiro.tabela`) e roda na conexão da transação recebida (a de quem chama), para a baixa
 * entrar na mesma transação da tela/rotina que chamou.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const conexao = (transaction) => (transaction && transaction.sequelize) || db_financeiro;

/** SELECT: devolve as linhas. */
function consultar(sql, replacements = {}, transaction = null) {
	return conexao(transaction).query(sql, { replacements, type: QueryTypes.SELECT, transaction: transaction || undefined });
}

/** UPDATE/DELETE: devolve as linhas afetadas. */
async function executar(sql, replacements = {}, transaction = null) {
	const [, meta] = await conexao(transaction).query(sql, { replacements, transaction: transaction || undefined });
	if (meta && meta.affectedRows !== undefined) return meta.affectedRows;
	return typeof meta === 'number' ? meta : 0;
}

/** INSERT: devolve o código gerado. */
async function inserir(sql, replacements = {}, transaction = null) {
	const [id] = await conexao(transaction).query(sql, { replacements, type: QueryTypes.INSERT, transaction: transaction || undefined });
	return id;
}

/** Transação própria quando quem chama não mandou uma. */
function emTransacao(transaction, rotina) {
	return transaction ? rotina(transaction) : db_financeiro.transaction((t) => rotina(t));
}

const p2 = (n) => String(n).padStart(2, '0');
/** Data e hora local da API (como o desktop grava). */
function agora() {
	const d = new Date();
	return { data: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, hora: `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` };
}
const competencia = (data) => `${String(data).slice(5, 7)}/${String(data).slice(0, 4)}`;

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
/** Texto só com caracteres ASCII (HISTORICO de ct_pagar/ct_receb é BLOB lido em latin1 pelo desktop). */
const ascii = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '');
const dataValida = (v) => {
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? t : '';
};

/** Erro de regra da baixa/caixa: status HTTP + mensagem para a tela (+ detalhes, ex.: vínculos do 409). */
class ErroBaixa extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const TRAVA_COD_BAIXA = () => `${bancoEmpresa.prefixo()}_saxweb_cod_baixa`;

/**
 * Próximo COD_BAIXA (getProximoCodigoBaixa do desktop): maior código das 5 tabelas de baixa + 1.
 * Use dentro de comTravaCodBaixa para duas baixas simultâneas não pegarem o mesmo código.
 */
async function proximoCodigoBaixa(transaction) {
	const [r] = await consultar(`
		SELECT GREATEST(
			IFNULL((SELECT MAX(COD_BAIXA) FROM ${FIN()}.caixas_mvtos), 0), IFNULL((SELECT MAX(COD_BAIXA) FROM ${FIN()}.contas_mvtos), 0),
			IFNULL((SELECT MAX(COD_BAIXA) FROM ${FIN()}.caixas_cred), 0), IFNULL((SELECT MAX(COD_BAIXA) FROM ${FIN()}.contas_cheques), 0),
			IFNULL((SELECT MAX(COD_BAIXA) FROM ${FIN()}.contas_cred), 0)) + 1 AS proximo
	`, {}, transaction);
	return Number(r && r.proximo) || 1;
}

/** Trava nomeada do COD_BAIXA numa conexão própria (fica presa até o fim do trabalho). */
async function comTravaCodBaixa(trabalho) {
	const trava = await db_principal.transaction();
	try {
		const [r] = await db_principal.query('SELECT GET_LOCK(:nome, 30) AS ok', { type: QueryTypes.SELECT, replacements: { nome: TRAVA_COD_BAIXA() }, transaction: trava });
		if (Number(r.ok) !== 1) throw new ErroBaixa(409, 'Outra baixa está sendo gravada agora. Tente de novo em instantes.');
		return await trabalho();
	} finally {
		await db_principal.query('SELECT RELEASE_LOCK(:nome)', { replacements: { nome: TRAVA_COD_BAIXA() }, transaction: trava }).catch(() => {});
		await trava.commit().catch(() => {});
	}
}

module.exports = {
	FIN, PRI, PUB, consultar, executar, inserir, emTransacao, agora, competencia, r2, moeda, dataBr, ascii, dataValida,
	ErroBaixa, proximoCodigoBaixa, comTravaCodBaixa,
};
