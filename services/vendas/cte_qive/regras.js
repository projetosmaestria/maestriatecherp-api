const { ler, primeiro, filho, todos, valor } = require('../impressao_faturamento/danfe/xml');
const filtros = require('../qive/filtros');
const t = require('./tabelas');

/*
 * Regras puras dos Conhecimentos de Transporte Qive: filtros da consulta, resumo de cada CT-e a partir do XML,
 * busca/situação no SAX/ordem/página da lista e a conferência do faturamento do desktop (sbFaturarClick).
 *
 * O desktop lê do XML: emitente (emit), remetente (rem), destinatário (dest), número (ide/nCT), emissão (ide/dhEmi) e
 * o valor (imp/vTotDFe ou, sem ele, vPrest/vTPrest). A web lê também o tomador, a série, o CFOP, a natureza, o modal,
 * o percurso, a carga e as NF-e transportadas.
 */

const { texto, dataIso, normalizarBusca } = filtros;
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const textoDe = (no) => (no ? no.texto.trim() : '');
const dinheiro = (v) => Math.round(numero(v) * 100) / 100;

/** Empresa, período de entrada na Qive (padrão: últimos 10 dias), tipo (tomador por padrão) e "Apenas CNPJ da filial". */
const normalizarConsulta = filtros.criarNormalizadorConsulta({ tipos: t.TIPOS, tipoPadrao: t.TIPO_PADRAO, dias: t.DIAS_PADRAO });

const ORDENACOES = ['emissao', 'numero', 'emitente', 'remetente', 'destinatario', 'tomador', 'valor', 'nota_sax', 'chave'];

/** Busca, situação no SAX, ordem e página da lista (sobre a consulta guardada). */
function normalizarLista(q = {}) {
	return {
		...filtros.normalizarPagina(q, { campos: ORDENACOES, padrao: { campo: 'emissao', direcao: 'desc' } }),
		situacao_sax: t.SITUACOES_SAX[q.situacao_sax] ? q.situacao_sax : 'todas',
	};
}

const { chaveConsulta } = filtros;

/** Parte do CT-e (emit, rem, exped, receb, dest, toma4) → { doc, nome, municipio, uf }. */
function parte(no) {
	if (!no) return { doc: '', nome: '', municipio: '', uf: '' };
	const endereco = (no.filhos || []).find((f) => /^ender/.test(f.nome));
	return {
		doc: soDigitos(valor(no, 'CNPJ') || valor(no, 'CPF')),
		nome: valor(no, 'xNome'),
		municipio: valor(endereco, 'xMun'),
		uf: valor(endereco, 'UF'),
	};
}

/** Quem é o tomador: ide/toma3/toma (0 a 3) ou ide/toma4 (outros, com os dados dentro). */
function tomadorDo(ide, partes) {
	const toma4 = filho(ide, 'toma4');
	if (toma4) return { papel: 'outros', ...parte(toma4) };
	const codigo = valor(ide, 'toma3/toma') || valor(ide, 'toma03/toma') || valor(ide, 'toma');
	const papel = t.TOMADORES[codigo];
	if (!papel || papel === 'outros') return { papel: '', doc: '', nome: '', municipio: '', uf: '' };
	return { papel, ...partes[papel] };
}

/**
 * Resumo do CT-e para a grid, a partir do XML. Lança Error se o XML não for de CT-e. O valor segue o desktop:
 * imp/vTotDFe quando existe; senão o total da prestação (vPrest/vTPrest).
 */
function resumirCte(chave, xml) {
	const raiz = ler(xml);
	const inf = primeiro(raiz, 'infCte') || primeiro(raiz, 'infCTe');
	if (!inf) throw new Error('O XML não é de um CT-e.');
	const ide = filho(inf, 'ide');
	const partes = {
		emitente: parte(filho(inf, 'emit')), remetente: parte(filho(inf, 'rem')), expedidor: parte(filho(inf, 'exped')),
		recebedor: parte(filho(inf, 'receb')), destinatario: parte(filho(inf, 'dest')),
	};
	const tomador = tomadorDo(ide, partes);
	const vPrest = filho(inf, 'vPrest');
	const imp = filho(inf, 'imp');
	const norm = filho(inf, 'infCTeNorm');
	const carga = filho(norm, 'infCarga');
	const notas = todos(filho(norm, 'infDoc'), 'infNFe').map((n) => soDigitos(valor(n, 'chave'))).filter(Boolean);
	const prot = primeiro(raiz, 'infProt');
	const chaveXml = String(inf.atributos.Id || '').replace(/^CTe/, '');
	const valorTotal = valor(imp, 'vTotDFe');
	const origem = [valor(ide, 'xMunIni'), valor(ide, 'UFIni')].filter(Boolean).join('/');
	const destino = [valor(ide, 'xMunFim'), valor(ide, 'UFFim')].filter(Boolean).join('/');
	return {
		chave: soDigitos(chave) || soDigitos(chaveXml),
		numero: Number(valor(ide, 'nCT')) || 0,
		serie: Number(valor(ide, 'serie')) || 0,
		modelo: valor(ide, 'mod'),
		emissao: dataIso(valor(ide, 'dhEmi')),
		cfop: valor(ide, 'CFOP'),
		natureza: valor(ide, 'natOp'),
		tipo_cte: t.TIPOS_CTE[valor(ide, 'tpCTe')] || '',
		modal: t.MODAIS[valor(ide, 'modal')] || '',
		origem, destino, percurso: origem || destino ? `${origem || '?'} → ${destino || '?'}` : '',
		emitente_doc: partes.emitente.doc, emitente: partes.emitente.nome,
		remetente_doc: partes.remetente.doc, remetente: partes.remetente.nome,
		destinatario_doc: partes.destinatario.doc, destinatario: partes.destinatario.nome,
		expedidor: partes.expedidor.nome, recebedor: partes.recebedor.nome,
		tomador_papel: tomador.papel, tomador_doc: tomador.doc, tomador: tomador.nome,
		valor: dinheiro(valorTotal || valor(vPrest, 'vTPrest')),
		valor_prestacao: dinheiro(valor(vPrest, 'vTPrest')),
		valor_receber: dinheiro(valor(vPrest, 'vRec')),
		valor_icms: dinheiro(textoDe(primeiro(imp, 'vICMS')) || textoDe(primeiro(imp, 'vICMSST'))),
		valor_carga: dinheiro(valor(carga, 'vCarga')),
		produto_predominante: valor(carga, 'proPred'),
		notas_transportadas: notas,
		protocolo: valor(prot, 'nProt'),
		situacao_sefaz: valor(prot, 'cStat'),
		_partes: partes,
	};
}

/** Resumo sem os dados internos (o que vai para a lista). */
const semInternos = ({ _partes, ...r }) => r;

/** Como o "Texto para pesquisa" do desktop: o texto em qualquer coluna (CNPJ com ou sem pontuação). */
function combinaTexto(c, busca) {
	if (!busca) return true;
	const alvo = normalizarBusca(busca);
	const campos = [c.chave, c.numero, c.emitente, c.remetente, c.destinatario, c.tomador, c.natureza, c.cfop, c.origem, c.destino, c.nota_sax, c.produto_predominante];
	if (campos.some((x) => normalizarBusca(x).includes(alvo))) return true;
	const digitos = soDigitos(busca);
	return digitos.length >= 3 && [c.emitente_doc, c.remetente_doc, c.destinatario_doc, c.tomador_doc, c.chave, ...(c.notas_transportadas || [])].some((x) => String(x).includes(digitos));
}

const COMPARAR = {
	emissao: (c) => c.emissao, numero: (c) => c.numero, emitente: (c) => normalizarBusca(c.emitente), remetente: (c) => normalizarBusca(c.remetente),
	destinatario: (c) => normalizarBusca(c.destinatario), tomador: (c) => normalizarBusca(c.tomador), valor: (c) => c.valor,
	nota_sax: (c) => c.nota_sax || '', chave: (c) => c.chave,
};

/** Filtra pela busca e pela situação no SAX, ordena e pagina a lista guardada. Devolve { total, total_valor, data }. */
function aplicarLista(conhecimentos, f) {
	const filtrados = conhecimentos.filter((c) => combinaTexto(c, f.texto)
		&& (f.situacao_sax === 'todas' || (f.situacao_sax === 'no_sax') === Boolean(c.nota_sax)));
	const total_valor = Math.round(filtrados.reduce((s, c) => s + c.valor, 0) * 100) / 100;
	return { ...filtros.ordenarPaginar(filtrados, f, COMPARAR), total_valor };
}

/**
 * Conferência do faturamento, na ordem do desktop (sbFaturarClick): o XML; o remetente cadastrado como fornecedor; o
 * destinatário cadastrado como cliente; o emitente (a transportadora) cadastrado como fornecedor, que vira o
 * fornecedor da nota de entrada. `cadastros` = { remetente, destinatario, emitente } com { codigo, nome } ou null.
 * Devolve { itens: [{ papel, rotulo, doc, nome, cadastro, ok, pendencia }], pendencias, pronto }.
 */
function conferirFaturamento(resumo, cadastros) {
	const itens = [
		{ papel: 'remetente', rotulo: 'Remetente como fornecedor', doc: resumo.remetente_doc, nome: resumo.remetente, cadastro: cadastros.remetente, tipo: 'fornecedor' },
		{ papel: 'destinatario', rotulo: 'Destinatário como cliente', doc: resumo.destinatario_doc, nome: resumo.destinatario, cadastro: cadastros.destinatario, tipo: 'cliente' },
		{ papel: 'emitente', rotulo: 'Transportadora (emitente) como fornecedor', doc: resumo.emitente_doc, nome: resumo.emitente, cadastro: cadastros.emitente, tipo: 'fornecedor' },
	].map((i) => ({
		...i, cadastro: i.cadastro || null, ok: Boolean(i.cadastro),
		pendencia: i.cadastro ? '' : `${i.rotulo.split(' como ')[0]} (${i.doc || 'sem CNPJ/CPF'}) não está cadastrado como ${i.tipo} no SAX.`,
	}));
	const pendencias = itens.filter((i) => !i.ok).map((i) => i.pendencia);
	return { itens, pendencias, pronto: !pendencias.length };
}

const chaveValida = (v) => /^\d{44}$/.test(soDigitos(v));

module.exports = {
	normalizarConsulta, normalizarLista, chaveConsulta, resumirCte, semInternos, aplicarLista, combinaTexto, conferirFaturamento,
	chaveValida, soDigitos, ORDENACOES,
};
