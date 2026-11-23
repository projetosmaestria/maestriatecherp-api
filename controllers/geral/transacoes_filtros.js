const { QueryTypes } = require('sequelize');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const { colunaNomeEmpresa } = require('../compra/setor_filtros');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Transações (controllers/geral/transacoes.js, tela=1).
 * A listagem usa o Sequelize sobre transacoes (banco principal, apelido "transacoes"); o par FILIAL + CODIGO é o que
 * notas, pedidos e liberações por vendedor guardam. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 *
 * Só leitura: nenhuma regra de cálculo de imposto passa por aqui.
 */

const T = 'transacoes';
const PRI = () => bancoEmpresa.banco('principal');

const TIPOS = { V: 'Venda/Prestação de serviços', C: 'Compra/Aquisição', D: 'Devolução', T: 'Transferência', O: 'Outras entradas/saídas', H: 'Conhecimento de transporte', L: 'Complemento', P: 'Permuta' };
const ENT_SAI = { E: 'Entrada', S: 'Saída' };
const CLI_FOR = { C: 'Cliente', F: 'Fornecedor' };
const ESTOQUE = { S: 'Conforme a série', I: 'Estoque inventariado', R: 'Estoque real' };
const GERA_CREDITO = { NAO_GERAR: 'Não gera', CREDITO: 'Crédito', DEBITO: 'Débito', CONTA_RECEBER: 'Conta a receber', CONTA_PAGAR: 'Conta a pagar' };
const TIPO_PESSOA = { INDIFERENTE: 'Indiferente', FISICA: 'Pessoa física', JURIDICA: 'Pessoa jurídica' };

const sn = (coluna) => `IF(${T}.${coluna} = 'S', 'S', 'N')`;
const nome = (tabela, coluna) => `(SELECT x.NOME FROM ${PRI()}.${tabela} x WHERE x.CODIGO = ${T}.${coluna} LIMIT 1)`;
const SERIES = () => `(SELECT GROUP_CONCAT(s.NOME ORDER BY FIELD(s.CODIGO, ${T}.SERIE1, ${T}.SERIE2, ${T}.SERIE3, ${T}.SERIE4, ${T}.SERIE5) SEPARATOR ', ')
	FROM ${PRI()}.series s WHERE s.FILIAL = ${T}.FILIAL AND s.CODIGO IN (${T}.SERIE1, ${T}.SERIE2, ${T}.SERIE3, ${T}.SERIE4, ${T}.SERIE5) AND s.CODIGO > 0)`;
const QTD_CFOPS = `((${T}.CFOP01 > 0) + (${T}.CFOP02 > 0) + (${T}.CFOP03 > 0) + (${T}.CFOP04 > 0) + (${T}.CFOP05 > 0) + (${T}.CFOP06 > 0) + (${T}.CFOP07 > 0) + (${T}.CFOP08 > 0))`;
const NOTAS = () => `(SELECT COUNT(*) FROM ${PRI()}.cad_nf n WHERE n.TRANSACAO = ${T}.CODIGO AND n.FILIAL = ${T}.FILIAL)`;
const PEDIDOS = () => `(SELECT COUNT(*) FROM ${PRI()}.cad_orca o WHERE o.TRANSACAO = ${T}.CODIGO AND o.FILIAL = ${T}.FILIAL)`;
const VENDEDORES = () => `(SELECT COUNT(*) FROM ${PRI()}.transacoes_vendedor v WHERE v.COD_TRANSACAO = ${T}.CODIGO AND v.EMPRESA = ${T}.FILIAL)`;
const RELACOES_CFOP = () => `(SELECT COUNT(*) FROM ${PRI()}.relacao_cfop_transacao r WHERE r.CODIGO_TRANSACAO = ${T}.CODIGO AND r.FILIAL = ${T}.FILIAL)`;
const casos = (coluna, mapa) => `(CASE ${T}.${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t.replace(/'/g, "''")}'`).join(' ')} ELSE ${T}.${coluna} END)`;

/** Campos do filtro avançado (campos úteis do cadastro, inclusive os que não aparecem na grid). */
function campos() {
	return {
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: `${T}.NOME` },
		natureza: { rotulo: 'Natureza da operação', grupo: 'Identificação', tipo: 'texto', sql: `${T}.NATUREZA` },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.CODIGO` },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: `${T}.FILIAL` },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: `${T}.TIPO` },
		ent_sai: { rotulo: 'Entrada ou saída', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: `${T}.ENT_SAI` },
		cli_for: { rotulo: 'Cliente ou fornecedor', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: `${T}.CLI_FOR` },
		ativa: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: `IF(${T}.ATIVA = 'N', 'N', 'S')` },
		plano_contas: { rotulo: 'Plano de contas', grupo: 'Financeiro', tipo: 'texto', sql: `COALESCE(${nome('plano_financeiro', 'CENTRO_CUSTO')}, '')` },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Financeiro', tipo: 'texto', sql: `COALESCE(${nome('centro_custo', 'DEPART')}, '')` },
		gera_financeiro: { rotulo: 'Gera financeiro', grupo: 'Financeiro', tipo: 'sn', sql: sn('GERA_FINANCEIRO') },
		gera_credito: { rotulo: 'Gera crédito ou débito', grupo: 'Financeiro', tipo: 'lista', valorTexto: true, sql: `COALESCE(${T}.GERA_CREDITO, 'NAO_GERAR')` },
		setor: { rotulo: 'Setor de estoque', grupo: 'Estoque', tipo: 'texto', sql: `COALESCE(${nome('setores', 'SETOR')}, '')` },
		estoque: { rotulo: 'Estoque movimentado', grupo: 'Estoque', tipo: 'lista', valorTexto: true, sql: `${T}.ESTOQUE` },
		produtos: { rotulo: 'Aceita produtos', grupo: 'Uso na nota', tipo: 'sn', sql: sn('PRODUTOS') },
		servicos: { rotulo: 'Aceita serviços', grupo: 'Uso na nota', tipo: 'sn', sql: sn('SERVICOS') },
		series: { rotulo: 'Séries', grupo: 'Uso na nota', tipo: 'texto', sql: `COALESCE(${SERIES()}, '')`, ajuda: 'Nomes das séries (até cinco) que a transação usa.' },
		tributa: { rotulo: 'Calcula tributos', grupo: 'Fiscal', tipo: 'sn', sql: sn('TRIBUT') },
		referenciar: { rotulo: 'Exige nota referenciada', grupo: 'Fiscal', tipo: 'sn', sql: sn('REFERENCIAR') },
		cfops: { rotulo: 'Quantidade de CFOPs', grupo: 'Fiscal', tipo: 'numero', sql: QTD_CFOPS, ajuda: 'Quantas das oito regras de CFOP da transação estão preenchidas.' },
		tipo_pessoa: { rotulo: 'Tipo de pessoa', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: `${T}.TIPO_PESSOA` },
		transf_impostos: { rotulo: 'Transferência de impostos', grupo: 'Fiscal', tipo: 'sn', sql: sn('TRANSF_IMPOSTOS') },
		gerar_bi: { rotulo: 'Entra nos painéis (BI)', grupo: 'Outros', tipo: 'sn', sql: sn('GERAR_BI'), ajuda: 'As notas da transação contam como venda nos painéis e dashboards.' },
		faturar_automatico: { rotulo: 'Faturar automático', grupo: 'Outros', tipo: 'sn', sql: sn('FATURAR_AUTOMATICO') },
		expedicao: { rotulo: 'Expedição', grupo: 'Outros', tipo: 'sn', sql: sn('EXPEDICAO') },
		gerar_cte: { rotulo: 'Gera CT-e', grupo: 'Outros', tipo: 'sn', sql: sn('GERAR_CTE') },
		notas: { rotulo: 'Notas fiscais com a transação', grupo: 'Uso', tipo: 'numero', sql: NOTAS() },
		pedidos: { rotulo: 'Orçamentos e pedidos com a transação', grupo: 'Uso', tipo: 'numero', sql: PEDIDOS() },
		vendedores: { rotulo: 'Colaboradores liberados', grupo: 'Uso', tipo: 'numero', sql: VENDEDORES(), ajuda: 'Quantos colaboradores têm a transação liberada (Liberação de transações).' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo (código + empresa), transacao (nome +
 * natureza), tipo (selo), movimento (entrada/saída de cliente/fornecedor), ativa (selo), contagem ("Nenhum" quando zero).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Empresa / cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Transação', grupo: 'Identificação', tipo: 'transacao', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo', padrao: true, dado: 'tipo', ordem: 'tipo' },
		movimento: { rotulo: 'Movimento', grupo: 'Identificação', tipo: 'movimento', padrao: true, dado: 'ent_sai', ordem: 'ent_sai' },
		ativa: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'ativa', padrao: true, dado: 'ativa', ordem: 'ativa' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		natureza: { rotulo: 'Natureza da operação', grupo: 'Identificação', tipo: 'texto', dado: 'natureza', ordem: 'natureza' },
		plano_contas: { rotulo: 'Plano de contas', grupo: 'Financeiro', tipo: 'texto', sql: nome('plano_financeiro', 'CENTRO_CUSTO') },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Financeiro', tipo: 'texto', sql: nome('centro_custo', 'DEPART') },
		gera_financeiro: { rotulo: 'Gera financeiro', grupo: 'Financeiro', tipo: 'sn', sql: sn('GERA_FINANCEIRO') },
		setor: { rotulo: 'Setor', grupo: 'Estoque', tipo: 'texto', sql: nome('setores', 'SETOR') },
		estoque: { rotulo: 'Estoque', grupo: 'Estoque', tipo: 'texto', sql: casos('ESTOQUE', ESTOQUE) },
		series: { rotulo: 'Séries', grupo: 'Uso na nota', tipo: 'texto', sql: SERIES() },
		produtos: { rotulo: 'Produtos', grupo: 'Uso na nota', tipo: 'sn', sql: sn('PRODUTOS') },
		servicos: { rotulo: 'Serviços', grupo: 'Uso na nota', tipo: 'sn', sql: sn('SERVICOS') },
		tributa: { rotulo: 'Calcula tributos', grupo: 'Fiscal', tipo: 'sn', sql: sn('TRIBUT') },
		cfops: { rotulo: 'CFOPs', grupo: 'Fiscal', tipo: 'contagem', sql: QTD_CFOPS },
		relacoes_cfop: { rotulo: 'Relações de CFOP', grupo: 'Fiscal', tipo: 'contagem', sql: RELACOES_CFOP() },
		gerar_bi: { rotulo: 'BI', grupo: 'Outros', tipo: 'sn', sql: sn('GERAR_BI') },
		faturar_automatico: { rotulo: 'Faturar automático', grupo: 'Outros', tipo: 'sn', sql: sn('FATURAR_AUTOMATICO') },
		notas: { rotulo: 'Notas', grupo: 'Uso', tipo: 'contagem', sql: NOTAS() },
		pedidos: { rotulo: 'Orçamentos/pedidos', grupo: 'Uso', tipo: 'contagem', sql: PEDIDOS() },
		vendedores: { rotulo: 'Colaboradores liberados', grupo: 'Uso', tipo: 'contagem', sql: VENDEDORES() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Vendas que entram nos painéis', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['V'] }, { campo: 'gerar_bi', operador: 'sim' }] } },
	{ nome: 'Sem uso em notas e pedidos', definicao: { op: 'E', itens: [{ campo: 'notas', operador: 'igual', valor: 0 }, { campo: 'pedidos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem colaborador liberado', definicao: { op: 'E', itens: [{ campo: 'vendedores', operador: 'igual', valor: 0 }] } },
	{ nome: 'Geram financeiro', definicao: { op: 'E', itens: [{ campo: 'gera_financeiro', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Empresas liberadas ao usuário, com o nome pelo parâmetro EXIBIR_NOME_FILIAL (como a consulta do desktop). */
async function empresas(req) {
	const coluna = await colunaNomeEmpresa();
	const filtro = await filiais.condicao(req, 'FILIAL');
	return principal.query(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome,
		COALESCE(ATIVO, 'S') ativo FROM ${PRI()}.empresas WHERE 1 = 1${filtro} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
}

/** { filial: nome } das empresas informadas, pelo parâmetro EXIBIR_NOME_FILIAL. */
async function nomesEmpresas(codigos) {
	const lista = [...new Set(codigos.map(Number).filter(Boolean))];
	if (!lista.length) return {};
	const coluna = await colunaNomeEmpresa();
	const linhas = await principal.query(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome
		FROM ${PRI()}.empresas WHERE FILIAL IN (:lista)`, { replacements: { lista }, type: QueryTypes.SELECT });
	return Object.fromEntries(linhas.map((l) => [Number(l.codigo), l.nome]));
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /transacoes/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = (await empresas(req)).map((e) => ({ valor: Number(e.codigo), texto: `${e.codigo} - ${e.nome}${e.ativo === 'N' ? ' (inativa)' : ''}` }));
		const opcoes = {
			filial: lista, tipo: doMapa(TIPOS), ent_sai: doMapa(ENT_SAI), cli_for: doMapa(CLI_FOR), estoque: doMapa(ESTOQUE),
			gera_credito: doMapa(GERA_CREDITO), tipo_pessoa: doMapa(TIPO_PESSOA),
		};
		const campos_ = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: campos_, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de transações:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, empresas, nomesEmpresas, ATALHOS, TIPOS, ENT_SAI, CLI_FOR, ESTOQUE };
