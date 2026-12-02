const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Histórico de locações (controllers/imobiliaria/locacao_historico.js).
 * A listagem é SQL sobre principal.locacao_auditoria com o apelido "A", ligada a locacoes "L" (empresa, locatário e
 * situação da locação; nula quando o contrato foi excluído), publico.cad_clie "C" (locatário) e publico.cad_vend "V"
 * (usuário que registrou). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const publico = locacaoFiltros.publico;
const dataSql = locacaoFiltros.dataSql;
const dataValida = locacaoFiltros.dataValida;

// Expressões (apelidos: A = histórico, L = locação, C = locatário, V = usuário)
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = L.LIG_ID_FILIAL)",
	// Imóveis da locação (identificação dos boxes), como o detalhe da consulta do desktop
	imoveis: () => "(SELECT GROUP_CONCAT(DISTINCT TRIM(bo.NUMERO) ORDER BY bo.NUMERO SEPARATOR ', ') FROM locacao_imoveis li JOIN boxes bo ON bo.ID_BOX = li.LIG_ID_IMOVEL WHERE li.LIG_ID_LOCACAO = A.LIG_ID_LOCACAO)",
	// Situação da locação: C (cancelada), I (inativa), A (ativa), X (contrato excluído)
	locacaoSituacao: () => `IF(L.ID_LOCACAO IS NULL, 'X', IF(${dataValida('L.DATA_CANCELAMENTO')}, 'C', IF(L.ATIVO = 'True', 'A', 'I')))`,
	tipo: () => "IF(A.TIPO_REGISTRO = 'M', 'M', 'A')",
};

const FROM = () => `locacao_auditoria A
	LEFT JOIN locacoes L ON L.ID_LOCACAO = A.LIG_ID_LOCACAO
	LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
	LEFT JOIN ${publico()}.cad_vend V ON V.CODIGO = A.LIG_ID_USUARIO`;

const TIPOS = { A: 'Automático', M: 'Manual' };
const SITUACOES_LOCACAO = { A: 'Ativa', I: 'Inativa', C: 'Cancelada', X: 'Contrato excluído' };

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do registro', grupo: 'Registro', tipo: 'numero', sql: 'A.ID_AUDITORIA' },
		data: { rotulo: 'Data do registro', grupo: 'Registro', tipo: 'data', sql: 'A.DATA_REGISTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Registro', tipo: 'data', sql: 'A.DATA_ALTERACAO' },
		tipo: { rotulo: 'Tipo (automático ou manual)', grupo: 'Registro', tipo: 'lista', valorTexto: true, sql: SQL.tipo() },
		mensagem: { rotulo: 'Histórico (texto)', grupo: 'Registro', tipo: 'texto', sql: "COALESCE(A.MENSAGEM, '')" },
		usuario: { rotulo: 'Usuário (apelido ou nome)', grupo: 'Usuário', tipo: 'texto', sql: "CONCAT_WS(' ', COALESCE(V.APELIDO, ''), COALESCE(V.NOME, ''))" },
		usuario_codigo: { rotulo: 'Código do usuário', grupo: 'Usuário', tipo: 'numero', sql: 'A.LIG_ID_USUARIO' },
		locacao: { rotulo: 'Número da locação', grupo: 'Locação', tipo: 'numero', sql: 'A.LIG_ID_LOCACAO' },
		locatario: { rotulo: 'Locatário (nome ou apelido)', grupo: 'Locação', tipo: 'texto', sql: "CONCAT_WS(' ', COALESCE(C.NOME, ''), COALESCE(C.APELIDO, ''))" },
		locatario_codigo: { rotulo: 'Código do locatário', grupo: 'Locação', tipo: 'numero', sql: 'L.LIG_ID_LOCATARIO' },
		imovel: { rotulo: 'Imóvel da locação (identificação)', grupo: 'Locação', tipo: 'texto', sql: `COALESCE(${SQL.imoveis()}, '')` },
		filial: { rotulo: 'Empresa', grupo: 'Locação', tipo: 'lista', sql: 'L.LIG_ID_FILIAL' },
		locacao_situacao: { rotulo: 'Situação da locação', grupo: 'Locação', tipo: 'lista', valorTexto: true, sql: SQL.locacaoSituacao() },
		vigencia_inicial: { rotulo: 'Início da vigência da locação', grupo: 'Locação', tipo: 'data', sql: 'L.DATA_VIGENCIA_INICIAL' },
		vigencia_final: { rotulo: 'Fim da vigência da locação', grupo: 'Locação', tipo: 'data', sql: 'L.DATA_VIGENCIA_FINAL' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): locacao (locatário + número da locação), mensagem
 * (texto do histórico, convertido do RTF do desktop), tipo_registro (selo), usuario, empresa, locacao_situacao (selo)
 * e codigo.
 */
function colunas() {
	return {
		data: { rotulo: 'Data', grupo: 'Registro', tipo: 'data_hora', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		locacao: { rotulo: 'Locação', grupo: 'Locação', tipo: 'locacao', fixa: true, padrao: true, dado: 'locatario_nome', ordem: 'locacao' },
		mensagem: { rotulo: 'Histórico', grupo: 'Registro', tipo: 'mensagem', fixa: true, padrao: true, dado: 'mensagem' },
		imoveis: { rotulo: 'Imóveis', grupo: 'Locação', tipo: 'texto', padrao: true, dado: 'imoveis' },
		tipo: { rotulo: 'Tipo', grupo: 'Registro', tipo: 'tipo_registro', padrao: true, dado: 'tipo', ordem: 'tipo' },
		usuario: { rotulo: 'Usuário', grupo: 'Usuário', tipo: 'usuario', padrao: true, dado: 'usuario_nome', ordem: 'usuario' },
		codigo: { rotulo: 'Registro nº', grupo: 'Registro', tipo: 'codigo', dado: 'numero', ordem: 'codigo' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Registro', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
		empresa: { rotulo: 'Empresa', grupo: 'Locação', tipo: 'empresa', dado: 'empresa_nome', ordem: 'filial' },
		locacao_situacao: { rotulo: 'Situação da locação', grupo: 'Locação', tipo: 'locacao_situacao', dado: 'locacao_situacao', ordem: 'locacao_situacao' },
		vigencia_inicial: { rotulo: 'Início da vigência', grupo: 'Locação', tipo: 'data', sql: dataSql('L.DATA_VIGENCIA_INICIAL') },
		vigencia_final: { rotulo: 'Fim da vigência', grupo: 'Locação', tipo: 'data', sql: dataSql('L.DATA_VIGENCIA_FINAL') },
		locatario_codigo: { rotulo: 'Cód. locatário', grupo: 'Locação', tipo: 'numero', sql: 'L.LIG_ID_LOCATARIO' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Observações manuais', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['M'] }] } },
	{ nome: 'Contratos excluídos', definicao: { op: 'E', itens: [{ campo: 'locacao_situacao', operador: 'em', valor: ['X'] }] } },
	{ nome: 'Desativações de locação', definicao: { op: 'E', itens: [{ campo: 'mensagem', operador: 'contem', valor: 'Desativação' }] } },
	{ nome: 'Aprovações de locação', definicao: { op: 'E', itens: [{ campo: 'mensagem', operador: 'contem', valor: 'Aprovação' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 459.01). */
async function permitido() {
	return () => true;
}

/** GET /locacao_historico/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const lista = (objeto) => Object.entries(objeto).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			tipo: lista(TIPOS),
			locacao_situacao: lista(SITUACOES_LOCACAO),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do histórico de locações:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, SQL, FROM, TIPOS, SITUACOES_LOCACAO, publico, dataSql, dataValida,
	empresasLiberadas: locacaoFiltros.empresasLiberadas,
};
