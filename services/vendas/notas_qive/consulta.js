const zlib = require('zlib');
const PDFDocument = require('pdfkit');
const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../utils/banco_empresa');
const { ler, primeiro, todos, filho, valor } = require('../impressao_faturamento/danfe/xml');
const { lerDanfe } = require('../impressao_faturamento/danfe/leitura');
const { desenharDanfe, numerarFolhas } = require('../impressao_faturamento/danfe/pdf');
const qive = require('../qive/cliente');
const { criarMemoria } = require('../qive/memoria');
const { empresasAtivas, cnpjDaEmpresa, formatarDoc } = require('../qive/empresas');
const filiais = require('../../../utils/filiais_usuario');
const { notaComAChave } = require('../../compra/xml_nota/conferencia');
const vinculo = require('../../compra/documento_recebido/vinculo');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Consulta das Notas Fiscais Qive: empresas com a integração ativa, a lista da Qive (guardada por CACHE_MINUTOS) com a
 * nota já lançada no SAX (cad_nf.CHAVE_NFE, como a coluna "Nota fiscal SAX" do desktop) e o fornecedor do emitente,
 * a prévia da nota com a conferência para o faturamento (fornecedor e produtos, como o desktop confere antes de
 * faturar), o XML e o DANFE.
 */

const memoria = criarMemoria({ minutos: t.CACHE_MINUTOS });
const comprimir = (xml) => zlib.deflateRawSync(Buffer.from(xml, 'utf8'));
const descomprimir = (z) => zlib.inflateRawSync(z).toString('utf8');
const LIMPAR_DOC = (c) => `REPLACE(REPLACE(REPLACE(${c}, '.', ''), '-', ''), '/', '')`;

/** Opções da tela: empresas ativas, tipos e situações no SAX. */
async function opcoes() {
	return {
		empresas: await empresasAtivas(),
		tipos: Object.fromEntries(Object.entries(t.TIPOS).map(([k, v]) => [k, { rotulo: v.rotulo, ajuda: v.ajuda }])),
		tipo_padrao: t.TIPO_PADRAO, situacoes_sax: t.SITUACOES_SAX, dias_padrao: t.DIAS_PADRAO, max_notas: t.MAX_NOTAS, cache_minutos: t.CACHE_MINUTOS,
	};
}

/** Notas do SAX com estas chaves: { chave: 'série/número, ...' } (o group_concat do desktop). */
async function notasNoSax(chaves) {
	if (!chaves.length) return {};
	const linhas = await b.consultar(`
		SELECT nf.CHAVE_NFE AS chave, GROUP_CONCAT(CONCAT(COALESCE(TRIM(s.NOME), nf.SERIE), '/', nf.NUMERO_NF) ORDER BY nf.CODIGO SEPARATOR ', ') AS notas
		FROM ${b.PRI()}.cad_nf nf LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = nf.SERIE
		WHERE nf.CHAVE_NFE IN (:chaves) GROUP BY nf.CHAVE_NFE`, { chaves });
	return Object.fromEntries(linhas.map((l) => [l.chave, l.notas]));
}

/** Fornecedores pelo CNPJ/CPF (como TFornecedor.CreateCNPJ: o primeiro cadastrado): { doc: { codigo, nome } }. */
async function fornecedoresPorDoc(docs) {
	const lista = [...new Set(docs.filter(Boolean))];
	if (!lista.length) return {};
	const linhas = await b.consultar(`
		SELECT CODIGO AS codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) AS nome, ${LIMPAR_DOC('CNPJ')} AS doc
		FROM ${b.PUB()}.cad_forn WHERE ${LIMPAR_DOC('CNPJ')} IN (:lista) ORDER BY CODIGO`, { lista });
	const r = {};
	linhas.forEach((l) => { if (!r[l.doc]) r[l.doc] = { codigo: Number(l.codigo), nome: l.nome || '' }; });
	return r;
}

/** Busca na Qive e monta a consulta guardada: { consulta, notas (sem XML), xml: Map(chave → XML comprimido), ... }. */
async function consultarQive(consulta) {
	const config = await qive.configuracaoAtiva(consulta.empresa);
	const cnpj = consulta.somente_cnpj ? await cnpjDaEmpresa(consulta.empresa) : '';
	if (consulta.somente_cnpj && !cnpj) throw new ErroBaixa(422, 'A empresa não tem CNPJ no cadastro. Desmarque "Apenas o CNPJ da empresa" ou corrija o cadastro da empresa.');
	const { notas: brutas, truncado } = await qive.buscarNotas(config, {
		papel: t.TIPOS[consulta.tipo].papel, cnpj, de: consulta.de, ate: consulta.ate, porPagina: t.POR_PAGINA_QIVE, maximo: t.MAX_NOTAS,
	});

	const notas = [];
	const xml = new Map();
	const falhas = [];
	for (const n of brutas) {
		if (xml.has(n.chave)) continue; // a mesma chave em duas páginas: fica uma (o Locate do desktop)
		try {
			const resumo = regras.resumirNota(n.chave, n.xml);
			notas.push(resumo);
			xml.set(resumo.chave, comprimir(n.xml));
		} catch (e) {
			falhas.push({ chave: n.chave, motivo: e.message });
		}
	}
	const [noSax, fornecedores] = await Promise.all([notasNoSax(notas.map((n) => n.chave)), fornecedoresPorDoc(notas.map((n) => n.emitente_doc))]);
	notas.forEach((n) => {
		n.nota_sax = noSax[n.chave] || '';
		const f = fornecedores[n.emitente_doc];
		n.fornecedor = f ? f.codigo : 0;
		n.texto_fornecedor = f ? `${f.codigo} - ${f.nome}` : '';
	});
	return { consulta, notas, xml, truncado, falhas, consultado_em: new Date().toISOString(), base: bancoEmpresa.prefixo() };
}

/** Consulta guardada (ou nova, quando atualizar ou vencida). */
async function obter(consulta, { atualizar = false } = {}) {
	const chave = regras.chaveConsulta(bancoEmpresa.prefixo(), consulta);
	const guardada = !atualizar && memoria.ler(chave);
	if (guardada) return guardada;
	return memoria.gravar(chave, await consultarQive(consulta));
}

const paraLista = (n) => ({
	...n, emitente_doc: formatarDoc(n.emitente_doc), destinatario_doc: formatarDoc(n.destinatario_doc),
});

/** Lista para a grid: filtros da Qive + busca, situação no SAX, ordem e página. */
async function listar(q = {}) {
	const consulta = regras.normalizarConsulta(q);
	const lista = regras.normalizarLista(q);
	const dados = await obter(consulta, { atualizar: q.atualizar === '1' || q.atualizar === 'S' });
	if (q.conferir_sax === '1') { // depois de lançar pela tela da nota de entrada: relê só o SAX, sem consultar a Qive de novo
		const noSax = await notasNoSax(dados.notas.map((n) => n.chave));
		dados.notas.forEach((n) => { n.nota_sax = noSax[n.chave] || ''; });
	}
	const r = regras.aplicarLista(dados.notas, lista);
	return {
		total: r.total, total_valor: r.total_valor, data: r.data.map(paraLista),
		total_qive: dados.notas.length, no_sax: dados.notas.filter((n) => n.nota_sax).length,
		truncado: dados.truncado, falhas: dados.falhas, consultado_em: dados.consultado_em, consulta,
	};
}

/** XML de uma nota: da consulta guardada ou, se ela já venceu, da Qive pela chave. */
async function xmlDaNota(q = {}) {
	const chave = regras.soDigitos(q.chave);
	if (chave.length !== 44) throw new ErroBaixa(422, 'Chave de acesso inválida.');
	const consulta = regras.normalizarConsulta(q);
	const daEmpresa = (v) => v.base === bancoEmpresa.prefixo() && v.consulta.empresa === consulta.empresa;
	const guardado = memoria.procurar((v) => daEmpresa(v) && v.xml.get(chave));
	if (guardado) return { chave, consulta, xml: descomprimir(guardado) };
	const config = await qive.configuracaoAtiva(consulta.empresa);
	const nota = await qive.buscarPorChave(config, { papel: t.TIPOS[consulta.tipo].papel, chave });
	if (!nota) throw new ErroBaixa(404, 'A nota não foi encontrada na Qive para esta empresa e este tipo.');
	return { chave, consulta, xml: nota.xml };
}

const CRITERIOS = {
	codigo: 'P.CODIGO = :v', outro_codigo: 'P.OUTRO_COD = :v', codigo_fornecedor: 'FP.COD_PROD = :v',
	codigo_barras: 'P.NUM_FABRICANTE = :v', numero_original: 'P.NUM_ORIGINAL = :v',
};
const ROTULOS_CRITERIO = {
	codigo: 'código do MaestriaTech', outro_codigo: 'outro código', codigo_fornecedor: 'código no fornecedor', codigo_barras: 'código de barras', numero_original: 'nº original',
};

/** Busca do produto como o desktop (mesmas junções; até 2 linhas basta para saber se achou um ou mais). */
function buscadorDeProdutos(fornecedor) {
	return async (criterio, v) => {
		const linhas = await b.consultar(`
			SELECT P.CODIGO AS codigo, TRIM(P.DESCRICAO) AS descricao
			FROM ${b.PUB()}.cad_prod P
			LEFT JOIN ${b.PRI()}.for_prod FP ON FP.PRODUTO = P.CODIGO AND FP.FORNECEDOR = :f
			LEFT JOIN ${b.PUB()}.unid_prod UP ON UP.PRODUTO = P.CODIGO AND UP.PADR_ENT = 'S'
			WHERE P.CODIGO <> 0 AND ${CRITERIOS[criterio]} LIMIT 2`, { f: fornecedor || 0, v });
		return { quantidade: linhas.length, produto: linhas[0] ? { codigo: Number(linhas[0].codigo), descricao: linhas[0].descricao || '' } : null };
	};
}

/** Produtos da nota (cProd/cEAN de cada det) conferidos com o cadastro do SAX. */
async function conferirProdutos(xml, fornecedor) {
	const infNFe = primeiro(ler(xml), 'infNFe');
	const buscar = buscadorDeProdutos(fornecedor);
	const dets = todos(infNFe, 'det');
	const resultado = [];
	for (let i = 0; i < dets.length; i += 10) {
		const lote = dets.slice(i, i + 10);
		resultado.push(...await Promise.all(lote.map(async (det) => {
			const p = filho(det, 'prod');
			const item = { item: Number(det.atributos.nItem) || 0, codigo: valor(p, 'cProd'), ean: valor(p, 'cEAN'), descricao: valor(p, 'xProd'), ncm: valor(p, 'NCM'), quantidade: Number(valor(p, 'qCom')) || 0, unidade: valor(p, 'uCom'), total: Number(valor(p, 'vProd')) || 0 };
			const r = await regras.localizarProduto({ cProd: item.codigo, cEAN: item.ean }, buscar);
			return { ...item, cadastrado: r.cadastrado, achado_por: r.criterio ? ROTULOS_CRITERIO[r.criterio] : '', produto: r.produto };
		})));
	}
	return resultado;
}

/**
 * Prévia da nota: dados do DANFE, a nota no SAX e a conferência para o faturamento como entrada (o fornecedor do
 * emitente e os produtos que o SAX desktop procuraria; sem eles o desktop não fatura a nota).
 */
async function detalhe(q = {}) {
	const { chave, xml } = await xmlDaNota(q);
	let danfe;
	try {
		danfe = lerDanfe(xml);
	} catch (e) {
		throw new ErroBaixa(422, `O XML desta nota não pôde ser lido (${e.message}).`);
	}
	const resumo = regras.resumirNota(chave, xml);
	const [noSax, fornecedores] = await Promise.all([notasNoSax([chave]), fornecedoresPorDoc([resumo.emitente_doc])]);
	const fornecedor = fornecedores[resumo.emitente_doc] || null;
	const produtos = await conferirProdutos(xml, fornecedor && fornecedor.codigo);
	const semCadastro = produtos.filter((p) => !p.cadastrado).length;
	const pendencias = [];
	if (!fornecedor) pendencias.push(`O emitente (${formatarDoc(resumo.emitente_doc)}) não está cadastrado como fornecedor no SAX.`);
	if (semCadastro) pendencias.push(`${semCadastro} produto${semCadastro === 1 ? '' : 's'} sem cadastro no SAX.`);
	return {
		chave, resumo: paraLista({ ...resumo, nota_sax: noSax[chave] || '' }), danfe: { ...danfe, itens: undefined }, fornecedor, produtos, pendencias,
		pronta_para_faturar: !pendencias.length,
	};
}

/** NF-e pronta para a tela da nota de entrada: { empresa, numero, emitente, valor, xml }. */
async function entrada(req, q = {}) {
	const { chave, consulta, xml } = await xmlDaNota(q);
	if (!(await filiais.liberada(req, consulta.empresa))) throw new ErroBaixa(403, 'A empresa escolhida não está liberada para você.');
	const lancada = await notaComAChave(chave, consulta.empresa);
	if (lancada) throw new ErroBaixa(409, `A NF-e já foi lançada: nota nº ${lancada.NUMERO_NF} (código ${lancada.CODIGO}).`);
	const motivo = await vinculo.motivoDaChave(chave, consulta.empresa);
	if (motivo) throw new ErroBaixa(422, motivo);
	const r = regras.resumirNota(chave, xml);
	return { empresa: consulta.empresa, numero: r.numero, emitente: r.emitente, valor: r.valor, xml };
}

/** XML da nota para baixar. */
async function xml(q = {}) {
	const r = await xmlDaNota(q);
	return { chave: r.chave, xml: r.xml };
}

/** DANFE em PDF (o mesmo desenho da Impressão em lote). */
async function danfePdf(q = {}) {
	const { chave, xml: conteudo } = await xmlDaNota(q);
	return { chave, pdf: await pdfDoDanfe(chave, conteudo) };
}

/** PDF do DANFE de um XML autorizado (usado também pelos Documentos fiscais recebidos). */
async function pdfDoDanfe(chave, conteudo) {
	let dados;
	try {
		dados = lerDanfe(conteudo);
	} catch (e) {
		throw new ErroBaixa(422, `O XML desta nota não pôde ser lido (${e.message}).`);
	}
	const pdf = await new Promise((resolve, reject) => {
		const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, autoFirstPage: false, info: { Title: `NF-e ${chave}`, Producer: 'MaestriaTech' } });
		const partes = [];
		doc.on('data', (p) => partes.push(p));
		doc.on('end', () => resolve(Buffer.concat(partes)));
		doc.on('error', reject);
		try {
			numerarFolhas(doc, desenharDanfe(doc, dados));
			doc.end();
		} catch (e) { reject(e); }
	});
	return pdf;
}

module.exports = { opcoes, empresasAtivas, listar, detalhe, entrada, xml, danfePdf, memoria, formatarDoc, pdfDoDanfe, fornecedoresPorDoc, conferirProdutos };
