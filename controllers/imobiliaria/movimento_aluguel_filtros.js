const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Relatórios gerenciais > Movimento de aluguel por período
 * (services/imobiliaria/movimento_aluguel.js; desktop: IMOBILIARIA/forms_relatorio/u_relMovimentoAluguel.pas e o
 * ScriptText de relatorioMovimentoAluguel.fr3). Uma linha por ordem de locação × locação × imóvel × proprietário (a
 * qryPrimeiro do relatório), vinda da consulta interna "X" (mvto_locacoes agrupado, já com os filtros do desktop e os
 * totais da linha), com a ordem (ordens_locacao_parcelas "O"), o imóvel (boxes "B" ou box_subbox "S"), o locatário
 * (publico.cad_clie "C"), o proprietário (publico.cad_forn "F") e a empresa ("E").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const publico = locacaoFiltros.publico;
const financeiro = locacaoFiltros.financeiro;
const dataSql = locacaoFiltros.dataSql;

/** FROM da listagem: `interna` é a consulta agrupada do movimento (montada pelo service com os filtros do desktop). */
const FROM = (interna) => `(${interna}) X
	JOIN ordens_locacao_parcelas O ON O.ID_ORDEM = X.ordem
	LEFT JOIN boxes B ON B.ID_BOX = X.imovel AND X.tipo_imovel = 'B'
	LEFT JOIN box_subbox S ON S.ID_SUBBOX = X.imovel AND X.tipo_imovel = 'S'
	LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = X.locatario
	LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = X.proprietario AND X.proprietario > 0
	LEFT JOIN empresas E ON E.FILIAL = X.filial`;

// Expressões (funções: nada que monte SQL com o banco da empresa no topo do arquivo)
const SQL = {
	empresa: () => "COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), NULLIF(TRIM(E.NOME_REDUZ), ''), TRIM(E.RAZAO_SOCIAL))",
	imovelNome: () => "COALESCE(NULLIF(TRIM(IF(X.tipo_imovel = 'S', S.IDENTIFICACAO, B.NUMERO)), ''), NULLIF(TRIM(X.imoveis_agrupados), ''), '')",
	locatarioNome: () => "CONCAT_WS(' ', COALESCE(C.NOME, ''), COALESCE(C.APELIDO, ''))",
	proprietarioNome: () => "CONCAT_WS(' ', COALESCE(F.RAZAO_SOCIAL, ''), COALESCE(F.NOME_FANTASIA, ''))",
};

const SITUACOES_ORDEM = { A: 'Em aberto', P: 'Prévia', F: 'Faturada', C: 'Cancelada' };

/** Campos do filtro avançado. */
function campos() {
	return {
		filial: { rotulo: 'Empresa', grupo: 'Ordem de locação', tipo: 'lista', sql: 'X.filial' },
		ordem: { rotulo: 'Número da ordem', grupo: 'Ordem de locação', tipo: 'numero', sql: 'X.ordem' },
		ordem_descricao: { rotulo: 'Descrição da ordem', grupo: 'Ordem de locação', tipo: 'texto', sql: "COALESCE(O.DESCRICAO, '')" },
		vencimento_inicial: { rotulo: 'Vencimento inicial da ordem', grupo: 'Ordem de locação', tipo: 'data', sql: 'O.VENCIMENTO_INICIAL' },
		vencimento_final: { rotulo: 'Vencimento final da ordem', grupo: 'Ordem de locação', tipo: 'data', sql: 'O.VENCIMENTO_FINAL' },
		situacao_ordem: {
			rotulo: 'Situação da ordem', grupo: 'Ordem de locação', tipo: 'lista', sql: "COALESCE(O.SITUACAO, 'A')",
			opcoes: Object.entries(SITUACOES_ORDEM).map(([valor, texto]) => ({ valor, texto })),
		},
		decimo_terceiro: { rotulo: 'Ordem de 13º', grupo: 'Ordem de locação', tipo: 'sn', sql: "IF(O.DECIMO_TERCEIRO = 'S', 'S', 'N')" },
		proprietario: {
			rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'lista', sql: 'X.proprietario',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar proprietário' },
		},
		proprietario_nome: { rotulo: 'Proprietário (razão social ou fantasia)', grupo: 'Proprietário', tipo: 'texto', sql: SQL.proprietarioNome() },
		proprietario_documento: { rotulo: 'CPF/CNPJ do proprietário', grupo: 'Proprietário', tipo: 'texto', sql: "COALESCE(F.CNPJ, '')", normalizar: 'documento' },
		locatario: {
			rotulo: 'Locatário', grupo: 'Locatário', tipo: 'lista', sql: 'X.locatario',
			busca: { endpoint: '/cliente/', titulo: 'Selecionar locatário' },
		},
		locatario_nome: { rotulo: 'Locatário (nome ou apelido)', grupo: 'Locatário', tipo: 'texto', sql: SQL.locatarioNome() },
		locatario_documento: { rotulo: 'CPF/CNPJ do locatário', grupo: 'Locatário', tipo: 'texto', sql: "COALESCE(C.CPF, '')", normalizar: 'documento' },
		locacao: { rotulo: 'Número da locação', grupo: 'Locação', tipo: 'numero', sql: 'X.locacao' },
		imovel: { rotulo: 'Código do imóvel', grupo: 'Locação', tipo: 'numero', sql: 'X.imovel' },
		imovel_nome: { rotulo: 'Imóvel', grupo: 'Locação', tipo: 'texto', sql: SQL.imovelNome() },
		bruto: { rotulo: 'Aluguel bruto', grupo: 'Valores', tipo: 'numero', sql: 'X.bruto' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'numero', sql: 'X.desconto' },
		parcela: { rotulo: 'Locação (parcela)', grupo: 'Valores', tipo: 'numero', sql: 'X.parcela' },
		ir: { rotulo: 'I.R.', grupo: 'Valores', tipo: 'numero', sql: 'X.ir' },
		outros: { rotulo: 'Outros (extras, faturamento de loja, 13º)', grupo: 'Valores', tipo: 'numero', sql: 'X.outros' },
		taxa: { rotulo: 'Taxa de administração', grupo: 'Valores', tipo: 'numero', sql: 'X.taxa' },
		lancamentos: { rotulo: 'Quantidade de lançamentos', grupo: 'Valores', tipo: 'numero', sql: 'X.lancamentos' },
		tem_decimo: { rotulo: 'Tem lançamento de 13º', grupo: 'Valores', tipo: 'sn', sql: "IF(X.decimo > 0, 'S', 'N')" },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): ordem (número + descrição e vencimento), pessoa (nome +
 * código) e imovel (imóvel + locação).
 */
function colunas() {
	return {
		ordem: { rotulo: 'Ordem', grupo: 'Ordem de locação', tipo: 'ordem', fixa: true, padrao: true, dado: 'ordem', ordem: 'ordem' },
		imovel: { rotulo: 'Imóvel / locação', grupo: 'Locação', tipo: 'imovel', padrao: true, dado: 'imovel_nome', ordem: 'imovel' },
		locatario: { rotulo: 'Locatário', grupo: 'Locatário', tipo: 'pessoa', padrao: true, dado: 'locatario_nome', ordem: 'locatario' },
		proprietario: { rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'pessoa', padrao: true, dado: 'proprietario_nome', ordem: 'proprietario' },
		bruto: { rotulo: 'Bruto', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'bruto', ordem: 'bruto' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'desconto', ordem: 'desconto' },
		parcela: { rotulo: 'Locação', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'parcela', ordem: 'parcela' },
		ir: { rotulo: 'I.R.', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'ir', ordem: 'ir' },
		outros: { rotulo: 'Outros', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'outros', ordem: 'outros' },
		taxa: { rotulo: 'Taxa adm.', grupo: 'Valores', tipo: 'moeda', dado: 'taxa', ordem: 'taxa' },
		vencimento_inicial: { rotulo: 'Vencimento inicial', grupo: 'Ordem de locação', tipo: 'data', dado: 'vencimento_inicial', ordem: 'vencimento_inicial' },
		vencimento_final: { rotulo: 'Vencimento final', grupo: 'Ordem de locação', tipo: 'data', dado: 'vencimento_final', ordem: 'vencimento_final' },
		situacao_ordem: { rotulo: 'Situação da ordem', grupo: 'Ordem de locação', tipo: 'texto', dado: 'situacao_ordem_texto', ordem: false },
		lancamentos: { rotulo: 'Lançamentos', grupo: 'Valores', tipo: 'numero', dado: 'lancamentos', ordem: 'lancamentos' },
		empresa: { rotulo: 'Empresa', grupo: 'Ordem de locação', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		imoveis_agrupados: { rotulo: 'Imóveis agrupados', grupo: 'Locação', tipo: 'texto', dado: 'imoveis_agrupados', ordem: false },
		data_faturamento: { rotulo: 'Faturada em', grupo: 'Ordem de locação', tipo: 'data', sql: dataSql('O.DATA_FATURAMENTO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com I.R.', definicao: { op: 'E', itens: [{ campo: 'ir', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com desconto', definicao: { op: 'E', itens: [{ campo: 'desconto', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com outros lançamentos (extras, faturamento de loja)', definicao: { op: 'E', itens: [{ campo: 'outros', operador: 'diferente', valor: 0 }] } },
	{ nome: 'Ordens ainda não faturadas', definicao: { op: 'E', itens: [{ campo: 'situacao_ordem', operador: 'em', valor: ['A', 'P'] }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 457.01). */
async function permitido() {
	return () => true;
}

/** GET /movimento_aluguel/filtros — campos, operadores, opções das listas e filtros prontos. */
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
		console.error('Erro ao montar o catálogo de filtros do Movimento de aluguel:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, SQL, FROM, SITUACOES_ORDEM, publico, financeiro, dataSql, empresasLiberadas: locacaoFiltros.empresasLiberadas,
};
