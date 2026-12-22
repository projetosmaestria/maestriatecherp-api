const xmlNota = require('../impressao_faturamento/danfe/xml');
const r = require('./regras');

/*
 * Leitura do XML da NF-e, ou do CT-e anterior na subcontratação e no redespacho, para começar o CT-e (importação do desktop).
 * Pura: devolve o que o XML traz; quem chama acha as
 * partes no cadastro pelo CNPJ/CPF.
 */

/** Pessoa do XML (emit ou dest). */
function pessoa(no, tagEndereco) {
	const e = xmlNota.filho(no, tagEndereco);
	return {
		documento: r.digitos(xmlNota.valor(no, 'CNPJ') || xmlNota.valor(no, 'CPF')), nome: xmlNota.valor(no, 'xNome'), ie: xmlNota.valor(no, 'IE'),
		uf: xmlNota.valor(e, 'UF').toUpperCase(), municipio: Number(xmlNota.valor(e, 'cMun')) || 0, municipio_nome: xmlNota.valor(e, 'xMun'),
	};
}

/** XML da NF-e → { documento, emitente, destinatario, carga, tomador, frete, placa }. Lança Error com a mensagem para a tela. */
function lerNfe(xml) {
	let raiz;
	try { raiz = xmlNota.ler(xml); } catch (e) { throw new Error('O arquivo não é um XML válido.'); }
	const inf = xmlNota.primeiro(raiz, 'infNFe');
	if (!inf) throw new Error('O XML não é de uma NF-e.');
	const ide = xmlNota.filho(inf, 'ide');
	const chave = r.digitos(inf.atributos.Id);
	const emitente = pessoa(xmlNota.filho(inf, 'emit'), 'enderEmit');
	const destinatario = pessoa(xmlNota.filho(inf, 'dest'), 'enderDest');
	const produtos = xmlNota.todos(inf, 'det').map((d) => xmlNota.filho(d, 'prod')).filter(Boolean).map((p) => ({
		nome: xmlNota.valor(p, 'xProd'), valor: Number(xmlNota.valor(p, 'vProd')) || 0, quantidade: Number(xmlNota.valor(p, 'qCom')) || 0, unidade: xmlNota.valor(p, 'uCom'),
	}));
	const total = xmlNota.primeiro(inf, 'ICMSTot');
	const transp = xmlNota.filho(inf, 'transp');
	const vol = xmlNota.todos(transp, 'vol');
	const soma = (tag) => r.arred(vol.reduce((s, v) => s + (Number(xmlNota.valor(v, tag)) || 0), 0), 4);
	const itens = r.agruparCarga(produtos);
	// Peso e volumes do transporte descrevem melhor a carga do que as unidades de venda
	const peso = soma('pesoB') || soma('pesoL');
	const volumes = soma('qVol');
	const daCarga = peso > 0 || volumes > 0 ? [
		...(peso > 0 ? [{ quantidade: peso, unidade: 'KG', unidade_original: 'KG', tipo_medida: soma('pesoB') ? 'PESO BRUTO' : 'PESO LIQUIDO' }] : []),
		...(volumes > 0 ? [{ quantidade: volumes, unidade: 'UNIDADE', unidade_original: 'VOL', tipo_medida: 'VOLUMES' }] : []),
	] : itens;
	const maior = [...produtos].sort((a, b) => b.valor - a.valor)[0];
	return {
		documento: {
			nota: 0, tipo: 'NFE', chave, numero: String(Number(xmlNota.valor(ide, 'nNF')) || ''), data_emissao: r.dataIso(xmlNota.valor(ide, 'dhEmi') || xmlNota.valor(ide, 'dEmi')),
			total: r.arred(Number(xmlNota.valor(total, 'vNF'))), emissor: { nome: emitente.nome.slice(0, 100), cnpj: emitente.documento, ie: emitente.ie, uf: emitente.uf },
		},
		emitente, destinatario,
		carga: { valor: r.arred(Number(xmlNota.valor(total, 'vProd'))), produto: maior ? r.texto(maior.nome, 60) : '', itens: daCarga },
		...r.freteDoXml(xmlNota.valor(transp, 'modFrete')),
		placa: xmlNota.valor(transp, 'veicTransp/placa'),
	};
}

/** cUnid do CT-e → unidade da tela. */
const UNIDADE_DO_CODIGO = { '00': 'M3', '01': 'KG', '02': 'TON', '03': 'UNIDADE', '04': 'LITROS', '05': 'MMBTU' };
const ehCte = (xml) => /<(?:\w+:)?infCte[\s>]/i.test(String(xml || ''));

/**
 * XML do CT-e anterior → { documento, notas, emitente, remetente, destinatario, expedidor, recebedor, inicio, fim, carga }.
 * O valor do frete não é aproveitado: o do serviço contratado costuma ser outro. Lança Error com a mensagem para a tela.
 */
function lerCte(xml) {
	let raiz;
	try { raiz = xmlNota.ler(xml); } catch (e) { throw new Error('O arquivo não é um XML válido.'); }
	const inf = xmlNota.primeiro(raiz, 'infCte');
	const norm = xmlNota.filho(inf, 'infCTeNorm');
	const ide = xmlNota.filho(inf, 'ide');
	if (!inf || xmlNota.valor(ide, 'mod') !== '57' || !norm || !['0', '3'].includes(xmlNota.valor(ide, 'tpCTe'))) throw new Error('O XML não é de um CT-e normal ou substituto (modelo 57).');
	const parteDe = (tag, endereco) => { const no = xmlNota.filho(inf, tag); return no ? pessoa(no, endereco) : null; };
	const emitente = pessoa(xmlNota.filho(inf, 'emit'), 'enderEmit');
	const infCarga = xmlNota.filho(norm, 'infCarga');
	const local = (lado) => ({ uf: xmlNota.valor(ide, `UF${lado}`).toUpperCase(), municipio: Number(xmlNota.valor(ide, `cMun${lado}`)) || 0 });
	const chaves = xmlNota.todos(xmlNota.filho(norm, 'infDoc'), 'infNFe').map((x) => r.digitos(xmlNota.valor(x, 'chave'))).filter((c) => c.length === 44);
	return {
		documento: {
			nota: 0, tipo: 'CTE', chave: r.digitos(inf.atributos.Id), numero: String(Number(xmlNota.valor(ide, 'nCT')) || ''), data_emissao: r.dataIso(xmlNota.valor(ide, 'dhEmi')),
			total: r.arred(Number(xmlNota.valor(inf, 'vPrest/vTPrest'))), emissor: { nome: emitente.nome.slice(0, 100), cnpj: emitente.documento, ie: emitente.ie, uf: emitente.uf },
		},
		notas: [...new Set(chaves)].map((chave) => ({
			nota: 0, tipo: 'NFE', chave, numero: String(Number(chave.slice(25, 34))), data_emissao: '', total: 0, emissor: { nome: '', cnpj: chave.slice(6, 20), ie: '', uf: '' },
		})),
		emitente, remetente: parteDe('rem', 'enderReme'), destinatario: parteDe('dest', 'enderDest'), expedidor: parteDe('exped', 'enderExped'), recebedor: parteDe('receb', 'enderReceb'),
		inicio: local('Ini'), fim: local('Fim'),
		carga: {
			valor: r.arred(Number(xmlNota.valor(infCarga, 'vCarga'))), produto: r.texto(xmlNota.valor(infCarga, 'proPred'), 60),
			itens: xmlNota.todos(infCarga, 'infQ').map((q) => ({
				quantidade: r.arred(Number(xmlNota.valor(q, 'qCarga')), 4), unidade: UNIDADE_DO_CODIGO[xmlNota.valor(q, 'cUnid')] || '', unidade_original: '', tipo_medida: xmlNota.valor(q, 'tpMed').slice(0, 20),
			})).filter((x) => x.quantidade > 0),
		},
	};
}

module.exports = { lerNfe, lerCte, ehCte };
