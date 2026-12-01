const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro, dataIso, r2 } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras do Relatório CTE (TFrm_RelatorioCTE e relatorioCTE.fr3 do desktop): filtros e condições da consulta.
 *   - empresa (0 = todas), período pela data de emissão, cliente como tomador, remetente ou destinatário;
 *   - tomador interno (mesmo CPF/CNPJ do emitente) ou externo; CT-e emitido no SAX (IMPORTOU_XML = N) ou importado;
 *   - ordem do desktop: empresa, data de emissão e número.
 * Diferenças de propósito: o CPF/CNPJ do tomador e do emitente é comparado só pelos dígitos e vazio não conta como
 * igual (o desktop comparava o texto gravado, com ou sem pontuação); a situação e a busca são filtros a mais da tela.
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);
const LIMITE_BUSCA = 10;

/** Só os dígitos do CPF/CNPJ (SQL). */
const DIGITOS = (c) => `REPLACE(REPLACE(REPLACE(REPLACE(TRIM(${c}), '.', ''), '-', ''), '/', ''), ' ', '')`;
// Tomador sem cadastro ou sem documento conta como externo (interno + externo = todos)
const MESMO_DOCUMENTO = `COALESCE(${DIGITOS('toma.CPF')} <> '' AND ${DIGITOS('toma.CPF')} = ${DIGITOS('emit.CPF')}, 0)`;

const escolha = (v, opcoes, padrao) => (Object.prototype.hasOwnProperty.call(opcoes, texto(v)) ? texto(v) : padrao);

/** Filtros normalizados. Recusa (422) a data inicial depois da final. */
function normalizarFiltros(q = {}) {
	const situacoes = texto(q.situacoes).split(',').map(texto).filter((s) => t.SITUACOES[s]);
	const f = {
		empresa: inteiro(q.empresa),
		de: dataIso(q.de),
		ate: dataIso(q.ate),
		papel: escolha(q.papel, t.PAPEIS, 'tomador'),
		cliente: inteiro(q.cliente),
		origem_tomador: escolha(q.origem_tomador, t.ORIGENS_TOMADOR, 'todos'),
		origem_cte: escolha(q.origem_cte, t.ORIGENS_CTE, 'todos'),
		situacoes: [...new Set(situacoes)],
		texto: texto(q.texto).slice(0, 100),
	};
	if (f.de && f.ate && f.de > f.ate) throw erro(422, 'A data inicial é depois da data final.');
	return f;
}

/** WHERE da consulta (alias: c = cad_cte, toma/emit/reme/dest = cad_clie); pri = banco principal (para as notas). */
function condicoes(f, pri) {
	const sql = ['c.ID_CTE <> 0'];
	const params = {};
	if (f.empresa) { sql.push('c.LIG_ID_FILIAL = :empresa'); params.empresa = f.empresa; }
	if (f.de) { sql.push('c.DATA_EMISSAO >= :de'); params.de = f.de; }
	if (f.ate) { sql.push('c.DATA_EMISSAO <= :ate'); params.ate = f.ate; }
	if (f.cliente) { sql.push(`c.${t.PAPEIS[f.papel].coluna} = :cliente`); params.cliente = f.cliente; }
	if (f.origem_tomador === 'interno') sql.push(`${MESMO_DOCUMENTO} = 1`);
	if (f.origem_tomador === 'externo') sql.push(`${MESMO_DOCUMENTO} = 0`);
	if (f.origem_cte !== 'todos') { sql.push('c.IMPORTOU_XML = :importado'); params.importado = f.origem_cte === 'externo' ? 'S' : 'N'; }
	if (f.situacoes.length) { sql.push('c.SITUACAO_CTE IN (:situacoes)'); params.situacoes = f.situacoes; }
	f.texto.split(/\s+/).filter(Boolean).slice(0, LIMITE_BUSCA).forEach((palavra, i) => {
		params[`t${i}`] = `%${palavra.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
		const ou = ['toma.NOME', 'emit.NOME', 'reme.NOME', 'dest.NOME', 'c.CHAVE_CTE'].map((col) => `${col} LIKE :t${i}`);
		if (/^\d{1,10}$/.test(palavra)) {
			params[`n${i}`] = Number(palavra);
			params[`d${i}`] = palavra;
			ou.push(`c.NUMERO_CTE = :n${i}`, `EXISTS (SELECT 1 FROM ${pri}.cte_documentos_anexos da WHERE da.LIG_ID_CTE = c.ID_CTE AND TRIM(da.NUMERO_DOC) = :d${i})`);
		}
		sql.push(`(${ou.join(' OR ')})`);
	});
	return { sql: sql.join(' AND '), params };
}

/** Texto dos filtros para o cabeçalho do relatório (o [FILTRO] do desktop). nomes = { empresa, cliente }. */
function descricaoFiltros(f, nomes = {}) {
	const br = (d) => d.split('-').reverse().join('/');
	const partes = [];
	if (f.de || f.ate) partes.push(`Período: ${f.de ? br(f.de) : 'início'} a ${f.ate ? br(f.ate) : 'hoje'}`);
	partes.push(`Empresa: ${f.empresa ? nomes.empresa || f.empresa : 'todas'}`);
	if (f.cliente) partes.push(`${t.PAPEIS[f.papel].rotulo}: ${nomes.cliente || f.cliente}`);
	if (f.origem_tomador !== 'todos') partes.push(`Tomador ${t.ORIGENS_TOMADOR[f.origem_tomador].toLowerCase()}`);
	if (f.origem_cte !== 'todos') partes.push(t.ORIGENS_CTE[f.origem_cte]);
	if (f.situacoes.length) partes.push(`Situação: ${f.situacoes.map((s) => t.SITUACOES[s]).join(', ')}`);
	if (f.texto) partes.push(`Busca: "${f.texto}"`);
	return partes.join(' · ');
}

/** Totais por empresa (o rodapé do grupo do relatório) e gerais. linhas na ordem da consulta. */
function totalizar(linhas) {
	const grupos = new Map();
	const somar = (alvo, l) => {
		alvo.quantidade += 1;
		alvo.prestacao = r2(alvo.prestacao + l.total_prestacao);
		alvo.receber = r2(alvo.receber + l.total_receber);
		alvo.carga = r2(alvo.carga + l.total_carga);
	};
	const geral = { quantidade: 0, prestacao: 0, receber: 0, carga: 0 };
	for (const l of linhas) {
		if (!grupos.has(l.empresa)) grupos.set(l.empresa, { empresa: l.empresa, empresa_nome: l.empresa_nome, quantidade: 0, prestacao: 0, receber: 0, carga: 0 });
		somar(grupos.get(l.empresa), l);
		somar(geral, l);
	}
	return { empresas: [...grupos.values()], geral };
}

module.exports = { normalizarFiltros, condicoes, descricaoFiltros, totalizar, erro, MESMO_DOCUMENTO };
