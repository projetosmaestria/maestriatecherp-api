const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const gabaritos = require('../../services/etiquetas/gabaritos');
const variaveis = require('../../services/etiquetas/variaveis');

/*
 * Filtro avançado e colunas da grid de Parâmetros > Configurações de etiquetas (modelos de etiqueta,
 * services/etiquetas/modelos.js, apelido "m" sobre publico.etiqueta_modelo). Mantenha CAMPOS e COLUNAS alinhados ao
 * incluir campos no modelo.
 */

const XLOG = () => bancoEmpresa.banco('xlog');
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const EMISSOES = () => `(SELECT COUNT(*) FROM ${XLOG()}.etiqueta_emissao x WHERE x.MODELO_ID = m.ID)`;
const ULTIMA_EMISSAO = () => `(SELECT MAX(x.DATA_HORA) FROM ${XLOG()}.etiqueta_emissao x WHERE x.MODELO_ID = m.ID)`;
// A mídia é JSON em texto (MySQL 5.6): o tipo sai do trecho "tipo":"rolo"
const TIPO_MIDIA = `IF(m.MIDIA LIKE '%"tipo":"rolo"%', 'R', 'F')`;
const TIPOS_MIDIA = { R: 'Rolo (uma etiqueta por página)', F: 'Folha (várias etiquetas por página)' };
const ELEMENTOS = "(ROUND((LENGTH(m.LAYOUT) - LENGTH(REPLACE(m.LAYOUT, '\"tipo\":', ''))) / LENGTH('\"tipo\":')))";

/** Campos do filtro avançado. */
function campos() {
	return {
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'm.NOME' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'm.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'm.ID' },
		origem: { rotulo: 'Etiquetas de', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'm.ORIGEM' },
		unidade: { rotulo: 'Quantidade de etiquetas', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'm.UNIDADE', ajuda: 'Uma por documento, por volume, por item ou por unidade do item.' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'COALESCE(m.FILIAL, 0)', ajuda: '"Todas as empresas" = modelo sem empresa definida.' },
		padrao: { rotulo: 'Modelo padrão', grupo: 'Situação', tipo: 'sn', sql: 'm.PADRAO' },
		ativo: { rotulo: 'Ativo', grupo: 'Situação', tipo: 'sn', sql: 'm.ATIVO' },
		sistema: { rotulo: 'Modelo pronto do sistema', grupo: 'Situação', tipo: 'sn', sql: 'm.SISTEMA' },
		copia: { rotulo: 'Copiado de outro modelo', grupo: 'Situação', tipo: 'sn', sql: "IF(m.MODELO_ORIGEM_ID IS NULL, 'N', 'S')" },
		gabarito: { rotulo: 'Gabarito', grupo: 'Mídia', tipo: 'lista', valorTexto: true, sql: "COALESCE(m.GABARITO, '')", ajuda: 'Vazio = mídia personalizada.' },
		tipo_midia: { rotulo: 'Tipo de mídia', grupo: 'Mídia', tipo: 'lista', valorTexto: true, sql: TIPO_MIDIA },
		ajuste_x: { rotulo: 'Ajuste horizontal (mm)', grupo: 'Mídia', tipo: 'numero', sql: 'm.AJUSTE_X_MM', unidade: 'mm' },
		ajuste_y: { rotulo: 'Ajuste vertical (mm)', grupo: 'Mídia', tipo: 'numero', sql: 'm.AJUSTE_Y_MM', unidade: 'mm' },
		volumes_produto: { rotulo: 'Multiplica pelos volumes do produto', grupo: 'Mídia', tipo: 'sn', sql: 'm.VOLUMES_PRODUTO' },
		elementos: { rotulo: 'Elementos no layout', grupo: 'Mídia', tipo: 'numero', sql: ELEMENTOS },
		emissoes: { rotulo: 'Emissões', grupo: 'Uso', tipo: 'numero', sql: EMISSOES(), ajuda: 'Quantas vezes o modelo foi usado para gerar etiquetas (cada documento conta uma).' },
		ultima_emissao: { rotulo: 'Última emissão', grupo: 'Uso', tipo: 'data', sql: ULTIMA_EMISSAO() },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Uso', tipo: 'data', sql: 'm.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Uso', tipo: 'data', sql: 'm.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): modelo (nome com a descrição abaixo e os selos),
 * origem, unidade, midia (gabarito com as medidas), empresa, situacao e contagem.
 */
function colunas() {
	return {
		nome: { rotulo: 'Modelo', grupo: 'Identificação', tipo: 'modelo', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		origem: { rotulo: 'Etiquetas de', grupo: 'Identificação', tipo: 'origem', padrao: true, dado: 'origem', ordem: 'origem' },
		unidade: { rotulo: 'Quantidade', grupo: 'Identificação', tipo: 'unidade', padrao: true, dado: 'unidade', ordem: 'unidade' },
		gabarito: { rotulo: 'Mídia', grupo: 'Mídia', tipo: 'midia', padrao: true, dado: 'gabarito_nome', ordem: 'gabarito' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'filial_nome', ordem: false },
		ativo: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: false },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'id', ordem: 'id' },
		emissoes: { rotulo: 'Emissões', grupo: 'Uso', tipo: 'contagem', dado: 'emissoes', ordem: false },
		elementos: { rotulo: 'Elementos', grupo: 'Mídia', tipo: 'quantidade', sql: ELEMENTOS },
		ajuste: { rotulo: 'Ajuste X/Y (mm)', grupo: 'Mídia', tipo: 'texto', sql: "CONCAT(REPLACE(FORMAT(m.AJUSTE_X_MM, 2), '.', ','), ' / ', REPLACE(FORMAT(m.AJUSTE_Y_MM, 2), '.', ','))", ordem: false },
		ultima_emissao: { rotulo: 'Última emissão', grupo: 'Uso', tipo: 'data', sql: dataSql(ULTIMA_EMISSAO()) },
		data_alteracao: { rotulo: 'Alterado em', grupo: 'Uso', tipo: 'data', sql: dataSql('m.DATA_ALTERACAO'), ordem: 'data_alteracao' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Modelos prontos do sistema', definicao: { op: 'E', itens: [{ campo: 'sistema', operador: 'sim' }] } },
	{ nome: 'Modelos padrão', definicao: { op: 'E', itens: [{ campo: 'padrao', operador: 'sim' }] } },
	{ nome: 'Nunca usados', definicao: { op: 'E', itens: [{ campo: 'emissoes', operador: 'igual', valor: 0 }] } },
	{ nome: 'Usados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'ultima_emissao', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Em folha (Pimaco)', definicao: { op: 'E', itens: [{ campo: 'tipo_midia', operador: 'em', valor: ['F'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Opções das listas: origens, unidades, gabaritos, tipos de mídia e as empresas liberadas. */
async function opcoes(req) {
	const lista = (obj) => Object.entries(obj).map(([valor, texto]) => ({ valor, texto }));
	const permitidas = await filiais.permitidas(req);
	const modelos = require('../../services/etiquetas/modelos');
	const empresas = await modelos.consultar(`SELECT FILIAL, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) NOME FROM ${bancoEmpresa.banco('principal')}.empresas
		${permitidas ? (permitidas.length ? 'WHERE FILIAL IN (:p)' : 'WHERE 1 = 0') : ''} ORDER BY FILIAL`, { p: permitidas && permitidas.length ? permitidas : [-1] }).catch(() => []);
	return {
		origem: Object.entries(variaveis.ORIGENS).map(([valor, o]) => ({ valor, texto: o.rotulo })),
		unidade: lista(variaveis.UNIDADES),
		gabarito: [{ valor: '', texto: 'Personalizado' }, ...gabaritos.GABARITOS.map((g) => ({ valor: g.chave, texto: g.nome }))].filter((o) => o.valor !== ''),
		tipo_midia: lista(TIPOS_MIDIA),
		filial: [{ valor: 0, texto: 'Todas as empresas' }, ...empresas.map((e) => ({ valor: Number(e.FILIAL), texto: `${e.FILIAL} - ${e.NOME}` }))],
	};
}

/** GET /etiquetas/modelos/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const op = await opcoes(req);
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (op[c.campo] ? { ...c, opcoes: op[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de modelos de etiqueta:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, TIPOS_MIDIA };
