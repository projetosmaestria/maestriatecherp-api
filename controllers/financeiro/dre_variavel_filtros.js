const { catalogoPublico } = require('../../utils/filtro_avancado');
const { sqlUso } = require('../../services/financeiro/dre_bloco_variavel');
const ajustes = require('../../services/financeiro/dre_ajustes');

/*
 * Filtro avançado e colunas da grid de Financeiro > Variáveis de DRE (controllers/financeiro/dre_variavel.js).
 * A listagem usa o Sequelize sobre dre_variavel (apelido "dre_variavel", banco _financeiro).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const ORIGENS = { C: 'Calculada pelo sistema', D: 'Digitada no DRE' };
const CALCULOS = { cmv: 'Custo das mercadorias vendidas (CMV)', faturamento: 'Faturamento', frete: 'Frete', ...ajustes.NOMES };
// Nome curto do CMV na grid; os demais com o nome do cálculo
const CURTOS = { ...CALCULOS, cmv: 'CMV' };
const lista = (textos) => textos.map((t) => `'${t}'`).join(', ');
const MODOS = { B: 'Marcadas com Vendas/BI', L: 'Escolhidas na lista' };
const CALCULO = "LOWER(IF(dre_variavel.ORIGEM = 'C', COALESCE(dre_variavel.CALCULO, dre_variavel.IDENTIFICADOR), ''))";
const QTD_TRANSACOES = '(SELECT COUNT(*) FROM dre_variavel_transacao t WHERE t.VARIAVEL_ID = dre_variavel.CODIGO)';
const MODELOS = () => `(SELECT COUNT(DISTINCT b.DRE_MODELO_ID) FROM dre_modelo_bloco b JOIN ${sqlUso()} u ON u.BLOCO_ID = b.CODIGO WHERE u.VARIAVEL_ID = dre_variavel.CODIGO)`;
const NOMES_MODELOS = () => `(SELECT GROUP_CONCAT(DISTINCT m.NOME ORDER BY m.NOME SEPARATOR ', ') FROM dre_modelo_bloco b JOIN dre_modelo m ON m.CODIGO = b.DRE_MODELO_ID JOIN ${sqlUso()} u ON u.BLOCO_ID = b.CODIGO WHERE u.VARIAVEL_ID = dre_variavel.CODIGO)`;
const VALORES = '(SELECT COUNT(*) FROM dre_variavel_valor x WHERE x.VARIAVEL_ID = dre_variavel.CODIGO)';

/** Campos do filtro avançado. */
function campos() {
	return {
		nome: { rotulo: 'Nome da variável', grupo: 'Identificação', tipo: 'texto', sql: 'dre_variavel.NOME' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'dre_variavel.CODIGO' },
		identificador: { rotulo: 'Identificador', grupo: 'Identificação', tipo: 'texto', sql: 'dre_variavel.IDENTIFICADOR' },
		descricao: { rotulo: 'Descrição / finalidade', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(dre_variavel.DESCRICAO, '')" },
		origem: { rotulo: 'Origem do valor', grupo: 'Identificação', tipo: 'lista', sql: 'dre_variavel.ORIGEM' },
		ativo: { rotulo: 'Cadastro ativo', grupo: 'Identificação', tipo: 'sn', sql: 'dre_variavel.ATIVO' },
		calculo: { rotulo: 'Cálculo do sistema', grupo: 'Cálculo', tipo: 'lista', sql: CALCULO },
		transacoes_modo: { rotulo: 'Transações consideradas', grupo: 'Cálculo', tipo: 'lista', sql: "IFNULL(dre_variavel.TRANSACOES_MODO, '')" },
		qtd_transacoes: { rotulo: 'Quantidade de transações escolhidas', grupo: 'Cálculo', tipo: 'numero', sql: QTD_TRANSACOES },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'DATE(dre_variavel.DATA_CADASTRO)' },
		modelos: { rotulo: 'Quantidade de modelos que usam', grupo: 'Uso', tipo: 'numero', sql: MODELOS() },
		em_uso: { rotulo: 'Usada em algum modelo', grupo: 'Uso', tipo: 'sn', sql: `IF(${MODELOS()} > 0, 'S', 'N')` },
		com_valores: { rotulo: 'Tem valores digitados no DRE', grupo: 'Uso', tipo: 'sn', sql: `IF(${VALORES} > 0, 'S', 'N')` },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela: codigo, variavel (nome com o identificador), origem e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Variável', grupo: 'Identificação', tipo: 'variavel', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		origem: { rotulo: 'Origem', grupo: 'Identificação', tipo: 'origem', padrao: true, dado: 'origem', ordem: 'origem' },
		modelos: { rotulo: 'Modelos', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: MODELOS() },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		calculo: { rotulo: 'Cálculo', grupo: 'Cálculo', tipo: 'texto', sql: `ELT(FIELD(${CALCULO}, ${lista(Object.keys(CURTOS))}), ${lista(Object.values(CURTOS))})` },
		transacoes_modo: { rotulo: 'Transações', grupo: 'Cálculo', tipo: 'texto', sql: `IF(dre_variavel.TRANSACOES_MODO = 'L', CONCAT('Lista (', ${QTD_TRANSACOES}, ')'), IF(dre_variavel.ORIGEM = 'C' AND ${CALCULO} NOT IN (${lista(Object.keys(ajustes.NOMES))}), 'Vendas/BI', NULL))` },
		nomes_modelos: { rotulo: 'Usada nos modelos', grupo: 'Uso', tipo: 'texto', sql: NOMES_MODELOS() },
		valores: { rotulo: 'Valores digitados', grupo: 'Uso', tipo: 'contagem', sql: VALORES },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', dado: 'descricao', ordem: 'descricao' },
	};
}

const ATALHOS = [
	{ nome: 'Calculadas pelo sistema', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['C'], rotulos: { C: ORIGENS.C } }] } },
	{ nome: 'Digitadas no DRE', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['D'], rotulos: { D: ORIGENS.D } }] } },
	{ nome: 'Sem uso em modelos', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
];

async function permitido() {
	return () => true;
}

/** GET /dre_variavel/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			origem: Object.entries(ORIGENS).map(([valor, texto]) => ({ valor, texto })),
			calculo: Object.entries(CALCULOS).map(([valor, texto]) => ({ valor, texto })),
			transacoes_modo: Object.entries(MODOS).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de variáveis de DRE:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ORIGENS };
