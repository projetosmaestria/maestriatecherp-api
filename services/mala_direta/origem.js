/*
 * Malas diretas de grades e de séries/lotes: as linhas vêm do cadastro (filtros de marca, grupo, subgrupo, situação e
 * indexado) ou de um documento, como os radios do desktop. Leitura dos filtros, condições do cadastro e o registro que a
 * tela devolve na geração. Puras, testadas sem banco.
 */
const {
	texto, inteiro, opcao, decimal, condicaoTexto, conferirProblemas, lerCopias, MAX_COPIAS, MAX_DADOS,
} = require('./comum');

const SITUACOES = { TODOS: 'Todos', S: 'Ativos', N: 'Inativos' };
const INDEXADOS = { TODOS: 'Todos', S: 'Sim', N: 'Não' };

/**
 * Filtros normalizados. `origens`/`ordens` = enums da tela (a origem CADASTRO é a única sem documento); `decodificar`
 * desfaz os códigos que a tela manda codificados. Os problemas saem juntos (422).
 */
function filtros(q, { origens, ordens, decodificar = (x) => x }) {
	const problemas = [];
	const cod = (v) => inteiro(decodificar(String(v ?? '').trim()));
	const origem = opcao(q.origem, origens, 'CADASTRO', 'Origem inválida', problemas);
	const doDocumento = origem !== 'CADASTRO';
	const f = {
		origem,
		documento: doDocumento ? cod(q.documento) : 0,
		texto: texto(q.texto),
		grupo: inteiro(q.grupo),
		subgrupo: inteiro(q.subgrupo),
		marca: inteiro(q.marca),
		situacao: opcao(q.situacao, SITUACOES, 'TODOS', 'Situação inválida', problemas),
		indexado: opcao(q.indexado, INDEXADOS, 'TODOS', 'Indexado inválido', problemas),
		setor: cod(q.setor),
		...lerCopias(q, origem, problemas),
		ordem: opcao(q.ordem, ordens, 'DESCRICAO', 'Ordem inválida', problemas),
	};
	if (doDocumento && !f.documento) problemas.push(`Informe o número do ${origens[origem].toLowerCase().replace(/ \(.*\)$/, '')}`);
	if (f.subgrupo && !f.grupo) problemas.push('Escolha o grupo do subgrupo (o código do subgrupo se repete entre grupos)');
	conferirProblemas(problemas);
	return f;
}

/** Condições do cadastro (`a` = apelido da tabela com MARCA, GRUPO, SUBGRUPO, ATIVO e INDEXADO) e os parâmetros. */
function condicoesDoCadastro(f, a, colunasTexto, codigos) {
	const { where, replacements } = condicaoTexto(f.texto, colunasTexto, codigos);
	const r = { ...replacements };
	for (const campo of ['grupo', 'subgrupo', 'marca']) {
		if (f[campo]) { where.push(`${a}.${campo.toUpperCase()} = :${campo}`); r[campo] = f[campo]; }
	}
	if (f.situacao === 'S') where.push(`${a}.ATIVO = 'S'`);
	if (f.situacao === 'N') where.push(`IFNULL(${a}.ATIVO, '') <> 'S'`);
	if (f.indexado !== 'TODOS') { where.push(`${a}.INDEXADO = :indexado`); r.indexado = f.indexado; }
	return { sql: where.join('\n\t\tAND '), replacements: r };
}

/** Registro vindo da tela (POST /etiquetas/gerar): o código, cópias, quantidade, dados adicionais e o documento. */
function registroDaGeracao(r = {}, origens = {}, decodificar = (x) => x) {
	const cod = (v) => inteiro(decodificar(String(v ?? '').trim()));
	const doc = r.documento && typeof r.documento === 'object' ? r.documento : null;
	const origem = String((doc && doc.origem) || '').toUpperCase();
	return {
		codigo: cod(r.id),
		copias: r.copias === undefined || r.copias === '' ? 1 : Math.min(inteiro(r.copias), MAX_COPIAS),
		quantidade: decimal(r.quantidade),
		dados_adicionais: String(r.dados_adicionais ?? '').slice(0, MAX_DADOS),
		documento: origem !== 'CADASTRO' && origens[origem] ? { origem, id: cod(doc.id), item: inteiro(doc.item) } : null,
	};
}

/** Documentos dos registros, agrupados por origem: [[origem, [códigos]]]. */
function documentosPorOrigem(registros) {
	const mapa = new Map();
	for (const { documento: d } of registros) {
		if (!d || !d.id) continue;
		if (!mapa.has(d.origem)) mapa.set(d.origem, new Set());
		mapa.get(d.origem).add(d.id);
	}
	return [...mapa].map(([origem, ids]) => [origem, [...ids]]);
}

module.exports = { SITUACOES, INDEXADOS, filtros, condicoesDoCadastro, registroDaGeracao, documentosPorOrigem };
