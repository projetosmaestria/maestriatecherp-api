const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras do cadastro de padronizados: listagem, padronizado completo (itens, características, integrações por
 * empresa, uso em vendas), dados de um produto para o item (unidades, preço na tabela, preço mínimo) e tabelas de preço.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = cat.PUB;
const PRI = cat.PRI;
const dataIso = (v) => (v && String(v) > '1900-01-01' ? String(v).slice(0, 10) : null);
const hoje = () => b.agora().data;

/** Condições da listagem: um tipo (q.tipo 'S' serviços, senão produtos); ativos (ou todos com mostrar_inativos); texto. */
function condicoes(q) {
	const tipo = regras.tipoDe(q.tipo);
	const where = ['p.PROD_SERV = :tipo'];
	const repl = { tipo };
	if (q.mostrar_inativos !== '1') where.push("IFNULL(p.ATIVO, 'S') <> 'N'");
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
		repl[`t${i}`] = `%${palavra.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = ['p.DESCRICAO', 'p.IDENTIFICACAO', 'p.NUM_FABRICANTE', 'p.NUM_ORIGINAL', 'p.OUTRO_COD'].map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(palavra)) { repl[`n${i}`] = Number(palavra); ou.push(`p.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(tipo), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && cat.ORDENACOES()[pedida.campo]) return `${cat.ORDENACOES()[pedida.campo]} ${direcao}, p.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, p.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'p.DESCRICAO, p.CODIGO'; // como o desktop
}

/** Listagem: { total, data, resumo: { ativos, inativos } }. `extras`: colunas do catálogo com SQL próprio. */
async function listar(q, { extras = [] } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas(regras.tipoDe(q.tipo));
	const semAtivo = condicoes({ ...q, mostrar_inativos: '1' });
	const [[contagem], [porSituacao]] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total ${cat.FROM()} WHERE ${cond.where}`, cond.repl),
		b.consultar(`SELECT SUM(IFNULL(p.ATIVO, 'S') <> 'N') AS ativos, SUM(p.ATIVO = 'N') AS inativos ${cat.FROM()} WHERE ${semAtivo.where}`, semAtivo.repl),
	]);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS descricao, TRIM(p.IDENTIFICACAO) AS identificacao,
			DATE_FORMAT(IF(p.DATA_CADASTRO > '1900-01-01', p.DATA_CADASTRO, NULL), '%Y-%m-%d') AS cadastro, p.VALOR_TOTAL AS valor_total,
			IF(p.ATIVO = 'N', 'N', 'S') AS ativo, ${cat.QTD_ITENS()} AS qtd_itens
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		${cat.FROM()} WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return {
		total,
		data: linhas.map((l) => ({ ...l, codigo: Number(l.codigo), valor_total: b.r2(l.valor_total), qtd_itens: Number(l.qtd_itens) })),
		resumo: { ativos: Number(porSituacao.ativos) || 0, inativos: Number(porSituacao.inativos) || 0 },
	};
}

/** Cabeçalho gravado (cad_padr) no formato da API, com o tipo em prod_serv ('P' ou 'S'); null quando não existe. */
async function cabecalho(codigo, t = null, { travar = false } = {}) {
	const [p] = await b.consultar(`SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS descricao, TRIM(p.IDENTIFICACAO) AS identificacao, p.PROD_SERV AS prod_serv,
			DATE_FORMAT(IF(p.DATA_CADASTRO > '1900-01-01', p.DATA_CADASTRO, NULL), '%Y-%m-%d') AS cadastro, p.VALOR_TOTAL AS valor_total,
			IF(p.ATIVO = 'N', 'N', 'S') AS ativo, IF(p.PERMITIR_VENDA_SAX = 'N', 'N', 'S') AS permitir_venda_sax, IF(p.DESTACAR = 'S', 'S', 'N') AS destacar,
			IF(p.INTEGRAR_WAPSTORE = 'S', 'S', 'N') AS integrar_wapstore, IFNULL(p.WAPSTORE_ID, 0) AS wapstore_id,
			TRIM(p.NUM_FABRICANTE) AS codigo_barras, TRIM(p.NUM_ORIGINAL) AS numero_original, TRIM(p.OUTRO_COD) AS outro_codigo,
			p.MARCA_ID AS marca, ${cat.MARCA} AS marca_nome, p.GRUPO_ID AS grupo, ${cat.GRUPO} AS grupo_nome, p.SUBGRUPO_ID AS subgrupo, ${cat.SUBGRUPO} AS subgrupo_nome,
			p.GARANTIA AS garantia, IFNULL(p.PESO, 0) AS peso, p.CLASSIFICACAO_FISCAL_ID AS classificacao_fiscal,
			(SELECT CONCAT(TRIM(cf.NCM), ' - ', TRIM(cf.DESCRICAO)) FROM ${PUB()}.class_fiscal cf WHERE cf.CODIGO = p.CLASSIFICACAO_FISCAL_ID AND p.CLASSIFICACAO_FISCAL_ID > 0) AS classificacao_fiscal_nome,
			IFNULL(NULLIF(TRIM(p.ORIGEM), ''), '0') AS origem, IFNULL(p.DESCRICAO_ECOMMERCE, '') AS descricao_ecommerce, IFNULL(${cat.HTML}, '') AS informacao_html,
			IFNULL(CONVERT(CONVERT(p.APLICACAO USING latin1) USING utf8), '') AS aplicacao, IFNULL(p.OBSERVACOES1, '') AS observacao1,
			IFNULL(p.OBSERVACOES2, '') AS observacao2, IFNULL(p.OBSERVACOES3, '') AS observacao3
		${cat.FROM()} WHERE p.CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, t);
	if (!p) return null;
	return {
		...p, prod_serv: regras.tipoDe(p.prod_serv), codigo: Number(p.codigo), valor_total: b.r2(p.valor_total), marca: Number(p.marca) || 0, grupo: Number(p.grupo) || 0, subgrupo: Number(p.subgrupo) || 0,
		garantia: Number(p.garantia) || 0, peso: regras.arredondar(p.peso, 4), classificacao_fiscal: Number(p.classificacao_fiscal) || 0, wapstore_id: Number(p.wapstore_id) || 0,
		origem_texto: (regras.ORIGENS.find((o) => o.codigo === p.origem) || {}).texto || p.origem,
	};
}

/**
 * Itens dos padronizados de serviços: o serviço (cad_serv) no lugar do produto, no mesmo formato dos de produtos (o
 * código fica em "produto"), com o preço de venda atual do serviço para comparar. Sem unidade e sem tabela de preço.
 */
async function itensServicos(codigo, t = null) {
	const linhas = await b.consultar(`SELECT i.SEQ AS seq, i.PROD_SERV AS produto, TRIM(s.APLICACAO) AS produto_nome, IF(s.ATIVO = 'N', 'N', 'S') AS produto_ativo,
			i.QUANTIDADE AS quantidade, i.VALOR_UNITARIO AS valor_unitario, i.VALOR_SUBTOTAL AS valor_subtotal, i.PERCENTUAL_DESCONTO AS percentual_desconto,
			i.VALOR_DESCONTO AS valor_desconto, i.VALOR_TOTAL AS valor_total, s.VALOR AS preco_servico
		FROM ${PUB()}.ite_padr i LEFT JOIN ${PUB()}.cad_serv s ON s.CODIGO = i.PROD_SERV
		WHERE i.PADRONIZADO = :codigo ORDER BY i.SEQ`, { codigo: Number(codigo) || 0 }, t);
	return linhas.map((l) => ({
		seq: Number(l.seq), produto: Number(l.produto), produto_nome: l.produto_nome || `Serviço ${l.produto} (não encontrado)`, produto_ativo: l.produto_ativo,
		unidade: 0, unidade_sigla: '', fracionavel: 'S', tabela: 0, tabela_nome: '',
		quantidade: regras.arredondar(l.quantidade, 7), valor_unitario: b.r2(l.valor_unitario), valor_subtotal: b.r2(l.valor_subtotal),
		percentual_desconto: b.r2(l.percentual_desconto), valor_desconto: b.r2(l.valor_desconto), valor_total: b.r2(l.valor_total),
		preco_tabela: l.preco_servico === null ? null : b.r2(l.preco_servico),
	}));
}

/** Itens com a descrição do produto, a sigla da unidade, a tabela e o preço atual nela (para comparar). tipo 'S': itensServicos. */
async function itens(codigo, t = null, tipo = 'P') {
	if (regras.tipoDe(tipo) === 'S') return itensServicos(codigo, t);
	const linhas = await b.consultar(`SELECT i.SEQ AS seq, i.PROD_SERV AS produto, TRIM(cp.DESCRICAO) AS produto_nome, IFNULL(cp.ATIVO, 'S') AS produto_ativo,
			i.UNIDADE AS unidade, TRIM(u.SIGLA) AS unidade_sigla, IFNULL(u.FATOR_VAL, 1) AS fator_val, IFNULL(u.FRACIONAVEL, 'S') AS fracionavel,
			i.TABELA_PRECOS AS tabela, TRIM(tp.DESCRICAO) AS tabela_nome, i.QUANTIDADE AS quantidade, i.VALOR_UNITARIO AS valor_unitario,
			i.VALOR_SUBTOTAL AS valor_subtotal, i.PERCENTUAL_DESCONTO AS percentual_desconto, i.VALOR_DESCONTO AS valor_desconto, i.VALOR_TOTAL AS valor_total,
			pt.PRECO AS preco_tabela
		FROM ${PUB()}.ite_padr i
		LEFT JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = i.PROD_SERV
		LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = i.PROD_SERV AND u.CODUNID = i.UNIDADE
		LEFT JOIN ${PUB()}.tab_precos tp ON tp.CODIGO = i.TABELA_PRECOS
		LEFT JOIN ${PUB()}.prod_tabprecos pt ON pt.PRODUTO = i.PROD_SERV AND pt.TABELA = i.TABELA_PRECOS
		WHERE i.PADRONIZADO = :codigo ORDER BY i.SEQ`, { codigo: Number(codigo) || 0 }, t);
	return linhas.map((l) => ({
		seq: Number(l.seq), produto: Number(l.produto), produto_nome: l.produto_nome || `Produto ${l.produto} (não encontrado)`, produto_ativo: l.produto_ativo,
		unidade: Number(l.unidade) || 0, unidade_sigla: l.unidade_sigla || '', fracionavel: l.fracionavel, tabela: Number(l.tabela) || 0, tabela_nome: l.tabela_nome || '',
		quantidade: regras.arredondar(l.quantidade, 7), valor_unitario: b.r2(l.valor_unitario), valor_subtotal: b.r2(l.valor_subtotal),
		percentual_desconto: b.r2(l.percentual_desconto), valor_desconto: b.r2(l.valor_desconto), valor_total: b.r2(l.valor_total),
		preco_tabela: l.preco_tabela === null ? null : b.r2(Number(l.preco_tabela) * (Number(l.fator_val) || 1)),
	}));
}

/** Todas as características cadastradas, com as do padronizado marcadas (listaCaracteristicas do desktop). */
async function caracteristicas(codigo, t = null) {
	const linhas = await b.consultar(`SELECT c.CODIGO AS codigo, TRIM(c.DESCRICAO) AS descricao, TRIM(c.UNIDADE) AS unidade, TRIM(c.TIPO) AS tipo,
			cp.CARACTERISTICA_ID AS marcada, cp.VALOR AS valor, IFNULL(cp.MULT, 'N') AS mult
		FROM ${PUB()}.caracteristicas c
		LEFT JOIN ${PUB()}.caracteristica_padronizado cp ON cp.CARACTERISTICA_ID = c.CODIGO AND cp.PADRONIZADO_ID = :codigo
		ORDER BY c.DESCRICAO`, { codigo: Number(codigo) || 0 }, t);
	return linhas.map((l) => ({ codigo: Number(l.codigo), descricao: l.descricao, unidade: l.unidade || '', tipo: l.tipo || '', marcada: l.marcada !== null, valor: l.valor || '', mult: l.mult === 'S' ? 'S' : 'N' }));
}

// Tabelas das integrações existentes em cada banco (information_schema é lento): guardadas por 10 minutos
const CACHE_TABELAS = new Map();
const VALIDADE_CACHE_MS = 10 * 60 * 1000;

/** Função existe(banco 'publico'|'principal', tabela) para os bancos da empresa da requisição. */
async function tabelasExistentes(t = null) {
	const bancos = [PUB(), PRI()].map((n) => String(n).replace(/`/g, ''));
	const chave = bancos.join('|');
	let item = CACHE_TABELAS.get(chave);
	if (!item || Date.now() - item.em > VALIDADE_CACHE_MS) {
		const linhas = await b.consultar(`SELECT LOWER(CONCAT(TABLE_SCHEMA, '.', TABLE_NAME)) AS nome FROM information_schema.TABLES
			WHERE TABLE_SCHEMA IN (:bancos)`, { bancos }, t);
		item = { em: Date.now(), set: new Set(linhas.map((l) => l.nome)) };
		CACHE_TABELAS.set(chave, item);
	}
	return (banco, tabela) => item.set.has(`${(banco === 'publico' ? bancos[0] : bancos[1]).toLowerCase()}.${tabela.toLowerCase()}`);
}

/** Em quais empresas o padronizado está ligado em cada integração (as janelas de Integrações do desktop). */
async function integracoes(codigo, t = null) {
	const existe = await tabelasExistentes(t);
	const consultas = [
		['MaestriaTech Marketplace (Plug4Market)', 'publico', 'padronizado_plug4market_anuncio', 'INTEGRAR_PLUG4MARKET'],
		['Magento 2', 'principal', 'padronizado_magento2_filial', 'INTEGRAR_MAGENTO2'],
		['Tray', 'publico', 'padronizado_tray_filial', 'INTEGRAR_TRAY'],
		['Loja Integrada', 'publico', 'padronizado_lojaintegrada_filial', 'INTEGRAR_LOJAINTEGRADA'],
		['SIS e-Commerce', 'publico', 'padronizado_sisecommerce_filial', 'INTEGRAR_SISECOMMERCE'],
	];
	const saida = [];
	for (const [nome, banco, tabela, coluna] of consultas) {
		if (!existe(banco, tabela)) continue;
		const linhas = await b.consultar(`SELECT x.EMPRESA_ID AS empresa, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.NOME_REDUZ)) AS empresa_nome
			FROM ${banco === 'publico' ? PUB() : PRI()}.${tabela} x LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = x.EMPRESA_ID
			WHERE x.PADRONIZADO_ID = :codigo AND x.${coluna} = 'S'`, { codigo: Number(codigo) || 0 }, t).catch(() => []);
		if (linhas.length) saida.push({ integracao: nome, empresas: linhas.map((l) => ({ codigo: Number(l.empresa), nome: l.empresa_nome || `Empresa ${l.empresa}` })) });
	}
	return saida;
}

/**
 * Uso em vendas (impede a exclusão): os de produtos em orçamentos/pedidos e notas; os de serviços nos serviços do
 * orçamento (ser_orca.PADRONIZADO; o movimento de serviços da nota não guarda o padronizado).
 */
async function uso(codigo, t = null, tipo = 'P') {
	if (regras.tipoDe(tipo) === 'S') {
		const [s] = await b.consultar(`SELECT COUNT(DISTINCT o.ORCAMENTO) AS orcamentos FROM ${PRI()}.ser_orca o WHERE o.PADRONIZADO = :codigo`, { codigo: Number(codigo) || 0 }, t);
		return { orcamentos: Number(s.orcamentos) || 0, notas: 0 };
	}
	const [u] = await b.consultar(`SELECT (SELECT COUNT(DISTINCT o.ORCAMENTO) FROM ${PRI()}.pro_orca o WHERE o.PADRONIZADO = :codigo) AS orcamentos,
			(SELECT COUNT(DISTINCT m.CHAVE_MVTO) FROM ${PRI()}.mvto_produtos m WHERE m.PADRONIZADO = :codigo) AS notas`, { codigo: Number(codigo) || 0 }, t);
	return { orcamentos: Number(u.orcamentos) || 0, notas: Number(u.notas) || 0 };
}

/** Padronizado completo para a tela. */
async function ler(codigo) {
	const p = await cabecalho(codigo);
	if (!p) return null;
	const [lista, carac, integ, emUso, fotos] = await Promise.all([
		itens(p.codigo, null, p.prod_serv), caracteristicas(p.codigo), integracoes(p.codigo), uso(p.codigo, null, p.prod_serv),
		b.consultar(`SELECT COUNT(*) AS qtd FROM ${PUB()}.fotos_padronizados WHERE PADRONIZADO = :codigo`, { codigo: p.codigo }),
	]);
	return { ...p, itens: lista, caracteristicas: carac, integracoes: integ, uso: emUso, qtd_fotos: Number(fotos[0].qtd) };
}

/** Tabela padrão do vendedor (GetTabPadraoVend do desktop): a marcada como padrão para ele, senão a padrão do sistema. */
async function tabelaPadrao(usuario, t = null) {
	const [v] = await b.consultar(`SELECT COD_TABELA AS tabela FROM ${PUB()}.tabprecos_vendedor WHERE PADRAO = 'S' AND VENDEDOR = :usuario ORDER BY CODIGO LIMIT 1`, { usuario: Number(usuario) || 0 }, t);
	if (v && Number(v.tabela) > 0) return Number(v.tabela);
	const [s] = await b.consultar(`SELECT CODIGO AS tabela FROM ${PUB()}.tab_precos WHERE PADRAO = 'S' ORDER BY CODIGO LIMIT 1`, {}, t);
	return s ? Number(s.tabela) : 0;
}

/** Tabelas de preço ativas (para o item) e a padrão do usuário. */
async function tabelas(usuario) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao FROM ${PUB()}.tab_precos WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO`);
	return { padrao: await tabelaPadrao(usuario), data: linhas.map((l) => ({ ...l, codigo: Number(l.codigo) })) };
}

/**
 * Dados de um produto para o item: unidades de saída (a padrão de saída primeiro), preço na tabela para a unidade
 * (preço × fator de valor; promoção válida quando houver) e o preço mínimo sem a permissão 017.14.
 */
async function produtoItem({ produto, unidade = 0, tabela = 0 }, t = null) {
	const [p] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(ATIVO, 'S') AS ativo, IFNULL(USAR_DESC, 'N') AS usar_desc
		FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto: Number(produto) || 0 }, t);
	if (!p) return null;
	const unidades = await b.consultar(`SELECT CODUNID AS codigo, TRIM(SIGLA) AS sigla, TRIM(DESCRICAO) AS descricao, FATOR_VAL AS fator_val, FATOR_QTDE AS fator_qtde,
			IFNULL(FRACIONAVEL, 'S') AS fracionavel, PADR_SAI AS padrao_saida
		FROM ${PUB()}.unid_prod WHERE PRODUTO = :produto ORDER BY PADR_SAI = 'S' DESC, ABS(FATOR_QTDE - 1) < 0.0000001 DESC, ITEM`, { produto: p.codigo }, t);
	const lista = unidades.map((u) => ({ ...u, codigo: Number(u.codigo), fator_val: Number(u.fator_val) || 1, fator_qtde: Number(u.fator_qtde) || 1 }));
	const u = lista.find((x) => x.codigo === Number(unidade)) || lista[0] || { codigo: 0, sigla: '', fator_val: 1, fracionavel: 'S' };
	const [preco] = tabela ? await b.consultar(`SELECT PRECO AS preco, IF(PROMOCAO > 0 AND (VALID_PROM IS NULL OR VALID_PROM <= '1899-12-30' OR VALID_PROM >= :hoje), PROMOCAO, 0) AS promocao
		FROM ${PUB()}.prod_tabprecos WHERE PRODUTO = :produto AND TABELA = :tabela`, { produto: p.codigo, tabela: Number(tabela), hoje: hoje() }, t) : [];
	const [desc] = tabela && p.usar_desc === 'S' ? await b.consultar(`SELECT PERC AS perc FROM ${PUB()}.descmax_prod
		WHERE PRODUTO = :produto AND TABELA = :tabela AND (UNIDADE = :unidade OR UNIDADE = 0) AND LIG_COD_REFERENCIA = 0 ORDER BY UNIDADE = :unidade DESC LIMIT 1`,
	{ produto: p.codigo, tabela: Number(tabela), unidade: u.codigo }, t) : [];
	const precoTabela = preco ? Number(preco.preco) : null;
	const promocao = preco ? Number(preco.promocao) : 0;
	return {
		produto: { codigo: Number(p.codigo), descricao: p.descricao, ativo: p.ativo },
		unidades: lista, unidade: u.codigo, unidade_sigla: u.sigla, fracionavel: u.fracionavel, tabela: Number(tabela) || 0,
		preco: precoTabela === null ? null : b.r2((promocao > 0 ? promocao : precoTabela) * u.fator_val), promocao: promocao > 0,
		desconto_maximo: desc ? b.r2(desc.perc) : 0,
		preco_minimo: regras.precoMinimo({ preco: precoTabela, promocao, fator: u.fator_val, descontoMaximo: desc ? Number(desc.perc) : 0 }),
	};
}

/** Serviço para o item: descrição, situação e o preço de venda (cad_serv.VALOR), que vira o valor unitário. */
async function servicoItem(servico, t = null) {
	const [s] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(APLICACAO) AS descricao, IF(ATIVO = 'N', 'N', 'S') AS ativo, VALOR AS preco
		FROM ${PUB()}.cad_serv WHERE CODIGO = :servico AND CODIGO <> 0`, { servico: Number(servico) || 0 }, t);
	return s ? { servico: { codigo: Number(s.codigo), descricao: s.descricao, ativo: s.ativo }, preco: b.r2(s.preco) } : null;
}

/** Padronizados do mesmo tipo com a mesma descrição ou identificação (as duas conferências do desktop antes de gravar). */
async function repetidos({ descricao, identificacao, codigo = 0, tipo = 'P' }, t = null) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, TRIM(IDENTIFICACAO) AS identificacao FROM ${PUB()}.cad_padr
		WHERE PROD_SERV = :tipo AND CODIGO <> :codigo AND (DESCRICAO = :descricao OR IDENTIFICACAO = :identificacao) LIMIT 10`,
	{ descricao, identificacao, codigo: Number(codigo) || 0, tipo: regras.tipoDe(tipo) }, t);
	return {
		descricao: linhas.filter((l) => l.descricao.toLowerCase() === String(descricao).toLowerCase()).map((l) => Number(l.codigo)),
		identificacao: linhas.filter((l) => l.identificacao.toLowerCase() === String(identificacao).toLowerCase()).map((l) => Number(l.codigo)),
	};
}

module.exports = {
	LIMITE_LISTA, condicoes, listar, cabecalho, itens, caracteristicas, integracoes, uso, ler, tabelaPadrao, tabelas, produtoItem, servicoItem, repetidos,
	tabelasExistentes, dataIso,
};
