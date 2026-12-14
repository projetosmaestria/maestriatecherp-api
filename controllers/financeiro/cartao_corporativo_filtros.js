const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado (CAMPOS) e colunas da grid (COLUNAS) das três listagens de Financeiro > Cartões corporativos:
 *   cartoes()  Cartões   — financeiro.cartao_corporativo "cc", emissor (publico.cad_forn) "em", empresa (principal.empresas) "emp"
 *   compras()  Compras   — financeiro.cartao_compra "x" + cartão "cc", loja "lo", portador "po"/"pv" (cad_vend)
 *   faturas()  Faturas   — financeiro.cartao_fatura "f" + cartão "cc", título da fatura "tp" (ct_pagar)
 * Mantenha CAMPOS e COLUNAS alinhados (mesmos campos úteis do cadastro, mesmas permissões). Todos os campos valem para
 * quem consulta a tela (1035.01); a restrição por portador (sem 1035.10) é aplicada na listagem de compras.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const SN = [{ valor: 'S', texto: 'Sim' }, { valor: 'N', texto: 'Não' }];
const NOME_FORN = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_FANTASIA), ''), TRIM(${a}.RAZAO_SOCIAL))`;
const NOME_PLANO = (col) => `(SELECT TRIM(SUBSTRING_INDEX(pf.NOME, '\\r', 1)) FROM ${PRI()}.plano_financeiro pf WHERE pf.CODIGO = ${col})`;
const NOME_CENTRO = (col) => `(SELECT TRIM(ccu.NOME) FROM ${PRI()}.centro_custo ccu WHERE ccu.CODIGO = ${col})`;

// ---------- Cartões ----------

/** Usado do limite (mesma regra de services/financeiro/cartao_corporativo/comum.js). */
const USADO = () => `(IFNULL((SELECT SUM(i.VALOR) FROM ${FIN()}.cartao_fatura_item i JOIN ${FIN()}.cartao_fatura fa ON fa.ID = i.FATURA_ID
		LEFT JOIN ${FIN()}.ct_pagar p ON p.CODIGO = i.TITULO_ID WHERE fa.CARTAO_ID = cc.ID AND fa.SITUACAO = 'A' AND IFNULL(p.VALOR_PAGO, 0) = 0), 0)
	+ IFNULL((SELECT SUM(p.VALOR) FROM ${FIN()}.cartao_fatura fa JOIN ${FIN()}.ct_pagar p ON p.CODIGO = fa.TITULO_ID
		WHERE fa.CARTAO_ID = cc.ID AND fa.SITUACAO = 'F' AND IFNULL(p.VALOR_PAGO, 0) = 0), 0))`;
const PORTADORES = () => `(SELECT COUNT(*) FROM ${FIN()}.cartao_portador po WHERE po.CARTAO_ID = cc.ID AND po.ATIVO = 'S')`;
const FATURA_ABERTA = () => `(SELECT IFNULL(SUM(i.VALOR), 0) FROM ${FIN()}.cartao_fatura_item i JOIN ${FIN()}.cartao_fatura fa ON fa.ID = i.FATURA_ID
	WHERE fa.CARTAO_ID = cc.ID AND fa.SITUACAO = 'A' AND fa.COMPETENCIA = (SELECT MIN(fb.COMPETENCIA) FROM ${FIN()}.cartao_fatura fb WHERE fb.CARTAO_ID = cc.ID AND fb.SITUACAO = 'A'))`;
const EMPRESA = () => `(SELECT COALESCE(NULLIF(TRIM(emp.NOME_FANTASIA), ''), TRIM(emp.RAZAO_SOCIAL)) FROM ${PRI()}.empresas emp WHERE emp.FILIAL = cc.FILIAL)`;

function camposCartoes() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Cartão', tipo: 'numero', sql: 'cc.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Cartão', tipo: 'texto', sql: 'cc.DESCRICAO' },
		final: { rotulo: 'Final do cartão', grupo: 'Cartão', tipo: 'texto', sql: 'cc.FINAL' },
		bandeira: { rotulo: 'Bandeira', grupo: 'Cartão', tipo: 'texto', sql: 'cc.BANDEIRA' },
		empresa: { rotulo: 'Empresa', grupo: 'Cartão', tipo: 'lista', sql: 'cc.FILIAL' },
		emissor: { rotulo: 'Emissor', grupo: 'Cartão', tipo: 'lista', sql: 'cc.EMISSOR_ID', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar emissor' } },
		emissor_nome: { rotulo: 'Nome do emissor', grupo: 'Cartão', tipo: 'texto', sql: NOME_FORN('em') },
		limite: { rotulo: 'Limite', grupo: 'Limite', tipo: 'numero', unidade: 'R$', sql: 'cc.LIMITE' },
		usado: { rotulo: 'Limite usado', grupo: 'Limite', tipo: 'numero', unidade: 'R$', sql: USADO(), ajuda: 'Compras e parcelas não pagas das faturas abertas + faturas fechadas não pagas.' },
		disponivel: { rotulo: 'Limite disponível', grupo: 'Limite', tipo: 'numero', unidade: 'R$', sql: `(cc.LIMITE - ${USADO()})` },
		dia_fechamento: { rotulo: 'Dia de fechamento', grupo: 'Fatura', tipo: 'numero', sql: 'cc.DIA_FECHAMENTO' },
		dia_vencimento: { rotulo: 'Dia de vencimento', grupo: 'Fatura', tipo: 'numero', sql: 'cc.DIA_VENCIMENTO' },
		fatura_aberta: { rotulo: 'Total da fatura aberta', grupo: 'Fatura', tipo: 'numero', unidade: 'R$', sql: FATURA_ABERTA() },
		conta: { rotulo: 'Conta de pagamento', grupo: 'Pagamento', tipo: 'lista', sql: 'cc.CONTA_ID' },
		tipo_pagamento: { rotulo: 'Tipo de pagamento ligado', grupo: 'Pagamento', tipo: 'lista', sql: 'cc.TIPO_PAGAMENTO_ID' },
		portadores: { rotulo: 'Portadores ativos', grupo: 'Portadores', tipo: 'numero', sql: PORTADORES() },
		portador_nomes: { rotulo: 'Nome de um portador', grupo: 'Portadores', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) SEPARATOR ' | ') FROM ${FIN()}.cartao_portador po JOIN ${PUB()}.cad_vend v ON v.CODIGO = po.COLABORADOR_ID WHERE po.CARTAO_ID = cc.ID)` },
		comprovante_obrigatorio: { rotulo: 'Comprovante obrigatório', grupo: 'Regras', tipo: 'sn', sql: 'cc.COMPROVANTE_OBRIGATORIO' },
		bloqueia_limite: { rotulo: 'Bloqueia compra acima do limite', grupo: 'Regras', tipo: 'sn', sql: "IF(cc.LIMITE_ACAO = 'B', 'S', 'N')" },
		aprovacao_fatura: { rotulo: 'Aprovação por alçada pela fatura', grupo: 'Regras', tipo: 'sn', sql: "IF(cc.APROVACAO_ALCADA = 'F', 'S', 'N')", ajuda: 'Sim: as compras ficam fora da alçada e só a fatura fechada é aprovada. Não: aprovação a cada título (compra).' },
		data_inicio: { rotulo: 'Início do controle', grupo: 'Regras', tipo: 'data', sql: 'cc.DATA_INICIO' },
		ativo: { rotulo: 'Ativo', grupo: 'Cartão', tipo: 'sn', sql: 'cc.ATIVO' },
	};
}

function colunasCartoes() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Cartão', tipo: 'numero', dado: 'id', ordem: 'codigo' },
		descricao: { rotulo: 'Cartão', grupo: 'Cartão', tipo: 'cartao', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		empresa: { rotulo: 'Empresa', grupo: 'Cartão', tipo: 'texto', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		emissor: { rotulo: 'Emissor', grupo: 'Cartão', tipo: 'texto', padrao: true, dado: 'emissor_nome', ordem: 'emissor' },
		limite: { rotulo: 'Limite', grupo: 'Limite', tipo: 'moeda', padrao: true, dado: 'limite', ordem: 'limite' },
		usado: { rotulo: 'Usado', grupo: 'Limite', tipo: 'moeda', padrao: true, dado: 'usado', ordem: 'usado' },
		disponivel: { rotulo: 'Disponível', grupo: 'Limite', tipo: 'disponivel', padrao: true, dado: 'disponivel', ordem: 'disponivel' },
		ciclo: { rotulo: 'Fecha / vence', grupo: 'Fatura', tipo: 'ciclo', padrao: true, dado: 'dia_fechamento' },
		fatura_aberta: { rotulo: 'Fatura aberta', grupo: 'Fatura', tipo: 'moeda', padrao: true, dado: 'fatura_aberta', ordem: 'fatura_aberta' },
		portadores: { rotulo: 'Portadores', grupo: 'Portadores', tipo: 'numero', padrao: true, dado: 'portadores', ordem: 'portadores' },
		situacao: { rotulo: 'Situação', grupo: 'Cartão', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		bandeira: { rotulo: 'Bandeira', grupo: 'Cartão', tipo: 'texto', dado: 'bandeira', ordem: 'bandeira' },
		conta: { rotulo: 'Conta de pagamento', grupo: 'Pagamento', tipo: 'texto', sql: `(SELECT TRIM(m.NOME) FROM ${FIN()}.ct_mvto m WHERE m.CODIGO = cc.CONTA_ID)` },
		tipo_pagamento: { rotulo: 'Tipo de pagamento ligado', grupo: 'Pagamento', tipo: 'texto', sql: `(SELECT TRIM(tr.NOME) FROM ${FIN()}.tip_rece tr WHERE tr.CODIGO = cc.TIPO_PAGAMENTO_ID)` },
		comprovante_obrigatorio: { rotulo: 'Comprovante obrigatório', grupo: 'Regras', tipo: 'sn', sql: 'cc.COMPROVANTE_OBRIGATORIO' },
		bloqueia_limite: { rotulo: 'Bloqueia acima do limite', grupo: 'Regras', tipo: 'sn', sql: "IF(cc.LIMITE_ACAO = 'B', 'S', 'N')" },
		aprovacao_fatura: { rotulo: 'Aprovação pela fatura', grupo: 'Regras', tipo: 'sn', sql: "IF(cc.APROVACAO_ALCADA = 'F', 'S', 'N')" },
		data_inicio: { rotulo: 'Início do controle', grupo: 'Regras', tipo: 'data', sql: "DATE_FORMAT(cc.DATA_INICIO, '%Y-%m-%d')" },
	};
}

const ATALHOS_CARTOES = [
	{ nome: 'Limite estourado', definicao: { op: 'E', itens: [{ campo: 'disponivel', operador: 'menor', valor: 0 }] } },
	{ nome: 'Comprovante obrigatório', definicao: { op: 'E', itens: [{ campo: 'comprovante_obrigatorio', operador: 'sim' }] } },
	{ nome: 'Inativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
];

// ---------- Compras ----------

const SITUACAO_COMPRA = () => `(SELECT CASE WHEN SUM(fa.SITUACAO = 'A') = COUNT(*) THEN 'aberta' WHEN SUM(IFNULL(tf.VALOR_PAGO, 0) > 0) = COUNT(*) THEN 'paga' ELSE 'fechada' END
	FROM ${FIN()}.cartao_fatura_item i JOIN ${FIN()}.cartao_fatura fa ON fa.ID = i.FATURA_ID LEFT JOIN ${FIN()}.ct_pagar tf ON tf.CODIGO = fa.TITULO_ID
	WHERE i.COMPRA_ID = x.ID AND i.TIPO IN ('compra', 'parcela'))`;
const PRIMEIRA_FATURA = () => `(SELECT MIN(fa.COMPETENCIA) FROM ${FIN()}.cartao_fatura_item i JOIN ${FIN()}.cartao_fatura fa ON fa.ID = i.FATURA_ID WHERE i.COMPRA_ID = x.ID)`;
const COMPROVANTES = () => `(SELECT COUNT(*) FROM ${FIN()}.cartao_compra_anexo a WHERE a.COMPRA_ID = x.ID)`;
const PORTADOR_NOME = 'COALESCE(NULLIF(TRIM(pv.NOME), \'\'), TRIM(pv.APELIDO))';
const ORIGENS = [{ valor: 'M', texto: 'Lançada na tela' }, { valor: 'N', texto: 'Nota de entrada / título' }, { valor: 'A', texto: 'Arquivo da fatura' }];
const SITUACOES_COMPRA = [{ valor: 'aberta', texto: 'Em fatura aberta' }, { valor: 'fechada', texto: 'Em fatura fechada' }, { valor: 'paga', texto: 'Paga' }];

function camposCompras() {
	return {
		codigo: { rotulo: 'Código da compra', grupo: 'Compra', tipo: 'numero', sql: 'x.ID' },
		data: { rotulo: 'Data da compra', grupo: 'Compra', tipo: 'data', sql: 'x.DATA_COMPRA' },
		descricao: { rotulo: 'Descrição', grupo: 'Compra', tipo: 'texto', sql: 'x.DESCRICAO' },
		documento: { rotulo: 'Documento', grupo: 'Compra', tipo: 'texto', sql: 'x.DOCUMENTO' },
		valor: { rotulo: 'Valor', grupo: 'Compra', tipo: 'numero', unidade: 'R$', sql: 'x.VALOR' },
		parcelas: { rotulo: 'Parcelas', grupo: 'Compra', tipo: 'numero', sql: 'x.PARCELAS' },
		origem: { rotulo: 'Origem', grupo: 'Compra', tipo: 'lista', valorTexto: true, sql: 'x.ORIGEM' },
		situacao: { rotulo: 'Situação', grupo: 'Compra', tipo: 'lista', valorTexto: true, sql: SITUACAO_COMPRA() },
		comprovante: { rotulo: 'Tem comprovante', grupo: 'Prestação de contas', tipo: 'sn', sql: `IF(${COMPROVANTES()} > 0, 'S', 'N')` },
		cartao: { rotulo: 'Cartão', grupo: 'Cartão', tipo: 'lista', sql: 'x.CARTAO_ID' },
		empresa: { rotulo: 'Empresa', grupo: 'Cartão', tipo: 'lista', sql: 'cc.FILIAL' },
		portador: { rotulo: 'Portador', grupo: 'Portador', tipo: 'lista', sql: 'po.COLABORADOR_ID', busca: { endpoint: '/colaborador/', titulo: 'Selecionar colaborador' } },
		portador_nome: { rotulo: 'Nome do portador', grupo: 'Portador', tipo: 'texto', sql: PORTADOR_NOME },
		loja: { rotulo: 'Loja (fornecedor)', grupo: 'Loja', tipo: 'lista', sql: 'x.FORNECEDOR_ID', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar loja' } },
		loja_nome: { rotulo: 'Nome da loja', grupo: 'Loja', tipo: 'texto', sql: NOME_FORN('lo') },
		loja_documento: { rotulo: 'CNPJ/CPF da loja', grupo: 'Loja', tipo: 'texto', normalizar: 'documento', sql: 'lo.CNPJ' },
		plano: { rotulo: 'Plano financeiro', grupo: 'Classificação', tipo: 'lista', sql: 'x.PLANO_ID' },
		centro: { rotulo: 'Centro de custo', grupo: 'Classificação', tipo: 'lista', sql: 'x.CENTRO_CUSTO_ID' },
		projeto: { rotulo: 'Projeto', grupo: 'Classificação', tipo: 'numero', sql: 'x.PROJETO_ID' },
		primeira_fatura: { rotulo: 'Fatura da 1ª parcela (AAAA-MM)', grupo: 'Fatura', tipo: 'texto', sql: PRIMEIRA_FATURA() },
		lancada_em: { rotulo: 'Lançada em', grupo: 'Compra', tipo: 'data', sql: 'DATE(x.CRIADO_EM)' },
	};
}

function colunasCompras() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Compra', tipo: 'numero', dado: 'id', ordem: 'codigo' },
		data: { rotulo: 'Data', grupo: 'Compra', tipo: 'data', padrao: true, dado: 'data', ordem: 'data' },
		descricao: { rotulo: 'Compra', grupo: 'Compra', tipo: 'compra', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		cartao: { rotulo: 'Cartão', grupo: 'Cartão', tipo: 'texto', padrao: true, dado: 'cartao_nome', ordem: 'cartao' },
		portador: { rotulo: 'Portador', grupo: 'Portador', tipo: 'texto', padrao: true, dado: 'portador_nome', ordem: 'portador' },
		valor: { rotulo: 'Valor', grupo: 'Compra', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		parcelas: { rotulo: 'Parcelas', grupo: 'Compra', tipo: 'parcelas', padrao: true, dado: 'parcelas', ordem: 'parcelas' },
		primeira_fatura: { rotulo: 'Fatura', grupo: 'Fatura', tipo: 'competencia', padrao: true, dado: 'primeira_fatura', ordem: 'primeira_fatura' },
		comprovante: { rotulo: 'Comprovante', grupo: 'Prestação de contas', tipo: 'comprovante', padrao: true, dado: 'comprovantes', ordem: 'comprovante' },
		situacao: { rotulo: 'Situação', grupo: 'Compra', tipo: 'situacao_compra', padrao: true, dado: 'situacao', ordem: 'situacao' },
		plano: { rotulo: 'Plano financeiro', grupo: 'Classificação', tipo: 'texto', sql: NOME_PLANO('x.PLANO_ID') },
		centro: { rotulo: 'Centro de custo', grupo: 'Classificação', tipo: 'texto', sql: NOME_CENTRO('x.CENTRO_CUSTO_ID') },
		documento: { rotulo: 'Documento', grupo: 'Compra', tipo: 'texto', dado: 'documento' },
		origem: { rotulo: 'Origem', grupo: 'Compra', tipo: 'origem', dado: 'origem', ordem: 'origem' },
		loja_documento: { rotulo: 'CNPJ/CPF da loja', grupo: 'Loja', tipo: 'texto', sql: "NULLIF(TRIM(lo.CNPJ), '')" },
		lancada_em: { rotulo: 'Lançada em', grupo: 'Compra', tipo: 'data', sql: "DATE_FORMAT(x.CRIADO_EM, '%Y-%m-%d')" },
	};
}

const ATALHOS_COMPRAS = [
	{ nome: 'Sem comprovante', definicao: { op: 'E', itens: [{ campo: 'comprovante', operador: 'nao' }] } },
	{ nome: 'Parceladas', definicao: { op: 'E', itens: [{ campo: 'parcelas', operador: 'maior', valor: 1 }] } },
	{ nome: 'Vindas de nota de entrada', definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['N'] }] } },
	{ nome: 'Em fatura aberta', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['aberta'] }] } },
];

// ---------- Faturas ----------

const SITUACAO_FATURA = "(CASE WHEN f.SITUACAO = 'A' THEN 'aberta' WHEN f.TITULO_ID IS NULL THEN 'paga' WHEN IFNULL(tp.VALOR_PAGO, 0) > 0 AND f.SALDO_LEVADO > 0 THEN 'parcial' WHEN IFNULL(tp.VALOR_PAGO, 0) > 0 THEN 'paga' ELSE 'fechada' END)";
const TOTAL_FATURA = () => `(CASE WHEN f.SITUACAO = 'A' THEN (SELECT IFNULL(SUM(i.VALOR), 0) FROM ${FIN()}.cartao_fatura_item i WHERE i.FATURA_ID = f.ID) ELSE f.VALOR_TOTAL END)`;
const SITUACOES_FATURA = [{ valor: 'aberta', texto: 'Aberta' }, { valor: 'fechada', texto: 'Fechada' }, { valor: 'parcial', texto: 'Paga em parte' }, { valor: 'paga', texto: 'Paga' }];
const CONFERIDA = () => `IF(EXISTS (SELECT 1 FROM ${FIN()}.cartao_conferencia cf WHERE cf.FATURA_ID = f.ID), 'S', 'N')`;

function camposFaturas() {
	return {
		codigo: { rotulo: 'Código da fatura', grupo: 'Fatura', tipo: 'numero', sql: 'f.ID' },
		competencia: { rotulo: 'Competência (AAAA-MM)', grupo: 'Fatura', tipo: 'texto', sql: 'f.COMPETENCIA' },
		situacao: { rotulo: 'Situação', grupo: 'Fatura', tipo: 'lista', valorTexto: true, sql: SITUACAO_FATURA },
		fechamento: { rotulo: 'Fechamento', grupo: 'Fatura', tipo: 'data', sql: 'f.DATA_FECHAMENTO' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Fatura', tipo: 'data', sql: 'f.DATA_VENCIMENTO' },
		total: { rotulo: 'Total', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: TOTAL_FATURA() },
		pago: { rotulo: 'Valor pago', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'IFNULL(tp.VALOR_PAGO, 0)' },
		data_pagamento: { rotulo: 'Data do pagamento', grupo: 'Valores', tipo: 'data', sql: "NULLIF(tp.DATA_PGTO, '0000-00-00')" },
		saldo_levado: { rotulo: 'Saldo levado para a seguinte', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'f.SALDO_LEVADO' },
		conferida: { rotulo: 'Conferida pelo arquivo do banco', grupo: 'Conferência', tipo: 'sn', sql: CONFERIDA() },
		cartao: { rotulo: 'Cartão', grupo: 'Cartão', tipo: 'lista', sql: 'f.CARTAO_ID' },
		empresa: { rotulo: 'Empresa', grupo: 'Cartão', tipo: 'lista', sql: 'cc.FILIAL' },
		titulo: { rotulo: 'Título da fatura (contas a pagar)', grupo: 'Fatura', tipo: 'numero', sql: 'f.TITULO_ID' },
	};
}

function colunasFaturas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Fatura', tipo: 'numero', dado: 'id', ordem: 'codigo' },
		fatura: { rotulo: 'Fatura', grupo: 'Fatura', tipo: 'fatura', fixa: true, padrao: true, dado: 'competencia', ordem: 'competencia' },
		periodo: { rotulo: 'Período das compras', grupo: 'Fatura', tipo: 'periodo', padrao: true, dado: 'inicio' },
		fechamento: { rotulo: 'Fechamento', grupo: 'Fatura', tipo: 'data', padrao: true, dado: 'fechamento', ordem: 'fechamento' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Fatura', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		total: { rotulo: 'Total', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },
		pago: { rotulo: 'Pago', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'pago', ordem: 'pago' },
		saldo_levado: { rotulo: 'Saldo levado', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'saldo_levado', ordem: 'saldo_levado' },
		situacao: { rotulo: 'Situação', grupo: 'Fatura', tipo: 'situacao_fatura', padrao: true, dado: 'situacao', ordem: 'situacao' },
		itens: { rotulo: 'Lançamentos', grupo: 'Fatura', tipo: 'numero', sql: `(SELECT COUNT(*) FROM ${FIN()}.cartao_fatura_item i WHERE i.FATURA_ID = f.ID)` },
		data_pagamento: { rotulo: 'Pago em', grupo: 'Valores', tipo: 'data', sql: "DATE_FORMAT(NULLIF(tp.DATA_PGTO, '0000-00-00'), '%Y-%m-%d')" },
		titulo: { rotulo: 'Título', grupo: 'Fatura', tipo: 'numero', dado: 'titulo' },
		conferida: { rotulo: 'Conferida', grupo: 'Conferência', tipo: 'sn', sql: CONFERIDA() },
	};
}

const ATALHOS_FATURAS = [
	{ nome: 'Fechadas a pagar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['fechada'] }] } },
	{ nome: 'Pagas em parte', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['parcial'] }] } },
	{ nome: 'Pagas nos últimos 90 dias', definicao: { op: 'E', itens: [{ campo: 'data_pagamento', operador: 'ultimos_dias', valor: 90 }] } },
	{ nome: 'Não conferidas pelo arquivo', definicao: { op: 'E', itens: [{ campo: 'conferida', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

async function opcoes(req, tela) {
	const db = require('../../databases/sq_financeiro');
	const { QueryTypes } = require('sequelize');
	const filiais = require('../../utils/filiais_usuario');
	const q = (sql) => db.query(sql, { type: QueryTypes.SELECT }).catch(() => []);
	const condFilial = await filiais.condicao(req, 'cc.FILIAL');
	const cartoes = await q(`SELECT cc.ID AS valor, CONCAT(TRIM(cc.DESCRICAO), IF(TRIM(cc.FINAL) <> '', CONCAT(' (final ', TRIM(cc.FINAL), ')'), '')) AS texto
		FROM ${FIN()}.cartao_corporativo cc WHERE 1 = 1 ${condFilial} ORDER BY cc.DESCRICAO`);
	const empresas = await q(`SELECT emp.FILIAL AS valor, CONCAT(emp.FILIAL, ' - ', COALESCE(NULLIF(TRIM(emp.NOME_FANTASIA), ''), TRIM(emp.RAZAO_SOCIAL))) AS texto
		FROM ${PRI()}.empresas emp WHERE 1 = 1 ${condFilial.replace(/cc\.FILIAL/g, 'emp.FILIAL')} ORDER BY emp.FILIAL`);
	const base = { empresa: empresas, cartao: cartoes };
	if (tela === 'cartoes') {
		return {
			...base,
			conta: await q(`SELECT CODIGO AS valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) AS texto FROM ${FIN()}.ct_mvto WHERE TIPO_CONTA <> 'C' ORDER BY NOME`),
			tipo_pagamento: await q(`SELECT CODIGO AS valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) AS texto FROM ${FIN()}.tip_rece WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY NOME`),
		};
	}
	if (tela === 'compras') {
		return {
			...base, origem: ORIGENS, situacao: SITUACOES_COMPRA,
			plano: await q(`SELECT CODIGO AS valor, CONCAT(CODIGO, ' - ', TRIM(SUBSTRING_INDEX(NOME, '\\r', 1))) AS texto FROM ${PRI()}.plano_financeiro WHERE TIPO = 'O' ORDER BY NOME`),
			centro: await q(`SELECT CODIGO AS valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) AS texto FROM ${PRI()}.centro_custo ORDER BY NOME`),
		};
	}
	return { ...base, situacao: SITUACOES_FATURA };
}

const TELAS = {
	cartoes: { campos: camposCartoes, colunas: colunasCartoes, atalhos: ATALHOS_CARTOES },
	compras: { campos: camposCompras, colunas: colunasCompras, atalhos: ATALHOS_COMPRAS },
	faturas: { campos: camposFaturas, colunas: colunasFaturas, atalhos: ATALHOS_FATURAS },
};

/** GET /cartao_corporativo/filtros, /compras/filtros e /faturas/filtros — campos, operadores, opções e filtros prontos. */
function catalogo(tela) {
	return async (req, res) => {
		try {
			const ops = await opcoes(req, tela);
			const lista = catalogoPublico(TELAS[tela].campos(), await permitido(req)).map((c) => (ops[c.campo] ? { ...c, opcoes: ops[c.campo] } : c));
			res.json({ campos: lista, atalhos: TELAS[tela].atalhos });
		} catch (erro) {
			console.error('Erro ao montar o catálogo de filtros dos cartões corporativos:', erro);
			res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
		}
	};
}

module.exports = {
	camposCartoes, colunasCartoes, camposCompras, colunasCompras, camposFaturas, colunasFaturas, permitido, catalogo, TELAS,
	USADO, PORTADORES, FATURA_ABERTA, EMPRESA, NOME_FORN, SITUACAO_COMPRA, PRIMEIRA_FATURA, COMPROVANTES, PORTADOR_NOME, SITUACAO_FATURA, TOTAL_FATURA,
	ORIGENS, SITUACOES_COMPRA, SITUACOES_FATURA, NOME_PLANO, NOME_CENTRO,
};
