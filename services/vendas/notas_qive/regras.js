const { ler, primeiro, filho, valor } = require('../impressao_faturamento/danfe/xml');
const filtros = require('../qive/filtros');
const t = require('./tabelas');

/*
 * Regras puras das Notas Fiscais Qive: filtros da consulta, resumo de cada nota a partir do XML, busca/ordem/página
 * da lista e a sequência de busca do produto do desktop (VerificarProdutosNovos de uFrmPesquisaNFeQive).
 */

const { texto, dataIso } = filtros;
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

/**
 * Filtros que vão para a Qive: empresa, período (de/ate, AAAA-MM-DD), tipo e "Apenas CNPJ da filial" (somente_cnpj,
 * marcado por padrão como no desktop). Sem período: os últimos 10 dias, como o desktop.
 */
const normalizarConsulta = filtros.criarNormalizadorConsulta({ tipos: t.TIPOS, tipoPadrao: t.TIPO_PADRAO, dias: t.DIAS_PADRAO });

const ORDENACOES = ['emissao', 'numero', 'emitente', 'destinatario', 'valor', 'nota_sax', 'chave'];

/** Busca, situação no SAX, ordem e página da lista (sobre a consulta guardada). */
function normalizarLista(q = {}) {
	return {
		...filtros.normalizarPagina(q, { campos: ORDENACOES, padrao: { campo: 'emissao', direcao: 'desc' } }),
		situacao_sax: t.SITUACOES_SAX[q.situacao_sax] ? q.situacao_sax : 'todas',
	};
}

const { chaveConsulta } = filtros;

const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };

/** Resumo da nota para a grid (as colunas do desktop), a partir do XML. Lança Error se o XML não for de NF-e. */
function resumirNota(chave, xml) {
	const raiz = ler(xml);
	const infNFe = primeiro(raiz, 'infNFe');
	if (!infNFe) throw new Error('O XML não é de uma NF-e.');
	const ide = filho(infNFe, 'ide');
	const emit = filho(infNFe, 'emit');
	const dest = filho(infNFe, 'dest');
	const chaveXml = String(infNFe.atributos.Id || '').replace(/^NFe/, '');
	return {
		chave: soDigitos(chave) || chaveXml,
		numero: Number(valor(ide, 'nNF')) || 0,
		serie: Number(valor(ide, 'serie')) || 0,
		emissao: dataIso(valor(ide, 'dhEmi') || valor(ide, 'dEmi')),
		natureza: valor(ide, 'natOp'),
		saida: valor(ide, 'tpNF') !== '0',
		emitente_doc: soDigitos(valor(emit, 'CNPJ') || valor(emit, 'CPF')),
		emitente: valor(emit, 'xNome'),
		destinatario_doc: soDigitos(valor(dest, 'CNPJ') || valor(dest, 'CPF')),
		destinatario: valor(dest, 'xNome'),
		valor: numero(valor(primeiro(infNFe, 'ICMSTot'), 'vNF')),
		itens: (infNFe.filhos || []).filter((f) => f.nome === 'det').length,
	};
}

const { normalizarBusca } = filtros;

/** Como o "Texto para pesquisa" do desktop: o texto em qualquer coluna (CNPJ com ou sem pontuação). */
function combinaTexto(n, busca) {
	if (!busca) return true;
	const alvo = normalizarBusca(busca);
	const digitos = soDigitos(busca);
	const campos = [n.chave, n.numero, n.emitente, n.destinatario, n.natureza, n.nota_sax, n.texto_fornecedor];
	if (campos.some((c) => normalizarBusca(c).includes(alvo))) return true;
	return digitos.length >= 3 && [n.emitente_doc, n.destinatario_doc, n.chave].some((c) => String(c).includes(digitos));
}

const COMPARAR = {
	emissao: (n) => n.emissao, numero: (n) => n.numero, emitente: (n) => normalizarBusca(n.emitente), destinatario: (n) => normalizarBusca(n.destinatario),
	valor: (n) => n.valor, nota_sax: (n) => n.nota_sax || '', chave: (n) => n.chave,
};

/** Filtra, ordena e pagina a lista guardada. Devolve { total, total_valor, data }. */
function aplicarLista(notas, f) {
	const filtradas = notas.filter((n) => combinaTexto(n, f.texto)
		&& (f.situacao_sax === 'todas' || (f.situacao_sax === 'no_sax') === Boolean(n.nota_sax)));
	const total_valor = Math.round(filtradas.reduce((s, n) => s + n.valor, 0) * 100) / 100;
	return { ...filtros.ordenarPaginar(filtradas, f, COMPARAR), total_valor };
}

/** GTIN (EAN-8/12/13/14) com dígito verificador certo, como Cad.validaCEAN do desktop. */
function gtinValido(v) {
	const d = texto(v);
	if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(d)) return false;
	const corpo = d.slice(0, -1).split('').reverse();
	const soma = corpo.reduce((s, c, i) => s + Number(c) * (i % 2 === 0 ? 3 : 1), 0);
	return (10 - (soma % 10)) % 10 === Number(d.slice(-1));
}

/** Código do fornecedor com letra ou símbolo: o desktop procura direto no "Outro código" (e não no código do SAX). */
const codigoComLetraOuSimbolo = (c) => /[A-Za-zÀ-ÿ]/.test(c) || /[.\-*/\\_[\]]/.test(c);

/**
 * Sequência de busca do produto da nota no SAX, igual à do desktop (VerificarProdutosNovos):
 *   1. código com letra/símbolo → Outro código; só números → código do SAX;
 *   2. nenhum ou mais de um → código do produto no fornecedor (for_prod);
 *   3. não achou → código de barras (cEAN válido, não "SEM GTIN"), depois Nº original, depois Outro código.
 * O produto conta como cadastrado quando o último passo feito achou um ou mais.
 * buscar(criterio, valor) → Promise<{ quantidade, produto }>. Devolve { cadastrado, criterio, produto }.
 */
async function localizarProduto({ cProd, cEAN }, buscar) {
	const codigo = texto(cProd);
	const ean = texto(cEAN);
	let r = { quantidade: 0, produto: null };
	let criterio = '';
	const passo = async (c, v) => { criterio = c; r = v === '' ? { quantidade: 0, produto: null } : await buscar(c, v); return r; };
	const unico = () => r.quantidade === 1;

	if (codigoComLetraOuSimbolo(codigo)) await passo('outro_codigo', codigo);
	else await passo('codigo', /^\d{1,18}$/.test(codigo) ? codigo : '');
	if (!unico()) {
		await passo('codigo_fornecedor', codigo);
		if (r.quantidade === 0) {
			if (ean && ean.toUpperCase() !== 'SEM GTIN' && gtinValido(ean)) await passo('codigo_barras', ean);
			if (!unico()) {
				await passo('numero_original', codigo);
				if (!unico()) await passo('outro_codigo', codigo);
			}
		}
	}
	return { cadastrado: r.quantidade > 0, criterio: r.quantidade > 0 ? criterio : '', produto: r.produto };
}

module.exports = {
	normalizarConsulta, normalizarLista, chaveConsulta, resumirNota, aplicarLista, combinaTexto, gtinValido, localizarProduto,
	codigoComLetraOuSimbolo, soDigitos, dataIso, ORDENACOES,
};
