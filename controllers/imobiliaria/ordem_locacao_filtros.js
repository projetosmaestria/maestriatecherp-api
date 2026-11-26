const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Ordens de Faturamento > Aluguéis (controllers/imobiliaria/ordem_locacao.js).
 * A listagem é SQL sobre principal.ordens_locacao_parcelas (apesar do nome, é o cabeçalho da ORDEM) com o apelido "O".
 * Plano financeiro e tipos de recebimento entram por subconsulta (nada de JOIN que multiplique linhas).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const publico = locacaoFiltros.publico;
const financeiro = locacaoFiltros.financeiro;
const dataSql = locacaoFiltros.dataSql;
const dataValida = locacaoFiltros.dataValida;

// Expressões (apelido da ordem: O)
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = O.LIG_ID_FILIAL)",
	plano: () => '(SELECT TRIM(p.NOME) FROM plano_financeiro p WHERE p.CODIGO = O.LIG_ID_PLANO_FINANCEIRO)',
	tipoRecebimento: () => `(SELECT TRIM(t.NOME) FROM ${financeiro()}.tip_rece t WHERE t.CODIGO = O.LIG_TIPO_RECEBIMENTO_EXTRAS)`,
	tipoRecebimentoFiltro: () => `(SELECT TRIM(t.NOME) FROM ${financeiro()}.tip_rece t WHERE t.CODIGO = O.TIPO_RECEBIMENTO_ID)`,
	qtdLocacoes: () => '(SELECT COUNT(*) FROM ordens_locacao_filtro f WHERE f.LIG_ID_ORDEM = O.ID_ORDEM)',
	mesReferencia: () => `IF(${dataValida('O.DATA_REFER_FATUR')}, DATE_FORMAT(O.DATA_REFER_FATUR, '%m/%Y'), '')`,
	situacaoNome: () => "ELT(FIELD(O.SITUACAO, 'A', 'P', 'F', 'C'), 'Em aberto', 'Prévia', 'Faturada', 'Cancelada')",
	// Locações da ordem: as do filtro e as das parcelas ligadas (ordem sem filtro de locação)
	temLocacao: (lista) => `(EXISTS (SELECT 1 FROM ordens_locacao_filtro f WHERE f.LIG_ID_ORDEM = O.ID_ORDEM AND f.LIG_ID_LOCACAO IN (${lista}))
		OR EXISTS (SELECT 1 FROM locacao_parcelas lp WHERE lp.LIG_ID_ORDEM = O.ID_ORDEM AND lp.LIG_ID_LOCACAO IN (${lista})))`,
	// Nomes dos locatários das locações do filtro e do movimento gerado
	locatarios: () => `CONCAT_WS(' ',
		(SELECT GROUP_CONCAT(CONCAT_WS(' ', c.NOME, c.APELIDO) SEPARATOR ' ') FROM ordens_locacao_filtro f JOIN locacoes l ON l.ID_LOCACAO = f.LIG_ID_LOCACAO
			JOIN ${publico()}.cad_clie c ON c.CODIGO = l.LIG_ID_LOCATARIO WHERE f.LIG_ID_ORDEM = O.ID_ORDEM),
		(SELECT GROUP_CONCAT(DISTINCT CONCAT_WS(' ', c.NOME, c.APELIDO) SEPARATOR ' ') FROM mvto_locacoes m JOIN locacoes l ON l.ID_LOCACAO = m.LIG_ID_LOCACAO
			JOIN ${publico()}.cad_clie c ON c.CODIGO = l.LIG_ID_LOCATARIO WHERE m.LIG_ID_ORDEM = O.ID_ORDEM))`,
};

const FROM = () => 'ordens_locacao_parcelas O';

const SITUACOES = { A: 'Em aberto', P: 'Prévia', F: 'Faturada', C: 'Cancelada' };

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número da ordem', grupo: 'Ordem', tipo: 'numero', sql: 'O.ID_ORDEM' },
		descricao: { rotulo: 'Descrição', grupo: 'Ordem', tipo: 'texto', sql: "COALESCE(O.DESCRICAO, '')" },
		filial: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'lista', sql: 'O.LIG_ID_FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'lista', valorTexto: true, sql: "COALESCE(O.SITUACAO, 'A')" },
		total_valor: { rotulo: 'Valor total', grupo: 'Ordem', tipo: 'numero', sql: 'COALESCE(O.TOTAL_VALOR, 0)' },
		qtd_locacoes: { rotulo: 'Quantidade de locações no filtro', grupo: 'Ordem', tipo: 'numero', sql: SQL.qtdLocacoes() },
		data_refer_fatur: { rotulo: 'Mês de referência (último dia)', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_REFER_FATUR' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_ALTERACAO' },
		data_faturamento: { rotulo: 'Data da prévia / faturamento', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_FATURAMENTO' },
		vencimento_inicial: { rotulo: 'Vencimento inicial do filtro', grupo: 'Datas', tipo: 'data', sql: 'O.VENCIMENTO_INICIAL' },
		vencimento_final: { rotulo: 'Vencimento final do filtro', grupo: 'Datas', tipo: 'data', sql: 'O.VENCIMENTO_FINAL' },
		data_vencimento_extras: { rotulo: 'Vencimento dos extras / fatur. loja', grupo: 'Datas', tipo: 'data', sql: 'O.DATA_VENCIMENTO_EXTRAS' },
		considerar_parcelas: { rotulo: 'Considera parcelas do aluguel', grupo: 'O que considera', tipo: 'sn', sql: "IF(O.CONSIDERAR_PARCELAS = 'S', 'S', 'N')" },
		considerar_extras: { rotulo: 'Considera lançamentos extras', grupo: 'O que considera', tipo: 'sn', sql: "IF(O.CONSIDERAR_EXTRAS = 'S', 'S', 'N')" },
		considerar_faturloja: { rotulo: 'Considera faturamento de loja', grupo: 'O que considera', tipo: 'sn', sql: "IF(O.CONSIDERAR_FATURLOJA = 'S', 'S', 'N')" },
		decimo_terceiro: { rotulo: 'Considera 13º', grupo: 'O que considera', tipo: 'sn', sql: "IF(O.DECIMO_TERCEIRO = 'S', 'S', 'N')" },
		considerar_tiprece_parcelas: { rotulo: 'Título com o tipo de recebimento da parcela', grupo: 'Títulos', tipo: 'sn', sql: "IF(O.CONSIDERAR_TIPRECE_PARCELAS = 'S', 'S', 'N')" },
		plano_financeiro: { rotulo: 'Código do plano financeiro', grupo: 'Títulos', tipo: 'numero', sql: 'COALESCE(O.LIG_ID_PLANO_FINANCEIRO, 0)' },
		plano_nome: { rotulo: 'Plano financeiro (nome)', grupo: 'Títulos', tipo: 'texto', sql: `COALESCE(${SQL.plano()}, '')` },
		tipo_recebimento: { rotulo: 'Tipo de recebimento dos títulos', grupo: 'Títulos', tipo: 'lista', sql: 'COALESCE(O.LIG_TIPO_RECEBIMENTO_EXTRAS, 0)', semValor: '(O.LIG_TIPO_RECEBIMENTO_EXTRAS = 0 OR O.LIG_TIPO_RECEBIMENTO_EXTRAS IS NULL)' },
		tipo_recebimento_filtro: { rotulo: 'Filtro por tipo de recebimento das parcelas', grupo: 'Títulos', tipo: 'lista', sql: 'COALESCE(O.TIPO_RECEBIMENTO_ID, 0)', semValor: '(O.TIPO_RECEBIMENTO_ID = 0 OR O.TIPO_RECEBIMENTO_ID IS NULL)' },
		// Qualquer locação da ordem (filtro de locações ou parcelas ligadas), escolhida pela busca de locações
		locacao: {
			rotulo: 'Contém a locação', grupo: 'Locações', tipo: 'lista', sql: 'O.ID_ORDEM',
			busca: { endpoint: '/locacao', titulo: 'Selecionar locação' },
			emLista: (valores) => SQL.temLocacao(valores),
			semValor: '(NOT EXISTS (SELECT 1 FROM ordens_locacao_filtro f WHERE f.LIG_ID_ORDEM = O.ID_ORDEM))',
		},
		locatario: { rotulo: 'Locatário (nome ou apelido) nas locações da ordem', grupo: 'Locações', tipo: 'texto', sql: `COALESCE(${SQL.locatarios()}, '')` },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, ordem_descricao (descrição + mês de referência),
 * empresa, situacao_ordem (selo), vencimentos (inicial a final) e considera (selos do que a ordem considera).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Ordem', grupo: 'Ordem', tipo: 'codigo', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição / mês de referência', grupo: 'Ordem', tipo: 'ordem_descricao', padrao: true, dado: 'descricao', ordem: 'data_refer_fatur' },
		empresa: { rotulo: 'Empresa', grupo: 'Ordem', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		situacao: { rotulo: 'Situação', grupo: 'Ordem', tipo: 'situacao_ordem', padrao: true, dado: 'situacao', ordem: 'situacao' },
		vencimentos: { rotulo: 'Vencimentos', grupo: 'Datas', tipo: 'vencimentos', padrao: true, dado: 'vencimento_inicial', ordem: 'vencimento_inicial' },
		considera: { rotulo: 'Considera', grupo: 'O que considera', tipo: 'considera', padrao: true, dado: 'considerar_parcelas', ordem: false },
		total_valor: { rotulo: 'Total', grupo: 'Ordem', tipo: 'moeda', padrao: true, dado: 'total_valor', ordem: 'total_valor' },
		data_faturamento: { rotulo: 'Prévia / faturamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_faturamento', ordem: 'data_faturamento' },
		mes_referencia: { rotulo: 'Mês de referência', grupo: 'Datas', tipo: 'texto', dado: 'mes_referencia', ordem: 'data_refer_fatur' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Títulos', tipo: 'texto', dado: 'plano_nome', ordem: 'plano_financeiro' },
		tipo_recebimento: { rotulo: 'Tipo de recebimento', grupo: 'Títulos', tipo: 'texto', dado: 'tipo_recebimento_nome', ordem: 'tipo_recebimento' },
		tipo_recebimento_filtro: { rotulo: 'Filtro tipo de recebimento', grupo: 'Títulos', tipo: 'texto', dado: 'tipo_recebimento_filtro_nome', ordem: 'tipo_recebimento_filtro' },
		data_vencimento_extras: { rotulo: 'Vencimento extras / fatur. loja', grupo: 'Datas', tipo: 'data', dado: 'data_vencimento_extras', ordem: 'data_vencimento_extras' },
		qtd_locacoes: { rotulo: 'Locações no filtro', grupo: 'Ordem', tipo: 'numero', dado: 'qtd_locacoes', ordem: 'qtd_locacoes' },
		qtd_parcelas: { rotulo: 'Parcelas na ordem', grupo: 'Itens', tipo: 'numero', sql: '(SELECT COUNT(*) FROM locacao_parcelas x WHERE x.LIG_ID_ORDEM = O.ID_ORDEM)' },
		qtd_extras: { rotulo: 'Extras na ordem', grupo: 'Itens', tipo: 'numero', sql: '(SELECT COUNT(*) FROM locacao_extras x WHERE x.LIG_ID_ORDEM = O.ID_ORDEM)' },
		qtd_faturloja: { rotulo: 'Fatur. loja na ordem', grupo: 'Itens', tipo: 'numero', sql: '(SELECT COUNT(*) FROM locacao_faturloja x WHERE x.LIG_ID_ORDEM = O.ID_ORDEM)' },
		qtd_decimos: { rotulo: '13º na ordem', grupo: 'Itens', tipo: 'numero', sql: '(SELECT COUNT(*) FROM locacao_decimo x WHERE x.LIG_ID_ORDEM = O.ID_ORDEM)' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em aberto', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Em prévia', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['P'] }] } },
	{ nome: 'Faturadas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['F'] }, { campo: 'data_faturamento', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Só de faturamento de loja', definicao: { op: 'E', itens: [{ campo: 'considerar_faturloja', operador: 'sim' }, { campo: 'considerar_parcelas', operador: 'nao' }] } },
	{ nome: 'Com 13º', definicao: { op: 'E', itens: [{ campo: 'decimo_terceiro', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 455.01). */
async function permitido() {
	return () => true;
}

/** Texto do tipo de recebimento nas listas: filial e tipo (o mesmo nome pode existir em mais de uma filial). */
const textoTipo = (t) => `Filial ${t.filial} · ${t.codigo} - ${t.nome}`;

/** Tipos de recebimento ativos (financeiro.tip_rece), com a filial de cada um. */
async function tiposRecebimento() {
	const { QueryTypes } = require('sequelize');
	const principal = require('../../databases/sq_principal');
	const linhas = await principal.query(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome FROM ${financeiro()}.tip_rece
		WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY FILIAL, NOME`, { type: QueryTypes.SELECT });
	return linhas.map((t) => {
		const tipo = { filial: Number(t.filial) || 0, codigo: Number(t.codigo), nome: t.nome || '' };
		return { ...tipo, texto: textoTipo(tipo) };
	});
}

/** GET /ordem_locacao/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const [empresas, tipos] = await Promise.all([locacaoFiltros.empresasLiberadas(req), tiposRecebimento()]);
		const lista = (objeto) => Object.entries(objeto).map(([valor, texto]) => ({ valor, texto }));
		const listaTipos = tipos.map((t) => ({ valor: t.codigo, texto: t.texto }));
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			situacao: lista(SITUACOES),
			tipo_recebimento: listaTipos,
			tipo_recebimento_filtro: listaTipos,
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das ordens de aluguel:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, tiposRecebimento, SQL, FROM, SITUACOES, publico, financeiro, dataSql, dataValida,
	empresasLiberadas: locacaoFiltros.empresasLiberadas,
};
