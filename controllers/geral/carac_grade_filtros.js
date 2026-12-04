const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const { TIPOS_XPLUG } = require('../../services/geral/carac_grade_regras');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Produtos > Características de grade (index em
 * carac_grade_cadastro.js). As expressões usam o apelido "c" (carac_grade). Mantenha CAMPOS e COLUNAS alinhados ao
 * incluir campos.
 *
 * "Em uso" de um valor = alguma variação de grade com o texto dele (itens_grade.VALOR guarda o texto). "Fora da lista"
 * = variação cujo texto não existe mais entre os valores da característica (sobra de valores renomeados no desktop).
 */

const PRI = () => bancoEmpresa.banco('principal');
const VALORES = 'FROM itens_carac i WHERE i.CARAC = c.CODIGO';
const SEM_USO = `(SELECT COUNT(*) ${VALORES} AND NOT EXISTS (SELECT 1 FROM itens_grade g WHERE g.CARAC = i.CARAC AND g.VALOR = i.VALOR))`;
const FORA_DA_LISTA = '(SELECT COUNT(*) FROM itens_grade g WHERE g.CARAC = c.CODIGO AND NOT EXISTS (SELECT 1 FROM itens_carac i WHERE i.CARAC = g.CARAC AND i.VALOR = g.VALOR))';
const GRADES = '(SELECT COUNT(DISTINCT g.GRADE) FROM itens_grade g WHERE g.CARAC = c.CODIGO)';
const VARIACOES = '(SELECT COUNT(*) FROM itens_grade g WHERE g.CARAC = c.CODIGO)';
const LISTA_VALORES = `(SELECT GROUP_CONCAT(i.VALOR ORDER BY i.ITEM SEPARATOR ' | ') ${VALORES})`;
const ESTRUTURA = () => `(SELECT COUNT(*) FROM ${PRI()}.estrutura_item_caracteristica e JOIN itens_carac i ON i.CODIGO = e.ITEM_CARACTERISTICA_ID WHERE i.CARAC = c.CODIGO)`;
const TIPO_XPLUG = `CASE c.CARACTERISTICA_PLUG4MARKET ${Object.entries(TIPOS_XPLUG).map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(' ')} ELSE NULL END`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'c.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'c.DESCRICAO' },
		descricao_reduzida: { rotulo: 'Descrição reduzida', grupo: 'Identificação', tipo: 'texto', sql: 'c.DESCRICAO_REDUZIDA' },
		ordem: { rotulo: 'Ordem', grupo: 'Identificação', tipo: 'numero', sql: 'c.ORDEM' },

		// Valores
		valores: { rotulo: 'Valores', grupo: 'Valores', tipo: 'texto', sql: LISTA_VALORES, ajuda: 'Ex.: "contém azul" traz as características com algum valor que tenha "azul".' },
		qtd_valores: { rotulo: 'Quantidade de valores', grupo: 'Valores', tipo: 'numero', sql: `(SELECT COUNT(*) ${VALORES})` },
		qtd_sem_uso: { rotulo: 'Valores sem uso', grupo: 'Valores', tipo: 'numero', sql: SEM_USO, ajuda: 'Valores que nenhuma variação de grade usa.' },
		tem_sem_uso: { rotulo: 'Tem valor sem uso', grupo: 'Valores', tipo: 'sn', sql: `IF(${SEM_USO} > 0, 'S', 'N')` },
		tem_estrutura: { rotulo: 'Tem valor com estrutura', grupo: 'Valores', tipo: 'sn', sql: `IF(${ESTRUTURA()} > 0, 'S', 'N')`, ajuda: 'Algum valor com subprodutos na estrutura do item.' },
		id_externo: { rotulo: 'ID externo dos valores', grupo: 'Valores', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(i.ID_EXTERNO SEPARATOR ' | ') ${VALORES} AND TRIM(COALESCE(i.ID_EXTERNO, '')) <> '')` },

		// Uso nas grades
		em_uso: { rotulo: 'Usada em grades', grupo: 'Uso nas grades', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM itens_grade g WHERE g.CARAC = c.CODIGO), 'S', 'N')` },
		qtd_grades: { rotulo: 'Quantidade de grades', grupo: 'Uso nas grades', tipo: 'numero', sql: GRADES },
		qtd_variacoes: { rotulo: 'Quantidade de variações', grupo: 'Uso nas grades', tipo: 'numero', sql: VARIACOES },
		qtd_fora_lista: { rotulo: 'Variações com valor fora da lista', grupo: 'Uso nas grades', tipo: 'numero', sql: FORA_DA_LISTA, ajuda: 'Variações cujo valor não existe mais entre os valores da característica.' },

		// Integrações
		site: { rotulo: 'Enviar para o site', grupo: 'Integrações', tipo: 'sn', sql: 'c.SITE' },
		caracteristica_visual: { rotulo: 'Característica visual', grupo: 'Integrações', tipo: 'sn', sql: 'c.CARACTERISTICA_VISUAL' },
		tipo_xplug: { rotulo: 'Tipo no MaestriaTech Marketplace / Mercos', grupo: 'Integrações', tipo: 'lista', valorTexto: true, sql: 'c.CARACTERISTICA_PLUG4MARKET', semValor: '(c.CARACTERISTICA_PLUG4MARKET IS NULL)' },
	};
}

/*
 * Colunas da grid (utils/colunas_grid.js): padrão = característica (com a descrição reduzida), valores e grades; as com
 * `dado` já vêm no SELECT da listagem, as com `sql` são acrescentadas só quando escolhidas.
 */
function colunas() {
	return {
		caracteristica: { rotulo: 'Característica', tipo: 'caracteristica', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		valores: { rotulo: 'Valores', grupo: 'Valores', tipo: 'valores', padrao: true, dado: 'valores', ordem: false },
		qtd_grades: { rotulo: 'Grades', grupo: 'Uso nas grades', tipo: 'numero', padrao: true, dado: 'qtd_grades', ordem: 'qtd_grades' },

		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		ordem: { rotulo: 'Ordem', grupo: 'Identificação', tipo: 'numero', dado: 'ordem', ordem: 'ordem' },
		qtd_valores: { rotulo: 'Qtd. de valores', grupo: 'Valores', tipo: 'numero', dado: 'qtd_valores', ordem: 'qtd_valores' },
		qtd_sem_uso: { rotulo: 'Valores sem uso', grupo: 'Valores', tipo: 'numero', sql: SEM_USO },
		qtd_variacoes: { rotulo: 'Variações', grupo: 'Uso nas grades', tipo: 'numero', sql: VARIACOES },
		qtd_fora_lista: { rotulo: 'Variações fora da lista', grupo: 'Uso nas grades', tipo: 'numero', sql: FORA_DA_LISTA },
		site: { rotulo: 'Site', grupo: 'Integrações', tipo: 'sn', sql: "COALESCE(c.SITE, 'N')" },
		caracteristica_visual: { rotulo: 'Visual', grupo: 'Integrações', tipo: 'sn', sql: "COALESCE(c.CARACTERISTICA_VISUAL, 'N')" },
		tipo_xplug: { rotulo: 'Tipo XPlug', grupo: 'Integrações', tipo: 'texto', sql: TIPO_XPLUG },
	};
}

// Filtros prontos: ponto de partida (podem ser abertos, ajustados e salvos com outro nome)
const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Com valores sem uso', definicao: { op: 'E', itens: [{ campo: 'tem_sem_uso', operador: 'sim' }] } },
	{ nome: 'Com variações fora da lista', definicao: { op: 'E', itens: [{ campo: 'qtd_fora_lista', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /carac_grade/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = { tipo_xplug: Object.entries(TIPOS_XPLUG).map(([valor, texto]) => ({ valor, texto })) };
		const resultado = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: resultado, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de características de grade:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS };
