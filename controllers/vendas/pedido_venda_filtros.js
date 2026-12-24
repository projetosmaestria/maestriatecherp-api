const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid das listagens de Vendas > Pedidos, Orçamentos e Ordens de serviço
 * (controllers/vendas/pedido_venda.js). As expressões usam os apelidos da listagem: "c" (cad_orca), "cl" (cad_clie)
 * e "v" (cad_vend do vendedor) — os únicos ligados também na contagem; o resto vai em subconsulta.
 * Cada tela tem o próprio catálogo (ex.: data do pedido e separação só em Pedidos, validade só nos em aberto).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos na tela.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Telas do SAX Web (filtro_salvo / grid_preferencia) -> tela da API
const TELAS_GRID = { vendas_pedidos: 'pedidos', vendas_orcamentos: 'orcamentos', vendas_os: 'os', vendas_contratos: 'contratos', vendas_controle_pedidos: 'controle' };

// Contratos (TIPO 4)
const PERIODICIDADES = { Q: 'Quinzenal', M: 'Mensal', B: 'Bimestral', T: 'Trimestral', S: 'Semestral', A: 'Anual' };
const RENOVACOES = { NOVO: 'Não renovado', RENOVADO: 'Renovado', NAORENOVAR: 'Não renovar' };
const ASSINATURAS = { ENVIADO: 'Enviado para assinatura', ASSINADO: 'Assinado', RECUSADO: 'Recusado', CANCELADO: 'Cancelado' };
const dataContrato = (coluna) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL)`;
const assinaturaSql = () => `(SELECT x.SITUACAO FROM ${P()}_principal.contrato_assinatura x WHERE x.CONTRATO_ID = c.CODIGO ORDER BY x.ID DESC LIMIT 1)`;
const titulosSql = (extra = '') => `(SELECT COUNT(*) FROM ${P()}_principal.par_orca pt JOIN ${P()}_financeiro.ct_receb tt ON tt.PARCELA_ID = pt.CODIGO WHERE pt.ORCAMENTO = c.CODIGO${extra})`;

/** Campos do filtro avançado só dos contratos (todos os campos de contrato de cad_orca). */
function camposContrato() {
	const vig = require('../../services/vendas/contrato_vigencia');
	return {
		inicio_vigencia: { rotulo: 'Início da vigência', grupo: 'Contrato', tipo: 'data', sql: 'c.INICIO_VIGENCIA' },
		fim_vigencia: {
			rotulo: 'Fim da vigência', grupo: 'Contrato', tipo: 'data', sql: 'c.FIM_VIGENCIA',
			especiais: {
				vencendo: { rotulo: 'vencendo no prazo de aviso', sql: vig.condicao('vencendo', 'c') },
				vencido: { rotulo: 'vencido (e não renovado)', sql: vig.condicao('vencidos', 'c') },
			},
		},
		periodicidade: { rotulo: 'Periodicidade', grupo: 'Contrato', tipo: 'lista', valorTexto: true, sql: 'c.FORMA_PAGTO_CONTRATO', semValor: '(c.FORMA_PAGTO_CONTRATO IS NULL)' },
		dia_vencimento: { rotulo: 'Dia de vencimento', grupo: 'Contrato', tipo: 'numero', sql: "IF(c.DIA_INTERVALO = 'D', c.INTERVALO_PARCELAS, NULL)" },
		dia_limite: { rotulo: 'Dia limite (parcela proporcional)', grupo: 'Contrato', tipo: 'numero', sql: 'c.DIA_LIMITE_PARCELAS_CONTRATO' },
		desconto_vencimento: { rotulo: 'Desconto até o vencimento', grupo: 'Contrato', tipo: 'numero', unidade: 'R$', sql: 'c.DESC_CONTR' },
		data_fechamento: { rotulo: 'Data de fechamento', grupo: 'Contrato', tipo: 'data', sql: 'c.DATA_FECHAMENTO_CONTRATO' },
		ultimo_reajuste: { rotulo: 'Último reajuste', grupo: 'Contrato', tipo: 'data', sql: 'c.ULTIMO_REAJUSTE' },
		renovacao: { rotulo: 'Renovação', grupo: 'Contrato', tipo: 'lista', valorTexto: true, sql: "COALESCE(c.STATUS_RENOVACAO_CONTRATO, 'NOVO')" },
		renovado_de: { rotulo: 'Renovação de outro contrato', grupo: 'Contrato', tipo: 'sn', sql: "IF(COALESCE(c.ASSINATURA_ORIGEM_ID, 0) > 0, 'S', 'N')" },
		eh_adendo: { rotulo: 'É adendo', grupo: 'Contrato', tipo: 'sn', sql: "IF(COALESCE(c.CODIGO_ORCAMENTO_PAI, 0) > 0, 'S', 'N')" },
		contrato_pai: { rotulo: 'Contrato principal (do adendo)', grupo: 'Contrato', tipo: 'numero', sql: 'c.CODIGO_ORCAMENTO_PAI' },
		adendos: { rotulo: 'Quantidade de adendos', grupo: 'Contrato', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${P()}_principal.cad_orca ad WHERE ad.CODIGO_ORCAMENTO_PAI = c.CODIGO)` },
		titulos: { rotulo: 'Títulos gerados', grupo: 'Contrato', tipo: 'numero', sql: titulosSql() },
		titulos_abertos: { rotulo: 'Títulos em aberto', grupo: 'Contrato', tipo: 'numero', sql: titulosSql(' AND NOT (tt.VALOR_PAGO > 0)') }, // baixas-somente-leitura
		assinatura: { rotulo: 'Assinatura eletrônica', grupo: 'Contrato', tipo: 'lista', valorTexto: true, sql: `COALESCE(${assinaturaSql()}, '')`, semValor: `(${assinaturaSql()} IS NULL)` },
		// Partes
		cliente_financeiro: { rotulo: 'Cliente financeiro', grupo: 'Partes', tipo: 'lista', sql: 'c.CLIENTE_FINANC', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' }, semValor: '(COALESCE(c.CLIENTE_FINANC, 0) = 0)' },
		responsavel_financeiro: { rotulo: 'Responsável financeiro', grupo: 'Partes', tipo: 'lista', sql: 'c.CODIGO_RESPONSAVEL_FINANCEIRO', busca: { endpoint: '/cliente/', titulo: 'Selecionar responsável' }, semValor: '(c.CODIGO_RESPONSAVEL_FINANCEIRO IS NULL)' },
		represent_legal: { rotulo: 'Representante legal', grupo: 'Partes', tipo: 'texto', sql: 'c.REPRESENT_LEGAL' },
		cpf_repres: { rotulo: 'CPF do representante', grupo: 'Partes', tipo: 'texto', normalizar: 'documento', sql: "REPLACE(REPLACE(c.CPF_REPRES, '.', ''), '-', '')" },
		rg_repres: { rotulo: 'RG do representante', grupo: 'Partes', tipo: 'texto', sql: 'c.RG_REPRES' },
		testemunha_1: { rotulo: 'Testemunha 1', grupo: 'Partes', tipo: 'texto', sql: 'c.TESTEMUNHA_1' },
		cpf_test_1: { rotulo: 'CPF da testemunha 1', grupo: 'Partes', tipo: 'texto', normalizar: 'documento', sql: "REPLACE(REPLACE(c.CPF_TEST_1, '.', ''), '-', '')" },
		rg_test_1: { rotulo: 'RG da testemunha 1', grupo: 'Partes', tipo: 'texto', sql: 'c.RG_TEST_1' },
		testemunha_2: { rotulo: 'Testemunha 2', grupo: 'Partes', tipo: 'texto', sql: 'c.TESTEMUNHA_2' },
		cpf_test_2: { rotulo: 'CPF da testemunha 2', grupo: 'Partes', tipo: 'texto', normalizar: 'documento', sql: "REPLACE(REPLACE(c.CPF_TEST_2, '.', ''), '-', '')" },
		rg_test_2: { rotulo: 'RG da testemunha 2', grupo: 'Partes', tipo: 'texto', sql: 'c.RG_TEST_2' },
	};
}

/** Colunas da grid só dos contratos (`dado` = devolvido pela listagem de contratos: services/vendas/contrato_vigencia.js). */
function colunasContrato() {
	return {
		vigencia: { rotulo: 'Vigência', grupo: 'Contrato', tipo: 'vigencia', padrao: true, dado: 'fim_vigencia', ordem: 'fim_vigencia' },
		adendos: { rotulo: 'Adendos', grupo: 'Contrato', tipo: 'adendos', padrao: true, dado: 'adendos', ordem: false },
		inicio_vigencia: { rotulo: 'Início da vigência', grupo: 'Contrato', tipo: 'data', dado: 'inicio_vigencia', ordem: 'inicio_vigencia' },
		fim_vigencia: { rotulo: 'Fim da vigência', grupo: 'Contrato', tipo: 'data', dado: 'fim_vigencia', ordem: 'fim_vigencia' },
		dias_para_vencer: { rotulo: 'Dias para vencer', grupo: 'Contrato', tipo: 'numero', dado: 'dias_para_vencer', ordem: false },
		periodicidade: { rotulo: 'Periodicidade', grupo: 'Contrato', tipo: 'texto', sql: casos('c.FORMA_PAGTO_CONTRATO', PERIODICIDADES) },
		dia_vencimento: { rotulo: 'Dia de vencimento', grupo: 'Contrato', tipo: 'numero', sql: "IF(c.DIA_INTERVALO = 'D', NULLIF(c.INTERVALO_PARCELAS, 0), NULL)" },
		dia_limite: { rotulo: 'Dia limite', grupo: 'Contrato', tipo: 'numero', sql: 'NULLIF(c.DIA_LIMITE_PARCELAS_CONTRATO, 0)' },
		desconto_vencimento: { rotulo: 'Desconto até o vencimento', grupo: 'Contrato', tipo: 'moeda', sql: 'NULLIF(c.DESC_CONTR, 0)' },
		data_fechamento: { rotulo: 'Fechamento', grupo: 'Contrato', tipo: 'data', sql: dataContrato('c.DATA_FECHAMENTO_CONTRATO') },
		ultimo_reajuste: { rotulo: 'Último reajuste', grupo: 'Contrato', tipo: 'data', dado: 'ultimo_reajuste', ordem: false },
		renovacao: { rotulo: 'Renovação', grupo: 'Contrato', tipo: 'texto', sql: casos("COALESCE(c.STATUS_RENOVACAO_CONTRATO, 'NOVO')", RENOVACOES) },
		renovado_de: { rotulo: 'Renovação de', grupo: 'Contrato', tipo: 'numero', dado: 'renovado_de', ordem: false },
		renovado_para: { rotulo: 'Renovado por', grupo: 'Contrato', tipo: 'numero', dado: 'renovado_para', ordem: false },
		contrato_pai: { rotulo: 'Adendo do contrato', grupo: 'Contrato', tipo: 'numero', dado: 'contrato_pai', ordem: false },
		titulos: { rotulo: 'Títulos', grupo: 'Contrato', tipo: 'quantidade', dado: 'titulos', ordem: false },
		assinatura: { rotulo: 'Assinatura', grupo: 'Contrato', tipo: 'assinatura', dado: 'assinatura_situacao', ordem: false },
		cliente_financeiro: { rotulo: 'Cliente financeiro', grupo: 'Partes', tipo: 'texto', dado: 'cliente_financeiro_nome', ordem: false },
		responsavel_financeiro: { rotulo: 'Responsável financeiro', grupo: 'Partes', tipo: 'texto', dado: 'responsavel_nome', ordem: false },
		represent_legal: { rotulo: 'Representante legal', grupo: 'Partes', tipo: 'texto', sql: "NULLIF(TRIM(c.REPRESENT_LEGAL), '')" },
		cpf_repres: { rotulo: 'CPF do representante', grupo: 'Partes', tipo: 'texto', sql: "NULLIF(TRIM(c.CPF_REPRES), '')" },
		rg_repres: { rotulo: 'RG do representante', grupo: 'Partes', tipo: 'texto', sql: "NULLIF(TRIM(c.RG_REPRES), '')" },
		testemunha_1: { rotulo: 'Testemunha 1', grupo: 'Partes', tipo: 'texto', sql: "NULLIF(TRIM(c.TESTEMUNHA_1), '')" },
		cpf_test_1: { rotulo: 'CPF da testemunha 1', grupo: 'Partes', tipo: 'texto', sql: "NULLIF(TRIM(c.CPF_TEST_1), '')" },
		rg_test_1: { rotulo: 'RG da testemunha 1', grupo: 'Partes', tipo: 'texto', sql: "NULLIF(TRIM(c.RG_TEST_1), '')" },
		testemunha_2: { rotulo: 'Testemunha 2', grupo: 'Partes', tipo: 'texto', sql: "NULLIF(TRIM(c.TESTEMUNHA_2), '')" },
		cpf_test_2: { rotulo: 'CPF da testemunha 2', grupo: 'Partes', tipo: 'texto', sql: "NULLIF(TRIM(c.CPF_TEST_2), '')" },
		rg_test_2: { rotulo: 'RG da testemunha 2', grupo: 'Partes', tipo: 'texto', sql: "NULLIF(TRIM(c.RG_TEST_2), '')" },
	};
}

const ORIGENS = { 1: 'Orçamento', 2: 'Orçamento (gerado fora do sistema)', 3: 'Ordem de serviço' };
// Orçamentos: "Gerado no sistema" (TIPO 1) e "Gerado fora do sistema" (TIPO 2), as caixas da consulta do desktop
const GERADOS = { 1: 'Gerado no sistema', 2: 'Gerado fora do sistema' };
// cad_orca.PRIORIDADE (enum '0','1','2'; nulo = média, o padrão do banco), como o combo da consulta do desktop
const PRIORIDADES = { 0: 'Alta', 1: 'Média', 2: 'Baixa' };
const FRETES = { C: 'Por conta do emitente (CIF)', F: 'Por conta do destinatário (FOB)', T: 'Por conta de terceiros', R: 'Próprio do remetente', D: 'Próprio do destinatário', S: 'Sem frete' };
const SEPARACOES = { N: 'Não separado', P: 'Separado parcialmente', I: 'Separado' };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const casos = (coluna, mapa) => `CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE NULL END`;
const dataSql = (coluna) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL)`;
const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(t.NOME), ''), t.APELIDO) FROM ${P()}_publico.cad_vend t WHERE t.CODIGO = ${coluna} AND ${coluna} > 0)`;

/*
 * Campos da consulta do desktop (ORCAMENTOS.pas ExibirDados: destaque, pronta-entrega, prioridade, impressos, gerado no
 * sistema/fora, itens de contrato/cortesia/garantia, lote de pedidos, lote/série e o "aprovado" da OS) — os mesmos nos
 * dois catálogos (filtro avançado e colunas da grid). Lote/série: lotes_series_orca + lotes_series, tabelas do desktop.
 */
const loteSerieSql = () => `(SELECT GROUP_CONCAT(DISTINCT NULLIF(TRIM(CONCAT_WS(' ', NULLIF(TRIM(ls.LOTE), ''), NULLIF(TRIM(ls.SERIE), ''))), '') SEPARATOR ', ')
	FROM ${P()}_principal.lotes_series_orca lo JOIN ${P()}_publico.lotes_series ls ON ls.CODIGO = lo.LOTE_SERIE WHERE lo.ORCAMENTO = c.CODIGO)`;
const ITENS_ESPECIAIS_SQL = "IF(c.COM_CONTRATO = 'S' OR c.COM_CORTESIA = 'S' OR c.COM_GARANTIA = 'S', 'S', 'N')";
// Aprovado pelo cliente (017.26): data da aprovação do orçamento/OS ainda em aberto (no pedido a DATA_APROV é a da finalização)
const APROVADO_CLIENTE_SQL = "IF(c.SITUACAO = 'EA', c.DATA_APROV, NULL)";
// Aguardando aprovação (Mais ações > Solicitar aprovação, 017.81): orçamento/OS em aberto no status do parâmetro da
// empresa STATUS_SOLICITACAO_APROVACAO_ID (pedido_venda_aprovacao.js), como o aviso do desktop (u_login.pas)
const aguardandoAprovacaoSql = () => `(c.SITUACAO = 'EA' AND c.TIPO <> 4 AND c.STATUS > 0 AND c.STATUS = COALESCE((SELECT NULLIF(ea.STATUS_SOLICITACAO_APROVACAO_ID, 0) FROM ${P()}_principal.empresas ea WHERE ea.FILIAL = c.FILIAL), 0))`;
const solicitacaoAprovacaoSql = () => `IF(${aguardandoAprovacaoSql()}, c.DATA_SOLICITACAO_APROVACAO, NULL)`;

const descricaoCrm = (tabela, coluna) => `(SELECT TRIM(x.descricao) FROM ${P()}_principal.${tabela} x WHERE x.id = ${coluna} AND ${coluna} > 0)`;

/*
 * Vendas > Controle de pedidos: campos e colunas de entrega (services/vendas/etapa_pedido.js). Nota = nota de saída
 * válida do pedido (de cliente, não cancelada nem denegada); rastreamento = o das notas ou o gravado só com o pedido.
 */
const CANAIS = { WapStore: 'WapStore', VTEX: 'VTEX', Plug4Market: 'Plug4Market' };

function camposControle() {
	const ep = require('../../services/vendas/etapa_pedido');
	const prin = `${P()}_principal`;
	const rastreio = `SELECT 1 FROM ${prin}.codigo_rastreamento r WHERE ${ep.rastreamentoDoPedido('r')}`;
	const maior = (campo) => `(SELECT MAX(r.${campo}) FROM ${prin}.codigo_rastreamento r WHERE ${ep.rastreamentoDoPedido('r')})`;
	return {
		etapa: {
			rotulo: 'Etapa da entrega', grupo: 'Entrega', tipo: 'lista', valorTexto: true, sql: ep.etapaSql(),
			ajuda: 'Pedido (a faturar), Faturado (nota emitida), Em trânsito (coletado, sem entrega) ou Entregue.',
		},
		notas_qtd: { rotulo: 'Quantidade de notas', grupo: 'Entrega', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${prin}.cad_nf n WHERE ${ep.notaValida('n')})` },
		numero_nf: {
			rotulo: 'Número da nota', grupo: 'Entrega', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(n.NUMERO_NF SEPARATOR ' ') FROM ${prin}.cad_nf n WHERE ${ep.notaValida('n')})`,
		},
		data_emissao_nf: { rotulo: 'Emissão da nota', grupo: 'Entrega', tipo: 'data', sql: `(SELECT MAX(n.DATA_EMISSAO) FROM ${prin}.cad_nf n WHERE ${ep.notaValida('n')})` },
		transportadora: {
			rotulo: 'Transportadora', grupo: 'Entrega', tipo: 'lista', sql: 'c.TRANSPORTADORA', semValor: '(c.TRANSPORTADORA = 0)',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar transportadora' },
		},
		cod_rastreio: {
			rotulo: 'Código de rastreio', grupo: 'Entrega', tipo: 'texto',
			sql: `(SELECT GROUP_CONCAT(r.COD_RASTREIO SEPARATOR ' ') FROM ${prin}.codigo_rastreamento r WHERE ${ep.rastreamentoDoPedido('r')} AND TRIM(r.COD_RASTREIO) <> '')`,
		},
		com_rastreamento: { rotulo: 'Com rastreamento', grupo: 'Entrega', tipo: 'sn', sql: `IF(EXISTS (${rastreio}), 'S', 'N')` },
		data_coleta: { rotulo: 'Data da coleta', grupo: 'Entrega', tipo: 'data', sql: maior('DATA_COLETA') },
		previsao_rastreio: { rotulo: 'Previsão de entrega (rastreamento)', grupo: 'Entrega', tipo: 'data', sql: maior('DATA_PREVISAO_ENTREGA') },
		data_entrega_rastreio: { rotulo: 'Data da entrega (rastreamento)', grupo: 'Entrega', tipo: 'data', sql: maior('DATA_ENTREGA') },
		canal: { rotulo: 'Canal de e-commerce', grupo: 'Entrega', tipo: 'lista', valorTexto: true, sql: `COALESCE(${ep.canalSql()}, '')`, semValor: `(${ep.canalSql()} IS NULL)` },
	};
}

function colunasControle() {
	return {
		etapa: { rotulo: 'Etapa', grupo: 'Entrega', tipo: 'etapa', padrao: true, dado: 'etapa', ordem: false },
		notas: { rotulo: 'Notas', grupo: 'Entrega', tipo: 'notas', padrao: true, dado: 'notas', ordem: false },
		prazo: { rotulo: 'Prazo da entrega', grupo: 'Entrega', tipo: 'prazo', padrao: true, dado: 'previsao', ordem: false },
		transportadora: { rotulo: 'Transportadora', grupo: 'Entrega', tipo: 'texto', dado: 'transportadora_nome', ordem: false },
		cod_rastreio: { rotulo: 'Código de rastreio', grupo: 'Entrega', tipo: 'texto', dado: 'cod_rastreio', ordem: false },
		data_coleta: { rotulo: 'Coleta', grupo: 'Entrega', tipo: 'data', dado: 'data_coleta', ordem: false },
		data_entrega_rastreio: { rotulo: 'Entregue em', grupo: 'Entrega', tipo: 'data', dado: 'data_entrega_rastreio', ordem: false },
		ultima_emissao: { rotulo: 'Emissão da nota', grupo: 'Entrega', tipo: 'data', dado: 'ultima_emissao', ordem: false },
		canal: { rotulo: 'Canal de e-commerce', grupo: 'Entrega', tipo: 'texto', dado: 'canal', ordem: false },
	};
}

/** Campos do filtro avançado da tela (orcamentos | os | pedidos | controle). */
function campos(tela) {
	const contratos = tela === 'contratos';
	// Controle de pedidos: os campos de Pedidos mais os de entrega (notas, rastreamento, transportadora e etapa)
	const pedidos = tela === 'pedidos' || tela === 'controle';
	const os = tela === 'os';
	const comOs = tela !== 'orcamentos';
	const pub = `${P()}_publico`;
	const prin = `${P()}_principal`;
	const itensDoProduto = `SELECT 1 FROM ${prin}.pro_orca po WHERE po.ORCAMENTO = c.CODIGO`;
	const lista = {
		// Identificação
		codigo: { rotulo: 'Número', grupo: 'Identificação', tipo: 'numero', sql: 'c.CODIGO' },
		id_interna: { rotulo: 'Identificação interna', grupo: 'Identificação', tipo: 'texto', sql: 'c.ID_INTERNA' },
		tipo: pedidos ? { rotulo: 'Origem', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'c.TIPO' }
			: tela === 'orcamentos' ? { rotulo: 'Gerado no sistema ou fora', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'c.TIPO' } : null,
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'c.SITUACAO' },
		status: { rotulo: 'Status', grupo: 'Identificação', tipo: 'lista', sql: 'c.STATUS', semValor: '(c.STATUS = 0)' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'c.FILIAL' },
		// Projeto do orçamento ou o projeto do serviço (Mais ações do cadastro de projetos abre a tela filtrada por ele)
		projeto: {
			rotulo: 'Projeto', grupo: 'Identificação', tipo: 'lista', sql: 'c.ID_PROJETO',
			busca: { endpoint: '/projeto/', titulo: 'Selecionar projeto' },
			emLista: (valores) => `(c.ID_PROJETO IN (${valores}) OR c.PROJETO_SERVICO_ID IN (${valores}))`,
			semValor: '(COALESCE(c.ID_PROJETO, 0) = 0 AND COALESCE(c.PROJETO_SERVICO_ID, 0) = 0)',
		},
		// Oportunidade do CRM que gerou o registro (cad_orca.CRM; 0 = sem oportunidade, como o desktop grava)
		oportunidade: { rotulo: 'Oportunidade (código)', grupo: 'Identificação', tipo: 'numero', sql: 'NULLIF(c.CRM, 0)' },
		tipo_pedido: { rotulo: 'Tipo de pedido', grupo: 'Identificação', tipo: 'lista', sql: 'c.TIPO_PEDIDO', semValor: '(c.TIPO_PEDIDO = 0)' },
		tipo_os: comOs ? { rotulo: 'Tipo de OS', grupo: 'Identificação', tipo: 'lista', sql: 'c.TIPO_OS', semValor: '(c.TIPO_OS = 0)' } : null,
		destacar: { rotulo: 'Destacado', grupo: 'Identificação', tipo: 'sn', sql: "IF(c.DESTACAR = 'S', 'S', 'N')" },
		prioridade: { rotulo: 'Prioridade', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: "COALESCE(c.PRIORIDADE, '1')" },
		impresso: { rotulo: pedidos ? 'Pedido impresso' : 'Impresso', grupo: 'Identificação', tipo: 'sn', sql: "IF(c.IMPRESSO = 'S', 'S', 'N')" },
		lote_pedido: { rotulo: pedidos ? 'Lote de pedidos' : 'Lote de orçamentos', grupo: 'Identificação', tipo: 'numero', sql: 'c.LOTE_PED' },
		aprovado_cliente: !pedidos ? {
			rotulo: 'Aprovado pelo cliente em', grupo: 'Identificação', tipo: 'data', sql: APROVADO_CLIENTE_SQL,
			ajuda: 'Orçamentos e OS em aberto marcados como aprovados pelo cliente (Mais ações > Aprovado pelo cliente). "Com data" = aprovados; "sem data" = ainda não.',
		} : null,
		aguardando_aprovacao: !pedidos ? {
			rotulo: 'Aguardando aprovação', grupo: 'Identificação', tipo: 'sn', sql: `IF(${aguardandoAprovacaoSql()}, 'S', 'N')`,
			ajuda: 'Orçamentos e OS em aberto com a aprovação solicitada (Mais ações > Solicitar aprovação), no status de solicitação de aprovação da empresa.',
		} : null,
		solicitacao_aprovacao: !pedidos ? {
			rotulo: 'Solicitação de aprovação em', grupo: 'Identificação', tipo: 'data', sql: `DATE(${solicitacaoAprovacaoSql()})`,
			ajuda: 'Data em que a aprovação foi solicitada, dos orçamentos e OS que ainda aguardam aprovação.',
		} : null,

		// Cliente
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', sql: 'c.CLIENTE', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		cliente_nome: { rotulo: 'Nome do cliente', grupo: 'Cliente', tipo: 'texto', sql: "CONCAT_WS(' ', cl.NOME, cl.APELIDO)" },
		cliente_documento: { rotulo: 'CPF/CNPJ do cliente', grupo: 'Cliente', tipo: 'texto', normalizar: 'documento', sql: "REPLACE(cl.CPF, '/', '')" },
		cliente_cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cl.CIDADE' },
		cliente_uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: 'cl.ESTADO' },
		cliente_rede_grupo: { rotulo: 'Rede/grupo do cliente', grupo: 'Cliente', tipo: 'lista', sql: 'cl.REDE_GRUPO', semValor: '(COALESCE(cl.REDE_GRUPO, 0) = 0)' },
		cidade_entrega: { rotulo: 'Cidade de entrega', grupo: 'Cliente', tipo: 'texto', sql: 'c.CIDADE_CLI' },
		contato: { rotulo: 'Contato', grupo: 'Cliente', tipo: 'texto', sql: 'c.CONTATO' },
		// Origem do cliente no CRM (cadastro do cliente; o desktop grava 0 para "sem vínculo")
		cliente_midia: { rotulo: 'Mídia do cliente (CRM)', grupo: 'Cliente', tipo: 'lista', sql: 'cl.MIDIA_CRM_ID', semValor: '(COALESCE(cl.MIDIA_CRM_ID, 0) = 0)' },
		cliente_campanha: { rotulo: 'Campanha do cliente (CRM)', grupo: 'Cliente', tipo: 'lista', sql: 'cl.CAMPANHA_CRM_ID', semValor: '(COALESCE(cl.CAMPANHA_CRM_ID, 0) = 0)' },
		cliente_evento: { rotulo: 'Evento do cliente (CRM)', grupo: 'Cliente', tipo: 'lista', sql: 'cl.EVENTO_CRM_ID', semValor: '(COALESCE(cl.EVENTO_CRM_ID, 0) = 0)' },

		// Equipe
		vendedor: { rotulo: 'Vendedor', grupo: 'Equipe', tipo: 'lista', sql: 'c.VENDEDOR', semValor: '(c.VENDEDOR = 0)' },
		tecnico_execucao: comOs ? { rotulo: 'Técnico da execução', grupo: 'Equipe', tipo: 'lista', sql: 'c.TECNICO_EXECUCAO_OS_ID', semValor: '(COALESCE(c.TECNICO_EXECUCAO_OS_ID, 0) = 0)' } : null,
		tecnico_orcamento: os ? { rotulo: 'Técnico do orçamento', grupo: 'Equipe', tipo: 'lista', sql: 'c.TECNICO_ORCAMENTO_OS_ID', semValor: '(COALESCE(c.TECNICO_ORCAMENTO_OS_ID, 0) = 0)' } : null,

		// Produtos e serviços
		produto: {
			rotulo: 'Contém o produto', grupo: 'Produtos e serviços', tipo: 'lista', sql: 'c.CODIGO',
			busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' },
			emLista: (valores) => `EXISTS (${itensDoProduto} AND po.PRODUTO IN (${valores}))`,
			semValor: `(NOT EXISTS (${itensDoProduto}))`,
		},
		grupo_produto: {
			rotulo: 'Contém produto do grupo', grupo: 'Produtos e serviços', tipo: 'lista', sql: 'c.CODIGO',
			emLista: (valores) => `EXISTS (${itensDoProduto} AND po.PRODUTO IN (SELECT pr.CODIGO FROM ${pub}.cad_prod pr WHERE pr.GRUPO IN (${valores})))`,
			semValor: `(NOT EXISTS (${itensDoProduto}))`,
		},
		itens: { rotulo: 'Quantidade de itens (produtos)', grupo: 'Produtos e serviços', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${prin}.pro_orca po WHERE po.ORCAMENTO = c.CODIGO)` },
		servicos: { rotulo: 'Quantidade de serviços', grupo: 'Produtos e serviços', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${prin}.ser_orca so WHERE so.ORCAMENTO = c.CODIGO)` },
		sit_separ: pedidos ? { rotulo: 'Separação', grupo: 'Produtos e serviços', tipo: 'lista', valorTexto: true, sql: "COALESCE(NULLIF(c.SIT_SEPAR, ''), 'N')" } : null,
		itens_especiais: !pedidos ? { rotulo: 'Com itens de contrato, cortesia ou garantia', grupo: 'Produtos e serviços', tipo: 'sn', sql: ITENS_ESPECIAIS_SQL } : null,
		// Anexos do registro (anexo_pedido, Mais ações > Anexos)
		anexos: { rotulo: 'Com anexo', grupo: 'Produtos e serviços', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${P()}_principal.anexo_pedido ap WHERE ap.PEDIDO_ID = c.CODIGO), 'S', 'N')`, ajuda: 'Registros com pelo menos um arquivo anexado (Mais ações > Anexos).' },
		lote_serie: { rotulo: 'Lote/série dos itens', grupo: 'Produtos e serviços', tipo: 'texto', sql: loteSerieSql() },

		// Valores
		total_geral: { rotulo: 'Total geral', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_GERAL' },
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_PRODUTOS' },
		total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.TOTAL_SERVICOS' },
		desconto: { rotulo: 'Desconto (produtos + serviços)', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: '(c.DESC_PROD + c.DESC_SERV)' },
		valor_frete: { rotulo: 'Valor do frete', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'c.VALOR_FRETE' },

		// Pagamento e entrega
		forma_pagamento: { rotulo: 'Forma de pagamento', grupo: 'Pagamento e entrega', tipo: 'lista', sql: 'c.FORMA_PAGAMENTO', semValor: '(c.FORMA_PAGAMENTO = 0)' },
		qtde_parcelas: { rotulo: 'Quantidade de parcelas', grupo: 'Pagamento e entrega', tipo: 'numero', sql: 'c.QTDE_PARCELAS' },
		frete: { rotulo: 'Modalidade do frete', grupo: 'Pagamento e entrega', tipo: 'lista', valorTexto: true, sql: 'c.FRETE' },
		pronta_entrega: { rotulo: 'Pronta-entrega', grupo: 'Pagamento e entrega', tipo: 'sn', sql: "IF(c.PRONTA_ENTREGA = 'S', 'S', 'N')" },
		observacoes: { rotulo: 'Observações', grupo: 'Pagamento e entrega', tipo: 'texto', sql: 'c.OBSERVACOES' },

		// Datas
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_CADASTRO' },
		data_validade: !pedidos ? {
			rotulo: 'Validade', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_VALIDADE',
			especiais: { vencida: { rotulo: 'já venceu', sql: "c.DATA_VALIDADE > '1900-01-01' AND c.DATA_VALIDADE < CURDATE()" } },
		} : null,
		data_pedido: pedidos ? { rotulo: 'Data do pedido (aprovação)', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_PEDIDO' } : null,
		previsao_entrega: {
			rotulo: 'Previsão de entrega', grupo: 'Datas', tipo: 'data', sql: 'c.PREVISAO_ENTREGA',
			// O desktop não grava a data da entrega: atrasado é a previsão vencida com o pedido ainda a faturar
			especiais: { atrasada: { rotulo: 'atrasada (já passou e não faturado)', sql: "c.PREVISAO_ENTREGA > '1900-01-01' AND c.PREVISAO_ENTREGA < CURDATE() AND c.SITUACAO IN ('EA', 'AI', 'AP', 'FP')" } },
		},
		data_inicio: comOs ? { rotulo: 'Início do serviço', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_INICIO' } : null,
		data_termino: comOs ? { rotulo: 'Término do serviço', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_TERMINO' } : null,
		data_cancelamento: { rotulo: 'Data do cancelamento', grupo: 'Datas', tipo: 'data', sql: 'c.DATA_CANCELAMENTO' },
		...(contratos ? camposContrato() : {}),
	};
	if (tela === 'controle') {
		delete lista.data_cancelamento;
		Object.assign(lista, camposControle());
	}
	// Contratos: sem os campos de OS, entrega e validade de orçamento (nem os da consulta de orçamentos/pedidos)
	if (contratos) {
		for (const k of ['tipo_os', 'tecnico_execucao', 'tecnico_orcamento', 'data_inicio', 'data_termino', 'data_validade', 'previsao_entrega', 'cidade_entrega', 'frete', 'valor_frete',
			...SO_ORCAMENTOS_PEDIDOS]) delete lista[k];
	}
	return Object.fromEntries(Object.entries(lista).filter(([, c]) => c));
}

// Campos e colunas da consulta de orçamentos/pedidos do desktop que a tela de contratos não usa
const SO_ORCAMENTOS_PEDIDOS = ['destacar', 'prioridade', 'impresso', 'lote_pedido', 'aprovado_cliente', 'aguardando_aprovacao', 'solicitacao_aprovacao', 'itens_especiais', 'lote_serie', 'pronta_entrega'];

/*
 * Colunas da grid: as padrão são as da listagem original; as com `dado` já vêm no SELECT da listagem e as com `sql`
 * são acrescentadas só quando escolhidas. Tipos próprios da tela (desenhados no front): numero_venda, cliente,
 * total, situacao, status e telefone.
 */
function colunas(tela) {
	const contratos = tela === 'contratos';
	// Controle de pedidos: os campos de Pedidos mais os de entrega (notas, rastreamento, transportadora e etapa)
	const pedidos = tela === 'pedidos' || tela === 'controle';
	const comOs = tela !== 'orcamentos';
	const lista = {
		numero: { rotulo: 'Nº / data', tipo: 'numero_venda', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente', padrao: true, dado: 'cliente_nome', ordem: 'cliente' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Equipe', tipo: 'texto', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor' },
		data_validade: !pedidos ? { rotulo: 'Validade', grupo: 'Datas', tipo: 'data', padrao: tela === 'orcamentos', dado: 'data_validade', ordem: 'data_validade' } : null,
		previsao_entrega: {
			rotulo: { pedidos: 'Entrega', os: 'Previsão', orcamentos: 'Previsão de entrega' }[tela], grupo: 'Datas', tipo: 'data',
			padrao: tela !== 'orcamentos', dado: 'previsao_entrega', ordem: 'previsao_entrega',
		},
		total_geral: { rotulo: 'Total', grupo: 'Valores', tipo: 'total', padrao: true, dado: 'total_geral', ordem: 'total_geral' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },

		status: { rotulo: 'Status', grupo: 'Identificação', tipo: 'status', dado: 'status_nome', ordem: 'status' },
		tipo: pedidos ? { rotulo: 'Origem', grupo: 'Identificação', tipo: 'texto', dado: 'tipo_nome', ordem: false } : null,
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'empresa', ordem: 'empresa' },
		id_interna: { rotulo: 'Id. interna', grupo: 'Identificação', tipo: 'texto', dado: 'id_interna', ordem: 'id_interna' },
		projeto: { rotulo: 'Projeto', grupo: 'Identificação', tipo: 'texto', sql: `(SELECT CONCAT(pj.ID_PROJETO, ' - ', TRIM(pj.DESCRICAO)) FROM ${P()}_publico.projeto pj WHERE pj.ID_PROJETO = COALESCE(NULLIF(c.ID_PROJETO, 0), c.PROJETO_SERVICO_ID) AND COALESCE(NULLIF(c.ID_PROJETO, 0), c.PROJETO_SERVICO_ID) > 0)` },
		oportunidade: { rotulo: 'Oportunidade', grupo: 'Identificação', tipo: 'texto', sql: `(SELECT CONCAT(op.ID_OPORTUNIDADE, IF(LEFT(op.DESCRICAO, 1) = '{', '', CONCAT(' - ', TRIM(LEFT(op.DESCRICAO, 80))))) FROM ${P()}_principal.crm_oportunidade op WHERE op.ID_OPORTUNIDADE = c.CRM AND c.CRM > 0)` },
		tipo_pedido: { rotulo: 'Tipo de pedido', grupo: 'Identificação', tipo: 'texto', dado: 'tipo_pedido_nome', ordem: false },
		tipo_os: comOs ? { rotulo: 'Tipo de OS', grupo: 'Identificação', tipo: 'texto', dado: 'tipo_os_nome', ordem: false } : null,
		gerado: tela === 'orcamentos' ? { rotulo: 'Gerado', grupo: 'Identificação', tipo: 'texto', sql: casos('c.TIPO', GERADOS) } : null,
		destacar: { rotulo: 'Destacado', grupo: 'Identificação', tipo: 'sn', dado: 'destacar', ordem: false },
		prioridade: { rotulo: 'Prioridade', grupo: 'Identificação', tipo: 'texto', sql: casos("COALESCE(c.PRIORIDADE, '1')", PRIORIDADES) },
		impresso: { rotulo: pedidos ? 'Pedido impresso' : 'Impresso', grupo: 'Identificação', tipo: 'sn', sql: "IF(c.IMPRESSO = 'S', 'S', 'N')" },
		lote_pedido: { rotulo: pedidos ? 'Lote de pedidos' : 'Lote de orçamentos', grupo: 'Identificação', tipo: 'numero', sql: 'NULLIF(c.LOTE_PED, 0)' },
		aprovado_cliente: !pedidos ? { rotulo: 'Aprovado pelo cliente em', grupo: 'Identificação', tipo: 'data', sql: dataSql(APROVADO_CLIENTE_SQL) } : null,
		aguardando_aprovacao: !pedidos ? { rotulo: 'Aguardando aprovação', grupo: 'Identificação', tipo: 'sn', dado: 'aguardando_aprovacao', ordem: false } : null,
		solicitacao_aprovacao: !pedidos ? { rotulo: 'Solicitação de aprovação em', grupo: 'Identificação', tipo: 'data', sql: dataSql(solicitacaoAprovacaoSql()) } : null,
		cliente_documento: { rotulo: 'CPF/CNPJ', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_documento', ordem: false },
		cliente_cidade: { rotulo: 'Cidade/UF', grupo: 'Cliente', tipo: 'texto', sql: "NULLIF(CONCAT_WS('/', NULLIF(TRIM(cl.CIDADE), ''), NULLIF(TRIM(cl.ESTADO), '')), '')" },
		cliente_telefone: { rotulo: 'Telefone', grupo: 'Cliente', tipo: 'telefone', dado: 'cliente_celular', ordem: false },
		cliente_rede_grupo: { rotulo: 'Rede/grupo', grupo: 'Cliente', tipo: 'texto', sql: `(SELECT TRIM(rg.NOME) FROM ${P()}_publico.redes_grupos rg WHERE rg.CODIGO = cl.REDE_GRUPO AND cl.REDE_GRUPO > 0)` },
		contato: { rotulo: 'Contato', grupo: 'Cliente', tipo: 'texto', sql: "NULLIF(TRIM(c.CONTATO), '')" },
		cliente_midia: { rotulo: 'Mídia (CRM)', grupo: 'Cliente', tipo: 'texto', sql: descricaoCrm('crm_midias', 'cl.MIDIA_CRM_ID') },
		cliente_campanha: { rotulo: 'Campanha (CRM)', grupo: 'Cliente', tipo: 'texto', sql: descricaoCrm('crm_campanhas', 'cl.CAMPANHA_CRM_ID') },
		cliente_evento: { rotulo: 'Evento (CRM)', grupo: 'Cliente', tipo: 'texto', sql: descricaoCrm('crm_eventos', 'cl.EVENTO_CRM_ID') },
		cidade_entrega: { rotulo: 'Cidade de entrega', grupo: 'Cliente', tipo: 'texto', sql: "NULLIF(CONCAT_WS('/', NULLIF(TRIM(c.CIDADE_CLI), ''), NULLIF(TRIM(c.ESTADO_CLI), '')), '')" },
		tecnico_execucao: comOs ? { rotulo: 'Técnico da execução', grupo: 'Equipe', tipo: 'texto', sql: nomeColaborador('c.TECNICO_EXECUCAO_OS_ID') } : null,
		tecnico_orcamento: tela === 'os' ? { rotulo: 'Técnico do orçamento', grupo: 'Equipe', tipo: 'texto', sql: nomeColaborador('c.TECNICO_ORCAMENTO_OS_ID') } : null,
		itens: { rotulo: 'Itens', grupo: 'Produtos e serviços', tipo: 'quantidade', dado: 'itens', ordem: 'itens' },
		servicos: { rotulo: 'Serviços', grupo: 'Produtos e serviços', tipo: 'quantidade', dado: 'servicos', ordem: 'servicos' },
		sit_separ: pedidos ? { rotulo: 'Separação', grupo: 'Produtos e serviços', tipo: 'texto', sql: casos("COALESCE(NULLIF(c.SIT_SEPAR, ''), 'N')", SEPARACOES) } : null,
		itens_especiais: !pedidos ? {
			rotulo: 'Itens de contrato, cortesia ou garantia', grupo: 'Produtos e serviços', tipo: 'texto',
			sql: "NULLIF(CONCAT_WS(', ', IF(c.COM_CONTRATO = 'S', 'contrato', NULL), IF(c.COM_CORTESIA = 'S', 'cortesia', NULL), IF(c.COM_GARANTIA = 'S', 'garantia', NULL)), '')",
		} : null,
		anexos: { rotulo: 'Anexos', grupo: 'Produtos e serviços', tipo: 'quantidade', sql: `(SELECT COUNT(*) FROM ${P()}_principal.anexo_pedido ap WHERE ap.PEDIDO_ID = c.CODIGO)` },
		lote_serie: { rotulo: 'Lote/série', grupo: 'Produtos e serviços', tipo: 'texto', sql: loteSerieSql(), ordem: false },
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'moeda', dado: 'total_produtos', ordem: 'total_produtos' },
		total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores', tipo: 'moeda', dado: 'total_servicos', ordem: 'total_servicos' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', sql: '(c.DESC_PROD + c.DESC_SERV)' },
		valor_frete: { rotulo: 'Frete', grupo: 'Valores', tipo: 'moeda', sql: 'c.VALOR_FRETE' },
		forma_pagamento: {
			rotulo: 'Forma de pagamento', grupo: 'Pagamento e entrega', tipo: 'texto',
			sql: `(SELECT TRIM(fp.DESCRICAO) FROM ${P()}_publico.cad_fpgt fp WHERE fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0)`,
		},
		qtde_parcelas: { rotulo: 'Parcelas', grupo: 'Pagamento e entrega', tipo: 'numero', sql: 'NULLIF(c.QTDE_PARCELAS, 0)' },
		frete: { rotulo: 'Modalidade do frete', grupo: 'Pagamento e entrega', tipo: 'texto', sql: casos('c.FRETE', FRETES) },
		pronta_entrega: { rotulo: 'Pronta-entrega', grupo: 'Pagamento e entrega', tipo: 'sn', dado: 'pronta_entrega', ordem: false },
		observacoes: { rotulo: 'Observações', grupo: 'Pagamento e entrega', tipo: 'texto', sql: "NULLIF(TRIM(CAST(LEFT(c.OBSERVACOES, 200) AS CHAR)), '')", ordem: false },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_pedido: pedidos ? { rotulo: 'Data do pedido', grupo: 'Datas', tipo: 'data', dado: 'data_pedido', ordem: 'data_pedido' } : null,
		data_inicio: comOs ? { rotulo: 'Início do serviço', grupo: 'Datas', tipo: 'data', sql: dataSql('c.DATA_INICIO') } : null,
		data_termino: comOs ? { rotulo: 'Término do serviço', grupo: 'Datas', tipo: 'data', sql: dataSql('c.DATA_TERMINO') } : null,
		data_cancelamento: { rotulo: 'Cancelado em', grupo: 'Datas', tipo: 'data', dado: 'data_cancelamento', ordem: 'data_cancelamento' },
		dias_em_aberto: !pedidos ? { rotulo: 'Dias em aberto', grupo: 'Datas', tipo: 'numero', dado: 'dias_em_aberto', ordem: false } : null,
	};
	if (tela === 'controle') {
		// Padrão do controle: nº, cliente, vendedor, etapa, notas, prazo da entrega, total e situação
		delete lista.data_cancelamento;
		lista.previsao_entrega = { ...lista.previsao_entrega, rotulo: 'Previsão do pedido', padrao: false };
		lista.projeto = { ...lista.projeto, padrao: true };
		const { numero, cliente, vendedor, ...resto } = lista;
		return { numero, cliente, vendedor, ...colunasControle(), ...Object.fromEntries(Object.entries(resto).filter(([, c]) => c)) };
	}
	if (contratos) {
		// Padrão da tela de contratos: nº, empresa, cliente (com o responsável financeiro), vigência, situação, status, vendedor, total, adendos
		for (const k of ['tipo_os', 'tecnico_execucao', 'tecnico_orcamento', 'data_inicio', 'data_termino', 'data_validade', 'previsao_entrega', 'cidade_entrega', 'frete', 'valor_frete', 'dias_em_aberto',
			...SO_ORCAMENTOS_PEDIDOS]) delete lista[k];
		lista.cliente = { ...lista.cliente, tipo: 'cliente_contrato' };
		lista.empresa = { ...lista.empresa, padrao: true };
		lista.status = { ...lista.status, padrao: true };
		const extra = Object.fromEntries(Object.entries(colunasContrato()).filter(([, c]) => c));
		const { numero, empresa, cliente, ...resto } = lista;
		return { numero, empresa, cliente, vigencia: extra.vigencia, ...Object.fromEntries(Object.entries(resto).filter(([, c]) => c)), ...extra };
	}
	return Object.fromEntries(Object.entries(lista).filter(([, c]) => c));
}

// Filtros prontos de cada tela (só entram os que usam campos da tela)
const ATALHOS = [
	{ telas: ['controle'], nome: 'Em trânsito há mais de 7 dias', definicao: { op: 'E', itens: [{ campo: 'etapa', operador: 'em', valor: ['transito'] }, { campo: 'data_coleta', operador: 'mais_de_dias', valor: 7 }] } },
	{ telas: ['controle'], nome: 'Faturados sem rastreamento', definicao: { op: 'E', itens: [{ campo: 'etapa', operador: 'em', valor: ['faturado'] }, { campo: 'com_rastreamento', operador: 'nao' }] } },
	{ telas: ['controle'], nome: 'Entregues nos últimos 7 dias', definicao: { op: 'E', itens: [{ campo: 'data_entrega_rastreio', operador: 'ultimos_dias', valor: 7 }] } },
	{ telas: ['pedidos', 'controle'], nome: 'Entrega atrasada', definicao: { op: 'E', itens: [{ campo: 'previsao_entrega', operador: 'atrasada' }] } },
	{ telas: ['pedidos', 'controle'], nome: 'Separação pendente', definicao: { op: 'E', itens: [{ campo: 'sit_separ', operador: 'em', valor: ['N', 'P'] }] } },
	{ telas: ['orcamentos', 'os'], nome: 'Aguardando aprovação', definicao: { op: 'E', itens: [{ campo: 'aguardando_aprovacao', operador: 'sim' }] } },
	{ telas: ['orcamentos', 'os'], nome: 'Validade vencida', definicao: { op: 'E', itens: [{ campo: 'data_validade', operador: 'vencida' }] } },
	{ telas: ['orcamentos', 'os'], nome: 'Em aberto há mais de 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'mais_de_dias', valor: 30 }] } },
	{ telas: ['contratos'], nome: 'Vencendo no prazo de aviso', definicao: { op: 'E', itens: [{ campo: 'fim_vigencia', operador: 'vencendo' }] } },
	{ telas: ['contratos'], nome: 'Vencidos e não renovados', definicao: { op: 'E', itens: [{ campo: 'fim_vigencia', operador: 'vencido' }] } },
	{ telas: ['contratos'], nome: 'Sem títulos gerados', definicao: { op: 'E', itens: [{ campo: 'titulos', operador: 'igual', valor: 0 }] } },
	{ telas: ['contratos'], nome: 'Aguardando assinatura', definicao: { op: 'E', itens: [{ campo: 'assinatura', operador: 'em', valor: ['ENVIADO'] }] } },
	{ telas: ['contratos'], nome: 'Adendos', definicao: { op: 'E', itens: [{ campo: 'eh_adendo', operador: 'sim' }] } },
	{ telas: ['orcamentos', 'os', 'pedidos', 'controle', 'contratos'], nome: 'Sem status', definicao: { op: 'E', itens: [{ campo: 'status', operador: 'vazio' }] } },
	{ telas: ['orcamentos', 'os', 'pedidos', 'controle', 'contratos'], nome: 'Acima de R$ 10.000', definicao: { op: 'E', itens: [{ campo: 'total_geral', operador: 'maior_igual', valor: 10000 }] } },
	{ telas: ['orcamentos', 'os', 'pedidos', 'controle', 'contratos'], nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a visibilidade por vendedor é da listagem). */
async function permitido() {
	return () => true;
}

/** Opções das listas (cliente e produto são buscados na tela). */
async function opcoes(tela) {
	const { SITUACOES, TELAS } = require('./pedido_venda');
	const pub = `${P()}_publico`;
	const coluna = tela === 'pedidos' || tela === 'controle' ? 'EXIBIR_EM_PEDIDOS' : tela === 'contratos' ? 'EXIBIR_EM_ORCAMENTOS' : 'EXIBIR_EM_ORCAMENTOS';
	const crm = (tabela) => consultar(`SELECT id valor, IF(COALESCE(ativo, 1) = 0, CONCAT(TRIM(descricao), ' (inativo)'), TRIM(descricao)) texto
		FROM ${P()}_principal.${tabela} WHERE TRIM(descricao) <> '' ORDER BY COALESCE(ativo, 1) = 0, descricao`).catch(() => []);
	const [status, empresas, colaboradores, tiposPedido, tiposOs, formas, grupos, midias, campanhas, eventos, redes] = await Promise.all([
		consultar(`SELECT CODIGO valor, IF(SITUACAO = 'False', CONCAT(TRIM(DESCRICAO), ' (inativo)'), TRIM(DESCRICAO)) texto
			FROM ${pub}.cad_status WHERE COALESCE(${coluna}, 'S') <> 'N' ORDER BY DESCRICAO`).catch(() => []),
		consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${P()}_principal.empresas ORDER BY FILIAL`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
			FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(TIPO) texto FROM ${pub}.tipos_pedidos WHERE TRIM(COALESCE(TIPO, '')) <> '' ORDER BY TIPO`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.tipos_os WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM ${pub}.cad_fpgt ORDER BY ATIVO = 'N', DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru ORDER BY NOME`).catch(() => []),
		crm('crm_midias'), crm('crm_campanhas'), crm('crm_eventos'),
		consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM ${pub}.redes_grupos WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
	]);
	const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
	return {
		tipo: doMapa(tela === 'orcamentos' ? GERADOS : ORIGENS),
		prioridade: doMapa(PRIORIDADES),
		situacao: TELAS[tela].situacoes.map((s) => ({ valor: s, texto: SITUACOES[s] })),
		status, filial: empresas, vendedor: colaboradores, tecnico_execucao: colaboradores, tecnico_orcamento: colaboradores,
		tipo_pedido: tiposPedido, tipo_os: tiposOs, forma_pagamento: formas, grupo_produto: grupos,
		cliente_uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
		frete: doMapa(FRETES), sit_separ: doMapa(SEPARACOES),
		cliente_midia: midias, cliente_campanha: campanhas, cliente_evento: eventos,
		cliente_rede_grupo: redes,
		periodicidade: doMapa(PERIODICIDADES), renovacao: doMapa(RENOVACOES), assinatura: doMapa(ASSINATURAS),
		etapa: doMapa(require('../../services/vendas/etapa_pedido').ETAPAS), canal: doMapa(CANAIS),
	};
}

/** GET /pedidos_venda/filtros/:tela — campos, operadores, opções das listas e filtros prontos. */
module.exports.catalogo = async function (req, res) {
	try {
		const tela = String(req.params.tela || '');
		if (!['pedidos', 'orcamentos', 'os', 'controle', 'contratos'].includes(tela)) return res.status(422).json({ message: 'Informe a tela: orcamentos, os, pedidos, controle ou contratos.' });
		const lista = await opcoes(tela);
		const catalogo = campos(tela);
		// Lista sem nenhuma opção cadastrada (ex.: tipos de OS) não entra
		const lista_campos = catalogoPublico(catalogo, await permitido(req))
			.map((c) => (lista[c.campo] ? { ...c, opcoes: lista[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		const usaCampos = (g) => (g.itens || []).every((i) => (Array.isArray(i.itens) ? usaCampos(i) : !!catalogo[i.campo]));
		const atalhos = ATALHOS.filter((a) => a.telas.includes(tela) && usaCampos(a.definicao)).map(({ nome, definicao }) => ({ nome, definicao }));
		res.json({ campos: lista_campos, atalhos });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de vendas:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
};

module.exports.TELAS_GRID = TELAS_GRID;
module.exports.aguardandoAprovacaoSql = aguardandoAprovacaoSql;
module.exports.opcoes = opcoes;
module.exports.campos = campos;
module.exports.colunas = colunas;
module.exports.permitido = permitido;
