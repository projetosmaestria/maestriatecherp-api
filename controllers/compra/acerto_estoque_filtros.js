const { catalogoPublico } = require('../../utils/filtro_avancado');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * Filtro avançado e colunas da grid de Compras > Estoque > Acertos de estoque (controllers/compra/acerto_estoque.js).
 * A listagem é SQL direto sobre principal.mvto_produtos ("m", TIPO 'A' e CHAVE_MVTO 0: um acerto por ITEM), com o
 * histórico do acerto (principal.ace_hist, "h"), o produto (publico.cad_prod, "p"), o setor (principal.setores, "s"),
 * o usuário (publico.cad_vend, "v") e os estornos ("est": acertos com histórico "Estorno do acerto N: ...").
 * Quantidade do acerto = QUANTIDADE / FATOR_QTDE (mvto_produtos.QUANTIDADE fica na unidade base, como o desktop grava
 * e lê em ACERTOS.pas). Mantenha CAMPOS e COLUNAS alinhados.
 */

// Cadastros > Colaboradores > Configurar Permissões > 009 - Cadastro de produtos > Visualizar custos
const PERMISSAO_CUSTOS = '009.11';

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

// Prefixo do histórico do estorno ("Estorno do acerto 123: motivo SAÍDA"): 18 caracteres antes do número
const PREFIXO_ESTORNO = 'Estorno do acerto ';
const NUMERO_ESTORNADO = (h = 'h') => `NULLIF(CAST(IF(${h}.HISTORICO LIKE '${PREFIXO_ESTORNO}%', SUBSTRING_INDEX(SUBSTRING(${h}.HISTORICO, ${PREFIXO_ESTORNO.length + 1}), ':', 1), '0') AS UNSIGNED), 0)`;

const SQL = {
	QTD_DOC: '(m.QUANTIDADE / IFNULL(NULLIF(m.FATOR_QTDE, 0), 1))',
	DATA: "DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d')",
	ESTORNO_DE: NUMERO_ESTORNADO('h'),
	SITUACAO: `IF(est.por IS NOT NULL, 'estornado', IF(${NUMERO_ESTORNADO('h')} IS NOT NULL, 'estorno', 'normal'))`,
	// CONVERT: as colunas são latin1 e o texto fixo tem acento (o MySQL recusa misturar sem converter)
	USUARIO: "COALESCE(CONVERT(NULLIF(TRIM(v.APELIDO), '') USING utf8mb4), CONVERT(NULLIF(TRIM(v.NOME), '') USING utf8mb4), IF(h.USUARIO > 0, CONCAT('Usuário ', h.USUARIO), NULL))",
	SETOR: "COALESCE(NULLIF(TRIM(s.NOME), ''), IF(m.SETOR > 0, CONCAT('Setor ', m.SETOR), 'Sem setor'))",
	COM_LOTES: () => `IF(EXISTS (SELECT 1 FROM ${PRI()}.mvto_lotes_series mls WHERE mls.CHAVE_MVTO = 0 AND mls.ITEM = m.ITEM AND mls.TIPO = 'A'), 'S', 'N')`,
	LOTES_TEXTO: () => `(SELECT GROUP_CONCAT(CONCAT(CONCAT_WS(' / ', NULLIF(TRIM(ls.LOTE), ''), NULLIF(TRIM(ls.SERIE), '')), ' (', ABS(mls.QUANTIDADE) + 0, ')') ORDER BY ls.CODIGO SEPARATOR ', ')
		FROM ${PRI()}.mvto_lotes_series mls JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE WHERE mls.CHAVE_MVTO = 0 AND mls.ITEM = m.ITEM AND mls.TIPO = 'A')`,
	GRUPO: () => `(SELECT TRIM(g.NOME) FROM ${PUB()}.cad_pgru g WHERE g.CODIGO = p.GRUPO)`,
	MARCA: () => `(SELECT TRIM(mm.DESCRICAO) FROM ${PUB()}.cad_pmar mm WHERE mm.CODIGO = p.MARCA AND p.MARCA <> 0)`,
	UNIDADE_BASE: () => `(SELECT TRIM(ub.SIGLA) FROM ${PUB()}.unid_prod ub WHERE ub.PRODUTO = m.PRODUTO ORDER BY ABS(IFNULL(NULLIF(ub.FATOR_QTDE, 0), 1) - 1) < 0.0000001 DESC, ub.ITEM LIMIT 1)`,
};

const SITUACOES = { normal: 'Acerto', estornado: 'Estornado', estorno: 'Estorno de outro acerto' };
const ENT_SAI = { E: 'Entrada', S: 'Saída' };

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		// Acerto
		item: { rotulo: 'Nº do acerto', grupo: 'Acerto', tipo: 'numero', sql: 'm.ITEM' },
		data: { rotulo: 'Data do acerto', grupo: 'Acerto', tipo: 'data', sql: 'm.DATA_MVTO' },
		ent_sai: { rotulo: 'Entrada ou saída', grupo: 'Acerto', tipo: 'lista', valorTexto: true, sql: 'm.ENT_SAI' },
		setor: { rotulo: 'Setor', grupo: 'Acerto', tipo: 'lista', sql: 'm.SETOR' },
		empresa: { rotulo: 'Empresa do setor', grupo: 'Acerto', tipo: 'lista', sql: 's.FILIAL' },
		usuario: { rotulo: 'Usuário', grupo: 'Acerto', tipo: 'lista', sql: 'h.USUARIO' },
		historico: { rotulo: 'Histórico', grupo: 'Acerto', tipo: 'texto', sql: 'h.HISTORICO' },
		situacao: { rotulo: 'Situação', grupo: 'Acerto', tipo: 'lista', valorTexto: true, sql: SQL.SITUACAO, ajuda: 'Estornado: já foi desfeito por outro acerto. Estorno: o acerto que desfez outro.' },
		por_grade: { rotulo: 'Lançado pela grade', grupo: 'Acerto', tipo: 'sn', sql: "IF(h.OPCAO_GRADE = 'S', 'S', 'N')" },
		com_lotes: { rotulo: 'Com lotes/séries', grupo: 'Acerto', tipo: 'sn', get sql() { return SQL.COM_LOTES(); } },

		// Quantidade e custo
		quantidade: { rotulo: 'Quantidade (unidade do acerto)', grupo: 'Quantidade e custo', tipo: 'numero', sql: SQL.QTD_DOC },
		quantidade_base: { rotulo: 'Quantidade na unidade base', grupo: 'Quantidade e custo', tipo: 'numero', sql: 'm.QUANTIDADE' },
		unidade: { rotulo: 'Unidade do acerto', grupo: 'Quantidade e custo', tipo: 'texto', sql: 'm.UNIDADE' },
		fator: { rotulo: 'Fator da unidade', grupo: 'Quantidade e custo', tipo: 'numero', sql: 'IFNULL(NULLIF(m.FATOR_QTDE, 0), 1)' },
		custo_medio: { rotulo: 'Custo médio gravado', grupo: 'Quantidade e custo', tipo: 'numero', unidade: 'R$', sql: 'm.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS, ajuda: 'Custo médio do produto no momento do acerto, por unidade base.' },
		ult_custo: { rotulo: 'Último custo gravado', grupo: 'Quantidade e custo', tipo: 'numero', unidade: 'R$', sql: 'm.ULT_CUSTO', permissao: PERMISSAO_CUSTOS },
		valor_medio: { rotulo: 'Valor pelo custo médio', grupo: 'Quantidade e custo', tipo: 'numero', unidade: 'R$', sql: '(m.CUSTO_MEDIO * m.QUANTIDADE)', permissao: PERMISSAO_CUSTOS },

		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: 'm.PRODUTO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		produto_descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
		referencia: { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
		num_fabricante: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_FABRICANTE' },
		grupo: { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.GRUPO' },
		marca: { rotulo: 'Marca do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.MARCA' },
		produto_ativo: { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', sql: "IF(p.ATIVO = 'N', 'N', 'S')" },
		controla_lote: { rotulo: 'Produto controla lote/série', grupo: 'Produto', tipo: 'sn', sql: "IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N')" },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): produto, data_hora, ent_sai, quantidade_unidade,
 * historico, situacao_acerto e lotes.
 */
function colunas() {
	return {
		item: { rotulo: 'Acerto', grupo: 'Acerto', tipo: 'numero', fixa: true, padrao: true, dado: 'item', ordem: 'item' },
		data: { rotulo: 'Data', grupo: 'Acerto', tipo: 'data_hora', padrao: true, dado: 'data', ordem: 'data' },
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'produto_descricao', ordem: 'produto' },
		setor: { rotulo: 'Setor', grupo: 'Acerto', tipo: 'texto', padrao: true, dado: 'setor_nome', ordem: 'setor' },
		ent_sai: { rotulo: 'E/S', grupo: 'Acerto', tipo: 'ent_sai', padrao: true, dado: 'ent_sai', ordem: 'ent_sai' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Quantidade e custo', tipo: 'quantidade_unidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		usuario: { rotulo: 'Usuário', grupo: 'Acerto', tipo: 'texto', padrao: true, dado: 'usuario_nome', ordem: 'usuario' },
		historico: { rotulo: 'Histórico', grupo: 'Acerto', tipo: 'historico', padrao: true, dado: 'historico' },
		situacao: { rotulo: 'Situação', grupo: 'Acerto', tipo: 'situacao_acerto', padrao: true, dado: 'situacao', ordem: 'situacao' },

		lotes: { rotulo: 'Lotes/séries', grupo: 'Acerto', tipo: 'lotes', dado: 'lotes' },
		empresa: { rotulo: 'Empresa', grupo: 'Acerto', tipo: 'numero', dado: 'filial', ordem: 'empresa' },
		por_grade: { rotulo: 'Pela grade', grupo: 'Acerto', tipo: 'sn', dado: 'por_grade' },
		unidade: { rotulo: 'Unidade', grupo: 'Quantidade e custo', tipo: 'texto', dado: 'unidade' },
		fator: { rotulo: 'Fator', grupo: 'Quantidade e custo', tipo: 'numero', dado: 'fator' },
		quantidade_base: { rotulo: 'Quantidade base', grupo: 'Quantidade e custo', tipo: 'quantidade', dado: 'quantidade_base', ordem: 'quantidade_base' },
		unidade_base: { rotulo: 'Unidade base', grupo: 'Quantidade e custo', tipo: 'texto', get sql() { return SQL.UNIDADE_BASE(); } },
		custo_medio: { rotulo: 'Custo médio', grupo: 'Quantidade e custo', tipo: 'moeda', sql: 'm.CUSTO_MEDIO', permissao: PERMISSAO_CUSTOS },
		ult_custo: { rotulo: 'Último custo', grupo: 'Quantidade e custo', tipo: 'moeda', sql: 'm.ULT_CUSTO', permissao: PERMISSAO_CUSTOS },
		valor_medio: { rotulo: 'Valor (custo médio)', grupo: 'Quantidade e custo', tipo: 'moeda', sql: '(m.CUSTO_MEDIO * m.QUANTIDADE)', permissao: PERMISSAO_CUSTOS },
		valor_ultimo: { rotulo: 'Valor (último custo)', grupo: 'Quantidade e custo', tipo: 'moeda', sql: '(m.ULT_CUSTO * m.QUANTIDADE)', permissao: PERMISSAO_CUSTOS },
		referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_ORIGINAL), '')" },
		num_fabricante: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', sql: "NULLIF(TRIM(p.NUM_FABRICANTE), '')" },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', get sql() { return SQL.GRUPO(); } },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', get sql() { return SQL.MARCA(); } },
		produto_ativo: { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', sql: "IF(p.ATIVO = 'N', 'N', 'S')" },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Saídas dos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'ent_sai', operador: 'em', valor: ['S'] }, { campo: 'data', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Acertos estornados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['estornado'] }] } },
	{ nome: 'Com lotes/séries', definicao: { op: 'E', itens: [{ campo: 'com_lotes', operador: 'sim' }] } },
	{ nome: 'Produtos inativos', definicao: { op: 'E', itens: [{ campo: 'produto_ativo', operador: 'nao' }] } },
];

/** Campos e colunas de custo só com "Visualizar custos" (009.11). */
async function permitido(req) {
	const custos = !!(req && await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId));
	return (chave, campo) => !campo.permissao || (campo.permissao === PERMISSAO_CUSTOS && custos);
}

const consultar = (sql) => principal.query(sql, { type: QueryTypes.SELECT });
const doMapa = (m) => Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/** GET /acerto_estoque/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao('049.01', req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar os acertos de estoque (049.01).' });
		const [setores, empresas, usuarios, grupos, marcas] = await Promise.all([
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME), ' (empresa ', FILIAL, ')') texto FROM ${PRI()}.setores ORDER BY NOME`).catch(() => []),
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT DISTINCT v.CODIGO valor, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) texto FROM ${PRI()}.ace_hist h
				JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.USUARIO WHERE h.TIPO = 'A' ORDER BY 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
		]);
		const opcoes = { ent_sai: doMapa(ENT_SAI), situacao: doMapa(SITUACOES), setor: setores, empresa: empresas, usuario: usuarios, grupo: grupos, marca: marcas };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de acertos de estoque:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, SITUACOES, ENT_SAI, PREFIXO_ESTORNO, PERMISSAO_CUSTOS, NUMERO_ESTORNADO };
