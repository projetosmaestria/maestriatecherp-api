const xmlNota = require('../impressao_faturamento/danfe/xml');
const r = require('./regras');

/*
 * Leitura do XML da NF-e para começar o CT-e (importação do desktop). Pura: devolve o que o XML traz; quem chama acha as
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

module.exports = { lerNfe };
