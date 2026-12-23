const b = require('../../fiscal/dfe/banco');
const regras = require('./regras');
const leitura = require('./leitura');
const { consultar, cabecalho } = require('./index');
const { raizLiberada, ErroSpedContrib } = require('../cadastro');
const { lerEstabelecimentos } = require('../leitura');
const { nomeTipo } = require('../../../utils/produto_tipos');
const { pessoasJuridicas, comAvancado, ordenacao, pagina, curinga } = require('../consulta');

/* Estoque de abertura da CBS: leitura para a tela (opções, itens com filtros e a memória de cálculo de um item). */

const { PRI, PUB, lotes } = leitura;
const { n, r2, texto, DESCRICOES, REGIMES, MOTIVOS, DATA_ESTOQUE } = regras;
const catalogo = () => require('../../../controllers/contabil/sped_estoque_abertura_filtros');
const NUMEROS = ['filial', 'produto', 'tipo_produto', 'quantidade', 'custo', 'valor_inventario', 'valor_estoque', 'valor_sem_direito', 'valor_devolvido', 'valor_base', 'aliquota_pis', 'aliquota_cofins', 'valor_pis', 'valor_cofins', 'credito'];
const ORDEM = {
	produto: ['p.DESCRICAO'], quantidade: ['i.QUANTIDADE'], valor_estoque: ['i.VALOR_ESTOQUE'], valor_base: ['i.VALOR_BASE'], descricao_estoque: ['i.DESCRICAO_ESTOQUE'], situacao: ['i.SITUACAO'], credito: ['i.VALOR_PIS + i.VALOR_COFINS'], empresa: ['i.FILIAL'],
	ncm: ['i.NCM'], tipo_produto: ['i.TIPO_PRODUTO'], custo: ['i.CUSTO'], custo_insumos: ['i.CUSTO_INSUMOS'], valor_inventario: ['i.VALOR_INVENTARIO'], valor_sem_direito: ['i.VALOR_SEM_DIREITO'], valor_devolvido: ['i.VALOR_DEVOLVIDO'], motivo: ['i.MOTIVO'],
	origem_compra: ['i.ORIGEM_COMPRA'], observacao: ['i.OBSERVACAO'], conferido_por: ['u.NOME'],
};

/** Listas da tela e, com a empresa, o estoque gravado e as empresas sem o inventário da data. */
async function opcoes(req, q = {}) {
	const pessoas = await pessoasJuridicas(req);
	const calculados = new Set((await b.consultar(`SELECT RAIZ_CNPJ raiz FROM ${PRI}.sped_contrib_estoque`)).map((l) => texto(l.raiz)));
	pessoas.forEach((p) => { p.calculado = calculados.has(texto(p.raiz)); });
	const { SITUACOES, lista, nomesDescricoes } = catalogo();
	const nomes = nomesDescricoes();
	const saida = {
		pessoas, data_estoque: DATA_ESTOQUE, situacoes: lista(SITUACOES), motivos: lista(MOTIVOS), meses: ['01', '02', '03', '04', '05', '06'].map((m) => ({ valor: `2027-${m}`, texto: `${m}/2027` })),
		regimes: Object.entries(REGIMES).map(([valor, r]) => ({ valor, texto: r.nome, descricoes: r.descricoes.map((d) => ({ valor: d, texto: nomes[d], importado: !!DESCRICOES[d].importado })) })),
	};
	if (!(n(q.filial) > 0)) return saida;
	const { matriz } = await raizLiberada(req, q.filial);
	const empresas = await lerEstabelecimentos(matriz);
	const nome = (e) => `${e.FILIAL} - ${texto(e.NOME_FANTASIA) || texto(e.RAZAO_SOCIAL)}`;
	const filiais = empresas.map((e) => n(e.FILIAL));
	const com = new Set((await b.consultar(`SELECT DISTINCT FILIAL filial FROM ${PRI}.inventarios WHERE FILIAL IN (:filiais) AND SITUACAO = 'E' AND DATA_FINAL = :data`, { filiais, data: DATA_ESTOQUE })).map((l) => n(l.filial)));
	const estoque = await consultar(req, matriz);
	const nomes2 = new Map(empresas.map((e) => [n(e.FILIAL), nome(e)]));
	if (estoque) estoque.inventarios.forEach((i) => { i.empresa = nomes2.get(i.filial) || String(i.filial); });
	return {
		...saida, filial: matriz, estoque, sem_inventario: empresas.filter((e) => !com.has(n(e.FILIAL))).map(nome), simples: texto(empresas[0].REGIME_TRIBUT) !== 'N',
		regime_sugerido: texto(empresas[0].LUCRO).toUpperCase() === 'P' ? 'CUMULATIVO' : 'NAO_CUMULATIVO',
	};
}

const lerCompras = (v) => { try { return JSON.parse(v || '[]'); } catch (e) { return []; } };
const dataBr = (d) => String(d || '').split('-').reverse().join('/');

function formatar(l) {
	const { SITUACOES, ORIGENS, nomesDescricoes } = catalogo();
	const compras = lerCompras(l.compras);
	return {
		...l, ...Object.fromEntries(NUMEROS.map((c) => [c, n(l[c])])), codigo: n(l.codigo), custo_insumos: l.custo_insumos === null ? null : n(l.custo_insumos), credito: r2(l.credito), empresa: `${l.filial} - ${texto(l.empresa)}`,
		produto_nome: texto(l.produto_nome) || `Produto ${l.produto}`, tipo_nome: nomeTipo(l.tipo_produto), situacao_nome: SITUACOES[l.situacao], origem_nome: ORIGENS[l.origem_compra], motivo_nome: MOTIVOS[l.motivo] || '',
		descricao_nome: l.descricao_estoque ? nomesDescricoes()[l.descricao_estoque] : 'Fora do arquivo', conferido_por: texto(l.conferido_por), compras,
		notas: compras.map((c) => `${c.numero} (${dataBr(c.data)})`).join(', '),
	};
}

const SELECT = () => `i.ID codigo, i.FILIAL filial, ${catalogo().SQL.EMPRESA} empresa, i.PRODUTO produto, p.DESCRICAO produto_nome, i.ORIGEM_COMPRA origem_compra, i.NCM ncm, i.TIPO_PRODUTO tipo_produto, i.QUANTIDADE quantidade, i.CUSTO custo,
	i.CUSTO_INSUMOS custo_insumos, i.VALOR_INVENTARIO valor_inventario, i.VALOR_ESTOQUE valor_estoque, i.VALOR_SEM_DIREITO valor_sem_direito, i.VALOR_DEVOLVIDO valor_devolvido, i.VALOR_BASE valor_base, i.DESCRICAO_ESTOQUE descricao_estoque,
	i.MOTIVO motivo, i.ALIQUOTA_PIS aliquota_pis, i.ALIQUOTA_COFINS aliquota_cofins, i.VALOR_PIS valor_pis, i.VALOR_COFINS valor_cofins, ${catalogo().SQL.CREDITO} credito, i.SITUACAO situacao, i.OBSERVACAO observacao, i.COMPRAS compras,
	IF(i.SITUACAO = 'CONFERIDO', u.NOME, '') conferido_por, DATE_FORMAT(i.DATA_ALTERACAO, '%Y-%m-%d %H:%i') conferido_em`;

/** WHERE da listagem: filial (qualquer empresa do CNPJ), empresa, texto, situacao, descricao_estoque, com_direito, avancado. */
async function condicoes(req, q) {
	const { raiz } = await raizLiberada(req, q.filial);
	const c = await cabecalho(raiz);
	if (!c) return null;
	const f = catalogo();
	const where = ['i.ID_ESTOQUE = :id'];
	const repl = { id: c.ID };
	if (n(q.empresa) > 0) { where.push('i.FILIAL = :empresa'); repl.empresa = n(q.empresa); }
	if (f.SITUACOES[texto(q.situacao)]) { where.push('i.SITUACAO = :situacao'); repl.situacao = texto(q.situacao); }
	if (DESCRICOES[texto(q.descricao_estoque)]) { where.push('i.DESCRICAO_ESTOQUE = :descricao'); repl.descricao = texto(q.descricao_estoque); }
	if (texto(q.descricao_estoque) === 'FORA') where.push('i.DESCRICAO_ESTOQUE IS NULL');
	if (['S', 'N'].includes(texto(q.com_direito))) where.push(texto(q.com_direito) === 'S' ? 'i.VALOR_BASE > 0' : 'i.VALOR_BASE = 0');
	if (texto(q.texto)) { where.push('(p.DESCRICAO LIKE :busca OR i.NCM LIKE :ncm OR i.PRODUTO = :codigo)'); Object.assign(repl, { busca: curinga(texto(q.texto)), ncm: `${texto(q.texto).replace(/\D/g, '') || 'x'}%`, codigo: /^\d+$/.test(texto(q.texto)) ? Number(texto(q.texto)) : 0 }); }
	comAvancado(q.avancado, f, await f.permitido(req), where);
	return { onde: `FROM ${PRI}.sped_contrib_estoque_item i ${f.SQL.JUNCOES()} WHERE ${where.join(' AND ')}`, repl };
}

async function listarItens(req, q = {}) {
	const c = await condicoes(req, q);
	if (!c) return { total: 0, totais: { estoque: 0, base: 0, credito: 0 }, data: [] };
	const [t] = await b.consultar(`SELECT COUNT(*) total, SUM(i.VALOR_ESTOQUE) estoque, SUM(i.VALOR_BASE) base, SUM(i.VALOR_PIS + i.VALOR_COFINS) credito ${c.onde}`, c.repl);
	if (String(q.somente_total) === '1') return { total: n(t.total) };
	const linhas = await b.consultar(`SELECT ${SELECT()} ${c.onde} ORDER BY ${ordenacao(q.ordem, ORDEM, 'p.DESCRICAO, i.ID')}${pagina(q)}`, c.repl);
	const data = linhas.map(formatar);
	if (String(q.memoria) === '1') await comFornecedores(data);
	return { total: n(t.total), totais: { estoque: r2(t.estoque), base: r2(t.base), credito: r2(t.credito) }, data };
}

/** Códigos dos itens dos filtros, para conferir todos de uma vez. */
async function codigosDosFiltros(req, q = {}) {
	const c = await condicoes(req, q);
	return c ? (await b.consultar(`SELECT i.ID codigo ${c.onde}`, c.repl)).map((l) => n(l.codigo)) : [];
}

/** Nome do fornecedor em cada compra dos itens. */
async function comFornecedores(itens) {
	const nomes = new Map();
	const codigos = [...new Set(itens.flatMap((i) => i.compras.map((c) => n(c.fornecedor))))].filter((c) => c > 0);
	for (const lote of lotes(codigos)) for (const f of await b.consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) nome FROM ${PUB}.cad_forn WHERE CODIGO IN (:lote)`, { lote })) nomes.set(n(f.codigo), texto(f.nome));
	for (const i of itens) for (const c of i.compras) Object.assign(c, { fornecedor_nome: nomes.get(n(c.fornecedor)) || '', motivo_nome: MOTIVOS[c.motivo] || '' });
}

/** Um item com a memória de cálculo (notas de compra usadas). */
async function lerItem(req, id) {
	const naoAchou = () => new ErroSpedContrib('nao_encontrado', 'Item não encontrado. Atualize a lista.');
	const [dono] = await b.consultar(`SELECT c.FILIAL filial, c.ID estoque, c.SITUACAO situacao FROM ${PRI}.sped_contrib_estoque_item i JOIN ${PRI}.sped_contrib_estoque c ON c.ID = i.ID_ESTOQUE WHERE i.ID = :id`, { id: n(id) });
	if (!dono) throw naoAchou();
	await raizLiberada(req, dono.filial);
	const [l] = await b.consultar(`SELECT ${SELECT()} FROM ${PRI}.sped_contrib_estoque_item i ${catalogo().SQL.JUNCOES()} WHERE i.ID = :id`, { id: n(id) });
	if (!l) throw naoAchou();
	const item = formatar(l);
	await comFornecedores([item]);
	return { ...item, estoque_id: n(dono.estoque), estoque_fechado: dono.situacao !== 'ABERTO', acabado: item.tipo_produto === regras.TIPO_ACABADO };
}

module.exports = { opcoes, listarItens, codigosDosFiltros, lerItem };
