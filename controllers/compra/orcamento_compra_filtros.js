const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const retrabalho = require('../../services/ppcp/retrabalho_vinculos');

/*
 * Filtro avançado e colunas da grid da listagem de Compras > Orçamentos (controllers/compra/orcamento_compra.js).
 * As expressões usam os apelidos da listagem: "c" (cad_comp), "f" (cad_forn) e "v" (cad_vend do comprador) — os
 * únicos ligados também na contagem; o resto vai em subconsulta. Mantenha CAMPOS e COLUNAS alinhados.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const SITUACOES = {
	EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado',
	BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado',
};
const FRETES = { S: 'Sem frete', F: 'Por conta do destinatário (FOB)', C: 'Por conta do emitente (CIF)', T: 'Por conta de terceiros' };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const casos = (coluna, mapa) => `CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE NULL END`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(t.NOME), ''), t.APELIDO) FROM ${P()}_publico.cad_vend t WHERE t.CODIGO = ${coluna} AND ${coluna} > 0)`;
// Mais ações > Ratear: linhas do próprio pedido (as copiadas para os títulos pela nota têm PAGAR_ID)
const RATEADO = () => `IF(EXISTS (SELECT 1 FROM ${P()}_financeiro.ct_rateio ra WHERE ra.ORDEM_COMPRA_ID = c.CODIGO AND ra.PAGAR_ID = 0 AND ra.RECEBER_ID = 0 AND ra.FATURA_ID = 0), 'S', 'N')`;
const ITENS_DO_PEDIDO = () => `SELECT 1 FROM ${P()}_principal.pro_comp pc WHERE pc.ORDEM = c.CODIGO`;

/** Campos do filtro avançado. */
function campos() {
	const pub = `${P()}_publico`;
	return {
		// Identificação
		codigo: { rotulo: 'Número', grupo: 'Identificação', tipo: 'numero', sql: 'c.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'c.SITUACAO' },
		// Conferência do recebimento (separação do pedido de compra; services/compra/conferencia_recebimento.js)
		conferencia: { rotulo: 'Conferência do recebimento', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'c.SIT_SEPAR' },
		status: { rotulo: 'Status', grupo: 'Identificação', tipo: 'lista', sql: 'c.status', semValor: '(COALESCE(c.status, 0) = 0)' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'c.FILIAL' },
		numero_pedido_fornecedor: { rotulo: 'Nº do pedido no fornecedor', grupo: 'Identificação', tipo: 'texto', sql: 'c.NUMERO_PEDIDO_FORNECEDOR' },
		identificacao_interna: { rotulo: 'Identificação interna', grupo: 'Identificação', tipo: 'texto', sql: 'c.IDENTIFICACAO_INTERNA' },
		// Mais ações > Anexos (anexo_pedido_compra)
		anexos: { rotulo: 'Com anexo', grupo: 'Identificação', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${P()}_principal.anexo_pedido_compra ap WHERE ap.PEDIDO_ID = c.CODIGO), 'S', 'N')` },
		compra_automatica: { rotulo: 'Compra automática', grupo: 'Identificação', tipo: 'sn', sql: "IF(c.COMPRA_AUTOMATICA = 'S', 'S', 'N')" },

		retrabalho: retrabalho.campoFiltro('c'),
		tem_retrabalho: retrabalho.campoTemRetrabalho('c'),

		// Fornecedor
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'lista', sql: 'c.FORNECEDOR', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		fornecedor_documento: { rotulo: 'CNPJ/CPF do fornecedor', grupo: 'Fornecedor', tipo: 'texto', normalizar: 'documento', sql: "REPLACE(REPLACE(REPLACE(f.CNPJ, '.', ''), '/', ''), '-', '')" },
		fornecedor_cidade: { rotulo: 'Cidade do fornecedor', grupo: 'Fornecedor', tipo: 'texto', sql: 'f.CIDADE' },
		fornecedor_uf: { rotulo: 'UF do fornecedor', grupo: 'Fornecedor', tipo: 'lista', valorTexto: true, sql: 'f.ESTADO' },
		contato: { rotulo: 'Contato', grupo: 'Fornecedor', tipo: 'texto', sql: 'c.CONTATO' },

		// Equipe
		comprador: { rotulo: 'Comprador', grupo: 'Equipe', tipo: 'lista', sql: 'c.COMPRADOR', semValor: '(c.COMPRADOR = 0)' },
		solicitante: { rotulo: 'Solicitante', grupo: 'Equipe', tipo: 'lista', sql: 'c.SOLICITANTE', semValor: '(COALESCE(c.SOLICITANTE, 0) = 0)' },
		aprovador: { rotulo: 'Aprovado/reprovado por', grupo: 'Equipe', tipo: 'lista', sql: 'c.USUARIO_APROVACAO_ID', semValor: '(COALESCE(c.USUARIO_APROVACAO_ID, 0) = 0)' },

		// Produtos
		produto: {
			rotulo: 'Contém o produto', grupo: 'Produtos', tipo: 'lista', sql: 'c.CODIGO',
			busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
			get emLista() { return (valores) => `EXISTS (${ITENS_DO_PEDIDO()} AND pc.PRODUTO IN (${valores}))`; },
			get semValor() { return `(NOT EXISTS (${ITENS_DO_PEDIDO()}))`; },
		},
		grupo_produto: {
			rotulo: 'Contém produto do grupo', grupo: 'Produtos', tipo: 'lista', sql: 'c.CODIGO',
			get emLista() { return (valores) => `EXISTS (${ITENS_DO_PEDIDO()} AND pc.PRODUTO IN (SELECT pr.CODIGO FROM ${pub}.cad_prod pr WHERE pr.GRUPO IN (${valores})))`; },
			get semValor() { return `(NOT EXISTS (${ITENS_DO_PEDIDO()}))`; },
		},
		itens: { rotulo: 'Quantidade de itens', grupo: 'Produtos', tipo: 'numero', get sql() { return `(SELECT COUNT(*) FROM ${P()}_principal.pro_comp pc WHERE pc.ORDEM = c.CODIGO)`; } },

		// Valores
		total_geral: { rotulo: 'Total geral', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_GERAL' },
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_PRODUTOS' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: '(c.DESC_PROD + c.DESC_SERV)' },
		valor_frete: { rotulo: 'Valor do frete', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.VALOR_FRETE' },
		total_ipi: { rotulo: 'IPI', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_IPI' },
		total_icms_st: { rotulo: 'ICMS ST', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_ICMS_ST' },

		// Pagamento e entrega
		forma_pagamento: { rotulo: 'Forma de pagamento', grupo: 'Pagamento e entrega', tipo: 'lista', sql: 'c.FORMA_PAGAMENTO', semValor: '(c.FORMA_PAGAMENTO = 0)' },
		qtde_parcelas: { rotulo: 'Quantidade de parcelas', grupo: 'Pagamento e entrega', tipo: 'numero', sql: 'c.QTDE_PGTO' },
		rateado: { rotulo: 'Rateado', grupo: 'Pagamento e entrega', tipo: 'sn', get sql() { return RATEADO(); } },
		frete: { rotulo: 'Modalidade do frete', grupo: 'Pagamento e entrega', tipo: 'lista', valorTexto: true, sql: 'c.FRETE' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Pagamento e entrega', tipo: 'lista', sql: 'c.TRANSPORTADORA', semValor: '(c.TRANSPORTADORA = 0)', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar transportadora' } },
		observacoes: { rotulo: 'Observações', grupo: 'Pagamento e entrega', tipo: 'texto', sql: "CONCAT_WS(' ', CAST(c.OBSERVACOES AS CHAR), CAST(c.OBSERVACOES2 AS CHAR))" },

		// Datas
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_CADASTRO' },
		data_recebimento: {
			rotulo: 'Previsão de entrega', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_RECEB',
			// O pedido aprovado com a previsão vencida e ainda não recebido por inteiro
			especiais: { atrasada: { rotulo: 'atrasada (já passou e não recebido)', sql: "c.DATA_RECEB > '1900-01-01' AND c.DATA_RECEB < CURDATE() AND c.SITUACAO IN ('EA', 'AI', 'AP', 'FP')" } },
		},
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_PEDIDO' },
		data_aprovacao: { rotulo: 'Data da aprovação', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_APROVACAO' },
		data_cancelamento: { rotulo: 'Data do cancelamento', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_CANCELAMENTO' },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * numero_compra, fornecedor, total e situacao. Na tela Pedidos de compra o "Nº / data" mostra a data do pedido
 * (desenhada no front); o mesmo catálogo vale para as duas telas.
 */
function colunas() {
	return {
		numero: { rotulo: 'Nº / data', tipo: 'numero_compra', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'fornecedor', padrao: true, dado: 'fornecedor_nome', ordem: 'fornecedor' },
		comprador: { rotulo: 'Comprador', grupo: 'Equipe', tipo: 'texto', padrao: true, dado: 'comprador_nome', ordem: 'comprador' },
		data_recebimento: { rotulo: 'Entrega', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_recebimento', ordem: 'data_recebimento' },
		itens: { rotulo: 'Itens', grupo: 'Produtos', tipo: 'quantidade', padrao: true, dado: 'itens', ordem: false },
		total_geral: { rotulo: 'Total', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_geral', ordem: 'total_geral' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },

		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'empresa', ordem: 'empresa' },
		conferencia: { rotulo: 'Conferência do recebimento', grupo: 'Identificação', tipo: 'texto', sql: "CASE c.SIT_SEPAR WHEN 'I' THEN 'Conferido' WHEN 'P' THEN 'Conferido em parte' ELSE 'Não conferido' END" },
		numero_pedido_fornecedor: { rotulo: 'Nº no fornecedor', grupo: 'Identificação', tipo: 'texto', dado: 'numero_pedido_fornecedor', ordem: false },
		identificacao_interna: { rotulo: 'Identificação interna', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(c.IDENTIFICACAO_INTERNA), '')" },
		anexos: { rotulo: 'Anexos', grupo: 'Identificação', tipo: 'quantidade', sql: `(SELECT COUNT(*) FROM ${P()}_principal.anexo_pedido_compra ap WHERE ap.PEDIDO_ID = c.CODIGO)` },
		get retrabalho() { return retrabalho.coluna('c'); },
		fornecedor_documento: { rotulo: 'CNPJ/CPF', grupo: 'Fornecedor', tipo: 'texto', dado: 'fornecedor_documento', ordem: false },
		fornecedor_cidade: { rotulo: 'Cidade/UF', grupo: 'Fornecedor', tipo: 'texto', sql: "NULLIF(CONCAT_WS('/', NULLIF(TRIM(f.CIDADE), ''), NULLIF(TRIM(f.ESTADO), '')), '')" },
		contato: { rotulo: 'Contato', grupo: 'Fornecedor', tipo: 'texto', sql: "NULLIF(TRIM(c.CONTATO), '')" },
		get solicitante() { return { rotulo: 'Solicitante', grupo: 'Equipe', tipo: 'texto', sql: nomeColaborador('c.SOLICITANTE') }; },
		get aprovador() { return { rotulo: 'Aprovado/reprovado por', grupo: 'Equipe', tipo: 'texto', sql: nomeColaborador('c.USUARIO_APROVACAO_ID') }; },
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'moeda', dado: 'total_produtos', ordem: false },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(c.DESC_PROD + c.DESC_SERV, 0)' },
		valor_frete: { rotulo: 'Frete', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(c.VALOR_FRETE, 0)' },
		total_ipi: { rotulo: 'IPI', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(c.TOTAL_IPI, 0)' },
		total_icms_st: { rotulo: 'ICMS ST', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(c.TOTAL_ICMS_ST, 0)' },
		get forma_pagamento() { return { rotulo: 'Forma de pagamento', grupo: 'Pagamento e entrega', tipo: 'texto', sql: `(SELECT TRIM(fp.DESCRICAO) FROM ${P()}_publico.cad_fpgt fp WHERE fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0)` }; },
		qtde_parcelas: { rotulo: 'Parcelas', grupo: 'Pagamento e entrega', tipo: 'numero', sql: 'NULLIF(c.QTDE_PGTO, 0)' },
		get rateado() { return { rotulo: 'Rateado', grupo: 'Pagamento e entrega', tipo: 'sn', sql: RATEADO() }; },
		frete: { rotulo: 'Modalidade do frete', grupo: 'Pagamento e entrega', tipo: 'texto', sql: casos('c.FRETE', FRETES) },
		get transportadora() { return { rotulo: 'Transportadora', grupo: 'Pagamento e entrega', tipo: 'texto', sql: `(SELECT COALESCE(NULLIF(TRIM(t.NOME_FANTASIA), ''), TRIM(t.RAZAO_SOCIAL)) FROM ${P()}_publico.cad_forn t WHERE t.CODIGO = c.TRANSPORTADORA AND c.TRANSPORTADORA > 0)` }; },
		observacoes: { rotulo: 'Observações', grupo: 'Pagamento e entrega', tipo: 'texto', sql: "NULLIF(TRIM(CAST(LEFT(c.OBSERVACOES, 200) AS CHAR)), '')", ordem: false },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Datas', tipo: 'data', dado: 'data_pedido', ordem: 'data_pedido' },
		data_aprovacao: { rotulo: 'Aprovação', grupo: 'Datas', tipo: 'data', sql: dataSql('c.DATA_APROVACAO') },
		dias_em_aberto: { rotulo: 'Dias em aberto', grupo: 'Datas', tipo: 'numero', dado: 'dias_em_aberto', ordem: false },
	};
}

// Filtros prontos (os de orçamentos; os de pedidos em ATALHOS_PEDIDO)
const ATALHOS = [
	{ nome: 'Entrega atrasada', definicao: { op: 'E', itens: [{ campo: 'data_recebimento', operador: 'atrasada' }] } },
	{ nome: 'Em aberto há mais de 7 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['EA'] }, { campo: 'data_cadastro', operador: 'mais_de_dias', valor: 7 }] } },
	{ nome: 'Acima de R$ 10.000', definicao: { op: 'E', itens: [{ campo: 'total_geral', operador: 'maior_igual', valor: 10000 }] } },
	{ nome: 'Sem status', definicao: { op: 'E', itens: [{ campo: 'status', operador: 'vazio' }] } },
	{ nome: 'Compra automática', definicao: { op: 'E', itens: [{ campo: 'compra_automatica', operador: 'sim' }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

const ATALHOS_PEDIDO = [
	{ nome: 'Entrega atrasada', definicao: { op: 'E', itens: [{ campo: 'data_recebimento', operador: 'atrasada' }] } },
	{ nome: 'Faturados em parte', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['FP'] }] } },
	{ nome: 'Acima de R$ 10.000', definicao: { op: 'E', itens: [{ campo: 'total_geral', operador: 'maior_igual', valor: 10000 }] } },
	{ nome: 'Sem status', definicao: { op: 'E', itens: [{ campo: 'status', operador: 'vazio' }] } },
	{ nome: 'Pedidos dos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_pedido', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** Opções das listas do filtro (também do gerador de relatórios). */
async function opcoes(tipo = '') {
	const pub = `${P()}_publico`;
	const [status, empresas, colaboradores, formas, grupos] = await Promise.all([
		consultar(`SELECT CODIGO valor, IF(SITUACAO = 'False', CONCAT(TRIM(DESCRICAO), ' (inativo)'), TRIM(DESCRICAO)) texto FROM ${pub}.cad_status ORDER BY DESCRICAO`).catch(() => []),
		consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${P()}_principal.empresas ORDER BY FILIAL`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
			FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM ${pub}.cad_fpgt ORDER BY ATIVO = 'N', DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru ORDER BY NOME`).catch(() => []),
	]);
	// tipo = orcamento | pedido: só as situações e os status da tela (como o desktop)
	const situacoes = { orcamento: ['EA', 'RE', 'CA'], pedido: ['AI', 'AP', 'FP', 'FI', 'BM', 'CA'] }[tipo] || Object.keys(SITUACOES);
	return {
		situacao: situacoes.map((valor) => ({ valor, texto: SITUACOES[valor] })), conferencia: [{ valor: 'N', texto: 'Não conferido' }, { valor: 'P', texto: 'Conferido em parte' }, { valor: 'I', texto: 'Conferido' }], status, filial: empresas, comprador: colaboradores, solicitante: colaboradores, aprovador: colaboradores,
		forma_pagamento: formas, grupo_produto: grupos, frete: doMapa(FRETES), fornecedor_uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
	};
}

/** GET /orcamentos_compra/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const tipo = ['orcamento', 'pedido'].includes(req.query.tipo) ? req.query.tipo : '';
		const listas = await opcoes(tipo);
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: tipo === 'pedido' ? ATALHOS_PEDIDO : ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de orçamentos de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, opcoes, catalogo, SITUACOES, FRETES };
