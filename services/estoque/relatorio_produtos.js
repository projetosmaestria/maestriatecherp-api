const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidades = require('./unidades');

/*
 * RELATÓRIO DE PRODUTOS (desktop _Shared/RelProdutos.pas, TRel_Produtos, permissão 009.05).
 *
 * Mesma consulta do desktop: o cadastro do produto (publico.cad_prod) com a unidade base, grupo, subgrupo, marca,
 * categoria, classificação fiscal e último fornecedor, e o estoque atual somado nos setores que compõem o estoque
 * atual. Diferenças de propósito (docs/relatorio_produtos/01_levantamento.md):
 *   - estoque e locais por subconsulta sobre os setores liberados ao usuário (o desktop somava todos os setores
 *     EST_ATUAL = 'X', de todas as empresas) e saldo pela unidade base (unidades.sql.saldoBase);
 *   - paginação no banco e subtotais por agrupamento numa consulta agregada;
 *   - composição, serviços, associados, clientes e fornecedores da página numa consulta por seção (o desktop fazia
 *     uma consulta por produto e, para fornecedores, uma tabela temporária por produto);
 *   - clientes e fornecedores sem os índices TIPO e CANCELADA de mvto_produtos (o MySQL cruzava os dois e lia a tabela
 *     quase toda: 57 s para 200 produtos numa base de 1,6 milhão de movimentos), em lotes de produtos e com período
 *     obrigatório de até 2 anos (controller);
 *   - fornecedores: valor e data da ÚLTIMA compra de cada fornecedor (o desktop pegava uma linha qualquer do GROUP BY).
 *
 * Só leitura. `setores` sempre vem já restrito aos liberados ao usuário (controller).
 */

const PRINCIPAL = bancoEmpresa.banco('principal');
const PUBLICO = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => unidades.arredondar(v, casas);
/** Unidade de fator 1 na quantidade e no valor (a unidade base do desktop). */
const FATOR_UM = (a) => `(ABS(IFNULL(NULLIF(${a}.FATOR_QTDE, 0), 1) - 1) < 0.0000001 AND ABS(IFNULL(NULLIF(${a}.FATOR_VAL, 0), 1) - 1) < 0.0000001)`;

// cmbAtivos ((TODAS), ATIVO, INATIVO); o padrão do desktop é ATIVO
const SITUACOES = { ativos: 'Ativos', inativos: 'Inativos', todos: 'Todos' };
// cmbIndexados, cmbSite, cmbFotos e cmbObservacoes ((TODOS), SIM, NÃO)
const SIM_NAO = { todos: 'Todos', sim: 'Sim', nao: 'Não' };
// rgFiltroData
const DATAS = { cadastro: 'Data de cadastro', recadastro: 'Data de recadastro' };
// ComboBox5 (ordem) e cmbAgrupar
const ORDENS = {
	codigo: { nome: 'Código', sql: 'P.CODIGO' },
	barras: { nome: 'Cód. de barras / Núm. do fabricante', sql: 'P.NUM_FABRICANTE, P.CODIGO' },
	referencia: { nome: 'Referência / Núm. original', sql: 'P.NUM_ORIGINAL, P.CODIGO' },
	descricao: { nome: 'Descrição', sql: 'P.DESCRICAO, P.CODIGO' },
	local: { nome: 'Local do produto', sql: 'local_ordem IS NULL, local_ordem, P.DESCRICAO, P.CODIGO' },
};
const AGRUPAMENTOS = {
	nenhum: { nome: 'Não agrupar' },
	grupo: { nome: 'Grupo', chave: 'P.GRUPO', nome_sql: 'TRIM(G.NOME)', vazio: 'Sem grupo' },
	marca: { nome: 'Marca', chave: 'P.MARCA', nome_sql: 'TRIM(MA.DESCRICAO)', vazio: 'Sem marca' },
	classificacao: { nome: 'Classificação fiscal', chave: 'P.CLASS_FISCAL', nome_sql: "TRIM(CONCAT(IFNULL(CL.NCM, ''), ' - ', IFNULL(CL.DESCRICAO, '')))", vazio: 'Sem classificação fiscal' },
	categoria: { nome: 'Categoria', chave: 'P.CATEGORIA', nome_sql: 'TRIM(CAT.DESCRICAO)', vazio: 'Sem categoria' },
};

/*
 * Canais de integração (cmbCanalIntegracao): produto integrado = tem registro na tabela de ids do canal (ou o id na
 * coluna). "MKX" do desktop não entra: é o mesmo que o filtro "No site" (DESTACAR = 'S').
 */
const CANAIS = {
	magento: { nome: 'Magento', tabela: 'produto_magento_ids' },
	magento2: { nome: 'Magento 2', tabela: 'produto_magento2_ids' },
	tray: { nome: 'Tray', tabela: 'produto_tray_ids' },
	traycorp: { nome: 'TrayCorp', tabela: 'produto_traycorp_ids' },
	sisecommerce: { nome: 'SISeCommerce', tabela: 'produto_sisecommerce_ids' },
	precode: { nome: 'Precode', tabela: 'produto_precode_ids' },
	lojaintegrada: { nome: 'Loja Integrada', tabela: 'produto_lojaintegrada_ids' },
	integracommerce: { nome: 'Integra Commerce', tabela: 'produto_integracommerce_ids' },
	commerceplus: { nome: 'Commerceplus', tabela: 'produto_commerceplus_ids' },
	anymarket: { nome: 'AnyMarket', tabela: 'produto_anymarket_ids' },
	xkey_marketplace: { nome: 'MaestriaTech Marketplace', tabela: 'produto_plug4market_anuncio' },
	mercos: { nome: 'Mercos', coluna: { tabela: 'unid_prod', nome: 'MERCOS_ID' } },
	wapstore: { nome: 'Wapstore', coluna: { tabela: 'cad_prod', nome: 'WAPSTORE_ID' } },
};

/** Condição SQL de "integrado com o canal" (sem o NOT). */
function condicaoCanal(chave) {
	const c = CANAIS[chave];
	if (!c) return '';
	if (c.tabela) return `EXISTS (SELECT 1 FROM ${PUBLICO}.${c.tabela} X WHERE X.PRODUTO_ID = P.CODIGO)`;
	if (c.coluna.tabela === 'unid_prod') return `EXISTS (SELECT 1 FROM ${PUBLICO}.unid_prod UM WHERE UM.PRODUTO = P.CODIGO AND UM.${c.coluna.nome} > 0 AND ${FATOR_UM('UM')})`;
	return `IFNULL(P.${c.coluna.nome}, 0) > 0`;
}

/** Canais que existem na base e têm algum produto ligado (o desktop mostrava os de integração ativa no login). */
async function canaisDisponiveis() {
	const tabelas = Object.values(CANAIS).filter((c) => c.tabela).map((c) => c.tabela);
	const existentes = await consultar(`SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN (:tabelas)`,
		{ banco: PUBLICO, tabelas }).catch(() => []);
	const colunas = await consultar(`SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco
		AND ((TABLE_NAME = 'unid_prod' AND COLUMN_NAME = 'MERCOS_ID') OR (TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'WAPSTORE_ID'))`, { banco: PUBLICO }).catch(() => []);
	const temTabela = new Set(existentes.map((l) => String(l.t).toLowerCase()));
	const temColuna = new Set(colunas.map((l) => `${String(l.t).toLowerCase()}.${String(l.c).toUpperCase()}`));
	const candidatos = Object.entries(CANAIS).filter(([, c]) => (c.tabela ? temTabela.has(c.tabela) : temColuna.has(`${c.coluna.tabela}.${c.coluna.nome}`)));
	const usados = await Promise.all(candidatos.map(async ([chave, c]) => {
		const sql = c.tabela
			? `SELECT 1 FROM ${PUBLICO}.${c.tabela} LIMIT 1`
			: `SELECT 1 FROM ${PUBLICO}.${c.coluna.tabela} WHERE ${c.coluna.nome} > 0 LIMIT 1`;
		const [linha] = await consultar(sql).catch(() => []);
		return linha ? { valor: chave, texto: c.nome } : null;
	}));
	return usados.filter(Boolean);
}

/* ---------------------------------------------------------------- condições */

const escaparLike = (t) => t.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * WHERE da lista, da contagem e dos subtotais. `f` = filtros já validados; `setores` = códigos dos setores de onde
 * vêm estoque e locais (nunca vazio); `hoje` = data (aaaa-mm-dd) para a validade da promoção.
 */
function montarCondicoes(f, setores, hoje) {
	const partes = ['P.CODIGO > 0'];
	const params = { setores };
	const lista = (chave, coluna) => {
		if (!f[chave] || !f[chave].length) return;
		partes.push(`${coluna} IN (:${chave})`);
		params[chave] = f[chave];
	};
	if (f.codigo_de) { partes.push('P.CODIGO >= :codigo_de'); params.codigo_de = f.codigo_de; }
	if (f.codigo_ate) { partes.push('P.CODIGO <= :codigo_ate'); params.codigo_ate = f.codigo_ate; }
	lista('grupo', 'P.GRUPO');
	lista('marca', 'P.MARCA');
	lista('categoria', 'P.CATEGORIA');
	lista('fornecedor', 'P.ULT_FORNECEDOR');
	lista('tipos', 'P.TIPO');
	if (f.subgrupo && f.subgrupo.length) {
		const ors = f.subgrupo.map((gs, i) => {
			const [g, s] = gs.split(':').map(Number);
			params[`sg_g${i}`] = g;
			params[`sg_s${i}`] = s;
			return `(P.GRUPO = :sg_g${i} AND P.SUBGRUPO = :sg_s${i})`;
		});
		partes.push(`(${ors.join(' OR ')})`);
	}
	if (f.ncm) { partes.push('CL.NCM LIKE :ncm'); params.ncm = `${escaparLike(f.ncm)}%`; }
	if (f.situacao === 'ativos') partes.push("P.ATIVO = 'S'");
	if (f.situacao === 'inativos') partes.push("IFNULL(P.ATIVO, '') <> 'S'");
	const simNao = (chave, sim, nao) => {
		if (f[chave] === 'sim') partes.push(sim);
		if (f[chave] === 'nao') partes.push(nao);
	};
	simNao('indexado', "P.INDEXADO = 'S'", "IFNULL(P.INDEXADO, '') <> 'S'");
	simNao('site', "P.DESTACAR = 'S'", "IFNULL(P.DESTACAR, '') <> 'S'");
	simNao('observacoes', "IFNULL(P.OBSERVACOES1, '') <> ''", "IFNULL(P.OBSERVACOES1, '') = ''");
	const temFoto = `EXISTS (SELECT 1 FROM ${PUBLICO}.fotos_prod F WHERE F.PRODUTO = P.CODIGO AND F.SEQ = 1 AND F.FOTO IS NOT NULL)`;
	simNao('fotos', temFoto, `NOT ${temFoto}`);
	const coluna = f.data === 'recadastro' ? 'P.DATA_RECAD' : 'P.DATA_CADASTRO';
	if (f.data_de) { partes.push(`${coluna} >= :data_de`); params.data_de = f.data_de; }
	if (f.data_ate) { partes.push(`${coluna} <= :data_ate`); params.data_ate = f.data_ate; }
	if (f.lancamento) {
		partes.push("P.DATA_LANCAMENTO > '1899-12-30'");
		if (f.lancamento_de) { partes.push('P.DATA_LANCAMENTO >= :lancamento_de'); params.lancamento_de = f.lancamento_de; }
		if (f.lancamento_ate) { partes.push('P.DATA_LANCAMENTO <= :lancamento_ate'); params.lancamento_ate = f.lancamento_ate; }
	}
	if (f.promocao) {
		partes.push(`EXISTS (SELECT 1 FROM ${PUBLICO}.prod_tabprecos PT WHERE PT.TABELA = :tabela AND PT.PRODUTO = P.CODIGO AND PT.LIG_PROD_REFERENCIA = 0
			AND PT.PROMOCAO > 0 AND (PT.VALID_PROM IS NULL OR PT.VALID_PROM <= '1899-12-30' OR PT.VALID_PROM >= :hoje))`);
		params.tabela = f.tabela;
		params.hoje = hoje;
	}
	// Setor escolhido ou local: só os produtos com registro nesses setores (como o WHERE PS.SETOR / PS.LOCAL_PRODUTO do desktop)
	if (f.setores.length || f.local) {
		partes.push(`EXISTS (SELECT 1 FROM ${PRINCIPAL}.prod_setor PSF WHERE PSF.PRODUTO = P.CODIGO AND PSF.SETOR IN (:setores)${f.local ? ' AND TRIM(PSF.LOCAL_PRODUTO) = :local' : ''})`);
		if (f.local) params.local = f.local;
	}
	if (f.canal && CANAIS[f.canal]) partes.push(f.nao_integrados ? `NOT ${condicaoCanal(f.canal)}` : condicaoCanal(f.canal));
	if (f.texto) {
		const codigo = /^\d{1,10}$/.test(f.texto);
		partes.push(`(P.DESCRICAO LIKE :texto OR P.NUM_ORIGINAL LIKE :texto OR P.OUTRO_COD LIKE :texto OR P.NUM_FABRICANTE LIKE :texto${codigo ? ' OR P.CODIGO = :textoCodigo' : ''})`);
		params.texto = `%${escaparLike(f.texto)}%`;
		if (codigo) params.textoCodigo = Number(f.texto);
	}
	return { where: partes.join(' AND '), params };
}

/* ---------------------------------------------------------------- consulta principal */

// SQL montado só na consulta (o nome do banco depende da empresa da requisição)
// Unidade base: a de fator 1 (FATOR_QTDE e FATOR_VAL, como o desktop); sem ela, a primeira cadastrada
const SIGLA_BASE = () => `(SELECT TRIM(UB.SIGLA) FROM ${PUBLICO}.unid_prod UB WHERE UB.PRODUTO = P.CODIGO
	ORDER BY ${FATOR_UM('UB')} DESC, UB.ITEM, UB.CODIGO LIMIT 1)`;

const from = () => `FROM ${PUBLICO}.cad_prod P
	LEFT JOIN ${PUBLICO}.class_fiscal CL ON CL.CODIGO = P.CLASS_FISCAL
	LEFT JOIN ${PUBLICO}.cad_forn CF ON CF.CODIGO = P.ULT_FORNECEDOR
	LEFT JOIN ${PUBLICO}.subgrupos SG ON SG.CODIGO = P.SUBGRUPO AND SG.COD_GRUPO = P.GRUPO
	LEFT JOIN ${PUBLICO}.cad_pgru G ON G.CODIGO = P.GRUPO
	LEFT JOIN ${PUBLICO}.cad_pmar MA ON MA.CODIGO = P.MARCA
	LEFT JOIN ${PUBLICO}.cad_categ CAT ON CAT.CODIGO = P.CATEGORIA`;

const SALDO = () => `(SELECT SUM(${unidades.sql.saldoBase('PS', 'UPS')}) FROM ${PRINCIPAL}.prod_setor PS
	LEFT JOIN ${PUBLICO}.unid_prod UPS ON UPS.CODIGO = PS.ID_UNID_PROD WHERE PS.PRODUTO = P.CODIGO AND PS.SETOR IN (:setores))`;
const LOCAIS = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(PS.LOCAL_PRODUTO) ORDER BY TRIM(PS.LOCAL_PRODUTO) SEPARATOR ', ') FROM ${PRINCIPAL}.prod_setor PS
	WHERE PS.PRODUTO = P.CODIGO AND PS.SETOR IN (:setores) AND TRIM(IFNULL(PS.LOCAL_PRODUTO, '')) <> '')`;

/** ORDER BY: agrupamento (nome do grupo) e depois a ordem escolhida. */
function ordenacao(f) {
	const g = AGRUPAMENTOS[f.agrupar];
	const grupo = g && g.chave ? `${g.nome_sql} IS NULL, ${g.nome_sql}, ${g.chave}, ` : '';
	return `${grupo}${(ORDENS[f.ordem] || ORDENS.descricao).sql}`;
}

/**
 * Produtos da página (limit <= 0: todos, para exportar). Custos (custo médio e último custo) só com `custos`;
 * custo médio de produto indexado × índice (parâmetros do sistema; 0 vale 1), como o desktop.
 */
async function listar(f, setores, { offset = 0, limit = 50, custos = false, indice = 1, hoje } = {}) {
	const { where, params } = montarCondicoes(f, setores, hoje);
	const g = AGRUPAMENTOS[f.agrupar];
	const grupo = g && g.chave ? `, ${g.chave} grupo_chave, ${g.nome_sql} grupo_nome` : '';
	const valores = custos ? ', P.CUSTO_MEDIO custo_medio, P.ULT_CUSTO ult_custo' : '';
	const pagina = limit > 0 ? 'LIMIT :limit OFFSET :offset' : '';
	const ordemLocal = f.ordem === 'local'
		? `, (SELECT MIN(TRIM(PS.LOCAL_PRODUTO)) FROM ${PRINCIPAL}.prod_setor PS WHERE PS.PRODUTO = P.CODIGO AND PS.SETOR IN (:setores) AND TRIM(IFNULL(PS.LOCAL_PRODUTO, '')) <> '') local_ordem`
		: '';
	const linhas = await consultar(`SELECT P.CODIGO codigo, TRIM(P.NUM_FABRICANTE) barras, TRIM(P.NUM_ORIGINAL) id1, TRIM(P.OUTRO_COD) id2,
			TRIM(P.DESCRICAO) descricao, TRIM(P.DESCR_REDUZ) descricao_reduzida, P.INDEXADO indexado, ${LOCAIS()} local,
			COALESCE(NULLIF(${SIGLA_BASE()}, ''), 'UND') unidade, ${SALDO()} estoque, P.ULT_FORNECEDOR ult_fornecedor,
			TRIM(CF.RAZAO_SOCIAL) ult_fornecedor_nome, P.ULT_COMPRA ult_compra, P.GRUPO grupo, TRIM(G.NOME) grupo_nome_cad,
			P.SUBGRUPO subgrupo, TRIM(SG.DESCRICAO) subgrupo_nome, P.GARANTIA garantia, P.PESO peso, P.CONTR_LOTE_SERIE lote_serie,
			TRIM(P.NIVEL) curva, P.ATIVO ativo, P.CLASS_FISCAL class_fiscal, TRIM(CL.NCM) ncm, TRIM(CL.EX) ex, TRIM(CL.DESCRICAO) class_fiscal_descricao,
			P.ESTOQUE_MIN estoque_min, P.MARCA marca, TRIM(MA.DESCRICAO) marca_nome, TRIM(CONVERT(P.APLICACAO USING latin1)) aplicacao,
			P.CATEGORIA categoria, TRIM(CAT.DESCRICAO) categoria_nome${valores}${grupo}${ordemLocal}
		${from()}
		WHERE ${where}
		ORDER BY ${ordenacao(f)} ${pagina}`, { ...params, limit, offset });
	return linhas.map((l) => montarLinha(l, { custos, indice }));
}

const texto = (v) => (v === null || v === undefined ? '' : String(v));
/** Telefone só com a máscara vazia ("(  )     -") vale vazio. */
const telefone = (v) => (/\d/.test(texto(v)) ? texto(v).trim() : '');
const data = (v) => {
	if (!v) return null;
	const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
	return s > '1899-12-30' && s !== '0000-00-00' ? s : null;
};

/** Linha da resposta com os 26 campos do desktop (chaves de CAMPOS no controller). */
function montarLinha(l, { custos = false, indice = 1 } = {}) {
	const indexado = l.indexado === 'S';
	const linha = {
		codigo: numero(l.codigo), barras: texto(l.barras), id1: texto(l.id1), id2: texto(l.id2), descricao: texto(l.descricao),
		descricao_reduzida: texto(l.descricao_reduzida), indexado, local: texto(l.local), unidade: texto(l.unidade) || 'UND',
		estoque: arred(l.estoque), ult_fornecedor: numero(l.ult_fornecedor), ult_fornecedor_nome: texto(l.ult_fornecedor_nome),
		ult_compra: data(l.ult_compra), grupo: numero(l.grupo), grupo_nome: texto(l.grupo_nome_cad), subgrupo: numero(l.subgrupo),
		subgrupo_nome: texto(l.subgrupo_nome), garantia: numero(l.garantia), peso: arred(l.peso, 4), lote_serie: l.lote_serie === 'S',
		curva: texto(l.curva), ativo: l.ativo === 'S', class_fiscal: numero(l.class_fiscal), ncm: texto(l.ncm), ex: texto(l.ex),
		class_fiscal_descricao: texto(l.class_fiscal_descricao), estoque_min: arred(l.estoque_min), marca: numero(l.marca),
		marca_nome: texto(l.marca_nome), aplicacao: texto(l.aplicacao), categoria: numero(l.categoria), categoria_nome: texto(l.categoria_nome),
	};
	if (custos) {
		linha.custo_medio = arred(numero(l.custo_medio) * (indexado ? (numero(indice) || 1) : 1), 4);
		linha.ult_custo = arred(l.ult_custo, 4);
	}
	if (l.grupo_chave !== undefined) linha.agrupamento = { chave: numero(l.grupo_chave), nome: texto(l.grupo_nome) };
	return linha;
}

/** Total de produtos do filtro e, com agrupamento, a quantidade de produtos de cada grupo (na ordem da lista). */
async function contar(f, setores, hoje) {
	const { where, params } = montarCondicoes(f, setores, hoje);
	const g = AGRUPAMENTOS[f.agrupar];
	if (!g || !g.chave) {
		const [l] = await consultar(`SELECT COUNT(*) total ${from()} WHERE ${where}`, params);
		return { total: numero(l && l.total), subtotais: [] };
	}
	const linhas = await consultar(`SELECT ${g.chave} chave, MAX(${g.nome_sql}) nome, COUNT(*) produtos
		${from()} WHERE ${where}
		GROUP BY ${g.chave} ORDER BY MAX(${g.nome_sql}) IS NULL, MAX(${g.nome_sql}), ${g.chave}`, params);
	const subtotais = linhas.map((l) => ({ chave: numero(l.chave), nome: texto(l.nome).trim() || g.vazio, produtos: numero(l.produtos) }));
	return { total: subtotais.reduce((s, x) => s + x.produtos, 0), subtotais };
}

/* ---------------------------------------------------------------- seções por produto */

const agrupar = (linhas, chave = 'produto') => {
	const mapa = new Map();
	for (const l of linhas) {
		const k = numero(l[chave]);
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push(l);
	}
	return mapa;
};

/** Estoque de cada setor (cbxSepararSetor): saldo na unidade base e local, nos setores do relatório. */
async function estoquePorSetor(produtos, setores) {
	if (!produtos.length) return new Map();
	const linhas = await consultar(`SELECT PS.PRODUTO produto, PS.SETOR setor, TRIM(S.NOME) setor_nome, TRIM(PS.LOCAL_PRODUTO) local,
			SUM(${unidades.sql.saldoBase('PS', 'UPS')}) estoque
		FROM ${PRINCIPAL}.prod_setor PS
		LEFT JOIN ${PRINCIPAL}.setores S ON S.CODIGO = PS.SETOR
		LEFT JOIN ${PUBLICO}.unid_prod UPS ON UPS.CODIGO = PS.ID_UNID_PROD
		WHERE PS.PRODUTO IN (:produtos) AND PS.SETOR IN (:setores)
		GROUP BY PS.PRODUTO, PS.SETOR ORDER BY PS.PRODUTO, S.NOME`, { produtos, setores });
	return agrupar(linhas.map((l) => ({
		produto: numero(l.produto), setor: numero(l.setor), setor_nome: texto(l.setor_nome) || `Setor ${l.setor}`, local: texto(l.local), estoque: arred(l.estoque),
	})));
}

/** Composição (cbxExibirComposicao): subprodutos, na unidade base de cada um. */
async function composicao(produtos) {
	const linhas = await consultar(`SELECT C.PRODUTO produto, C.SUBPRODUTO subproduto, TRIM(S.NUM_ORIGINAL) id1, TRIM(S.DESCRICAO) descricao,
			${unidades.sql.siglaBase('C.SUBPRODUTO')} unidade, C.QUANTIDADE quantidade
		FROM ${PUBLICO}.com_prod C LEFT JOIN ${PUBLICO}.cad_prod S ON S.CODIGO = C.SUBPRODUTO
		WHERE C.PRODUTO IN (:produtos) ORDER BY C.PRODUTO, C.SEQ, C.CODIGO`, { produtos });
	return agrupar(linhas.map((l) => ({
		produto: numero(l.produto), codigo: numero(l.subproduto), id1: texto(l.id1), descricao: texto(l.descricao) || `Produto ${l.subproduto}`,
		unidade: texto(l.unidade) || 'UND', quantidade: arred(l.quantidade),
	})));
}

/** Serviços da composição (cbxExibirServico). */
async function servicos(produtos) {
	const linhas = await consultar(`SELECT C.PRODUTO produto, C.SERVICO servico, TRIM(CONVERT(S.APLICACAO USING latin1)) descricao, C.QUANTIDADE quantidade
		FROM ${PUBLICO}.com_serv C LEFT JOIN ${PUBLICO}.cad_serv S ON S.CODIGO = C.SERVICO
		WHERE C.PRODUTO IN (:produtos) ORDER BY C.PRODUTO, C.SEQ, C.CODIGO`, { produtos });
	return agrupar(linhas.map((l) => ({
		produto: numero(l.produto), codigo: numero(l.servico), descricao: texto(l.descricao) || `Serviço ${l.servico}`, quantidade: arred(l.quantidade),
	})));
}

/** Produtos associados (cbxExibirAssociados). */
async function associados(produtos) {
	const linhas = await consultar(`SELECT A.PRODUTO produto, A.PROD_ASSOCIADO associado, TRIM(S.DESCRICAO) descricao, A.QUANTIDADE quantidade
		FROM ${PUBLICO}.assoc_prod A LEFT JOIN ${PUBLICO}.cad_prod S ON S.CODIGO = A.PROD_ASSOCIADO
		WHERE A.PRODUTO IN (:produtos) ORDER BY A.PRODUTO, S.DESCRICAO, A.CODIGO`, { produtos });
	return agrupar(linhas.map((l) => ({
		produto: numero(l.produto), codigo: numero(l.associado), descricao: texto(l.descricao) || `Produto ${l.associado}`, quantidade: arred(l.quantidade),
	})));
}

// Sem os índices TIPO e CANCELADA o MySQL usa o de produto ou o da nota (ver o cabeçalho)
const DICA_MVTO = 'IGNORE INDEX (TIPO, CANCELADA)';
const SEM_INDICE = 1176; // ER_KEY_DOES_NOT_EXITS: base sem um dos índices

/** Consulta de notas com a dica de índices; base sem algum desses índices: a mesma consulta sem a dica. */
async function consultarNotas(sql, params) {
	try {
		return await consultar(sql.replace('/*DICA_MVTO*/', DICA_MVTO), params);
	} catch (erro) {
		const errno = (erro.original || erro.parent || erro).errno;
		if (errno !== SEM_INDICE) throw erro;
		return consultar(sql.replace('/*DICA_MVTO*/', ''), params);
	}
}

/** "aaaa-mm-dd|..." (maior valor = mais recente) → partes. */
const partes = (v) => texto(v).split('|');

/**
 * Clientes que compraram o produto no período (CheckBox7): notas de venda (transação V) não canceladas, de cliente,
 * nas empresas liberadas (`condFilial` sobre NF.FILIAL). Por cliente: quantidade (unidade base), valor unitário médio,
 * total com desconto e a última nota (data, série e número).
 */
async function clientes(produtos, { de, ate, condFilial = '' }) {
	const linhas = await consultarNotas(`SELECT MP.PRODUTO produto, NF.CODIGO_CLI_FOR cliente, MAX(TRIM(CC.NOME)) nome, SUM(MP.QUANTIDADE) quantidade,
			AVG(MP.VALOR_UNITARIO) unitario, SUM(MP.TOTAL - IFNULL(MP.VALOR_DESCONTO, 0)) total,
			MAX(CONCAT(DATE_FORMAT(NF.DATA_EMISSAO, '%Y-%m-%d'), '|', LPAD(NF.CODIGO, 12, '0'), '|', IFNULL(TRIM(S.NOME), ''), '|', IFNULL(NF.NUMERO_NF, 0))) ultima
		FROM ${PRINCIPAL}.mvto_produtos MP /*DICA_MVTO*/
		JOIN ${PRINCIPAL}.cad_nf NF ON NF.CODIGO = MP.CHAVE_MVTO
		JOIN ${PRINCIPAL}.transacoes T ON T.CODIGO = NF.TRANSACAO AND T.FILIAL = NF.FILIAL
		LEFT JOIN ${PRINCIPAL}.series S ON S.CODIGO = NF.SERIE
		LEFT JOIN ${PUBLICO}.cad_clie CC ON CC.CODIGO = NF.CODIGO_CLI_FOR
		WHERE MP.TIPO = 'F' AND MP.CANCELADA = 'N' AND NF.CLI_FOR = 'C' AND T.TIPO = 'V' AND MP.PRODUTO IN (:produtos)
			AND NF.DATA_EMISSAO >= :de AND NF.DATA_EMISSAO <= :ate${condFilial}
		GROUP BY MP.PRODUTO, NF.CODIGO_CLI_FOR
		ORDER BY MP.PRODUTO, ultima DESC`, { produtos, de, ate });
	return agrupar(linhas.map((l) => {
		const [dataNf, , serie, nf] = partes(l.ultima);
		return {
			produto: numero(l.produto), codigo: numero(l.cliente), nome: texto(l.nome) || `Cliente ${l.cliente}`, quantidade: arred(l.quantidade),
			unitario: arred(l.unitario, 4), total: arred(l.total, 2), ultima_venda: data(dataNf), serie: serie || '', nota: numero(nf),
		};
	}));
}

/**
 * Fornecedores que venderam o produto no período (CheckBox8): notas de compra (transação C) não canceladas, de
 * fornecedor, nas empresas liberadas. Por fornecedor: telefone, fax, valor unitário (unidade base) e data da última compra.
 */
async function fornecedores(produtos, { de, ate, condFilial = '' }) {
	const linhas = await consultarNotas(`SELECT MP.PRODUTO produto, CN.CODIGO_CLI_FOR fornecedor, MAX(TRIM(CF.RAZAO_SOCIAL)) nome,
			MAX(TRIM(CF.TELEFONE)) telefone, MAX(TRIM(CF.FAX)) fax, COUNT(DISTINCT CN.CODIGO) compras,
			MAX(CONCAT(DATE_FORMAT(CN.DATA_EMISSAO, '%Y-%m-%d'), '|', LPAD(CN.CODIGO, 12, '0'), '|', MP.VALOR_UNITARIO)) ultima
		FROM ${PRINCIPAL}.mvto_produtos MP /*DICA_MVTO*/
		JOIN ${PRINCIPAL}.cad_nf CN ON CN.CODIGO = MP.CHAVE_MVTO
		JOIN ${PRINCIPAL}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		LEFT JOIN ${PUBLICO}.cad_forn CF ON CF.CODIGO = CN.CODIGO_CLI_FOR
		WHERE MP.TIPO = 'F' AND CN.CANCELADA = 'N' AND CN.CLI_FOR = 'F' AND T.TIPO = 'C' AND MP.PRODUTO IN (:produtos)
			AND CN.DATA_EMISSAO >= :de AND CN.DATA_EMISSAO <= :ate${condFilial}
		GROUP BY MP.PRODUTO, CN.CODIGO_CLI_FOR
		ORDER BY MP.PRODUTO, ultima DESC, nome`, { produtos, de, ate });
	return agrupar(linhas.map((l) => {
		const [dataNf, , unitario] = partes(l.ultima);
		return {
			produto: numero(l.produto), codigo: numero(l.fornecedor), nome: texto(l.nome) || `Fornecedor ${l.fornecedor}`, telefone: telefone(l.telefone),
			fax: telefone(l.fax), compras: numero(l.compras), ultimo_valor: arred(unitario, 4), ultima_compra: data(dataNf),
		};
	}));
}

const LOTE_NOTAS = 100;

/** Lê `ler(lote)` em lotes de produtos, um de cada vez (seções que leem notas), e junta os mapas. */
async function emLotes(produtos, ler) {
	const todos = new Map();
	for (let i = 0; i < produtos.length; i += LOTE_NOTAS) {
		const mapa = await ler(produtos.slice(i, i + LOTE_NOTAS));
		for (const [k, v] of mapa) todos.set(k, v);
	}
	return todos;
}

/**
 * Anexa às linhas as seções pedidas (`exibir`: setores, composicao, servicos, associados, clientes, fornecedores).
 * Uma consulta por seção para todas as linhas. Seção não pedida não aparece na linha.
 */
async function anexarSecoes(linhas, exibir, { setores, clientesPeriodo, fornecedoresPeriodo, condFilial = '' } = {}) {
	const produtos = linhas.map((l) => l.codigo);
	if (!produtos.length) return linhas;
	const nfFilial = (alias) => condFilial.replace(/__NF__/g, alias);
	const leituras = {
		setores: () => estoquePorSetor(produtos, setores),
		composicao: () => composicao(produtos),
		servicos: () => servicos(produtos),
		associados: () => associados(produtos),
		clientes: () => emLotes(produtos, (lote) => clientes(lote, { ...clientesPeriodo, condFilial: nfFilial('NF') })),
		fornecedores: () => emLotes(produtos, (lote) => fornecedores(lote, { ...fornecedoresPeriodo, condFilial: nfFilial('CN') })),
	};
	const pedidas = Object.keys(leituras).filter((s) => exibir[s]);
	const mapas = await Promise.all(pedidas.map((s) => leituras[s]()));
	return linhas.map((l) => {
		const extra = {};
		pedidas.forEach((s, i) => {
			extra[s] = (mapas[i].get(l.codigo) || []).map(({ produto, ...resto }) => resto);
		});
		return { ...l, ...extra };
	});
}

/** Locais distintos dos setores (ComboBox6). */
async function locais(setores) {
	if (!setores.length) return [];
	const linhas = await consultar(`SELECT DISTINCT TRIM(LOCAL_PRODUTO) local FROM ${PRINCIPAL}.prod_setor
		WHERE SETOR IN (:setores) AND TRIM(IFNULL(LOCAL_PRODUTO, '')) <> '' ORDER BY 1 LIMIT 2000`, { setores });
	return linhas.map((l) => texto(l.local));
}

/** Índice dos produtos indexados (parâmetros do sistema; 0 vale 1). */
async function indice() {
	const [p] = await consultar(`SELECT INDICE indice FROM ${PRINCIPAL}.parametros LIMIT 1`).catch(() => []);
	return numero(p && p.indice) || 1;
}

module.exports = {
	SITUACOES, SIM_NAO, DATAS, ORDENS, AGRUPAMENTOS, CANAIS,
	condicaoCanal, canaisDisponiveis, montarCondicoes, ordenacao, listar, montarLinha, contar,
	anexarSecoes, emLotes, locais, indice, LOTE_NOTAS,
};
