const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid da listagem de PPCP > Operações/Apontamentos (consulta de operações do desktop,
 * TFRM_ConsultaOperacao / Tdm_operacao.ConsultaListaRegistro), controllers/ppcp/operacoes_apontamento.js.
 * Base: uma linha por etapa da OP (operacao_producao "op"), com a OP ("p") e o cabeçalho do apontamento da etapa ("a":
 * a primeira linha de apontamento da operação — o apontamento em lote antigo gravava uma linha por evento).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos na tela.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });

// Situações do apontamento (as do desktop) e as da OP
const SITUACOES = { 'NAO INICIADA': 'Não iniciada', 'EM ANDAMENTO': 'Em andamento', PAUSADA: 'Pausada', FINALIZADO: 'Finalizada' };
const SITUACOES_OP = { A: 'Aberta', E: 'Encerrada' };

const JOIN_APONTAMENTO = 'LEFT JOIN apontamento a ON a.ID_REGISTRO = (SELECT MIN(x.ID_REGISTRO) FROM apontamento x WHERE x.OPERACAO_PRODUCAO_ID = op.ID)';
// Situação da operação: a do apontamento; sem apontamento, a da etapa (vocabulário de operacao_producao) convertida
const SITUACAO = `COALESCE(NULLIF(UPPER(TRIM(a.SITUACAO)), ''), CASE UPPER(TRIM(op.SITUACAO)) WHEN 'FINALIZADA' THEN 'FINALIZADO' WHEN 'PAUSADO' THEN 'PAUSADA'
	WHEN 'EM ANDAMENTO' THEN 'EM ANDAMENTO' ELSE 'NAO INICIADA' END)`;
const PRODUZIDO = '(SELECT COALESCE(SUM(d.PRODUZIDO), 0) FROM apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = op.COD_BARRAS)';
const PERDIDO = '(SELECT COALESCE(SUM(d.PERDIDO), 0) FROM apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = op.COD_BARRAS)';
const ENTRADAS = '(SELECT COALESCE(SUM(e.QUANTIDADE), 0) FROM apontamento_entrada e WHERE e.LIG_ID_OPERACAO = op.COD_BARRAS)';
const PAUSA_ABERTA = "IF(EXISTS (SELECT 1 FROM apontamento_parada x WHERE x.LIG_ID_OPERACAO = op.COD_BARRAS AND x.HORA_FIM IS NULL), 'S', 'N')";
// Etapa atual: a primeira operação ainda não finalizada da OP
const ETAPA_ATUAL = `(${SITUACAO} <> 'FINALIZADO' AND op.SEQUENCIA = (SELECT MIN(o2.SEQUENCIA) FROM operacao_producao o2
	LEFT JOIN apontamento a2 ON a2.ID_REGISTRO = (SELECT MIN(x.ID_REGISTRO) FROM apontamento x WHERE x.OPERACAO_PRODUCAO_ID = o2.ID)
	WHERE o2.PRODUCAO = op.PRODUCAO AND COALESCE(NULLIF(UPPER(TRIM(a2.SITUACAO)), ''), IF(UPPER(TRIM(o2.SITUACAO)) = 'FINALIZADA', 'FINALIZADO', 'X')) <> 'FINALIZADO'))`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d %H:%i'), NULL)`;
const INICIO_REAL = "IF(a.DATA_INICIO > '1900-01-01' AND UPPER(TRIM(a.SITUACAO)) <> 'NAO INICIADA', TIMESTAMP(a.DATA_INICIO, a.HORA_INICIO), NULL)";
const TERMINO_REAL = "IF(a.DATA_TERMINO > '1900-01-01' AND UPPER(TRIM(a.SITUACAO)) = 'FINALIZADO', TIMESTAMP(a.DATA_TERMINO, a.HORA_TERMINO), NULL)";
const PEDIDO = () => `(SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(o.ID_INTERNA, 0), pp.PEDIDO) ORDER BY pp.PEDIDO SEPARATOR ', ')
	FROM ped_prod pp LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO WHERE pp.PRODUCAO = p.CODIGO AND pp.PEDIDO > 0)`;
const PROJETO_ID = () => `(SELECT o.ID_PROJETO FROM ped_prod pp JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO WHERE pp.PRODUCAO = p.CODIGO AND o.ID_PROJETO > 0 LIMIT 1)`;
const PROJETO = () => `(SELECT TRIM(pj.DESCRICAO) FROM ${PUB()}.projeto pj WHERE pj.ID_PROJETO = ${PROJETO_ID()})`;
const CLIENTE = () => `(SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME) SEPARATOR ', ')
	FROM ped_prod pp JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE WHERE pp.PRODUCAO = p.CODIGO)`;
const EMPRESA = () => `(SELECT CONCAT(e.FILIAL, ' - ', COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ)) FROM ${PRI()}.empresas e WHERE e.FILIAL = p.FILIAL)`;
const RESPONSAVEL = () => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = p.PRODUCAO_USUARIO_ID)`;
const PRODUTO = (coluna) => `(SELECT pr.${coluna} FROM ${PUB()}.cad_prod pr WHERE pr.CODIGO = p.PRODUTO)`;

/** Campos do filtro avançado (qualquer campo útil, inclusive os que não aparecem na grid). */
function campos() {
	return {
		// Operação
		situacao: { rotulo: 'Situação da operação', grupo: 'Operação', tipo: 'lista', valorTexto: true, sql: SITUACAO },
		etapa_atual: { rotulo: 'É a etapa atual da ordem', grupo: 'Operação', tipo: 'sn', sql: `IF(${ETAPA_ATUAL}, 'S', 'N')` },
		cod_barras: { rotulo: 'Código de barras da operação', grupo: 'Operação', tipo: 'texto', sql: 'op.COD_BARRAS' },
		operacao: { rotulo: 'Descrição da operação', grupo: 'Operação', tipo: 'texto', sql: 'op.DESCRICAO' },
		operacao_codigo: { rotulo: 'Código da operação', grupo: 'Operação', tipo: 'numero', sql: 'COALESCE(NULLIF(a.OPERACAO, 0), op.CODIGO_OP)' },
		prioridade: { rotulo: 'Prioridade (ordem no roteiro)', grupo: 'Operação', tipo: 'numero', sql: 'op.SEQUENCIA' },
		celula: { rotulo: 'Célula de trabalho', grupo: 'Operação', tipo: 'lista', sql: 'op.COD_CELULA_TER', semValor: '(IFNULL(op.COD_CELULA_TER, 0) = 0)' },
		celula_externa: { rotulo: 'Célula externa (terceirizada)', grupo: 'Operação', tipo: 'sn', sql: "IF(EXISTS (SELECT 1 FROM celulas_trab ct WHERE ct.CODIGO = op.COD_CELULA_TER AND ct.TIPO = 'E'), 'S', 'N')" },
		recurso: { rotulo: 'Recurso', grupo: 'Operação', tipo: 'lista', sql: 'op.COD_RECURSO', semValor: '(IFNULL(op.COD_RECURSO, 0) = 0)' },
		pausa_aberta: { rotulo: 'Com pausa em andamento', grupo: 'Operação', tipo: 'sn', sql: PAUSA_ABERTA },
		observacao: { rotulo: 'Observação do apontamento', grupo: 'Operação', tipo: 'texto', sql: 'a.OBSERVACAO' },

		// Andamento
		tempo_previsto_min: { rotulo: 'Tempo previsto (minutos)', grupo: 'Andamento', tipo: 'numero', sql: 'ROUND(IFNULL(TIME_TO_SEC(op.TEMPO_PREV), 0) / 60)' },
		tempo_gasto_min: { rotulo: 'Tempo realizado (minutos)', grupo: 'Andamento', tipo: 'numero', sql: 'ROUND(IFNULL(TIME_TO_SEC(a.TEMPO_GASTO), 0) / 60)' },
		produzido: { rotulo: 'Quantidade produzida', grupo: 'Andamento', tipo: 'numero', sql: PRODUZIDO },
		perdido: { rotulo: 'Quantidade perdida', grupo: 'Andamento', tipo: 'numero', sql: PERDIDO },
		entradas: { rotulo: 'Quantidade que deu entrada', grupo: 'Andamento', tipo: 'numero', sql: ENTRADAS },
		com_apontamento: { rotulo: 'Com apontamentos', grupo: 'Andamento', tipo: 'sn', sql: "IF(EXISTS (SELECT 1 FROM apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = op.COD_BARRAS), 'S', 'N')" },

		// Datas
		inicio_previsto: { rotulo: 'Início previsto', grupo: 'Datas', tipo: 'data', sql: 'DATE(op.DATA_INICIO)' },
		fim_previsto: { rotulo: 'Fim previsto', grupo: 'Datas', tipo: 'data', sql: 'DATE(op.DATA_FIM)' },
		inicio_real: { rotulo: 'Início real', grupo: 'Datas', tipo: 'data', sql: `DATE(${INICIO_REAL})` },
		termino_real: { rotulo: 'Término real', grupo: 'Datas', tipo: 'data', sql: `DATE(${TERMINO_REAL})` },

		// Ordem de produção
		producao: { rotulo: 'Número da ordem', grupo: 'Ordem de produção', tipo: 'numero', sql: 'p.CODIGO' },
		cod_producao: { rotulo: 'Código da produção', grupo: 'Ordem de produção', tipo: 'texto', sql: 'p.COD_PRODUCAO' },
		situacao_op: { rotulo: 'Situação da ordem', grupo: 'Ordem de produção', tipo: 'lista', valorTexto: true, sql: 'p.SITUACAO' },
		urgente: { rotulo: 'Ordem urgente', grupo: 'Ordem de produção', tipo: 'sn', sql: "IF(p.URGENTE = 'S', 'S', 'N')" },
		filial: { rotulo: 'Empresa', grupo: 'Ordem de produção', tipo: 'lista', sql: 'p.FILIAL' },
		responsavel: { rotulo: 'Responsável pela ordem', grupo: 'Ordem de produção', tipo: 'lista', sql: 'p.PRODUCAO_USUARIO_ID', semValor: '(IFNULL(p.PRODUCAO_USUARIO_ID, 0) = 0)' },
		quantidade_op: { rotulo: 'Quantidade da ordem', grupo: 'Ordem de produção', tipo: 'numero', sql: 'p.QUANTIDADE' },
		previsao_op: { rotulo: 'Previsão de término da ordem', grupo: 'Ordem de produção', tipo: 'data', sql: 'DATE(p.PREVISAO)' },

		// Produto
		get produto() { return { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: PRODUTO('DESCRICAO') }; },
		produto_codigo: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', sql: 'p.PRODUTO' },
		get referencia() { return { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: PRODUTO('NUM_ORIGINAL') }; },
		get grupo_produto() { return { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'lista', sql: PRODUTO('GRUPO') }; },

		// Pedido de origem
		com_pedido: { rotulo: 'Com pedido de origem', grupo: 'Pedido de origem', tipo: 'sn', sql: "IF(EXISTS (SELECT 1 FROM ped_prod pp WHERE pp.PRODUCAO = p.CODIGO AND pp.PEDIDO > 0), 'S', 'N')" },
		get cliente() { return { rotulo: 'Cliente do pedido', grupo: 'Pedido de origem', tipo: 'texto', sql: `IFNULL(${CLIENTE()}, '')` }; },
		get projeto() { return { rotulo: 'Projeto (obra)', grupo: 'Pedido de origem', tipo: 'lista', sql: `IFNULL(${PROJETO_ID()}, 0)` }; },
	};
}

/*
 * Colunas da grid: as que têm `dado` já vêm na listagem (as da consulta do desktop); as com `sql` entram só quando
 * escolhidas. `ordem` diz como ordenar.
 */
function colunas() {
	return {
		producao: { rotulo: 'Produção', tipo: 'ordem', fixa: true, padrao: true, dado: 'producao', ordem: 'producao' },
		// Como a consulta do desktop: código e descrição do produto, código e descrição da operação em colunas separadas
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'numero', padrao: true, dado: 'produto', ordem: 'produto' },
		produto_descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'produto_op', padrao: true, dado: 'produto_descricao', ordem: 'produto_descricao' },
		situacao: { rotulo: 'Situação', grupo: 'Operação', tipo: 'situacao_operacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		cod_barras: { rotulo: 'Cód. barras', grupo: 'Operação', tipo: 'texto', padrao: true, dado: 'cod_barras', ordem: 'cod_barras' },
		operacao: { rotulo: 'Operação', grupo: 'Operação', tipo: 'numero', padrao: true, dado: 'operacao_codigo', ordem: 'operacao_codigo' },
		operacao_descricao: { rotulo: 'Descrição da operação', grupo: 'Operação', tipo: 'texto', padrao: true, dado: 'operacao', ordem: 'operacao' },
		prioridade: { rotulo: 'Prioridade', grupo: 'Operação', tipo: 'numero', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		tempo_previsto: { rotulo: 'Previsto', grupo: 'Andamento', tipo: 'texto', padrao: true, dado: 'tempo_previsto', ordem: 'tempo_previsto' },
		tempo_gasto: { rotulo: 'Realizado', grupo: 'Andamento', tipo: 'texto', padrao: true, dado: 'tempo_gasto', ordem: 'tempo_gasto' },
		produzido: { rotulo: 'Produzido', grupo: 'Andamento', tipo: 'quantidade', padrao: true, dado: 'produzido', ordem: 'produzido' },
		perdido: { rotulo: 'Perdido', grupo: 'Andamento', tipo: 'quantidade', padrao: true, dado: 'perdido', ordem: 'perdido' },
		recurso: { rotulo: 'Recurso', grupo: 'Operação', tipo: 'texto', padrao: true, dado: 'recurso', ordem: 'recurso' },
		celula: { rotulo: 'Célula', grupo: 'Operação', tipo: 'texto', padrao: true, dado: 'celula', ordem: 'celula' },

		cod_producao: { rotulo: 'Código da produção', grupo: 'Ordem de produção', tipo: 'texto', dado: 'cod_producao', ordem: 'cod_producao' },
		situacao_op: { rotulo: 'Situação da ordem', grupo: 'Ordem de produção', tipo: 'situacao_op', dado: 'situacao_op', ordem: 'situacao_op' },
		quantidade_op: { rotulo: 'Quantidade da ordem', grupo: 'Ordem de produção', tipo: 'quantidade', dado: 'quantidade_op', ordem: 'quantidade_op' },
		inicio_previsto: { rotulo: 'Início previsto', grupo: 'Datas', tipo: 'data', dado: 'inicio_previsto', ordem: 'inicio_previsto' },
		fim_previsto: { rotulo: 'Fim previsto', grupo: 'Datas', tipo: 'data', dado: 'fim_previsto', ordem: 'fim_previsto' },
		inicio_real: { rotulo: 'Início real', grupo: 'Datas', tipo: 'data', dado: 'inicio_real', ordem: 'inicio_real' },
		termino_real: { rotulo: 'Término real', grupo: 'Datas', tipo: 'data', dado: 'termino_real', ordem: 'termino_real' },
		entradas: { rotulo: 'Entradas', grupo: 'Andamento', tipo: 'quantidade', sql: ENTRADAS },
		pausa_aberta: { rotulo: 'Pausa em andamento', grupo: 'Operação', tipo: 'sn', sql: PAUSA_ABERTA },
		observacao: { rotulo: 'Observação', grupo: 'Operação', tipo: 'texto', sql: "NULLIF(TRIM(CAST(LEFT(a.OBSERVACAO, 200) AS CHAR)), '')", ordem: false },
		get pedido() { return { rotulo: 'Pedido', grupo: 'Pedido de origem', tipo: 'texto', sql: PEDIDO(), ordem: false }; },
		get projeto() { return { rotulo: 'Projeto', grupo: 'Pedido de origem', tipo: 'texto', sql: PROJETO(), ordem: false }; },
		get cliente() { return { rotulo: 'Cliente', grupo: 'Pedido de origem', tipo: 'texto', sql: CLIENTE(), ordem: false }; },
		get empresa() { return { rotulo: 'Empresa', grupo: 'Ordem de produção', tipo: 'texto', sql: EMPRESA() }; },
		get responsavel() { return { rotulo: 'Responsável', grupo: 'Ordem de produção', tipo: 'texto', sql: RESPONSAVEL() }; },
		get referencia() { return { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', sql: `NULLIF(TRIM(${PRODUTO('NUM_ORIGINAL')}), '')` }; },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Etapas atuais em aberto', definicao: { op: 'E', itens: [{ campo: 'etapa_atual', operador: 'sim' }, { campo: 'situacao_op', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Pausadas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['PAUSADA'] }] } },
	{ nome: 'Em andamento', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['EM ANDAMENTO'] }] } },
	{ nome: 'Terceirizadas em aberto', definicao: { op: 'E', itens: [{ campo: 'celula_externa', operador: 'sim' }, { campo: 'situacao', operador: 'nao_em', valor: ['FINALIZADO'] }] } },
	{ nome: 'Finalizadas nos últimos 7 dias', definicao: { op: 'E', itens: [{ campo: 'termino_real', operador: 'ultimos_dias', valor: 7 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /operacoes/painel/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [empresas, usuarios, celulas, recursos, grupos, projetos] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, COALESCE(NULLIF(TRIM(NOME), ''), APELIDO) texto FROM ${PUB()}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY 2`).catch(() => []),
			consultar('SELECT CODIGO valor, TRIM(NOME) texto FROM celulas_trab ORDER BY NOME').catch(() => []),
			consultar('SELECT CODIGO valor, TRIM(NOME) texto FROM recursos ORDER BY NOME').catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB()}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT ID_PROJETO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.projeto ORDER BY DESCRICAO`).catch(() => []),
		]);
		const opcoes = {
			filial: empresas, responsavel: usuarios, celula: celulas, recurso: recursos, grupo_produto: grupos, projeto: projetos,
			situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
			situacao_op: Object.entries(SITUACOES_OP).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das operações:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, SITUACOES, SITUACOES_OP,
	sql: { JOIN_APONTAMENTO, SITUACAO, PRODUZIDO, PERDIDO, ENTRADAS, ETAPA_ATUAL, INICIO_REAL, TERMINO_REAL, PEDIDO, PROJETO_ID, dataSql },
};
