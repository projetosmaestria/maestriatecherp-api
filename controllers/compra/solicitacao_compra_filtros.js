const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const { GERACOES } = require('../../services/compras/solicitacao_compra');
const situacaoCalc = require('../../services/compras/solicitacao_situacao');

const { SITUACOES, SITUACOES_COMPRA } = situacaoCalc;

/*
 * Filtro avançado e colunas da grid da listagem de Compras > Solicitações de compra (controllers/compra/solicitacao_compra.js).
 *
 * A listagem junta produtos (solic_compra) e serviços (solic_servico) numa subconsulta "u" (UNION ALL, ver
 * SQL.unificada): as expressões usam só as colunas de "u" e os apelidos "v" (cad_vend do solicitante) e "e" (empresa),
 * ligados também na contagem; o resto vai em subconsulta. Campos só de produto ficam vazios (NULL) nos serviços e
 * vice-versa. Mantenha CAMPOS e COLUNAS alinhados.
 *
 * SQL.cotacaoItem / emCotacao (apelido "s" de solic_compra) continuam para a leitura de uma solicitação de produto.
 *
 * Produto sem cadastro (solic_compra_sem_cadastro, decisões de 18/11/2026): terceira parte da subconsulta, tipo 'N'
 * (chave "N-12"), item 0, a unidade em unidade_servico, a especificação em escopo e o grupo em grupo_produto; a que já
 * virou solic_compra (SOLIC_COMPRA > 0) sai da listagem (a nova aparece no lugar). "Sem cadastro" (campo e coluna) vale
 * para ela e para o serviço com descrição livre.
 */

const retrabalho = require('../../services/ppcp/retrabalho_vinculos');

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Produtos > 009 - Cadastro > Visualizar custos
const PERMISSAO_CUSTOS = '009.11';

const TIPOS = { P: 'Produto', S: 'Serviço', N: 'Produto sem cadastro' };

const SQL = {
	// Leitura de uma solicitação de produto (apelido s): item de cotação não cancelada que aponta para ela (o desktop grava
	// os dois lados; este cobre o caso de a cotação ter perdido o LIG_ID_COTACAO da solicitação)
	cotacaoItem: () => `(SELECT MAX(pc.COTACAO) FROM ${P()}_principal.pro_cota pc JOIN ${P()}_principal.cad_cota cc ON cc.CODIGO = pc.COTACAO AND cc.SITUACAO <> 'RE'
		WHERE pc.LIG_ID_SOLICITACAO = s.CODIGO)`,
	emCotacao: () => `(COALESCE(s.LIG_ID_COTACAO, 0) > 0 OR EXISTS (SELECT 1 FROM ${P()}_principal.pro_cota pe JOIN ${P()}_principal.cad_cota ce ON ce.CODIGO = pe.COTACAO AND ce.SITUACAO <> 'RE'
		WHERE pe.LIG_ID_SOLICITACAO = s.CODIGO))`,

	/**
	 * Subconsulta unificada: uma linha por solicitação de produto ou de serviço, com as mesmas colunas. `ondeP`/`ondeS`
	 * filtram cada lado antes de juntar (situação e empresas liberadas), `tipos` = ['P','S'] ou só um.
	 */
	unificada: ({ ondeP = '', ondeS = '', ondeN = '', tipos = ['P', 'S'] } = {}) => {
		// As tabelas do desktop são latin1 e a da web utf8mb4: todo texto vai para utf8mb4 (o UNION não mistura)
		const U = (expr) => `CONVERT(${expr} USING utf8mb4)`;
		const partes = [];
		if (tipos.includes('P')) {
			partes.push(`SELECT ${U("'P'")} AS tipo, s.CODIGO AS codigo, s.DATA AS data, s.FILIAL AS filial, s.SOLICITANTE AS solicitante, s.PRODUTO AS item,
				${U('TRIM(p.DESCRICAO)')} AS descricao, s.QUANTIDADE AS quantidade, ${U('s.SITUACAO')} AS situacao, ${U('s.GERACAO')} AS geracao,
				${U('CONVERT(s.OBSERVACAO USING latin1)')} AS observacao, ${U('s.MOTIVO_REJEICAO')} AS motivo_rejeicao, COALESCE(s.LIG_ID_COTACAO, 0) AS lig_cotacao,
				s.DATA_EXPEC_RECEB AS data_esperada, s.DATA_PREVISTA AS data_prevista, ${U('s.JUSTIFICATIVA_URGENCIA')} AS justificativa_urgencia, ${U('p.NUM_ORIGINAL')} AS referencia, ${U('p.NUM_FABRICANTE')} AS num_fabricante, p.GRUPO AS grupo_produto,
				p.MARCA AS marca, p.ESTOQUE_MIN AS estoque_min, p.ULT_CUSTO AS ult_custo, ${U('p.ATIVO')} AS item_ativo,
				${U("''")} AS unidade_servico, ${U("''")} AS escopo, ${U("''")} AS local_execucao, 0 AS setor_execucao,
				0 AS centro_custo, ${U("'N'")} AS nao_cadastrado, 0 AS grupo_servico, ${U("''")} AS descricao_livre, 0 AS orcamento,
				s.RETRABALHO_ID AS retrabalho_id, ${situacaoCalc.SQL.orcamentoProduto('s')} AS orc, ${U(situacaoCalc.SQL.origemVinculo('P', 's'))} AS origem_vinculo
			  FROM ${P()}_principal.solic_compra s LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = s.PRODUTO
			 WHERE 1 = 1${ondeP}`);
		}
		if (tipos.includes('S')) {
			// Com os mesmos nomes do lado dos produtos (a subconsulta pode ter só este lado)
			partes.push(`SELECT ${U("'S'")} AS tipo, ss.CODIGO AS codigo, ss.DATA AS data, ss.FILIAL AS filial, ss.SOLICITANTE AS solicitante, ss.SERVICO AS item,
				COALESCE(NULLIF(${U('TRIM(sv.APLICACAO)')}, ''), ss.DESCRICAO_LIVRE) AS descricao, ss.QUANTIDADE AS quantidade, ${U('ss.SITUACAO')} AS situacao,
				${U("'M'")} AS geracao, ss.OBSERVACAO AS observacao, ss.MOTIVO_REJEICAO AS motivo_rejeicao, ss.LIG_ID_COTACAO AS lig_cotacao,
				ss.DATA_DESEJADA AS data_esperada, CAST(NULL AS DATE) AS data_prevista, ${U('NULL')} AS justificativa_urgencia, NULL AS referencia, NULL AS num_fabricante, NULL AS grupo_produto,
				NULL AS marca, NULL AS estoque_min, NULL AS ult_custo, ${U('sv.ATIVO')} AS item_ativo,
				ss.UNIDADE AS unidade_servico, ss.ESCOPO AS escopo, ss.LOCAL_EXECUCAO AS local_execucao, ss.SETOR AS setor_execucao,
				ss.CENTRO_CUSTO AS centro_custo, ${U("IF(ss.SERVICO = 0, 'S', 'N')")} AS nao_cadastrado, sv.GRUPO AS grupo_servico,
				ss.DESCRICAO_LIVRE AS descricao_livre, ss.LIG_ID_ORCAMENTO AS orcamento,
				ss.RETRABALHO_ID AS retrabalho_id, ${situacaoCalc.SQL.orcamentoServico('ss')} AS orc, ${U(situacaoCalc.SQL.origemVinculo('S', 'ss'))} AS origem_vinculo
			  FROM ${P()}_principal.solic_servico ss LEFT JOIN ${P()}_publico.cad_serv sv ON sv.CODIGO = ss.SERVICO AND ss.SERVICO > 0
			 WHERE 1 = 1${ondeS}`);
		}
		if (tipos.includes('N')) {
			// Produto sem cadastro: tabela só da web (utf8mb4); a que já virou solic_compra sai (a nova aparece no lugar)
			partes.push(`SELECT ${U("'N'")} AS tipo, n.CODIGO AS codigo, n.DATA AS data, n.FILIAL AS filial, n.SOLICITANTE AS solicitante, 0 AS item,
				${U('n.DESCRICAO')} AS descricao, n.QUANTIDADE AS quantidade, ${U('n.SITUACAO')} AS situacao, ${U("'M'")} AS geracao,
				${U('n.OBSERVACAO')} AS observacao, ${U('n.MOTIVO_REJEICAO')} AS motivo_rejeicao, n.LIG_ID_COTACAO AS lig_cotacao,
				n.DATA_EXPEC_RECEB AS data_esperada, n.DATA_PREVISTA AS data_prevista, ${U('n.JUSTIFICATIVA_URGENCIA')} AS justificativa_urgencia, NULL AS referencia, NULL AS num_fabricante, n.GRUPO AS grupo_produto,
				NULL AS marca, NULL AS estoque_min, NULL AS ult_custo, ${U("'S'")} AS item_ativo,
				${U('n.UNIDADE')} AS unidade_servico, ${U('n.ESPECIFICACAO')} AS escopo, ${U("''")} AS local_execucao, 0 AS setor_execucao,
				0 AS centro_custo, ${U("'S'")} AS nao_cadastrado, 0 AS grupo_servico, ${U('n.DESCRICAO')} AS descricao_livre, 0 AS orcamento,
				n.RETRABALHO_ID AS retrabalho_id, 0 AS orc, ${U("''")} AS origem_vinculo
			  FROM ${P()}_principal.solic_compra_sem_cadastro n
			 WHERE n.SOLIC_COMPRA = 0${ondeN}`);
		}
		return `(${partes.join('\n UNION ALL \n')})`;
	},

	/**
	 * A subconsulta unificada com a situação calculada (services/compras/solicitacao_situacao.js): as mesmas colunas de
	 * unificada() e mais orc (orçamento/pedido), origem_vinculo, os fatos do pedido e das notas (compra_*, previsao, notas,
	 * data_nota, nota, qtd_pedida, qtd_faturada), sc (W/C/A/R) e data_atendimento.
	 */
	calculada: (opcoes = {}) => `(SELECT u2.*, ${situacaoCalc.SQL.situacao('u2')} AS sc,
			IF(${situacaoCalc.SQL.atendidaPorNota('u2')}, u2.data_nota, NULL) AS data_atendimento
		  FROM (SELECT u1.*, ${situacaoCalc.SQL.fatos()}
		          FROM ${SQL.unificada(opcoes)} u1
		          LEFT JOIN ${P()}_principal.cad_comp k ON k.CODIGO = u1.orc AND u1.orc > 0) u2)`,

	// Sobre a subconsulta unificada (apelido u)
	cotacaoItemU: () => `(SELECT MAX(pc.COTACAO) FROM ${P()}_principal.pro_cota pc JOIN ${P()}_principal.cad_cota cc ON cc.CODIGO = pc.COTACAO AND cc.SITUACAO <> 'RE'
		WHERE u.tipo = 'P' AND pc.LIG_ID_SOLICITACAO = u.codigo)`,
	// Item sem cadastro aberto da cotação com a solicitação (tipo 'P' para as "N", 'S' para os serviços livres)
	emItemSemCadastroU: (tipoItem) => `EXISTS (SELECT 1 FROM ${P()}_principal.cotacao_item_sem_cadastro ixu JOIN ${P()}_principal.cad_cota cxu ON cxu.CODIGO = ixu.COTACAO AND cxu.SITUACAO <> 'RE'
		WHERE ixu.COTACAO = u.lig_cotacao AND ixu.TIPO = '${tipoItem}' AND ixu.SITUACAO = 'A' AND FIND_IN_SET(u.codigo, ixu.SOLICITACOES))`,
	emCotacaoServicoU: () => `(u.lig_cotacao > 0 AND (EXISTS (SELECT 1 FROM ${P()}_principal.ser_cota scx JOIN ${P()}_principal.cad_cota ccx ON ccx.CODIGO = scx.COTACAO AND ccx.SITUACAO <> 'RE'
		WHERE scx.COTACAO = u.lig_cotacao AND scx.SERVICO = u.item) OR (u.item = 0 AND ${SQL.emItemSemCadastroU('S')})))`,
	emCotacaoSemCadastroU: () => `(u.lig_cotacao > 0 AND ${SQL.emItemSemCadastroU('P')})`,
	emCotacaoU: () => `((u.tipo = 'P' AND (u.lig_cotacao > 0 OR EXISTS (SELECT 1 FROM ${P()}_principal.pro_cota pe JOIN ${P()}_principal.cad_cota ce ON ce.CODIGO = pe.COTACAO AND ce.SITUACAO <> 'RE'
		WHERE pe.LIG_ID_SOLICITACAO = u.codigo))) OR (u.tipo = 'S' AND ${SQL.emCotacaoServicoU()}) OR (u.tipo = 'N' AND ${SQL.emCotacaoSemCadastroU()}))`,
	cotacaoU: () => `IF(u.tipo = 'S', IF(${SQL.emCotacaoServicoU()}, u.lig_cotacao, NULL), IF(u.tipo = 'N', IF(${SQL.emCotacaoSemCadastroU()}, u.lig_cotacao, NULL),
		COALESCE(NULLIF(u.lig_cotacao, 0), ${SQL.cotacaoItemU()})))`,
	// Urgente: data esperada anterior à prevista na inclusão (services/compras/tempo_compra.js); serviço não tem previsão
	urgenteU: () => "(u.data_prevista IS NOT NULL AND u.data_esperada > '1900-01-01' AND u.data_esperada < u.data_prevista)",
	estoqueEmpresa: () => `IF(u.tipo = 'P', (SELECT SUM(ps.ESTOQUE * IF(ps.FATOR_QTDE = 0, 1, ps.FATOR_QTDE)) FROM ${P()}_principal.prod_setor ps
		JOIN ${P()}_principal.setores st ON st.CODIGO = ps.SETOR WHERE ps.PRODUTO = u.item AND ps.LIG_COD_REFERENCIA = 0 AND st.FILIAL = u.filial), NULL)`,
	outrasAguardando: () => `IF(u.tipo = 'P',
		(SELECT COUNT(*) FROM ${P()}_principal.solic_compra so WHERE so.PRODUTO = u.item AND so.SITUACAO = 'W' AND so.CODIGO <> u.codigo),
		IF(u.item > 0, (SELECT COUNT(*) FROM ${P()}_principal.solic_servico so WHERE so.SERVICO = u.item AND so.SITUACAO = 'W' AND so.CODIGO <> u.codigo), 0))`,
	diasAguardando: () => `IF(u.situacao = 'W', DATEDIFF(CURDATE(), u.data), NULL)`,
	unidade: () => `IF(u.tipo = 'P', (SELECT TRIM(un.SIGLA) FROM ${P()}_publico.unid_prod un WHERE un.PRODUTO = u.item
		ORDER BY (ROUND(un.FATOR_QTDE, 6) = 1 AND ROUND(un.FATOR_VAL, 6) = 1) DESC, un.ITEM LIMIT 1), NULLIF(u.unidade_servico, ''))`,
	cotacaoSituacaoU: () => `(SELECT c.SITUACAO FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = ${SQL.cotacaoU()})`,
};
const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(t.NOME), ''), t.APELIDO) FROM ${P()}_publico.cad_vend t WHERE t.CODIGO = ${coluna} AND ${coluna} > 0)`;
const soProduto = (expr) => `IF(u.tipo = 'P', ${expr}, NULL)`;
// Produto do cadastro ou sem cadastro (descrição e grupo valem para os dois)
const produtoOuSemCadastro = (expr) => `IF(u.tipo IN ('P', 'N'), ${expr}, NULL)`;
const SQL_SEM_CADASTRO = "IF(u.tipo = 'N' OR (u.tipo = 'S' AND u.nao_cadastrado = 'S'), 'S', 'N')";
const soServico = (expr) => `IF(u.tipo = 'S', ${expr}, NULL)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Número', grupo: 'Identificação', tipo: 'numero', sql: 'u.codigo' },
		tipo: { rotulo: 'Tipo do item', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'u.tipo' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'u.sc' },
		situacao_gravada: { rotulo: 'Situação gravada (a que o MaestriaTech desktop mostra)', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'u.situacao' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'u.filial', semValor: '(u.filial = 0)' },
		solicitante: { rotulo: 'Solicitante', grupo: 'Identificação', tipo: 'lista', sql: 'u.solicitante', semValor: '(u.solicitante = 0)' },
		geracao: { rotulo: 'Origem', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'u.geracao' },
		observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', sql: 'u.observacao' },
		motivo_rejeicao: { rotulo: 'Motivo da rejeição', grupo: 'Identificação', tipo: 'texto', sql: 'u.motivo_rejeicao' },
		descricao_item: { rotulo: 'Descrição do item (produto ou serviço)', grupo: 'Identificação', tipo: 'texto', sql: 'u.descricao' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Identificação', tipo: 'numero', sql: 'u.quantidade' },

		retrabalho: retrabalho.campoFiltro('u'),
		tem_retrabalho: retrabalho.campoTemRetrabalho('u'),

		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: soProduto('u.item'), busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		grupo_produto: { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'lista', sql: produtoOuSemCadastro('u.grupo_produto'), semValor: "(u.tipo IN ('P', 'N') AND COALESCE(u.grupo_produto, 0) = 0)" },
		marca: { rotulo: 'Marca do produto', grupo: 'Produto', tipo: 'lista', sql: soProduto('u.marca'), semValor: "(u.tipo = 'P' AND COALESCE(u.marca, 0) = 0)" },
		descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: produtoOuSemCadastro('u.descricao') },
		// Sem cadastro (decisões de 18/11/2026): produto que ainda não existe no cadastro ou serviço com descrição livre
		sem_cadastro: { rotulo: 'Item sem cadastro (produto ou serviço)', grupo: 'Identificação', tipo: 'sn', sql: SQL_SEM_CADASTRO },
		especificacao: { rotulo: 'Especificação do produto sem cadastro', grupo: 'Produto', tipo: 'texto', sql: "IF(u.tipo = 'N', u.escopo, NULL)" },
		referencia: { rotulo: 'Referência (nº original)', grupo: 'Produto', tipo: 'texto', sql: 'u.referencia' },
		num_fabricante: { rotulo: 'Nº do fabricante', grupo: 'Produto', tipo: 'texto', sql: 'u.num_fabricante' },
		estoque_empresa: { rotulo: 'Estoque atual na empresa', grupo: 'Produto', tipo: 'numero', get sql() { return `COALESCE(${SQL.estoqueEmpresa()}, 0)`; } },
		abaixo_minimo: {
			rotulo: 'Estoque da empresa abaixo do mínimo', grupo: 'Produto', tipo: 'sn',
			get sql() { return `IF(u.tipo = 'P' AND COALESCE(u.estoque_min, 0) > 0 AND COALESCE(${SQL.estoqueEmpresa()}, 0) < u.estoque_min, 'S', 'N')`; },
		},
		outras_aguardando: { rotulo: 'Outras solicitações aguardando do mesmo item', grupo: 'Identificação', tipo: 'numero', get sql() { return SQL.outrasAguardando(); } },

		// Serviço
		servico: { rotulo: 'Serviço', grupo: 'Serviço', tipo: 'lista', sql: soServico('u.item'), semValor: "(u.tipo = 'S' AND u.item = 0)" },
		grupo_servico: { rotulo: 'Grupo do serviço', grupo: 'Serviço', tipo: 'lista', sql: soServico('u.grupo_servico') },
		nao_cadastrado: { rotulo: 'Serviço não cadastrado (descrição livre)', grupo: 'Serviço', tipo: 'sn', sql: "IF(u.tipo = 'S', u.nao_cadastrado, 'N')" },
		descricao_livre: { rotulo: 'Descrição livre do solicitante', grupo: 'Serviço', tipo: 'texto', sql: soServico('u.descricao_livre') },
		escopo: { rotulo: 'Escopo', grupo: 'Serviço', tipo: 'texto', sql: soServico('u.escopo') },
		local_execucao: { rotulo: 'Local de execução', grupo: 'Serviço', tipo: 'texto', sql: soServico('u.local_execucao') },
		setor_execucao: { rotulo: 'Setor de execução', grupo: 'Serviço', tipo: 'lista', sql: soServico('u.setor_execucao'), semValor: "(u.tipo = 'S' AND u.setor_execucao = 0)" },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Serviço', tipo: 'lista', sql: soServico('u.centro_custo'), semValor: "(u.tipo = 'S' AND u.centro_custo = 0)" },

		// Cotação
		em_cotacao: { rotulo: 'Está em cotação', grupo: 'Cotação', tipo: 'sn', get sql() { return `IF(${SQL.emCotacaoU()}, 'S', 'N')`; } },
		cotacao: { rotulo: 'Nº da cotação', grupo: 'Cotação', tipo: 'numero', get sql() { return SQL.cotacaoU(); } },
		cotacao_situacao: {
			rotulo: 'Situação da cotação', grupo: 'Cotação', tipo: 'lista', valorTexto: true,
			get sql() { return SQL.cotacaoSituacaoU(); },
			get semValor() { return `(${SQL.cotacaoU()} IS NULL)`; },
		},

		// Compra (orçamento/pedido e faturamento): situação calculada, decisões de 13/11/2026
		em_compra: { rotulo: 'Está em compra', grupo: 'Compra', tipo: 'sn', sql: "IF(u.sc = 'C', 'S', 'N')" },
		compra_numero: { rotulo: 'Nº do orçamento/pedido', grupo: 'Compra', tipo: 'numero', sql: 'NULLIF(u.orc, 0)' },
		compra_tipo: {
			rotulo: 'Orçamento ou pedido', grupo: 'Compra', tipo: 'lista', valorTexto: true,
			sql: "IF(u.orc > 0, IF(u.compra_existe = 0 OR u.compra_data_pedido IS NOT NULL OR u.compra_sit NOT IN ('EA', 'RE', 'CA'), 'P', 'O'), NULL)",
			semValor: '(u.orc = 0)',
		},
		compra_situacao: { rotulo: 'Situação do orçamento/pedido', grupo: 'Compra', tipo: 'lista', valorTexto: true, sql: 'u.compra_sit', semValor: '(u.orc = 0)' },
		compra_fornecedor: { rotulo: 'Fornecedor do orçamento/pedido', grupo: 'Compra', tipo: 'texto', sql: 'u.compra_fornecedor_nome' },
		compra_comprador: { rotulo: 'Comprador do orçamento/pedido', grupo: 'Compra', tipo: 'texto', sql: 'u.compra_comprador_nome' },
		compra_vinculo_direto: { rotulo: 'Vinculada direto ao orçamento/pedido (sem cotação)', grupo: 'Compra', tipo: 'sn', sql: "IF(u.origem_vinculo = 'V', 'S', 'N')" },
		previsao_entrega: {
			rotulo: 'Previsão de entrega', grupo: 'Compra', tipo: 'data', sql: "IF(u.sc = 'C', u.previsao, NULL)",
			especiais: { vencida: { rotulo: 'em compra com a previsão de entrega vencida', sql: "u.sc = 'C' AND u.previsao IS NOT NULL AND u.previsao < CURDATE()" } },
		},
		previsao_vencida: { rotulo: 'Previsão de entrega vencida', grupo: 'Compra', tipo: 'sn', sql: "IF(u.sc = 'C' AND u.previsao IS NOT NULL AND u.previsao < CURDATE(), 'S', 'N')" },
		qtde_recebida: { rotulo: 'Quantidade recebida (faturada no pedido)', grupo: 'Compra', tipo: 'numero', sql: 'u.qtd_faturada' },
		recebido_parcial: { rotulo: 'Recebida em parte', grupo: 'Compra', tipo: 'sn', sql: "IF(u.sc = 'C' AND u.qtd_faturada > 0, 'S', 'N')" },
		nota_entrada: { rotulo: 'Nota de entrada (série-número)', grupo: 'Faturamento', tipo: 'texto', sql: 'u.nota' },
		data_atendimento: { rotulo: 'Atendida em (data da nota)', grupo: 'Faturamento', tipo: 'data', sql: 'u.data_atendimento' },
		atendida_faturamento: { rotulo: 'Atendida pelo faturamento (e não marcada à mão)', grupo: 'Faturamento', tipo: 'sn', sql: "IF(u.data_atendimento IS NOT NULL, 'S', 'N')" },
		compra_desfeita: { rotulo: 'Orçamento/pedido cancelado, reprovado ou baixado sem entrada', grupo: 'Compra', tipo: 'sn', sql: "IF(u.sc = 'W' AND u.orc > 0, 'S', 'N')" },

		// Datas
		data: { rotulo: 'Data da solicitação', grupo: 'Datas', tipo: 'data', sql: 'u.data' },
		data_expec_receb: {
			rotulo: 'Data esperada / desejada', grupo: 'Datas', tipo: 'data', sql: 'u.data_esperada',
			especiais: { vencida: { rotulo: 'aguardando com a data esperada vencida', sql: "u.situacao = 'W' AND u.data_esperada IS NOT NULL AND u.data_esperada > '1900-01-01' AND u.data_esperada < CURDATE()" } },
		},
		data_prevista: { rotulo: 'Data prevista (prazo normal de compra)', grupo: 'Datas', tipo: 'data', sql: 'u.data_prevista' },
		urgente: { rotulo: 'Urgente (data esperada antes da prevista)', grupo: 'Datas', tipo: 'sn', get sql() { return `IF(${SQL.urgenteU()}, 'S', 'N')`; } },
		justificativa_urgencia: { rotulo: 'Justificativa da urgência', grupo: 'Datas', tipo: 'texto', sql: 'u.justificativa_urgencia' },
		dias_aguardando: { rotulo: 'Dias aguardando', grupo: 'Datas', tipo: 'numero', get sql() { return SQL.diasAguardando(); } },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): numero_solicitacao, tipo_item, produto_solicitado,
 * quantidade_unidade, cotacao_ligada, situacao_solicitacao e geracao.
 */
function colunas() {
	return {
		numero: { rotulo: 'Nº / data', tipo: 'numero_solicitacao', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		tipo_item: { rotulo: 'Tipo do item', tipo: 'tipo_item', padrao: true, dado: 'tipo', ordem: 'tipo' },
		produto: { rotulo: 'Item (produto ou serviço)', tipo: 'produto_solicitado', fixa: true, padrao: true, dado: 'descricao', ordem: 'produto' },
		quantidade: { rotulo: 'Quantidade', tipo: 'quantidade_unidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		solicitante: { rotulo: 'Solicitante', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'solicitante_nome', ordem: 'solicitante' },
		data_expec_receb: { rotulo: 'Data esperada', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_expec_receb', ordem: 'data_expec_receb' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		cotacao: { rotulo: 'Cotação', grupo: 'Cotação', tipo: 'cotacao_ligada', padrao: true, dado: 'cotacao', ordem: 'cotacao' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao_solicitacao', padrao: true, dado: 'situacao_calculada', ordem: 'situacao' },
		compra_numero: { rotulo: 'Orçamento/pedido', grupo: 'Compra', tipo: 'compra_ligada', padrao: true, dado: 'compra_numero', ordem: 'compra_numero' },
		previsao_entrega: { rotulo: 'Previsão de entrega', grupo: 'Compra', tipo: 'previsao_entrega', padrao: true, dado: 'previsao_entrega', ordem: 'previsao_entrega' },

		geracao: { rotulo: 'Origem', grupo: 'Identificação', tipo: 'geracao', dado: 'geracao', ordem: 'geracao' },
		compra_tipo: { rotulo: 'Orçamento ou pedido', grupo: 'Compra', tipo: 'texto', dado: 'compra_tipo', ordem: 'compra_tipo' },
		compra_situacao: { rotulo: 'Situação do orçamento/pedido', grupo: 'Compra', tipo: 'texto', dado: 'compra_situacao', ordem: 'compra_situacao' },
		compra_fornecedor: { rotulo: 'Fornecedor da compra', grupo: 'Compra', tipo: 'texto', dado: 'compra_fornecedor', ordem: 'compra_fornecedor' },
		compra_comprador: { rotulo: 'Comprador', grupo: 'Compra', tipo: 'texto', dado: 'compra_comprador', ordem: 'compra_comprador' },
		qtde_recebida: { rotulo: 'Recebido (X de Y)', grupo: 'Compra', tipo: 'recebido', dado: 'qtde_recebida', ordem: 'qtde_recebida' },
		nota_entrada: { rotulo: 'Nota de entrada', grupo: 'Faturamento', tipo: 'texto', dado: 'nota_entrada', ordem: 'nota_entrada' },
		data_atendimento: { rotulo: 'Atendida em', grupo: 'Faturamento', tipo: 'data', dado: 'data_atendimento', ordem: 'data_atendimento' },
		data: { rotulo: 'Data da solicitação', grupo: 'Datas', tipo: 'data', dado: 'data', ordem: 'data' },
		data_prevista: { rotulo: 'Data prevista', grupo: 'Datas', tipo: 'data', dado: 'data_prevista', ordem: 'data_prevista' },
		get urgente() { return { rotulo: 'Urgente', grupo: 'Datas', tipo: 'sn', sql: `IF(${SQL.urgenteU()}, 'S', 'N')` }; },
		justificativa_urgencia: { rotulo: 'Justificativa da urgência', grupo: 'Datas', tipo: 'texto', dado: 'justificativa_urgencia', ordem: false },
		observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', dado: 'observacao', ordem: false },
		motivo_rejeicao: { rotulo: 'Motivo da rejeição', grupo: 'Identificação', tipo: 'texto', dado: 'motivo_rejeicao', ordem: false },
		get retrabalho() { return retrabalho.coluna('u'); },
		codigo_produto: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', dado: 'produto', ordem: 'produto_codigo' },
		referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', dado: 'referencia', ordem: false },
		num_fabricante: { rotulo: 'Nº do fabricante', grupo: 'Produto', tipo: 'texto', dado: 'num_fabricante', ordem: false },
		get grupo_produto() { return { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(g.NOME) FROM ${P()}_publico.cad_pgru g WHERE u.tipo IN ('P', 'N') AND g.CODIGO = u.grupo_produto AND u.grupo_produto > 0)` }; },
		get marca() { return { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(m.DESCRICAO) FROM ${P()}_publico.cad_pmar m WHERE u.tipo = 'P' AND m.CODIGO = u.marca AND u.marca > 0)` }; },
		get estoque_empresa() { return { rotulo: 'Estoque na empresa', grupo: 'Produto', tipo: 'quantidade', sql: `ROUND(${SQL.estoqueEmpresa()}, 5)` }; },
		estoque_minimo: { rotulo: 'Estoque mínimo', grupo: 'Produto', tipo: 'quantidade', sql: "IF(u.tipo = 'P', NULLIF(u.estoque_min, 0), NULL)" },
		get ultimo_custo() { return { rotulo: 'Último custo', grupo: 'Produto', tipo: 'moeda', permissao: PERMISSAO_CUSTOS, sql: "IF(u.tipo = 'P', NULLIF(u.ult_custo, 0), NULL)" }; },
		get outras_aguardando() { return { rotulo: 'Outras aguardando do mesmo item', grupo: 'Identificação', tipo: 'quantidade', sql: `NULLIF(${SQL.outrasAguardando()}, 0)` }; },
		get dias_aguardando() { return { rotulo: 'Dias aguardando', grupo: 'Datas', tipo: 'quantidade', sql: SQL.diasAguardando() }; },
		get cotacao_situacao() {
			return { rotulo: 'Situação da cotação', grupo: 'Cotação', tipo: 'texto', ordem: false,
				sql: `(SELECT CASE c.SITUACAO WHEN 'EA' THEN 'Em aberto' WHEN 'AP' THEN 'Aprovada' WHEN 'RE' THEN 'Cancelada' ELSE c.SITUACAO END
					FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = ${SQL.cotacaoU()})` };
		},
		get solicitante_codigo() { return { rotulo: 'Código do solicitante', grupo: 'Identificação', tipo: 'numero', sql: 'NULLIF(u.solicitante, 0)' }; },
		get nome_solicitante_completo() { return { rotulo: 'Nome completo do solicitante', grupo: 'Identificação', tipo: 'texto', ordem: false, sql: nomeColaborador('u.solicitante') }; },

		// Serviço
		codigo_servico: { rotulo: 'Código do serviço', grupo: 'Serviço', tipo: 'numero', dado: 'servico', ordem: false },
		get grupo_servico() { return { rotulo: 'Grupo do serviço', grupo: 'Serviço', tipo: 'texto', sql: `(SELECT TRIM(gs.NOME) FROM ${P()}_publico.cad_sgru gs WHERE u.tipo = 'S' AND gs.CODIGO = u.grupo_servico AND u.grupo_servico > 0)` }; },
		escopo: { rotulo: 'Escopo do serviço', grupo: 'Serviço', tipo: 'texto', dado: 'escopo', ordem: false },
		local_execucao: { rotulo: 'Local de execução', grupo: 'Serviço', tipo: 'texto', dado: 'local_execucao', ordem: false },
		get setor_execucao() { return { rotulo: 'Setor de execução', grupo: 'Serviço', tipo: 'texto', sql: `(SELECT TRIM(st.NOME) FROM ${P()}_principal.setores st WHERE u.tipo = 'S' AND st.CODIGO = u.setor_execucao AND u.setor_execucao > 0)` }; },
		get centro_custo() { return { rotulo: 'Centro de custo', grupo: 'Serviço', tipo: 'texto', sql: `(SELECT TRIM(ct.NOME) FROM ${P()}_principal.centro_custo ct WHERE u.tipo = 'S' AND ct.CODIGO = u.centro_custo AND u.centro_custo > 0)` }; },
		nao_cadastrado: { rotulo: 'Serviço não cadastrado', grupo: 'Serviço', tipo: 'sn', sql: "IF(u.tipo = 'S', u.nao_cadastrado, NULL)" },
		sem_cadastro: { rotulo: 'Sem cadastro', grupo: 'Identificação', tipo: 'sn', sql: SQL_SEM_CADASTRO },
		especificacao: { rotulo: 'Especificação (produto sem cadastro)', grupo: 'Produto', tipo: 'texto', dado: 'especificacao', ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Urgentes aguardando ou em compra', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['W', 'C'] }, { campo: 'urgente', operador: 'sim' }] } },
	{ nome: 'Em compra com a previsão de entrega vencida', definicao: { op: 'E', itens: [{ campo: 'previsao_entrega', operador: 'vencida' }] } },
	{ nome: 'Em compra recebidas em parte', definicao: { op: 'E', itens: [{ campo: 'recebido_parcial', operador: 'sim' }] } },
	{ nome: 'Voltaram a aguardar (pedido cancelado, reprovado ou baixado sem entrada)', definicao: { op: 'E', itens: [{ campo: 'compra_desfeita', operador: 'sim' }] } },
	{ nome: 'Atendidas pelo faturamento nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_atendimento', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Aguardando com a data esperada vencida', definicao: { op: 'E', itens: [{ campo: 'data_expec_receb', operador: 'vencida' }] } },
	{ nome: 'Aguardando sem cotação', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['W'] }, { campo: 'em_cotacao', operador: 'nao' }] } },
	{ nome: 'Serviços não cadastrados (associar ao cadastro)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['W'] }, { campo: 'nao_cadastrado', operador: 'sim' }] } },
	{ nome: 'Itens sem cadastro aguardando (produto ou serviço)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['W'] }, { campo: 'sem_cadastro', operador: 'sim' }] } },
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
		const [empresas, colaboradores, grupos, marcas, servicos, gruposServico, setores, centros] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${P()}_principal.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
				FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(APLICACAO), IF(ATIVO = 'N', ' (inativo)', '')) texto FROM ${pub}.cad_serv ORDER BY ATIVO = 'N', APLICACAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_sgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(TRIM(NOME), ' (empresa ', FILIAL, ')') texto FROM ${P()}_principal.setores ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${P()}_principal.centro_custo ORDER BY NOME`).catch(() => []),
		]);
		const opcoes = {
			tipo: doMapa(TIPOS), situacao: doMapa(SITUACOES), situacao_gravada: doMapa({ W: 'Aguardando', A: 'Atendida', R: 'Rejeitada' }),
			compra_tipo: doMapa({ O: 'Orçamento', P: 'Pedido' }), compra_situacao: doMapa(SITUACOES_COMPRA), geracao: doMapa(GERACOES), filial: empresas, solicitante: colaboradores, grupo_produto: grupos, marca: marcas,
			servico: servicos, grupo_servico: gruposServico, setor_execucao: setores, centro_custo: centros,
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

module.exports = { campos, colunas, permitido, catalogo, SQL, PERMISSAO_CUSTOS, TIPOS };
