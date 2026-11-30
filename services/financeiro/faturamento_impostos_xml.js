/*
 * Atualizar impostos via XML (Gerenciador de faturamentos, permissão 033.44). Mesmo recurso do SAX desktop
 * (_Shared/uFrmAtualizarNotaFiscalViaXML.pas): o usuário envia um ou mais XML de NF-e autorizada, a nota é localizada
 * pela chave (cad_nf.CHAVE_NFE) e os valores dos impostos do XML são gravados na nota e nos itens, sem falar com a
 * SEFAZ. Campos gravados (os mesmos do desktop):
 *
 *   cad_nf        NUMERO_NF (nNF), BASE_ICMS (vBC), VALOR_ICMS (vICMS), BASE_ICMS_SUB (vBCST), VALOR_ICMS_SUB (vST),
 *                 VALOR_ICMS_DESONERADO (vICMSDeson), BASE_ICMS_MONOFASICO (qBCMonoRet), VALOR_ICMS_MONOFASICO
 *                 (vICMSMonoRet), VALOR_II (vII), VALOR_IPI (vIPI), VALOR_IPI_DEVOLVIDO (vIPIDevol), PIS_DEST (vPIS),
 *                 COFINS_DEST (vCOFINS), VALOR_FCP (vFCP), VALOR_FCPST (vFCPST), VALOR_DIFAL (vICMSUFDest)
 *   mvto_produtos ALIQ_ICMS (pICMS), CST (origem + CST/CSOSN), ALIQ_VAL_IPI (pIPI), ENQUADRAMENTO_LEGAL_IPI (cEnq),
 *                 CST_IPI, ALIQ_PIS (pPIS), CST_PIS, ALIQ_PIS_ST (PISST/pPIS), ALIQ_COFINS (pCOFINS), CST_COFINS e,
 *                 com o grupo ICMSUFDest no item, ALIQ_FCP (pFCPUFDest), INCIDENCIA_DIFAL (100), VALOR_DIFAL
 *   mvto_tributos BASE_ICMS, VALOR_ICMS, BASE_IPI, VALOR_IPI, BASE_PIS, BASE_COFINS e, com ICMSUFDest, BASE_FCP
 *
 * Diferenças em relação ao desktop (correções):
 *   - CST do ICMS com a origem do XML e o CSOSN do Simples (o desktop grava "0" + CST, perdendo origem e CSOSN);
 *   - FCP/DIFAL do item só mudam quando o XML traz o grupo ICMSUFDest (o desktop zerava esses campos nas operações
 *     sem DIFAL e não gravava nas com DIFAL);
 *   - IPI do item: sem o grupo IPI no XML, base, valor e alíquota viram 0 e CST/enquadramento ficam como estão;
 *   - item ou tributo do item que não existe na nota é informado no resumo (o desktop criava uma linha vazia).
 *
 * O XML é lido por um leitor simples (sem dependência nova): elementos, atributos, texto, CDATA e entidades.
 * Só os campos fiscais de mvto_produtos são alterados (quantidade e saldo de estoque não mudam).
 */

/* ------------------------------------------------------------------ leitor de XML */

const ENTIDADES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodificar(texto) {
	return String(texto).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (inteiro, e) => {
		if (e[0] === '#') {
			const codigo = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(codigo) ? String.fromCodePoint(codigo) : inteiro;
		}
		return Object.prototype.hasOwnProperty.call(ENTIDADES, e) ? ENTIDADES[e] : inteiro;
	});
}

const semPrefixo = (nome) => nome.replace(/^[\w.-]+:/, '');

/**
 * Lê o XML e devolve a raiz { nome, atributos, filhos, texto } (nomes sem o prefixo de namespace).
 * Lança Error com mensagem para o usuário se o arquivo não for um XML bem formado.
 */
function lerXml(conteudo) {
	let texto = String(conteudo || '').replace(/^﻿/, '');
	texto = texto.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (m, c) => c.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
	texto = texto.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[^>]*>/gi, '');
	const raiz = { nome: '#raiz', atributos: {}, filhos: [], texto: '' };
	const pilha = [raiz];
	const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|(<)/g;
	let m;
	while ((m = re.exec(texto))) {
		if (m[6]) throw new Error('O arquivo não é um XML válido.');
		if (m[5] !== undefined) {
			pilha[pilha.length - 1].texto += decodificar(m[5]);
			continue;
		}
		const nome = semPrefixo(m[2]);
		if (m[1]) {
			const aberto = pilha.pop();
			if (!aberto || aberto.nome !== nome || pilha.length === 0) throw new Error('O arquivo não é um XML válido.');
			continue;
		}
		const atributos = {};
		const reAttr = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
		let a;
		while ((a = reAttr.exec(m[3] || ''))) atributos[semPrefixo(a[1])] = decodificar(a[2] !== undefined ? a[2] : a[3]);
		const no = { nome, atributos, filhos: [], texto: '' };
		pilha[pilha.length - 1].filhos.push(no);
		if (!m[4]) pilha.push(no);
	}
	if (pilha.length !== 1 || !raiz.filhos.length) throw new Error('O arquivo não é um XML válido.');
	return raiz.filhos[0];
}

const filho = (no, nome) => (no ? no.filhos.find((f) => f.nome === nome) || null : null);
const filhos = (no, nome) => (no ? no.filhos.filter((f) => f.nome === nome) : []);
/** Primeiro descendente com o nome (busca em profundidade). */
function achar(no, nome) {
	if (!no) return null;
	for (const f of no.filhos) {
		if (f.nome === nome) return f;
		const r = achar(f, nome);
		if (r) return r;
	}
	return null;
}
/** Texto de um caminho a partir do nó ("ICMSTot/vBC"); '' se não existir. */
function texto(no, caminho) {
	let atual = no;
	for (const parte of String(caminho).split('/')) {
		atual = filho(atual, parte);
		if (!atual) return '';
	}
	return atual.texto.trim();
}
const valor = (no, caminho) => {
	const t = texto(no, caminho);
	const v = Number(t);
	return t !== '' && Number.isFinite(v) ? v : 0;
};
/** Primeiro filho do grupo (ex.: ICMS > ICMS00, ICMSSN102; PIS > PISAliq...). */
const grupo = (no) => (no && no.filhos.length ? no.filhos[0] : null);

/* ------------------------------------------------------------------ NF-e */

/**
 * Dados do XML usados na atualização. Lança Error (mensagem para o usuário) quando não é NF-e ou não tem a chave
 * do protocolo de autorização (o desktop exige a chave do protNFe).
 */
function extrairNfe(conteudo) {
	const raiz = lerXml(conteudo);
	const inf = raiz.nome === 'infNFe' ? raiz : achar(raiz, 'infNFe');
	if (!inf) throw new Error('O arquivo não é o XML de uma NF-e.');
	const protocolo = achar(raiz, 'infProt');
	const chave = texto(protocolo, 'chNFe').replace(/\D/g, '');
	const chaveId = String((inf.atributos && inf.atributos.Id) || '').replace(/\D/g, '');
	const ide = filho(inf, 'ide');
	const tot = achar(filho(inf, 'total'), 'ICMSTot');

	const itens = filhos(inf, 'det').map((det) => {
		const imposto = filho(det, 'imposto');
		const icmsG = grupo(filho(imposto, 'ICMS'));
		const ipi = filho(imposto, 'IPI');
		const ipiG = ipi ? filho(ipi, 'IPITrib') || filho(ipi, 'IPINT') : null;
		const pisG = grupo(filho(imposto, 'PIS'));
		const pisSt = filho(imposto, 'PISST');
		const cofinsG = grupo(filho(imposto, 'COFINS'));
		const ufDest = filho(imposto, 'ICMSUFDest');
		const cst = texto(icmsG, 'CST');
		const csosn = texto(icmsG, 'CSOSN');
		return {
			item: Number(det.atributos.nItem) || 0,
			produto: texto(det, 'prod/cProd'),
			icms: {
				origem: texto(icmsG, 'orig'), cst, csosn,
				base: valor(icmsG, 'vBC'), valor: valor(icmsG, 'vICMS'), aliquota: valor(icmsG, 'pICMS'),
			},
			ipi: ipi ? {
				enquadramento: texto(ipi, 'cEnq'), cst: texto(ipiG, 'CST'),
				base: valor(ipiG, 'vBC'), valor: valor(ipiG, 'vIPI'), aliquota: valor(ipiG, 'pIPI'),
			} : null,
			pis: { cst: texto(pisG, 'CST'), base: valor(pisG, 'vBC'), aliquota: valor(pisG, 'pPIS') },
			pis_st: { aliquota: valor(pisSt, 'pPIS') },
			cofins: { cst: texto(cofinsG, 'CST'), base: valor(cofinsG, 'vBC'), aliquota: valor(cofinsG, 'pCOFINS') },
			uf_destino: ufDest ? {
				base: valor(ufDest, 'vBCUFDest'), aliquota_fcp: valor(ufDest, 'pFCPUFDest'), valor: valor(ufDest, 'vICMSUFDest'),
			} : null,
		};
	});

	return {
		chave,
		chave_id: chaveId,
		autorizada: /^\d{44}$/.test(chave),
		numero: texto(ide, 'nNF'),
		serie: texto(ide, 'serie'),
		modelo: texto(ide, 'mod'),
		tipo: texto(ide, 'tpNF') === '0' ? 'E' : 'S',
		emitente: texto(filho(inf, 'emit'), 'xNome'),
		totais: {
			vBC: valor(tot, 'vBC'), vICMS: valor(tot, 'vICMS'), vBCST: valor(tot, 'vBCST'), vST: valor(tot, 'vST'),
			vICMSDeson: valor(tot, 'vICMSDeson'), qBCMonoRet: valor(tot, 'qBCMonoRet'), vICMSMonoRet: valor(tot, 'vICMSMonoRet'),
			vII: valor(tot, 'vII'), vIPI: valor(tot, 'vIPI'), vIPIDevol: valor(tot, 'vIPIDevol'), vPIS: valor(tot, 'vPIS'),
			vCOFINS: valor(tot, 'vCOFINS'), vFCP: valor(tot, 'vFCP'), vFCPST: valor(tot, 'vFCPST'), vICMSUFDest: valor(tot, 'vICMSUFDest'),
		},
		itens,
	};
}

/** Campos de cad_nf, mvto_produtos e mvto_tributos que recebem os valores do XML (ver o cabeçalho do arquivo). */
function camposDaAtualizacao(nfe) {
	const t = nfe.totais;
	const cabecalho = {
		BASE_ICMS: t.vBC, VALOR_ICMS: t.vICMS, BASE_ICMS_SUB: t.vBCST, VALOR_ICMS_SUB: t.vST,
		VALOR_ICMS_DESONERADO: t.vICMSDeson, BASE_ICMS_MONOFASICO: t.qBCMonoRet, VALOR_ICMS_MONOFASICO: t.vICMSMonoRet,
		VALOR_II: t.vII, VALOR_IPI: t.vIPI, VALOR_IPI_DEVOLVIDO: t.vIPIDevol, PIS_DEST: t.vPIS, COFINS_DEST: t.vCOFINS,
		VALOR_FCP: t.vFCP, VALOR_FCPST: t.vFCPST, VALOR_DIFAL: t.vICMSUFDest,
	};
	if (/^\d+$/.test(nfe.numero || '')) cabecalho.NUMERO_NF = nfe.numero;

	const itens = nfe.itens.filter((i) => i.item > 0).map((i) => {
		const cstIcms = i.icms.csosn || i.icms.cst;
		const produto = {
			ALIQ_ICMS: i.icms.aliquota,
			ALIQ_PIS: i.pis.aliquota, ALIQ_PIS_ST: i.pis_st.aliquota, ALIQ_COFINS: i.cofins.aliquota,
		};
		if (cstIcms) produto.CST = `${/^\d$/.test(i.icms.origem) ? i.icms.origem : '0'}${cstIcms}`.slice(0, 4);
		if (i.pis.cst) produto.CST_PIS = i.pis.cst.slice(0, 2);
		if (i.cofins.cst) produto.CST_COFINS = i.cofins.cst.slice(0, 2);
		const tributos = {
			BASE_ICMS: i.icms.base, VALOR_ICMS: i.icms.valor, BASE_PIS: i.pis.base, BASE_COFINS: i.cofins.base,
			BASE_IPI: i.ipi ? i.ipi.base : 0, VALOR_IPI: i.ipi ? i.ipi.valor : 0,
		};
		produto.ALIQ_VAL_IPI = i.ipi ? i.ipi.aliquota : 0;
		if (i.ipi && i.ipi.cst) produto.CST_IPI = i.ipi.cst.slice(0, 2);
		if (i.ipi && i.ipi.enquadramento) produto.ENQUADRAMENTO_LEGAL_IPI = i.ipi.enquadramento.slice(0, 3);
		if (i.uf_destino) {
			produto.ALIQ_FCP = i.uf_destino.aliquota_fcp;
			produto.INCIDENCIA_DIFAL = 100;
			produto.VALOR_DIFAL = i.uf_destino.valor;
			tributos.BASE_FCP = i.uf_destino.base;
		}
		return { item: i.item, produto, tributos };
	});
	return { cabecalho, itens };
}

/** Rótulos do log de auditoria (totais da nota). */
const ROTULOS = {
	NUMERO_NF: 'Número', BASE_ICMS: 'Base do ICMS', VALOR_ICMS: 'Valor do ICMS', BASE_ICMS_SUB: 'Base do ICMS ST',
	VALOR_ICMS_SUB: 'Valor do ICMS ST', VALOR_ICMS_DESONERADO: 'ICMS desonerado', BASE_ICMS_MONOFASICO: 'Base do ICMS monofásico',
	VALOR_ICMS_MONOFASICO: 'Valor do ICMS monofásico', VALOR_II: 'Valor do II', VALOR_IPI: 'Valor do IPI',
	VALOR_IPI_DEVOLVIDO: 'IPI devolvido', PIS_DEST: 'Valor do PIS', COFINS_DEST: 'Valor do COFINS', VALOR_FCP: 'Valor do FCP',
	VALOR_FCPST: 'Valor do FCP ST', VALOR_DIFAL: 'Valor do DIFAL', itens: 'Tributos dos itens',
};

module.exports = { lerXml, extrairNfe, camposDaAtualizacao, ROTULOS, _interno: { achar, texto, valor, decodificar } };
