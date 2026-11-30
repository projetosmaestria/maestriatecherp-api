const { ler, primeiro, filho, todos, valor } = require('../../vendas/impressao_faturamento/danfe/xml');

/*
 * Leitura dos documentos que chegam na Distribuição DF-e (funções puras): resumo da NF-e (resNFe), NF-e completa
 * (nfeProc), resumo e evento da NF-e (resEvento/procEventoNFe), CT-e completo (cteProc) e evento do CT-e
 * (procEventoCTe). Cada um vira um registro { tipo, especie, chave, ... } que distribuicao.js grava em nfe_destinadas
 * (os mesmos campos que o desktop grava) e em dfe_documento_xml.
 */

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const SIT_RESUMO = { 1: 'A', 2: 'D', 3: 'C' };
const CANCELAMENTO = 110111;

/** "2026-11-20T10:11:12-03:00" → "2026-11-20 10:11:12" (hora local do documento, como o desktop). */
function dataHora(v) {
	const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}:\d{2}))?/);
	return m ? `${m[1]} ${m[2] || '00:00:00'}` : null;
}
const data = (v) => (dataHora(v) || '').slice(0, 10) || null;
const docDe = (no) => soDigitos(valor(no, 'CNPJ') || valor(no, 'CPF'));

function resumoNFe(raiz) {
	return {
		tipo: 'NFE', especie: 'resumo', chave: valor(raiz, 'chNFe'), emitenteDoc: docDe(raiz), emitenteNome: valor(raiz, 'xNome'),
		ie: valor(raiz, 'IE'), emissao: data(valor(raiz, 'dhEmi')), entSai: valor(raiz, 'tpNF') === '0' ? 'E' : 'S', valor: numero(valor(raiz, 'vNF')),
		situacao: SIT_RESUMO[valor(raiz, 'cSitNFe')] || 'A', protocolo: soDigitos(valor(raiz, 'nProt')), autorizacao: dataHora(valor(raiz, 'dhRecbto')),
	};
}

function completaNFe(raiz) {
	const inf = primeiro(raiz, 'infNFe');
	if (!inf) throw new Error('O XML não tem a NF-e (infNFe).');
	const ide = filho(inf, 'ide');
	const emit = filho(inf, 'emit');
	const prot = primeiro(raiz, 'infProt');
	const cStat = valor(prot, 'cStat');
	return {
		tipo: 'NFE', especie: 'completo', chave: soDigitos(inf.atributos.Id) || valor(prot, 'chNFe'), emitenteDoc: docDe(emit),
		emitenteNome: valor(emit, 'xNome'), ie: valor(emit, 'IE'), emissao: data(valor(ide, 'dhEmi') || valor(ide, 'dEmi')),
		entSai: valor(ide, 'tpNF') === '0' ? 'E' : 'S', valor: numero(valor(primeiro(inf, 'ICMSTot'), 'vNF')),
		situacao: cStat === '110' || cStat === '301' || cStat === '302' ? 'D' : 'A', protocolo: soDigitos(valor(prot, 'nProt')),
		autorizacao: dataHora(valor(prot, 'dhRecbto')), numero: valor(ide, 'nNF'), serie: valor(ide, 'serie'),
	};
}

function eventoNFe(raiz, especie) {
	// resEvento: campos na raiz; procEventoNFe: evento/infEvento + retEvento/infEvento
	const inf = especie === 'resEvento' ? raiz : filho(filho(raiz, 'evento'), 'infEvento') || primeiro(raiz, 'infEvento');
	const ret = especie === 'resEvento' ? raiz : filho(filho(raiz, 'retEvento'), 'infEvento');
	return {
		tipo: 'NFE', especie: 'evento', chave: valor(inf, 'chNFe'), tpEvento: Number(valor(inf, 'tpEvento')) || 0,
		cStat: Number(valor(ret, 'cStat')) || (especie === 'resEvento' ? 135 : 0), protocolo: soDigitos(valor(ret, 'nProt') || valor(inf, 'nProt')),
		dataEvento: dataHora(valor(inf, 'dhEvento') || valor(ret, 'dhRegEvento') || valor(inf, 'dhRecbto')), descricao: valor(inf, 'xEvento') || valor(primeiro(inf, 'detEvento'), 'descEvento'),
		autorCnpj: soDigitos(valor(inf, 'CNPJ')),
	};
}

function completoCTe(raiz) {
	const inf = primeiro(raiz, 'infCte');
	if (!inf) throw new Error('O XML não tem o CT-e (infCte).');
	const ide = filho(inf, 'ide');
	const emit = filho(inf, 'emit');
	const prot = primeiro(raiz, 'infProt');
	const icms = primeiro(filho(inf, 'imp'), 'ICMS');
	const grupoIcms = icms && icms.filhos[0];
	const infDoc = primeiro(inf, 'infDoc');
	const tomaCod = valor(primeiro(ide, 'toma3') || primeiro(ide, 'toma03') || primeiro(ide, 'toma4') || primeiro(ide, 'toma04'), 'toma');
	return {
		tipo: 'CTE', especie: 'completo', chave: soDigitos(inf.atributos.Id) || valor(prot, 'chCTe'), emitenteDoc: docDe(emit), emitenteNome: valor(emit, 'xNome'),
		ie: valor(emit, 'IE'), emissao: data(valor(ide, 'dhEmi')), entSai: 'E', valor: numero(valor(filho(inf, 'vPrest'), 'vTPrest')), situacao: 'A',
		protocolo: soDigitos(valor(prot, 'nProt')), autorizacao: dataHora(valor(prot, 'dhRecbto')), numero: valor(ide, 'nCT'), serie: valor(ide, 'serie'),
		ufEmitente: valor(filho(emit, 'enderEmit'), 'UF'), tomador: tomaCod,
		remetenteDoc: docDe(filho(inf, 'rem')), destinatarioDoc: docDe(filho(inf, 'dest')), expedidorDoc: docDe(filho(inf, 'exped')), recebedorDoc: docDe(filho(inf, 'receb')),
		remetenteNome: valor(filho(inf, 'rem'), 'xNome'), destinatarioNome: valor(filho(inf, 'dest'), 'xNome'),
		baseIcms: grupoIcms ? numero(valor(grupoIcms, 'vBC')) : null, valorIcms: grupoIcms ? numero(valor(grupoIcms, 'vICMS')) : null,
		aliqIcms: grupoIcms ? numero(valor(grupoIcms, 'pICMS')) : null, cst: grupoIcms ? valor(grupoIcms, 'CST') : null,
		documentos: [...todos(infDoc, 'infNFe').map((n) => soDigitos(valor(n, 'chave'))), ...todos(infDoc, 'infCTe').map((n) => soDigitos(valor(n, 'chave')))].filter((c) => c.length === 44),
	};
}

function eventoCTe(raiz) {
	const inf = filho(filho(raiz, 'eventoCTe'), 'infEvento') || primeiro(raiz, 'infEvento');
	const ret = filho(filho(raiz, 'retEventoCTe'), 'infEvento');
	return {
		tipo: 'CTE', especie: 'evento', chave: valor(inf, 'chCTe'), tpEvento: Number(valor(inf, 'tpEvento')) || 0, cStat: Number(valor(ret, 'cStat')) || 0,
		protocolo: soDigitos(valor(ret, 'nProt')), dataEvento: dataHora(valor(inf, 'dhEvento') || valor(ret, 'dhRegEvento')),
		descricao: valor(primeiro(inf, 'detEvento'), 'descEvento') || valor(ret, 'xEvento'), autorCnpj: soDigitos(valor(inf, 'CNPJ')),
	};
}

/** Um docZip já aberto → registro (ou { ignorado, motivo }). */
function interpretar(xml, schema = '') {
	let raiz;
	try { raiz = ler(xml); } catch (e) { return { ignorado: true, motivo: `XML ilegível (${e.message})` }; }
	const nome = raiz.nome;
	try {
		if (nome === 'resNFe') return resumoNFe(raiz);
		if (nome === 'nfeProc' || nome === 'NFe') return completaNFe(raiz);
		if (nome === 'resEvento') return eventoNFe(raiz, 'resEvento');
		if (nome === 'procEventoNFe') return eventoNFe(raiz, 'procEventoNFe');
		if (nome === 'cteProc' || nome === 'CTe') return completoCTe(raiz);
		if (nome === 'procEventoCTe') return eventoCTe(raiz);
	} catch (e) {
		return { ignorado: true, motivo: e.message };
	}
	return { ignorado: true, motivo: `schema não tratado (${schema || nome})` };
}

module.exports = { interpretar, dataHora, CANCELAMENTO, SIT_RESUMO };
