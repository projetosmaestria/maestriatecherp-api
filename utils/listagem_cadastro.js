const Sequelize = require('sequelize');
const { compilar, sqlComValores, ErroFiltro } = require('./filtro_avancado');
const colunasGrid = require('./colunas_grid');

/*
 * Peças comuns das listagens de cadastros auxiliares feitas com o Sequelize (marcas, grupos, subgrupos, categorias e
 * unidades de medida de produtos): filtro avançado, colunas escolhidas na grid e ordenação.
 *
 * O contrato das buscas de outras telas não muda: sem `avancado` nada é filtrado a mais, sem `colunas` a resposta
 * traz só os campos de sempre, e `limit = -1` devolve todos os registros.
 */

/**
 * Condição do filtro avançado (JSON da tela) para o where do Sequelize, ou null sem filtro.
 * Lança ErroFiltro (a listagem responde 422) quando a definição é inválida.
 */
async function condicaoAvancada(q, filtros, req, escapar) {
	if (!q.avancado) return null;
	const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
	return compilado.sql ? { [Sequelize.Op.and]: Sequelize.literal(sqlComValores(compilado, escapar)) } : null;
}

/** Colunas escolhidas na grid que vêm de expressão SQL (devolvidas como col_<chave>). */
function colunasExtras(catalogo, pedidas) {
	return pedidas ? colunasGrid.colunasValidas(catalogo, pedidas).filter((c) => catalogo[c].sql) : [];
}

/** Atributos extras do findAll para as colunas escolhidas. */
const atributosExtras = (catalogo, extras) => extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]);

/**
 * Ordem pedida pela tela (JSON [{ campo, ordem }]): campo fixo de ORDENACOES ou coluna escolhida (col_<chave>).
 * `desempate` entra como segunda ordem. Ordem inválida usa a `padrao`.
 */
function ordem(q, ORDENACOES, extras, padrao, desempate) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return [[ORDENACOES[pedida.campo], direcao], desempate];
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], desempate];
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/** Resposta 422 do filtro avançado inválido (true quando respondeu). */
function respondeuFiltroInvalido(erro, res) {
	if (!(erro instanceof ErroFiltro)) return false;
	res.status(422).json({ message: erro.message, erros: [erro.message] });
	return true;
}

/** Códigos da URL (lista separada por vírgula) já decodificados, sem zeros. */
const codigosDaUrl = (id, decodificar) => [...new Set(String(id || '').split(',').map((v) => Number(decodificar(v)) || 0).filter(Boolean))];

module.exports = { condicaoAvancada, colunasExtras, atributosExtras, ordem, respondeuFiltroInvalido, codigosDaUrl, ErroFiltro };
