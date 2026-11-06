const { catalogoPublico } = require('../../utils/filtro_avancado');
const { UFS } = require('./tabela_uf_gnre_filtros');

/*
 * Filtro avançado e colunas da grid da listagem de Tributações > Documentos GNRe (controllers/geral/documento_gnre.js).
 * A listagem consulta principal.documentos_gnre com o apelido "d". Mantenha CAMPOS e COLUNAS alinhados ao incluir
 * campos no cadastro.
 */

// Tipo do documento (TIPO_DOCUMENTO), como o desktop (_Shared/enumerados/uEnumTipoDocumentoGNRe.pas)
const TIPOS = { CHAVE_NFE: 'Chave da NFe/CTe', NUMERO_NOTA_FISCAL: 'Número da Nota Fiscal/CTe' };
const casoTipo = `(CASE d.TIPO_DOCUMENTO ${Object.entries(TIPOS).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE '' END)`;

// Usos (sem a tabela no banco do cliente, o service troca a expressão por 0)
const GUIAS = '(SELECT COUNT(*) FROM gnre g WHERE g.DOCUMENTO_GNRE_ID = d.ID)';
const PARAMETROS = '(SELECT COUNT(*) FROM parametro_gnre_padrao_estado p WHERE p.DOCUMENTO_GNRE_ID = d.ID)';
const CAMPO_EXTRA = `(SELECT CONCAT(TRIM(IFNULL(c.CODIGO, '')), ' - ', c.DESCRICAO) FROM campoextra_gnre c WHERE c.ID = d.CAMPOEXTRA_GNRE_ID)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'd.DESCRICAO' },
		codigo_gnre: { rotulo: 'Código', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(d.CODIGO, '')" },
		receita: { rotulo: 'Receita', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(d.RECEITA, '')" },
		uf: { rotulo: 'UF', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'd.UF' },
		tipo_documento: { rotulo: 'Tipo do documento', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: "IFNULL(d.TIPO_DOCUMENTO, 'CHAVE_NFE')" },
		campo_extra: { rotulo: 'Com campo extra', grupo: 'Campo extra', tipo: 'sn', sql: "IF(IFNULL(d.CAMPOEXTRA_GNRE_ID, 0) > 0, 'S', 'N')" },
		guias: { rotulo: 'Guias GNRe com o documento', grupo: 'Uso', tipo: 'numero', sql: GUIAS },
		codigo: { rotulo: 'Código interno', grupo: 'Identificação', tipo: 'numero', sql: 'd.ID' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, documento (descrição), tipo_documento e contagem.
 * As contagens de uso não são padrão: só entram na consulta quando o usuário as escolhe.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		uf: { rotulo: 'UF', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'uf', ordem: 'uf' },
		receita: { rotulo: 'Receita', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'receita', ordem: 'receita' },
		codigo_gnre: { rotulo: 'Código', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'codigo_gnre', ordem: 'codigo_gnre' },
		descricao: { rotulo: 'Documento', grupo: 'Identificação', tipo: 'documento', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		tipo_documento: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo_documento', padrao: true, dado: 'tipo_documento', ordem: 'tipo_documento' },
		campo_extra: { rotulo: 'Campo extra', grupo: 'Campo extra', tipo: 'texto', padrao: true, sql: CAMPO_EXTRA, ordem: false },
		guias: { rotulo: 'Guias GNRe', grupo: 'Uso', tipo: 'contagem', sql: GUIAS },
		parametros: { rotulo: 'Parâmetros por estado', grupo: 'Uso', tipo: 'contagem', sql: PARAMETROS },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Chave da NFe/CTe', definicao: { op: 'E', itens: [{ campo: 'tipo_documento', operador: 'em', valor: ['CHAVE_NFE'] }] } },
	{ nome: 'Número da Nota Fiscal/CTe', definicao: { op: 'E', itens: [{ campo: 'tipo_documento', operador: 'em', valor: ['NUMERO_NOTA_FISCAL'] }] } },
	{ nome: 'Sem campo extra', definicao: { op: 'E', itens: [{ campo: 'campo_extra', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /documento_gnre/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
			tipo_documento: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de documentos GNRe:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, TIPOS, casoTipo, GUIAS, PARAMETROS };
