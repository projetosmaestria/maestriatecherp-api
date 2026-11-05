const { catalogoPublico } = require('../../utils/filtro_avancado');
const { UFS } = require('./tabela_uf_gnre_filtros');

/*
 * Filtro avançado e colunas da grid da listagem de Tributações > Campos extras GNRe
 * (controllers/geral/campo_extra_gnre.js). A listagem usa o Sequelize sobre campoextra_gnre
 * (apelido "campoextra_gnre"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

// Tipo do campo extra (TIPO_CAMPOEXTRA), como o desktop (_Shared/enumerados/uEnumTipoCampoExtraGNRe.pas)
const TIPOS = {
	CHAVE_NFE: 'Chave da NFe/CTe',
	DATA_EMISSAO: 'Data de emissão',
	DATA_DESPACHO_ADUANEIRO: 'Data de despacho aduaneiro',
	INFORMACAO_COMPLEMENTAR: 'Informações complementares',
	OBSERVACAO: 'Observações',
};
const casoTipo = `(CASE campoextra_gnre.TIPO_CAMPOEXTRA ${Object.entries(TIPOS).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE '' END)`;

// Documentos GNRe com o campo extra (sem a tabela no banco do cliente, o service troca a expressão por 0)
const DOCUMENTOS = () => '(SELECT COUNT(*) FROM documentos_gnre d WHERE d.CAMPOEXTRA_GNRE_ID = campoextra_gnre.ID)';

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'campoextra_gnre.DESCRICAO' },
		codigo_gnre: { rotulo: 'Código do campo', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(campoextra_gnre.CODIGO, '')" },
		receita: { rotulo: 'Receita', grupo: 'Identificação', tipo: 'texto', sql: "IFNULL(campoextra_gnre.RECEITA, '')" },
		uf: { rotulo: 'UF', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'campoextra_gnre.UF' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'campoextra_gnre.TIPO_CAMPOEXTRA' },
		codigo: { rotulo: 'Código interno', grupo: 'Identificação', tipo: 'numero', sql: 'campoextra_gnre.ID' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, campo (descrição), tipo_campo e contagem.
 * A contagem de uso não é padrão: só entra na consulta quando o usuário a escolhe.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		uf: { rotulo: 'UF', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'uf', ordem: 'uf' },
		receita: { rotulo: 'Receita', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'receita', ordem: 'receita' },
		codigo_gnre: { rotulo: 'Código', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'codigo_gnre', ordem: 'codigo_gnre' },
		descricao: { rotulo: 'Campo extra', grupo: 'Identificação', tipo: 'campo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo_campo', padrao: true, dado: 'tipo', ordem: 'tipo' },
		documentos: { rotulo: 'Documentos GNRe', grupo: 'Uso', tipo: 'contagem', sql: DOCUMENTOS() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Chave da NFe/CTe', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['CHAVE_NFE'] }] } },
	{ nome: 'Paraná', definicao: { op: 'E', itens: [{ campo: 'uf', operador: 'em', valor: ['PR'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /campo_extra_gnre/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
			tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de campos extras GNRe:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, TIPOS, casoTipo };
