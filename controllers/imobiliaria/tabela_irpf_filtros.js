const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Cadastros > Tabela do imposto de renda - pessoa física
 * (controllers/imobiliaria/tabela_irpf.js). A listagem é feita por SQL sobre tabela_irpf com o apelido "t";
 * as subconsultas usam as faixas da tabela (tabela_irpf_faixas.LIG_ID_TABELA = t.ID_TABELA).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;

// Situação da vigência no dia: F = futura (ainda não começou), V = vigente, E = encerrada
const SITUACAO = "IF(CURDATE() < t.DATA_VIGENCIA_INICIAL, 'F', IF(CURDATE() > t.DATA_VIGENCIA_FINAL, 'E', 'V'))";
const SITUACOES = { V: 'Vigente', F: 'Futura', E: 'Encerrada' };
const QTD_FAIXAS = '(SELECT COUNT(*) FROM tabela_irpf_faixas f WHERE f.LIG_ID_TABELA = t.ID_TABELA)';
// Base isenta: maior base final das faixas com alíquota zero
const ISENCAO_ATE = '(SELECT MAX(f.VALOR_FINAL) FROM tabela_irpf_faixas f WHERE f.LIG_ID_TABELA = t.ID_TABELA AND f.ALIQUOTA = 0)';
const ALIQUOTA_MAXIMA = '(SELECT MAX(f.ALIQUOTA) FROM tabela_irpf_faixas f WHERE f.LIG_ID_TABELA = t.ID_TABELA)';

/** Campos do filtro avançado. */
function campos() {
	return {
		situacao: { rotulo: 'Situação da vigência', grupo: 'Vigência', tipo: 'lista', valorTexto: true, sql: SITUACAO },
		vigencia_inicial: { rotulo: 'Início da vigência', grupo: 'Vigência', tipo: 'data', sql: 't.DATA_VIGENCIA_INICIAL' },
		vigencia_final: { rotulo: 'Fim da vigência', grupo: 'Vigência', tipo: 'data', sql: 't.DATA_VIGENCIA_FINAL' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 't.ID_TABELA' },
		deducao_dependente: { rotulo: 'Dedução por dependente (R$)', grupo: 'Valores', tipo: 'numero', sql: 't.VALOR_DEDUCAO_DEPENDENTE' },
		isencao_ate: { rotulo: 'Isenção até (R$)', grupo: 'Valores', tipo: 'numero', sql: `COALESCE(${ISENCAO_ATE}, 0)` },
		aliquota_maxima: { rotulo: 'Maior alíquota (%)', grupo: 'Valores', tipo: 'numero', sql: `COALESCE(${ALIQUOTA_MAXIMA}, 0)` },
		faixas: { rotulo: 'Quantidade de faixas', grupo: 'Valores', tipo: 'numero', sql: QTD_FAIXAS },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 't.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 't.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front e na exportação): codigo, vigencia (período),
 * situacao_vigencia (selo), percentual e contagem.
 */
function colunas() {
	return {
		vigencia: { rotulo: 'Vigência', grupo: 'Vigência', tipo: 'vigencia', fixa: true, padrao: true, dado: 'data_vigencia_inicial', ordem: 'vigencia_inicial' },
		situacao: { rotulo: 'Situação', grupo: 'Vigência', tipo: 'situacao_vigencia', padrao: true, dado: 'situacao', ordem: 'situacao' },
		isencao_ate: { rotulo: 'Isenção até', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'isencao_ate', ordem: 'isencao_ate' },
		aliquota_maxima: { rotulo: 'Maior alíquota', grupo: 'Valores', tipo: 'percentual', padrao: true, dado: 'aliquota_maxima', ordem: 'aliquota_maxima' },
		deducao_dependente: { rotulo: 'Dedução por dependente', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'deducao_dependente', ordem: 'deducao_dependente' },
		faixas: { rotulo: 'Faixas', grupo: 'Valores', tipo: 'contagem', padrao: true, dado: 'qtd_faixas', ordem: 'faixas' },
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

/** GET /tabela_irpf/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = { situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })) };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da tabela de IRPF:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, dataSql, SITUACAO, SITUACOES, QTD_FAIXAS, ISENCAO_ATE, ALIQUOTA_MAXIMA };
