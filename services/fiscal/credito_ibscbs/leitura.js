const { ler, primeiro, filho, todos, valor } = require('../../vendas/impressao_faturamento/danfe/xml');

/*
 * IBS e CBS destacados no XML do fornecedor (funções puras): NF-e/NFC-e (nfeProc) e CT-e (cteProc), leiautes da
 * NT 2025.002. O crédito segue o que o fornecedor destacou, e não a regra fiscal do SAX.
 *
 * O total vem do grupo IBSCBSTot (NF-e); sem ele, da soma dos itens. Valores monofásicos (gMono) não entram no
 * destacado: só ligam o aviso "monofasico". Pela NT 2025.002, vIBSUF, vIBSMun e vCBS já vêm sem o diferimento (vDif)
 * e sem a devolução de tributos (vDevTrib).
 *
 * Fora do gIBSCBS (XSD DFeTiposBasicos v1.00, TTribNFe):
 *   gTransfCred (CST 800) e gAjusteCompet (CST 811) trazem vIBS e vCBS: entram no destacado (o IBS sem a divisão
 *   entre estado e município, que o grupo não tem);
 *   gCredPresOper (crédito presumido, vCredPres; o de condição suspensiva não conta) e gCredPresIBSZFM: crédito de
 *   quem emitiu a nota. Só conta para a empresa na nota que ela mesma emitiu (ver montar em sincronizacao.js).
 */

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const data = (v) => { const m = String(v || '').match(/^\d{4}-\d{2}-\d{2}/); return m ? m[0] : null; };
const docDe = (no) => soDigitos(valor(no, 'CNPJ') || valor(no, 'CPF'));
const inteiro = (v) => (/^\d+$/.test(String(v)) ? Number(v) : null);

/** Valores do grupo IBSCBS de um item da NF-e ou do CT-e. */
function tributos(grupo) {
	const g = filho(grupo, 'gIBSCBS');
	const uf = filho(g, 'gIBSUF');
	const mun = filho(g, 'gIBSMun');
	const cbs = filho(g, 'gCBS');
	// CST 800 (transferência de crédito) e 811 (ajuste de competência): valores fora do gIBSCBS
	const outro = filho(grupo, 'gTransfCred') || filho(grupo, 'gAjusteCompet');
	const presumido = filho(grupo, 'gCredPresOper');
	const zfm = filho(grupo, 'gCredPresIBSZFM');
	const outroCbs = numero(valor(outro, 'vCBS'));
	const outroIbs = numero(valor(outro, 'vIBS'));
	return {
		cst: valor(grupo, 'CST') || null, classificacao: valor(grupo, 'cClassTrib') || null, base: numero(valor(g, 'vBC')),
		aliquotaCbs: numero(valor(cbs, 'pCBS')), cbs: r2(numero(valor(cbs, 'vCBS')) + outroCbs),
		aliquotaIbsUf: numero(valor(uf, 'pIBSUF')), ibsUf: r2(numero(valor(uf, 'vIBSUF')) + outroIbs),
		aliquotaIbsMun: numero(valor(mun, 'pIBSMun')), ibsMun: numero(valor(mun, 'vIBSMun')),
		outroCbs, outroIbs,
		presumidoCbs: numero(valor(filho(presumido, 'gCBSCredPres'), 'vCredPres')),
		presumidoIbs: r2(numero(valor(filho(presumido, 'gIBSCredPres'), 'vCredPres')) + numero(valor(zfm, 'vCredPresIBSZFM'))),
		monofasico: !!filho(grupo, 'gIBSCBSMono'),
	};
}

const soma = (itens, campo) => r2(itens.reduce((s, i) => s + i[campo], 0));

function lerNFe(raiz) {
	const inf = primeiro(raiz, 'infNFe');
	if (!inf) throw new Error('o XML não tem a NF-e (infNFe)');
	const ide = filho(inf, 'ide');
	const emit = filho(inf, 'emit');
	const dest = filho(inf, 'dest');
	const itens = todos(inf, 'det').map((det, i) => {
		const prod = filho(det, 'prod');
		const grupo = filho(filho(det, 'imposto'), 'IBSCBS');
		return {
			item: inteiro(det.atributos.nItem) || i + 1, descricao: valor(prod, 'xProd').slice(0, 150), valor: numero(valor(prod, 'vProd')),
			desconto: numero(valor(prod, 'vDesc')), temGrupo: !!grupo, ...tributos(grupo),
		};
	});
	const total = primeiro(filho(inf, 'total'), 'IBSCBSTot');
	const cbs = filho(total, 'gCBS');
	const ibs = filho(total, 'gIBS');
	const mono = filho(total, 'gMono');
	const estorno = filho(total, 'gEstornoCred');
	const referencias = [...new Set([
		...todos(ide, 'NFref').flatMap((r) => ['refNFe', 'refNFeSig', 'refCTe'].map((n) => soDigitos(valor(r, n)))),
		...todos(inf, 'det').map((det) => soDigitos(valor(filho(det, 'DFeReferenciado'), 'chaveAcesso'))),
	].filter((c) => c.length === 44))];
	// O IBSCBSTot soma só o gIBSCBS dos itens: os valores dos CST 800 e 811 entram à parte
	const totalCom = (outro, doTotal) => r2(doTotal + soma(itens, outro));
	return {
		modelo: valor(ide, 'mod') || '55', chave: soDigitos(inf.atributos.Id) || valor(primeiro(raiz, 'infProt'), 'chNFe'), numero: valor(ide, 'nNF'), serie: valor(ide, 'serie'),
		emitenteDoc: docDe(emit), emitenteNome: valor(emit, 'xNome').slice(0, 150), regime: inteiro(valor(emit, 'CRT')), destinatarioDoc: docDe(dest),
		finalidade: inteiro(valor(ide, 'finNFe')), tipoDebito: valor(ide, 'tpNFDebito') || null, tipoCredito: valor(ide, 'tpNFCredito') || null,
		emissao: data(valor(ide, 'dhEmi') || valor(ide, 'dEmi')), valor: numero(valor(primeiro(inf, 'ICMSTot'), 'vNF')), referencias,
		temIbsCbs: !!total || itens.some((i) => i.temGrupo),
		cbs: total ? totalCom('outroCbs', numero(valor(cbs, 'vCBS'))) : soma(itens, 'cbs'),
		ibsUf: total ? totalCom('outroIbs', numero(valor(filho(ibs, 'gIBSUF'), 'vIBSUF'))) : soma(itens, 'ibsUf'),
		ibsMun: total ? numero(valor(filho(ibs, 'gIBSMun'), 'vIBSMun')) : soma(itens, 'ibsMun'),
		presumidoCbs: soma(itens, 'presumidoCbs'), presumidoIbs: soma(itens, 'presumidoIbs'),
		estornoCbs: numero(valor(estorno, 'vCBSEstCred')), estornoIbs: numero(valor(estorno, 'vIBSEstCred')),
		monofasico: itens.some((i) => i.monofasico) || (!!mono && mono.filhos.some((f) => numero(f.texto) > 0)), itens,
	};
}

function lerCTe(raiz) {
	const inf = primeiro(raiz, 'infCte');
	if (!inf) throw new Error('o XML não tem o CT-e (infCte)');
	const ide = filho(inf, 'ide');
	const emit = filho(inf, 'emit');
	const grupo = filho(filho(inf, 'imp'), 'IBSCBS');
	const t = tributos(grupo);
	const total = numero(valor(filho(inf, 'vPrest'), 'vTPrest'));
	return {
		modelo: valor(ide, 'mod') || '57', chave: soDigitos(inf.atributos.Id) || valor(primeiro(raiz, 'infProt'), 'chCTe'), numero: valor(ide, 'nCT'), serie: valor(ide, 'serie'),
		emitenteDoc: docDe(emit), emitenteNome: valor(emit, 'xNome').slice(0, 150), regime: inteiro(valor(emit, 'CRT')), destinatarioDoc: '',
		finalidade: null, tipoDebito: null, tipoCredito: null, emissao: data(valor(ide, 'dhEmi')), valor: total, referencias: [],
		temIbsCbs: !!grupo, cbs: t.cbs, ibsUf: t.ibsUf, ibsMun: t.ibsMun, presumidoCbs: t.presumidoCbs, presumidoIbs: t.presumidoIbs, estornoCbs: 0, estornoIbs: 0, monofasico: t.monofasico,
		itens: [{ item: 1, descricao: 'Serviço de transporte', valor: total, desconto: 0, temGrupo: !!grupo, ...t }],
	};
}

/** XML (texto) → documento. Lança erro quando não é NF-e nem CT-e. */
function lerDocumento(xml) {
	const raiz = ler(String(xml || '').replace(/^[\s\S]*?(?=<)/, ''));
	if (primeiro(raiz, 'infNFe')) return lerNFe(raiz);
	if (primeiro(raiz, 'infCte')) return lerCTe(raiz);
	throw new Error('o XML não é de NF-e nem de CT-e');
}

module.exports = { lerDocumento, soDigitos, r2 };
