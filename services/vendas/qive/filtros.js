const { ErroBaixa } = require('../../financeiro/baixa/banco');

/*
 * Filtros comuns às telas da Qive (puros): a consulta que vai para a Qive (empresa, período de entrada, tipo e
 * "Apenas CNPJ da filial") e a busca/ordem/página sobre a consulta guardada.
 */

const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => {
	const s = texto(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : '';
};
const p2 = (n) => String(n).padStart(2, '0');
const isoLocal = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

function exigir(condicao, mensagem) {
	if (!condicao) throw new ErroBaixa(422, mensagem);
}

/**
 * Normalizador da consulta de uma tela: empresa, período (de/ate, AAAA-MM-DD; sem período os últimos `dias`, como o
 * desktop), tipo (uma chave de `tipos`) e somente_cnpj (marcado por padrão, como o desktop).
 */
function criarNormalizadorConsulta({ tipos, tipoPadrao, dias }) {
	return function normalizarConsulta(q = {}, hoje = new Date()) {
		const empresa = Number(q.empresa) || 0;
		exigir(empresa > 0, 'Escolha a empresa.');
		const inicio = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - dias);
		const de = q.de === undefined || q.de === '' ? isoLocal(inicio) : dataIso(q.de);
		const ate = q.ate === undefined || q.ate === '' ? isoLocal(hoje) : dataIso(q.ate);
		exigir(de, 'Informe uma data inicial válida.');
		exigir(ate, 'Informe uma data final válida.');
		exigir(de <= ate, 'A data inicial é maior que a final.');
		const tipo = texto(q.tipo) || tipoPadrao;
		exigir(tipos[tipo], 'Tipo de nota inválido.');
		const somenteCnpj = !['N', 'n', '0', 'false'].includes(texto(q.somente_cnpj));
		return { empresa, de, ate, tipo, somente_cnpj: somenteCnpj };
	};
}

/** Chave da consulta guardada (por banco, empresa e filtros da Qive). */
const chaveConsulta = (prefixo, c) => [prefixo, c.empresa, c.tipo, c.de, c.ate, c.somente_cnpj ? 'S' : 'N'].join('|');

/** Ordem ([{ campo, ordem }] em JSON, campo de `campos`), offset e limit (-1 = todas, até 500 por página). */
function normalizarPagina(q = {}, { campos, padrao }) {
	let ordem = { ...padrao };
	try {
		const o = typeof q.ordem === 'string' && q.ordem.startsWith('[') ? JSON.parse(q.ordem)[0] : null;
		if (o && campos.includes(o.campo)) ordem = { campo: o.campo, direcao: o.ordem === 'asc' ? 'asc' : 'desc' };
	} catch (e) { /* ordem inválida: a padrão */ }
	const limit = Number(q.limit);
	return {
		texto: texto(q.texto).slice(0, 100),
		ordem,
		offset: Math.max(0, Number(q.offset) || 0),
		limit: limit === -1 ? -1 : Math.min(Math.max(limit || 50, 1), 500),
	};
}

/** Texto sem acentos e em maiúsculas, para a busca e a ordem. */
const normalizarBusca = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/**
 * Ordena (desempate pela `id`) e pagina. `comparadores[campo](item)` dá o valor comparado.
 * Devolve { total, data }.
 */
function ordenarPaginar(itens, { ordem, offset, limit }, comparadores, id = (x) => x.chave) {
	const valorDe = comparadores[ordem.campo];
	const sinal = ordem.direcao === 'asc' ? 1 : -1;
	const lista = [...itens].sort((a, b) => {
		const x = valorDe(a); const y = valorDe(b);
		if (x < y) return -sinal;
		if (x > y) return sinal;
		return id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0;
	});
	return { total: lista.length, data: limit === -1 ? lista : lista.slice(offset, offset + limit) };
}

module.exports = { criarNormalizadorConsulta, chaveConsulta, normalizarPagina, normalizarBusca, ordenarPaginar, dataIso, texto };
