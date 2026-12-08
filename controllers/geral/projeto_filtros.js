const { QueryTypes } = require('sequelize');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const dbPublico = require('../../databases/sq_publico');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Projetos
 * (controllers/geral/projeto.js). A listagem usa o Sequelize sobre publico.projeto (apelido "projeto").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * Os números de movimento (contas a pagar/receber) seguem as empresas liberadas para o usuário:
 * campos() e colunas() recebem a condição de filiais_usuario (ex.: ' AND x.FILIAL IN (1,3)'), sempre sobre o apelido "x".
 * Valores de contas a pagar exigem 115.01 e de contas a receber 102.01 (`permissao`), como as telas de origem.
 */

const PAGAR = '115.01';
const RECEBER = '102.01';

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const sn = (coluna) => `IF(${coluna} = 'N', 'N', 'S')`;
const NAO_PAGO = "(x.DATA_PGTO IS NULL OR x.DATA_PGTO <= '1900-01-01')";
const data = (coluna) => `NULLIF(${coluna}, '0000-00-00')`;

// Nomes dos vínculos (0 ou NULL = sem vínculo)
const NOME = {
	cliente: () => `(SELECT TRIM(c.NOME) FROM ${PUB()}.cad_clie c WHERE c.CODIGO = projeto.LIG_ID_CLIENTE AND projeto.LIG_ID_CLIENTE > 0)`,
	responsavel: () => `(SELECT TRIM(v.NOME) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = projeto.LIG_ID_RESPONSAVEL AND projeto.LIG_ID_RESPONSAVEL > 0)`,
	centro: () => `(SELECT TRIM(cc.NOME) FROM ${PRI()}.centro_custo cc WHERE cc.CODIGO = projeto.ID_CENTROCUSTO AND projeto.ID_CENTROCUSTO > 0)`,
	status: () => `(SELECT TRIM(st.DESCRICAO) FROM ${PUB()}.cad_status st WHERE st.CODIGO = projeto.LIG_ID_STATUS AND projeto.LIG_ID_STATUS > 0)`,
	fornecedor: () => `(SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) FROM ${PUB()}.cad_forn f WHERE f.CODIGO = projeto.FORNECEDOR_ID AND projeto.FORNECEDOR_ID > 0)`,
	grupoCliente: () => `(SELECT TRIM(rg.NOME) FROM ${PUB()}.redes_grupos rg WHERE rg.CODIGO = projeto.LIG_ID_GRUPO_CLIENTE AND projeto.LIG_ID_GRUPO_CLIENTE > 0)`,
	grupoProduto: () => `(SELECT TRIM(pg.NOME) FROM ${PUB()}.cad_pgru pg WHERE pg.CODIGO = projeto.LIG_ID_GRUPO_PRODUTO AND projeto.LIG_ID_GRUPO_PRODUTO > 0)`,
	simulador: () => `(SELECT TRIM(ps.DESCRICAO) FROM ${PUB()}.projeto_simulador ps WHERE ps.ID_SIMULADOR = projeto.LIG_ID_SIMULADOR AND projeto.LIG_ID_SIMULADOR > 0)`,
	// Modelo do qual o projeto foi criado (script_projetos_modelos.sql)
	modeloOrigem: () => `(SELECT CONCAT(pm.ID_PROJETO, ' - ', TRIM(pm.DESCRICAO)) FROM ${PUB()}.projeto pm WHERE pm.ID_PROJETO = projeto.MODELO_ORIGEM_ID AND projeto.MODELO_ORIGEM_ID > 0)`,
};

// Listas do projeto (sem repetir: o desktop gravava repetido)
const LISTA = {
	interessados: () => `(SELECT COUNT(DISTINCT i.LIG_ID_COLABORADOR) FROM ${PUB()}.projeto_interessado i WHERE i.LIG_ID_PROJETO = projeto.ID_PROJETO)`,
	clientes: () => `(SELECT COUNT(DISTINCT c.LIG_ID_CLIENTE) FROM ${PUB()}.projeto_cliente c WHERE c.LIG_ID_PROJETO = projeto.ID_PROJETO)`,
	cidades: () => `(SELECT COUNT(DISTINCT c.CODIGO_IBGE) FROM ${PUB()}.projeto_cidades c WHERE c.ID_PROJETO = projeto.ID_PROJETO)`,
	nomesInteressados: () => `(SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) ORDER BY v.NOME SEPARATOR ', ')
		FROM ${PUB()}.projeto_interessado i JOIN ${PUB()}.cad_vend v ON v.CODIGO = i.LIG_ID_COLABORADOR WHERE i.LIG_ID_PROJETO = projeto.ID_PROJETO)`,
	nomesClientes: () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(cl.NOME) ORDER BY cl.NOME SEPARATOR ', ')
		FROM ${PUB()}.projeto_cliente c JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.LIG_ID_CLIENTE WHERE c.LIG_ID_PROJETO = projeto.ID_PROJETO)`,
	nomesCidades: () => `(SELECT GROUP_CONCAT(DISTINCT CONCAT(TRIM(m.NOME), '/', e.SIGLA) ORDER BY m.NOME SEPARATOR ', ')
		FROM ${PUB()}.projeto_cidades c JOIN ${PUB()}.municipios m ON m.CODIGO_IBGE = CAST(c.CODIGO_IBGE AS CHAR) LEFT JOIN ${PUB()}.estados e ON e.CODIGO = m.UF
		WHERE c.ID_PROJETO = projeto.ID_PROJETO)`,
	cidadesTexto: () => `(SELECT GROUP_CONCAT(CONCAT(m.NOME, ' ', e.SIGLA, ' ', e.NOME) SEPARATOR ' | ')
		FROM ${PUB()}.projeto_cidades c JOIN ${PUB()}.municipios m ON m.CODIGO_IBGE = CAST(c.CODIGO_IBGE AS CHAR) LEFT JOIN ${PUB()}.estados e ON e.CODIGO = m.UF
		WHERE c.ID_PROJETO = projeto.ID_PROJETO)`,
};
const EXISTE_INTERESSADO = () => `SELECT 1 FROM ${PUB()}.projeto_interessado i WHERE i.LIG_ID_PROJETO = projeto.ID_PROJETO`;
const EXISTE_CLIENTE = () => `SELECT 1 FROM ${PUB()}.projeto_cliente c WHERE c.LIG_ID_PROJETO = projeto.ID_PROJETO`;
const texto = (coluna) => `CAST(${coluna} AS CHAR)`;

// Movimento do projeto (ct_pagar/ct_receb.ID_PROJETO)
const MOV = {
	pagar: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO${f})`,
	receber: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_receb x WHERE x.ID_PROJETO = projeto.ID_PROJETO${f})`,
	pagarAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO AND ${NAO_PAGO}${f})`,
	receberAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_receb x WHERE x.ID_PROJETO = projeto.ID_PROJETO AND ${NAO_PAGO}${f})`,
	totalPagar: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO${f})`,
	totalReceber: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_receb x WHERE x.ID_PROJETO = projeto.ID_PROJETO${f})`,
	// Como a aba Resumo do desktop: pago/recebido = títulos com valor pago
	pago: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO AND x.VALOR_PAGO > 0${f})`,
	recebido: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_receb x WHERE x.ID_PROJETO = projeto.ID_PROJETO AND x.VALOR_PAGO > 0${f})`,
	ultimo: (f) => `NULLIF(GREATEST(
		COALESCE((SELECT MAX(x.DATA_LANCAMENTO) FROM ${FIN()}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO AND x.DATA_LANCAMENTO > '1900-01-01'${f}), '1900-01-01'),
		COALESCE((SELECT MAX(x.DATA_LANCAMENTO) FROM ${FIN()}.ct_receb x WHERE x.ID_PROJETO = projeto.ID_PROJETO AND x.DATA_LANCAMENTO > '1900-01-01'${f}), '1900-01-01')), '1900-01-01')`,
	atividades: () => `(SELECT COUNT(*) FROM ${PUB()}.projeto_atividades a WHERE a.LIG_ID_PROJETO = projeto.ID_PROJETO)`,
};

/** Campos do filtro avançado. f: condição das empresas liberadas sobre o apelido "x". */
function campos(f = '') {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'projeto.ID_PROJETO' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'projeto.DESCRICAO' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: sn('projeto.ATIVO') },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: data('projeto.DATA_CADASTRO') },
		observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', sql: 'CAST(projeto.OBS_DESCRICAO AS CHAR)' },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: 'CAST(NULLIF(projeto.PROJURIS_ID, 0) AS CHAR)', ajuda: 'Unidade (nível 2) do ProJuris ligada ao projeto. Vazio: sem vínculo.' },
		status: { rotulo: 'Status', grupo: 'Identificação', tipo: 'lista', sql: 'projeto.LIG_ID_STATUS', semValor: '(COALESCE(projeto.LIG_ID_STATUS, 0) = 0)' },
		identificador: { rotulo: 'Identificador', grupo: 'Identificação', tipo: 'numero', sql: 'projeto.IDENTIFICADOR', ajuda: 'Número livre do cadastro do desktop.' },

		// Vínculos
		cliente: { rotulo: 'Cliente (nome)', grupo: 'Vínculos', tipo: 'texto', sql: NOME.cliente(), semValor: '(projeto.LIG_ID_CLIENTE IS NULL OR projeto.LIG_ID_CLIENTE = 0)' },
		cliente_codigo: { rotulo: 'Cliente (código)', grupo: 'Vínculos', tipo: 'numero', sql: 'projeto.LIG_ID_CLIENTE' },
		centro_custo: { rotulo: 'Centro de custo (nome)', grupo: 'Vínculos', tipo: 'texto', sql: NOME.centro(), semValor: '(projeto.ID_CENTROCUSTO IS NULL OR projeto.ID_CENTROCUSTO = 0)' },
		centro_custo_codigo: { rotulo: 'Centro de custo (código)', grupo: 'Vínculos', tipo: 'numero', sql: 'projeto.ID_CENTROCUSTO' },
		responsavel: { rotulo: 'Responsável (nome)', grupo: 'Vínculos', tipo: 'texto', sql: NOME.responsavel(), semValor: '(projeto.LIG_ID_RESPONSAVEL IS NULL OR projeto.LIG_ID_RESPONSAVEL = 0)' },
		responsavel_codigo: { rotulo: 'Responsável (código)', grupo: 'Vínculos', tipo: 'numero', sql: 'projeto.LIG_ID_RESPONSAVEL' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Vínculos', tipo: 'lista', sql: 'projeto.FORNECEDOR_ID', semValor: '(COALESCE(projeto.FORNECEDOR_ID, 0) = 0)', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		fornecedor_nome: { rotulo: 'Fornecedor (nome)', grupo: 'Vínculos', tipo: 'texto', sql: NOME.fornecedor() },

		// Interessados, clientes vinculados e cidades
		interessado: {
			rotulo: 'Interessado', grupo: 'Interessados, clientes e cidades', tipo: 'lista', sql: 'projeto.ID_PROJETO',
			busca: { endpoint: '/colaborador/', titulo: 'Selecionar colaborador' },
			emLista: (valores) => `EXISTS (${EXISTE_INTERESSADO()} AND i.LIG_ID_COLABORADOR IN (${valores}))`,
			semValor: `(NOT EXISTS (${EXISTE_INTERESSADO()}))`,
		},
		qtd_interessados: { rotulo: 'Quantidade de interessados', grupo: 'Interessados, clientes e cidades', tipo: 'numero', sql: LISTA.interessados() },
		cliente_vinculado: {
			rotulo: 'Cliente vinculado', grupo: 'Interessados, clientes e cidades', tipo: 'lista', sql: 'projeto.ID_PROJETO',
			busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' },
			emLista: (valores) => `EXISTS (${EXISTE_CLIENTE()} AND c.LIG_ID_CLIENTE IN (${valores}))`,
			semValor: `(NOT EXISTS (${EXISTE_CLIENTE()}))`,
		},
		qtd_clientes_vinculados: { rotulo: 'Quantidade de clientes vinculados', grupo: 'Interessados, clientes e cidades', tipo: 'numero', sql: LISTA.clientes() },
		cidade: { rotulo: 'Cidade (nome ou UF)', grupo: 'Interessados, clientes e cidades', tipo: 'texto', sql: LISTA.cidadesTexto(), ajuda: 'Procura no nome da cidade, na sigla e no nome do estado das cidades do projeto.' },
		qtd_cidades: { rotulo: 'Quantidade de cidades', grupo: 'Interessados, clientes e cidades', tipo: 'numero', sql: LISTA.cidades() },

		// Prazos
		inicio_estimado: { rotulo: 'Início estimado', grupo: 'Prazos', tipo: 'data', sql: data('projeto.DATA_INICIO_ESTIMADO') },
		fim_estimado: { rotulo: 'Fim estimado', grupo: 'Prazos', tipo: 'data', sql: data('projeto.DATA_FIM_ESTIMADO') },
		inicio_real: { rotulo: 'Início real', grupo: 'Prazos', tipo: 'data', sql: data('projeto.DATA_INICIO_REAL') },
		fim_real: { rotulo: 'Fim real', grupo: 'Prazos', tipo: 'data', sql: data('projeto.DATA_FIM_REAL') },

		// Implantação (script_projeto_vt_survey.sql; vazio = ainda não feito)
		visita_tecnica: { rotulo: 'Visita técnica (VT)', grupo: 'Implantação', tipo: 'data', sql: 'projeto.DATA_VISITA_TECNICA', implantacao: true },
		survey: { rotulo: 'Survey', grupo: 'Implantação', tipo: 'data', sql: 'projeto.DATA_SURVEY', implantacao: true },
		projeto_concluido: { rotulo: 'Projeto concluído', grupo: 'Implantação', tipo: 'data', sql: 'projeto.DATA_PROJETO', implantacao: true },

		// Planejamento (digitado no cadastro)
		esforco_estimado: { rotulo: 'Esforço estimado (horas)', grupo: 'Planejamento', tipo: 'numero', sql: 'projeto.ESFOR_ESTIMADO' },
		esforco_real: { rotulo: 'Esforço real (horas)', grupo: 'Planejamento', tipo: 'numero', sql: 'projeto.ESFOR_REAL' },
		custo_estimado: { rotulo: 'Custo estimado', grupo: 'Planejamento', tipo: 'numero', unidade: 'R$', sql: 'projeto.CUST_ESTIMADO' },
		custo_real: { rotulo: 'Custo real', grupo: 'Planejamento', tipo: 'numero', unidade: 'R$', sql: 'projeto.CUST_REAL' },
		receita_estimada: { rotulo: 'Receita estimada', grupo: 'Planejamento', tipo: 'numero', unidade: '%', sql: 'projeto.RECE_ESTIMADO' },
		receita_real: { rotulo: 'Receita real', grupo: 'Planejamento', tipo: 'numero', unidade: '%', sql: 'projeto.RECE_REAL' },
		justificativa: { rotulo: 'Justificativa', grupo: 'Planejamento', tipo: 'texto', sql: texto('projeto.JUSTIFICATIVA') },
		premissas: { rotulo: 'Premissas', grupo: 'Planejamento', tipo: 'texto', sql: texto('projeto.PREMISSA') },
		restricoes: { rotulo: 'Restrições', grupo: 'Planejamento', tipo: 'texto', sql: texto('projeto.RESTRICOES') },

		// Outras informações
		qtde_clientes_estimado: { rotulo: 'Quantidade estimada de clientes', grupo: 'Outras informações', tipo: 'numero', sql: 'projeto.QTDE_CLIENTE_ESTIMADO' },
		faturamento_estimado: { rotulo: 'Faturamento estimado', grupo: 'Outras informações', tipo: 'numero', unidade: 'R$', sql: 'projeto.FATURAMENTO_ESTIMADO' },
		grupo_cliente: { rotulo: 'Grupo de clientes', grupo: 'Outras informações', tipo: 'texto', sql: NOME.grupoCliente(), semValor: '(projeto.LIG_ID_GRUPO_CLIENTE = 0)' },
		grupo_produto: { rotulo: 'Grupo de produtos', grupo: 'Outras informações', tipo: 'texto', sql: NOME.grupoProduto(), semValor: '(projeto.LIG_ID_GRUPO_PRODUTO = 0)' },
		simulador: { rotulo: 'Simulador', grupo: 'Outras informações', tipo: 'texto', sql: NOME.simulador(), semValor: '(projeto.LIG_ID_SIMULADOR = 0)' },
		data_aprovacao: { rotulo: 'Data de aprovação/assinatura', grupo: 'Outras informações', tipo: 'data', sql: data('projeto.DATA_APROVACAO') },
		modelo_origem: { rotulo: 'Criado a partir do modelo', grupo: 'Outras informações', tipo: 'texto', sql: NOME.modeloOrigem(), semValor: '(COALESCE(projeto.MODELO_ORIGEM_ID, 0) = 0)', modelo: true, ajuda: 'Nome ou código do modelo de projeto usado em "Novo projeto a partir do modelo". Vazio: criado do zero.' },

		// Movimento (só das empresas liberadas para o usuário)
		lancamentos: { rotulo: 'Lançamentos (contas a pagar e a receber)', grupo: 'Movimento', tipo: 'numero', sql: `(${MOV.pagar(f)} + ${MOV.receber(f)})`, ajuda: 'Quantidade de contas a pagar e a receber deste projeto, nas empresas liberadas para você.' },
		qtd_pagar: { rotulo: 'Contas a pagar', grupo: 'Movimento', tipo: 'numero', sql: MOV.pagar(f) },
		qtd_receber: { rotulo: 'Contas a receber', grupo: 'Movimento', tipo: 'numero', sql: MOV.receber(f) },
		total_pagar: { rotulo: 'Valor total a pagar (lançado)', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.totalPagar(f), permissao: PAGAR },
		pago: { rotulo: 'Valor pago (realizado)', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.pago(f), permissao: PAGAR },
		pagar_aberto: { rotulo: 'Valor a pagar em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.pagarAberto(f), permissao: PAGAR },
		total_receber: { rotulo: 'Valor total a receber (lançado)', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.totalReceber(f), permissao: RECEBER },
		recebido: { rotulo: 'Valor recebido (realizado)', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.recebido(f), permissao: RECEBER },
		receber_aberto: { rotulo: 'Valor a receber em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.receberAberto(f), permissao: RECEBER },
		ultimo_lancamento: { rotulo: 'Último lançamento (pagar ou receber)', grupo: 'Movimento', tipo: 'data', sql: MOV.ultimo(f) },
		qtd_atividades: { rotulo: 'Atividades do projeto', grupo: 'Movimento', tipo: 'numero', sql: MOV.atividades() },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem. Tipos próprios da tela (desenhados no front): projeto e situacao.
 */
function colunas(f = '') {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'id_projeto', ordem: 'id_projeto' },
		projeto: { rotulo: 'Projeto', grupo: 'Identificação', tipo: 'projeto', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		responsavel: { rotulo: 'Responsável', grupo: 'Vínculos', tipo: 'texto', padrao: true, dado: 'nome_responsavel', ordem: 'nome_responsavel' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Vínculos', tipo: 'texto', dado: 'nome_centro_custo', ordem: 'nome_centro_custo' },
		cliente: { rotulo: 'Cliente', grupo: 'Vínculos', tipo: 'texto', dado: 'nome_cliente', ordem: 'nome_cliente' },
		status: { rotulo: 'Status', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'nome_status', ordem: 'nome_status' },
		identificador: { rotulo: 'Identificador', grupo: 'Identificação', tipo: 'numero', sql: 'projeto.IDENTIFICADOR' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Vínculos', tipo: 'texto', sql: NOME.fornecedor() },
		interessados: { rotulo: 'Interessados', grupo: 'Interessados, clientes e cidades', tipo: 'texto', sql: LISTA.nomesInteressados() },
		qtd_interessados: { rotulo: 'Qtd. de interessados', grupo: 'Interessados, clientes e cidades', tipo: 'numero', sql: `NULLIF(${LISTA.interessados()}, 0)` },
		clientes_vinculados: { rotulo: 'Clientes vinculados', grupo: 'Interessados, clientes e cidades', tipo: 'texto', sql: LISTA.nomesClientes() },
		qtd_clientes_vinculados: { rotulo: 'Qtd. de clientes vinculados', grupo: 'Interessados, clientes e cidades', tipo: 'numero', sql: `NULLIF(${LISTA.clientes()}, 0)` },
		cidades: { rotulo: 'Cidades', grupo: 'Interessados, clientes e cidades', tipo: 'texto', sql: LISTA.nomesCidades() },
		qtd_cidades: { rotulo: 'Qtd. de cidades', grupo: 'Interessados, clientes e cidades', tipo: 'numero', sql: `NULLIF(${LISTA.cidades()}, 0)` },
		esforco_estimado: { rotulo: 'Esforço estimado (h)', grupo: 'Planejamento', tipo: 'numero', sql: 'projeto.ESFOR_ESTIMADO' },
		esforco_real: { rotulo: 'Esforço real (h)', grupo: 'Planejamento', tipo: 'numero', sql: 'projeto.ESFOR_REAL' },
		custo_estimado: { rotulo: 'Custo estimado', grupo: 'Planejamento', tipo: 'moeda', sql: 'projeto.CUST_ESTIMADO' },
		custo_real: { rotulo: 'Custo real', grupo: 'Planejamento', tipo: 'moeda', sql: 'projeto.CUST_REAL' },
		receita_estimada: { rotulo: 'Receita estimada (%)', grupo: 'Planejamento', tipo: 'numero', sql: 'projeto.RECE_ESTIMADO' },
		receita_real: { rotulo: 'Receita real (%)', grupo: 'Planejamento', tipo: 'numero', sql: 'projeto.RECE_REAL' },
		qtde_clientes_estimado: { rotulo: 'Clientes estimados', grupo: 'Outras informações', tipo: 'numero', sql: 'NULLIF(projeto.QTDE_CLIENTE_ESTIMADO, 0)' },
		faturamento_estimado: { rotulo: 'Faturamento estimado', grupo: 'Outras informações', tipo: 'moeda', sql: 'NULLIF(projeto.FATURAMENTO_ESTIMADO, 0)' },
		grupo_cliente: { rotulo: 'Grupo de clientes', grupo: 'Outras informações', tipo: 'texto', sql: NOME.grupoCliente() },
		grupo_produto: { rotulo: 'Grupo de produtos', grupo: 'Outras informações', tipo: 'texto', sql: NOME.grupoProduto() },
		simulador: { rotulo: 'Simulador', grupo: 'Outras informações', tipo: 'texto', sql: NOME.simulador() },
		data_aprovacao: { rotulo: 'Aprovação/assinatura', grupo: 'Outras informações', tipo: 'data', sql: data('projeto.DATA_APROVACAO') },
		modelo_origem: { rotulo: 'Modelo de origem', grupo: 'Outras informações', tipo: 'texto', sql: NOME.modeloOrigem(), modelo: true },
		inicio_estimado: { rotulo: 'Início estimado', grupo: 'Prazos', tipo: 'data', padrao: true, dado: 'data_inicio_estimado', ordem: 'data_inicio_estimado' },
		fim_estimado: { rotulo: 'Fim estimado', grupo: 'Prazos', tipo: 'data', padrao: true, dado: 'data_fim_estimado', ordem: 'data_fim_estimado' },
		inicio_real: { rotulo: 'Início real', grupo: 'Prazos', tipo: 'data', dado: 'data_inicio_real', ordem: 'data_inicio_real' },
		fim_real: { rotulo: 'Fim real', grupo: 'Prazos', tipo: 'data', dado: 'data_fim_real', ordem: 'data_fim_real' },
		visita_tecnica: { rotulo: 'Visita técnica (VT)', grupo: 'Implantação', tipo: 'data', sql: 'projeto.DATA_VISITA_TECNICA', implantacao: true },
		survey: { rotulo: 'Survey', grupo: 'Implantação', tipo: 'data', sql: 'projeto.DATA_SURVEY', implantacao: true },
		projeto_concluido: { rotulo: 'Projeto concluído', grupo: 'Implantação', tipo: 'data', sql: 'projeto.DATA_PROJETO', implantacao: true },
		qtd_lancamentos: { rotulo: 'Lançamentos', grupo: 'Movimento', tipo: 'numero', padrao: true, dado: 'qtd_lancamentos', ordem: 'qtd_lancamentos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		qtd_pagar: { rotulo: 'Contas a pagar', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.pagar(f)}, 0)` },
		qtd_receber: { rotulo: 'Contas a receber', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.receber(f)}, 0)` },
		total_pagar: { rotulo: 'Total a pagar (lançado)', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.totalPagar(f)}, 0)`, permissao: PAGAR },
		pago: { rotulo: 'Pago (realizado)', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.pago(f)}, 0)`, permissao: PAGAR },
		pagar_aberto: { rotulo: 'A pagar em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.pagarAberto(f)}, 0)`, permissao: PAGAR },
		total_receber: { rotulo: 'Total a receber (lançado)', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.totalReceber(f)}, 0)`, permissao: RECEBER },
		recebido: { rotulo: 'Recebido (realizado)', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.recebido(f)}, 0)`, permissao: RECEBER },
		receber_aberto: { rotulo: 'A receber em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.receberAberto(f)}, 0)`, permissao: RECEBER },
		ultimo_lancamento: { rotulo: 'Último lançamento', grupo: 'Movimento', tipo: 'data', sql: MOV.ultimo(f) },
		qtd_atividades: { rotulo: 'Atividades', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.atividades()}, 0)` },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: 'NULLIF(projeto.PROJURIS_ID, 0)' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em andamento (iniciados e sem fim real)', definicao: { op: 'E', itens: [{ campo: 'inicio_real', operador: 'preenchido' }, { campo: 'fim_real', operador: 'vazio' }] } },
	{ nome: 'Com fim estimado vencido e sem fim real', definicao: { op: 'E', itens: [{ campo: 'fim_estimado', operador: 'mais_de_dias', valor: 0 }, { campo: 'fim_real', operador: 'vazio' }] } },
	{ nome: 'Sem responsável', definicao: { op: 'E', itens: [{ campo: 'responsavel', operador: 'vazio' }] } },
	{ nome: 'Sem status', definicao: { op: 'E', itens: [{ campo: 'status', operador: 'vazio' }] } },
	{ nome: 'Sem interessados', definicao: { op: 'E', itens: [{ campo: 'interessado', operador: 'vazio' }] } },
	{ nome: 'Com contas a pagar em aberto', definicao: { op: 'E', itens: [{ campo: 'pagar_aberto', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem lançamentos', definicao: { op: 'E', itens: [{ campo: 'lancamentos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Ativos com VT, survey ou projeto pendente', implantacao: true, definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { op: 'OU', itens: [{ campo: 'visita_tecnica', operador: 'vazio' }, { campo: 'survey', operador: 'vazio' }, { campo: 'projeto_concluido', operador: 'vazio' }] }] } },
];

// As colunas da implantação (VT, survey, projeto) só existem depois do script_projeto_vt_survey.sql: conferidas a cada
// 5 minutos por empresa; sem elas, os campos e colunas saem do catálogo e a tela funciona como antes.
const cacheColunas = bancoEmpresa.porEmpresa(() => ({ existe: false, em: 0 }));
async function temDatasImplantacao() {
	const cache = cacheColunas();
	if (cache.em && Date.now() - cache.em < 300000) return cache.existe;
	try {
		const linhas = await dbPublico.query(`SHOW COLUMNS FROM ${PUB()}.projeto LIKE 'DATA_PROJETO'`, { type: QueryTypes.SELECT });
		cache.existe = linhas.length > 0;
		cache.em = Date.now();
	} catch (erro) {
		// Falha de consulta não vira "coluna inexistente" por 5 minutos
		console.error('[Projeto] Falha ao conferir as colunas de VT/survey/projeto:', erro && erro.message);
		return false;
	}
	return cache.existe;
}

// Modelos de projeto (script_projetos_modelos.sql: projeto.MODELO e MODELO_ORIGEM_ID), conferidos como as colunas da
// implantação. Sem as colunas, os modelos ficam indisponíveis e as telas funcionam como antes.
const cacheModelo = bancoEmpresa.porEmpresa(() => ({ existe: false, em: 0 }));
async function temModelo() {
	const cache = cacheModelo();
	if (cache.em && Date.now() - cache.em < 300000) return cache.existe;
	try {
		const linhas = await dbPublico.query(`SHOW COLUMNS FROM ${PUB()}.projeto LIKE 'MODELO_ORIGEM_ID'`, { type: QueryTypes.SELECT });
		cache.existe = linhas.length > 0;
		cache.em = Date.now();
	} catch (erro) {
		console.error('[Projeto] Falha ao conferir as colunas dos modelos de projeto:', erro && erro.message);
		return false;
	}
	return cache.existe;
}

/**
 * Condição dos modelos sobre o apelido de publico.projeto: valor 'S' = só os modelos, 'todos' = sem condição e o
 * padrão (vazio ou 'N') = só os projetos comuns (os modelos ficam fora das listagens e buscas normais). null = sem
 * condição (inclusive na base sem as colunas, onde 'S' não traz nada).
 */
async function condicaoModelo(apelido = 'projeto', valor = '') {
	const v = String(valor || '').trim().toUpperCase();
	if (v === 'TODOS') return null;
	if (!(await temModelo())) return v === 'S' ? '1 = 0' : null;
	return v === 'S' ? `${apelido}.MODELO = 'S'` : `${apelido}.MODELO = 'N'`;
}

/** Tira os registros de projetos-modelo de uma listagem que guarda o código do projeto (tarefas, atividades...). */
async function semModelosEm(coluna) {
	if (!(await temModelo())) return null;
	return `${coluna} NOT IN (SELECT pm.ID_PROJETO FROM ${PUB()}.projeto pm WHERE pm.MODELO = 'S')`;
}

async function filtrarCatalogo(catalogo) {
	const [implantacao, modelo] = await Promise.all([temDatasImplantacao(), temModelo()]);
	return Object.fromEntries(Object.entries(catalogo).filter(([, c]) => (implantacao || !c.implantacao) && (modelo || !c.modelo)));
}
const camposDisponiveis = async (f = '') => filtrarCatalogo(campos(f));
const colunasDisponiveis = async (f = '') => filtrarCatalogo(colunas(f));

/**
 * Campos e colunas que o usuário pode usar: o código no ProJuris só com a integração ligada (utils/projuris_campo.js) e
 * os valores de contas a pagar (115.01) e a receber (102.01) só com a permissão de consulta da tela de origem.
 */
async function permitido(req) {
	const projuris = await require('../../utils/projuris_campo').permitido(req);
	const usuario = req && req.userId;
	const [pagar, receber] = usuario ? await Promise.all([helper.verificarPermissao(PAGAR, usuario), helper.verificarPermissao(RECEBER, usuario)]) : [false, false];
	const liberadas = { [PAGAR]: !!pagar, [RECEBER]: !!receber };
	return (chave, c) => projuris(chave, c) && (!c || !c.permissao || !!liberadas[c.permissao]);
}

/** Status de projeto para a lista do filtro (inativos marcados). */
const opcoesStatus = () => dbPublico.query(`SELECT CODIGO valor, IF(SITUACAO = 'False', CONCAT(TRIM(DESCRICAO), ' (inativo)'), TRIM(DESCRICAO)) texto
	FROM ${PUB()}.cad_status WHERE UPPER(STATUS_PROJETO) = 'TRUE' ORDER BY SITUACAO = 'False', DESCRICAO`, { type: QueryTypes.SELECT }).catch(() => []);

/** GET /projeto/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		const tem = await temDatasImplantacao();
		const opcoes = { status: await opcoesStatus() };
		res.json({
			campos: catalogoPublico(await camposDisponiveis(), await permitido(req))
				.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)),
			atalhos: ATALHOS.filter((a) => tem || !a.implantacao).map(({ nome, definicao }) => ({ nome, definicao })),
		});
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de projetos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, camposDisponiveis, colunasDisponiveis, temDatasImplantacao, temModelo, condicaoModelo, semModelosEm, permitido, catalogo, NOME, opcoesStatus };
