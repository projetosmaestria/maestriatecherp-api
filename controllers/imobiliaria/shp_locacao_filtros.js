const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Shopping > Locações (controllers/imobiliaria/shp_locacao.js). A listagem é SQL
 * sobre principal.shp_locacoes com o apelido "L", ligada a publico.cad_clie "C" (locatário). Os boxes ficam em
 * shp_locacoes_box. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const { publico, financeiro, dataSql, dataValida } = locacaoFiltros;

// O desktop não mostra as datas e grava início e término com o dia do cadastro: término zerado ou que não passa do
// início é "não informado"
const terminoValido = (l = 'L') => `(${dataValida(`${l}.DATA_TERMINO`)} AND ${l}.DATA_TERMINO > ${l}.DATA_INICIO)`;

const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = L.ID_FILIAL)",
	termino: () => `IF(${terminoValido()}, L.DATA_TERMINO, NULL)`,
	vencida: () => `IF(L.ATIVO = 'S' AND ${terminoValido()} AND L.DATA_TERMINO < CURDATE(), 'S', 'N')`,
	boxes: () => "(SELECT GROUP_CONCAT(COALESCE(TRIM(b.NUMERO), CONCAT('box excluído (', sb.ID_BOX, ')')) ORDER BY b.NUMERO SEPARATOR ', ') FROM shp_locacoes_box sb LEFT JOIN boxes b ON b.ID_BOX = sb.ID_BOX WHERE sb.ID_LOCACAO = L.ID_LOCACAO)",
	qtdBoxes: () => '(SELECT COUNT(*) FROM shp_locacoes_box sb WHERE sb.ID_LOCACAO = L.ID_LOCACAO)',
	// Proprietário principal atual dos boxes (o gravado na locação pode estar desatualizado)
	proprietarios: () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(f.RAZAO_SOCIAL) ORDER BY f.RAZAO_SOCIAL SEPARATOR ', ') FROM shp_locacoes_box sb
		JOIN box_socios s ON s.LIG_ID_BOX = sb.ID_BOX AND s.PRINCIPAL = 'True' JOIN ${publico()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO WHERE sb.ID_LOCACAO = L.ID_LOCACAO)`,
	locatarioAtivo: () => "IF(COALESCE(C.ATIVO, 'S') = 'N', 'N', 'S')",
	emOrdem: () => `IF(EXISTS (SELECT 1 FROM shp_fatur_ordem fo WHERE fo.ID_LOCACAO = L.ID_LOCACAO) OR EXISTS (SELECT 1 FROM shp_previa_fatur pf WHERE pf.ID_LOCACAO = L.ID_LOCACAO)
		OR EXISTS (SELECT 1 FROM shp_previa_finalizado pz WHERE pz.ID_LOCACAO = L.ID_LOCACAO), 'S', 'N')`,
};

const FROM = () => `shp_locacoes L LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.ID_LOCATARIO`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número da locação', grupo: 'Locação', tipo: 'numero', sql: 'L.ID_LOCACAO' },
		filial: { rotulo: 'Empresa', grupo: 'Locação', tipo: 'lista', sql: 'L.ID_FILIAL' },
		ativo: { rotulo: 'Ativa', grupo: 'Locação', tipo: 'sn', sql: 'L.ATIVO' },
		inicio: { rotulo: 'Início', grupo: 'Locação', tipo: 'data', sql: 'L.DATA_INICIO' },
		termino: { rotulo: 'Término', grupo: 'Locação', tipo: 'data', sql: SQL.termino() },
		vencida: { rotulo: 'Ativa com o término vencido', grupo: 'Locação', tipo: 'sn', sql: SQL.vencida() },
		agrupar_boleto: { rotulo: 'Agrupar boleto', grupo: 'Locação', tipo: 'sn', sql: 'L.AGRUPAR_BOLETO' },
		em_ordem: { rotulo: 'Já está em ordem de faturamento', grupo: 'Locação', tipo: 'sn', sql: SQL.emOrdem() },
		observacao: { rotulo: 'Observação', grupo: 'Locação', tipo: 'texto', sql: "COALESCE(L.OBSERVACAO, '')" },
		locatario: { rotulo: 'Locatário (nome ou fantasia)', grupo: 'Locatário', tipo: 'texto', sql: "CONCAT_WS(' ', COALESCE(C.NOME, ''), COALESCE(C.APELIDO, ''))" },
		locatario_codigo: { rotulo: 'Código do locatário', grupo: 'Locatário', tipo: 'numero', sql: 'L.ID_LOCATARIO' },
		locatario_documento: { rotulo: 'CPF/CNPJ do locatário', grupo: 'Locatário', tipo: 'texto', normalizar: 'documento', sql: "COALESCE(C.CPF, '')" },
		locatario_ativo: { rotulo: 'Locatário ativo', grupo: 'Locatário', tipo: 'sn', sql: SQL.locatarioAtivo() },
		boxes: { rotulo: 'Boxes (identificação)', grupo: 'Boxes', tipo: 'texto', sql: `COALESCE(${SQL.boxes()}, '')` },
		qtd_boxes: { rotulo: 'Quantidade de boxes', grupo: 'Boxes', tipo: 'numero', sql: SQL.qtdBoxes() },
		proprietario: { rotulo: 'Proprietário principal', grupo: 'Boxes', tipo: 'texto', sql: `COALESCE(${SQL.proprietarios()}, '')` },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'L.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'L.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): locatario (nome e fantasia), boxes, termino (com o
 * aviso de vencido), situacao (selo), empresa e codigo.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Locação', grupo: 'Locação', tipo: 'codigo', padrao: true, dado: 'numero', ordem: 'codigo' },
		locatario: { rotulo: 'Locatário', grupo: 'Locatário', tipo: 'locatario', fixa: true, padrao: true, dado: 'locatario_nome', ordem: 'locatario' },
		boxes: { rotulo: 'Boxes', grupo: 'Boxes', tipo: 'boxes', padrao: true, dado: 'boxes_nomes', ordem: 'boxes' },
		empresa: { rotulo: 'Empresa', grupo: 'Locação', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		inicio: { rotulo: 'Início', grupo: 'Locação', tipo: 'data', padrao: true, dado: 'inicio', ordem: 'inicio' },
		termino: { rotulo: 'Término', grupo: 'Locação', tipo: 'termino', padrao: true, dado: 'termino', ordem: 'termino' },
		agrupar_boleto: { rotulo: 'Agrupar boleto', grupo: 'Locação', tipo: 'sn', padrao: true, dado: 'agrupar_boleto', ordem: 'agrupar_boleto' },
		situacao: { rotulo: 'Situação', grupo: 'Locação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		locatario_documento: { rotulo: 'CPF/CNPJ', grupo: 'Locatário', tipo: 'texto', dado: 'locatario_documento', ordem: 'locatario_documento' },
		locatario_codigo: { rotulo: 'Cód. locatário', grupo: 'Locatário', tipo: 'numero', sql: 'L.ID_LOCATARIO' },
		locatario_ativo: { rotulo: 'Locatário ativo', grupo: 'Locatário', tipo: 'sn', sql: SQL.locatarioAtivo() },
		proprietario: { rotulo: 'Proprietário', grupo: 'Boxes', tipo: 'texto', sql: SQL.proprietarios() },
		qtd_boxes: { rotulo: 'Qtde. de boxes', grupo: 'Boxes', tipo: 'numero', sql: SQL.qtdBoxes() },
		observacao: { rotulo: 'Observação', grupo: 'Locação', tipo: 'texto', sql: "COALESCE(L.OBSERVACAO, '')" },
		em_ordem: { rotulo: 'Em ordem', grupo: 'Locação', tipo: 'sn', sql: SQL.emOrdem() },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('L.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('L.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Ativas com o término vencido', definicao: { op: 'E', itens: [{ campo: 'vencida', operador: 'sim' }] } },
	{ nome: 'Ativas de locatário inativo', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'locatario_ativo', operador: 'nao' }] } },
	{ nome: 'Ativas sem box', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'qtd_boxes', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com mais de um box', definicao: { op: 'E', itens: [{ campo: 'qtd_boxes', operador: 'maior', valor: 1 }] } },
	{ nome: 'Nunca faturadas', definicao: { op: 'E', itens: [{ campo: 'em_ordem', operador: 'nao' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 706.01). */
async function permitido() {
	return () => true;
}

/** GET /shp_locacao/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const opcoes = { filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })) };
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das locações do Shopping:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, FROM, terminoValido, publico, financeiro, dataSql, dataValida, empresasLiberadas: locacaoFiltros.empresasLiberadas };
