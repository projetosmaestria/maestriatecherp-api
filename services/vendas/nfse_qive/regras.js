const { ler, primeiro, filho, valor } = require('../impressao_faturamento/danfe/xml');
const filtros = require('../qive/filtros');
const t = require('./tabelas');

/*
 * Regras puras das Notas Fiscais de Serviço Qive: filtros da consulta, resumo de cada NFS-e a partir do XML e
 * busca/ordem/página da lista.
 *
 * A NFS-e não tem um layout único: a Qive devolve o XML original da prefeitura (originalXml) e, quando consegue, o
 * mesmo XML convertido para o padrão ABRASF (xmlAbrasf). O resumo lê o padrão nacional (infNFSe/infDPS) e o ABRASF
 * (1.0 e 2.x: InfNfse, InfDeclaracaoPrestacaoServico/InfRps). O desktop lia tags de NF-e/CT-e (emit, dest, rem, ide/nCT,
 * imp/vTotDFe) e, nesses XMLs, só achava o emitente do padrão nacional.
 */

const { texto, dataIso } = filtros;
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const dinheiro = (v) => Math.round(numero(v) * 100) / 100;

/** Empresa, período de entrada na Qive (padrão: últimos 10 dias), tipo (tomador por padrão) e "Apenas CNPJ da filial". */
const normalizarConsulta = filtros.criarNormalizadorConsulta({ tipos: t.TIPOS, tipoPadrao: t.TIPO_PADRAO, dias: t.DIAS_PADRAO });

const ORDENACOES = ['emissao', 'numero', 'prestador', 'tomador', 'valor', 'competencia', 'municipio'];

/** Busca, ordem e página da lista (sobre a consulta guardada). */
const normalizarLista = (q = {}) => filtros.normalizarPagina(q, { campos: ORDENACOES, padrao: { campo: 'emissao', direcao: 'desc' } });

const { chaveConsulta } = filtros;

/** Primeiro valor preenchido entre os caminhos (a partir de `no`). */
const qualquer = (no, rotas) => {
	for (const r of rotas) {
		const v = valor(no, r);
		if (v) return v;
	}
	return '';
};

/** Primeiro filho existente entre os nomes. */
const algum = (no, nomes) => {
	for (const n of nomes) {
		const f = filho(no, n);
		if (f) return f;
	}
	return null;
};

const DOC_ABRASF = [
	'IdentificacaoPrestador/CpfCnpj/Cnpj', 'IdentificacaoPrestador/CpfCnpj/Cpf', 'IdentificacaoPrestador/Cnpj',
	'IdentificacaoTomador/CpfCnpj/Cnpj', 'IdentificacaoTomador/CpfCnpj/Cpf',
	'IdentificacaoIntermediario/CpfCnpj/Cnpj', 'IdentificacaoIntermediario/CpfCnpj/Cpf',
	'CpfCnpj/Cnpj', 'CpfCnpj/Cpf', 'Cnpj', 'Cpf',
];
const NOME_ABRASF = ['RazaoSocial', 'NomeFantasia'];

/** Parte (prestador, tomador, intermediário) → { doc, nome }. */
const parte = (no, docs, nomes) => ({ doc: soDigitos(qualquer(no, docs)), nome: qualquer(no, nomes) });

/** Padrão nacional (NFSe/infNFSe com a DPS dentro). */
function lerNacional(raiz) {
	const inf = primeiro(raiz, 'infNFSe');
	if (!inf) return null;
	const dps = primeiro(inf, 'infDPS') || primeiro(raiz, 'infDPS');
	const prestador = parte(filho(inf, 'emit'), ['CNPJ', 'CPF'], ['xNome', 'xFant']);
	if (!prestador.doc) Object.assign(prestador, parte(filho(dps, 'prest'), ['CNPJ', 'CPF'], ['xNome']));
	const retencao = valor(dps, 'valores/trib/tribMun/tpRetISSQN');
	return {
		layout: 'nacional',
		numero: valor(inf, 'nNFSe'),
		chave_nfse: String(inf.atributos.Id || '').replace(/^NFS/, ''),
		codigo_verificacao: '',
		emissao: dataIso(valor(dps, 'dhEmi') || valor(inf, 'dhProc')),
		competencia: dataIso(valor(dps, 'dCompet')),
		prestador,
		tomador: parte(filho(dps, 'toma'), ['CNPJ', 'CPF', 'NIF'], ['xNome']),
		intermediario: parte(filho(dps, 'interm'), ['CNPJ', 'CPF', 'NIF'], ['xNome']),
		valor_servicos: dinheiro(valor(dps, 'valores/vServPrest/vServ')),
		valor_liquido: dinheiro(valor(inf, 'valores/vLiq')),
		valor_iss: dinheiro(valor(inf, 'valores/vISSQN')),
		iss_retido: retencao === '2' || retencao === '3',
		item_servico: valor(dps, 'serv/cServ/cTribNac'),
		discriminacao: valor(dps, 'serv/cServ/xDescServ'),
		municipio: valor(inf, 'xLocPrestacao') || valor(inf, 'xLocIncid') || valor(inf, 'xLocEmi'),
		cancelada: false,
	};
}

/** Padrão ABRASF (1.0: InfNfse com Servico e PrestadorServico; 2.x: InfNfse + InfDeclaracaoPrestacaoServico). */
function lerAbrasf(raiz) {
	const inf = primeiro(raiz, 'InfNfse');
	if (!inf) return null;
	const declaracao = primeiro(inf, 'InfDeclaracaoPrestacaoServico') || primeiro(inf, 'InfRps') || primeiro(raiz, 'InfDeclaracaoPrestacaoServico') || inf;
	const servico = filho(declaracao, 'Servico') || filho(inf, 'Servico');
	const valores = filho(servico, 'Valores');
	const valoresNfse = filho(inf, 'ValoresNfse');
	const prestador = parte(algum(inf, ['PrestadorServico', 'Prestador']), DOC_ABRASF, NOME_ABRASF);
	if (!prestador.doc) Object.assign(prestador, parte(algum(declaracao, ['Prestador', 'PrestadorServico']), DOC_ABRASF, NOME_ABRASF));
	if (!prestador.nome) prestador.nome = qualquer(filho(inf, 'PrestadorServico'), NOME_ABRASF);
	const tomador = algum(declaracao, ['Tomador', 'TomadorServico']) || algum(inf, ['TomadorServico', 'Tomador']);
	const intermediario = algum(declaracao, ['Intermediario', 'IntermediarioServico']) || algum(inf, ['IntermediarioServico', 'Intermediario']);
	const retido = valor(servico, 'IssRetido') || valor(valores, 'IssRetido');
	return {
		layout: 'abrasf',
		numero: valor(inf, 'Numero'),
		chave_nfse: '',
		codigo_verificacao: valor(inf, 'CodigoVerificacao'),
		emissao: dataIso(valor(inf, 'DataEmissao') || valor(declaracao, 'Rps/DataEmissao') || valor(declaracao, 'DataEmissao')),
		competencia: dataIso(valor(declaracao, 'Competencia') || valor(inf, 'Competencia')),
		prestador,
		tomador: parte(tomador, DOC_ABRASF, NOME_ABRASF),
		intermediario: parte(intermediario, DOC_ABRASF, NOME_ABRASF),
		valor_servicos: dinheiro(valor(valores, 'ValorServicos')),
		valor_liquido: dinheiro(valor(valoresNfse, 'ValorLiquidoNfse') || valor(valores, 'ValorLiquidoNfse')),
		valor_iss: dinheiro(valor(valoresNfse, 'ValorIss') || valor(valores, 'ValorIss')),
		iss_retido: retido === '1',
		item_servico: valor(servico, 'ItemListaServico'),
		discriminacao: valor(servico, 'Discriminacao'),
		municipio: valor(inf, 'OrgaoGerador/CodigoMunicipio') || valor(servico, 'CodigoMunicipio'),
		cancelada: Boolean(primeiro(raiz, 'NfseCancelamento')),
	};
}

const VAZIO = {
	layout: 'desconhecido', numero: '', chave_nfse: '', codigo_verificacao: '', emissao: '', competencia: '',
	prestador: { doc: '', nome: '' }, tomador: { doc: '', nome: '' }, intermediario: { doc: '', nome: '' },
	valor_servicos: 0, valor_liquido: 0, valor_iss: 0, iss_retido: false, item_servico: '', discriminacao: '', municipio: '', cancelada: false,
};

/** Lê um XML de NFS-e (nacional ou ABRASF); null quando não reconhece ou está malformado. */
function lerNfse(xml) {
	if (!texto(xml)) return null;
	let raiz;
	try { raiz = ler(xml); } catch (e) { return null; }
	return lerNacional(raiz) || lerAbrasf(raiz);
}

/**
 * Resumo da NFS-e para a grid. Tenta o XML original (o padrão nacional traz a chave e os nomes completos) e depois o
 * ABRASF da Qive. Nunca lança: a nota que nenhum leitor entende fica na lista com layout "desconhecido", só com o id
 * (dá para baixar o XML), como o desktop, que listava todas.
 */
function resumirNfse(id, xml, xmlAbrasf = '') {
	const lido = lerNfse(xml) || lerNfse(xmlAbrasf) || VAZIO;
	return {
		id: texto(id),
		layout: lido.layout,
		numero: lido.numero,
		chave_nfse: lido.chave_nfse,
		codigo_verificacao: lido.codigo_verificacao,
		emissao: lido.emissao,
		competencia: lido.competencia,
		prestador_doc: lido.prestador.doc, prestador: lido.prestador.nome,
		tomador_doc: lido.tomador.doc, tomador: lido.tomador.nome,
		intermediario_doc: lido.intermediario.doc, intermediario: lido.intermediario.nome,
		valor: lido.valor_servicos,
		valor_liquido: lido.valor_liquido,
		valor_iss: lido.valor_iss,
		iss_retido: lido.iss_retido,
		item_servico: lido.item_servico,
		discriminacao: lido.discriminacao,
		municipio: lido.municipio,
		cancelada: lido.cancelada,
	};
}

/** Como o "Texto para pesquisa" do desktop: o texto em qualquer coluna (CNPJ com ou sem pontuação). */
function combinaTexto(n, busca) {
	if (!busca) return true;
	const alvo = filtros.normalizarBusca(busca);
	const campos = [n.id, n.numero, n.prestador, n.tomador, n.intermediario, n.discriminacao, n.codigo_verificacao, n.chave_nfse, n.item_servico, n.municipio];
	if (campos.some((c) => filtros.normalizarBusca(c).includes(alvo))) return true;
	const digitos = soDigitos(busca);
	return digitos.length >= 3 && [n.prestador_doc, n.tomador_doc, n.intermediario_doc].some((c) => String(c).includes(digitos));
}

/** Número da NFS-e para ordenar: numérico quando é só dígitos (a maioria), senão o texto. */
const numeroOrdem = (n) => (/^\d{1,15}$/.test(n.numero) ? n.numero.padStart(15, '0') : n.numero);

const COMPARAR = {
	emissao: (n) => n.emissao, numero: numeroOrdem, prestador: (n) => filtros.normalizarBusca(n.prestador),
	tomador: (n) => filtros.normalizarBusca(n.tomador), valor: (n) => n.valor, competencia: (n) => n.competencia,
	municipio: (n) => filtros.normalizarBusca(n.municipio),
};

/** Filtra pela busca, ordena e pagina a lista guardada. Devolve { total, total_valor, data }. */
function aplicarLista(notas, f) {
	const filtradas = notas.filter((n) => combinaTexto(n, f.texto));
	const total_valor = Math.round(filtradas.reduce((s, n) => s + n.valor, 0) * 100) / 100;
	return { ...filtros.ordenarPaginar(filtradas, f, COMPARAR, (n) => n.id), total_valor };
}

/** Id da NFS-e na Qive (o desktop guarda como "Chave"): letras, números e . _ - até 100 caracteres. */
const idValido = (v) => /^[A-Za-z0-9._-]{1,100}$/.test(texto(v));

module.exports = {
	normalizarConsulta, normalizarLista, chaveConsulta, resumirNfse, lerNfse, aplicarLista, combinaTexto, idValido, soDigitos, ORDENACOES,
};
