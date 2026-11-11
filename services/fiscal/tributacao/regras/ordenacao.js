/*
 * Ordenação das regras candidatas, igual ao `ORDER BY ... LIMIT 1` do desktop, feita em JS para ser testada sem banco.
 *
 * Os critérios são aplicados em sequência (o primeiro que diferenciar decide). No fim, desempate pelo CODIGO da regra
 * (menor primeiro): no desktop o empate total fica a cargo do MySQL (na prática, a ordem da chave primária).
 *
 * - `asc(fn)`: menor valor primeiro (prioridades do CASE: 1 = mais forte).
 * - `desc(campo)`: maior valor numérico primeiro (GRUPO, SUBGRUPO, FILIAL...).
 * - `especifico(campo)`: valor diferente de "*" primeiro. Equivale ao `COLUNA Desc` do desktop nas colunas filtradas por
 *   `COLUNA In ("*", :valor)`: só dois valores competem e o "*" é o primeiro item de todos os ENUM (menor na ordem).
 * - `textoAsc(campo)`: texto em ordem crescente (o CFOP no fim da ordem do RegraCFOP).
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim().toUpperCase();
const numero = (v) => Number(v) || 0;

const asc = (fn) => (a, b) => numero(fn(a)) - numero(fn(b));
const desc = (campo) => (a, b) => numero(b[campo]) - numero(a[campo]);
const especifico = (campo) => (a, b) => (texto(b[campo]) === '*' ? 0 : 1) - (texto(a[campo]) === '*' ? 0 : 1);
const textoAsc = (campo) => (a, b) => {
	const x = texto(a[campo]);
	const y = texto(b[campo]);
	if (x === y) return 0;
	return x < y ? -1 : 1;
};

/** Prioridade de um CASE do desktop: `prioridade({ E: 1, C: 2, G: 3 }, 4)(linha.APLIC_PROD)`. */
const prioridade = (mapa, outro) => (valor) => {
	const v = texto(valor);
	return Object.prototype.hasOwnProperty.call(mapa, v) ? mapa[v] : outro;
};

/** Ordena uma cópia das linhas pelos critérios (desempate final pelo CODIGO). */
function ordenar(linhas, criterios) {
	const todos = [...criterios, asc((l) => l.CODIGO)];
	return [...(linhas || [])].sort((a, b) => {
		for (const c of todos) {
			const r = c(a, b);
			if (r !== 0) return r;
		}
		return 0;
	});
}

/** A primeira linha pela ordem dos critérios, ou null. */
function primeira(linhas, criterios) {
	return ordenar(linhas, criterios)[0] || null;
}

module.exports = { asc, desc, especifico, textoAsc, prioridade, ordenar, primeira, texto, numero };
