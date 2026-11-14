const { QueryTypes } = require('sequelize');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const dbPublico = require('../../databases/sq_publico');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Projetos (obras)
 * (controllers/geral/projeto.js). A listagem usa o Sequelize sobre publico.projeto (apelido "projeto").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * Os números de movimento (contas a pagar/receber) seguem as empresas liberadas para o usuário:
 * campos() e colunas() recebem a condição de filiais_usuario (ex.: ' AND x.FILIAL IN (1,3)'), sempre sobre o apelido "x".
 */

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
};

// Movimento do projeto (ct_pagar/ct_receb.ID_PROJETO)
const MOV = {
	pagar: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO${f})`,
	receber: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_receb x WHERE x.ID_PROJETO = projeto.ID_PROJETO${f})`,
	pagarAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO AND ${NAO_PAGO}${f})`,
	receberAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_receb x WHERE x.ID_PROJETO = projeto.ID_PROJETO AND ${NAO_PAGO}${f})`,
	totalPagar: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO${f})`,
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

		// Vínculos
		cliente: { rotulo: 'Cliente (nome)', grupo: 'Vínculos', tipo: 'texto', sql: NOME.cliente(), semValor: '(projeto.LIG_ID_CLIENTE IS NULL OR projeto.LIG_ID_CLIENTE = 0)' },
		cliente_codigo: { rotulo: 'Cliente (código)', grupo: 'Vínculos', tipo: 'numero', sql: 'projeto.LIG_ID_CLIENTE' },
		centro_custo: { rotulo: 'Centro de custo (nome)', grupo: 'Vínculos', tipo: 'texto', sql: NOME.centro(), semValor: '(projeto.ID_CENTROCUSTO IS NULL OR projeto.ID_CENTROCUSTO = 0)' },
		centro_custo_codigo: { rotulo: 'Centro de custo (código)', grupo: 'Vínculos', tipo: 'numero', sql: 'projeto.ID_CENTROCUSTO' },
		responsavel: { rotulo: 'Responsável (nome)', grupo: 'Vínculos', tipo: 'texto', sql: NOME.responsavel(), semValor: '(projeto.LIG_ID_RESPONSAVEL IS NULL OR projeto.LIG_ID_RESPONSAVEL = 0)' },
		responsavel_codigo: { rotulo: 'Responsável (código)', grupo: 'Vínculos', tipo: 'numero', sql: 'projeto.LIG_ID_RESPONSAVEL' },

		// Prazos
		inicio_estimado: { rotulo: 'Início estimado', grupo: 'Prazos', tipo: 'data', sql: data('projeto.DATA_INICIO_ESTIMADO') },
		fim_estimado: { rotulo: 'Fim estimado', grupo: 'Prazos', tipo: 'data', sql: data('projeto.DATA_FIM_ESTIMADO') },
		inicio_real: { rotulo: 'Início real', grupo: 'Prazos', tipo: 'data', sql: data('projeto.DATA_INICIO_REAL') },
		fim_real: { rotulo: 'Fim real', grupo: 'Prazos', tipo: 'data', sql: data('projeto.DATA_FIM_REAL') },

		// Implantação (script_projeto_vt_survey.sql; vazio = ainda não feito)
		visita_tecnica: { rotulo: 'Visita técnica (VT)', grupo: 'Implantação', tipo: 'data', sql: 'projeto.DATA_VISITA_TECNICA', implantacao: true },
		survey: { rotulo: 'Survey', grupo: 'Implantação', tipo: 'data', sql: 'projeto.DATA_SURVEY', implantacao: true },
		projeto_concluido: { rotulo: 'Projeto concluído', grupo: 'Implantação', tipo: 'data', sql: 'projeto.DATA_PROJETO', implantacao: true },

		// Movimento (só das empresas liberadas para o usuário)
		lancamentos: { rotulo: 'Lançamentos (contas a pagar e a receber)', grupo: 'Movimento', tipo: 'numero', sql: `(${MOV.pagar(f)} + ${MOV.receber(f)})`, ajuda: 'Quantidade de contas a pagar e a receber deste projeto, nas empresas liberadas para você.' },
		qtd_pagar: { rotulo: 'Contas a pagar', grupo: 'Movimento', tipo: 'numero', sql: MOV.pagar(f) },
		qtd_receber: { rotulo: 'Contas a receber', grupo: 'Movimento', tipo: 'numero', sql: MOV.receber(f) },
		total_pagar: { rotulo: 'Valor total a pagar (lançado)', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.totalPagar(f) },
		pagar_aberto: { rotulo: 'Valor a pagar em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.pagarAberto(f) },
		receber_aberto: { rotulo: 'Valor a receber em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.receberAberto(f) },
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
		projeto: { rotulo: 'Projeto (obra)', grupo: 'Identificação', tipo: 'projeto', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		responsavel: { rotulo: 'Responsável', grupo: 'Vínculos', tipo: 'texto', padrao: true, dado: 'nome_responsavel', ordem: 'nome_responsavel' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Vínculos', tipo: 'texto', dado: 'nome_centro_custo', ordem: 'nome_centro_custo' },
		cliente: { rotulo: 'Cliente', grupo: 'Vínculos', tipo: 'texto', dado: 'nome_cliente', ordem: 'nome_cliente' },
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
		total_pagar: { rotulo: 'Total a pagar (lançado)', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.totalPagar(f)}, 0)` },
		pagar_aberto: { rotulo: 'A pagar em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.pagarAberto(f)}, 0)` },
		receber_aberto: { rotulo: 'A receber em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.receberAberto(f)}, 0)` },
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
const semImplantacao = (catalogo) => Object.fromEntries(Object.entries(catalogo).filter(([, c]) => !c.implantacao));
const camposDisponiveis = async (f = '') => ((await temDatasImplantacao()) ? campos(f) : semImplantacao(campos(f)));
const colunasDisponiveis = async (f = '') => ((await temDatasImplantacao()) ? colunas(f) : semImplantacao(colunas(f)));

/** Todos os campos valem para quem consulta a tela, menos o código no ProJuris sem a integração ligada (utils/projuris_campo.js). */
async function permitido(req) {
	return require('../../utils/projuris_campo').permitido(req);
}

/** GET /projeto/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		const tem = await temDatasImplantacao();
		res.json({
			campos: catalogoPublico(await camposDisponiveis(), await permitido(req)),
			atalhos: ATALHOS.filter((a) => tem || !a.implantacao).map(({ nome, definicao }) => ({ nome, definicao })),
		});
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de projetos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, camposDisponiveis, colunasDisponiveis, temDatasImplantacao, permitido, catalogo, NOME };
