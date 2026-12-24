const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const caracteristicas = require('../../services/ppcp/caracteristicas_producao');

/*
 * Filtro avançado e colunas da grid da listagem de Ordens de produção (PPCP > Ordens de produção do SAX Web,
 * controllers/ppcp/ordens_producao_consulta.js). As expressões usam o apelido "p" (producoes, banco _producao).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos na tela.
 *
 * Situação mostrada (como a consulta do desktop só tem Aberta/Encerrada, a web detalha a aberta pelas operações,
 * tabela apontamento): E = Encerrada; N = Em andamento (alguma operação em andamento ou já finalizada);
 * P = Pausada (operação pausada e nenhuma em andamento); A = Não iniciada. "Atrasada": aberta com a previsão vencida.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });

const SITUACOES = { A: 'Não iniciada', N: 'Em andamento', P: 'Pausada', E: 'Encerrada' };

const OPERACAO_EM = (situacao) => `EXISTS (SELECT 1 FROM apontamento a WHERE a.PRODUCAO = p.CODIGO AND a.SITUACAO = '${situacao}')`;
const SITUACAO = `(CASE WHEN p.SITUACAO = 'E' THEN 'E' WHEN ${OPERACAO_EM('EM ANDAMENTO')} THEN 'N' WHEN ${OPERACAO_EM('PAUSADA')} THEN 'P' WHEN ${OPERACAO_EM('FINALIZADO')} THEN 'N' ELSE 'A' END)`;
const ATRASADA = "(p.SITUACAO = 'A' AND p.PREVISAO > '1900-01-01' AND p.PREVISAO < NOW())";
const ATRASADA_SN = `IF(${ATRASADA}, 'S', 'N')`;
const OPS_TOTAL = '(SELECT COUNT(*) FROM apontamento a WHERE a.PRODUCAO = p.CODIGO)';
const OPS_CONCLUIDAS = "(SELECT COUNT(*) FROM apontamento a WHERE a.PRODUCAO = p.CODIGO AND a.SITUACAO = 'FINALIZADO')";
// Produzido: o que a última operação (maior prioridade) já apontou; perdido: a soma das perdas de todas as operações
const PRODUZIDO = `(SELECT COALESCE(SUM(d.PRODUZIDO), 0) FROM apontamento a JOIN apontamento_detalhe d ON d.LIG_ID_OPERACAO = a.COD_BARRAS
	WHERE a.PRODUCAO = p.CODIGO AND a.PRIORIDADE = (SELECT MAX(x.PRIORIDADE) FROM apontamento x WHERE x.PRODUCAO = p.CODIGO))`;
const PERDIDO = '(SELECT COALESCE(SUM(d.PERDIDO), 0) FROM apontamento a JOIN apontamento_detalhe d ON d.LIG_ID_OPERACAO = a.COD_BARRAS WHERE a.PRODUCAO = p.CODIGO)';
const OPERACAO_ATUAL = `(SELECT COALESCE(NULLIF(CONVERT(TRIM(o.DESCRICAO) USING utf8mb4), ''), CONCAT('Operação ', a.PRIORIDADE)) FROM apontamento a
	LEFT JOIN operacao_producao o ON o.COD_BARRAS = a.COD_BARRAS AND o.PRODUCAO = a.PRODUCAO
	WHERE a.PRODUCAO = p.CODIGO AND a.SITUACAO <> 'FINALIZADO' AND p.SITUACAO = 'A' ORDER BY a.PRIORIDADE LIMIT 1)`;
// Células de trabalho das operações da ordem (operacao_producao.COD_CELULA_TER), sem repetir e na ordem do roteiro
const CELULAS = `(SELECT GROUP_CONCAT(DISTINCT TRIM(ce.NOME) ORDER BY o.SEQUENCIA, o.Id SEPARATOR ', ')
	FROM operacao_producao o JOIN celulas_trab ce ON ce.CODIGO = o.COD_CELULA_TER WHERE o.PRODUCAO = p.CODIGO)`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d %H:%i'), NULL)`;
const PRODUTO = (coluna) => () => `(SELECT pr.${coluna} FROM ${PUB()}.cad_prod pr WHERE pr.CODIGO = p.PRODUTO)`;
const RESPONSAVEL = () => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = p.PRODUCAO_USUARIO_ID)`;
const EMPRESA = () => `(SELECT CONCAT(e.FILIAL, ' - ', COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ)) FROM ${PRI()}.empresas e WHERE e.FILIAL = p.FILIAL)`;
const PEDIDOS = () => `(SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(o.ID_INTERNA, 0), pp.PEDIDO) ORDER BY pp.PEDIDO SEPARATOR ', ')
	FROM ped_prod pp LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO WHERE pp.PRODUCAO = p.CODIGO AND pp.PEDIDO > 0)`;
const CLIENTES = () => `(SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME) SEPARATOR ', ')
	FROM ped_prod pp JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE WHERE pp.PRODUCAO = p.CODIGO)`;
// Vendedor do pedido (cad_orca.VENDEDOR), pelo apelido como no relatório "Produções por período" do desktop
const VENDEDORES = () => `(SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) SEPARATOR ', ')
	FROM ped_prod pp JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO JOIN ${PUB()}.cad_vend v ON v.CODIGO = o.VENDEDOR WHERE pp.PRODUCAO = p.CODIGO)`;
const SETOR_ACABADO = () => `(SELECT TRIM(s.NOME) FROM ${PRI()}.setores s WHERE s.CODIGO = p.SETOR_PRODUTO_ACABADO_ID)`;

/*
 * Características da ordem (producao.carac_prod, services/ppcp/caracteristicas_producao.js), como a tela mostra:
 * "Comprimento: 1.180 MM", "Cor: Preto fosco". As do tipo texto dependem de VALOR_TEXTO (textoNaBase, conferida em
 * permitido()); sem a coluna na base, só entram as do tipo número.
 */
const UTF8 = (expr) => `CONVERT(TRIM(${expr}) USING utf8mb4)`; // os textos do banco são latin1 e não se misturam com o FORMAT
const NUMERO_CARAC = "TRIM(TRAILING ',' FROM TRIM(TRAILING '0' FROM FORMAT(cp.VALOR, 7, 'de_DE')))";
const VALOR_CARAC = () => (caracteristicas.textoNaBase() ? `IF(c.TIPO = 'TEXTO', IFNULL(${UTF8('cp.VALOR_TEXTO')}, ''), ${NUMERO_CARAC})` : NUMERO_CARAC);
const UNIDADE_CARAC = `IF(TRIM(c.UNIDADE) = '' OR (c.TIPO = 'TEXTO' AND TRIM(c.UNIDADE) IN ('UN', 'UND')), '', CONCAT(' ', ${UTF8('c.UNIDADE')}))`;
const TEXTO_CARAC = () => `CONCAT(${UTF8('c.DESCRICAO')}, ': ', ${VALOR_CARAC()}, ${UNIDADE_CARAC})`;
const DE_CARAC = () => `FROM carac_prod cp JOIN ${PUB()}.caracteristicas c ON c.CODIGO = cp.CARAC
	WHERE cp.PRODUCAO = p.CODIGO${caracteristicas.textoNaBase() ? '' : " AND COALESCE(c.TIPO, 'NUMERO') <> 'TEXTO'"}`;
const CARACTERISTICAS = () => `(SELECT GROUP_CONCAT(${TEXTO_CARAC()} ORDER BY cp.ITEM, cp.CARAC SEPARATOR '; ') ${DE_CARAC()})`;
const IMAGENS = () => `(SELECT COUNT(*) FROM ${PUB()}.fotos_producao f WHERE f.PRODUCAO = p.CODIGO)`;
// Separar estoque (424.05): lotes separados para os componentes (SEQUENCIA = ajuste_empenho.ITEM), até o encerramento
const SEPARADOS = () => `(SELECT COUNT(DISTINCT l.SEQUENCIA) FROM ${PRI()}.lotes_series_orca l WHERE l.LIG_ID_PRODUCAO = p.CODIGO AND l.QTDE_SEPARADA > 0)`;
// Encerrado parcialmente: o que a última operação apontou e já entrou no estoque, como quantidadeEntrada() do encerramento
const PARCIAL = PRODUZIDO.replace('WHERE a.PRODUCAO', "WHERE d.ENCERRAMENTO_PARCIAL = 'S' AND a.PRODUCAO");

/** Campos do filtro avançado. */
function campos() {
	return {
		// Ordem
		codigo: { rotulo: 'Número da ordem', grupo: 'Ordem', tipo: 'numero', sql: 'p.CODIGO' },
		cod_producao: { rotulo: 'Código da produção', grupo: 'Ordem', tipo: 'texto', sql: 'p.COD_PRODUCAO' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'lista', valorTexto: true, sql: SITUACAO },
		atrasada: { rotulo: 'Atrasada (previsão vencida)', grupo: 'Ordem', tipo: 'sn', sql: ATRASADA_SN },
		urgente: { rotulo: 'Urgente', grupo: 'Ordem', tipo: 'sn', sql: "IF(p.URGENTE = 'S', 'S', 'N')" },
		filial: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'lista', sql: 'p.FILIAL' },
		responsavel: { rotulo: 'Responsável', grupo: 'Ordem', tipo: 'lista', sql: 'p.PRODUCAO_USUARIO_ID', semValor: '(IFNULL(p.PRODUCAO_USUARIO_ID, 0) = 0)' },
		lote: { rotulo: 'Lote', grupo: 'Ordem', tipo: 'texto', sql: 'p.LOTE' },
		lote_producao: { rotulo: 'Lote de produção', grupo: 'Ordem', tipo: 'numero', sql: 'p.LOTE_PRODUCAO' },
		setor_acabado: { rotulo: 'Setor do produto acabado', grupo: 'Ordem', tipo: 'lista', sql: 'p.SETOR_PRODUTO_ACABADO_ID', semValor: '(IFNULL(p.SETOR_PRODUTO_ACABADO_ID, 0) = 0)' },
		observacoes: { rotulo: 'Observações', grupo: 'Ordem', tipo: 'texto', sql: 'p.OBSERVACOES' },

		// Produto
		get produto() { return { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: PRODUTO('DESCRICAO')() }; },
		produto_codigo: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', sql: 'p.PRODUTO' },
		get referencia() { return { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: PRODUTO('NUM_ORIGINAL')() }; },
		get grupo_produto() { return { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'lista', sql: PRODUTO('GRUPO')() }; },
		quantidade: { rotulo: 'Quantidade a produzir', grupo: 'Produto', tipo: 'numero', sql: 'p.QUANTIDADE' },

		// Características: o texto procura em cada uma (nome, valor ou os dois), com ou sem o ponto de milhar
		get caracteristicas() {
			return {
				rotulo: 'Características (nome ou valor)', grupo: 'Características e imagens', tipo: 'texto', sql: CARACTERISTICAS(),
				ajuda: 'Procura em cada característica da ordem, ex.: "Preto fosco", "Comprimento: 1180" ou "Cor".',
				semValor: `(NOT EXISTS (SELECT 1 ${DE_CARAC()}))`,
				algumTexto: (condicao) => `EXISTS (SELECT 1 ${DE_CARAC()}
					AND (${[TEXTO_CARAC(), VALOR_CARAC(), `REPLACE(${TEXTO_CARAC()}, '.', '')`, `REPLACE(${VALOR_CARAC()}, '.', '')`].map(condicao).join(' OR ')}))`,
			};
		},
		caracteristica_valor: {
			rotulo: 'Valor de uma característica', grupo: 'Características e imagens', tipo: 'numero', parametro: { rotulo: 'Nome da característica' }, semRegistroFora: true,
			ajuda: 'Só as características do tipo número. A ordem que não tem a característica fica de fora.',
			sql: (codigo) => `(SELECT MAX(cp.VALOR) FROM carac_prod cp WHERE cp.PRODUCAO = p.CODIGO AND cp.CARAC = ${codigo})`,
		},
		get com_imagens() { return { rotulo: 'Com imagens ou PDF', grupo: 'Características e imagens', tipo: 'sn', sql: `IF(${IMAGENS()} > 0, 'S', 'N')` }; },

		// Andamento
		ops_total: { rotulo: 'Quantidade de operações', grupo: 'Andamento', tipo: 'numero', sql: OPS_TOTAL },
		ops_concluidas: { rotulo: 'Operações finalizadas', grupo: 'Andamento', tipo: 'numero', sql: OPS_CONCLUIDAS },
		celula: {
			rotulo: 'Célula de trabalho', grupo: 'Andamento', tipo: 'lista', sql: 'p.CODIGO',
			emLista: (valores) => `EXISTS (SELECT 1 FROM operacao_producao o WHERE o.PRODUCAO = p.CODIGO AND o.COD_CELULA_TER IN (${valores}))`,
			semValor: '(NOT EXISTS (SELECT 1 FROM operacao_producao o WHERE o.PRODUCAO = p.CODIGO AND o.COD_CELULA_TER > 0))',
		},
		produzido: { rotulo: 'Quantidade produzida (última operação)', grupo: 'Andamento', tipo: 'numero', sql: PRODUZIDO },
		perdido: { rotulo: 'Quantidade perdida', grupo: 'Andamento', tipo: 'numero', sql: PERDIDO },
		com_apontamento: { rotulo: 'Com apontamentos', grupo: 'Andamento', tipo: 'sn', sql: "IF(EXISTS (SELECT 1 FROM apontamento_detalhe d JOIN apontamento a ON a.COD_BARRAS = d.LIG_ID_OPERACAO WHERE a.PRODUCAO = p.CODIGO), 'S', 'N')" },

		get com_separacao() { return { rotulo: 'Com estoque separado', grupo: 'Andamento', tipo: 'sn', sql: `IF(${SEPARADOS()} > 0, 'S', 'N')` }; },
		com_parcial: { rotulo: 'Com encerramento parcial', grupo: 'Andamento', tipo: 'sn', sql: `IF(${PARCIAL} > 0, 'S', 'N')` },
		encerrado_parcial: { rotulo: 'Quantidade encerrada parcialmente', grupo: 'Andamento', tipo: 'numero', sql: PARCIAL },

		// Datas
		inicio: { rotulo: 'Início', grupo: 'Datas', tipo: 'data', sql: 'DATE(p.INICIO)' },
		previsao: { rotulo: 'Previsão de término', grupo: 'Datas', tipo: 'data', sql: 'DATE(p.PREVISAO)' },
		termino: { rotulo: 'Término (encerramento)', grupo: 'Datas', tipo: 'data', sql: 'DATE(p.TERMINO)' },

		// Pedidos de origem
		com_pedido: { rotulo: 'Com pedido de origem', grupo: 'Pedidos de origem', tipo: 'sn', sql: "IF(EXISTS (SELECT 1 FROM ped_prod pp WHERE pp.PRODUCAO = p.CODIGO AND pp.PEDIDO > 0), 'S', 'N')" },
		get cliente() { return { rotulo: 'Cliente do pedido', grupo: 'Pedidos de origem', tipo: 'texto', sql: `IFNULL(${CLIENTES()}, '')` }; },
		get vendedor() { return { rotulo: 'Vendedor do pedido', grupo: 'Pedidos de origem', tipo: 'texto', sql: `IFNULL(${VENDEDORES()}, '')` }; },
		// Projeto (obra) do pedido de origem: cad_orca.ID_PROJETO ou PROJETO_SERVICO_ID, o mesmo vínculo da carteira de
		// projetos (controllers/geral/projeto_resumo.js sqlOps); usado pelo "Ver as OPs" da tela inicial de Projetos
		projeto: {
			rotulo: 'Projeto (obra) do pedido', grupo: 'Pedidos de origem', tipo: 'lista', sql: 'p.CODIGO',
			emLista: (valores) => `EXISTS (SELECT 1 FROM ped_prod pp JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO WHERE pp.PRODUCAO = p.CODIGO AND (o.ID_PROJETO IN (${valores}) OR o.PROJETO_SERVICO_ID IN (${valores})))`,
			get semValor() { return `(NOT EXISTS (SELECT 1 FROM ped_prod pp JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO WHERE pp.PRODUCAO = p.CODIGO AND (o.ID_PROJETO > 0 OR o.PROJETO_SERVICO_ID > 0)))`; },
		},
	};
}

/** Projetos (obras) dos pedidos de origem da OP, para a coluna da grid. */
const PROJETOS = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(pj.DESCRICAO) ORDER BY pj.DESCRICAO SEPARATOR ', ')
	FROM ped_prod pp JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO JOIN ${PUB()}.projeto pj ON pj.ID_PROJETO IN (o.ID_PROJETO, o.PROJETO_SERVICO_ID)
	WHERE pp.PRODUCAO = p.CODIGO AND pj.ID_PROJETO > 0)`;

/*
 * Colunas da grid: as que têm `dado` já vêm na listagem; as com `sql` entram só quando escolhidas.
 */
function colunas() {
	return {
		ordem: { rotulo: 'Ordem', tipo: 'ordem', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto_op', padrao: true, dado: 'produto_descricao', ordem: 'produto_descricao' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Produto', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'situacao_op', padrao: true, dado: 'situacao_calc', ordem: 'situacao_calc' },
		progresso: { rotulo: 'Operações', grupo: 'Andamento', tipo: 'progresso', padrao: true, dado: 'ops_concluidas', ordem: false },
		inicio: { rotulo: 'Início', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'inicio', ordem: 'inicio' },
		previsao: { rotulo: 'Previsão', grupo: 'Datas', tipo: 'previsao', padrao: true, dado: 'previsao', ordem: 'previsao' },

		termino: { rotulo: 'Término', grupo: 'Datas', tipo: 'data', dado: 'termino', ordem: 'termino' },
		cod_producao: { rotulo: 'Código da produção', grupo: 'Ordem', tipo: 'texto', dado: 'cod_producao', ordem: 'cod_producao' },
		urgente: { rotulo: 'Urgente', grupo: 'Ordem', tipo: 'sn', dado: 'urgente', ordem: 'urgente' },
		get empresa() { return { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'texto', sql: EMPRESA() }; },
		responsavel: { rotulo: 'Responsável', grupo: 'Ordem', tipo: 'texto', dado: 'responsavel_nome', ordem: 'responsavel_nome' },
		lote: { rotulo: 'Lote', grupo: 'Ordem', tipo: 'texto', sql: "NULLIF(TRIM(p.LOTE), '')" },
		lote_producao: { rotulo: 'Lote de produção', grupo: 'Ordem', tipo: 'numero', sql: 'NULLIF(p.LOTE_PRODUCAO, 0)' },
		get setor_acabado() { return { rotulo: 'Setor do produto acabado', grupo: 'Ordem', tipo: 'texto', sql: SETOR_ACABADO() }; },
		get referencia() { return { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', sql: `NULLIF(TRIM(${PRODUTO('NUM_ORIGINAL')()}), '')` }; },
		get grupo_produto() { return { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(g.NOME) FROM ${PUB()}.cad_prod pr JOIN ${PUB()}.cad_pgru g ON g.CODIGO = pr.GRUPO WHERE pr.CODIGO = p.PRODUTO)` }; },
		operacao_atual: { rotulo: 'Operação atual', grupo: 'Andamento', tipo: 'texto', sql: OPERACAO_ATUAL },
		celulas: { rotulo: 'Célula de trabalho', grupo: 'Andamento', tipo: 'texto', sql: CELULAS },
		produzido: { rotulo: 'Produzido', grupo: 'Andamento', tipo: 'quantidade', sql: PRODUZIDO },
		perdido: { rotulo: 'Perdido', grupo: 'Andamento', tipo: 'quantidade', sql: `NULLIF(${PERDIDO}, 0)` },
		encerrado_parcial: { rotulo: 'Encerrado parcialmente', grupo: 'Andamento', tipo: 'quantidade', sql: `NULLIF(${PARCIAL}, 0)` },
		get separados() { return { rotulo: 'Componentes separados', grupo: 'Andamento', tipo: 'numero', sql: `NULLIF(${SEPARADOS()}, 0)` }; },
		get caracteristicas() { return { rotulo: 'Características', grupo: 'Características e imagens', tipo: 'texto', sql: CARACTERISTICAS(), ordem: false }; },
		get imagens() { return { rotulo: 'Imagens', grupo: 'Características e imagens', tipo: 'numero', sql: `NULLIF(${IMAGENS()}, 0)` }; },
		get pedidos() { return { rotulo: 'Pedidos de origem', grupo: 'Pedidos de origem', tipo: 'texto', sql: PEDIDOS(), ordem: false }; },
		get clientes() { return { rotulo: 'Clientes', grupo: 'Pedidos de origem', tipo: 'texto', sql: CLIENTES(), ordem: false }; },
		get vendedores() { return { rotulo: 'Vendedores', grupo: 'Pedidos de origem', tipo: 'texto', sql: VENDEDORES(), ordem: false }; },
		get projetos() { return { rotulo: 'Projetos (obras)', grupo: 'Pedidos de origem', tipo: 'texto', sql: PROJETOS(), ordem: false }; },
		observacoes: { rotulo: 'Observações', grupo: 'Ordem', tipo: 'texto', sql: "NULLIF(TRIM(CAST(LEFT(p.OBSERVACOES, 200) AS CHAR)), '')", ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Atrasadas', definicao: { op: 'E', itens: [{ campo: 'atrasada', operador: 'sim' }] } },
	{ nome: 'Urgentes em aberto', definicao: { op: 'E', itens: [{ campo: 'urgente', operador: 'sim' }, { campo: 'situacao', operador: 'nao_em', valor: ['E'] }] } },
	{ nome: 'Pausadas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['P'] }] } },
	{ nome: 'Abertas sem apontamento', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'nao_em', valor: ['E'] }, { campo: 'com_apontamento', operador: 'nao' }] } },
	{ nome: 'Abertas com encerramento parcial', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'nao_em', valor: ['E'] }, { campo: 'com_parcial', operador: 'sim' }] } },
	{ nome: 'Encerradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'termino', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. Confere antes se a base tem as características de texto (CARACTERISTICAS). */
async function permitido() {
	await caracteristicas.temTexto();
	return () => true;
}

/** GET /ordens_producao/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [empresas, usuarios, setores, grupos, celulas, projetos, caracs] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
				FROM ${PUB()}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PRI()}.setores ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativa)'), TRIM(NOME)) texto FROM celulas_trab ORDER BY ATIVO = 'N', NOME`).catch(() => []),
			consultar(`SELECT ID_PROJETO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativo)'), TRIM(DESCRICAO)) texto
				FROM ${PUB()}.projeto WHERE ID_PROJETO > 0 AND TRIM(DESCRICAO) <> '' ORDER BY ATIVO = 'N', DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(TRIM(DESCRICAO), IF(TRIM(UNIDADE) = '', '', CONCAT(' (', TRIM(UNIDADE), ')'))) texto
				FROM ${PUB()}.caracteristicas WHERE COALESCE(TIPO, 'NUMERO') <> 'TEXTO' ORDER BY DESCRICAO, CODIGO`).catch(() => []),
		]);
		const opcoes = {
			filial: empresas, responsavel: usuarios, setor_acabado: setores, grupo_produto: grupos, celula: celulas, projeto: projetos,
			situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.map((c) => (c.campo === 'caracteristica_valor' ? { ...c, parametro: { ...c.parametro, opcoes: caracs } } : c))
			.filter((c) => !c.parametro || c.parametro.opcoes.length)
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de ordens de produção:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, SITUACOES,
	sql: { SITUACAO, ATRASADA, OPS_TOTAL, OPS_CONCLUIDAS, PRODUZIDO, PERDIDO, OPERACAO_ATUAL, CELULAS, RESPONSAVEL, EMPRESA, PEDIDOS, CLIENTES, VENDEDORES, CARACTERISTICAS, IMAGENS, SEPARADOS, PARCIAL, dataSql },
};
