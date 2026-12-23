const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const impostosPedido = require('../../services/vendas/pedido_impostos');

/*
 * Dados do formulário de orçamento/pedido/OS do SAX Web (sales/budget e sales/m_budget) no GET /pedidos_venda/:id,
 * chave `formulario` (etapa 6D do cálculo de impostos). Substitui o GET /pedido/:id antigo nas telas: aquele deixava de
 * fora os cadastros inativos (cliente, empresa, vendedor, setor, tabela...) e os itens de produto inativo — e salvar a
 * edição apagava esses itens. Aqui os cadastros vêm sempre, com `ativo` ('S'/'N') e `inativo` (true quando 'N'), e os
 * nomes dos campos são os que as telas já usavam no formato antigo.
 *
 * Colunas que não existem no banco do cliente (ex.: BASE_FCPST em bancos antigos) ficam de fora da consulta (null).
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Campo da resposta → coluna de cad_orca (os nomes do formato antigo, models/vendas/pedido.js)
const CAMPOS = {
	id_interna: 'ID_INTERNA', contato: 'CONTATO', previsao_entrega: 'PREVISAO_ENTREGA', data_validade: 'DATA_VALIDADE', data_cadastro: 'DATA_CADASTRO', hora_cadastro: 'HORA_CADASTRO',
	complemento: 'COMPLEMENTO', frete: 'FRETE', valor_frete: 'VALOR_FRETE', valor_seguro: 'VALOR_SEGURO',
	cotacao_datafrete_id: 'COTACAO_DATAFRETE_ID', valor_frete_api: 'VALOR_FRETE_API',
	quantidade: 'QUANTIDADE', quantidade_fiscal: 'QUANTIDADE_FISCAL', especie: 'ESPECIE', marca: 'MARCA', numero: 'NUMERO',
	placa_veiculo: 'PLACA_VEICULO', estado_veiculo: 'ESTADO_VEICULO', rntc_veiculo: 'RNTC_VEICULO',
	placa_reboque_1: 'PLACA_REBOQUE_1', estado_reboque_1: 'ESTADO_REBOQUE_1', rntc_reboque_1: 'RNTC_REBOQUE_1',
	placa_reboque_2: 'PLACA_REBOQUE_2', estado_reboque_2: 'ESTADO_REBOQUE_2', rntc_reboque_2: 'RNTC_REBOQUE_2',
	outras_despesas: 'OUTRAS_DESPESAS', adic_financeiro: 'ADIC_FINANCEIRO', per_desconto_produto: 'PER_DESCONTO_PRODUTO',
	per_desconto_servico: 'PER_DESCONTO_SERVICO', desconto_produto: 'DESC_PROD', desconto_servico: 'DESC_SERV',
	total_produtos: 'TOTAL_PRODUTOS', total_servico: 'TOTAL_SERVICOS', total_geral: 'TOTAL_GERAL',
	tributos: 'TRIBUTOS', subtr_irff: 'SUBTR_IRRF', subtr_inss: 'SUBTR_INSS', base_ipi: 'BASE_IPI', total_ipi: 'TOTAL_IPI',
	irrf: 'IRRF', inss: 'INSS', pis_dest: 'PIS_DEST', confins_dest: 'COFINS_DEST', csll_dest: 'CSLL_DEST',
	base_icms_sub: 'BASE_ICMS_SUB', valor_icms_sub: 'VALOR_ICMS_SUB', valor_icms_rec: 'VALOR_ICMS_REC', base_fcp: 'BASE_FCP',
	valor_fcp: 'VALOR_FCP', base_fcpst: 'BASE_FCPST', valor_fcpst: 'VALOR_FCPST', base_issqn: 'BASE_ISSQN', issqn: 'ISSQN',
	issqn_retido: 'ISSQN_RETIDO', data_inicio: 'DATA_INICIO', hora_inicio: 'HORA_INICIO', data_termino: 'DATA_TERMINO',
	hora_termino: 'HORA_TERMINO', cod_prod_os: 'COD_PROD_OS', serie_id: 'SERIE', tipo_os: 'TIPO_OS', ext_int_os: 'EXT_INT_OS',
	tecnico_orcamento_os_id: 'TECNICO_ORCAMENTO_OS_ID', tecnico_execucao_os_id: 'TECNICO_EXECUCAO_OS_ID',
	filial_id: 'FILIAL', cliente_id: 'CLIENTE', vendedor_id: 'VENDEDOR', setor_id: 'SETOR', tabela_id: 'TABELA_PRECO_ID',
	centro_custo_id: 'DEPART', tipo_pedido_id: 'TIPO_PEDIDO', transportadora_id: 'TRANSPORTADORA', forma_pagamento_id: 'FORMA_PAGAMENTO',
	intermediador_marketplace_id: 'MARKETPLACE_INTERMEDIADOR_ID', intermediador_pagamento_id: 'INTERMEDIADOR_PAGAMENTO_ID',
	indicador_presenca_indice: 'INDICADOR_PRESENCA', consumidor_final: 'CONSUMIDOR_FINAL',
};
// Textos longos (latin1 no banco do desktop)
const TEXTOS_LATIN1 = ['OBSERVACOES2', 'CAMINHO_FOTOS'];
const NUMEROS = new Set(['valor_frete', 'valor_frete_api', 'valor_seguro', 'quantidade', 'quantidade_fiscal', 'outras_despesas', 'adic_financeiro', 'per_desconto_produto',
	'per_desconto_servico', 'desconto_produto', 'desconto_servico', 'total_produtos', 'total_servico', 'total_geral', 'base_ipi', 'total_ipi', 'irrf',
	'inss', 'pis_dest', 'confins_dest', 'csll_dest', 'base_icms_sub', 'valor_icms_sub', 'valor_icms_rec', 'base_fcp', 'valor_fcp', 'base_fcpst',
	'valor_fcpst', 'base_issqn', 'issqn', 'issqn_retido']);
const DATAS = new Set(['previsao_entrega', 'data_validade', 'data_cadastro', 'data_inicio', 'data_termino']);

// Cadastros: [chave, tabela, banco, on (coluna de cad_orca), colunas { campo: coluna }, tem ATIVO]
const CADASTROS = [
	['filial', 'empresas', 'principal', 'FILIAL', 'FILIAL', {
		razao_social: 'RAZAO_SOCIAL', nome_fantasia: 'NOME_FANTASIA', decimal_prod_unit: 'DECIMAL_PROD_UNIT', decimal_prod_qtde: 'DECIMAL_PROD_QTDE',
		decimal_prod_unit_compras: 'DECIMAL_PROD_UNIT_COMPRAS', decimal_prod_qtde_compras: 'DECIMAL_PROD_QTDE_COMPRAS',
		decimal_prod_unit_vendas: 'DECIMAL_PROD_UNIT_VENDAS', decimal_prod_qtde_vendas: 'DECIMAL_PROD_QTDE_VENDAS', cobranca_frete: 'COBRANCA_FRETE',
	}],
	['cliente', 'cad_clie', 'publico', 'CLIENTE', 'CODIGO', { nome: 'NOME', apelido: 'APELIDO' }],
	['vendedor', 'cad_vend', 'publico', 'VENDEDOR', 'CODIGO', { nome: 'NOME', apelido: 'APELIDO' }],
	['setor', 'setores', 'principal', 'SETOR', 'CODIGO', { nome: 'NOME' }],
	['tabela', 'tab_precos', 'publico', 'TABELA_PRECO_ID', 'CODIGO', { descricao: 'DESCRICAO' }],
	['centro_custo', 'centro_custo', 'principal', 'DEPART', 'CODIGO', { nome: 'NOME' }],
	['projeto', 'projeto', 'publico', 'ID_PROJETO', 'ID_PROJETO', { descricao: 'DESCRICAO' }],
	['atividade', 'projeto_atividades', 'publico', 'ID_ATIVIDADE', 'ID_ATIVIDADE', { descricao: 'DESCRICAO', projeto: 'LIG_ID_PROJETO' }],
	['tipo_pedido', 'tipos_pedidos', 'publico', 'TIPO_PEDIDO', 'CODIGO', { tipo: 'TIPO' }],
	['serie', 'series', 'principal', 'SERIE', 'CODIGO', { nome: 'NOME' }],
	['transportadora', 'cad_forn', 'publico', 'TRANSPORTADORA', 'CODIGO', { nome_fantasia: 'NOME_FANTASIA', razao_social: 'RAZAO_SOCIAL' }],
	['intermediador_marketplace', 'cad_forn', 'publico', 'MARKETPLACE_INTERMEDIADOR_ID', 'CODIGO', { nome_fantasia: 'NOME_FANTASIA', razao_social: 'RAZAO_SOCIAL' }],
	['intermediador_pagamento', 'cad_forn', 'publico', 'INTERMEDIADOR_PAGAMENTO_ID', 'CODIGO', { nome_fantasia: 'NOME_FANTASIA', razao_social: 'RAZAO_SOCIAL' }],
	['forma_pagamento', 'cad_fpgt', 'publico', 'FORMA_PAGAMENTO', 'CODIGO', { descricao: 'DESCRICAO' }],
	['prod_clie', 'prod_clie', 'publico', 'COD_PROD_OS', 'CODIGO', { descricao: 'DESCRICAO' }],
];

/* ---------- colunas existentes (bancos de clientes diferentes) ---------- */

const cache = new Map();
async function colunas(banco, tabela) {
	const chave = `${P()}_${banco}.${tabela}`;
	if (!cache.has(chave)) {
		const linhas = await consultar('SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela',
			{ banco: `${P()}_${banco}`, tabela });
		cache.set(chave, new Set(linhas.map((l) => l.c)));
	}
	return cache.get(chave);
}

/** SELECT do formulário com só as colunas que existem (pura, a partir dos conjuntos de colunas). */
function montarSql(existentes, prefixo) {
	const orca = existentes.cad_orca;
	const sel = [];
	for (const [campo, col] of Object.entries(CAMPOS)) {
		if (!orca.has(col)) continue;
		sel.push(TEXTOS_LATIN1.includes(col) ? `CONVERT(c.\`${col}\` USING latin1) AS \`${campo}\`` : `c.\`${col}\` AS \`${campo}\``);
	}
	for (const col of TEXTOS_LATIN1) if (orca.has(col)) sel.push(`CONVERT(c.\`${col}\` USING latin1) AS \`${col === 'OBSERVACOES2' ? 'observacoes2' : 'caminho_fotos'}\``);
	const joins = [];
	CADASTROS.forEach(([chave, tabela, banco, on, pk, cols], n) => {
		const cad = existentes[`${banco}.${tabela}`];
		if (!cad || !cad.has(pk) || !orca.has(on)) return;
		const a = `k${n}`;
		joins.push(`LEFT JOIN \`${prefixo}_${banco}\`.\`${tabela}\` ${a} ON ${a}.\`${pk}\` = c.\`${on}\` AND c.\`${on}\` > 0`);
		sel.push(`${a}.\`${pk}\` AS \`${chave}__codigo\``);
		for (const [campo, col] of Object.entries(cols)) if (cad.has(col)) sel.push(`TRIM(${a}.\`${col}\`) AS \`${chave}__${campo}\``);
		if (cad.has('ATIVO')) sel.push(`${a}.ATIVO AS \`${chave}__ativo\``);
	});
	return `SELECT ${sel.join(', ')} FROM \`${prefixo}_principal\`.cad_orca c ${joins.join(' ')} WHERE c.CODIGO = :codigo`;
}

const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) && String(v).slice(0, 10) > '1900-01-01' ? String(v).slice(0, 10) : '');
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
// ATIVO do desktop: 'S'/'N' (alguns cadastros gravam 1/0 ou 'A'/'I')
const ativoSN = (v) => (v === null || v === undefined || v === '' ? 'S' : (['N', 'I', '0', 0, 'F', 'False'].includes(typeof v === 'string' ? v.trim() : v) ? 'N' : 'S'));

/** Linha da consulta → objeto do formulário (pura). */
function montar(linha) {
	if (!linha) return null;
	const f = {};
	for (const [k, v] of Object.entries(linha)) {
		if (k.includes('__')) continue;
		if (NUMEROS.has(k)) f[k] = Number(v) || 0;
		else if (DATAS.has(k)) f[k] = dataValida(v);
		else if (typeof v === 'string') f[k] = texto(v);
		else f[k] = v;
	}
	for (const [chave] of CADASTROS) {
		const codigo = linha[`${chave}__codigo`];
		if (codigo === null || codigo === undefined) { f[chave] = null; continue; }
		const o = { codigo };
		for (const [k, v] of Object.entries(linha)) if (k.startsWith(`${chave}__`) && k !== `${chave}__codigo`) o[k.slice(chave.length + 2)] = typeof v === 'string' ? texto(v) : v;
		o.ativo = ativoSN(o.ativo);
		o.inativo = o.ativo === 'N';
		f[chave] = o;
	}
	if (f.filial) for (const k of Object.keys(f.filial)) if (/^decimal_|^cobranca_frete$/.test(k)) f.filial[k] = Number(f.filial[k]) || 0;
	// Presença no código da NF-e (o banco guarda o índice do desktop: 6 = 9)
	if ('indicador_presenca_indice' in f) {
		f.indicador_presenca = impostosPedido.presencaParaTela(f.indicador_presenca_indice);
		delete f.indicador_presenca_indice;
	}
	if ('consumidor_final' in f) f.consumidor_final = f.consumidor_final === 'S' ? 'S' : 'N';
	return f;
}

/** Dados do formulário do registro `codigo` (null se não existir). */
async function carregar(codigo) {
	const existentes = { cad_orca: await colunas('principal', 'cad_orca') };
	for (const [, tabela, banco] of CADASTROS) {
		const k = `${banco}.${tabela}`;
		if (!existentes[k]) existentes[k] = await colunas(banco, tabela);
	}
	const [linha] = await consultar(montarSql(existentes, P()), { codigo });
	return montar(linha);
}

module.exports = { carregar, montar, montarSql, CAMPOS, CADASTROS };
