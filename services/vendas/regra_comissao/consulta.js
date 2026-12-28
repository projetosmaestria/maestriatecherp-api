const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');
const rf = require('../../geral/regras_filiais');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Leituras das regras de comissão: listagem com o resumo de cada dimensão, a regra completa (com o nome de cada item
 * das listas específicas) e os nomes dos itens, que também servem para conferir os códigos ao gravar.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PRI = () => b.PRI();
const PUB = () => b.PUB();
const FIN = () => b.FIN();

/*
 * Empresas liberadas ao usuário (`filiais`: null = todas): as listas de transações, empresas e séries são de empresas.
 * A regra aparece quando cada uma dessas listas é geral ou tem algum item de empresa liberada.
 */
const POR_FILIAL = {
	transacoes: { filialDe: (x) => x.aux, coluna: 'i.AUX', nome: ['transação de empresa não liberada', 'transações de empresas não liberadas'] },
	empresas: { filialDe: (x) => x.codigo, coluna: 'i.COD_ITEM', nome: ['empresa não liberada', 'empresas não liberadas'] },
	series: { filialDe: (x) => x.aux, coluna: 'i.AUX', nome: ['série de empresa não liberada', 'séries de empresas não liberadas'] },
};
const DIMENSOES_FILIAL = regras.DIMENSOES.filter((d) => POR_FILIAL[d.chave]);

// Há banco de cliente sem a coluna da aplicação por empresa: nele nenhuma regra é por empresa
const cacheColuna = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
function temEmpresas() {
	const c = cacheColuna();
	if (!c.promessa) {
		c.promessa = b.consultar(`SHOW COLUMNS FROM ${PRI()}.regras_comis LIKE 'APLICACAO_EMPRESAS'`).then((l) => l.length > 0)
			.catch((e) => { c.promessa = null; throw e; });
	}
	return c.promessa;
}

/** Condição SQL das regras que o usuário vê ('' = todas). */
function condicaoFiliais(filiais, { empresas = true } = {}) {
	return DIMENSOES_FILIAL.filter((d) => empresas || d.chave !== 'empresas').map((d) => rf.condicaoLista(filiais, {
		especifica: `IFNULL(r.${d.coluna}, 'G') = 'E'`, filial: POR_FILIAL[d.chave].coluna,
		de: `FROM ${PRI()}.itens_regra_comis i WHERE i.REGRA = r.CODIGO AND i.TIPO = '${d.item}'`,
	})).filter(Boolean).join(' AND ');
}

const itensDa = (g, d) => (g.colunas[d.coluna] === 'E' ? g.itens.filter((x) => x.tipo === d.item) : []);
/** A regra gravada (bruta) é vista pelo usuário? Mesma regra de condicaoFiliais. */
const visivel = (g, filiais) => !!g && DIMENSOES_FILIAL.every((d) => rf.listaVisivel(itensDa(g, d), filiais, POR_FILIAL[d.chave].filialDe));
/** Itens da regra gravada em empresas não liberadas: { transacoes: [], empresas: [], series: [] }. */
const ocultas = (g, filiais) => Object.fromEntries(DIMENSOES_FILIAL.map((d) => [d.chave, g ? rf.separar(itensDa(g, d), filiais, POR_FILIAL[d.chave].filialDe).ocultas : []]));

function condicoes(q) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`r.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ORDENACOES();
		if (pedida && pedida.campo === 'prioridade') return direcao === 'ASC' ? ords.prioridade : `${cat.PRIORIDADE} DESC, r.DESCRICAO`;
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo]} ${direcao}, r.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return cat.ORDEM_DESKTOP;
}

const sinais = Object.fromEntries(regras.OPCOES.sinal);
const num = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const valorCond = (tipo, v) => (tipo === 'V' ? `R$ ${num(v)}` : `${num(v)}%`);

/** Condições da regra em texto curto (rentabilidade, desconto, ICMS, prazo). */
function textoCondicoes(l) {
	const partes = [];
	if (l.RENTAB === 'S') partes.push(`Rentab. ${sinais[l.RENTAB_SINAL] || l.RENTAB_SINAL} ${valorCond(l.RENTAB_TIPO, l.RENTAB_VAL)}`);
	if (l.DESCONTO === 'S') partes.push(`Desc. ${valorCond(l.DESC_TIPO, l.DESC_VAL_INICIAL)} a ${valorCond(l.DESC_TIPO, l.DESC_VAL_FINAL)}`);
	if (l.ICMS === 'S') partes.push(`ICMS ${sinais[l.ICMS_SINAL] || l.ICMS_SINAL} ${valorCond(l.ICMS_TIPO, l.ICMS_VAL)}`);
	if (l.PRAZO === 'S') partes.push(`Prazo ${sinais[l.PRAZO_SINAL] || l.PRAZO_SINAL} ${num(l.PRAZO_VAL)} dias`);
	return partes;
}

/** Resumo de uma dimensão para a grid: { tipo, texto } — "Geral", "Condicional" ou "3 produtos". */
function resumoDimensao(dim, l, qtd) {
	const tipo = l[dim.coluna];
	if (tipo !== 'E') return { tipo, texto: regras.APLICACOES[tipo] || tipo };
	const lista = dim.listas[dim.sub ? l[dim.sub] : ''] || Object.values(dim.listas)[0];
	return { tipo, texto: `${qtd || 0} em ${lista.rotulo.toLowerCase()}` };
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [], filiais = null } = {}) {
	const cond = condicoes(q);
	if (rf.restrito(filiais)) cond.where += ` AND ${condicaoFiliais(filiais, { empresas: await temEmpresas() })}`;
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PRI()}.regras_comis r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.*, ${cat.PRIORIDADE} AS prioridade ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PRI()}.regras_comis r WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const codigos = linhas.map((l) => Number(l.CODIGO));
	const contagens = codigos.length ? await b.consultar(`SELECT REGRA AS regra, TIPO AS tipo, COUNT(*) AS qtd FROM ${PRI()}.itens_regra_comis
		WHERE REGRA IN (:codigos) GROUP BY REGRA, TIPO`, { codigos }) : [];
	const qtd = new Map(contagens.map((c) => [`${c.regra}/${c.tipo}`, Number(c.qtd)]));
	const data = linhas.map((l) => {
		const resumo = Object.fromEntries(regras.DIMENSOES.map((d) => [d.chave, resumoDimensao(d, l, qtd.get(`${l.CODIGO}/${d.item}`))]));
		const outras = regras.DIMENSOES.filter((d) => !['produtos', 'servicos', 'vendedores'].includes(d.chave) && l[d.coluna] !== 'G')
			.map((d) => `${d.rotulo}: ${resumo[d.chave].texto}`);
		return {
			codigo: Number(l.CODIGO), descricao: l.DESCRICAO, comissao: b.r2(l.COMISSAO), tipo_percentual: l.TIPO_PERC, faixa_valor: l.COMISSAO_POR_FAIXA_DE_VALOR === 'S' ? 'S' : 'N',
			venda_compartilhada: l.VENDA_COMPART === 'C' ? 'S' : 'N', prioridade: Number(l.prioridade),
			produtos: resumo.produtos, servicos: resumo.servicos, vendedores: resumo.vendedores, outras, condicoes: textoCondicoes(l),
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/*
 * De onde vêm os itens de cada lista (dimensão → código da SUBAPLIC). `de` é o FROM (apelido "x"), `cod` e `aux` as
 * expressões gravadas em itens_regra_comis (COD_ITEM e AUX), `nome`/`detalhe` o que a tela mostra e `texto` onde a
 * busca procura. Usado para os nomes das listas gravadas e para a busca da tela.
 */
const FONTES = () => {
	const empresa = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_FANTASIA), ''), TRIM(${a}.NOME_REDUZ))`;
	const simples = (tabela, nome = 'NOME') => ({ de: `${tabela} x`, cod: 'x.CODIGO', aux: '0', nome: `TRIM(x.${nome})`, detalhe: 'NULL', texto: [`x.${nome}`] });
	return {
		clientes: {
			C: { ...simples(`${PUB()}.cad_clie`), detalhe: "TRIM(CONCAT_WS(' - ', NULLIF(TRIM(x.CIDADE), ''), NULLIF(TRIM(x.ESTADO), '')))", texto: ['x.NOME', 'x.APELIDO', 'x.CPF'] },
			R: simples(`${PUB()}.regioes`),
			S: { de: `${PUB()}.subregioes x LEFT JOIN ${PUB()}.regioes rg ON rg.CODIGO = x.REGIAO`, cod: 'x.CODIGO', aux: '0', nome: 'TRIM(x.NOME)', detalhe: 'TRIM(rg.NOME)', texto: ['x.NOME', 'rg.NOME'] },
		},
		centros: { '': simples(`${PRI()}.centro_custo`) },
		transacoes: { '': { de: `${PRI()}.transacoes x LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = x.FILIAL`, cod: 'x.CODIGO', aux: 'x.FILIAL', nome: 'TRIM(x.NOME)', detalhe: empresa('e'), texto: ['x.NOME'] } },
		empresas: { '': { de: `${PRI()}.empresas x`, cod: 'x.FILIAL', aux: '0', nome: empresa('x'), detalhe: 'TRIM(x.CNPJ)', texto: ['x.NOME_FANTASIA', 'x.NOME_REDUZ'] } },
		series: { '': { de: `${PRI()}.series x LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = x.FILIAL`, cod: 'x.CODIGO', aux: 'x.FILIAL', nome: 'TRIM(x.NOME)', detalhe: empresa('e'), texto: ['x.NOME'] } },
		pagamentos: { '': simples(`${PUB()}.cad_fpgt`, 'DESCRICAO') },
		tipos_recebimento: { '': simples(`${FIN()}.tip_rece`) },
		vendedores: { '': simples(`${PUB()}.cad_vend`) },
		tabelas: { '': simples(`${PUB()}.tab_precos`, 'DESCRICAO') },
		produtos: {
			C: { de: `${PUB()}.class_fiscal x`, cod: 'x.CODIGO', aux: '0', nome: 'TRIM(x.NCM)', detalhe: "TRIM(SUBSTRING_INDEX(x.DESCRICAO, ';', -1))", texto: ['x.NCM', 'x.DESCRICAO'] },
			G: simples(`${PUB()}.cad_pgru`),
			M: simples(`${PUB()}.cad_pmar`, 'DESCRICAO'),
			P: { ...simples(`${PUB()}.cad_prod`, 'DESCRICAO'), detalhe: 'TRIM(x.OUTRO_COD)', texto: ['x.DESCRICAO', 'x.OUTRO_COD'] },
			S: { de: `${PUB()}.subgrupos x LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = x.COD_GRUPO`, cod: 'x.CODIGO', aux: 'x.COD_GRUPO', nome: 'TRIM(x.DESCRICAO)', detalhe: 'TRIM(g.NOME)', texto: ['x.DESCRICAO', 'g.NOME'] },
		},
		servicos: {
			G: simples(`${PUB()}.cad_sgru`),
			S: { de: `${PUB()}.cad_serv x`, cod: 'x.CODIGO', aux: '0', nome: 'TRIM(CONVERT(CONVERT(x.APLICACAO USING latin1) USING utf8))', detalhe: 'NULL', texto: ['x.APLICACAO'] },
		},
	};
};
const fonte = (dimensao, lista) => (FONTES()[dimensao] || {})[lista || ''];
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.aux} AS aux, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;

/** Nomes dos itens de uma lista: Map "codigo/aux" → { nome, detalhe }. */
async function nomes(dimensao, lista, itens, t = null) {
	const f = fonte(dimensao, lista);
	if (!itens.length || !f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(itens.map((x) => x.codigo))] }, t);
	return new Map(linhas.map((l) => [`${Number(l.codigo)}/${Number(l.aux) || 0}`, { nome: l.nome || '', detalhe: l.detalhe || '' }]));
}

/** Busca da tela para incluir itens numa lista: texto (palavras no nome; número também no código), paginada. Com `filiais`, só o que é de empresa liberada. */
async function buscar(dimensao, lista, q = {}, filiais = null) {
	const f = fonte(dimensao, lista);
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = ['1 = 1'];
	const porFilial = POR_FILIAL[dimensao] ? rf.condicaoCadastro(filiais, 'x.FILIAL') : '';
	if (porFilial) where.push(porFilial);
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = `%${p}%`;
		const porTexto = f.texto.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); porTexto.push(`${f.cod} = :n${i}`); }
		where.push(`(${porTexto.join(' OR ')})`);
	});
	const limit = Math.min(Number(q.limit) || 20, 100);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${f.de} WHERE ${where.join(' AND ')}`, repl);
	const data = await b.consultar(`${selecao(f)} WHERE ${where.join(' AND ')} ORDER BY ${f.nome}, ${f.cod} LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), aux: Number(l.aux) || 0, nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Regra gravada: colunas de regras_comis + itens + faixas (para conferir conflito e para o log). null se não existe. */
async function bruta(codigo, t = null, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT * FROM ${PRI()}.regras_comis WHERE CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, t);
	if (!c) return null;
	const itens = await b.consultar(`SELECT TIPO AS tipo, COD_ITEM AS codigo, AUX AS aux FROM ${PRI()}.itens_regra_comis WHERE REGRA = :codigo ORDER BY TIPO, AUX, COD_ITEM`, { codigo: c.CODIGO }, t);
	const faixas = await b.consultar(`SELECT VALOR_ATE AS ate, PERCENTUAL_COMISSAO AS percentual FROM ${PRI()}.faixa_valores_regra_comissao
		WHERE REGRA_COMISSAO_ID = :codigo ORDER BY VALOR_ATE, ID`, { codigo: c.CODIGO }, t);
	return {
		colunas: c, itens: itens.map((x) => ({ tipo: x.tipo, codigo: Number(x.codigo), aux: Number(x.aux) || 0 })),
		faixas: faixas.map((f) => ({ ate: b.r2(f.ate), percentual: b.r2(f.percentual) })),
	};
}

/**
 * Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o nome de cada item. Com `filiais`, a regra que
 * o usuário não vê volta null (404) e os itens de empresas não liberadas viram só a quantidade (`ocultas` da lista).
 */
async function ler(codigo, t = null, { filiais = null } = {}) {
	const g = await bruta(codigo, t);
	if (!g || !visivel(g, filiais)) return null;
	const semAcesso = ocultas(g, filiais);
	const c = g.colunas;
	const aplicacao = {};
	for (const d of regras.DIMENSOES) {
		const lista = d.sub ? c[d.sub] : '';
		const fora = semAcesso[d.chave] || [];
		const proprios = g.itens.filter((x) => x.tipo === d.item && !fora.includes(x));
		const mapa = c[d.coluna] === 'E' ? await nomes(d.chave, lista, proprios, t) : new Map();
		aplicacao[d.chave] = {
			tipo: c[d.coluna], lista,
			itens: c[d.coluna] === 'E' ? proprios.map((x) => {
				const n = mapa.get(`${x.codigo}/${x.aux}`) || mapa.get(`${x.codigo}/0`);
				return { codigo: x.codigo, aux: x.aux, nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '' };
			}) : [],
			...(POR_FILIAL[d.chave] ? { ocultas: fora.length } : {}),
		};
	}
	aplicacao.clientes.condicional = { dominio: c.DOMINIO, pessoa: c.PESSOA, consumidor_final: c.CONSUM_FINAL, atividade: c.ATIV_EMPR };
	const tipos = String(c.TIPO_PROD || '').padEnd(10, 'N');
	aplicacao.produtos.condicional = {
		grupo: Number(c.GRUPO) || 0, subgrupo: Number(c.SUBGRUPO) || 0, marca: Number(c.MARCA) || 0, classificacao_fiscal: Number(c.CLASS_FISCAL) || 0,
		fornecedor: Number(c.FORNECEDOR) || 0, tipos: regras.OPCOES.tipos_produto.map((_, i) => tipos[i] === 'S'),
	};
	if (c.APLIC_PROD === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT TRIM(DESCRICAO) FROM ${PUB()}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT TRIM(NCM) FROM ${PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal,
			(SELECT COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) FROM ${PUB()}.cad_forn WHERE CODIGO = :f) AS fornecedor`,
		{ g: c.GRUPO, s: c.SUBGRUPO, m: c.MARCA, c: c.CLASS_FISCAL, f: c.FORNECEDOR }, t);
		aplicacao.produtos.condicional.nomes = n;
	}
	return {
		codigo: Number(c.CODIGO), descricao: c.DESCRICAO, comissao: b.r2(c.COMISSAO), tipo_percentual: c.TIPO_PERC, usar_lbv: c.USAR_LBV, lbv_base: Number(c.LBV_BASE) || 0,
		incidencia: b.r2(c.INCIDENCIA), limitar_teto: c.LIMIT_COMIS, venda_compartilhada: c.VENDA_COMPART, base_compartilhada: c.BASE_COMPART, indicacao: c.INDICACAO,
		gerar_credito: c.GERAR_CREDITO === 'S' ? 'S' : 'N', descontar_icms_base: c.DESCONTAR_ICMS_BASE_CALCULO === 'S' ? 'S' : 'N',
		faixa_valor: c.COMISSAO_POR_FAIXA_DE_VALOR === 'S' ? 'S' : 'N',
		faixas: c.COMISSAO_POR_FAIXA_DE_VALOR === 'S' ? g.faixas.filter((f) => f.ate > 0 || f.percentual > 0) : [],
		prioridade: regras.prioridade(c), aplicacao,
		condicoes: {
			rentabilidade: { ativo: c.RENTAB, tipo: c.RENTAB_TIPO, sinal: c.RENTAB_SINAL, valor: b.r2(c.RENTAB_VAL) },
			desconto: { ativo: c.DESCONTO, tipo: c.DESC_TIPO, inicial: b.r2(c.DESC_VAL_INICIAL), final: b.r2(c.DESC_VAL_FINAL), base: c.TIPOVALORCALCULODESCONTO },
			icms: { ativo: c.ICMS, tipo: c.ICMS_TIPO, sinal: c.ICMS_SINAL, valor: b.r2(c.ICMS_VAL) },
			prazo: { ativo: c.PRAZO, sinal: c.PRAZO_SINAL, valor: b.r2(c.PRAZO_VAL) },
		},
		texto_condicoes: textoCondicoes(c),
	};
}

module.exports = { LIMITE_LISTA, POR_FILIAL, DIMENSOES_FILIAL, condicaoFiliais, visivel, ocultas, condicoes, listar, nomes, buscar, fonte, bruta, ler, textoCondicoes };
