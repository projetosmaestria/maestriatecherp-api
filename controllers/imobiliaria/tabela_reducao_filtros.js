const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Cadastros > Tabela de isenção e redução do IR
 * (controllers/imobiliaria/tabela_reducao.js). A listagem é feita por SQL sobre tabela_reducao com o apelido "t";
 * as subconsultas usam as faixas da tabela (tabela_reducao_faixas.TABELA = t.ID).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;

// Situação da vigência no dia: F = futura (ainda não começou), V = vigente, E = encerrada
const SITUACAO = "IF(CURDATE() < t.VIGENCIA_INICIAL, 'F', IF(CURDATE() > t.VIGENCIA_FINAL, 'E', 'V'))";
const SITUACOES = { V: 'Vigente', F: 'Futura', E: 'Encerrada' };
const QTD_FAIXAS = '(SELECT COUNT(*) FROM tabela_reducao_faixas f WHERE f.TABELA = t.ID)';
// O cálculo do IR usa a 1ª faixa (redução total até a renda final dela) e a última (redução parcial até a renda final)
const PRIMEIRA = (campo) => `(SELECT f.${campo} FROM tabela_reducao_faixas f WHERE f.TABELA = t.ID ORDER BY f.FAIXA LIMIT 1)`;
const ULTIMA = (campo) => `(SELECT f.${campo} FROM tabela_reducao_faixas f WHERE f.TABELA = t.ID ORDER BY f.FAIXA DESC LIMIT 1)`;
const ISENCAO_ATE = PRIMEIRA('REND_TRIBUTAVEL_FINAL');
const REDUCAO_ATE = ULTIMA('REND_TRIBUTAVEL_FINAL');
const DESCONTO = PRIMEIRA('DEDUCAO');

/** Campos do filtro avançado. */
function campos() {
	return {
		situacao: { rotulo: 'Situação da vigência', grupo: 'Vigência', tipo: 'lista', valorTexto: true, sql: SITUACAO },
		vigencia_inicial: { rotulo: 'Início da vigência', grupo: 'Vigência', tipo: 'data', sql: 't.VIGENCIA_INICIAL' },
		vigencia_final: { rotulo: 'Fim da vigência', grupo: 'Vigência', tipo: 'data', sql: 't.VIGENCIA_FINAL' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 't.ID' },
		valor_reducao: { rotulo: 'Valor da redução (R$)', grupo: 'Redução', tipo: 'numero', sql: 't.VALOR_REDUCAO' },
		indice_reducao: { rotulo: 'Índice de redução', grupo: 'Redução', tipo: 'numero', sql: 't.INDICE_REDUCAO' },
		isencao_ate: { rotulo: 'Redução total até (R$)', grupo: 'Faixas', tipo: 'numero', sql: `COALESCE(${ISENCAO_ATE}, 0)` },
		reducao_ate: { rotulo: 'Redução parcial até (R$)', grupo: 'Faixas', tipo: 'numero', sql: `COALESCE(${REDUCAO_ATE}, 0)` },
		desconto_simplificado: { rotulo: 'Desconto simplificado (R$)', grupo: 'Faixas', tipo: 'numero', sql: `COALESCE(${DESCONTO}, 0)` },
		faixas: { rotulo: 'Quantidade de faixas', grupo: 'Faixas', tipo: 'numero', sql: QTD_FAIXAS },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 't.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 't.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front e na exportação): codigo, vigencia (período),
 * situacao_vigencia (selo), indice (6 casas) e contagem.
 */
function colunas() {
	return {
		vigencia: { rotulo: 'Vigência', grupo: 'Vigência', tipo: 'vigencia', fixa: true, padrao: true, dado: 'data_vigencia_inicial', ordem: 'vigencia_inicial' },
		situacao: { rotulo: 'Situação', grupo: 'Vigência', tipo: 'situacao_vigencia', padrao: true, dado: 'situacao', ordem: 'situacao' },
		valor_reducao: { rotulo: 'Valor da redução', grupo: 'Redução', tipo: 'moeda', padrao: true, dado: 'valor_reducao', ordem: 'valor_reducao' },
		indice_reducao: { rotulo: 'Índice de redução', grupo: 'Redução', tipo: 'indice', padrao: true, dado: 'indice_reducao', ordem: 'indice_reducao' },
		isencao_ate: { rotulo: 'Redução total até', grupo: 'Faixas', tipo: 'moeda', padrao: true, dado: 'isencao_ate', ordem: 'isencao_ate' },
		reducao_ate: { rotulo: 'Redução parcial até', grupo: 'Faixas', tipo: 'moeda', padrao: true, dado: 'reducao_ate', ordem: 'reducao_ate' },
		desconto_simplificado: { rotulo: 'Desconto simplificado', grupo: 'Faixas', tipo: 'moeda', dado: 'desconto_simplificado', ordem: 'desconto_simplificado' },
		faixas: { rotulo: 'Faixas', grupo: 'Faixas', tipo: 'contagem', dado: 'qtd_faixas', ordem: 'faixas' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('t.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('t.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Vigente hoje', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['V'] }] } },
	{ nome: 'Vigência futura', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['F'] }] } },
	{ nome: 'Sem faixas', definicao: { op: 'E', itens: [{ campo: 'faixas', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /tabela_reducao/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = { situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })) };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da tabela de redução do IR:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, dataSql, SITUACAO, SITUACOES, QTD_FAIXAS, ISENCAO_ATE, REDUCAO_ATE, DESCONTO };
