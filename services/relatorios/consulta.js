const mysql = require('mysql2');
const { sqlComValores } = require('../../utils/filtro_avancado');

/*
 * SQL do gerador de relatórios a partir da definição já validada (definicao.js). As expressões vêm do catálogo da fonte
 * e os valores entram escapados.
 *
 * Os totais agrupam uma subconsulta com uma linha por registro: g<i>k (chave do grupo), g<i>t (texto) e m<i> (medida).
 * Assim dois clientes com o mesmo nome ficam em grupos separados e cada subtotal é calculado sobre os registros, e não
 * sobre outros totais (a média do nível de cima não é a média das médias).
 */

const FUNCAO_SQL = { soma: 'SUM', media: 'AVG', minimo: 'MIN', maximo: 'MAX' };
const INTERVALO_SQL = {
	dia: (d) => `DATE_FORMAT(${d}, '%Y-%m-%d')`,
	mes: (d) => `DATE_FORMAT(${d}, '%Y-%m')`,
	trimestre: (d) => `CONCAT(YEAR(${d}), '-', QUARTER(${d}))`,
	ano: (d) => `DATE_FORMAT(${d}, '%Y')`,
};

function montar({ definicao, periodo, compilado }, fonte, onde = []) {
	const campos = fonte.campos();
	const { grupos, totais, colunas, ordem } = definicao;
	const condicoes = [
		periodo && `${fonte.datas[periodo.data].sql} BETWEEN ${mysql.escape(periodo.inicio)} AND ${mysql.escape(periodo.fim)}`,
		...fonte.condicoes(definicao.opcoes), ...onde,
		compilado && compilado.sql ? sqlComValores(compilado, (v) => mysql.escape(v)) : '',
	].filter(Boolean).map((c) => `(${c})`).join('\n   AND ');
	// Junções opcionais da fonte: só as que os campos usados pedem (campo.precisa)
	const precisa = new Set([...colunas, ...[...grupos, ...totais, ...ordem].map((x) => x.campo)].map((k) => k && campos[k].precisa).filter(Boolean));
	const origem = `FROM ${fonte.de(precisa)}\n WHERE ${condicoes}`;

	const deGrupo = grupos.map((g, i) => {
		const c = campos[g.campo];
		const texto = g.intervalo ? INTERVALO_SQL[g.intervalo](c.data) : c.sql;
		// Sem código próprio, o texto agrupa sem diferenciar maiúsculas; a comparação é binária (abaixo) para o banco não
		// juntar também os acentos, que a tela não conseguiria casar com as linhas
		const chave = g.intervalo ? texto : (c.chave || (c.tipo === 'texto' ? `UPPER(NULLIF(${c.sql}, ''))` : c.sql));
		return { chave: `${chave} AS g${i}k`, texto: `${texto} AS g${i}t` };
	});
	const medidas = totais.flatMap((t, i) => {
		const c = campos[t.campo];
		if (t.funcao === 'contagem') return [];
		if (t.funcao === 'razao') return [`${c.razao.parte} AS m${i}`, `${c.razao.total} AS d${i}`];
		return [`${t.funcao === 'distintos' ? c.chave || c.sql : c.medida} AS m${i}`];
	});
	const calculos = totais.map((t, i) => {
		if (t.funcao === 'contagem') return `COUNT(*) AS t${i}`;
		if (t.funcao === 'distintos') return `COUNT(DISTINCT m${i}) AS t${i}`;
		// Percentual ou média ponderada: sobre as somas do nível, nunca a soma ou a média das linhas
		if (t.funcao === 'razao') return `IF(SUM(d${i}) > 0, SUM(m${i}) / SUM(d${i}) * ${Number(campos[t.campo].razao.vezes) || 1}, NULL) AS t${i}`;
		return `${FUNCAO_SQL[t.funcao]}(m${i}) AS t${i}`;
	});

	/** Totais do nível: 0 = geral, 1 = primeiro grupo... `n` é a quantidade de registros. */
	function nivel(quantos, limite = 0) {
		const usados = deGrupo.slice(0, quantos);
		const dentro = [...usados.flatMap((g) => [g.chave, g.texto]), ...medidas];
		const chaves = usados.map((_, i) => `BINARY x.g${i}k`);
		const fora = [...usados.flatMap((_, i) => [`MIN(g${i}k) AS g${i}k`, `MIN(g${i}t) AS g${i}t`]), ...calculos, 'COUNT(*) AS n'];
		return `SELECT ${fora.join(', ')}\n  FROM (SELECT ${dentro.length ? dentro.join(',\n       ') : '1 AS um'}\n ${origem}) x${chaves.length ? `\n GROUP BY ${chaves.join(', ')}` : ''}${limite ? `\n LIMIT ${Number(limite)}` : ''}`;
	}

	/** Linhas detalhadas, na ordem dos grupos, na escolhida e, por fim, pela data do período. */
	function linhas(limite) {
		const selecao = [...deGrupo.flatMap((g) => [g.chave, g.texto]), ...colunas.map((c, i) => `${campos[c].sql} AS c${i}`)];
		const ordens = grupos.flatMap((g, i) => {
			const dir = g.direcao.toUpperCase();
			const texto = campos[g.campo].ordenaPelaChave ? [] : [`g${i}t ${dir}`];
			return [`g${i}k IS NULL`, ...texto, `BINARY g${i}k ${dir}`];
		});
		ordem.forEach((o, i) => {
			const c = campos[o.campo];
			selecao.push(`${c.ordenaPelaChave ? c.chave : c.sql} AS o${i}`);
			ordens.push(`o${i} IS NULL`, `o${i} ${o.direcao.toUpperCase()}`);
		});
		// Desempate: pela data do período e pelo registro, para a tela, a planilha e o PDF saírem na mesma ordem
		ordens.push(...(periodo ? [fonte.datas[periodo.data].sql] : []), ...(fonte.registro || []));
		return `SELECT ${selecao.join(',\n       ')}\n  ${origem}${ordens.length ? `\n ORDER BY ${ordens.join(', ')}` : ''}\n LIMIT ${Number(limite)}`;
	}

	return { nivel, linhas };
}

module.exports = { montar };
