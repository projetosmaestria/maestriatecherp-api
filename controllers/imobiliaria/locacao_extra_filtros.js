const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Lançamentos extras da locação
 * (controllers/imobiliaria/locacao_extra.js). A listagem é SQL sobre principal.locacao_extras com o apelido "E",
 * ligada a locacoes "L" (empresa e locatário do lançamento), publico.cad_clie "C" (locatário) e publico.cad_serv "S"
 * (serviço). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const publico = locacaoFiltros.publico;
const dataSql = locacaoFiltros.dataSql;
const dataValida = locacaoFiltros.dataValida;

// Expressões (apelidos: E = lançamento, L = locação, C = locatário, S = serviço)
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = L.LIG_ID_FILIAL)",
	imovel: () => "IF(E.TIPO_IMOVEL = 'S', (SELECT TRIM(sb.IDENTIFICACAO) FROM box_subbox sb WHERE sb.ID_SUBBOX = E.LIG_ID_IMOVEL), (SELECT TRIM(b.NUMERO) FROM boxes b WHERE b.ID_BOX = E.LIG_ID_IMOVEL))",
	debCre: () => "COALESCE(E.DEB_CRE, 'D')",
	locacaoAtiva: () => "IF(L.ATIVO = 'True', 'S', 'N')",
	locacaoCancelada: () => `IF(${dataValida('L.DATA_CANCELAMENTO')}, 'S', 'N')`,
	locacaoAprovada: () => `IF(${dataValida('L.DATA_APROVACAO')}, 'S', 'N')`,
	// Situação da locação: C (cancelada), I (inativa), A (ativa) — como a listagem de locações
	locacaoSituacao: () => `IF(${dataValida('L.DATA_CANCELAMENTO')}, 'C', IF(L.ATIVO = 'True', 'A', 'I'))`,
};

const FROM = () => `locacao_extras E
	LEFT JOIN locacoes L ON L.ID_LOCACAO = E.LIG_ID_LOCACAO
	LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
	LEFT JOIN ${publico()}.cad_serv S ON S.CODIGO = E.LIG_ID_SERVICO`;

const SITUACOES = { A: 'Em aberto', P: 'Prévia', F: 'Faturado', C: 'Cancelado' };
// O valor gravado continua D/C (desktop); na tela, pelo efeito no locatário
const DEB_CRE = { C: 'Cobrança (soma ao aluguel)', D: 'Desconto (abate do aluguel)' };
const TIPOS_IMOVEL = { B: 'Box', S: 'Sub-box' };
const SITUACOES_LOCACAO = { A: 'Ativa', I: 'Inativa', C: 'Cancelada' };

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do lançamento', grupo: 'Lançamento', tipo: 'numero', sql: 'E.ID_CONTROLE' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Lançamento', tipo: 'data', sql: 'E.VENCIMENTO' },
		situacao: { rotulo: 'Situação', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'E.SITUACAO' },
		deb_cre: { rotulo: 'Cobrança ou desconto', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: SQL.debCre() },
		valor: { rotulo: 'Valor', grupo: 'Lançamento', tipo: 'numero', sql: 'E.VALOR_EXTRA' },
		parcela: { rotulo: 'Parcela', grupo: 'Lançamento', tipo: 'numero', sql: 'E.PARCELA' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', sql: "COALESCE(E.OBSERVACAO, '')" },
		repassar: { rotulo: 'Repassar ao proprietário', grupo: 'Lançamento', tipo: 'sn', sql: "IF(E.REPASSAR = 'S', 'S', 'N')" },
		soma_base_ir: { rotulo: 'Somar na base do IR', grupo: 'Lançamento', tipo: 'sn', sql: "IF(E.SOMA_BASE_IR = 'S', 'S', 'N')" },
		servico: { rotulo: 'Serviço (descrição)', grupo: 'Serviço', tipo: 'texto', sql: "COALESCE(TRIM(S.APLICACAO), '')" },
		servico_codigo: { rotulo: 'Código do serviço', grupo: 'Serviço', tipo: 'numero', sql: 'E.LIG_ID_SERVICO' },
		servico_ativo: { rotulo: 'Serviço ativo', grupo: 'Serviço', tipo: 'sn', sql: "IF(COALESCE(S.ATIVO, 'N') <> 'N', 'S', 'N')" },
		imovel: { rotulo: 'Imóvel (identificação)', grupo: 'Imóvel', tipo: 'texto', sql: `COALESCE(${SQL.imovel()}, '')` },
		imovel_codigo: { rotulo: 'Código do imóvel', grupo: 'Imóvel', tipo: 'numero', sql: 'E.LIG_ID_IMOVEL' },
		tipo_imovel: { rotulo: 'Tipo do imóvel', grupo: 'Imóvel', tipo: 'lista', valorTexto: true, sql: 'E.TIPO_IMOVEL' },
		locacao: { rotulo: 'Número da locação', grupo: 'Locação', tipo: 'numero', sql: 'E.LIG_ID_LOCACAO' },
		locatario: { rotulo: 'Locatário (nome ou apelido)', grupo: 'Locação', tipo: 'texto', sql: "CONCAT_WS(' ', COALESCE(C.NOME, ''), COALESCE(C.APELIDO, ''))" },
		locatario_codigo: { rotulo: 'Código do locatário', grupo: 'Locação', tipo: 'numero', sql: 'L.LIG_ID_LOCATARIO' },
		filial: { rotulo: 'Empresa', grupo: 'Locação', tipo: 'lista', sql: 'L.LIG_ID_FILIAL' },
		locacao_situacao: { rotulo: 'Situação da locação', grupo: 'Locação', tipo: 'lista', valorTexto: true, sql: SQL.locacaoSituacao() },
		locacao_ativa: { rotulo: 'Locação ativa', grupo: 'Locação', tipo: 'sn', sql: SQL.locacaoAtiva() },
		locacao_aprovada: { rotulo: 'Locação aprovada', grupo: 'Locação', tipo: 'sn', sql: SQL.locacaoAprovada() },
		vigencia_final: { rotulo: 'Fim da vigência da locação', grupo: 'Locação', tipo: 'data', sql: 'L.DATA_VIGENCIA_FINAL' },
		ordem: { rotulo: 'Número da ordem de aluguel', grupo: 'Ordem de aluguel e repasse', tipo: 'numero', sql: 'COALESCE(E.LIG_ID_ORDEM, 0)' },
		com_ordem: { rotulo: 'Já está numa ordem de aluguel', grupo: 'Ordem de aluguel e repasse', tipo: 'sn', sql: "IF(COALESCE(E.LIG_ID_ORDEM, 0) > 0, 'S', 'N')" },
		situacao_repasse: { rotulo: 'Situação do repasse', grupo: 'Ordem de aluguel e repasse', tipo: 'lista', valorTexto: true, sql: 'E.SITUACAO_REPASSE' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'E.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'E.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): locacao (número da locação + locatário), servico
 * (descrição + código), valor_dc (valor com o selo de cobrança ou desconto), situacao_extra e situacao_repasse
 * (selos), deb_cre, empresa e codigo.
 */
function colunas() {
	return {
		vencimento: { rotulo: 'Vencimento', grupo: 'Lançamento', tipo: 'data', fixa: true, padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		locacao: { rotulo: 'Locação', grupo: 'Locação', tipo: 'locacao', fixa: true, padrao: true, dado: 'locatario_nome', ordem: 'locacao' },
		imovel: { rotulo: 'Imóvel', grupo: 'Imóvel', tipo: 'texto', padrao: true, dado: 'imovel_nome', ordem: 'imovel' },
		servico: { rotulo: 'Serviço', grupo: 'Serviço', tipo: 'servico', padrao: true, dado: 'servico_nome', ordem: 'servico' },
		parcela: { rotulo: 'Parcela', grupo: 'Lançamento', tipo: 'numero', padrao: true, dado: 'parcela', ordem: 'parcela' },
		valor: { rotulo: 'Valor', grupo: 'Lançamento', tipo: 'valor_dc', padrao: true, dado: 'valor', ordem: 'valor' },
		situacao: { rotulo: 'Situação', grupo: 'Lançamento', tipo: 'situacao_extra', padrao: true, dado: 'situacao', ordem: 'situacao' },
		repassar: { rotulo: 'Repassar', grupo: 'Lançamento', tipo: 'sn', padrao: true, dado: 'repassar', ordem: 'repassar' },
		codigo: { rotulo: 'Lançamento nº', grupo: 'Lançamento', tipo: 'codigo', dado: 'numero', ordem: 'codigo' },
		deb_cre: { rotulo: 'Cobrança/desconto', grupo: 'Lançamento', tipo: 'deb_cre', dado: 'deb_cre', ordem: 'deb_cre' },
		soma_base_ir: { rotulo: 'Somar na base do IR', grupo: 'Lançamento', tipo: 'sn', dado: 'soma_base_ir', ordem: 'soma_base_ir' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', sql: "COALESCE(E.OBSERVACAO, '')" },
		empresa: { rotulo: 'Empresa', grupo: 'Locação', tipo: 'empresa', dado: 'empresa_nome', ordem: 'filial' },
		locacao_situacao: { rotulo: 'Situação da locação', grupo: 'Locação', tipo: 'texto',
			sql: `ELT(FIELD(${SQL.locacaoSituacao()}, 'A', 'I', 'C'), 'Ativa', 'Inativa', 'Cancelada')` },
		vigencia_final: { rotulo: 'Fim da vigência', grupo: 'Locação', tipo: 'data', sql: dataSql('L.DATA_VIGENCIA_FINAL') },
		servico_codigo: { rotulo: 'Cód. serviço', grupo: 'Serviço', tipo: 'numero', sql: 'E.LIG_ID_SERVICO' },
		imovel_codigo: { rotulo: 'Cód. imóvel', grupo: 'Imóvel', tipo: 'numero', sql: 'E.LIG_ID_IMOVEL' },
		tipo_imovel: { rotulo: 'Tipo do imóvel', grupo: 'Imóvel', tipo: 'texto', sql: "IF(E.TIPO_IMOVEL = 'S', 'Sub-box', 'Box')" },
		ordem: { rotulo: 'Ordem de aluguel', grupo: 'Ordem de aluguel e repasse', tipo: 'codigo', dado: 'ordem', ordem: 'ordem' },
		situacao_repasse: { rotulo: 'Situação do repasse', grupo: 'Ordem de aluguel e repasse', tipo: 'situacao_repasse', dado: 'situacao_repasse', ordem: 'situacao_repasse' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('E.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('E.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em aberto de locações inativas ou canceladas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A', 'P'] }, { campo: 'locacao_ativa', operador: 'nao' }] } },
	{ nome: 'Em aberto já presos a uma ordem de aluguel', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'com_ordem', operador: 'sim' }] } },
	{ nome: 'Descontos ao locatário', definicao: { op: 'E', itens: [{ campo: 'deb_cre', operador: 'em', valor: ['D'] }] } },
	{ nome: 'Repassados ao proprietário', definicao: { op: 'E', itens: [{ campo: 'repassar', operador: 'sim' }] } },
	{ nome: 'Somam na base do IR', definicao: { op: 'E', itens: [{ campo: 'soma_base_ir', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 451.01). */
async function permitido() {
	return () => true;
}

/** GET /locacao_extra/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const lista = (objeto) => Object.entries(objeto).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			situacao: lista(SITUACOES),
			situacao_repasse: lista(SITUACOES),
			deb_cre: lista(DEB_CRE),
			tipo_imovel: lista(TIPOS_IMOVEL),
			locacao_situacao: lista(SITUACOES_LOCACAO),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de lançamentos extras da locação:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, SQL, FROM, SITUACOES, DEB_CRE, TIPOS_IMOVEL, publico, dataSql, dataValida,
	empresasLiberadas: locacaoFiltros.empresasLiberadas,
};
