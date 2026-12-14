const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Relatórios gerenciais > Recebimentos por imóvel
 * (services/imobiliaria/recebimento_imovel.js; desktop: IMOBILIARIA/forms_relatorio/u_relRecebimentoPorImovel.pas e o
 * ScriptText de relatorioRecebimentoPorImovel.fr3). Uma linha por título a receber de aluguel (financeiro.ct_receb "R")
 * — ou por título e proprietário, quando agrupado por proprietário —, vinda da consulta interna "X" (títulos ligados ao
 * movimento da locação: locacao_ct_receb + mvto_locacoes, já com os filtros do desktop), com o imóvel (boxes "B"), o
 * locatário (publico.cad_clie "C"), o proprietário (publico.cad_forn "F") e a empresa ("E").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const publico = locacaoFiltros.publico;
const financeiro = locacaoFiltros.financeiro;
const dataSql = locacaoFiltros.dataSql;

/** FROM da listagem: `interna` é a consulta agrupada dos títulos (montada pelo service com os filtros do desktop). */
const FROM = (interna) => `(${interna}) X
	JOIN ${financeiro()}.ct_receb R ON R.CODIGO = X.codigo
	LEFT JOIN boxes B ON B.ID_BOX = X.imovel
	LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = R.CLIENTE
	LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = X.proprietario AND X.proprietario > 0
	LEFT JOIN empresas E ON E.FILIAL = R.FILIAL`;

// Expressões (funções: nada que monte SQL com o banco da empresa no topo do arquivo)
const SQL = {
	empresa: () => "COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), NULLIF(TRIM(E.NOME_REDUZ), ''), TRIM(E.RAZAO_SOCIAL))",
	locatarioNome: () => "CONCAT_WS(' ', COALESCE(C.NOME, ''), COALESCE(C.APELIDO, ''))",
	proprietarioNome: () => "CONCAT_WS(' ', COALESCE(F.RAZAO_SOCIAL, ''), COALESCE(F.NOME_FANTASIA, ''))",
	pago: () => "IF(R.VALOR_PAGO > 0, 'S', 'N')",
	// Repassado: o título gerou lançamento DEFINITIVO numa ordem de repasse (regra do "Não repassados" do desktop)
	repassado: () => `IF(EXISTS (SELECT 1 FROM mvto_contrato_adm MO WHERE MO.LIG_CODIGO_CT_RECEB_GERADOR = R.CODIGO AND MO.DEFINITIVO = 'S'), 'S', 'N')`,
	descontado: () => "IF(R.DATA_DESCONTO > 0, 'S', 'N')",
	cartorio: () => "IF(R.CARTORIO > 0, 'S', 'N')",
	caucao: () => "IF(R.CAUCAO > 0, 'S', 'N')",
	perdido: () => "IF(R.INADIMPLENCIA > 0, 'S', 'N')",
};

/** Campos do filtro avançado. */
function campos() {
	return {
		filial: { rotulo: 'Empresa', grupo: 'Título', tipo: 'lista', sql: 'R.FILIAL' },
		codigo: { rotulo: 'Código do título', grupo: 'Título', tipo: 'numero', sql: 'R.CODIGO' },
		documento: { rotulo: 'Documento', grupo: 'Título', tipo: 'texto', sql: "COALESCE(R.DOCUMENTO, '')" },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'numero', sql: 'R.PARCELA' },
		num_bloqueto: { rotulo: 'Nosso número (boleto)', grupo: 'Título', tipo: 'texto', sql: "COALESCE(R.NUM_BLOQUETO, '')" },
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', sql: 'R.DATA_LANCAMENTO' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', sql: 'R.VENCIMENTO' },
		data_pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', sql: 'R.DATA_PGTO' },
		valor: { rotulo: 'Valor do título', grupo: 'Valores', tipo: 'numero', sql: 'R.VALOR' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'numero', sql: 'R.JUROS' },
		multa: { rotulo: 'Multa', grupo: 'Valores', tipo: 'numero', sql: 'R.VALOR_MULTA' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'numero', sql: 'R.DESCONTO' },
		valor_pago: { rotulo: 'Valor pago', grupo: 'Valores', tipo: 'numero', sql: 'R.VALOR_PAGO' },
		pago: { rotulo: 'Pago', grupo: 'Situação', tipo: 'sn', sql: SQL.pago() },
		descontado: { rotulo: 'Descontado', grupo: 'Situação', tipo: 'sn', sql: SQL.descontado() },
		cartorio: { rotulo: 'Em cartório', grupo: 'Situação', tipo: 'sn', sql: SQL.cartorio() },
		caucao: { rotulo: 'Em caução', grupo: 'Situação', tipo: 'sn', sql: SQL.caucao() },
		perdido: { rotulo: 'Perdido', grupo: 'Situação', tipo: 'sn', sql: SQL.perdido() },
		locatario: {
			rotulo: 'Locatário', grupo: 'Locatário', tipo: 'lista', sql: 'R.CLIENTE',
			busca: { endpoint: '/cliente/', titulo: 'Selecionar locatário' },
		},
		locatario_nome: { rotulo: 'Locatário (nome ou apelido)', grupo: 'Locatário', tipo: 'texto', sql: SQL.locatarioNome() },
		locatario_documento: { rotulo: 'CPF/CNPJ do locatário', grupo: 'Locatário', tipo: 'texto', sql: "COALESCE(C.CPF, '')", normalizar: 'documento' },
		proprietario: {
			rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'lista', sql: 'X.proprietario',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar proprietário' },
		},
		proprietario_nome: { rotulo: 'Proprietário (razão social ou fantasia)', grupo: 'Proprietário', tipo: 'texto', sql: SQL.proprietarioNome() },
		proprietarios: { rotulo: 'Quantidade de proprietários do título', grupo: 'Proprietário', tipo: 'numero', sql: 'X.proprietarios' },
		imovel: { rotulo: 'Código do imóvel', grupo: 'Imóvel', tipo: 'numero', sql: 'X.imovel' },
		imovel_nome: { rotulo: 'Imóvel', grupo: 'Imóvel', tipo: 'texto', sql: "COALESCE(B.NUMERO, '')" },
		tipo_loja: {
			rotulo: 'Tipo de loja', grupo: 'Imóvel', tipo: 'lista', sql: "COALESCE(X.tipo_adm, '')",
			opcoes: [{ valor: 'P', texto: 'Própria' }, { valor: 'A', texto: 'Administrada' }],
		},
		locacao: { rotulo: 'Número da locação', grupo: 'Locação', tipo: 'numero', sql: 'X.locacao' },
		ordem_repasse: { rotulo: 'Ordem de repasse', grupo: 'Repasse', tipo: 'numero', sql: 'X.ordem' },
		repassado: { rotulo: 'Repassado (em ordem definitiva)', grupo: 'Repasse', tipo: 'sn', sql: SQL.repassado() },
		repassar: { rotulo: 'Aluguel a repassar ao proprietário', grupo: 'Repasse', tipo: 'sn', sql: "IF(X.repassar = 'S', 'S', 'N')" },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): titulo (documento + empresa e código), pessoa (nome +
 * código), imovel (imóvel + locação) e situacao (pago/pendente e os selos do título).
 */
function colunas() {
	return {
		titulo: { rotulo: 'Filial / documento', grupo: 'Título', tipo: 'titulo', fixa: true, padrao: true, dado: 'documento', ordem: 'documento' },
		locatario: { rotulo: 'Locatário', grupo: 'Locatário', tipo: 'pessoa', padrao: true, dado: 'locatario_nome', ordem: 'locatario' },
		imovel: { rotulo: 'Imóvel / locação', grupo: 'Imóvel', tipo: 'imovel', padrao: true, dado: 'imovel_nome', ordem: 'imovel' },
		proprietario: { rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'pessoa', dado: 'proprietario_nome', ordem: 'proprietario' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		valor_pago: { rotulo: 'Valor pago', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_pago', ordem: 'valor_pago' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		data_pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_pagamento', ordem: 'data_pagamento' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'pago', ordem: false },
		ordem_repasse: { rotulo: 'Ordem de repasse', grupo: 'Repasse', tipo: 'numero', dado: 'ordem_repasse', ordem: 'ordem_repasse' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'moeda', dado: 'juros', ordem: 'juros' },
		multa: { rotulo: 'Multa', grupo: 'Valores', tipo: 'moeda', dado: 'multa', ordem: 'multa' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', dado: 'desconto', ordem: 'desconto' },
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', dado: 'data_lancamento', ordem: 'data_lancamento' },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'numero', dado: 'parcela', ordem: 'parcela' },
		num_bloqueto: { rotulo: 'Nosso número', grupo: 'Título', tipo: 'texto', dado: 'num_bloqueto', ordem: false },
		tipo_loja: { rotulo: 'Tipo de loja', grupo: 'Imóvel', tipo: 'texto', dado: 'tipo_loja_texto', ordem: false },
		repassado: { rotulo: 'Repassado', grupo: 'Repasse', tipo: 'sn', dado: 'repassado', ordem: false },
		empresa: { rotulo: 'Empresa', grupo: 'Título', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		juros_atualizado: { rotulo: 'Juros atualizado', grupo: 'Valores', tipo: 'moeda', sql: 'R.JUROS_ATUALIZADO' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Pagos e ainda não repassados', definicao: { op: 'E', itens: [{ campo: 'pago', operador: 'sim' }, { campo: 'repassado', operador: 'nao' }, { campo: 'repassar', operador: 'sim' }] } },
	{ nome: 'Com juros ou multa', definicao: { op: 'OU', itens: [{ campo: 'juros', operador: 'maior', valor: 0 }, { campo: 'multa', operador: 'maior', valor: 0 }] } },
	{ nome: 'Títulos com mais de um proprietário', definicao: { op: 'E', itens: [{ campo: 'proprietarios', operador: 'maior', valor: 1 }] } },
	{ nome: 'Em cartório ou perdidos', definicao: { op: 'OU', itens: [{ campo: 'cartorio', operador: 'sim' }, { campo: 'perdido', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 457.01). */
async function permitido() {
	return () => true;
}

/** GET /recebimento_imovel/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const opcoes = { filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })) };
		const catalogoCampos = campos();
		for (const [chave, c] of Object.entries(catalogoCampos)) if (c.opcoes && !opcoes[chave]) opcoes[chave] = c.opcoes;
		const itens = catalogoPublico(catalogoCampos, await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de Recebimentos por imóvel:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, FROM, publico, financeiro, dataSql, empresasLiberadas: locacaoFiltros.empresasLiberadas };
