/*
 * Filtros avançados das listagens do SAX Web: o usuário monta condições (campo, operador, valor) em grupos
 * "todas" (E) ou "qualquer" (OU), e a API transforma isso em SQL parametrizado.
 *
 * Nada do que vem da tela vira SQL diretamente: o campo precisa existir no catálogo da tela (que traz a
 * expressão SQL), o operador precisa valer para o tipo do campo e o valor é validado e passado como parâmetro.
 *
 * Definição (JSON): { op: 'E' | 'OU', itens: [ condição | grupo ] }
 *   condição = { campo, operador, valor, parametro?, perguntar? }   (parametro: ex. o setor do "estoque em um setor")
 *
 * Catálogo: { chave: { rotulo, grupo, tipo, sql, semValor?, permissao?, parametro?, especiais?, normalizar?, opcoes? } }
 *   tipo: texto | numero | data | lista | sn
 *   sql: expressão SQL do campo (ou função (parametro) => expressão, quando o campo tem parâmetro)
 *   semValor: SQL do "sem valor" para listas e textos com regra própria (ex.: "p.MARCA = 0")
 *   algumTexto: (textos de uma lista ligada ao registro) condicao => SQL do EXISTS; condicao(coluna) dá a comparação. Vale
 *     "algum dos textos"; "não contém" e "diferente" viram "nenhum deles". Evita o corte do GROUP_CONCAT em listas longas
 *   semRegistroFora: (numero) o registro sem o valor (NULL) fica de fora da comparação, em vez de contar como zero
 *   especiais: operadores próprios do campo, sem valor: { chave: { rotulo, sql } }
 *   normalizar: 'digitos' compara só os dígitos (ex.: NCM com ou sem pontos);
 *               'documento' compara letras e dígitos sem a pontuação (CPF/CNPJ, também o CNPJ alfanumérico)
 */

const MAX_CONDICOES = 30;
const MAX_NIVEIS = 3;
const MAX_LISTA = 500;

const OPERADORES = {
	texto: {
		contem: 'contém', nao_contem: 'não contém', comeca: 'começa com', termina: 'termina com',
		igual: 'é igual a', diferente: 'é diferente de', vazio: 'está vazio', preenchido: 'está preenchido',
	},
	numero: {
		igual: 'igual a', diferente: 'diferente de', maior: 'maior que', maior_igual: 'maior ou igual a',
		menor: 'menor que', menor_igual: 'menor ou igual a', entre: 'entre',
	},
	data: {
		igual: 'em', antes: 'antes de', depois: 'depois de', entre: 'entre',
		ultimos_dias: 'nos últimos', mais_de_dias: 'há mais de', vazio: 'sem data', preenchido: 'com data',
	},
	lista: { em: 'é um destes', nao_em: 'não é nenhum destes', vazio: 'sem valor', preenchido: 'com valor' },
	sn: { sim: 'Sim', nao: 'Não' },
};

// Operadores que não pedem valor
const SEM_VALOR = new Set(['vazio', 'preenchido', 'sim', 'nao']);

class ErroFiltro extends Error {}

const escaparLike = (t) => String(t).replace(/[\\%_]/g, (c) => '\\' + c);
const dataIso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v));

function numeroValido(v) {
	if (v === null || v === undefined || v === '') return null;
	const t = String(v).trim();
	const n = typeof v === 'number' ? v : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : null;
}

/** Operadores aceitos por um campo (os do tipo + os especiais). */
function operadoresDo(campo) {
	const lista = { ...(OPERADORES[campo.tipo] || {}) };
	for (const [chave, e] of Object.entries(campo.especiais || {})) lista[chave] = e.rotulo;
	return lista;
}

/**
 * Valida a definição e devolve { sql, repl }. `permitido(chave, campo)` decide se o usuário pode usar o campo
 * (ex.: custos só com a permissão). Com `aceitarPerguntas`, condições "perguntar ao usar" sem valor são aceitas
 * (para salvar o filtro); ao aplicar na listagem, o valor é obrigatório.
 */
function compilar(definicao, catalogo, { permitido = () => true, aceitarPerguntas = false } = {}) {
	let def = definicao;
	if (typeof def === 'string') {
		try { def = JSON.parse(def); } catch (e) { throw new ErroFiltro('Filtro avançado inválido.'); }
	}
	if (!def || typeof def !== 'object') throw new ErroFiltro('Filtro avançado inválido.');

	const repl = {};
	let seq = 0;
	let condicoes = 0;
	const param = (valor) => { const nome = `fa${seq++}`; repl[nome] = valor; return `:${nome}`; };

	function grupo(g, nivel) {
		if (nivel > MAX_NIVEIS) throw new ErroFiltro(`O filtro aceita até ${MAX_NIVEIS} níveis de grupos.`);
		const op = g.op === 'OU' ? ' OR ' : ' AND ';
		const partes = (Array.isArray(g.itens) ? g.itens : []).map((item) => (item && Array.isArray(item.itens) ? grupo(item, nivel + 1) : condicao(item))).filter(Boolean);
		return partes.length ? `(${partes.join(op)})` : '';
	}

	function condicao(c) {
		if (!c || typeof c !== 'object') return '';
		if (++condicoes > MAX_CONDICOES) throw new ErroFiltro(`O filtro aceita até ${MAX_CONDICOES} condições.`);
		const campo = catalogo[c.campo];
		if (!campo) throw new ErroFiltro(`Campo de filtro desconhecido: ${String(c.campo).slice(0, 40)}.`);
		if (!permitido(c.campo, campo)) throw new ErroFiltro(`Você não tem permissão para filtrar por "${campo.rotulo}".`);
		const ops = operadoresDo(campo);
		if (!ops[c.operador]) throw new ErroFiltro(`Operador inválido para "${campo.rotulo}".`);

		let expr = campo.sql;
		if (campo.parametro) {
			const p = parseInt(c.parametro, 10);
			if (!(p > 0)) {
				if (aceitarPerguntas && c.perguntar) return '1 = 1';
				throw new ErroFiltro(`Escolha ${campo.parametro.rotulo.toLowerCase()} em "${campo.rotulo}".`);
			}
			expr = campo.sql(param(p));
		}

		const especial = campo.especiais && campo.especiais[c.operador];
		if (especial) return `(${typeof especial.sql === 'function' ? especial.sql(expr) : especial.sql})`;
		if (SEM_VALOR.has(c.operador)) return semValor(campo, expr, c.operador);

		const v = c.valor;
		const vazio = v === undefined || v === null || v === '' || (Array.isArray(v) && (!v.length || v.every((x) => x === '' || x === null)));
		if (vazio) {
			if (aceitarPerguntas && c.perguntar) return '1 = 1';
			throw new ErroFiltro(`Informe o valor de "${campo.rotulo}".`);
		}
		return comValor(campo, expr, c.operador, v);
	}

	function semValor(campo, expr, operador) {
		if (operador === 'sim') return `(${expr} = 'S')`;
		if (operador === 'nao') return `(COALESCE(${expr}, 'N') <> 'S')`;
		const vazio = campo.semValor
			|| (campo.tipo === 'data' ? `(${expr} IS NULL OR ${expr} <= '1900-01-01')`
				: campo.tipo === 'texto' ? `(${expr} IS NULL OR TRIM(${expr}) = '')`
					: `(${expr} IS NULL OR ${expr} = 0)`);
		return operador === 'vazio' ? vazio : `(NOT ${vazio})`;
	}

	function comValor(campo, expr, operador, v) {
		if (campo.tipo === 'texto') {
			let t = String(Array.isArray(v) ? v[0] : v).trim().slice(0, 100);
			let e = expr;
			if (campo.normalizar === 'digitos') { t = t.replace(/\D/g, ''); e = `REPLACE(REPLACE(${expr}, '.', ''), '-', '')`; }
			if (campo.normalizar === 'documento') { t = t.toUpperCase().replace(/[^0-9A-Z]/g, ''); e = `UPPER(REPLACE(REPLACE(REPLACE(${expr}, '.', ''), '-', ''), '/', ''))`; }
			if (!t) throw new ErroFiltro(`Informe o valor de "${campo.rotulo}".`);
			const like = { contem: `%${escaparLike(t)}%`, nao_contem: `%${escaparLike(t)}%`, comeca: `${escaparLike(t)}%`, termina: `%${escaparLike(t)}` }[operador];
			if (campo.algumTexto) {
				const negado = operador === 'nao_contem' || operador === 'diferente';
				const p = param(operador === 'igual' || operador === 'diferente' ? t : like);
				const existe = campo.algumTexto((coluna) => (operador === 'igual' || operador === 'diferente' ? `TRIM(${coluna}) = ${p}` : `${coluna} LIKE ${p}`));
				return `(${negado ? 'NOT ' : ''}${existe})`;
			}
			if (operador === 'igual') return `(TRIM(${e}) = ${param(t)})`;
			if (operador === 'diferente') return `(COALESCE(TRIM(${e}), '') <> ${param(t)})`;
			if (operador === 'nao_contem') return `(COALESCE(${e}, '') NOT LIKE ${param(like)})`;
			return `(${e} LIKE ${param(like)})`;
		}
		if (campo.tipo === 'numero') {
			const SQL = { igual: '=', diferente: '<>', maior: '>', maior_igual: '>=', menor: '<', menor_igual: '<=' };
			if (operador === 'entre') {
				const [a, b] = Array.isArray(v) ? v.map(numeroValido) : [null, null];
				if (a === null || b === null) throw new ErroFiltro(`Informe os dois valores de "${campo.rotulo}".`);
				return `(${expr} BETWEEN ${param(Math.min(a, b))} AND ${param(Math.max(a, b))})`;
			}
			const n = numeroValido(Array.isArray(v) ? v[0] : v);
			if (n === null) throw new ErroFiltro(`"${campo.rotulo}" precisa de um número.`);
			return `(${campo.semRegistroFora ? expr : `COALESCE(${expr}, 0)`} ${SQL[operador]} ${param(n)})`;
		}
		if (campo.tipo === 'data') {
			if (operador === 'ultimos_dias' || operador === 'mais_de_dias') {
				const dias = parseInt(Array.isArray(v) ? v[0] : v, 10);
				if (!(dias >= 0 && dias <= 36500)) throw new ErroFiltro(`Informe a quantidade de dias de "${campo.rotulo}".`);
				return operador === 'ultimos_dias'
					? `(${expr} >= CURDATE() - INTERVAL ${param(dias)} DAY)`
					: `(${expr} > '1900-01-01' AND ${expr} < CURDATE() - INTERVAL ${param(dias)} DAY)`;
			}
			if (operador === 'entre') {
				const [a, b] = Array.isArray(v) ? v : [];
				if (!dataIso(a) || !dataIso(b)) throw new ErroFiltro(`Informe as duas datas de "${campo.rotulo}".`);
				return `(${expr} BETWEEN ${param(a < b ? a : b)} AND ${param(a < b ? b : a)})`;
			}
			const d = Array.isArray(v) ? v[0] : v;
			if (!dataIso(d)) throw new ErroFiltro(`Informe uma data válida em "${campo.rotulo}".`);
			const SQL = { igual: '=', antes: '<', depois: '>' };
			return `(${expr} > '1900-01-01' AND ${expr} ${SQL[operador]} ${param(d)})`;
		}
		if (campo.tipo === 'lista') {
			const lista = (Array.isArray(v) ? v : [v]).map((x) => String(x).trim()).filter((x) => x !== '').slice(0, MAX_LISTA);
			if (!lista.length) throw new ErroFiltro(`Escolha ao menos um valor em "${campo.rotulo}".`);
			const valores = campo.valorTexto ? lista.map((x) => x.slice(0, 40)) : lista.map((x) => parseInt(x, 10)).filter((x) => Number.isFinite(x));
			if (!valores.length) throw new ErroFiltro(`Valor inválido em "${campo.rotulo}".`);
			const emLista = typeof campo.emLista === 'function' ? campo.emLista(param(valores)) : `(${expr} IN (${param(valores)}))`;
			return operador === 'em' ? emLista : `(NOT ${emLista})`;
		}
		throw new ErroFiltro(`Operador inválido para "${campo.rotulo}".`);
	}

	const sql = grupo(def, 1);
	return { sql, repl, condicoes };
}

/** Catálogo para a tela: o que o usuário pode usar, com os operadores de cada campo (sem o SQL). */
function catalogoPublico(catalogo, permitido = () => true) {
	return Object.entries(catalogo)
		.filter(([chave, c]) => permitido(chave, c))
		.map(([chave, c]) => ({
			campo: chave, rotulo: c.rotulo, grupo: c.grupo, tipo: c.tipo,
			operadores: Object.entries(operadoresDo(c)).map(([valor, rotulo]) => ({ valor, rotulo, semValor: SEM_VALOR.has(valor) || !!(c.especiais && c.especiais[valor]) })),
			unidade: c.unidade || '', busca: c.busca || null, ajuda: c.ajuda || '',
			parametro: c.parametro ? { rotulo: c.parametro.rotulo } : null,
		}));
}

/**
 * SQL do filtro com os valores já escapados, para listagens montadas pelo Sequelize (Sequelize.literal não
 * recebe replacements). `escapar` é o escape da conexão (ex.: sequelize.escape).
 */
function sqlComValores({ sql, repl }, escapar) {
	return String(sql || '').replace(/:(fa\d+)\b/g, (_, nome) => {
		const v = repl[nome];
		return Array.isArray(v) ? v.map((x) => escapar(x)).join(', ') : escapar(v);
	});
}

module.exports = { compilar, sqlComValores, catalogoPublico, ErroFiltro, OPERADORES, MAX_CONDICOES, MAX_NIVEIS };
