/*
 * Retorno da API "Consultar débitos" da Receita (docs.receitafederal.gov.br/apuracao-cbs/debito.html, v1.5) → registros.
 * Função pura. Um registro por documento, período e origem, com a posição atual dos valores. Valores zero não vêm no
 * arquivo (só "apurado" e "saldoDevedor" sempre aparecem).
 */

const { daChave, soDigitos } = require('./leitura');

class ErroArquivo extends Error { constructor(m) { super(m); this.status = 422; } }

const numero = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const FORMATO = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' });

/** Data com fuso (ISO 8601) → "AAAA-MM-DD HH:MM:SS" em Brasília; null se inválida. */
function dataLocal(v) {
	const m = String(v || '').trim().match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/);
	if (!m) return null;
	if (!m[3]) return `${m[1]} ${m[2] || '00:00:00'}`;
	const d = new Date(`${m[1]}T${m[2]}${m[3] === 'Z' ? 'Z' : m[3].replace(/^([+-]\d{2}):?(\d{2})$/, '$1:$2')}`);
	return Number.isNaN(d.getTime()) ? null : FORMATO.format(d);
}

function comoObjeto(conteudo) {
	if (conteudo && typeof conteudo === 'object' && !Buffer.isBuffer(conteudo)) return conteudo;
	try { return JSON.parse(String(conteudo).replace(/^\uFEFF/, '')); } catch (e) { throw new ErroArquivo('O arquivo não é um JSON válido.'); }
}

/** JSON dos débitos → { geradoEm, registros }. base: raiz do CNPJ esperada. */
function lerDebitos(conteudo, base) {
	const j = comoObjeto(conteudo);
	if (!Array.isArray(j.apuracao)) throw new ErroArquivo('O arquivo não tem a lista de apurações da CBS.');
	if (soDigitos(j.ni).slice(0, 8) !== base) throw new ErroArquivo('O arquivo é de outro CNPJ.');
	const registros = [];
	for (const a of j.apuracao) {
		const pa = String(a.pa || '').match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
		if (!pa) throw new ErroArquivo(`Período de apuração inválido no arquivo: ${String(a.pa).slice(0, 20)}.`);
		for (const d of a.debitos || []) {
			const chave = String(d.chave || '').trim().slice(0, 100);
			if (!chave) continue;
			const cbs = d.cbs || {};
			const daC = daChave(chave);
			registros.push({
				chave, emitenteDoc: daC.emitenteDoc, numero: daC.numero, serie: daC.serie, modelo: String(d.documento || daC.modelo || '').slice(0, 2) || null,
				emissao: dataLocal(d.emissao), periodo: `${pa[2]}-${pa[1]}-01`, origem: Number(d.origem) || 0, registro: dataLocal(d.registro), atualizacao: dataLocal(d.atualizacao),
				excedente: numero(cbs.excedente), apurado: numero(cbs.apurado), inexigivel: numero(cbs.inexigivel), suspenso: numero(cbs.suspenso),
				pgtoAntecipado: numero(cbs.pgtoAntecipado), extinto: numero(cbs.extinto), saldoDevedor: numero(cbs.saldoDevedor),
			});
		}
	}
	return { geradoEm: dataLocal(j.geradoEm), registros };
}

module.exports = { lerDebitos, dataLocal, ErroArquivo };
