const { compilar, catalogoPublico, ErroFiltro } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../financeiro/baixa/banco');

/*
 * Filtro avançado das listas de Vendas: acrescenta o filtro montado pelo usuário às condições da lista e monta o
 * catálogo que a tela recebe em GET /<recurso>/filtros. O catálogo de campos (com o SQL) fica no catalogo.js da tela.
 */

/** { sql, params } da lista com o filtro avançado (`avancado`, JSON) acrescentado. Filtro inválido: 422. */
function aplicar(condicoes, avancado, campos) {
	if (!avancado) return condicoes;
	let compilado;
	try {
		compilado = compilar(avancado, campos);
	} catch (e) {
		if (e instanceof ErroFiltro) throw new ErroBaixa(422, e.message);
		throw e;
	}
	if (!compilado.sql) return condicoes;
	return { sql: `${condicoes.sql} AND ${compilado.sql}`, params: { ...condicoes.params, ...compilado.repl } };
}

/** Só a contagem (o "ver quantos" do filtro avançado). */
const somenteTotal = (q) => String((q && q.somente_total) || '') === '1';

/** { rótulos } → [{ valor, texto }]. */
const deRotulos = (o) => Object.entries(o).map(([valor, texto]) => ({ valor, texto }));

/** Catálogo para a tela: os campos sem o SQL, com as opções das listas, e os filtros prontos. */
function paraTela(campos, listas = {}, atalhos = []) {
	return { campos: catalogoPublico(campos).map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c)), atalhos };
}

module.exports = { aplicar, somenteTotal, deRotulos, paraTela };
