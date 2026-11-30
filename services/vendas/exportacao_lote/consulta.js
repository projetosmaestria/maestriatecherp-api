const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { texto } = require('../../../utils/valores');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Leituras da Exportação em Lote (só SELECT): opções da tela e as listas de faturamentos, CT-e e MDF-e.
 * ctx: { filiaisEmpresa (' AND e.FILIAL IN (...)' das liberadas), visivelNotas (condição de cad_nf "N" que o usuário pode
 * ver: empresas liberadas, outros vendedores com 033.17) }.
 */

const numero = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;

/** Tabelas que existem no principal (xml_mdfe e nota_fiscal_comunicacoes não estão em todos os bancos). */
const cache = bancoEmpresa.porEmpresa(() => ({ tabelas: null }));
async function tabelas() {
	const c = cache();
	if (!c.tabelas) {
		const l = await b.consultar(`SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco
			AND TABLE_NAME IN ('cad_cte', 'xml_cte', 'cad_mdfe', 'xml_mdfe', 'nota_fiscal_comunicacoes')`, { banco: String(b.PRI()).replace(/`/g, '') });
		c.tabelas = new Set(l.map((x) => x.t));
	}
	return c.tabelas;
}

/** Opções: empresas liberadas, transações e séries de cada empresa e as listas fixas. */
async function opcoes(ctx = {}) {
	const [empresas, transacoes, series] = await Promise.all([
		b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.RAZAO_SOCIAL)) AS nome FROM ${b.PRI()}.empresas e WHERE 1 = 1 ${ctx.filiaisEmpresa || ''} ORDER BY e.FILIAL`),
		b.consultar(`SELECT FILIAL AS filial, CODIGO AS codigo, TRIM(NOME) AS nome, TIPO AS tipo FROM ${b.PRI()}.transacoes WHERE TIPO IN ('C', 'V', 'T', 'P', 'D', 'O', 'L', 'H') ORDER BY FILIAL, NOME`),
		b.consultar(`SELECT FILIAL AS filial, CODIGO AS codigo, TRIM(NOME) AS nome, MODELO AS modelo, ORIGEM AS origem FROM ${b.PRI()}.series
			WHERE MODELO IN (:modelos) ORDER BY FILIAL, NOME`, { modelos: [...t.MODELOS_NOTA, '57', '58'] }),
	]);
	return {
		empresas: empresas.map((e) => ({ codigo: numero(e.codigo), texto: `${String(e.codigo).padStart(2, '0')} / ${e.nome || ''}` })),
		transacoes: transacoes.map((x) => ({ filial: numero(x.filial), codigo: numero(x.codigo), nome: x.nome || '', tipo: x.tipo })),
		series: series.map((s) => ({ filial: numero(s.filial), codigo: numero(s.codigo), nome: s.nome || '', modelo: texto(s.modelo), origem: s.origem })),
		documentos: t.DOCUMENTOS, movimentos: t.MOVIMENTOS, tipos_transacao: t.TIPOS_TRANSACAO, origens: t.ORIGENS, formatos: t.FORMATOS,
		limites: { xml: t.LIMITES.xml, pdf: t.LIMITES.pdf, email: t.LIMITES.email, dias: t.LIMITES.dias },
	};
}

// ---------------------------------------------------------------- Faturamentos

const SELECT_NOTA = () => `N.CODIGO AS id, N.FILIAL AS filial, S.MODELO AS modelo, N.SERIE AS serie, TRIM(S.NOME) AS serie_nome, S.ORIGEM AS origem, S.TIPO_IMPR AS tipo_impressao,
	N.NUMERO_NF AS numero, IF(S.MODELO = '99', TRIM(N.COD_VERIFICACAO_NFSE), TRIM(N.CHAVE_NFE)) AS chave, ${DATA('N.DATA_EMISSAO')} AS emissao,
	N.CLI_FOR AS cli_for, N.CODIGO_CLI_FOR AS destinatario, TRIM(IF(N.CLI_FOR = 'C', C.NOME, F.RAZAO_SOCIAL)) AS destinatario_nome,
	TRIM(IF(N.CLI_FOR = 'C', C.EMAIL_FISCAL, F.EMAIL)) AS email, N.TOTAL_NF AS total, IFNULL(N.EXPORTADO, 'N') AS exportado,
	IF(IFNULL(N.CHAVE_NFE, '') <> '', N.SITUACAO_NFE, N.SITUACAO_NFSE) AS situacao, N.CANCELADA AS cancelada,
	N.TRANSPORTADORA AS transportadora, TRIM(TRA.RAZAO_SOCIAL) AS transportadora_nome`;

const FROM_NOTA = () => `FROM ${b.PRI()}.cad_nf N
	JOIN ${b.PRI()}.series S ON S.CODIGO = N.SERIE
	JOIN ${b.PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
	LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'C'
	LEFT JOIN ${b.PUB()}.cad_forn F ON F.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'F'
	LEFT JOIN ${b.PUB()}.cad_forn TRA ON TRA.CODIGO = N.TRANSPORTADORA AND N.TRANSPORTADORA > 0`;

function linhaNota(l) {
	const modelo = texto(l.modelo);
	const cancelada = l.cancelada === 'S' || l.situacao === 'C';
	return {
		documento: 'notas', id: numero(l.id), filial: numero(l.filial), modelo, modelo_nome: t.NOMES_MODELO[modelo] || modelo, serie: numero(l.serie), serie_nome: l.serie_nome || '',
		origem: l.origem, numero: numero(l.numero), chave: l.chave || '', emissao: l.emissao, destinatario: numero(l.destinatario), destinatario_nome: l.destinatario_nome || '',
		cli_for: l.cli_for, email: l.email || '', total: r2(l.total), exportado: l.exportado === 'S', situacao: l.situacao || '', cancelada,
		transportadora: numero(l.transportadora), transportadora_nome: l.transportadora_nome || '', tipo_impressao: l.tipo_impressao || '',
		// O SAX Web só gera o DANFE da NF-e (modelo 55) de série própria que imprime DANFE
		pdf: modelo === '55' && l.origem === 'P' && l.tipo_impressao === 'DN',
	};
}

async function listarNotas(f, ctx) {
	const c = regras.condicoesNotas(f, { pri: b.PRI() });
	const linhas = await b.consultar(`SELECT ${SELECT_NOTA()} ${FROM_NOTA()} WHERE ${c.sql}${ctx.visivelNotas || ''}
		ORDER BY S.NOME, N.NUMERO_NF LIMIT ${t.LIMITES.lista + 1}`, c.params);
	return linhas.map(linhaNota);
}

// ---------------------------------------------------------------- CT-e e MDF-e

async function listarCte(f, ctx) {
	const tabs = await tabelas();
	const proprio = regras.condicoesCteProprio(f);
	const terceiro = regras.condicoesCteTerceiro(f);
	const partes = [];
	if (tabs.has('cad_cte')) {
		partes.push(b.consultar(`SELECT 'P' AS tipo, N.ID_CTE AS id, N.LIG_ID_FILIAL AS filial, N.LIG_ID_SERIE AS serie, TRIM(S.NOME) AS serie_nome, N.NUMERO_CTE AS numero,
			TRIM(N.CHAVE_CTE) AS chave, ${DATA('N.DATA_EMISSAO')} AS emissao, N.LIG_ID_TOMADOR AS destinatario, TRIM(C.NOME) AS destinatario_nome, TRIM(C.EMAIL_FISCAL) AS email,
			N.TOTAL_PRESTACAO_SERVICO AS total, N.SITUACAO_CTE AS situacao, N.CANCELADA AS cancelada
			FROM ${b.PRI()}.cad_cte N JOIN ${b.PRI()}.series S ON S.CODIGO = N.LIG_ID_SERIE
			JOIN ${b.PRI()}.transacoes T ON T.FILIAL = N.LIG_ID_FILIAL AND T.CODIGO = N.LIG_ID_TRANSACAO
			LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = N.LIG_ID_TOMADOR
			WHERE ${proprio.sql} ${String(ctx.filiaisEmpresa || '').replace(/e\.FILIAL/g, 'N.LIG_ID_FILIAL')} LIMIT ${t.LIMITES.lista + 1}`, proprio.params));
	}
	partes.push(b.consultar(`SELECT 'T' AS tipo, N.CODIGO AS id, N.FILIAL AS filial, N.SERIE AS serie, TRIM(S.NOME) AS serie_nome, N.NUMERO_NF AS numero,
		TRIM(N.CHAVE_NFE) AS chave, ${DATA('N.DATA_EMISSAO')} AS emissao, N.CODIGO_CLI_FOR AS destinatario,
		TRIM(IF(N.CLI_FOR = 'C', C.NOME, F.RAZAO_SOCIAL)) AS destinatario_nome, TRIM(IF(N.CLI_FOR = 'C', C.EMAIL_FISCAL, F.EMAIL)) AS email,
		N.TOTAL_NF AS total, N.SITUACAO_NFE AS situacao, N.CANCELADA AS cancelada
		${FROM_NOTA()} WHERE ${terceiro.sql}${ctx.visivelNotas || ''} LIMIT ${t.LIMITES.lista + 1}`, terceiro.params));
	const linhas = (await Promise.all(partes)).flat();
	return linhas.map((l) => ({
		documento: 'cte', id: `${l.tipo}${numero(l.id)}`, origem: l.tipo, filial: numero(l.filial), modelo: '57', modelo_nome: l.tipo === 'P' ? 'CT-e' : 'CT-e de terceiro',
		serie: numero(l.serie), serie_nome: l.serie_nome || '', numero: numero(l.numero), chave: l.chave || '', emissao: l.emissao, destinatario: numero(l.destinatario),
		destinatario_nome: l.destinatario_nome || '', email: l.email || '', total: r2(l.total), situacao: l.situacao || '', cancelada: l.cancelada === 'S' || l.situacao === 'C',
		exportado: false, pdf: false,
	})).sort((a, b2) => (a.emissao || '').localeCompare(b2.emissao || '') || a.numero - b2.numero);
}

async function listarMdfe(f, ctx) {
	const tabs = await tabelas();
	if (!tabs.has('cad_mdfe')) return [];
	const c = regras.condicoesMdfe(f);
	const linhas = await b.consultar(`SELECT N.codigo AS id, N.filial AS filial, N.serie AS serie, TRIM(S.NOME) AS serie_nome, N.numero_mdfe AS numero, TRIM(N.chave_mdfe) AS chave,
		${DATA('N.data_emissao')} AS emissao, N.total_valor_total_carga AS total, N.situacao_mdfe AS situacao, N.CANCELADA AS cancelada
		FROM ${b.PRI()}.cad_mdfe N LEFT JOIN ${b.PRI()}.series S ON S.CODIGO = N.serie
		WHERE ${c.sql} ${String(ctx.filiaisEmpresa || '').replace(/e\.FILIAL/g, 'N.filial')}
		ORDER BY N.data_emissao DESC, N.codigo DESC LIMIT ${t.LIMITES.lista + 1}`, c.params);
	return linhas.map((l) => ({
		documento: 'mdfe', id: numero(l.id), filial: numero(l.filial), modelo: '58', modelo_nome: 'MDF-e', serie: numero(l.serie), serie_nome: l.serie_nome || '',
		numero: numero(l.numero), chave: l.chave || '', emissao: l.emissao, destinatario: 0, destinatario_nome: '', email: '', total: r2(l.total),
		situacao: l.situacao || '', cancelada: l.cancelada === 'S' || l.situacao === 'C', exportado: false, pdf: false,
	}));
}

/** Lista do documento escolhido (até LIMITES.lista linhas), com os totais. */
async function listar(q = {}, ctx = {}) {
	const f = regras.normalizarFiltros(q);
	if (ctx.empresaLiberada && !(await ctx.empresaLiberada(f.empresa))) throw regras.erro(403, 'Esta empresa não está liberada para você.');
	const todas = f.documento === 'cte' ? await listarCte(f, ctx) : f.documento === 'mdfe' ? await listarMdfe(f, ctx) : await listarNotas(f, ctx);
	const limitado = todas.length > t.LIMITES.lista;
	const data = todas.slice(0, t.LIMITES.lista);
	return {
		documento: f.documento, total: data.length, limitado, data,
		totais: { documentos: data.length, valor: r2(data.reduce((s, l) => s + l.total, 0)), canceladas: data.filter((l) => l.cancelada).length, sem_email: data.filter((l) => !l.email).length },
	};
}

// ---------------------------------------------------------------- Planilha

/**
 * Linhas da planilha dos faturamentos marcados (qryExcel do desktop): emissor, situação, modelo, número, série, chave,
 * transação, protocolo, emissão, destinatário, cidade, natureza, retorno da SEFAZ, valores e impostos e a forma de
 * pagamento (a do primeiro título). CT-e e MDF-e: as colunas da lista (o desktop não tinha planilha de MDF-e e a de
 * CT-e de terceiro saía vazia).
 */
async function planilha(documento, ids, ctx = {}) {
	if (documento !== 'notas') {
		// exportacao.js também lê este módulo: o require fica aqui para não criar um ciclo no carregamento
		const lista = await require('./exportacao').carregar(documento, ids, ctx);
		return { documento, linhas: lista.map((d) => ({ filial: d.filial, modelo: d.modelo_nome, serie: d.serie_nome, numero: d.numero, chave: d.chave, destinatario: d.destinatario_nome, cancelada: d.cancelada })) };
	}
	const codigos = ids.map(Number).filter(Boolean);
	const linhas = await b.consultar(`
		SELECT N.CODIGO AS codigo, N.FILIAL AS filial, TRIM(E.CNPJ) AS cnpj_emissor, TRIM(E.NOME_FANTASIA) AS empresa, N.SITUACAO_NFE AS situacao, S.MODELO AS modelo,
		       N.NUMERO_NF AS numero, TRIM(S.SERIE) AS serie, TRIM(N.CHAVE_NFE) AS chave, N.TRANSACAO AS transacao, TRIM(N.PROTOCOLO_NFE) AS protocolo,
		       DATE_FORMAT(IF(T.ENT_SAI = 'E', N.DATA_EMISSAO, N.DATA_HORA_CONTINGENCIA), '%Y-%m-%d %H:%i:%s') AS emissao,
		       TRIM(IF(N.CLI_FOR = 'C', C.CPF, F.CNPJ)) AS documento_destino, TRIM(IF(N.CLI_FOR = 'C', C.NOME, F.RAZAO_SOCIAL)) AS destinatario,
		       TRIM(IF(N.CLI_FOR = 'C', C.CIDADE, F.CIDADE)) AS cidade, TRIM(T.NATUREZA) AS natureza, TRIM(N.ULT_MOTIVO_NFE) AS retorno,
		       N.TOTAL_NF AS total, N.BASE_ICMS AS base_icms, N.VALOR_ICMS AS icms, N.INSS AS inss, N.IRRF AS irrf, N.CSLL_DEST AS csll, N.COFINS_DEST AS cofins,
		       N.PIS_DEST AS pis, N.ISSQN AS iss, N.ISSQN_RETIDO AS iss_retido, N.COMPETENCIA AS competencia,
		       (SELECT TRIM(TR.NOME) FROM ${b.FIN()}.ct_receb R JOIN ${b.FIN()}.tip_rece TR ON TR.CODIGO = R.TIPO_RECEBIMENTO WHERE R.CHAVE_MVTO = N.CODIGO ORDER BY R.CODIGO LIMIT 1) AS forma_pagamento
		${FROM_NOTA()} JOIN ${b.PRI()}.empresas E ON E.FILIAL = N.FILIAL
		WHERE N.CODIGO IN (:codigos)${ctx.visivelNotas || ''}
		ORDER BY N.DATA_HORA_CONTINGENCIA, N.CODIGO`, { codigos: codigos.length ? codigos : [0] });
	return { documento, linhas };
}

module.exports = { opcoes, listar, planilha, tabelas, SELECT_NOTA, FROM_NOTA, linhaNota };
