const zlib = require('zlib');
const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../utils/banco_empresa');
const qive = require('../qive/cliente');
const { criarMemoria } = require('../qive/memoria');
const { empresasAtivas, cnpjDaEmpresa, formatarDoc } = require('../qive/empresas');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Consulta dos Conhecimentos de Transporte Qive: empresas com a integração ativa, a lista da Qive (guardada por
 * CACHE_MINUTOS) com o faturamento já lançado no SAX (cad_nf.CHAVE_NFE com a chave do CT-e, onde o faturamento do
 * desktop grava a chave), a prévia com a conferência do faturamento e o XML. Só consulta: nada é gravado.
 */

const memoria = criarMemoria({ minutos: t.CACHE_MINUTOS });
const comprimir = (xml) => zlib.deflateRawSync(Buffer.from(xml, 'utf8'));
const descomprimir = (z) => zlib.inflateRawSync(z).toString('utf8');
const LIMPAR_DOC = (c) => `REPLACE(REPLACE(REPLACE(REPLACE(${c}, '.', ''), '-', ''), '/', ''), ' ', '')`;

/** Opções da tela: empresas ativas, tipos, situações no SAX e limites. */
async function opcoes() {
	return {
		empresas: await empresasAtivas(),
		tipos: Object.fromEntries(Object.entries(t.TIPOS).map(([k, v]) => [k, { rotulo: v.rotulo, ajuda: v.ajuda }])),
		tipo_padrao: t.TIPO_PADRAO, situacoes_sax: t.SITUACOES_SAX, dias_padrao: t.DIAS_PADRAO, max_conhecimentos: t.MAX_CONHECIMENTOS, cache_minutos: t.CACHE_MINUTOS,
	};
}

/** Faturamentos do SAX com estas chaves: { chave: 'série/número, ...' } (o group_concat do desktop). */
async function notasNoSax(chaves) {
	if (!chaves.length) return {};
	const linhas = await b.consultar(`
		SELECT nf.CHAVE_NFE AS chave, GROUP_CONCAT(CONCAT(COALESCE(TRIM(s.NOME), nf.SERIE), '/', nf.NUMERO_NF) ORDER BY nf.CODIGO SEPARATOR ', ') AS notas
		FROM ${b.PRI()}.cad_nf nf LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = nf.SERIE
		WHERE nf.CHAVE_NFE IN (:chaves) GROUP BY nf.CHAVE_NFE`, { chaves });
	return Object.fromEntries(linhas.map((l) => [l.chave, l.notas]));
}

/** Cadastro pelo CNPJ/CPF (o primeiro cadastrado, como TFornecedor/TCliente.CreateCNPJ): { doc: { codigo, nome } }. */
async function cadastrosPorDoc(tabela, docs) {
	const lista = [...new Set(docs.filter(Boolean))];
	if (!lista.length) return {};
	const sql = tabela === 'fornecedor'
		? `SELECT CODIGO AS codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) AS nome, ${LIMPAR_DOC('CNPJ')} AS doc
			FROM ${b.PUB()}.cad_forn WHERE ${LIMPAR_DOC('CNPJ')} IN (:lista) ORDER BY CODIGO`
		: `SELECT CODIGO AS codigo, TRIM(COALESCE(NULLIF(TRIM(APELIDO), ''), NOME)) AS nome, ${LIMPAR_DOC('CPF')} AS doc
			FROM ${b.PUB()}.cad_clie WHERE ${LIMPAR_DOC('CPF')} IN (:lista) ORDER BY CODIGO`;
	const r = {};
	(await b.consultar(sql, { lista })).forEach((l) => { if (!r[l.doc]) r[l.doc] = { codigo: Number(l.codigo), nome: l.nome || '' }; });
	return r;
}

/** Busca na Qive e monta a consulta guardada: { consulta, conhecimentos (sem XML), xml: Map(chave → XML comprimido), ... }. */
async function consultarQive(consulta) {
	const config = await qive.configuracaoAtiva(consulta.empresa);
	const cnpj = consulta.somente_cnpj ? await cnpjDaEmpresa(consulta.empresa) : '';
	if (consulta.somente_cnpj && !cnpj) throw new ErroBaixa(422, 'A empresa não tem CNPJ no cadastro. Desmarque "Apenas o CNPJ da empresa" ou corrija o cadastro da empresa.');
	const { conhecimentos: brutos, truncado } = await qive.buscarCte(config, {
		tomador: t.TIPOS[consulta.tipo].tomador, cnpj, de: consulta.de, ate: consulta.ate, maximo: t.MAX_CONHECIMENTOS,
	});

	const conhecimentos = [];
	const xml = new Map();
	const falhas = [];
	for (const c of brutos) {
		if (c.chave && xml.has(c.chave)) continue; // a mesma chave em duas páginas: fica uma (o Locate do desktop)
		try {
			const resumo = regras.semInternos(regras.resumirCte(c.chave, c.xml));
			if (!regras.chaveValida(resumo.chave) || xml.has(resumo.chave)) continue;
			conhecimentos.push(resumo);
			xml.set(resumo.chave, comprimir(c.xml));
		} catch (e) {
			falhas.push({ chave: c.chave, motivo: e.message });
		}
	}
	const noSax = await notasNoSax(conhecimentos.map((c) => c.chave));
	conhecimentos.forEach((c) => { c.nota_sax = noSax[c.chave] || ''; });
	return { consulta, conhecimentos, xml, truncado, falhas, consultado_em: new Date().toISOString(), base: bancoEmpresa.prefixo() };
}

/** Consulta guardada (ou nova, quando atualizar ou vencida). */
async function obter(consulta, { atualizar = false } = {}) {
	const chave = regras.chaveConsulta(bancoEmpresa.prefixo(), consulta);
	const guardada = !atualizar && memoria.ler(chave);
	if (guardada) return guardada;
	return memoria.gravar(chave, await consultarQive(consulta));
}

const paraLista = (c) => ({
	...c,
	emitente_doc: formatarDoc(c.emitente_doc), remetente_doc: formatarDoc(c.remetente_doc),
	destinatario_doc: formatarDoc(c.destinatario_doc), tomador_doc: formatarDoc(c.tomador_doc),
});

/** Lista para a grid: filtros da Qive + busca, situação no SAX, ordem e página. */
async function listar(q = {}) {
	const consulta = regras.normalizarConsulta(q);
	const lista = regras.normalizarLista(q);
	const dados = await obter(consulta, { atualizar: q.atualizar === '1' || q.atualizar === 'S' });
	const r = regras.aplicarLista(dados.conhecimentos, lista);
	return {
		total: r.total, total_valor: r.total_valor, data: r.data.map(paraLista),
		total_qive: dados.conhecimentos.length, no_sax: dados.conhecimentos.filter((c) => c.nota_sax).length,
		truncado: dados.truncado, falhas: dados.falhas, consultado_em: dados.consultado_em, consulta,
	};
}

/**
 * XML de um CT-e: da consulta guardada desta empresa ou, se ela já venceu, da mesma consulta feita de novo (a Qive
 * não tem busca de CT-e pela chave). Devolve { chave, xml }.
 */
async function xmlDoConhecimento(q = {}) {
	const chave = regras.soDigitos(q.chave);
	if (!regras.chaveValida(chave)) throw new ErroBaixa(422, 'Chave de acesso inválida.');
	const consulta = regras.normalizarConsulta(q);
	const daEmpresa = (v) => v.base === bancoEmpresa.prefixo() && v.consulta.empresa === consulta.empresa;
	const guardado = memoria.procurar((v) => daEmpresa(v) && v.xml.get(chave))
		|| (await obter(consulta)).xml.get(chave);
	if (!guardado) throw new ErroBaixa(404, 'O conhecimento não foi encontrado na Qive para esta empresa, este tipo e este período. Clique em "Consultar a Qive" e tente de novo.');
	return { chave, xml: descomprimir(guardado) };
}

/**
 * Prévia do CT-e: os dados do conhecimento, o faturamento no SAX e a conferência que o desktop faz antes de faturar
 * (remetente como fornecedor, destinatário como cliente e a transportadora como fornecedor).
 */
async function detalhe(q = {}) {
	const { chave, xml } = await xmlDoConhecimento(q);
	let lido;
	try {
		lido = regras.resumirCte(chave, xml);
	} catch (e) {
		throw new ErroBaixa(422, `O XML deste conhecimento não pôde ser lido (${e.message}).`);
	}
	const resumo = regras.semInternos(lido);
	const [noSax, fornecedores, clientes] = await Promise.all([
		notasNoSax([chave]), cadastrosPorDoc('fornecedor', [resumo.remetente_doc, resumo.emitente_doc]), cadastrosPorDoc('cliente', [resumo.destinatario_doc]),
	]);
	const conferencia = regras.conferirFaturamento(resumo, {
		remetente: fornecedores[resumo.remetente_doc], destinatario: clientes[resumo.destinatario_doc], emitente: fornecedores[resumo.emitente_doc],
	});
	conferencia.itens.forEach((i) => { i.doc = formatarDoc(i.doc); });
	const partes = Object.fromEntries(Object.entries(lido._partes).map(([k, p]) => [k, { ...p, doc: formatarDoc(p.doc) }]));
	return { chave, resumo: paraLista({ ...resumo, nota_sax: noSax[chave] || '' }), partes, conferencia };
}

/** Põe o faturamento do SAX nos CT-e das consultas guardadas desta base (depois de lançar), sem consultar a Qive de novo. */
async function atualizarNoSax(chaves) {
	const noSax = await notasNoSax(chaves);
	memoria.procurar((v) => {
		if (v.base === bancoEmpresa.prefixo()) {
			v.conhecimentos.forEach((c) => { if (noSax[c.chave]) c.nota_sax = noSax[c.chave]; });
		}
		return null;
	});
}

/** XML do CT-e para baixar. */
async function xml(q = {}) {
	return xmlDoConhecimento(q);
}

module.exports = { opcoes, listar, detalhe, xml, atualizarNoSax, memoria };
