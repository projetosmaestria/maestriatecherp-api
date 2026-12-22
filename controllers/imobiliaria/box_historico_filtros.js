const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Shopping > Histórico de boxes (controllers/imobiliaria/box_historico.js). A
 * listagem é SQL sobre principal.box_historico com o apelido "H", ligada a boxes "B" (pelo box certo, ver SQL.box) e
 * publico.cad_vend "V" (usuário).
 */

const { publico, dataSql, dataValida } = locacaoFiltros;

const ADICIONADO = 'Adicionado Box: ';
// Ao incluir box numa locação que já existe, o desktop grava a linha com o código de outro box (ou 0); o certo está no
// texto: "Adicionado Box: <código>/<número> da locação: <locação>"
const boxCerto = (h = 'H') => `(CASE WHEN ${h}.HISTORICO LIKE '${ADICIONADO}%' AND CAST(SUBSTRING_INDEX(SUBSTRING(${h}.HISTORICO, ${ADICIONADO.length + 1}), '/', 1) AS UNSIGNED) > 0
	THEN CAST(SUBSTRING_INDEX(SUBSTRING(${h}.HISTORICO, ${ADICIONADO.length + 1}), '/', 1) AS UNSIGNED) ELSE ${h}.ID_BOX END)`;

const nomeEmpresa = (e) => `COALESCE(NULLIF(TRIM(${e}.NOME_FANTASIA), ''), NULLIF(TRIM(${e}.NOME_REDUZ), ''), TRIM(${e}.RAZAO_SOCIAL))`;

const SQL = {
	box: () => boxCerto(),
	empresa: () => `(SELECT ${nomeEmpresa('e')} FROM empresas e WHERE e.FILIAL = B.LIG_ID_FILIAL)`,
	usuario: () => "COALESCE(NULLIF(TRIM(V.APELIDO), ''), TRIM(V.NOME))",
	/** Locatários atuais do box; emEmpresas: " AND sl.ID_FILIAL IN (...)" das empresas liberadas ao usuário. */
	locatarios: (emEmpresas = '') => `(SELECT GROUP_CONCAT(DISTINCT CONCAT(TRIM(c.NOME), ' ', COALESCE(TRIM(c.APELIDO), '')) SEPARATOR ', ') FROM shp_locacoes_box sb
		JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO AND sl.ATIVO = 'S'${emEmpresas} JOIN ${publico()}.cad_clie c ON c.CODIGO = sl.ID_LOCATARIO WHERE sb.ID_BOX = ${boxCerto()})`,
};

const FROM = () => `box_historico H LEFT JOIN boxes B ON B.ID_BOX = ${boxCerto()} LEFT JOIN ${publico()}.cad_vend V ON V.CODIGO = H.ID_USUARIO`;

const TIPOS = { B: 'Boleto', C: 'Cadastro', E: 'Extra', F: 'Faturamento', L: 'Locação', O: 'Outro' };

/** Campos do filtro avançado. */
function campos({ emEmpresas = '' } = {}) {
	return {
		data: { rotulo: 'Data', grupo: 'Registro', tipo: 'data', sql: 'H.DATA_MVTO' },
		tipo: { rotulo: 'Tipo', grupo: 'Registro', tipo: 'lista', valorTexto: true, sql: 'H.TIPO_MVTO' },
		historico: { rotulo: 'Histórico (texto)', grupo: 'Registro', tipo: 'texto', sql: "COALESCE(H.HISTORICO, '')" },
		usuario: { rotulo: 'Usuário (apelido ou nome)', grupo: 'Registro', tipo: 'texto', sql: "CONCAT_WS(' ', COALESCE(V.APELIDO, ''), COALESCE(V.NOME, ''))" },
		usuario_codigo: { rotulo: 'Código do usuário', grupo: 'Registro', tipo: 'numero', sql: 'COALESCE(H.ID_USUARIO, 0)' },
		box: { rotulo: 'Box (identificação)', grupo: 'Box', tipo: 'texto', sql: "COALESCE(B.NUMERO, '')" },
		box_codigo: { rotulo: 'Código do box', grupo: 'Box', tipo: 'numero', sql: SQL.box() },
		box_ativo: { rotulo: 'Box ativo', grupo: 'Box', tipo: 'sn', sql: "IF(B.ATIVO = 'True', 'S', 'N')" },
		filial: { rotulo: 'Empresa do box', grupo: 'Box', tipo: 'lista', sql: 'B.LIG_ID_FILIAL' },
		locatario: { rotulo: 'Locatário atual (nome ou fantasia)', grupo: 'Box', tipo: 'texto', sql: `COALESCE(${SQL.locatarios(emEmpresas)}, '')` },
	};
}

/* Colunas da grid. Tipos próprios da tela: data_hora, box, tipo_registro (selo), mensagem, locatarios e usuario. */
function colunas() {
	return {
		data: { rotulo: 'Data', grupo: 'Registro', tipo: 'data_hora', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		box: { rotulo: 'Box', grupo: 'Box', tipo: 'box', fixa: true, padrao: true, dado: 'box_nome', ordem: 'box' },
		tipo: { rotulo: 'Tipo', grupo: 'Registro', tipo: 'tipo_registro', padrao: true, dado: 'tipo', ordem: 'tipo' },
		historico: { rotulo: 'Histórico', grupo: 'Registro', tipo: 'mensagem', fixa: true, padrao: true, dado: 'historico' },
		locatarios: { rotulo: 'Locatário atual', grupo: 'Box', tipo: 'locatarios', padrao: true, dado: 'locatarios' },
		usuario: { rotulo: 'Usuário', grupo: 'Registro', tipo: 'usuario', padrao: true, dado: 'usuario_nome', ordem: 'usuario' },
		empresa: { rotulo: 'Empresa do box', grupo: 'Box', tipo: 'empresa', dado: 'empresa_nome', ordem: 'filial' },
		box_codigo: { rotulo: 'Cód. box', grupo: 'Box', tipo: 'numero', sql: SQL.box() },
		box_ativo: { rotulo: 'Box ativo', grupo: 'Box', tipo: 'sn', sql: "IF(B.ATIVO = 'True', 'S', 'N')" },
	};
}

const ATALHOS = [
	{ nome: 'Mudanças de coeficiente', definicao: { op: 'E', itens: [{ campo: 'historico', operador: 'contem', valor: 'Coeficiente' }] } },
	{ nome: 'Trocas de locatário', definicao: { op: 'E', itens: [{ campo: 'historico', operador: 'contem', valor: 'mudou locat' }] } },
	{ nome: 'Locações inativadas', definicao: { op: 'E', itens: [{ campo: 'historico', operador: 'comeca', valor: 'INATIVA' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 705.01). */
async function permitido() {
	return () => true;
}

/** GET /box_historico/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do histórico de boxes:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, FROM, TIPOS, ADICIONADO, boxCerto, publico, dataSql, dataValida, empresasLiberadas: locacaoFiltros.empresasLiberadas };
