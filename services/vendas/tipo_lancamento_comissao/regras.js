const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras do cadastro de Tipos de Lançamento de Comissão Marketplace, como o desktop:
 *   - descrição, ativo, débito/crédito, forma de lançamento, API de integração (layout), tipo de conciliação, tipo de
 *     comissão e os cadastros do lançamento financeiro (fornecedor, plano financeiro, centro de custo, tipo de
 *     pagamento e conta);
 *   - na conciliação do tipo Baixa o desktop esconde o fornecedor e o tipo de pagamento;
 *   - fora do lançamento manual, a API de integração com o tipo de conciliação não se repete.
 * Diferenças de propósito: a descrição é obrigatória (o desktop gravava em branco); a repetição só é conferida entre
 * os tipos automáticos (no desktop um tipo manual igual impedia o automático); o tipo Baixa grava o fornecedor e o
 * tipo de pagamento zerados (ficavam escondidos, com o valor antigo); os valores vêm do ENUM de cada banco (o desktop
 * oferecia valores que o banco recusava e, em 17 bancos, as formas automáticas têm um espaço no começo do ENUM).
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);

/** Valores literais de um COLUMN_TYPE enum('A','B'). */
function lerEnum(tipoColuna) {
	const m = /^enum\((.*)\)$/i.exec(String(tipoColuna || '').trim());
	if (!m) return [];
	return [...m[1].matchAll(/'((?:[^'\\]|\\.|'')*)'/g)].map((x) => x[1].replace(/''/g, "'"));
}

/**
 * Valores aceitos por campo: { layout: Map(código -> literal do banco), ... }. O código é o literal sem espaços (o
 * ENUM de alguns bancos tem " AUTOMATICO_REGRA"); a gravação usa o literal exato.
 */
function valoresDoBanco(tiposColunas) {
	const aceitos = {};
	for (const [campo, def] of Object.entries(t.ENUMS)) {
		aceitos[campo] = new Map(lerEnum(tiposColunas[def.coluna]).map((literal) => [literal.trim(), literal]));
	}
	return aceitos;
}

/** Opções da tela: na ordem do desktop, só as que o banco aceita (e as desconhecidas no fim, pelo próprio código). */
function opcoes(aceitos) {
	const r = {};
	for (const [campo, def] of Object.entries(t.ENUMS)) {
		const banco = aceitos[campo] || new Map();
		const conhecidos = Object.keys(def.rotulos).filter((c) => banco.has(c)).map((c) => ({ valor: c, texto: def.rotulos[c] }));
		const outros = [...banco.keys()].filter((c) => c && !def.rotulos[c]).map((c) => ({ valor: c, texto: c }));
		r[campo] = [...conhecidos, ...outros];
	}
	return r;
}

/** Rótulo do código gravado (o desktop mostra o código quando não conhece). */
const rotulo = (campo, valor) => t.ENUMS[campo].rotulos[texto(valor)] || texto(valor);

/** Dados da tela conferidos: { descricao, ativo, ...códigos, fornecedor, plano_financeiro, centro_custo, tipo_pagamento, conta }. */
function normalizar(d = {}, aceitos) {
	const problemas = [];
	const v = { descricao: texto(d.descricao).replace(/\s+/g, ' '), ativo: d.ativo === undefined ? true : d.ativo === true || d.ativo === 'S' || d.ativo === 'true' || d.ativo === 1 };
	if (!v.descricao) problemas.push('Informe a descrição.');
	else if (v.descricao.length > t.TAMANHO_DESCRICAO) problemas.push(`A descrição tem no máximo ${t.TAMANHO_DESCRICAO} caracteres.`);
	for (const [campo, def] of Object.entries(t.ENUMS)) {
		const codigo = texto(d[campo] === undefined ? t.PADROES[campo] : d[campo]).toUpperCase();
		if (!(aceitos[campo] && aceitos[campo].has(codigo))) problemas.push(`${def.nome}: "${codigo || 'vazio'}" não é aceito por este banco.`);
		v[campo] = codigo;
	}
	for (const campo of ['fornecedor', 'plano_financeiro', 'centro_custo', 'tipo_pagamento', 'conta']) {
		const bruto = d[campo];
		v[campo] = inteiro(bruto);
		if (bruto !== undefined && bruto !== null && bruto !== '' && bruto !== 0 && bruto !== '0' && !v[campo]) problemas.push(`Código inválido em ${campo.replace('_', ' ')}.`);
	}
	// Baixa: o desktop esconde fornecedor e tipo de pagamento
	if (v.tipo_conciliacao === 'BAIXA') { v.fornecedor = 0; v.tipo_pagamento = 0; }
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return v;
}

/** Fora do lançamento manual, a API de integração com o tipo de conciliação identifica o tipo na conciliação. */
const precisaSerUnico = (v) => v.forma_lancamento !== 'MANUAL';

/** WHERE da lista (alias a = tipo; f, p, c, tp, ct = cadastros). Busca como a do desktop, por palavras. */
function condicoesBusca(q = {}) {
	const sql = ['a.ID <> 0'];
	const params = {};
	if (q.ativo === 'S' || q.ativo === 'N') { sql.push('a.ATIVO = :ativo'); params.ativo = q.ativo; }
	const forma = texto(q.forma_lancamento).toUpperCase();
	if (t.FORMAS[forma]) { sql.push('TRIM(a.FORMA_LANCAMENTO) = :forma'); params.forma = forma; }
	const layout = texto(q.layout).toUpperCase();
	if (t.LAYOUTS[layout]) { sql.push('a.LAYOUT_MARKETPLACE_CONCILIACAO = :layout'); params.layout = layout; }
	texto(q.texto).slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 10).forEach((palavra, i) => {
		params[`t${i}`] = `%${palavra.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
		const ou = ['a.DESCRICAO', 'f.RAZAO_SOCIAL', 'f.NOME_FANTASIA', 'p.NOME', 'c.NOME', 'tp.NOME', 'ct.NOME'].map((col) => `${col} LIKE :t${i}`);
		if (/^\d{1,9}$/.test(palavra)) { params[`n${i}`] = Number(palavra); ou.push(`a.ID = :n${i}`); }
		sql.push(`(${ou.join(' OR ')})`);
	});
	return { sql: sql.join(' AND '), params };
}

module.exports = { lerEnum, valoresDoBanco, opcoes, rotulo, normalizar, precisaSerUnico, condicoesBusca, erro };
