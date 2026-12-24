const { ler, primeiro, filho, valor } = require('../../vendas/impressao_faturamento/danfe/xml');
const { lerNfse } = require('../../vendas/nfse_qive/regras');
const { ErroXml } = require('../xml_nota/leitura');
const documentos = require('../../../utils/documentos');

/*
 * Lê o XML da NFS-e do prestador para a nota de entrada (docs/nota_entrada/08_xml_nfse.md): padrão nacional
 * (infNFSe/infDPS) e ABRASF (InfNfse 1.0 e 2.x). A identificação é a do leitor das Notas de serviço Qive; aqui entram o
 * endereço do prestador, os descontos, o ISS, as retenções federais e o IBS/CBS. Puro.
 */

const LIMITE = 10 * 1024 * 1024;
const n = (v) => { const x = Number(String(v ?? '').trim().replace(',', '.')); return Number.isFinite(x) ? x : 0; };
const r2 = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const igual = (a, b, folga = 0.011) => Math.abs(a - b) <= folga;
const algum = (no, rotas) => { for (const r of rotas) { const v = valor(no, r); if (v) return v; } return ''; };

/** O texto é uma NFS-e? Só olha as tags, para escolher o leitor. Pura. */
const ehNfse = (xml) => /<(?:[\w-]+:)?(?:infNFSe|InfNfse)[\s>]/.test(String(xml || ''));

/** ABRASF manda a alíquota em percentual (3.5) ou em fração (0.035): confere pelo valor do imposto. Pura. */
function aliquotaDoIss(informada, valorIss, base) {
	const a = n(informada);
	const calculada = base > 0 && valorIss > 0 ? (valorIss / base) * 100 : 0;
	if (a > 0 && a < 1 && (calculada ? Math.abs(calculada - a * 100) < Math.abs(calculada - a) : a <= 0.05)) return r2(a * 100);
	return r2(a || calculada);
}

/**
 * PIS, COFINS e CSLL retidos pelo tomador. `vRetCSLL` do padrão nacional traz a CSLL sozinha ou a soma das três
 * contribuições, conforme a prefeitura: quem decide é o total retido da nota. Pura.
 * @param {object} p { base, pis, cofins, csll, tipo (tpRetPisCofins), total (contribuições retidas pela diferença do líquido; null = sem) }
 */
function contribuicoesRetidas({ base, pis, cofins, csll, tipo = '', total = null }) {
	const nada = { pis: 0, cofins: 0, csll: 0 };
	if (total !== null && total <= 0.011 && !csll) return nada;
	const p = ['1', '3', '4', '5', '9'].includes(tipo) ? pis : 0;
	const c = ['1', '3', '4', '6', '7'].includes(tipo) ? cofins : 0;
	const opcoes = [];
	if (csll > 0 && csll > p + c + 0.011 && p + c > 0) opcoes.push({ pis: p, cofins: c, csll: r2(csll - p - c) });
	opcoes.push({ pis: p, cofins: c, csll });
	// 4,65% numa linha só: 0,65% de PIS, 3% de COFINS e 1% de CSLL
	if (igual(csll, base * 0.0465, 0.021)) {
		const x = { pis: r2(base * 0.0065), cofins: r2(base * 0.03) };
		opcoes.unshift({ ...x, csll: r2(csll - x.pis - x.cofins) });
	}
	const soma = (o) => o.pis + o.cofins + o.csll;
	if (total !== null) {
		opcoes.push({ pis, cofins, csll });
		return opcoes.find((o) => igual(soma(o), total, 0.021)) || (total <= 0.011 ? nada : opcoes[opcoes.length - 2]);
	}
	return opcoes[0];
}

function endereco(no, { nacional }) {
	const e = nacional ? filho(no, 'enderNac') || filho(no, 'end') : filho(no, 'Endereco');
	const dentro = nacional ? filho(e, 'endNac') || e : e;
	return {
		logradouro: algum(e, ['xLgr', 'Endereco', 'Logradouro']), numero: algum(e, ['nro', 'Numero']), complemento: algum(e, ['xCpl', 'Complemento']), bairro: algum(e, ['xBairro', 'Bairro']),
		codigo_ibge: digitos(algum(dentro, ['cMun', 'CodigoMunicipio'])), uf: algum(dentro, ['UF', 'Uf']).toUpperCase(), cep: digitos(algum(dentro, ['CEP', 'Cep'])),
		telefone: digitos(algum(no, ['fone', 'Contato/Telefone'])), cidade: '',
	};
}

/** IBS/CBS do padrão nacional, no formato digitado do serviço (ibscbs_digitado.js), com os valores para mostrar. Pura. */
function ibsCbsNacional(inf, dps) {
	const g = primeiro(filho(dps, 'IBSCBS'), 'gIBSCBS');
	const v = filho(filho(inf, 'IBSCBS'), 'valores');
	if (!g || !v) return null;
	const t = filho(filho(inf, 'IBSCBS'), 'totCIBS');
	const dif = filho(g, 'gDif');
	const parte = (no, aliquota, reducao, diferimento) => ({ aliquota: r2(valor(no, aliquota)), reducao: r2(valor(no, reducao)), diferimento: r2(valor(dif, diferimento)) });
	const digitado = {
		cst: valor(g, 'CST'), classificacao: valor(g, 'cClassTrib'),
		ibs_estadual: parte(filho(v, 'uf'), 'pIBSUF', 'pRedAliqUF', 'pDifUF'), ibs_municipal: parte(filho(v, 'mun'), 'pIBSMun', 'pRedAliqMun', 'pDifMun'), cbs: parte(filho(v, 'fed'), 'pCBS', 'pRedAliqCBS', 'pDifCBS'),
	};
	const regular = filho(g, 'gTribRegular');
	if (regular && valor(regular, 'CSTReg')) {
		const a = primeiro(t, 'gTribRegular');
		digitado.regular = {
			cst: valor(regular, 'CSTReg'), classificacao: valor(regular, 'cClassTribReg'),
			ibs_estadual: r2(valor(a, 'pAliqEfeRegIBSUF')), ibs_municipal: r2(valor(a, 'pAliqEfeRegIBSMun')), cbs: r2(valor(a, 'pAliqEfeRegCBS')),
		};
	}
	return { digitado, valores: { ibs: r2(valor(t, 'gIBS/vIBSTot')), cbs: r2(valor(t, 'gCBS/vCBS')) } };
}

function nacional(raiz) {
	const inf = primeiro(raiz, 'infNFSe');
	const dps = primeiro(inf, 'infDPS') || primeiro(raiz, 'infDPS');
	const v = filho(inf, 'valores');
	const vd = filho(dps, 'valores');
	const fed = filho(filho(vd, 'trib'), 'tribFed');
	const pc = filho(fed, 'piscofins');
	const emit = filho(inf, 'emit');
	const servicos = r2(valor(vd, 'vServPrest/vServ'));
	const desconto = r2(valor(vd, 'vDescCondIncond/vDescIncond'));
	const condicionado = r2(valor(vd, 'vDescCondIncond/vDescCond'));
	const iss = r2(valor(v, 'vISSQN'));
	const tributavel = ['', '1'].includes(valor(vd, 'trib/tribMun/tribISSQN'));
	const retido = ['2', '3'].includes(valor(vd, 'trib/tribMun/tpRetISSQN')) && iss > 0;
	const base = r2(valor(v, 'vBC')) || (tributavel ? r2(servicos - desconto) : 0);
	const inss = r2(valor(fed, 'vRetCP'));
	const irrf = r2(valor(fed, 'vRetIRRF'));
	const outras = r2((retido ? iss : 0) + inss + irrf);
	const temLiquido = valor(v, 'vLiq') !== '';
	const liquido = r2(valor(v, 'vLiq'));
	const totalRetido = valor(v, 'vTotalRet') !== '' ? r2(valor(v, 'vTotalRet')) : null;
	const pelaDiferenca = temLiquido ? r2(servicos - desconto - condicionado - liquido - outras) : null;
	return {
		homologacao: valor(dps, 'tpAmb') === '2',
		prestador: {
			inscricao_municipal: valor(emit, 'IM') || valor(dps, 'prest/IM'), nome_fantasia: valor(emit, 'xFant'), email: valor(emit, 'email'),
			simples: ['2', '3'].includes(valor(dps, 'prest/regTrib/opSimpNac')), endereco: endereco(emit, { nacional: true }),
		},
		codigo_servico: digitos(valor(dps, 'serv/cServ/cTribNac')), codigo_municipio: valor(dps, 'serv/cServ/cTribMun'), nbs: digitos(valor(dps, 'serv/cServ/cNBS')),
		servicos, desconto, desconto_condicionado: condicionado, liquido: temLiquido ? liquido : null,
		iss: { aliquota: tributavel ? aliquotaDoIss(valor(v, 'pAliqAplic') || valor(vd, 'trib/tribMun/pAliq'), iss, base) : 0, valor: iss, base, retido },
		inss, irrf,
		contribuicoes: contribuicoesRetidas({
			base: r2(valor(pc, 'vBCPisCofins')) || r2(servicos - desconto), pis: r2(valor(pc, 'vPis')), cofins: r2(valor(pc, 'vCofins')), csll: r2(valor(fed, 'vRetCSLL')),
			tipo: valor(pc, 'tpRetPisCofins'), total: totalRetido !== null && totalRetido >= outras - 0.011 && totalRetido > 0 ? r2(totalRetido - outras) : pelaDiferenca,
		}),
		ibscbs: ibsCbsNacional(inf, dps),
	};
}

function abrasf(raiz) {
	const inf = primeiro(raiz, 'InfNfse');
	const declaracao = primeiro(inf, 'InfDeclaracaoPrestacaoServico') || primeiro(raiz, 'InfDeclaracaoPrestacaoServico') || inf;
	const servico = filho(declaracao, 'Servico') || filho(inf, 'Servico');
	const v = filho(servico, 'Valores');
	const vn = filho(inf, 'ValoresNfse');
	const prest = filho(inf, 'PrestadorServico') || filho(declaracao, 'Prestador');
	const servicos = r2(valor(v, 'ValorServicos'));
	const desconto = r2(valor(v, 'DescontoIncondicionado'));
	const condicionado = r2(valor(v, 'DescontoCondicionado'));
	const iss = r2(algum(vn, ['ValorIss']) || valor(v, 'ValorIss'));
	const retido = (valor(servico, 'IssRetido') || valor(v, 'IssRetido')) === '1';
	const valorRetido = retido ? r2(algum(v, ['ValorIssRetido'])) || iss : 0;
	const base = r2(algum(vn, ['BaseCalculo']) || valor(v, 'BaseCalculo')) || r2(servicos - r2(valor(v, 'ValorDeducoes')) - desconto);
	const inss = r2(valor(v, 'ValorInss'));
	const irrf = r2(valor(v, 'ValorIr'));
	const textoLiquido = algum(vn, ['ValorLiquidoNfse']) || valor(v, 'ValorLiquidoNfse');
	const liquido = textoLiquido === '' ? null : r2(textoLiquido);
	const contrib = { pis: r2(valor(v, 'ValorPis')), cofins: r2(valor(v, 'ValorCofins')), csll: r2(valor(v, 'ValorCsll')) };
	// No ABRASF os três valores são retenções, mas há prefeitura que repete ali os impostos do prestador: o líquido decide
	const semElas = liquido !== null && igual(r2(servicos - desconto - condicionado - valorRetido - inss - irrf), liquido);
	return {
		homologacao: false,
		prestador: {
			inscricao_municipal: valor(prest, 'IdentificacaoPrestador/InscricaoMunicipal') || valor(declaracao, 'Prestador/InscricaoMunicipal'), nome_fantasia: valor(prest, 'NomeFantasia'), email: valor(prest, 'Contato/Email'),
			simples: (valor(declaracao, 'OptanteSimplesNacional') || valor(inf, 'OptanteSimplesNacional')) === '1', endereco: endereco(prest, { nacional: false }),
		},
		codigo_servico: digitos(valor(servico, 'ItemListaServico')), codigo_municipio: valor(servico, 'CodigoTributacaoMunicipio'), nbs: digitos(valor(servico, 'CodigoNbs')),
		servicos, desconto, desconto_condicionado: condicionado, liquido,
		iss: { aliquota: aliquotaDoIss(algum(vn, ['Aliquota']) || valor(v, 'Aliquota'), iss || valorRetido, base), valor: iss || valorRetido, base, retido: retido && valorRetido > 0 },
		inss, irrf, contribuicoes: semElas ? { pis: 0, cofins: 0, csll: 0 } : contrib, ibscbs: null,
	};
}

/** Item da lista da LC 116 (00.00) no começo do código do serviço: 010301, 1.03, 103. Pura. */
function itemDaLista(codigo) {
	const d = digitos(codigo);
	if (!d) return '';
	const quatro = d.length >= 5 ? d.padStart(6, '0').slice(0, 4) : d.padStart(4, '0');
	return `${quatro.slice(0, 2)}.${quatro.slice(2)}`;
}

/** Lê a NFS-e; lança ErroXml quando ela não pode ser usada. */
function lerNota(xml) {
	const conteudo = String(xml || '');
	if (!conteudo.trim()) throw new ErroXml('Envie o arquivo XML da nota.');
	if (conteudo.length > LIMITE) throw new ErroXml('O arquivo passa de 10 MB: escolha o XML de uma nota só.');
	if ((conteudo.match(/<(?:[\w-]+:)?(?:infNFSe|InfNfse)[\s>]/g) || []).length > 1) throw new ErroXml('O arquivo tem mais de uma NFS-e: importe uma nota por vez.');
	let raiz;
	try { raiz = ler(conteudo); } catch (e) { throw new ErroXml('O arquivo não é um XML válido.'); }
	const lida = lerNfse(conteudo);
	if (!lida || lida.layout === 'desconhecido') throw new ErroXml('O arquivo não é o XML de uma NFS-e do padrão nacional ou ABRASF.');
	if (lida.cancelada || primeiro(raiz, 'SubstituicaoNfse') || primeiro(raiz, 'NfseSubstituicao')) throw new ErroXml('A NFS-e do XML está cancelada ou foi substituída por outra.');
	const p = lida.layout === 'nacional' ? nacional(raiz) : abrasf(raiz);
	const numero = Number(digitos(lida.numero)) || 0;
	const documento = documentos.limpar(lida.prestador.doc);
	if (!numero || numero > Number.MAX_SAFE_INTEGER || !documento || !lida.emissao) throw new ErroXml('O XML não traz o número, a emissão ou o CNPJ/CPF do prestador da NFS-e.');
	if (!(p.servicos > 0)) throw new ErroXml('O XML não traz o valor do serviço.');
	const c = p.contribuicoes;
	const bruto = r2(p.servicos - p.desconto);
	const retencoes = r2((p.iss.retido ? p.iss.valor : 0) + p.inss + p.irrf + c.pis + c.cofins + c.csll);
	return {
		layout: lida.layout, numero, chave: /^\d{50}$/.test(lida.chave_nfse) ? lida.chave_nfse : '', codigo_verificacao: lida.codigo_verificacao, emissao: lida.emissao, competencia: lida.competencia,
		homologacao: p.homologacao, municipio: lida.municipio,
		emitente: { documento, fisica: documento.length === 11, razao_social: lida.prestador.nome, inscricao: '', ...p.prestador },
		destinatario: { documento: documentos.limpar(lida.tomador.doc), razao_social: lida.tomador.nome },
		servico: { codigo: p.codigo_servico, item: itemDaLista(p.codigo_servico), municipio: p.codigo_municipio, nbs: p.nbs, descricao: lida.discriminacao.replace(/\\s\\n|\\n|\s+/g, ' ').replace(/ {2,}/g, ' ').trim() },
		valores: { servicos: p.servicos, desconto: p.desconto, desconto_condicionado: p.desconto_condicionado, bruto, retencoes, liquido: p.liquido === null ? r2(bruto - retencoes) : p.liquido },
		iss: p.iss, inss: p.inss, irrf: p.irrf, contribuicoes: c, ibscbs: p.ibscbs,
	};
}

module.exports = { ehNfse, lerNota, ErroXml, aliquotaDoIss, contribuicoesRetidas, itemDaLista };
