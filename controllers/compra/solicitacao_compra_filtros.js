const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const { SITUACOES, GERACOES } = require('../../services/compras/solicitacao_compra');

/*
 * Filtro avançado e colunas da grid da listagem de Compras > Solicitações de compra (controllers/compra/solicitacao_compra.js).
 * As expressões usam os apelidos da listagem: "s" (solic_compra), "p" (cad_prod) e "v" (cad_vend do solicitante) — os
 * únicos ligados também na contagem; o resto vai em subconsulta. Mantenha CAMPOS e COLUNAS alinhados.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Produtos > 009 - Cadastro > Visualizar custos
const PERMISSAO_CUSTOS = '009.11';

// Item de cotação não cancelada que aponta para a solicitação (o desktop grava os dois lados; este cobre o caso de a
// cotação ter perdido o LIG_ID_COTACAO da solicitação)
const SQL = {
	cotacaoItem: () => `(SELECT MAX(pc.COTACAO) FROM ${P()}_principal.pro_cota pc JOIN ${P()}_principal.cad_cota cc ON cc.CODIGO = pc.COTACAO AND cc.SITUACAO <> 'RE'
		WHERE pc.LIG_ID_SOLICITACAO = s.CODIGO)`,
	emCotacao: () => `(COALESCE(s.LIG_ID_COTACAO, 0) > 0 OR EXISTS (SELECT 1 FROM ${P()}_principal.pro_cota pe JOIN ${P()}_principal.cad_cota ce ON ce.CODIGO = pe.COTACAO AND ce.SITUACAO <> 'RE'
		WHERE pe.LIG_ID_SOLICITACAO = s.CODIGO))`,
	estoqueEmpresa: () => `(SELECT SUM(ps.ESTOQUE * IF(ps.FATOR_QTDE = 0, 1, ps.FATOR_QTDE)) FROM ${P()}_principal.prod_setor ps
		JOIN ${P()}_principal.setores st ON st.CODIGO = ps.SETOR WHERE ps.PRODUTO = s.PRODUTO AND ps.LIG_COD_REFERENCIA = 0 AND st.FILIAL = s.FILIAL)`,
	outrasAguardando: () => `(SELECT COUNT(*) FROM ${P()}_principal.solic_compra so WHERE so.PRODUTO = s.PRODUTO AND so.SITUACAO = 'W' AND so.CODIGO <> s.CODIGO)`,
	diasAguardando: () => `IF(s.SITUACAO = 'W', DATEDIFF(CURDATE(), s.DATA), NULL)`,
};
const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(t.NOME), ''), t.APELIDO) FROM ${P()}_publico.cad_vend t WHERE t.CODIGO = ${coluna} AND ${coluna} > 0)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Número', grupo: 'Identificação', tipo: 'numero', sql: 's.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 's.SITUACAO' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 's.FILIAL', semValor: '(s.FILIAL = 0)' },
		solicitante: { rotulo: 'Solicitante', grupo: 'Identificação', tipo: 'lista', sql: 's.SOLICITANTE', semValor: '(s.SOLICITANTE = 0)' },
		geracao: { rotulo: 'Origem', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 's.GERACAO' },
		observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', sql: 'CONVERT(s.OBSERVACAO USING latin1)' },
		motivo_rejeicao: { rotulo: 'Motivo da rejeição', grupo: 'Identificação', tipo: 'texto', sql: 's.MOTIVO_REJEICAO' },

		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: 's.PRODUTO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		grupo_produto: { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.GRUPO', semValor: '(COALESCE(p.GRUPO, 0) = 0)' },
		marca: { rotulo: 'Marca do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.MARCA', semValor: '(COALESCE(p.MARCA, 0) = 0)' },
		descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
		referencia: { rotulo: 'Referência (nº original)', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
		num_fabricante: { rotulo: 'Nº do fabricante', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_FABRICANTE' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Produto', tipo: 'numero', sql: 's.QUANTIDADE' },
		estoque_empresa: { rotulo: 'Estoque atual na empresa', grupo: 'Produto', tipo: 'numero', get sql() { return `COALESCE(${SQL.estoqueEmpresa()}, 0)`; } },
		abaixo_minimo: {
			rotulo: 'Estoque da empresa abaixo do mínimo', grupo: 'Produto', tipo: 'sn',
			get sql() { return `IF(COALESCE(p.ESTOQUE_MIN, 0) > 0 AND COALESCE(${SQL.estoqueEmpresa()}, 0) < p.ESTOQUE_MIN, 'S', 'N')`; },
		},
		outras_aguardando: { rotulo: 'Outras solicitações aguardando do produto', grupo: 'Produto', tipo: 'numero', get sql() { return SQL.outrasAguardando(); } },

		// Cotação
		em_cotacao: { rotulo: 'Está em cotação', grupo: 'Cotação', tipo: 'sn', get sql() { return `IF(${SQL.emCotacao()}, 'S', 'N')`; } },
		cotacao: { rotulo: 'Nº da cotação', grupo: 'Cotação', tipo: 'numero', get sql() { return `COALESCE(NULLIF(s.LIG_ID_COTACAO, 0), ${SQL.cotacaoItem()})`; } },
		cotacao_situacao: {
			rotulo: 'Situação da cotação', grupo: 'Cotação', tipo: 'lista', valorTexto: true,
			sql: `(SELECT c.SITUACAO FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = s.LIG_ID_COTACAO AND s.LIG_ID_COTACAO > 0)`,
			get semValor() { return '(COALESCE(s.LIG_ID_COTACAO, 0) = 0)'; },
		},

		// Datas
		data: { rotulo: 'Data da solicitação', grupo: 'Datas', tipo: 'data', sql: 's.DATA' },
		data_expec_receb: {
			rotulo: 'Data esperada', grupo: 'Datas', tipo: 'data', sql: 's.DATA_EXPEC_RECEB',
			especiais: { vencida: { rotulo: 'aguardando com a data esperada vencida', sql: "s.SITUACAO = 'W' AND s.DATA_EXPEC_RECEB IS NOT NULL AND s.DATA_EXPEC_RECEB < CURDATE()" } },
		},
		dias_aguardando: { rotulo: 'Dias aguardando', grupo: 'Datas', tipo: 'numero', get sql() { return SQL.diasAguardando(); } },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): numero_solicitacao, produto_solicitado,
 * quantidade_unidade, cotacao_ligada, situacao_solicitacao e geracao.
 */
function colunas() {
	return {
		numero: { rotulo: 'Nº / data', tipo: 'numero_solicitacao', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto_solicitado', fixa: true, padrao: true, dado: 'descricao', ordem: 'produto' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Produto', tipo: 'quantidade_unidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		solicitante: { rotulo: 'Solicitante', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'solicitante_nome', ordem: 'solicitante' },
		data_expec_receb: { rotulo: 'Data esperada', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_expec_receb', ordem: 'data_expec_receb' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		cotacao: { rotulo: 'Cotação', grupo: 'Cotação', tipo: 'cotacao_ligada', padrao: true, dado: 'cotacao', ordem: 'cotacao' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao_solicitacao', padrao: true, dado: 'situacao', ordem: 'situacao' },

		geracao: { rotulo: 'Origem', grupo: 'Identificação', tipo: 'geracao', dado: 'geracao', ordem: 'geracao' },
		data: { rotulo: 'Data da solicitação', grupo: 'Datas', tipo: 'data', dado: 'data', ordem: 'data' },
		observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', dado: 'observacao', ordem: false },
		motivo_rejeicao: { rotulo: 'Motivo da rejeição', grupo: 'Identificação', tipo: 'texto', dado: 'motivo_rejeicao', ordem: false },
		codigo_produto: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', dado: 'produto', ordem: 'produto_codigo' },
		referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', dado: 'referencia', ordem: false },
		num_fabricante: { rotulo: 'Nº do fabricante', grupo: 'Produto', tipo: 'texto', dado: 'num_fabricante', ordem: false },
		get grupo_produto() { return { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(g.NOME) FROM ${P()}_publico.cad_pgru g WHERE g.CODIGO = p.GRUPO AND p.GRUPO > 0)` }; },
		get marca() { return { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(m.DESCRICAO) FROM ${P()}_publico.cad_pmar m WHERE m.CODIGO = p.MARCA AND p.MARCA > 0)` }; },
		get estoque_empresa() { return { rotulo: 'Estoque na empresa', grupo: 'Produto', tipo: 'quantidade', sql: `ROUND(COALESCE(${SQL.estoqueEmpresa()}, 0), 5)` }; },
		estoque_minimo: { rotulo: 'Estoque mínimo', grupo: 'Produto', tipo: 'quantidade', sql: 'NULLIF(p.ESTOQUE_MIN, 0)' },
		get ultimo_custo() { return { rotulo: 'Último custo', grupo: 'Produto', tipo: 'moeda', permissao: PERMISSAO_CUSTOS, sql: 'NULLIF(p.ULT_CUSTO, 0)' }; },
		get outras_aguardando() { return { rotulo: 'Outras aguardando do produto', grupo: 'Produto', tipo: 'quantidade', sql: `NULLIF(${SQL.outrasAguardando()}, 0)` }; },
		get dias_aguardando() { return { rotulo: 'Dias aguardando', grupo: 'Datas', tipo: 'quantidade', sql: SQL.diasAguardando() }; },
		get cotacao_situacao() {
			return { rotulo: 'Situação da cotação', grupo: 'Cotação', tipo: 'texto', ordem: false,
				sql: `(SELECT CASE c.SITUACAO WHEN 'EA' THEN 'Em aberto' WHEN 'AP' THEN 'Aprovada' WHEN 'RE' THEN 'Cancelada' ELSE c.SITUACAO END
					FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = s.LIG_ID_COTACAO AND s.LIG_ID_COTACAO > 0)` };
		},
		get solicitante_codigo() { return { rotulo: 'Código do solicitante', grupo: 'Identificação', tipo: 'numero', sql: 'NULLIF(s.SOLICITANTE, 0)' }; },
		get nome_solicitante_completo() { return { rotulo: 'Nome completo do solicitante', grupo: 'Identificação', tipo: 'texto', ordem: false, sql: nomeColaborador('s.SOLICITANTE') }; },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Aguardando com a data esperada vencida', definicao: { op: 'E', itens: [{ campo: 'data_expec_receb', operador: 'vencida' }] } },
	{ nome: 'Aguardando sem cotação', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['W'] }, { campo: 'em_cotacao', operador: 'nao' }] } },
	{ nome: 'Aguardando há mais de 15 dias', definicao: { op: 'E', itens: [{ campo: 'dias_aguardando', operador: 'maior', valor: 15 }] } },
	{ nome: 'Estoque da empresa abaixo do mínimo', definicao: { op: 'E', itens: [{ campo: 'abaixo_minimo', operador: 'sim' }] } },
	{ nome: 'Rejeitadas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['R'] }, { campo: 'data', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Colunas com permissão própria (último custo exige 009.11). */
async function permitido(req) {
	const custos = req ? await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId) : false;
	return (chave, c) => !c.permissao || (c.permissao === PERMISSAO_CUSTOS && custos);
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /solicitacoes_compra/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao('343.01', req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar solicitações de compra (343.01).' });
		const pub = `${P()}_publico`;
		const [empresas, colaboradores, grupos, marcas] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${P()}_principal.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
				FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
		]);
		const opcoes = {
			situacao: doMapa(SITUACOES), geracao: doMapa(GERACOES), filial: empresas, solicitante: colaboradores, grupo_produto: grupos, marca: marcas,
			cotacao_situacao: doMapa({ EA: 'Em aberto', AP: 'Aprovada', RE: 'Cancelada' }),
		};
		const lista = catalogoPublico(campos(), () => true)
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de solicitações de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, PERMISSAO_CUSTOS };
