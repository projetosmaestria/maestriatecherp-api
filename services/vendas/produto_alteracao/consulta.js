const { QueryTypes } = require('sequelize');
const publico = require('../../../databases/sq_publico');
const helper = require('../../../utils/helper.util');
const bancoEmpresa = require('../../../utils/banco_empresa');
const colunasGrid = require('../../../utils/colunas_grid');
const { compilar } = require('../../../utils/filtro_avancado');
const produtoFiltros = require('../../../controllers/compra/produto_filtros');
const cat = require('./catalogo');

/*
 * Leituras da Alteração dinâmica de produtos. As consultas rodam na conexão do banco publico (o filtro avançado da
 * tela Produtos usa as tabelas sem prefixo); as do banco principal levam o nome completo.
 */

const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

/* ------------------------------------------------------------------ estrutura do banco da empresa */

const COLUNAS_OPCIONAIS = ['ID_MODELO', 'COMPRA_AUTOMATICA', 'FORNECEDOR_COMPRA_AUTOMATICA_ID', 'DESCRICAO_ANTERIOR', 'INTEGRAR_WAPSTORE', 'WAPSTORE_ID', 'INTEGRAR_CORPEM', 'VIRTUEMART_ID', 'DESTACAR'];
const TABELAS_PUBLICO = ['modelo_produto', 'produto_precode_filial', 'produto_precode_ids', 'produto_cd_precode_ids', 'centro_distribuicao', 'grades', 'itens_grade', 'caracteristicas_grade', 'itens_carac', 'carac_grade',
	'produto_magento_filial', 'grade_magento_filial', 'produto_integracommerce_filial', 'produto_anymarket_filial', 'produto_traycorp_filial', 'produto_tray_filial', 'produto_webcontinental_filial',
	'produto_plug4market_anuncio', 'padronizado_plug4market_anuncio', 'ite_padr', 'cad_padr'];
const TABELAS_PRINCIPAL = ['pendencias_integracao', 'empresas_setores_precode', 'integracao_wapstore', 'integracao_corpem', 'integracao_integracommerce', 'integracao_anymarket', 'integracao_traycorp',
	'integracao_tray', 'integracao_webcontinental', 'integracao_plug4market'];
const COLUNAS_EMPRESAS = ['INTEGRACAO_PRECODE', 'INTEGRAR_PRODUTO_PRECODE', 'INTEGRAR_ESTOQUE_PRECODE', 'INTEGRAR_ESTOQUE_PRECODE_V3', 'INTEGRAR_TIPO_ESTOQUE_PRECODE', 'INTEGRACAO_MAGENTO_ATIVA', 'INTEGRACAO_VIRTUEMART_ATIVA'];

const cacheEstrutura = new Map();

/**
 * Colunas e tabelas opcionais (bases antigas não têm todas): { cad_prod: { ID_MODELO: true }, publico: Set, principal: Set,
 * empresas: { INTEGRACAO_PRECODE: true } }. Guardado por empresa.
 */
async function estrutura() {
	const chave = bancoEmpresa.chave();
	if (cacheEstrutura.has(chave)) return cacheEstrutura.get(chave);
	// Nome do banco sem crase (cat.PUB() vem com crase, para o SQL)
	const [pub, pri] = [`${bancoEmpresa.prefixo()}_publico`, `${bancoEmpresa.prefixo()}_principal`];
	const [colunasProd, colunasEmp, tabelas, colunasEstrutura] = await Promise.all([
		consultar('SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pub AND TABLE_NAME = \'cad_prod\' AND COLUMN_NAME IN (:cols)', { pub, cols: COLUNAS_OPCIONAIS }),
		consultar('SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = \'empresas\' AND COLUMN_NAME IN (:cols)', { pri, cols: COLUNAS_EMPRESAS }),
		consultar('SELECT TABLE_SCHEMA s, TABLE_NAME t FROM information_schema.TABLES WHERE (TABLE_SCHEMA = :pub AND TABLE_NAME IN (:tp)) OR (TABLE_SCHEMA = :pri AND TABLE_NAME IN (:tq))',
			{ pub, pri, tp: TABELAS_PUBLICO, tq: TABELAS_PRINCIPAL }),
		consultar("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pub AND TABLE_NAME = 'com_prod' AND COLUMN_NAME IN ('PERDA', 'ORIGEM', 'SINCRONIZADO')", { pub }),
	]);
	const e = {
		cad_prod: Object.fromEntries(colunasProd.map((l) => [String(l.c).toUpperCase(), true])),
		empresas: Object.fromEntries(colunasEmp.map((l) => [String(l.c).toUpperCase(), true])),
		publico: new Set(tabelas.filter((l) => l.s === pub).map((l) => String(l.t).toLowerCase())),
		principal: new Set(tabelas.filter((l) => l.s === pri).map((l) => String(l.t).toLowerCase())),
		com_prod: Object.fromEntries(colunasEstrutura.map((l) => [String(l.c).toUpperCase(), true])),
	};
	e.cad_prod.ID_MODELO = e.cad_prod.ID_MODELO && e.publico.has('modelo_produto');
	e.cad_prod.COMPRA_AUTOMATICA = e.cad_prod.COMPRA_AUTOMATICA && e.cad_prod.FORNECEDOR_COMPRA_AUTOMATICA_ID;
	e.precode = !!e.empresas.INTEGRACAO_PRECODE && ['produto_precode_filial', 'produto_precode_ids', 'produto_cd_precode_ids'].every((t) => e.publico.has(t));
	e.grade = ['grades', 'itens_grade', 'caracteristicas_grade', 'itens_carac', 'carac_grade'].every((t) => e.publico.has(t));
	cacheEstrutura.set(chave, e);
	return e;
}

/* ------------------------------------------------------------------ filtros e listagem */

const like = (t) => `%${String(t).replace(/[\\%_]/g, (c) => '\\' + c)}%`;

/**
 * Condição dos filtros da barra + avançado (o mesmo catálogo da tela Produtos). Filtros: texto, grupo, subgrupo
 * ("grupo:subgrupo" ou só o código, com o grupo), marca, categoria, modelo, ativo, tipo, grade ('' todas, S com grade,
 * N sem grade, número = aquela grade), avancado. Lança ErroFiltro com o avançado inválido.
 */
async function condicaoFiltros(req, f = {}) {
	const where = [];
	const repl = {};
	const busca = String(f.texto || '').trim();
	const exato = /^(\d+)\s*[^a-zA-Z0-9\s]$/.exec(busca);
	if (exato) {
		where.push('p.CODIGO = :codigo_exato');
		repl.codigo_exato = Number(helper.verificarDecodificarPk(exato[1]));
	} else if (busca) {
		busca.replace(/"/g, '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
			repl[`t${i}`] = like(palavra);
			const porCodigo = /^\d+$/.test(palavra) ? ` OR p.CODIGO = :c${i}` : '';
			if (porCodigo) repl[`c${i}`] = Number(helper.verificarDecodificarPk(palavra));
			where.push(`(p.DESCRICAO LIKE :t${i} OR p.DESCR_REDUZ LIKE :t${i} OR p.NUM_FABRICANTE LIKE :t${i} OR p.NUM_ORIGINAL LIKE :t${i} OR p.OUTRO_COD LIKE :t${i}${porCodigo})`);
		});
	}
	const inteiro = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : Number(v));
	for (const [campo, coluna] of [['grupo', 'GRUPO'], ['marca', 'MARCA'], ['categoria', 'CATEGORIA'], ['tipo', 'TIPO']]) {
		const v = inteiro(f[campo]);
		if (v !== null && Number.isInteger(v)) { where.push(`p.${coluna} = :f_${campo}`); repl[`f_${campo}`] = v; }
	}
	if (f.subgrupo !== undefined && String(f.subgrupo).trim() !== '') {
		const [g, s] = String(f.subgrupo).includes(':') ? String(f.subgrupo).split(':') : [null, f.subgrupo];
		if (g !== null) { where.push('p.GRUPO = :f_sg_grupo'); repl.f_sg_grupo = Number(g) || 0; }
		where.push('p.SUBGRUPO = :f_subgrupo');
		repl.f_subgrupo = Number(s) || 0;
	}
	const e = await estrutura();
	const modelo = inteiro(f.modelo);
	if (modelo !== null && e.cad_prod.ID_MODELO) { where.push('p.ID_MODELO = :f_modelo'); repl.f_modelo = modelo; }
	if (['S', 'N'].includes(f.ativo)) { where.push('p.ATIVO = :f_ativo'); repl.f_ativo = f.ativo; }
	if (f.grade === 'S') where.push('p.GRADE <> 0');
	else if (f.grade === 'N') where.push('p.GRADE = 0');
	else if (/^\d+$/.test(String(f.grade || ''))) { where.push('p.GRADE = :f_grade'); repl.f_grade = Number(f.grade); }
	if (f.avancado) {
		const compilado = compilar(f.avancado, await produtoFiltros.camposCompletos(), { permitido: await produtoFiltros.permissaoDosCampos(req) });
		if (compilado.sql) { where.push(`(${compilado.sql})`); Object.assign(repl, compilado.repl); }
	}
	where.push('p.CODIGO > 0');
	return { where: where.join(' AND '), repl };
}

const FROM_LISTA = `FROM cad_prod p
	LEFT JOIN cad_pgru g ON g.CODIGO = p.GRUPO AND p.GRUPO <> 0
	LEFT JOIN cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA <> 0`;

/** Listagem do passo 1: { total, data }. q: filtros + offset, limit, ordem, colunas, somente_total. */
async function listar(req, q) {
	const cond = await condicaoFiltros(req, q);
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM cad_prod p WHERE ${cond.where}`, cond.repl);
	if (q.somente_total === '1') return { total: Number(total) };
	const catalogo = cat.colunas((await estrutura()).cad_prod);
	const escolhidas = colunasGrid.colunasValidas(catalogo, q.colunas || colunasGrid.colunasPadrao(catalogo));
	let ordem = 'TRIM(p.DESCRICAO) ASC, p.CODIGO';
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const expr = pedida && (cat.ORDENS[pedida.campo] || colunasGrid.ordemDa(catalogo, escolhidas, pedida.campo));
		if (expr) ordem = `${expr} ${String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, p.CODIGO`;
	} catch (e) { /* ordem inválida: a padrão */ }
	const limit = Number(q.limit) === -1 ? 100000 : Math.min(Math.max(Number(q.limit) || 25, 1), 1000);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const data = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, TRIM(p.DESCR_REDUZ) descr_reduz, p.ATIVO ativo, p.GRADE grade_id,
			TRIM(g.NOME) grupo_nome, ${cat.SUBGRUPO_NOME} subgrupo_nome, TRIM(m.DESCRICAO) marca_nome${colunasGrid.selectExtra(catalogo, escolhidas)}
		${FROM_LISTA} WHERE ${cond.where} ORDER BY ${ordem} LIMIT ${offset}, ${limit}`, cond.repl);
	return { total: Number(total), data };
}

/** Códigos dos produtos dos filtros (até `maximo`). */
async function codigosDosFiltros(req, filtros, maximo) {
	const cond = await condicaoFiltros(req, filtros);
	const linhas = await consultar(`SELECT p.CODIGO codigo FROM cad_prod p WHERE ${cond.where} ORDER BY p.CODIGO LIMIT ${maximo}`, cond.repl);
	return linhas.map((l) => Number(l.codigo));
}

/* ------------------------------------------------------------------ produtos da seleção */

/** Estado atual dos produtos (com trava das linhas dentro da transação). */
async function lerProdutos(codigos, transaction) {
	if (!codigos.length) return [];
	const e = await estrutura();
	const c = e.cad_prod;
	return consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, TRIM(p.DESCR_REDUZ) descr_reduz, TRIM(p.NUM_ORIGINAL) num_original,
			p.GRUPO grupo, TRIM(g.NOME) grupo_nome, TRIM(g.NOME_REDUZIDO) grupo_reduzido,
			p.SUBGRUPO subgrupo, (SELECT TRIM(s.DESCRICAO) FROM subgrupos s WHERE s.COD_GRUPO = p.GRUPO AND s.CODIGO = p.SUBGRUPO AND p.SUBGRUPO <> 0 LIMIT 1) subgrupo_nome,
			p.MARCA marca, TRIM(m.DESCRICAO) marca_nome, p.CATEGORIA categoria, ${cat.CATEGORIA_NOME} categoria_nome,
			${c.ID_MODELO ? `p.ID_MODELO modelo, ${cat.MODELO_NOME} modelo_nome` : '0 modelo, NULL modelo_nome'},
			p.CLASS_FISCAL class_fiscal, ${cat.NCM} class_fiscal_nome, NULLIF(NULLIF(TRIM(p.CEST), ''), '0') cest,
			IF(p.ATIVO = 'N', 'N', 'S') ativo, p.GRADE grade, p.DATA_CADASTRO data_cadastro,
			${c.COMPRA_AUTOMATICA ? `IF(p.COMPRA_AUTOMATICA = 'S', 'S', 'N') compra_automatica, p.FORNECEDOR_COMPRA_AUTOMATICA_ID fornecedor_compra_automatica,
				${cat.FORNECEDOR_NOME('p.FORNECEDOR_COMPRA_AUTOMATICA_ID')} fornecedor_compra_automatica_nome` : "'N' compra_automatica, 0 fornecedor_compra_automatica, NULL fornecedor_compra_automatica_nome"}
		FROM cad_prod p
		LEFT JOIN cad_pgru g ON g.CODIGO = p.GRUPO AND p.GRUPO <> 0
		LEFT JOIN cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA <> 0
		WHERE p.CODIGO IN (:codigos) ORDER BY TRIM(p.DESCRICAO), p.CODIGO${transaction ? ' FOR UPDATE' : ''}`, { codigos }, transaction);
}

/* ------------------------------------------------------------------ opções da tela */

const NOME_EMPRESA = "COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL))";

/** Filiais com a Precode ativa (com as opções de estoque de cada uma). */
async function empresasPrecode(transaction) {
	const e = await estrutura();
	if (!e.precode) return [];
	const col = (c) => (e.empresas[c] ? `e.${c}` : 'NULL');
	const linhas = await consultar(`SELECT e.FILIAL filial, ${NOME_EMPRESA} nome, ${col('INTEGRAR_ESTOQUE_PRECODE_V3')} v3, ${col('INTEGRAR_TIPO_ESTOQUE_PRECODE')} tipo_estoque
		FROM ${cat.PRI()}.empresas e WHERE e.INTEGRACAO_PRECODE = 'ATIVO' ORDER BY e.FILIAL`, {}, transaction);
	return linhas.map((l) => ({ filial: Number(l.filial), nome: l.nome || `Filial ${l.filial}`, prazo_adicional: l.v3 === 'S' || l.tipo_estoque === 'S', tipo_estoque: l.tipo_estoque === 'S' }));
}

/** Filiais com o Xkey Marketplace (Plug4Market) ativo. */
async function empresasPlug4(transaction) {
	const e = await estrutura();
	if (!e.principal.has('integracao_plug4market')) return [];
	const linhas = await consultar(`SELECT i.EMPRESA_ID filial, ${NOME_EMPRESA} nome FROM ${cat.PRI()}.integracao_plug4market i
		LEFT JOIN ${cat.PRI()}.empresas e ON e.FILIAL = i.EMPRESA_ID WHERE i.ATIVO = 'S' ORDER BY i.EMPRESA_ID`, {}, transaction);
	return linhas.map((l) => ({ filial: Number(l.filial), nome: l.nome || `Filial ${l.filial}` }));
}

/** Opções da tela: o que existe no banco da empresa, filiais das integrações, centros de distribuição e características. */
async function opcoes() {
	const e = await estrutura();
	const [precode, plug4, centros, caracteristicas, grades] = await Promise.all([
		empresasPrecode(),
		empresasPlug4(),
		e.publico.has('centro_distribuicao') ? consultar("SELECT ID id, TRIM(DESCRICAO) descricao FROM centro_distribuicao WHERE ATIVO = 'S' ORDER BY ID").catch(() => []) : [],
		e.grade ? consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM carac_grade ORDER BY DESCRICAO') : [],
		e.grade ? consultar('SELECT g.CODIGO codigo, TRIM(g.DESCRICAO) descricao FROM grades g WHERE EXISTS (SELECT 1 FROM cad_prod p WHERE p.GRADE = g.CODIGO) ORDER BY g.DESCRICAO') : [],
	]);
	return {
		campos: { modelo: !!e.cad_prod.ID_MODELO, compra_automatica: !!e.cad_prod.COMPRA_AUTOMATICA, descricao: e.grade, precode: e.precode && precode.length > 0 },
		precode: { empresas: precode, centros: centros.map((c) => ({ id: Number(c.id), descricao: c.descricao })) },
		plug4market: { empresas: plug4 },
		caracteristicas: caracteristicas.map((c) => ({ codigo: Number(c.codigo), descricao: c.descricao })),
		grades: grades.map((g) => ({ codigo: Number(g.codigo), descricao: g.descricao })),
	};
}

module.exports = { consultar, estrutura, condicaoFiltros, listar, codigosDosFiltros, lerProdutos, empresasPrecode, empresasPlug4, opcoes };
