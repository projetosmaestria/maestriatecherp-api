const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const fiscal = require('../sped_fiscal/leiaute');

/*
 * SPED PIS/COFINS (EFD-Contribuições): leiaute por versão, no mesmo formato do SPED Fiscal (services/sped_fiscal/leiaute.js),
 * em tabelas próprias: sped_contrib_leiaute_versao (versão e vigência) e sped_contrib_leiaute (um registro por campo),
 * carregadas por scripts_banco/script_sped_contrib_leiaute.sql, gerado de leiaute/registros.json por
 * scripts/sped_contrib_leiaute_sql.js.
 *
 * Diferenças do SPED Fiscal: a versão é escolhida pela data FINAL do período (Guia Prático, registro 0000, campo 02) e o
 * fim da vigência da última versão é o último dia em que o arquivo existe (28/02/2027 pela decisão do STF de 21/12/2026):
 * se o prazo mudar, muda só a data na tabela.
 */

const PRI = bancoEmpresa.banco('principal');
const VERSAO_BASE = '006';
const SCRIPT = 'scripts_banco/script_sped_contrib_leiaute.sql';
const SEMENTE = () => require('./leiaute/registros.json');
const cache = bancoEmpresa.porEmpresa(() => new Map());
const { ErroLeiaute, montar } = fiscal;
const { iso } = fiscal._interno;
const FIM_ESTOQUE = '2027-06-30'; // último mês do arquivo com o estoque de abertura da CBS (F150)
const br = (d) => d.split('-').reverse().join('/');
const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE/i.test(e.message);

// Ordem dos blocos no arquivo. O P (contribuição previdenciária) só sai se houver registros, e não há nesta versão.
const BLOCOS = ['0', 'A', 'C', 'D', 'F', 'I', 'M', 'P', '1', '9'];
const BLOCOS_OPCIONAIS = ['P'];

/** Versão vigente na data final do período. versoes = [{ cod_ver, inicio, fim }]. */
function versaoPorData(dataFinal, versoes = SEMENTE().versoes) {
	const d = iso(dataFinal);
	if (!d) throw new ErroLeiaute('Data final do período inválida.');
	const v = versoes.find((x) => iso(x.inicio) <= d && (!x.fim || iso(x.fim) >= d));
	if (v) return v.cod_ver;
	const fins = versoes.map((x) => x.fim && iso(x.fim));
	const ultimo = fins.includes(null) || fins.includes(undefined) ? null : [...fins].sort().pop();
	if (ultimo && d > ultimo) throw new ErroLeiaute(`O PIS e a COFINS valem até ${br(ultimo)}: não há SPED PIS/COFINS para o período que termina em ${br(d)}.${d <= FIM_ESTOQUE ? ' O arquivo só com o estoque de abertura da CBS, aceito até junho de 2027, depende da versão de 2027 do programa validador da Receita.' : ''}`);
	throw new ErroLeiaute(`Não há leiaute do SPED PIS/COFINS cadastrado para o período que termina em ${br(d)}.`);
}

const linhasDoArquivo = (dados = SEMENTE()) => fiscal.linhasDoArquivo(dados, VERSAO_BASE);
/** Leiaute com o F150 de 2027, que ainda não está no banco (testes). */
const comEstoque = (codVer) => montar(codVer, [...linhasDoArquivo(), ...linhasDoArquivo(require('./leiaute/f150_2027.json'))]);
/** Leiaute da versão a partir do JSON versionado (testes e conferência do banco). */
const doArquivo = (codVer) => montar(codVer, linhasDoArquivo());

async function consultar(sql) {
	try {
		return await principal.query(sql, { type: QueryTypes.SELECT });
	} catch (e) {
		if (semTabela(e)) throw new ErroLeiaute(`O leiaute do SPED PIS/COFINS não está no banco: aplique o ${SCRIPT}.`);
		throw e;
	}
}

async function versoes() {
	const linhas = await consultar(`SELECT COD_VER cod_ver, DT_INI inicio, DT_FIN fim FROM ${PRI}.sped_contrib_leiaute_versao ORDER BY DT_INI`);
	return linhas.map((v) => ({ cod_ver: v.cod_ver, inicio: iso(v.inicio), fim: v.fim ? iso(v.fim) : null }));
}

/** Leiaute da versão lido do banco, com cache por empresa. */
async function carregar(codVer) {
	const mapa = cache();
	if (mapa.has(codVer)) return mapa.get(codVer);
	const linhas = await consultar(`SELECT REG, BLOCO, NIVEL, REG_PAI, ORDEM_REG, REG_DESCRICAO, CAMPO_NUM, CAMPO, TIPO, TAMANHO, TAMANHO_FIXO,
		DECIMAIS, OBRIGATORIO, OBRIGATORIO_SAIDA, COD_VER_INI, COD_VER_FIM FROM ${PRI}.sped_contrib_leiaute ORDER BY ORDEM_REG, REG, CAMPO_NUM`);
	const leiaute = montar(codVer, linhas);
	if (!leiaute.registros.size) throw new ErroLeiaute(`O leiaute ${codVer} do SPED PIS/COFINS não está carregado no banco: aplique o ${SCRIPT}.`);
	mapa.set(codVer, leiaute);
	return leiaute;
}

/** Versão do período (pela data final) e o leiaute dela, do banco. */
async function doPeriodo(dataFinal) {
	return carregar(versaoPorData(dataFinal, await versoes()));
}

/** Diferenças entre o banco e a semente (conferência depois de aplicar o script). */
async function conferirBanco(codVer) {
	const banco = await carregar(codVer);
	const dif = [];
	for (const [reg, r] of doArquivo(codVer).registros) {
		const b = banco.registros.get(reg);
		if (!b) dif.push({ reg, problema: 'registro ausente no banco' });
		else if (JSON.stringify(b) !== JSON.stringify(r)) dif.push({ reg, problema: 'campos diferentes' });
	}
	return dif;
}

module.exports = { versaoPorData, versoes, carregar, doPeriodo, doArquivo, comEstoque, linhasDoArquivo, conferirBanco, BLOCOS, BLOCOS_OPCIONAIS, VERSAO_BASE, ErroLeiaute, _interno: { cache } };
