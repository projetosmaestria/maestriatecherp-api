const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Cadastros > Tipos de administração
 * (controllers/imobiliaria/tipo_administracao.js). A listagem usa o Sequelize sobre box_tipoadmin (apelido
 * "box_tipoadmin"); as subconsultas usam box_tipoadmin.ID_TIPO. Mantenha CAMPOS e COLUNAS alinhados ao incluir
 * campos no cadastro.
 */

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Imóveis que usam o tipo (sem chave estrangeira: o desktop grava 0 para "sem tipo")
const IMOVEIS = '((SELECT COUNT(*) FROM boxes b WHERE b.LIG_ID_TIPOADMIN = box_tipoadmin.ID_TIPO) + (SELECT COUNT(*) FROM box_subbox s WHERE s.LIG_ID_TIPOADMIN = box_tipoadmin.ID_TIPO))';
const EMPRESA = "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = box_tipoadmin.LIG_ID_FILIAL)";
const TIPOS = { P: 'Própria', A: 'Administrada' };

/** Campos do filtro avançado. */
function campos() {
	return {
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'box_tipoadmin.TIPOADM' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'box_tipoadmin.LIG_ID_FILIAL' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'box_tipoadmin.ID_TIPO' },
		aluguel_gerar_receber: { rotulo: 'Aluguel: gerar contas a receber', grupo: 'Aluguéis e extras', tipo: 'sn', sql: "IF(box_tipoadmin.ALU_GERAR_CT_RECEB = 'S', 'S', 'N')" },
		aluguel_contabilizar_recebimento: { rotulo: 'Aluguel: contabilizar o recebimento', grupo: 'Aluguéis e extras', tipo: 'sn', sql: "IF(box_tipoadmin.ALU_GERAR_CONTAB_BAIXA_RECEB = 'S', 'S', 'N')" },
		repasse_gerar: { rotulo: 'Gerar repasse do aluguel', grupo: 'Repasse', tipo: 'sn', sql: "IF(box_tipoadmin.REPASSE_GERAR_REPASSE = 'S', 'S', 'N')" },
		repasse_contabilizar_pagamento: { rotulo: 'Repasse: contabilizar a baixa do pagamento', grupo: 'Repasse', tipo: 'sn', sql: "IF(box_tipoadmin.REPASSE_GERAR_CONTAB_BAIXA_PAGAR = 'S', 'S', 'N')" },
		taxa_contabilizar_repasse: { rotulo: 'Repasse: contabilizar a baixa da taxa de administração', grupo: 'Repasse', tipo: 'sn', sql: "IF(box_tipoadmin.TAXA_GERAR_CONTAB_BAIXA_PAGAR = 'S', 'S', 'N')" },
		imoveis: { rotulo: 'Imóveis com o tipo', grupo: 'Uso', tipo: 'numero', sql: IMOVEIS },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'box_tipoadmin.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'box_tipoadmin.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, tipo_admin (selo Própria/Administrada),
 * empresa (código + nome) e contagem ("Nenhum" quando zero).
 */
function colunas() {
	return {
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo_admin', fixa: true, padrao: true, dado: 'tipo', ordem: 'tipo' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		aluguel_gerar_receber: { rotulo: 'Gera contas a receber', grupo: 'Aluguéis e extras', tipo: 'sn', padrao: true, dado: 'aluguel_gerar_receber', ordem: 'aluguel_gerar_receber' },
		aluguel_contabilizar_recebimento: { rotulo: 'Contabiliza o recebimento', grupo: 'Aluguéis e extras', tipo: 'sn', padrao: true, dado: 'aluguel_contabilizar_recebimento', ordem: 'aluguel_contabilizar_recebimento' },
		repasse_gerar: { rotulo: 'Gera repasse', grupo: 'Repasse', tipo: 'sn', padrao: true, dado: 'repasse_gerar', ordem: 'repasse_gerar' },
		repasse_contabilizar_pagamento: { rotulo: 'Contabiliza o pagamento do repasse', grupo: 'Repasse', tipo: 'sn', dado: 'repasse_contabilizar_pagamento', ordem: 'repasse_contabilizar_pagamento' },
		taxa_contabilizar_repasse: { rotulo: 'Contabiliza a taxa no repasse', grupo: 'Repasse', tipo: 'sn', dado: 'taxa_contabilizar_repasse', ordem: 'taxa_contabilizar_repasse' },
		imoveis: { rotulo: 'Imóveis', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_imoveis', ordem: 'imoveis' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('box_tipoadmin.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('box_tipoadmin.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Administradas que geram repasse', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['A'] }, { campo: 'repasse_gerar', operador: 'sim' }] } },
	{ nome: 'Não geram contas a receber do aluguel', definicao: { op: 'E', itens: [{ campo: 'aluguel_gerar_receber', operador: 'nao' }] } },
	{ nome: 'Sem imóveis', definicao: { op: 'E', itens: [{ campo: 'imoveis', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Empresas liberadas ao usuário (Colaboradores > Liberação de filial), para o filtro e o formulário. */
async function empresasLiberadas(req) {
	const cond = await filiais.condicao(req, 'FILIAL');
	const linhas = await principal.query(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome
		FROM empresas WHERE COALESCE(ATIVO, 'S') <> 'N' ${cond} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
	return linhas.map((l) => ({ filial: Number(l.filial), nome: String(l.nome || '').trim() }));
}

/** GET /tipo_administracao/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await empresasLiberadas(req);
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de tipos de administração:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, empresasLiberadas, IMOVEIS, EMPRESA, TIPOS };
