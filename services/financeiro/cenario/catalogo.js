const bancoEmpresa = require('../../../utils/banco_empresa');
const modulos = require('../../../utils/modulos_cliente');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos cenários (principal.cenarios "C" com a empresa "E", o centro
 * de custo "CC", o projeto "PJ" e a atividade "PA" do banco público). Mantenha CAMPOS e COLUNAS alinhados.
 * Itens com `projeto: true` só aparecem com o módulo de projetos contratado (como o desktop, que esconde o quadro).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const MESES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const SOMA_MESES = (a) => MESES.map((m) => `${a}.VALOR_${m}`).join(' + ');
const data = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;

const EMPRESA = "IF(C.FILIAL > 0, CONCAT(LPAD(C.FILIAL, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), TRIM(E.NOME_REDUZ), '(não existe mais)')), 'Todas')";

/** Total previsto no ano das contas analíticas de receita (R) ou despesa (D) do cenário. */
const TOTAL = (tipo) => `(SELECT COALESCE(SUM(${SOMA_MESES('X')}), 0) FROM ${PRI()}.cenario_previsao X
	JOIN ${PRI()}.plano_financeiro Y ON Y.CODIGO = X.ID_CONTA WHERE X.CENARIO = C.CODIGO AND Y.TIPO = 'O' AND Y.RECEITA_DESPESA = '${tipo}')`;
const RESULTADO = () => `(${TOTAL('R')} - ${TOTAL('D')})`;
const QTD_CONTAS = () => `(SELECT COUNT(*) FROM ${PRI()}.cenario_previsao X WHERE X.CENARIO = C.CODIGO)`;
const QTD_PREENCHIDAS = () => `(SELECT COUNT(*) FROM ${PRI()}.cenario_previsao X JOIN ${PRI()}.plano_financeiro Y ON Y.CODIGO = X.ID_CONTA
	WHERE X.CENARIO = C.CODIGO AND Y.TIPO = 'O' AND (${MESES.map((m) => `X.VALOR_${m} <> 0`).join(' OR ')}))`;

const FROM = () => `FROM ${PRI()}.cenarios C
	LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = C.FILIAL AND C.FILIAL > 0
	LEFT JOIN ${PRI()}.centro_custo CC ON CC.CODIGO = C.LIG_ID_CENTROCUSTO AND C.LIG_ID_CENTROCUSTO > 0
	LEFT JOIN ${PUB()}.projeto PJ ON PJ.ID_PROJETO = C.ID_PROJETO AND C.ID_PROJETO > 0
	LEFT JOIN ${PUB()}.projeto_atividades PA ON PA.ID_ATIVIDADE = C.ID_ATIVIDADE AND C.ID_ATIVIDADE > 0`;

const OPCOES_SN = [{ valor: 'S', texto: 'Sim' }, { valor: 'N', texto: 'Não' }];

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Código do cenário', grupo: 'Cenário', tipo: 'numero', sql: 'C.CODIGO' },
		nome: { rotulo: 'Descrição', grupo: 'Cenário', tipo: 'texto', sql: 'C.NOME' },
		ano: { rotulo: 'Ano', grupo: 'Cenário', tipo: 'numero', sql: 'C.ANO' },
		teto_gastos: { rotulo: 'Teto de gastos', grupo: 'Cenário', tipo: 'sn', sql: 'C.TETO_GASTOS', ajuda: 'Cenário usado como teto de gastos dos títulos a pagar.' },
		empresa: { rotulo: 'Empresa (código; 0 = todas)', grupo: 'Cenário', tipo: 'numero', sql: 'C.FILIAL' },
		empresa_nome: { rotulo: 'Nome da empresa', grupo: 'Cenário', tipo: 'texto', sql: 'COALESCE(E.NOME_FANTASIA, E.NOME_REDUZ)' },
		centro: { rotulo: 'Centro de custo (código)', grupo: 'Vínculos', tipo: 'numero', sql: 'C.LIG_ID_CENTROCUSTO' },
		centro_nome: { rotulo: 'Nome do centro de custo', grupo: 'Vínculos', tipo: 'texto', sql: 'CC.NOME' },
		projeto: { rotulo: 'Projeto (código)', grupo: 'Vínculos', tipo: 'numero', sql: 'C.ID_PROJETO', projeto: true },
		projeto_nome: { rotulo: 'Descrição do projeto', grupo: 'Vínculos', tipo: 'texto', sql: 'PJ.DESCRICAO', projeto: true },
		atividade_nome: { rotulo: 'Descrição da atividade', grupo: 'Vínculos', tipo: 'texto', sql: 'PA.DESCRICAO', projeto: true },
		receita: { rotulo: 'Receita prevista no ano', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: TOTAL('R') },
		despesa: { rotulo: 'Despesa prevista no ano', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: TOTAL('D') },
		resultado: { rotulo: 'Resultado previsto no ano', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: RESULTADO(), ajuda: 'Receita menos despesa previstas nas contas analíticas.' },
		preenchidas: { rotulo: 'Contas com valor previsto', grupo: 'Valores', tipo: 'numero', sql: QTD_PREENCHIDAS(), ajuda: 'Quantas contas analíticas têm algum mês com valor.' },
		data_geracao: { rotulo: 'Data de criação', grupo: 'Cenário', tipo: 'data', sql: data('C.DATA_GERACAO') },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Cenário', tipo: 'data', sql: data('C.DATA_ALTERACAO') },
	};
}

/*
 * Colunas da grid: as padrão reproduzem a grid do desktop (código, descrição, ano, empresa, centro de custo, teto)
 * mais o resultado previsto. Tipo próprio (desenhado no front): cenario (descrição com o ano).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Cenário', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Cenário', grupo: 'Cenário', tipo: 'cenario', padrao: true, fixa: true, dado: 'nome', ordem: 'nome' },
		ano: { rotulo: 'Ano', grupo: 'Cenário', tipo: 'numero', padrao: true, dado: 'ano', ordem: 'ano' },
		empresa: { rotulo: 'Empresa', grupo: 'Cenário', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		centro: { rotulo: 'Centro de custo', grupo: 'Vínculos', tipo: 'texto', padrao: true, dado: 'centro_texto', ordem: 'centro' },
		teto_gastos: { rotulo: 'Teto de gastos', grupo: 'Cenário', tipo: 'sn', padrao: true, dado: 'teto_gastos', ordem: 'teto_gastos' },
		resultado: { rotulo: 'Resultado previsto', grupo: 'Valores', tipo: 'moeda', padrao: true, sql: RESULTADO() },

		projeto: { rotulo: 'Projeto', grupo: 'Vínculos', tipo: 'texto', dado: 'projeto_texto', ordem: 'projeto', projeto: true },
		atividade: { rotulo: 'Atividade', grupo: 'Vínculos', tipo: 'texto', dado: 'atividade_texto', projeto: true },
		receita: { rotulo: 'Receita prevista', grupo: 'Valores', tipo: 'moeda', sql: TOTAL('R') },
		despesa: { rotulo: 'Despesa prevista', grupo: 'Valores', tipo: 'moeda', sql: TOTAL('D') },
		contas: { rotulo: 'Contas no cenário', grupo: 'Valores', tipo: 'numero', sql: QTD_CONTAS() },
		preenchidas: { rotulo: 'Contas com valor', grupo: 'Valores', tipo: 'numero', sql: QTD_PREENCHIDAS() },
		data_geracao: { rotulo: 'Criado em', grupo: 'Cenário', tipo: 'data', dado: 'data_geracao', ordem: 'data_geracao' },
		data_alteracao: { rotulo: 'Alterado em', grupo: 'Cenário', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	};
}

const ORDENACOES = {
	codigo: 'C.CODIGO', nome: 'C.NOME', ano: 'C.ANO', empresa: 'C.FILIAL', centro: 'CC.NOME', teto_gastos: 'C.TETO_GASTOS',
	projeto: 'PJ.DESCRICAO', data_geracao: 'C.DATA_GERACAO', data_alteracao: 'C.DATA_ALTERACAO',
};

const ATALHOS = [
	{ nome: 'Cenários do ano atual', definicao: { op: 'E', itens: [{ campo: 'ano', operador: 'igual', valor: new Date().getFullYear() }] } },
	{ nome: 'Tetos de gastos', definicao: { op: 'E', itens: [{ campo: 'teto_gastos', operador: 'sim' }] } },
	{ nome: 'Cenários sem valores lançados', definicao: { op: 'E', itens: [{ campo: 'preenchidas', operador: 'igual', valor: 0 }] } },
];

/** Filtro dos itens do catálogo: os de projeto só com o módulo de projetos contratado. */
async function permitido() {
	const comProjetos = await modulos.ativo('projeto').catch(() => false);
	return (chave, item) => comProjetos || !(item && item.projeto);
}

module.exports = { MESES, SOMA_MESES, EMPRESA, TOTAL, RESULTADO, QTD_CONTAS, FROM, OPCOES_SN, data, campos, colunas, ORDENACOES, ATALHOS, permitido };
