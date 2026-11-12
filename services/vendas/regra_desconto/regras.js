const b = require('../../financeiro/baixa/banco');

/*
 * Regras de aplicação de desconto (SAX desktop: VENDAS/forms_consulta/uFrmConsultaRegraDesconto e
 * uFrmCadastroRegraDesconto, permissão 487). O desconto é aplicado pelo PDV/Venda rápida (_Shared/entidade/uRegraDesconto)
 * quando a quantidade do produto na venda passa da quantidade da regra.
 * Funções puras: opções, conferência e normalização do que a tela manda, conflito com outra regra e prioridade.
 *
 * Produtos: N (não aplicável: a regra fica desligada), G (todos), C (condicional por grupo, subgrupo, marca,
 * classificação fiscal, fornecedor e tipos de produto) ou E (específica por uma lista em itens_regra_desconto,
 * TIPO 'P', escolhida em SUBAPLICACAO_PRODUTO). Empresas: GERAL ou ESPECIFICO (lista em empresas_regra_desconto).
 */

const APLICACOES = { E: 'Específica', C: 'Condicional', G: 'Geral', N: 'Não aplicável' };
const LISTAS = {
	P: { rotulo: 'Produtos', singular: 'produto' },
	C: { rotulo: 'Classificações fiscais', singular: 'classificação fiscal' },
	G: { rotulo: 'Grupos de produtos', singular: 'grupo' },
	M: { rotulo: 'Marcas de produtos', singular: 'marca' },
	S: { rotulo: 'Subgrupos de produtos', singular: 'subgrupo', aux: true },
};
const TIPOS_PRODUTO = ['Consumível', 'Matéria-prima', 'Material de consumo', 'Material de montagem', 'Material para constr./reforma', 'Material para escritório',
	'Patrimônio', 'Produto acabado', 'Produto para revenda', 'Produto para locação'];
const MAX_VALOR = 999999.99;
const MAX_QUANTIDADE = 999;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = String(v ?? '').trim();
	if (!t) return 0;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}
const umDe = (v, lista, padrao) => (lista.includes(v) ? v : padrao);

/** Data AAAA-MM-DD válida (aceita também DD/MM/AAAA). '' quando não é data. */
function data(v) {
	const t = texto(v);
	const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	if (!m) return '';
	const [a, me, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
	const dt = new Date(Date.UTC(+a, +me - 1, +d));
	return dt.getUTCFullYear() === +a && dt.getUTCMonth() === +me - 1 && dt.getUTCDate() === +d ? `${a}-${me}-${d}` : '';
}

/** Itens de uma lista: { codigo, aux } sem repetir (aux só nos subgrupos: o grupo do subgrupo). */
function itensDaLista(brutos, comAux) {
	const vistos = new Set();
	const saida = [];
	for (const x of Array.isArray(brutos) ? brutos : []) {
		const objeto = typeof x === 'object' && x !== null;
		const codigo = inteiro(objeto ? x.codigo : x);
		const aux = comAux && objeto ? inteiro(x.aux) : 0;
		if (!codigo) continue;
		const k = `${codigo}/${aux}`;
		if (vistos.has(k)) continue;
		vistos.add(k);
		saida.push({ codigo, aux });
	}
	return saida;
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regras_desconto), itens: [{ codigo, aux }], empresas: [codigo], produtos, empresa }.
 */
function normalizar(d) {
	const problemas = [];
	const descricao = texto(d.descricao);
	if (!descricao) problemas.push('Informe a descrição.');
	if (descricao.length > 100) problemas.push('A descrição vai até 100 caracteres.');

	const tipoDesconto = umDe(d.tipo_desconto, ['VALOR', 'PERCENTUAL'], 'PERCENTUAL');
	const valor = numero(d.valor_desconto);
	if (!Number.isFinite(valor) || valor <= 0) problemas.push('Informe o valor do desconto, maior que zero.');
	else if (tipoDesconto === 'PERCENTUAL' && valor > 100) problemas.push('O desconto percentual vai até 100%.');
	else if (valor > MAX_VALOR) problemas.push('O valor do desconto vai até R$ 999.999,99.');

	const tipoQuantidade = umDe(d.tipo_quantidade, ['ACIMA', 'CADA'], 'ACIMA');
	const qtdTexto = texto(d.quantidade);
	const quantidade = qtdTexto === '' ? 0 : /^\d+$/.test(qtdTexto) ? Number(qtdTexto) : NaN;
	if (!Number.isInteger(quantidade) || quantidade > MAX_QUANTIDADE) problemas.push(`Informe a quantidade de produtos (número inteiro de 0 a ${MAX_QUANTIDADE}).`);
	// "A cada 0 produtos" valeria para qualquer venda: o desktop deixava gravar, aqui pede ao menos 1
	else if (tipoQuantidade === 'CADA' && quantidade < 1) problemas.push('Com "a cada", a quantidade de produtos deve ser pelo menos 1.');

	const validade = umDe(d.validade, ['DEFINIDA', 'INDEFINIDA'], 'INDEFINIDA');
	const dataValidade = data(d.data_validade);
	if (validade === 'DEFINIDA' && !dataValidade) problemas.push('Informe a data de validade do desconto.');

	const p = d.produtos || {};
	const aplicacao = umDe(p.tipo, Object.keys(APLICACOES), 'G');
	const lista = aplicacao === 'E' ? umDe(p.lista, Object.keys(LISTAS), 'P') : 'P';
	const itens = aplicacao === 'E' ? itensDaLista(p.itens, !!LISTAS[lista].aux) : [];
	if (aplicacao === 'E' && !itens.length) problemas.push(`Produtos: inclua ao menos um item em ${LISTAS[lista].rotulo.toLowerCase()} (aplicação específica).`);
	if (lista === 'S' && itens.some((x) => !x.aux)) problemas.push('Produtos: informe o grupo de cada subgrupo da lista.');

	const c = p.condicional || {};
	const condicional = aplicacao === 'C';
	const tipos = Array.isArray(c.tipos) ? c.tipos : [];
	const colunas = {
		DESCRICAO: descricao, APLICACAO_PRODUTO: aplicacao, SUBAPLICACAO_PRODUTO: lista,
		GRUPO_ID: condicional ? inteiro(c.grupo) : 0, SUBGRUPO_ID: condicional ? inteiro(c.subgrupo) : 0, MARCA_ID: condicional ? inteiro(c.marca) : 0,
		CLASSIFICACAO_FISCAL_ID: condicional ? inteiro(c.classificacao_fiscal) : 0, FORNECEDOR_ID: condicional ? inteiro(c.fornecedor) : 0,
		TIPO_PRODUTO: condicional ? TIPOS_PRODUTO.map((_, i) => (tipos[i] === true || tipos[i] === 'S' ? 'S' : 'N')).join('') : 'NNNNNNNNNN',
		TIPO_DESCONTO: tipoDesconto, TIPO_QUANTIDADE_PRODUTOS: tipoQuantidade, QUANTIDADE_PRODUTOS: Number.isInteger(quantidade) ? quantidade : 0,
		VALOR_DESCONTO: Number.isFinite(valor) ? b.r2(valor) : 0, APLICAR_PRODUTOS: d.aplicar_produtos === 'ULTIMO' ? 'ULTIMO' : 'TODOS',
		VALIDADE_DESCONTO: validade, DATA_VALIDADE_DESCONTO: validade === 'DEFINIDA' ? dataValidade || null : null,
		APLICACAO_EMPRESA: (d.empresas && d.empresas.tipo) === 'ESPECIFICO' ? 'ESPECIFICO' : 'GERAL',
	};
	if (condicional && !colunas.TIPO_PRODUTO.includes('S')) problemas.push('Produtos (condicional): marque ao menos um tipo de produto.');
	if (colunas.SUBGRUPO_ID && !colunas.GRUPO_ID) problemas.push('Produtos (condicional): escolha o grupo do subgrupo.');

	const empresas = colunas.APLICACAO_EMPRESA === 'ESPECIFICO' ? itensDaLista((d.empresas || {}).itens, false).map((x) => x.codigo) : [];
	if (colunas.APLICACAO_EMPRESA === 'ESPECIFICO' && !empresas.length) problemas.push('Empresas: inclua ao menos uma empresa (aplicação específica).');

	if (problemas.length) throw erro(422, problemas.join(' '), [...new Set(problemas)]);
	return { colunas, itens, empresas };
}

// Colunas que, iguais, tornam duas regras candidatas a conflito (as do btnGravarClick do desktop)
const CHAVE_CONFLITO = ['APLICACAO_PRODUTO', 'SUBAPLICACAO_PRODUTO', 'TIPO_DESCONTO', 'TIPO_QUANTIDADE_PRODUTOS', 'QUANTIDADE_PRODUTOS', 'VALOR_DESCONTO',
	'APLICAR_PRODUTOS', 'VALIDADE_DESCONTO', 'DATA_VALIDADE_DESCONTO', 'APLICACAO_EMPRESA'];
const CONDICIONAL = ['GRUPO_ID', 'SUBGRUPO_ID', 'MARCA_ID', 'CLASSIFICACAO_FISCAL_ID', 'FORNECEDOR_ID'];

// O banco devolve decimal como texto ("10.00") e data como Date ou texto: compara pelo valor
function comparavel(v) {
	if (v === null || v === undefined) return '';
	if (v instanceof Date) return v.toISOString().slice(0, 10);
	const t = String(v);
	return /^-?\d+(\.\d+)?$/.test(t) ? String(b.r2(Number(t))) : t.slice(0, 10).length === 10 && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : t;
}

/**
 * Conflito entre a regra nova e outra: mesmas aplicações e valores (como no desktop), os produtos se cruzam (condicional:
 * mesmos filtros e algum tipo de produto em comum; específica: algum item em comum) e, nas regras por empresa, alguma
 * empresa em comum. `outra` = { colunas, itens, empresas }. Regras "não aplicável" não conflitam. Devolve [] ou o que
 * as duas têm em comum.
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	if (a.APLICACAO_PRODUTO === 'N' || o.APLICACAO_PRODUTO === 'N') return [];
	const igual = (k) => comparavel(a[k]) === comparavel(o[k]) || (a[k] === null && !o[k]);
	if (!CHAVE_CONFLITO.every(igual)) return [];
	const emComum = [];
	if (a.APLICACAO_PRODUTO === 'C') {
		if (!CONDICIONAL.every(igual)) return [];
		if (![...a.TIPO_PRODUTO].some((t, i) => t === 'S' && String(o.TIPO_PRODUTO || '')[i] === 'S')) return [];
		emComum.push('as mesmas condições de produto');
	}
	if (a.APLICACAO_PRODUTO === 'E') {
		const deles = new Set(outra.itens.map((x) => `${x.codigo}/${x.aux || 0}`));
		if (!nova.itens.some((x) => deles.has(`${x.codigo}/${x.aux || 0}`))) return [];
		emComum.push(LISTAS[a.SUBAPLICACAO_PRODUTO].rotulo.toLowerCase());
	}
	if (a.APLICACAO_EMPRESA === 'ESPECIFICO') {
		const delas = new Set(outra.empresas.map(Number));
		if (!nova.empresas.some((e) => delas.has(Number(e)))) return [];
		emComum.push('empresas');
	}
	return emComum.length ? emComum : ['a mesma aplicação geral'];
}

/** Prioridade como a listagem do desktop: 1 específica, 2 condicional, 3 geral, 4 não aplicável. */
const prioridade = (colunas) => ({ E: 1, C: 2, G: 3 }[colunas.APLICACAO_PRODUTO] || 4);

module.exports = { APLICACOES, LISTAS, TIPOS_PRODUTO, CHAVE_CONFLITO, erro, inteiro, numero, data, normalizar, conflito, prioridade };
