const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Atividades do projeto
 * (controllers/geral/projeto_atividade.js). A listagem é SQL próprio sobre publico.projeto_atividades (apelido "a").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * A atividade é cadastro compartilhado (pertence ao projeto, não a uma empresa); os números de movimento (contas a
 * pagar/receber) seguem as empresas liberadas para o usuário: campos() e colunas() recebem a condição de
 * filiais_usuario (ex.: ' AND x.FILIAL IN (1,3)'), sempre sobre o apelido "x".
 * O código no ProJuris (projuris: true) só aparece com a integração ligada (utils/projuris_campo.js).
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PUB = () => bancoEmpresa.banco('publico');
const data = (coluna) => `NULLIF(${coluna}, '0000-00-00')`;
const NAO_PAGO = "(x.DATA_PGTO IS NULL OR x.DATA_PGTO <= '1900-01-01')";
const horas = (coluna) => `ROUND(TIME_TO_SEC(${coluna}) / 3600, 2)`;

// Nomes dos vínculos (0 = sem vínculo)
const NOME = {
	projeto: () => `(SELECT TRIM(p.DESCRICAO) FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = a.LIG_ID_PROJETO AND a.LIG_ID_PROJETO > 0)`,
	projetoAtivo: () => `(SELECT IF(p.ATIVO = 'N', 'N', 'S') FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = a.LIG_ID_PROJETO AND a.LIG_ID_PROJETO > 0)`,
	tipo: () => `(SELECT TRIM(t.DESCRICAO) FROM ${PUB()}.projeto_cadatividade t WHERE t.ID_CADATIVIDADE = a.LIG_ID_CADATIVIDADE AND a.LIG_ID_CADATIVIDADE > 0)`,
};

// Andamento pelas datas reais (como o desktop não tem situação, a tela calcula): N não iniciada, A em andamento, C concluída
const ANDAMENTO = `(CASE WHEN a.DATA_FIM_REAL > '1900-01-01' THEN 'C' WHEN a.DATA_INICIO_REAL > '1900-01-01' THEN 'A' ELSE 'N' END)`;
const ANDAMENTOS = [{ valor: 'N', texto: 'Não iniciada' }, { valor: 'A', texto: 'Em andamento' }, { valor: 'C', texto: 'Concluída' }];

// Movimento da atividade (ct_pagar/ct_receb.ID_ATIVIDADE)
const MOV = {
	pagar: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_pagar x WHERE x.ID_ATIVIDADE = a.ID_ATIVIDADE${f})`,
	receber: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_receb x WHERE x.ID_ATIVIDADE = a.ID_ATIVIDADE${f})`,
	pagarAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_pagar x WHERE x.ID_ATIVIDADE = a.ID_ATIVIDADE AND ${NAO_PAGO}${f})`,
	receberAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_receb x WHERE x.ID_ATIVIDADE = a.ID_ATIVIDADE AND ${NAO_PAGO}${f})`,
};
const LANCAMENTOS = (f = '') => `(${MOV.pagar(f)} + ${MOV.receber(f)})`;

/** Campos do filtro avançado. f: condição das empresas liberadas sobre o apelido "x". */
function campos(f = '') {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'a.ID_ATIVIDADE' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'a.DESCRICAO' },
		get tipo() { return { rotulo: 'Tipo de atividade', grupo: 'Identificação', tipo: 'texto', sql: NOME.tipo(), semValor: '(a.LIG_ID_CADATIVIDADE IS NULL OR a.LIG_ID_CADATIVIDADE = 0)' }; },
		andamento: { rotulo: 'Andamento', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: ANDAMENTO, ajuda: 'Pelas datas reais: sem início real = não iniciada; com início e sem fim real = em andamento; com fim real = concluída.' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: data('a.DATA_CADASTRO') },
		observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', sql: 'a.OBS_GERAL' },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: 'CAST(NULLIF(a.PROJURIS_ID, 0) AS CHAR)', ajuda: 'Unidade (nível 3) do ProJuris ligada à atividade. Vazio: sem vínculo.' },

		// Projeto
		get projeto() { return { rotulo: 'Projeto (descrição)', grupo: 'Projeto', tipo: 'texto', sql: NOME.projeto() }; },
		projeto_codigo: { rotulo: 'Projeto (código)', grupo: 'Projeto', tipo: 'numero', sql: 'a.LIG_ID_PROJETO' },
		get projeto_ativo() { return { rotulo: 'Projeto ativo', grupo: 'Projeto', tipo: 'sn', sql: NOME.projetoAtivo() }; },

		// Prazos e esforço
		inicio_estimado: { rotulo: 'Início estimado', grupo: 'Prazos', tipo: 'data', sql: data('a.DATA_INICIO_ESTIMADO') },
		fim_estimado: { rotulo: 'Fim estimado', grupo: 'Prazos', tipo: 'data', sql: data('a.DATA_FIM_ESTIMADO') },
		inicio_real: { rotulo: 'Início real', grupo: 'Prazos', tipo: 'data', sql: data('a.DATA_INICIO_REAL') },
		fim_real: { rotulo: 'Fim real', grupo: 'Prazos', tipo: 'data', sql: data('a.DATA_FIM_REAL') },
		esforco_estimado: { rotulo: 'Esforço estimado (horas)', grupo: 'Prazos', tipo: 'numero', unidade: 'h', sql: horas('a.ESFORCO_ESTIMADO') },
		esforco_real: { rotulo: 'Esforço real (horas)', grupo: 'Prazos', tipo: 'numero', unidade: 'h', sql: horas('a.ESFORCO_REAL') },

		// Valores
		custo_estimado: { rotulo: 'Custo estimado', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'a.CUSTO_ESTIMADO' },
		custo_real: { rotulo: 'Custo real', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'a.CUSTO_REAL' },
		receita_estimada: { rotulo: 'Receita estimada', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'a.RECEBIMENTO_ESTIMADO' },
		receita_real: { rotulo: 'Receita real', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'a.RECEBIMENTO_REAL' },
		honorario: { rotulo: 'Honorário devedor (%)', grupo: 'Valores', tipo: 'numero', unidade: '%', sql: 'a.PERCENTUAL_HONORARIO_DEVEDOR' },

		// Movimento (só das empresas liberadas para o usuário)
		lancamentos: { rotulo: 'Lançamentos (contas a pagar e a receber)', grupo: 'Movimento', tipo: 'numero', sql: LANCAMENTOS(f), ajuda: 'Quantidade de contas a pagar e a receber desta atividade, nas empresas liberadas para você.' },
		qtd_pagar: { rotulo: 'Contas a pagar', grupo: 'Movimento', tipo: 'numero', sql: MOV.pagar(f) },
		qtd_receber: { rotulo: 'Contas a receber', grupo: 'Movimento', tipo: 'numero', sql: MOV.receber(f) },
		pagar_aberto: { rotulo: 'Valor a pagar em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.pagarAberto(f) },
		receber_aberto: { rotulo: 'Valor a receber em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.receberAberto(f) },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem. Tipos próprios da tela (desenhados no front): atividade (descrição com
 * o tipo abaixo), projeto (descrição com o código) e andamento (selo).
 */
function colunas(f = '') {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'id_atividade', ordem: 'id_atividade' },
		atividade: { rotulo: 'Atividade', grupo: 'Identificação', tipo: 'atividade', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		projeto: { rotulo: 'Projeto (obra)', grupo: 'Projeto', tipo: 'projeto', padrao: true, dado: 'nome_projeto', ordem: 'nome_projeto' },
		tipo: { rotulo: 'Tipo de atividade', grupo: 'Identificação', tipo: 'texto', dado: 'nome_tipo', ordem: 'nome_tipo' },
		inicio_estimado: { rotulo: 'Início estimado', grupo: 'Prazos', tipo: 'data', padrao: true, dado: 'data_inicio_estimado', ordem: 'data_inicio_estimado' },
		fim_estimado: { rotulo: 'Fim estimado', grupo: 'Prazos', tipo: 'data', padrao: true, dado: 'data_fim_estimado', ordem: 'data_fim_estimado' },
		inicio_real: { rotulo: 'Início real', grupo: 'Prazos', tipo: 'data', dado: 'data_inicio_real', ordem: 'data_inicio_real' },
		fim_real: { rotulo: 'Fim real', grupo: 'Prazos', tipo: 'data', dado: 'data_fim_real', ordem: 'data_fim_real' },
		esforco_estimado: { rotulo: 'Esforço estimado', grupo: 'Prazos', tipo: 'esforco', dado: 'esforco_estimado', ordem: 'esforco_estimado' },
		esforco_real: { rotulo: 'Esforço real', grupo: 'Prazos', tipo: 'esforco', dado: 'esforco_real', ordem: 'esforco_real' },
		custo_estimado: { rotulo: 'Custo estimado', grupo: 'Valores', tipo: 'moeda', dado: 'custo_estimado', ordem: 'custo_estimado' },
		custo_real: { rotulo: 'Custo real', grupo: 'Valores', tipo: 'moeda', dado: 'custo_real', ordem: 'custo_real' },
		receita_estimada: { rotulo: 'Receita estimada', grupo: 'Valores', tipo: 'moeda', dado: 'recebimento_estimado', ordem: 'recebimento_estimado' },
		receita_real: { rotulo: 'Receita real', grupo: 'Valores', tipo: 'moeda', dado: 'recebimento_real', ordem: 'recebimento_real' },
		honorario: { rotulo: 'Honorário devedor (%)', grupo: 'Valores', tipo: 'numero', dado: 'percentual_honorario_devedor', ordem: 'percentual_honorario_devedor' },
		qtd_lancamentos: { rotulo: 'Lançamentos', grupo: 'Movimento', tipo: 'numero', padrao: true, dado: 'qtd_lancamentos', ordem: 'qtd_lancamentos' },
		andamento: { rotulo: 'Andamento', grupo: 'Identificação', tipo: 'andamento', padrao: true, dado: 'andamento', ordem: 'andamento' },

		qtd_pagar: { rotulo: 'Contas a pagar', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.pagar(f)}, 0)` },
		qtd_receber: { rotulo: 'Contas a receber', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.receber(f)}, 0)` },
		pagar_aberto: { rotulo: 'A pagar em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.pagarAberto(f)}, 0)` },
		receber_aberto: { rotulo: 'A receber em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.receberAberto(f)}, 0)` },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: 'NULLIF(a.PROJURIS_ID, 0)' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em andamento', definicao: { op: 'E', itens: [{ campo: 'andamento', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Com fim estimado vencido e sem fim real', definicao: { op: 'E', itens: [{ campo: 'fim_estimado', operador: 'mais_de_dias', valor: 0 }, { campo: 'fim_real', operador: 'vazio' }] } },
	{ nome: 'Sem lançamentos', definicao: { op: 'E', itens: [{ campo: 'lancamentos', operador: 'igual', valor: 0 }] } },
	{ nome: 'De projetos inativos', definicao: { op: 'E', itens: [{ campo: 'projeto_ativo', operador: 'nao' }] } },
	{ nome: 'Cadastradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela, menos o código no ProJuris sem a integração ligada. */
async function permitido(req) {
	return require('../../utils/projuris_campo').permitido(req);
}

/** GET /projeto_atividade/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (c.campo === 'andamento' ? { ...c, opcoes: ANDAMENTOS } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das atividades do projeto:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, NOME, ANDAMENTO, ANDAMENTOS, LANCAMENTOS };
