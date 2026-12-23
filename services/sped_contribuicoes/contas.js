const { montar0500 } = require('../sped_fiscal/bloco0');

/*
 * SPED PIS/COFINS: conta contábil dos registros (COD_CTA), obrigatória desde novembro de 2017 no lucro real e no
 * presumido por competência. O SAX não liga a nota a uma conta contábil: as contas são as da tabela sped_contrib_conta (por
 * empresa e CFOP, lidas por informados.js) ou, se vier, as da opção `contas` da geração,
 *   { receita: <código reduzido>, credito: <código reduzido>, cfop: { '1556': <código reduzido>, ... } }
 * a do CFOP vale antes da geral. O lançamento digitado pode ter a conta dele. O presumido dispensado da ECD informa o texto do Guia (opção `dispensaEcd`).
 */

const DISPENSA_ECD = 'Dispensa de ECD - IN RFB nº 1.774/2017';
const inteiro = (v) => { const x = Number(v); return Number.isInteger(x) && x > 0 ? x : 0; };

class Contas {
	constructor(opcoes = {}, presumido = false) {
		const c = opcoes.contas || {};
		this.dispensa = !!opcoes.dispensaEcd && presumido;
		this.geral = { RECEITA: inteiro(c.receita), CREDITO: inteiro(c.credito) };
		this.cfop = new Map(Object.entries(c.cfop || {}).map(([k, v]) => [k.replace(/\D/g, ''), inteiro(v)]).filter(([, v]) => v));
		this.codigos = new Map();
		this.linhas = [];
		this.usadas = new Set();
		this.faltas = new Map(); // 'RECEITA'|'CREDITO' -> Set(CFOP) sem conta
	}

	/** Lê do plano contábil as contas configuradas e as dos lançamentos (extras). */
	async carregar(dtIni, dtFin, avisos, extras = []) {
		if (this.dispensa) return;
		const todas = new Set([this.geral.RECEITA, this.geral.CREDITO, ...this.cfop.values(), ...extras.map(inteiro)].filter(Boolean));
		if (!todas.size) return;
		const r = await montar0500([...todas], dtIni, dtFin, avisos);
		this.codigos = r.contas;
		this.linhas = r.linhas;
	}

	/** COD_CTA de um item; anota as que faltam. tipo = 'RECEITA' (saídas) ou 'CREDITO' (entradas). */
	conta(tipo, cfop) {
		if (this.dispensa) return DISPENSA_ECD;
		const cta = this.codigos.get(this.cfop.get(cfop) || this.geral[tipo]);
		if (cta) { this.usadas.add(cta); return cta; }
		if (!this.faltas.has(tipo)) this.faltas.set(tipo, new Set());
		this.faltas.get(tipo).add(cfop || 'sem CFOP');
		return '';
	}

	/** Conta própria de um lançamento digitado; sem ela, a geral do tipo. */
	doLancamento(tipo, codigo) {
		const cta = !this.dispensa && this.codigos.get(inteiro(codigo));
		if (cta) { this.usadas.add(cta); return cta; }
		return this.conta(tipo, '');
	}

	registros0500() { return this.linhas.filter((l) => this.usadas.has(l.COD_CTA)); }
}

module.exports = { Contas, DISPENSA_ECD };
