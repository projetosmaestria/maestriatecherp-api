const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { ErroLeiaute } = require('./leiaute');

/*
 * SPED PIS/COFINS: leitura do que é informado pelo usuário (scripts_banco/script_sped_contrib_apuracao.sql), pela raiz do CNPJ:
 * contas contábeis por CFOP, lançamentos do mês, natureza das receitas sem tributação e saldo dos créditos. A gravação está em
 * cadastro.js. Só leitura.
 */

const PRI = bancoEmpresa.banco('principal');
const SCRIPT = 'scripts_banco/script_sped_contrib_apuracao.sql';
const texto = (v) => String(v ?? '').trim();
const dia = (coluna) => `DATE_FORMAT(${coluna}, '%Y-%m-%d')`;
const DATAS = ['COMPETENCIA', 'COMPETENCIA_FIM', 'DATA_OPERACAO', 'MES_AQUISICAO', 'COMPETENCIA_CREDITO'];

async function consultar(sql, replacements, transaction) {
	try {
		return await principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
	} catch (e) {
		if (/doesn't exist|ER_NO_SUCH_TABLE/i.test(e.message)) throw new ErroLeiaute(`As tabelas da apuração do SPED PIS/COFINS não estão no banco: aplique o ${SCRIPT}.`);
		throw e;
	}
}

/** Contas no formato da opção `contas` (contas.js). */
async function lerContas(raiz) {
	const contas = { receita: 0, credito: 0, cfop: {} };
	for (const l of await consultar(`SELECT TIPO, CFOP, CONTA FROM ${PRI}.sped_contrib_conta WHERE RAIZ_CNPJ = :raiz`, { raiz })) {
		if (texto(l.CFOP)) contas.cfop[texto(l.CFOP)] = Number(l.CONTA);
		else contas[l.TIPO === 'RECEITA' ? 'receita' : 'credito'] = Number(l.CONTA);
	}
	return contas;
}

/** Lançamentos que valem no mês (competencia = 'AAAA-MM-01'), inclusive os que se repetem. */
const lerLancamentos = (raiz, competencia) => consultar(`SELECT l.*, ${DATAS.map((c) => `${dia(`l.${c}`)} ${c}`).join(', ')}
	FROM ${PRI}.sped_contrib_lancamento l WHERE l.RAIZ_CNPJ = :raiz AND l.COMPETENCIA <= :competencia AND IFNULL(l.COMPETENCIA_FIM, l.COMPETENCIA) >= :competencia
	ORDER BY l.FILIAL, l.TIPO, l.ID`, { raiz, competencia });

const lerNaturezas = (raiz) => consultar(`SELECT CST, NCM, NATUREZA, DESCRICAO FROM ${PRI}.sped_contrib_natureza_receita WHERE RAIZ_CNPJ = :raiz`, { raiz });

/** Saldo dos créditos no último arquivo (ou no saldo inicial) antes do mês: { arquivo: 'AAAA-MM-01' | null, linhas }. */
async function lerCreditos(raiz, competencia) {
	const [u] = await consultar(`SELECT ${dia('MAX(COMPETENCIA_ARQUIVO)')} arquivo FROM ${PRI}.sped_contrib_credito WHERE RAIZ_CNPJ = :raiz AND COMPETENCIA_ARQUIVO < :competencia`, { raiz, competencia });
	if (!u || !u.arquivo) return { arquivo: null, linhas: [] };
	const linhas = await consultar(`SELECT ${dia('COMPETENCIA_ORIGEM')} origem, TRIBUTO tributo, CODIGO_CREDITO codigo, VALOR_APURADO apurado, VALOR_DESCONTADO descontado,
		VALOR_RESSARCIDO ressarcido, VALOR_COMPENSADO compensado, VALOR_OUTROS_USOS outros, SALDO saldo
		FROM ${PRI}.sped_contrib_credito WHERE RAIZ_CNPJ = :raiz AND COMPETENCIA_ARQUIVO = :arquivo AND SALDO > 0 ORDER BY COMPETENCIA_ORIGEM, CODIGO_CREDITO`, { raiz, arquivo: u.arquivo });
	return { arquivo: u.arquivo, linhas: linhas.map((l) => ({ ...l, ...Object.fromEntries(['apurado', 'descontado', 'ressarcido', 'compensado', 'outros', 'saldo'].map((c) => [c, Number(l[c]) || 0])) })) };
}

async function ler(raiz, competencia) {
	const [contas, lancamentos, naturezas, creditos] = await Promise.all([lerContas(raiz), lerLancamentos(raiz, competencia), lerNaturezas(raiz), lerCreditos(raiz, competencia)]);
	return { contas, lancamentos, naturezas, creditos };
}

const vazio = () => ({ contas: {}, lancamentos: [], naturezas: [], creditos: { arquivo: null, linhas: [] } });

module.exports = { ler, vazio, lerContas, lerLancamentos, lerNaturezas, lerCreditos, consultar, DATAS };
