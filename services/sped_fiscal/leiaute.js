const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * SPED Fiscal (EFD ICMS/IPI): leiaute por versão (decisão 2 da etapa 2, docs/sped_fiscal/motor.md).
 *
 * O leiaute de cada versão (020 para 2026, 021 a partir de 01/01/2027) fica no banco principal, nas tabelas
 * sped_leiaute_versao (código e vigência) e sped_leiaute (um registro por campo: tipo, tamanho, decimais,
 * obrigatoriedade, versão inicial e final), criadas e carregadas por scripts_banco/script_sped_leiaute.sql. O script é
 * gerado de services/sped_fiscal/leiaute/registros.json (semente versionada, usada também nos testes) por
 * scripts/sped_leiaute_sql.js.
 *
 * A versão é escolhida pela data inicial do período (vigência), não pelo ano.
 *
 * Formato devolvido por carregar()/doArquivo():
 *   { codVer, registros: Map<REG, { reg, bloco, nivel, pai, ordem, descricao, campos: [campo] }>,
 *     camposConhecidos: Map<REG, Set<nome>> (todos os campos do registro em qualquer versão) }
 *   campo = { n, campo, tipo 'C'|'N', tam, fixo, dec, obrig 'O'|'OC'|'N', obrigSaida (ou null) }
 */

const PRI = bancoEmpresa.banco('principal');
const SEMENTE = () => require('./leiaute/registros.json');
const cache = bancoEmpresa.porEmpresa(() => new Map());

class ErroLeiaute extends Error {
	constructor(message) {
		super(message);
		this.tipo = 'leiaute';
	}
}

const iso = (d) => {
	if (d instanceof Date) return d.toISOString().slice(0, 10);
	const t = String(d ?? '').trim();
	const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	if (!m) return null;
	return t.includes('/') ? `${m[3]}-${m[2]}-${m[1]}` : `${m[1]}-${m[2]}-${m[3]}`;
};

/** Versão vigente na data inicial do período. versoes = [{ cod_ver, inicio, fim }]. */
function versaoPorData(dataInicial, versoes = SEMENTE().versoes) {
	const d = iso(dataInicial);
	if (!d) throw new ErroLeiaute('Data inicial do período inválida.');
	const v = versoes.find((x) => iso(x.inicio) <= d && (!x.fim || iso(x.fim) >= d));
	if (!v) throw new ErroLeiaute(`Não há leiaute do SPED Fiscal cadastrado para o período que começa em ${d.split('-').reverse().join('/')}.`);
	return v.cod_ver;
}

const vale = (codVer, desde, ate) => desde <= codVer && (!ate || ate >= codVer);

/** Monta o leiaute de uma versão a partir de linhas no formato da tabela sped_leiaute. */
function montar(codVer, linhas) {
	const registros = new Map();
	const camposConhecidos = new Map();
	for (const l of linhas) {
		if (!camposConhecidos.has(l.REG)) camposConhecidos.set(l.REG, new Set());
		camposConhecidos.get(l.REG).add(l.CAMPO);
		if (!vale(codVer, l.COD_VER_INI, l.COD_VER_FIM)) continue;
		if (!registros.has(l.REG)) {
			registros.set(l.REG, { reg: l.REG, bloco: l.BLOCO, nivel: Number(l.NIVEL), pai: l.REG_PAI || null, ordem: Number(l.ORDEM_REG),
				descricao: l.REG_DESCRICAO || '', campos: [] });
		}
		registros.get(l.REG).campos.push({
			n: Number(l.CAMPO_NUM), campo: l.CAMPO, tipo: l.TIPO, tam: l.TAMANHO === null || l.TAMANHO === undefined ? null : Number(l.TAMANHO),
			fixo: l.TAMANHO_FIXO === 'S', dec: l.DECIMAIS === null || l.DECIMAIS === undefined ? null : Number(l.DECIMAIS),
			obrig: l.OBRIGATORIO, obrigSaida: l.OBRIGATORIO_SAIDA || null,
		});
	}
	for (const r of registros.values()) {
		r.campos.sort((a, b) => a.n - b.n);
		const nums = r.campos.map((c) => c.n);
		if (nums.some((n, i) => n !== i + 1)) throw new ErroLeiaute(`Leiaute ${codVer}: os campos do registro ${r.reg} não estão numerados em sequência (${nums.join(', ')}).`);
	}
	return { codVer, registros, camposConhecidos };
}

/** Linhas no formato da tabela a partir do JSON (semente). */
function linhasDoArquivo(dados = SEMENTE(), versaoBase = '020') {
	const linhas = [];
	for (const r of dados.registros) {
		for (const c of r.campos) {
			linhas.push({ REG: r.reg, BLOCO: r.bloco, NIVEL: r.nivel, REG_PAI: r.pai, ORDEM_REG: r.ordem, REG_DESCRICAO: r.descricao,
				CAMPO_NUM: c.n, CAMPO: c.campo, TIPO: c.tipo, TAMANHO: c.tam, TAMANHO_FIXO: c.fixo ? 'S' : 'N', DECIMAIS: c.dec,
				OBRIGATORIO: c.obrig, OBRIGATORIO_SAIDA: c.obrig_saida || null, COD_VER_INI: c.desde || versaoBase, COD_VER_FIM: c.ate || null });
		}
	}
	return linhas;
}

/** Leiaute da versão a partir do JSON versionado (testes e conferência do banco). */
const doArquivo = (codVer) => montar(codVer, linhasDoArquivo());

/** Versões cadastradas no banco (sped_leiaute_versao). */
async function versoes() {
	try {
		const linhas = await principal.query(`SELECT COD_VER cod_ver, DT_INI inicio, DT_FIN fim FROM ${PRI}.sped_leiaute_versao ORDER BY DT_INI`, { type: QueryTypes.SELECT });
		return linhas.map((v) => ({ cod_ver: v.cod_ver, inicio: iso(v.inicio), fim: v.fim ? iso(v.fim) : null }));
	} catch (e) {
		if (/doesn't exist|ER_NO_SUCH_TABLE/i.test(e.message)) throw new ErroLeiaute('O leiaute do SPED Fiscal não está no banco: aplique o scripts_banco/script_sped_leiaute.sql.');
		throw e;
	}
}

/** Leiaute da versão lido do banco (sped_leiaute), com cache por empresa. */
async function carregar(codVer) {
	const mapa = cache();
	if (mapa.has(codVer)) return mapa.get(codVer);
	let linhas;
	try {
		linhas = await principal.query(`SELECT REG, BLOCO, NIVEL, REG_PAI, ORDEM_REG, REG_DESCRICAO, CAMPO_NUM, CAMPO, TIPO, TAMANHO, TAMANHO_FIXO,
			DECIMAIS, OBRIGATORIO, OBRIGATORIO_SAIDA, COD_VER_INI, COD_VER_FIM FROM ${PRI}.sped_leiaute ORDER BY ORDEM_REG, REG, CAMPO_NUM`, { type: QueryTypes.SELECT });
	} catch (e) {
		if (/doesn't exist|ER_NO_SUCH_TABLE/i.test(e.message)) throw new ErroLeiaute('O leiaute do SPED Fiscal não está no banco: aplique o scripts_banco/script_sped_leiaute.sql.');
		throw e;
	}
	const leiaute = montar(codVer, linhas);
	if (!leiaute.registros.size) throw new ErroLeiaute(`O leiaute ${codVer} do SPED Fiscal não está carregado no banco.`);
	mapa.set(codVer, leiaute);
	return leiaute;
}

/** Versão do período e o leiaute dela, do banco. */
async function doPeriodo(dataInicial) {
	const codVer = versaoPorData(dataInicial, await versoes());
	return carregar(codVer);
}

/** Diferenças entre o banco e a semente (conferência depois de aplicar o script). */
async function conferirBanco(codVer) {
	const banco = await carregar(codVer);
	const arquivo = doArquivo(codVer);
	const dif = [];
	const chave = (c) => JSON.stringify([c.campo, c.tipo, c.tam, c.fixo, c.dec, c.obrig, c.obrigSaida]);
	for (const [reg, r] of arquivo.registros) {
		const b = banco.registros.get(reg);
		if (!b) { dif.push({ reg, problema: 'registro ausente no banco' }); continue; }
		r.campos.forEach((c, i) => { if (!b.campos[i] || chave(b.campos[i]) !== chave(c)) dif.push({ reg, campo: c.campo, problema: 'campo diferente' }); });
		if (b.campos.length > r.campos.length) dif.push({ reg, problema: 'campos a mais no banco' });
	}
	return dif;
}

module.exports = { versaoPorData, carregar, doPeriodo, doArquivo, versoes, montar, linhasDoArquivo, conferirBanco, ErroLeiaute, _interno: { cache, iso } };
