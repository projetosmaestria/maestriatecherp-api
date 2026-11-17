const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Faturamento de loja (controllers/imobiliaria/locacao_faturloja.js).
 * A listagem é SQL sobre principal.locacao_faturloja com o apelido "F", ligada a locacoes "L" (empresa, locatário,
 * mínimo e percentual da locação) e publico.cad_clie "C" (locatário). Mantenha CAMPOS e COLUNAS alinhados ao incluir
 * campos no cadastro.
 */

const publico = locacaoFiltros.publico;
const dataSql = locacaoFiltros.dataSql;
const dataValida = locacaoFiltros.dataValida;

// Expressões (apelidos: F = faturamento, L = locação, C = locatário)
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = L.LIG_ID_FILIAL)",
	imovel: () => "IF(F.TIPO_IMOVEL = 'S', (SELECT TRIM(sb.IDENTIFICACAO) FROM box_subbox sb WHERE sb.ID_SUBBOX = F.LIG_ID_IMOVEL), (SELECT TRIM(b.NUMERO) FROM boxes b WHERE b.ID_BOX = F.LIG_ID_IMOVEL))",
	locacaoAtiva: () => "IF(L.ATIVO = 'True', 'S', 'N')",
	locacaoAprovada: () => `IF(${dataValida('L.DATA_APROVACAO')}, 'S', 'N')`,
	// Situação da locação: C (cancelada), I (inativa), A (ativa) — como a listagem de locações
	locacaoSituacao: () => `IF(${dataValida('L.DATA_CANCELAMENTO')}, 'C', IF(L.ATIVO = 'True', 'A', 'I'))`,
	// Data de referência válida (o desktop já gravou 30/12/1899 por engano)
	dataRefer: () => dataSql('F.DATA_REFER'),
};

const FROM = () => `locacao_faturloja F
	LEFT JOIN locacoes L ON L.ID_LOCACAO = F.LIG_ID_LOCACAO
	LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO`;

const SITUACOES = { A: 'Em aberto', P: 'Prévia', F: 'Faturado', C: 'Cancelado' };
const TIPOS_IMOVEL = { B: 'Box', S: 'Sub-box' };
const SITUACOES_LOCACAO = { A: 'Ativa', I: 'Inativa', C: 'Cancelada' };
const MESES = { 1: 'Janeiro', 2: 'Fevereiro', 3: 'Março', 4: 'Abril', 5: 'Maio', 6: 'Junho', 7: 'Julho', 8: 'Agosto', 9: 'Setembro', 10: 'Outubro', 11: 'Novembro', 12: 'Dezembro' };

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do lançamento', grupo: 'Faturamento', tipo: 'numero', sql: 'F.ID_CONTROLE' },
		data_refer: { rotulo: 'Data de referência', grupo: 'Faturamento', tipo: 'data', sql: 'F.DATA_REFER' },
		ano_ref: { rotulo: 'Ano de referência', grupo: 'Faturamento', tipo: 'numero', sql: 'F.ANO_REF' },
		mes_ref: { rotulo: 'Mês de referência', grupo: 'Faturamento', tipo: 'lista', sql: 'F.MES_REF' },
		situacao: { rotulo: 'Situação', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: 'F.SITUACAO' },
		valor_fatur: { rotulo: 'Faturamento informado', grupo: 'Faturamento', tipo: 'numero', sql: 'F.VALOR_FATUR' },
		perc_fatur: { rotulo: '% sobre o faturamento', grupo: 'Faturamento', tipo: 'numero', sql: 'COALESCE(F.PERC_FATUR, 0)' },
		valor_referencia: { rotulo: 'Valor de referência (mínimo × %)', grupo: 'Faturamento', tipo: 'numero', sql: 'F.VALOR_REFERENCIA' },
		valor_calculado: { rotulo: 'Valor calculado (excedente)', grupo: 'Faturamento', tipo: 'numero', sql: 'F.VALOR_CALCULADO' },
		com_excedente: { rotulo: 'Tem valor a cobrar (excedente)', grupo: 'Faturamento', tipo: 'sn', sql: "IF(F.VALOR_CALCULADO > 0, 'S', 'N')" },
		calcular_dobrado: { rotulo: '13º dobrado', grupo: 'Faturamento', tipo: 'sn', sql: "IF(F.CALCULAR_DOBRADO = 'S', 'S', 'N')" },
		repassar: { rotulo: 'Repassar ao proprietário', grupo: 'Faturamento', tipo: 'sn', sql: "IF(F.REPASSAR = 'S', 'S', 'N')" },
		soma_base_ir: { rotulo: 'Somar na base do IR', grupo: 'Faturamento', tipo: 'sn', sql: "IF(F.SOMA_BASE_IR = 'S', 'S', 'N')" },
		imovel: { rotulo: 'Imóvel (identificação)', grupo: 'Imóvel', tipo: 'texto', sql: `COALESCE(${SQL.imovel()}, '')` },
		imovel_codigo: { rotulo: 'Código do imóvel', grupo: 'Imóvel', tipo: 'numero', sql: 'F.LIG_ID_IMOVEL' },
		tipo_imovel: { rotulo: 'Tipo do imóvel', grupo: 'Imóvel', tipo: 'lista', valorTexto: true, sql: 'F.TIPO_IMOVEL' },
		locacao: { rotulo: 'Número da locação', grupo: 'Locação', tipo: 'numero', sql: 'F.LIG_ID_LOCACAO' },
		locatario: { rotulo: 'Locatário (nome ou apelido)', grupo: 'Locação', tipo: 'texto', sql: "CONCAT_WS(' ', COALESCE(C.NOME, ''), COALESCE(C.APELIDO, ''))" },
		locatario_codigo: { rotulo: 'Código do locatário', grupo: 'Locação', tipo: 'numero', sql: 'L.LIG_ID_LOCATARIO' },
		filial: { rotulo: 'Empresa', grupo: 'Locação', tipo: 'lista', sql: 'L.LIG_ID_FILIAL' },
		locacao_situacao: { rotulo: 'Situação da locação', grupo: 'Locação', tipo: 'lista', valorTexto: true, sql: SQL.locacaoSituacao() },
		locacao_ativa: { rotulo: 'Locação ativa', grupo: 'Locação', tipo: 'sn', sql: SQL.locacaoAtiva() },
		valor_minimo_fatur: { rotulo: 'Faturamento mínimo da locação', grupo: 'Locação', tipo: 'numero', sql: 'COALESCE(L.VALOR_MINIMO_FATUR, 0)' },
		vigencia_final: { rotulo: 'Fim da vigência da locação', grupo: 'Locação', tipo: 'data', sql: 'L.DATA_VIGENCIA_FINAL' },
		ordem: { rotulo: 'Número da ordem de aluguel', grupo: 'Ordem de aluguel e repasse', tipo: 'numero', sql: 'COALESCE(F.LIG_ID_ORDEM, 0)' },
		com_ordem: { rotulo: 'Já está numa ordem de aluguel', grupo: 'Ordem de aluguel e repasse', tipo: 'sn', sql: "IF(COALESCE(F.LIG_ID_ORDEM, 0) > 0, 'S', 'N')" },
		situacao_repasse: { rotulo: 'Situação do repasse', grupo: 'Ordem de aluguel e repasse', tipo: 'lista', valorTexto: true, sql: 'F.SITUACAO_REPASSE' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'F.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'F.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): locacao (locatário + número da locação),
 * referencia (data + mês por extenso), situacao_fatur e situacao_repasse (selos), empresa e codigo.
 */
function colunas() {
	return {
		data_refer: { rotulo: 'Referência', grupo: 'Faturamento', tipo: 'referencia', fixa: true, padrao: true, dado: 'data_refer', ordem: 'data_refer' },
		locacao: { rotulo: 'Locação', grupo: 'Locação', tipo: 'locacao', fixa: true, padrao: true, dado: 'locatario_nome', ordem: 'locacao' },
		imovel: { rotulo: 'Imóvel', grupo: 'Imóvel', tipo: 'texto', padrao: true, dado: 'imovel_nome', ordem: 'imovel' },
		valor_fatur: { rotulo: 'Faturamento informado', grupo: 'Faturamento', tipo: 'moeda', padrao: true, dado: 'valor_fatur', ordem: 'valor_fatur' },
		perc_fatur: { rotulo: '%', grupo: 'Faturamento', tipo: 'numero', padrao: true, dado: 'perc_fatur', ordem: 'perc_fatur' },
		valor_calculado: { rotulo: 'Valor calculado', grupo: 'Faturamento', tipo: 'moeda', padrao: true, dado: 'valor_calculado', ordem: 'valor_calculado' },
		situacao: { rotulo: 'Situação', grupo: 'Faturamento', tipo: 'situacao_fatur', padrao: true, dado: 'situacao', ordem: 'situacao' },
		repassar: { rotulo: 'Repassar', grupo: 'Faturamento', tipo: 'sn', padrao: true, dado: 'repassar', ordem: 'repassar' },
		valor_referencia: { rotulo: 'Valor de referência', grupo: 'Faturamento', tipo: 'moeda', dado: 'valor_referencia', ordem: 'valor_referencia' },
		calcular_dobrado: { rotulo: '13º dobrado', grupo: 'Faturamento', tipo: 'sn', dado: 'calcular_dobrado', ordem: 'calcular_dobrado' },
		soma_base_ir: { rotulo: 'Somar na base do IR', grupo: 'Faturamento', tipo: 'sn', dado: 'soma_base_ir', ordem: 'soma_base_ir' },
		codigo: { rotulo: 'Lançamento nº', grupo: 'Faturamento', tipo: 'codigo', dado: 'numero', ordem: 'codigo' },
		empresa: { rotulo: 'Empresa', grupo: 'Locação', tipo: 'empresa', dado: 'empresa_nome', ordem: 'filial' },
		valor_minimo_fatur: { rotulo: 'Faturamento mínimo da locação', grupo: 'Locação', tipo: 'moeda', sql: 'COALESCE(L.VALOR_MINIMO_FATUR, 0)' },
		locacao_situacao: { rotulo: 'Situação da locação', grupo: 'Locação', tipo: 'texto',
			sql: `ELT(FIELD(${SQL.locacaoSituacao()}, 'A', 'I', 'C'), 'Ativa', 'Inativa', 'Cancelada')` },
		vigencia_final: { rotulo: 'Fim da vigência', grupo: 'Locação', tipo: 'data', sql: dataSql('L.DATA_VIGENCIA_FINAL') },
		imovel_codigo: { rotulo: 'Cód. imóvel', grupo: 'Imóvel', tipo: 'numero', sql: 'F.LIG_ID_IMOVEL' },
		tipo_imovel: { rotulo: 'Tipo do imóvel', grupo: 'Imóvel', tipo: 'texto', sql: "IF(F.TIPO_IMOVEL = 'S', 'Sub-box', 'Box')" },
		ordem: { rotulo: 'Ordem de aluguel', grupo: 'Ordem de aluguel e repasse', tipo: 'codigo', dado: 'ordem', ordem: 'ordem' },
		situacao_repasse: { rotulo: 'Situação do repasse', grupo: 'Ordem de aluguel e repasse', tipo: 'situacao_repasse', dado: 'situacao_repasse', ordem: 'situacao_repasse' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('F.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('F.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em aberto com valor a cobrar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'com_excedente', operador: 'sim' }] } },
	{ nome: 'Em aberto já presos a uma ordem de aluguel', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'com_ordem', operador: 'sim' }] } },
	{ nome: 'Em aberto de locações inativas ou canceladas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A', 'P'] }, { campo: 'locacao_ativa', operador: 'nao' }] } },
	{ nome: 'Calculados com o 13º dobrado', definicao: { op: 'E', itens: [{ campo: 'calcular_dobrado', operador: 'sim' }] } },
	{ nome: 'Somam na base do IR', definicao: { op: 'E', itens: [{ campo: 'soma_base_ir', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 452.01). */
async function permitido() {
	return () => true;
}

/** GET /locacao_faturloja/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const lista = (objeto) => Object.entries(objeto).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			situacao: lista(SITUACOES),
			situacao_repasse: lista(SITUACOES),
			tipo_imovel: lista(TIPOS_IMOVEL),
			locacao_situacao: lista(SITUACOES_LOCACAO),
			mes_ref: lista(MESES),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do faturamento de loja:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, SQL, FROM, SITUACOES, TIPOS_IMOVEL, MESES, publico, dataSql, dataValida,
	empresasLiberadas: locacaoFiltros.empresasLiberadas,
};
