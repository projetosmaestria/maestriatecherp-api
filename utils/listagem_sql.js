const { compilar } = require('./filtro_avancado');
const colunasGrid = require('./colunas_grid');

/*
 * Peças das listagens feitas em SQL (sem Sequelize): filtro avançado, colunas escolhidas na grid, ordem e paginação,
 * sempre com os valores passados como parâmetros da consulta.
 *
 *   const l = listagem.preparar(req.query, { campos, colunas, permitido, ordenacoes, padrao: 'lp.CODIGO DESC', desempate: 'lp.CODIGO' });
 *   l.condicao      ' AND (...)' do filtro avançado ('' sem filtro)
 *   l.valores       parâmetros do filtro avançado, para juntar aos da consulta
 *   l.extras        ', <expressão> `col_<chave>`' das colunas escolhidas fora da listagem base
 *   l.ordem         texto do ORDER BY
 *   l.offset, l.limit
 * Filtro avançado inválido lança ErroFiltro (a listagem responde 422).
 */

const LIMITE_EXPORTACAO = 50000;
const LIMITE_PAGINA = 500;

function lerOrdem(texto) {
	try {
		const pedida = JSON.parse(texto || '[]')[0];
		return pedida ? { campo: String(pedida.campo), direcao: String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC' } : null;
	} catch (erro) {
		return null; // ordem inválida: vale a padrão da tela
	}
}

function montarOrdem(texto, { ordenacoes, catalogo, chaves, padrao, desempate }) {
	const pedida = lerOrdem(texto);
	const expressao = pedida && (Object.prototype.hasOwnProperty.call(ordenacoes, pedida.campo) ? ordenacoes[pedida.campo] : colunasGrid.ordemDa(catalogo, chaves, pedida.campo));
	return expressao ? `${expressao} ${pedida.direcao}, ${desempate} ${pedida.direcao}` : padrao;
}

function preparar(q, { campos, colunas, permitido, ordenacoes, padrao, desempate }) {
	const filtro = q.avancado ? compilar(q.avancado, campos, { permitido }) : { sql: '', repl: {} };
	const chaves = q.colunas ? colunasGrid.colunasValidas(colunas, q.colunas, permitido) : [];
	const pedido = parseInt(q.limit, 10);
	return {
		condicao: filtro.sql ? ` AND ${filtro.sql}` : '',
		valores: filtro.repl,
		extras: colunasGrid.selectExtra(colunas, chaves),
		ordem: montarOrdem(q.ordem, { ordenacoes, catalogo: colunas, chaves, padrao, desempate }),
		limit: pedido === -1 ? LIMITE_EXPORTACAO : Math.min(Math.max(pedido || 25, 1), LIMITE_PAGINA),
		offset: Math.max(parseInt(q.offset, 10) || 0, 0),
	};
}

const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const inteiro = (v) => (/^\d{1,9}$/.test(String(v ?? '').trim()) ? Number(v) : 0);
/** Texto literal dentro de um LIKE (%, _ e \ deixam de ser curinga). */
const literalLike = (texto) => String(texto).replace(/[\\%_]/g, (c) => `\\${c}`);

module.exports = { preparar, dataValida, inteiro, literalLike, LIMITE_EXPORTACAO };
