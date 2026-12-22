const { ler, primeiro, filho, valor } = require('../../vendas/impressao_faturamento/danfe/xml');
const creditos = require('../credito_ibscbs/leitura');

/*
 * CBS destacada no XML autorizado dos documentos que a própria empresa emitiu (funções puras). NF-e, NFC-e e CT-e pelo
 * mesmo leitor dos créditos (total IBSCBSTot, CST 800/811, sem o monofásico); NFS-e nacional (leiaute 1.01) pelo
 * grupo infNFSe/IBSCBS/totCIBS/gCBS/vCBS. Aqui interessam também o destinatário e o tomador.
 */

const { soDigitos, r2 } = creditos;
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const data = (v) => { const m = String(v || '').match(/^\d{4}-\d{2}-\d{2}/); return m ? m[0] : null; };
const pessoa = (no) => ({ doc: soDigitos(valor(no, 'CNPJ') || valor(no, 'CPF')).slice(0, 14), nome: valor(no, 'xNome').slice(0, 150) });

/** Tomador do CT-e: toma4 traz os dados; toma3 aponta quem é (0 remetente, 1 expedidor, 2 recebedor, 3 destinatário). */
function tomadorCte(inf) {
	const ide = filho(inf, 'ide');
	const toma4 = filho(ide, 'toma4');
	if (toma4) return pessoa(toma4);
	const quem = { 0: 'rem', 1: 'exped', 2: 'receb', 3: 'dest' }[valor(filho(ide, 'toma3'), 'toma')] || 'dest';
	return pessoa(filho(inf, quem));
}

function lerNfse(raiz) {
	const inf = primeiro(raiz, 'infNFSe');
	const dps = primeiro(inf, 'infDPS');
	const total = primeiro(filho(inf, 'IBSCBS'), 'totCIBS');
	const tomador = pessoa(filho(dps, 'toma'));
	return {
		modelo: '91', chave: soDigitos(inf.atributos.Id).slice(-50), numero: valor(inf, 'nNFSe'), serie: valor(dps, 'serie'), emitenteDoc: soDigitos(valor(filho(inf, 'emit'), 'CNPJ') || valor(filho(inf, 'emit'), 'CPF')),
		destinatarioDoc: tomador.doc, destinatarioNome: tomador.nome, finalidade: null, emissao: data(valor(dps, 'dhEmi')),
		valor: numero(valor(filho(inf, 'valores'), 'vLiq')) || numero(valor(primeiro(dps, 'vServPrest'), 'vServ')), temIbsCbs: !!filho(inf, 'IBSCBS'),
		cbs: r2(numero(valor(filho(total, 'gCBS'), 'vCBS'))),
	};
}

/** XML (texto) → documento. Lança erro quando não é NF-e, NFC-e, CT-e nem NFS-e nacional. */
function lerProprio(xml) {
	const texto = String(xml || '').replace(/^[\s\S]*?(?=<)/, '');
	const raiz = ler(texto);
	if (primeiro(raiz, 'infNFSe')) return lerNfse(raiz);
	const d = creditos.lerDocumento(texto);
	const inf = primeiro(raiz, 'infNFe') || primeiro(raiz, 'infCte');
	const outro = primeiro(raiz, 'infNFe') ? pessoa(filho(inf, 'dest')) : tomadorCte(inf);
	return {
		modelo: d.modelo, chave: d.chave, numero: d.numero, serie: d.serie, emitenteDoc: d.emitenteDoc, destinatarioDoc: outro.doc, destinatarioNome: outro.nome,
		finalidade: d.finalidade, emissao: d.emissao, valor: d.valor, temIbsCbs: d.temIbsCbs, cbs: d.cbs,
	};
}

/** Dados que a chave traz: emitente e modelo (44 posições) ou emitente da NFS-e nacional (50). */
function daChave(chave) {
	const c = soDigitos(chave);
	if (c.length === 44) return { emitenteDoc: c.slice(6, 20), modelo: c.slice(20, 22), serie: c.slice(22, 25).replace(/^0+(?=\d)/, ''), numero: c.slice(25, 34).replace(/^0+(?=\d)/, '') };
	// NFS-e nacional: município (7), ambiente (1), tipo de inscrição (1), inscrição (14), número (13), ...
	if (c.length === 50) return { emitenteDoc: c.slice(9, 23), modelo: '91', serie: '', numero: c.slice(23, 36).replace(/^0+(?=\d)/, '') };
	return { emitenteDoc: '', modelo: null, serie: '', numero: '' };
}

module.exports = { lerProprio, daChave, soDigitos, r2 };
