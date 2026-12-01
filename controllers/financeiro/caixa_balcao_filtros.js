const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const caixa = require('../../services/financeiro/caixa_balcao');
const contasAcesso = require('../../services/financeiro/contas_acesso');

/*
 * Filtro avançado e colunas da grid de Financeiro > Resumo de caixa/balcão (controllers/financeiro/caixa_balcao.js).
 * A listagem usa mov_caixa (apelido MC), a conta do caixa ct_mvto (C), o operador cad_vend (V) e o lançamento do
 * encerramento mv_conta (MT). Os saldos por espécie das colunas são calculados na hora pela listagem (não ordenam);
 * no filtro avançado valem os saldos gravados (fechamento ou última alteração da sessão). Mantenha CAMPOS e COLUNAS
 * alinhados ao incluir campos.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });

const AJUDA_SALDO = 'Saldo gravado na sessão (no fechamento e a cada lançamento que muda depois). A coluna da grid mostra o saldo calculado na hora.';

/** Campos do filtro avançado. */
function campos() {
	const saldos = Object.fromEntries(Object.entries(caixa.ESPECIES).map(([k, e]) => [`saldo_${k}`, {
		rotulo: `Saldo: ${e.rotulo.toLowerCase()}`, grupo: 'Saldos', tipo: 'numero', unidade: 'R$', sql: `MC.${e.coluna}`, ajuda: AJUDA_SALDO,
	}]));
	// Dinheiro da sessão encerrada: o gravado (de antes da transferência, como o desktop) menos o transferido no encerramento
	saldos.saldo_dinheiro.sql = "(MC.SALDO_DINHEIRO - IF(MC.STATUS = 'E' AND MT.CODIGO IS NOT NULL, IF(MT.CREDITO_DEBITO = 'D', -MT.VALOR, MT.VALOR), 0))";
	saldos.saldo_dinheiro.ajuda = `${AJUDA_SALDO} No caixa encerrado, já descontado do valor transferido no encerramento.`;
	return {
		codigo: { rotulo: 'Código da sessão', grupo: 'Identificação', tipo: 'numero', sql: 'MC.CODIGO' },
		caixa: { rotulo: 'Caixa', grupo: 'Identificação', tipo: 'lista', sql: 'MC.COD_CX' },
		caixa_nome: { rotulo: 'Nome do caixa', grupo: 'Identificação', tipo: 'texto', sql: 'C.NOME' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'C.FILIAL' },
		operador: { rotulo: 'Operador', grupo: 'Identificação', tipo: 'lista', sql: 'MC.COD_VEND' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'MC.STATUS' },
		data_abertura: { rotulo: 'Abertura', grupo: 'Datas', tipo: 'data', sql: 'MC.DT_ABERTURA' },
		data_fechamento: { rotulo: 'Fechamento', grupo: 'Datas', tipo: 'data', sql: 'MC.DT_FECHAMENTO' },
		data_encerramento: { rotulo: 'Encerramento', grupo: 'Datas', tipo: 'data', sql: 'MC.DT_ENCERRAMENTO' },
		conta_encerramento: { rotulo: 'Conta do encerramento', grupo: 'Encerramento', tipo: 'lista', sql: 'MT.CONTA', semValor: '(MT.CODIGO IS NULL)' },
		valor_encerramento: { rotulo: 'Valor transferido no encerramento', grupo: 'Encerramento', tipo: 'numero', unidade: 'R$', sql: 'IFNULL(MT.VALOR, 0)' },
		historico_encerramento: { rotulo: 'Histórico do encerramento', grupo: 'Encerramento', tipo: 'texto', sql: 'CONVERT(MT.HISTORICO USING utf8)' },
		...saldos,
		get tem_recebimentos() { return { rotulo: 'Tem recebimentos', grupo: 'Movimento', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${FIN()}.ct_receb r WHERE r.COD_CAIXA = MC.CODIGO), 'S', 'N')` }; },
		get tem_pagamentos() { return { rotulo: 'Tem pagamentos', grupo: 'Movimento', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${FIN()}.ct_pagar p WHERE p.COD_CAIXA = MC.CODIGO), 'S', 'N')` }; },
		get tem_faturamentos() { return { rotulo: 'Tem faturamentos', grupo: 'Movimento', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${PRI()}.cad_nf n WHERE n.COD_CAIXA = MC.CODIGO), 'S', 'N')` }; },
		get tem_transferencias() { return { rotulo: 'Tem transferências', grupo: 'Movimento', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${FIN()}.mv_caixa t WHERE t.COD_MOVCAIXA = MC.CODIGO AND t.TIPO_RECEBIMENTO = 'T' AND NOT EXISTS (SELECT 1 FROM ${FIN()}.caixas_mvtos x WHERE x.MVTO_CAIXA = t.CODIGO)), 'S', 'N')` }; },
		get lancamentos() { return { rotulo: 'Quantidade de lançamentos', grupo: 'Movimento', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${FIN()}.mv_caixa l WHERE l.COD_MOVCAIXA = MC.CODIGO)` }; },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): sessao (código + caixa), operador, situacao (selo),
 * data_hora. Os saldos vêm calculados em `saldos` de cada linha (dado: saldo_<espécie>), sem ordenação.
 */
function colunas() {
	const saldos = Object.fromEntries(Object.entries(caixa.ESPECIES).map(([k, e]) => [k, {
		rotulo: e.rotulo, grupo: 'Saldos', tipo: 'moeda', padrao: ['dinheiro', 'cartao', 'pix'].includes(k), dado: `saldo_${k}`, ordem: false,
	}]));
	return {
		sessao: { rotulo: 'Caixa', grupo: 'Identificação', tipo: 'sessao', fixa: true, padrao: true, dado: 'caixa_nome', ordem: 'caixa' },
		operador: { rotulo: 'Operador', grupo: 'Identificação', tipo: 'operador', padrao: true, dado: 'operador_nome', ordem: 'operador' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		data_abertura: { rotulo: 'Abertura', grupo: 'Datas', tipo: 'data_hora', padrao: true, dado: 'data_abertura', ordem: 'data_abertura' },
		data_fechamento: { rotulo: 'Fechamento', grupo: 'Datas', tipo: 'data_hora', padrao: true, dado: 'data_fechamento', ordem: 'data_fechamento' },
		...saldos,
		total: { rotulo: 'Total do caixa', grupo: 'Saldos', tipo: 'moeda', padrao: true, dado: 'saldo_total', ordem: false },
		transferencias: { rotulo: 'Transferências (líquido)', grupo: 'Movimento', tipo: 'moeda', dado: 'transferencias', ordem: false },
		data_encerramento: { rotulo: 'Encerramento', grupo: 'Datas', tipo: 'data_hora', dado: 'data_encerramento', ordem: 'data_encerramento' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'empresa', ordem: 'empresa' },
		codigo: { rotulo: 'Código da sessão', grupo: 'Identificação', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		get conta_encerramento() { return { rotulo: 'Conta do encerramento', grupo: 'Encerramento', tipo: 'texto', sql: `(SELECT TRIM(ct.NOME) FROM ${FIN()}.ct_mvto ct WHERE ct.CODIGO = MT.CONTA)` }; },
		valor_encerramento: { rotulo: 'Transferido no encerramento', grupo: 'Encerramento', tipo: 'moeda', sql: 'NULLIF(IFNULL(MT.VALOR, 0), 0)' },
		historico_encerramento: { rotulo: 'Histórico do encerramento', grupo: 'Encerramento', tipo: 'texto', sql: "NULLIF(TRIM(CONVERT(MT.HISTORICO USING utf8)), '')" },
		get lancamentos() { return { rotulo: 'Lançamentos', grupo: 'Movimento', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${FIN()}.mv_caixa l WHERE l.COD_MOVCAIXA = MC.CODIGO)` }; },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Fechados com dinheiro a encerrar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['F'] }, { campo: 'saldo_dinheiro', operador: 'maior', valor: 0 }] } },
	{ nome: 'Abertos há mais de 1 dia', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'data_abertura', operador: 'mais_de_dias', valor: 1 }] } },
	{ nome: 'Encerrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }, { campo: 'data_encerramento', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Com transferências', definicao: { op: 'E', itens: [{ campo: 'tem_transferencias', operador: 'sim' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /caixa_balcao/filtros — campos, operadores, opções das listas, filtros prontos e o catálogo de colunas. */
async function catalogo(req, res) {
	try {
		// Caixas e contas oferecidos: só os liberados ao usuário (Contas do colaborador) nas empresas liberadas
		const condFilial = await contasAcesso.condicaoCompleta(req, 'C');
		const condEmpresa = await filiais.condicao(req, 'FILIAL');
		const [empresas, caixas, contas, operadores] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${PRI()}.empresas WHERE 1 = 1 ${condEmpresa} ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT C.CODIGO valor, CONCAT(C.CODIGO, ' - ', TRIM(C.NOME)) texto FROM ${FIN()}.ct_mvto C WHERE C.TIPO_CONTA = 'C' ${condFilial} ORDER BY C.NOME`).catch(() => []),
			consultar(`SELECT C.CODIGO valor, CONCAT(C.CODIGO, ' - ', TRIM(C.NOME)) texto FROM ${FIN()}.ct_mvto C WHERE C.TIPO_CONTA <> 'C' ${condFilial} ORDER BY C.NOME`).catch(() => []),
			consultar(`SELECT DISTINCT V.CODIGO valor, CONCAT(V.CODIGO, ' - ', COALESCE(NULLIF(TRIM(V.NOME), ''), TRIM(V.APELIDO))) texto
				FROM ${PUB()}.cad_vend V WHERE EXISTS (SELECT 1 FROM ${FIN()}.mov_caixa M WHERE M.COD_VEND = V.CODIGO) ORDER BY texto`).catch(() => []),
		]);
		const opcoes = {
			filial: empresas, caixa: caixas, conta_encerramento: contas, operador: operadores,
			situacao: Object.entries(caixa.SITUACOES).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do resumo de caixa:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
