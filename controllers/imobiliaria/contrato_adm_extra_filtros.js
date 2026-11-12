const { catalogoPublico } = require('../../utils/filtro_avancado');
const contratoFiltros = require('./contrato_adm_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Lançamentos extras do proprietário
 * (controllers/imobiliaria/contrato_adm_extra.js). A listagem é SQL sobre principal.contrato_adm_extras com o apelido
 * "x", ligada a contrato_adm "a" (empresa do lançamento), cad_forn "f" (proprietário) e cad_serv "s" (serviço).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const publico = contratoFiltros.publico;
const dataSql = contratoFiltros.dataSql;

// Expressões (apelidos: x = lançamento, a = contrato, f = proprietário, s = serviço)
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = a.LIG_ID_FILIAL)",
	imovel: () => "IF(x.TIPO_IMOVEL = 'S', (SELECT TRIM(sb.IDENTIFICACAO) FROM box_subbox sb WHERE sb.ID_SUBBOX = x.LIG_ID_IMOVEL), (SELECT TRIM(b.NUMERO) FROM boxes b WHERE b.ID_BOX = x.LIG_ID_IMOVEL))",
	proprietario: () => 'TRIM(f.RAZAO_SOCIAL)',
	fantasia: () => 'TRIM(f.NOME_FANTASIA)',
	servico: () => 'TRIM(s.APLICACAO)',
	contratoAtivo: () => "IF(a.ATIVO = 'True', 'S', 'N')",
	mesReferencia: () => "DATE_FORMAT(x.DATA_REFER, '%Y-%m')",
};

const FROM = () => `contrato_adm_extras x
	LEFT JOIN contrato_adm a ON a.ID_CONTRATO = x.LIG_ID_CONTRATO
	LEFT JOIN ${publico()}.cad_forn f ON f.CODIGO = x.LIG_ID_PROPRIETARIO
	LEFT JOIN ${publico()}.cad_serv s ON s.CODIGO = x.LIG_ID_SERVICO`;

const SITUACOES = { A: 'Em aberto', P: 'Prévia', F: 'Faturado', C: 'Cancelado' };
const DEB_CRE = { D: 'Débito ao proprietário', C: 'Crédito ao proprietário' };

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do lançamento', grupo: 'Lançamento', tipo: 'numero', sql: 'x.ID_CONTROLE' },
		referencia: { rotulo: 'Data de referência', grupo: 'Lançamento', tipo: 'data', sql: 'x.DATA_REFER' },
		situacao: { rotulo: 'Situação', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'x.SITUACAO' },
		deb_cre: { rotulo: 'Débito ou crédito', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: "COALESCE(x.DEB_CRE, 'D')" },
		valor: { rotulo: 'Valor', grupo: 'Lançamento', tipo: 'numero', sql: 'x.VALOR_EXTRA' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', sql: "COALESCE(x.OBSERVACAO, '')" },
		servico: { rotulo: 'Serviço (descrição)', grupo: 'Serviço', tipo: 'texto', sql: `COALESCE(${SQL.servico()}, '')` },
		servico_codigo: { rotulo: 'Código do serviço', grupo: 'Serviço', tipo: 'numero', sql: 'x.LIG_ID_SERVICO' },
		proprietario: { rotulo: 'Proprietário (razão social ou fantasia)', grupo: 'Proprietário', tipo: 'texto', sql: "CONCAT_WS(' ', COALESCE(f.RAZAO_SOCIAL, ''), COALESCE(f.NOME_FANTASIA, ''))" },
		proprietario_codigo: { rotulo: 'Código do proprietário', grupo: 'Proprietário', tipo: 'numero', sql: 'x.LIG_ID_PROPRIETARIO' },
		imovel: { rotulo: 'Imóvel (identificação)', grupo: 'Imóvel e contrato', tipo: 'texto', sql: `COALESCE(${SQL.imovel()}, '')` },
		imovel_codigo: { rotulo: 'Código do imóvel', grupo: 'Imóvel e contrato', tipo: 'numero', sql: 'x.LIG_ID_IMOVEL' },
		contrato: { rotulo: 'Número do contrato de administração', grupo: 'Imóvel e contrato', tipo: 'numero', sql: 'x.LIG_ID_CONTRATO' },
		contrato_ativo: { rotulo: 'Contrato de administração ativo', grupo: 'Imóvel e contrato', tipo: 'sn', sql: SQL.contratoAtivo() },
		filial: { rotulo: 'Empresa', grupo: 'Imóvel e contrato', tipo: 'lista', sql: 'a.LIG_ID_FILIAL' },
		ordem: { rotulo: 'Número da ordem de repasse', grupo: 'Ordem de repasse', tipo: 'numero', sql: 'x.LIG_ID_ORDEM_ADM' },
		com_ordem: { rotulo: 'Já está numa ordem de repasse', grupo: 'Ordem de repasse', tipo: 'sn', sql: "IF(x.LIG_ID_ORDEM_ADM > 0, 'S', 'N')" },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'x.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'x.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): referencia (mês/ano + data), proprietario (razão
 * social + fantasia e código), servico (descrição + código), valor_dc (valor com o selo de débito ou crédito),
 * situacao_extra (selo da situação), deb_cre, empresa e codigo.
 */
function colunas() {
	return {
		referencia: { rotulo: 'Referência', grupo: 'Lançamento', tipo: 'referencia', fixa: true, padrao: true, dado: 'referencia', ordem: 'referencia' },
		proprietario: { rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'proprietario', fixa: true, padrao: true, dado: 'proprietario_nome', ordem: 'proprietario' },
		servico: { rotulo: 'Serviço', grupo: 'Serviço', tipo: 'servico', padrao: true, dado: 'servico_nome', ordem: 'servico' },
		imovel: { rotulo: 'Imóvel', grupo: 'Imóvel e contrato', tipo: 'texto', padrao: true, dado: 'imovel_nome', ordem: 'imovel' },
		valor: { rotulo: 'Valor', grupo: 'Lançamento', tipo: 'valor_dc', padrao: true, dado: 'valor', ordem: 'valor' },
		situacao: { rotulo: 'Situação', grupo: 'Lançamento', tipo: 'situacao_extra', padrao: true, dado: 'situacao', ordem: 'situacao' },
		ordem: { rotulo: 'Ordem de repasse', grupo: 'Ordem de repasse', tipo: 'codigo', padrao: true, dado: 'ordem', ordem: 'ordem' },
		codigo: { rotulo: 'Lançamento nº', grupo: 'Lançamento', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		deb_cre: { rotulo: 'Débito/crédito', grupo: 'Lançamento', tipo: 'deb_cre', dado: 'deb_cre', ordem: 'deb_cre' },
		contrato: { rotulo: 'Contrato', grupo: 'Imóvel e contrato', tipo: 'codigo', dado: 'contrato', ordem: 'contrato' },
		empresa: { rotulo: 'Empresa', grupo: 'Imóvel e contrato', tipo: 'empresa', dado: 'empresa_nome', ordem: 'filial' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', sql: "COALESCE(x.OBSERVACAO, '')" },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('x.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('x.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em aberto de contratos inativos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'contrato_ativo', operador: 'nao' }] } },
	{ nome: 'Créditos ao proprietário', definicao: { op: 'E', itens: [{ campo: 'deb_cre', operador: 'em', valor: ['C'] }] } },
	{ nome: 'Faturados sem ordem de repasse', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['F'] }, { campo: 'com_ordem', operador: 'nao' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 450.01). */
async function permitido() {
	return () => true;
}

/** GET /contrato_adm_extra/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await contratoFiltros.empresasLiberadas(req);
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
			deb_cre: Object.entries(DEB_CRE).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de lançamentos extras do proprietário:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, FROM, SITUACOES, DEB_CRE, publico, dataSql };
