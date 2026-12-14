const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da Conciliação bancária (controllers/financeiro/conciliacao_bancaria.js):
 *   aba Extrato     linhas do extrato (cad_extratobanco_linhas, apelido "l") — tela "conciliacao_extrato"
 *   aba Lançamentos lançamentos de conta (mv_conta, apelido "MC") — tela "conciliacao_lancamentos"
 *   aba Saldos      só colunas (dias calculados, sem filtro avançado) — tela "conciliacao_saldos"
 * As expressões usam os apelidos das consultas de services/financeiro/conciliacao/listagem.js. Mantenha CAMPOS e
 * COLUNAS alinhados ao incluir campos.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');

const SITUACAO_LINHA = "CASE WHEN IFNULL(l.CONCILIADO, 'N') = 'S' THEN 'C' WHEN IFNULL(l.IGNORADA, 'N') = 'S' THEN 'I' ELSE 'P' END";
const ACOES = { L: 'Lançamento já existente', J: 'Já conciliado no MaestriaTech', T: 'Baixa de título', N: 'Título novo', D: 'Lançamento direto (regra)', P: 'Conta a pagar da regra', X: 'Transferência' };

function camposExtrato() {
	return {
		data: { rotulo: 'Data', grupo: 'Banco', tipo: 'data', sql: 'l.DATA' },
		valor: { rotulo: 'Valor', grupo: 'Banco', tipo: 'numero', sql: 'ABS(l.VALOR)' },
		tipo: { rotulo: 'Entrada/saída', grupo: 'Banco', tipo: 'lista', valorTexto: true, sql: 'l.TIPO', opcoes: { C: 'Entrada', D: 'Saída' } },
		descricao: { rotulo: 'Histórico do banco', grupo: 'Banco', tipo: 'texto', sql: 'CONVERT(l.DESCRICAO USING utf8)' },
		documento: { rotulo: 'Documento do banco', grupo: 'Banco', tipo: 'texto', sql: 'l.NUMERO_DOCUMENTO' },
		cnpj_cpf: { rotulo: 'CPF/CNPJ (Pix)', grupo: 'Banco', tipo: 'texto', normalizar: 'documento', sql: "REPLACE(REPLACE(REPLACE(IFNULL(l.CNPJ_CPF, ''), '.', ''), '-', ''), '/', '')" },
		origem: { rotulo: 'Origem do extrato', grupo: 'Banco', tipo: 'lista', valorTexto: true, sql: "IFNULL(l.ORIGEM_EXTRATO, 'O')", opcoes: { O: 'Arquivo OFX', F: 'Open Finance' } },
		situacao: { rotulo: 'Situação', grupo: 'Conciliação', tipo: 'lista', valorTexto: true, sql: SITUACAO_LINHA, opcoes: { P: 'Pendente', C: 'Conciliada', I: 'Ignorada' } },
		sugestao_tipo: { rotulo: 'Sugestão', grupo: 'Conciliação', tipo: 'lista', valorTexto: true, sql: "IFNULL(l.SUGESTAO_TIPO, '-')", opcoes: { L: 'Lançamento da conta', T: 'Título em aberto', R: 'Regra de texto', '-': 'Sem par' } },
		sugestao_nivel: { rotulo: 'Confiança da sugestão', grupo: 'Conciliação', tipo: 'lista', valorTexto: true, sql: "IFNULL(l.SUGESTAO_NIVEL, '-')", opcoes: { S: 'Sugerida', V: 'Revisar', '-': 'Sem sugestão' } },
		diferenca: { rotulo: 'Diferença para a sugestão', grupo: 'Conciliação', tipo: 'numero', sql: 'IFNULL(l.SUGESTAO_DIFERENCA, 0)' },
		acao: { rotulo: 'Como foi conciliada', grupo: 'Conciliação', tipo: 'lista', valorTexto: true, sql: "IFNULL(l.CONCILIACAO_ACAO, '-')", opcoes: { ...ACOES, '-': 'Desktop ou não conciliada' } },
		conciliada_em: { rotulo: 'Conciliada em', grupo: 'Conciliação', tipo: 'data', sql: 'DATE(l.CONCILIACAO_EM)' },
		motivo_ignorada: { rotulo: 'Motivo de ignorar', grupo: 'Conciliação', tipo: 'texto', sql: 'l.IGNORADA_MOTIVO' },
	};
}

function colunasExtrato() {
	return {
		data: { rotulo: 'Data', grupo: 'Banco', tipo: 'data', fixa: true, padrao: true, dado: 'data', ordem: 'data' },
		descricao: { rotulo: 'Histórico do banco', grupo: 'Banco', tipo: 'extrato_descricao', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		valor: { rotulo: 'Valor', grupo: 'Banco', tipo: 'extrato_valor', padrao: true, dado: 'valor', ordem: 'valor' },
		sugestao: { rotulo: 'Sugestão / vínculo', grupo: 'Conciliação', tipo: 'sugestao', padrao: true, dado: 'sugestao', ordem: false },
		documento: { rotulo: 'Documento do banco', grupo: 'Banco', tipo: 'texto', dado: 'documento', ordem: 'documento' },
		cnpj_cpf: { rotulo: 'CPF/CNPJ (Pix)', grupo: 'Banco', tipo: 'texto', dado: 'cnpj_cpf', ordem: false },
		origem: { rotulo: 'Origem', grupo: 'Banco', tipo: 'origem_extrato', dado: 'origem', ordem: false },
		acao: { rotulo: 'Como foi conciliada', grupo: 'Conciliação', tipo: 'acao_conciliacao', dado: 'acao', ordem: false },
		conciliada_em: { rotulo: 'Conciliada em', grupo: 'Conciliação', tipo: 'texto', dado: 'conciliada_em', ordem: false },
		motivo_ignorada: { rotulo: 'Motivo de ignorar', grupo: 'Conciliação', tipo: 'texto', dado: 'ignorada_motivo', ordem: false },
	};
}

// ---------- Lançamentos ----------
const PR = () => `(SELECT x.PAGAR_RECEB FROM ${FIN()}.contas_mvtos x WHERE x.MVTO_CONTA = MC.CODIGO ORDER BY x.CODIGO LIMIT 1)`;
const TIT = () => `(SELECT x.CT_PAGAR_RECEB FROM ${FIN()}.contas_mvtos x WHERE x.MVTO_CONTA = MC.CODIGO ORDER BY x.CODIGO LIMIT 1)`;
const DOCUMENTO = () => `(CASE ${PR()} WHEN 'R' THEN (SELECT TRIM(r.DOCUMENTO) FROM ${FIN()}.ct_receb r WHERE r.CODIGO = ${TIT()}) WHEN 'P' THEN (SELECT TRIM(p.DOCUMENTO) FROM ${FIN()}.ct_pagar p WHERE p.CODIGO = ${TIT()}) ELSE '' END)`;
const PESSOA = () => `(CASE ${PR()} WHEN 'R' THEN (SELECT c.NOME FROM ${FIN()}.ct_receb r JOIN ${PUB()}.cad_clie c ON c.CODIGO = r.CLIENTE WHERE r.CODIGO = ${TIT()})
	WHEN 'P' THEN (SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL) FROM ${FIN()}.ct_pagar p JOIN ${PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR WHERE p.CODIGO = ${TIT()}) ELSE '' END)`;
const CONCILIADO = "(MC.CONCILIADO = 'S' AND MC.DATA_CONCILIACAO > '1900-01-01')";

function camposLancamentos() {
	return {
		codigo: { rotulo: 'Código do lançamento', grupo: 'Lançamento', tipo: 'numero', sql: 'MC.CODIGO' },
		data_mvto: { rotulo: 'Data do lançamento', grupo: 'Lançamento', tipo: 'data', sql: 'MC.DATA_MVTO' },
		valor: { rotulo: 'Valor', grupo: 'Lançamento', tipo: 'numero', sql: 'MC.VALOR' },
		tipo: { rotulo: 'Entrada/saída', grupo: 'Lançamento', tipo: 'lista', valorTexto: true, sql: 'MC.CREDITO_DEBITO', opcoes: { C: 'Entrada', D: 'Saída' } },
		historico: { rotulo: 'Histórico', grupo: 'Lançamento', tipo: 'texto', sql: 'CONVERT(MC.HISTORICO USING utf8)' },
		plano: { rotulo: 'Plano financeiro (código)', grupo: 'Classificação', tipo: 'numero', sql: 'MC.CENTRO_CUSTO' },
		plano_nome: { rotulo: 'Plano financeiro (nome)', grupo: 'Classificação', tipo: 'texto', sql: `(SELECT pf.NOME FROM ${PRI()}.plano_financeiro pf WHERE pf.CODIGO = MC.CENTRO_CUSTO)` },
		centro: { rotulo: 'Centro de custo (código)', grupo: 'Classificação', tipo: 'numero', sql: 'IFNULL(MC.LIG_ID_CENTROCUSTO, 0)' },
		origem: { rotulo: 'Origem', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: `IFNULL(${PR()}, 'D')`, opcoes: { R: 'Recebimento', P: 'Pagamento', D: 'Lançamento direto' } },
		documento: { rotulo: 'Documento do título', grupo: 'Título', tipo: 'texto', sql: DOCUMENTO() },
		pessoa: { rotulo: 'Cliente/fornecedor', grupo: 'Título', tipo: 'texto', sql: PESSOA() },
		conciliado: { rotulo: 'Conciliado', grupo: 'Conciliação', tipo: 'sn', sql: `IF(${CONCILIADO}, 'S', 'N')` },
		data_conciliacao: { rotulo: 'Data da conciliação', grupo: 'Conciliação', tipo: 'data', sql: `IF(${CONCILIADO}, MC.DATA_CONCILIACAO, NULL)` },
		no_extrato: {
			rotulo: 'Está no extrato importado', grupo: 'Conciliação', tipo: 'sn',
			sql: `IF(EXISTS(SELECT 1 FROM ${PUB()}.cad_extratobanco_linhas el WHERE el.MV_CONTA_ID = CAST(MC.CODIGO AS CHAR)), 'S', 'N')`,
		},
	};
}

function colunasLancamentos() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Lançamento', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		data_mvto: { rotulo: 'Data', grupo: 'Lançamento', tipo: 'data', padrao: true, dado: 'data_mvto', ordem: 'data_mvto' },
		historico: { rotulo: 'Histórico', grupo: 'Lançamento', tipo: 'lanc_historico', fixa: true, padrao: true, dado: 'historico', ordem: 'historico' },
		documento: { rotulo: 'Documento', grupo: 'Título', tipo: 'texto', padrao: true, dado: 'documento', ordem: false },
		plano: { rotulo: 'Plano financeiro', grupo: 'Classificação', tipo: 'texto', dado: 'plano_nome', ordem: false },
		centro: { rotulo: 'Centro de custo', grupo: 'Classificação', tipo: 'texto', dado: 'centro_nome', ordem: false },
		origem: { rotulo: 'Origem', grupo: 'Classificação', tipo: 'lanc_origem', dado: 'origem', ordem: false },
		entrada: { rotulo: 'Entrada', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'entrada', ordem: 'valor' },
		saida: { rotulo: 'Saída', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'saida', ordem: 'valor' },
		// saldo acumulado da conta (saldo inicial + conciliados até a linha): só com a situação "Conciliados"
		saldo: { rotulo: 'Saldo', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'saldo', ordem: false },
		conciliacao: { rotulo: 'Conciliação', grupo: 'Conciliação', tipo: 'lanc_conciliacao', padrao: true, dado: 'data_conciliacao', ordem: 'data_conciliacao' },
	};
}

// ---------- Saldos (dia a dia; sem filtro avançado: decisão 11, exceção aprovada) ----------
function colunasSaldos() {
	return {
		data: { rotulo: 'Data', grupo: 'Dia', tipo: 'data', fixa: true, padrao: true, dado: 'data', ordem: false },
		banco_entradas: { rotulo: 'Entradas do banco', grupo: 'Banco', tipo: 'moeda', padrao: true, dado: 'banco_entradas', ordem: false },
		banco_saidas: { rotulo: 'Saídas do banco', grupo: 'Banco', tipo: 'moeda', padrao: true, dado: 'banco_saidas', ordem: false },
		banco_saldo: { rotulo: 'Saldo do banco', grupo: 'Banco', tipo: 'saldo_banco', fixa: true, padrao: true, dado: 'banco_saldo', ordem: false },
		conc_entradas: { rotulo: 'Entradas conciliadas', grupo: 'Sistema', tipo: 'moeda', dado: 'conc_entradas', ordem: false },
		conc_saidas: { rotulo: 'Saídas conciliadas', grupo: 'Sistema', tipo: 'moeda', dado: 'conc_saidas', ordem: false },
		conc_saldo: { rotulo: 'Saldo conciliado', grupo: 'Sistema', tipo: 'moeda', padrao: true, dado: 'conc_saldo', ordem: false },
		diferenca: { rotulo: 'Diferença', grupo: 'Comparação', tipo: 'diferenca', fixa: true, padrao: true, dado: 'diferenca', ordem: false },
		mudanca: { rotulo: 'Mudança no dia', grupo: 'Comparação', tipo: 'diferenca', padrao: true, dado: 'mudanca', ordem: false },
		lanc_saldo: { rotulo: 'Lançado no sistema', grupo: 'Sistema', tipo: 'moeda', dado: 'lanc_saldo', ordem: false },
		a_conciliar: { rotulo: 'A conciliar', grupo: 'Sistema', tipo: 'moeda', dado: 'a_conciliar', ordem: false },
		pendencias: { rotulo: 'Pendências', grupo: 'Comparação', tipo: 'pendencias', padrao: true, dado: 'pendencias', ordem: false },
	};
}

const ATALHOS_EXTRATO = [
	{ nome: 'Pix (com CPF/CNPJ)', definicao: { op: 'E', itens: [{ campo: 'cnpj_cpf', operador: 'preenchido' }] } },
	{ nome: 'Sugestões para revisar', definicao: { op: 'E', itens: [{ campo: 'sugestao_nivel', operador: 'em', valor: ['V'], rotulos: { V: 'Revisar' } }] } },
	{ nome: 'Conciliadas por regra de texto', definicao: { op: 'E', itens: [{ campo: 'acao', operador: 'em', valor: ['D', 'P'], rotulos: { D: ACOES.D, P: ACOES.P } }] } },
];
const ATALHOS_LANCAMENTOS = [
	{ nome: 'Lançamentos diretos', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['D'], rotulos: { D: 'Lançamento direto' } }] } },
	{ nome: 'Fora do extrato importado', definicao: { op: 'E', itens: [{ campo: 'no_extrato', operador: 'nao' }] } },
];

async function permitido() { return () => true; }

function comOpcoes(campos) {
	return (c) => {
		const def = campos[c.campo];
		return def && def.opcoes ? { ...c, opcoes: Object.entries(def.opcoes).map(([valor, texto]) => ({ valor, texto })) } : c;
	};
}

async function catalogoExtrato(req, res) {
	const campos = camposExtrato();
	res.json({ campos: catalogoPublico(campos, await permitido(req)).map(comOpcoes(campos)), atalhos: ATALHOS_EXTRATO });
}
async function catalogoLancamentos(req, res) {
	const campos = camposLancamentos();
	res.json({ campos: catalogoPublico(campos, await permitido(req)).map(comOpcoes(campos)), atalhos: ATALHOS_LANCAMENTOS });
}

module.exports = {
	camposExtrato, colunasExtrato, camposLancamentos, colunasLancamentos, colunasSaldos, permitido, catalogoExtrato, catalogoLancamentos,
	SITUACAO_LINHA, ACOES, PR, TIT, DOCUMENTO, PESSOA, CONCILIADO,
};
