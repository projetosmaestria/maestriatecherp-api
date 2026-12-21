const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Leituras da previsão de viagem do orçamento: o que o banco tem (tabelas do desktop e colunas do SAX Web), o parâmetro
 * do sistema, os tipos de veículo, a capacidade dos produtos, o km da cidade de entrega e a previsão gravada.
 * Tabelas (criadas pelo desktop): principal.previsao_viagem_orcamento (viagens por tipo), dados_previsao_viagem_orcamento
 * (modalidade, pagamento, observações; COM_CTE vem do script_previsao_viagem.sql), parcela_previsao_viagem_orcamento,
 * carga_produto_tipoveiculo (capacidade), publico.cad_tipoveiculo (VALOR_KM; ATIVO do script), cad_orca.DISTANCIA_KM_PREVISAO_VIAGEM
 * e pro_orca.VALOR_PREVISAO_FRETE_UNITARIO.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({}));
/**
 * { tabelas (as 4 do desktop, VALOR_KM e as colunas de km/frete), comCte, tipoAtivo }. Conferido uma vez por empresa.
 */
async function estrutura() {
	const cache = cacheEstrutura();
	if (!cache.est) {
		const prefixo = bancoEmpresa.prefixo();
		const linhas = (await b.consultar(`SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
			WHERE (TABLE_SCHEMA = :pri AND ((TABLE_NAME IN ('previsao_viagem_orcamento', 'dados_previsao_viagem_orcamento', 'parcela_previsao_viagem_orcamento', 'carga_produto_tipoveiculo') AND COLUMN_NAME IN ('ID', 'COM_CTE'))
			         OR (TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'DISTANCIA_KM_PREVISAO_VIAGEM') OR (TABLE_NAME = 'pro_orca' AND COLUMN_NAME = 'VALOR_PREVISAO_FRETE_UNITARIO')
			         OR (TABLE_NAME = 'parametros' AND COLUMN_NAME = 'PREVISAO_VIAGENS')))
			   OR (TABLE_SCHEMA = :pub AND ((TABLE_NAME = 'cad_tipoveiculo' AND COLUMN_NAME IN ('VALOR_KM', 'ATIVO')) OR (TABLE_NAME = 'municipios' AND COLUMN_NAME = 'DISTANCIA_KM')))`,
		{ pri: `${prefixo}_principal`, pub: `${prefixo}_publico` })) || [];
		const tem = (t, c) => linhas.some((l) => l.t === t && l.c === c);
		cache.est = {
			tabelas: ['previsao_viagem_orcamento', 'dados_previsao_viagem_orcamento', 'parcela_previsao_viagem_orcamento', 'carga_produto_tipoveiculo'].every((t) => tem(t, 'ID'))
				&& tem('cad_orca', 'DISTANCIA_KM_PREVISAO_VIAGEM') && tem('pro_orca', 'VALOR_PREVISAO_FRETE_UNITARIO') && tem('cad_tipoveiculo', 'VALOR_KM'),
			parametro: tem('parametros', 'PREVISAO_VIAGENS'),
			kmCidade: tem('municipios', 'DISTANCIA_KM'),
			comCte: tem('dados_previsao_viagem_orcamento', 'COM_CTE'),
			tipoAtivo: tem('cad_tipoveiculo', 'ATIVO'),
		};
	}
	return cache.est;
}

/** A previsão de viagem está ligada? Parâmetro do sistema "Previsão de viagens" (principal.parametros.PREVISAO_VIAGENS = 'S') e as tabelas. */
async function ativa(t = null) {
	const est = await estrutura();
	if (!est.tabelas || !est.parametro) return false;
	const [p] = await b.consultar(`SELECT PREVISAO_VIAGENS AS v FROM ${PRI()}.parametros LIMIT 1`, {}, t);
	return !!p && p.v === 'S';
}

/** Tipos de veículo: Map código → { tipo, descricao, valor_km, ativo }. */
async function tipos(t = null) {
	const est = await estrutura();
	const linhas = await b.consultar(`SELECT ID, TRIM(DESCRICAO) AS DESCRICAO, COALESCE(VALOR_KM, 0) AS VALOR_KM, ${est.tipoAtivo ? "IF(ATIVO = 'N', 'N', 'S')" : "'S'"} AS ATIVO
		FROM ${PUB()}.cad_tipoveiculo WHERE ID <> 0 ORDER BY DESCRICAO`, {}, t);
	return new Map(linhas.map((l) => [Number(l.ID), { tipo: Number(l.ID), descricao: l.DESCRICAO, valor_km: Number(l.VALOR_KM) || 0, ativo: l.ATIVO === 'S' }]));
}

/** Capacidade dos produtos por tipo: Map produto → [{ tipo, quantidade }]. */
async function capacidades(produtos, t = null) {
	const lista = [...new Set((produtos || []).map(Number).filter((n) => n > 0))];
	const mapa = new Map();
	if (!lista.length) return mapa;
	const linhas = await b.consultar(`SELECT PRODUTO_ID AS p, TIPO_VEICULO_ID AS t, QUANTIDADE AS q FROM ${PRI()}.carga_produto_tipoveiculo
		WHERE PRODUTO_ID IN (:lista) AND QUANTIDADE > 0 ORDER BY PRODUTO_ID, QUANTIDADE DESC`, { lista }, t);
	for (const l of linhas) {
		const p = Number(l.p);
		if (!mapa.has(p)) mapa.set(p, []);
		mapa.get(p).push({ tipo: Number(l.t), quantidade: Number(l.q) || 0 });
	}
	return mapa;
}

/** Descrição dos produtos: Map código → descrição. */
async function descricoes(produtos, t = null) {
	const lista = [...new Set((produtos || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return new Map();
	const linhas = await b.consultar(`SELECT CODIGO AS c, TRIM(DESCRICAO) AS d FROM ${PUB()}.cad_prod WHERE CODIGO IN (:lista)`, { lista }, t);
	return new Map(linhas.map((l) => [Number(l.c), l.d || '']));
}

// municipios.UF guarda o código IBGE do estado (41 = PR): a tela mostra a sigla
const UF_IBGE = { 11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA',
	31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF' };
const siglaUf = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? UF_IBGE[Number(v)] || '' : String(v ?? '').trim().toUpperCase());

/**
 * Distância da cidade (municipios.DISTANCIA_KM), como o desktop: pelo código IBGE (o de entrega do cliente, senão o do
 * endereço principal). Devolve { km, cidade, uf, origem } ou null.
 */
async function kmDaCidade({ cliente = 0, ibge = '' } = {}, t = null) {
	const est = await estrutura();
	if (!est.kmCidade) return null;
	let codigo = String(ibge || '').replace(/\D/g, '');
	let origem = 'cidade';
	if (!codigo && Number(cliente) > 0) {
		const [c] = await b.consultar(`SELECT TRIM(COD_CIDADE_IBGE_ENT) AS ent, TRIM(COD_CIDADE_IBGE) AS pri FROM ${PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente: Number(cliente) }, t);
		if (!c) return null;
		codigo = String(c.ent || '').replace(/\D/g, '');
		origem = 'entrega';
		if (!codigo || codigo === '0') { codigo = String(c.pri || '').replace(/\D/g, ''); origem = 'principal'; }
	}
	if (!codigo || codigo === '0') return null;
	const [m] = await b.consultar(`SELECT COALESCE(DISTANCIA_KM, 0) AS km, TRIM(NOME) AS cidade, TRIM(UF) AS uf FROM ${PUB()}.municipios WHERE CODIGO_IBGE = :codigo LIMIT 1`, { codigo }, t)
		.catch(() => []);
	return m ? { km: b.r2(m.km), cidade: m.cidade || '', uf: siglaUf(m.uf), ibge: codigo, origem } : null;
}

const MODALIDADES = ['CIF', 'FOB', 'OUTRO'];
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : null;
};

/**
 * Previsão gravada do orçamento, ou null se não há. { km, modalidade, com_cte, forma_pagamento, data_base, quantidade_parcelas,
 * dias_primeira, formato, dia_intervalo, observacoes, viagens: [...], parcelas: [...], valor_total, frete_itens }.
 */
async function ler(codigo, t = null) {
	const est = await estrutura();
	if (!est.tabelas) return null;
	const orc = Number(codigo) || 0;
	const [[dados], viagens, parcelas, [km], [itens]] = await Promise.all([
		b.consultar(`SELECT d.FORMA_PAGAMENTO_ID AS forma, TRIM(f.DESCRICAO) AS forma_nome, d.MODALIDADE_FRETE AS modalidade, d.DATA_BASE AS data_base,
			d.QUANTIDADE_PARCELAS AS qtd, d.DIAS_PRIMEIRA_PARCELA AS dias, d.FORMATO_INTERVALO_PARCELAS AS formato, d.DIA_INTERVALO_PARCELAS AS intervalo,
			CAST(d.OBSERVACOES AS CHAR) AS obs ${est.comCte ? ', d.COM_CTE AS cte' : ''}
			FROM ${PRI()}.dados_previsao_viagem_orcamento d LEFT JOIN ${PUB()}.cad_fpgt f ON f.CODIGO = d.FORMA_PAGAMENTO_ID AND d.FORMA_PAGAMENTO_ID > 0
			WHERE d.ORCAMENTO_ID = :orc ORDER BY d.ID DESC LIMIT 1`, { orc }, t),
		b.consultar(`SELECT v.TIPO_VEICULO_ID AS tipo, TRIM(tv.DESCRICAO) AS descricao, v.QUANTIDADE AS quantidade, v.VALOR_UNITARIO AS valor, v.ALTERACAO_MANUAL AS manual
			FROM ${PRI()}.previsao_viagem_orcamento v LEFT JOIN ${PUB()}.cad_tipoveiculo tv ON tv.ID = v.TIPO_VEICULO_ID
			WHERE v.ORCAMENTO_ID = :orc ORDER BY v.TIPO_VEICULO_ID, v.QUANTIDADE`, { orc }, t),
		b.consultar(`SELECT p.PARCELA AS parcela, DATE_FORMAT(p.DATA_VENCIMENTO, '%Y-%m-%d') AS vencimento, p.TIPO_RECEBIMENTO_ID AS tipo, TRIM(r.NOME) AS tipo_nome, p.VALOR AS valor
			FROM ${PRI()}.parcela_previsao_viagem_orcamento p LEFT JOIN ${FIN()}.tip_rece r ON r.CODIGO = p.TIPO_RECEBIMENTO_ID
			WHERE p.ORCAMENTO_ID = :orc ORDER BY p.PARCELA`, { orc }, t),
		b.consultar(`SELECT COALESCE(DISTANCIA_KM_PREVISAO_VIAGEM, 0) AS km FROM ${PRI()}.cad_orca WHERE CODIGO = :orc`, { orc }, t),
		b.consultar(`SELECT COALESCE(SUM(ROUND(QUANTIDADE * COALESCE(VALOR_PREVISAO_FRETE_UNITARIO, 0), 2)), 0) AS frete FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :orc`, { orc }, t),
	]);
	if (!dados && !viagens.length) return null;
	// Viagens do mesmo tipo em mais de uma linha (o desktop permite): somadas
	const porTipo = new Map();
	for (const v of viagens) {
		const tipo = Number(v.tipo);
		const atual = porTipo.get(tipo) || { tipo, descricao: v.descricao || `Tipo ${tipo}`, quantidade: 0, valor_viagem: b.r2(v.valor), valor_total: 0, manual: false };
		atual.quantidade = b.r2(atual.quantidade + Number(v.quantidade || 0));
		atual.valor_total = b.r2(atual.valor_total + Number(v.quantidade || 0) * Number(v.valor || 0));
		atual.manual = atual.manual || v.manual === 'S';
		porTipo.set(tipo, atual);
	}
	const lista = [...porTipo.values()];
	return {
		km: b.r2(km ? km.km : 0),
		modalidade: dados && MODALIDADES.includes(dados.modalidade) ? dados.modalidade : 'OUTRO',
		com_cte: dados && dados.cte === 'S' ? 'S' : 'N',
		forma_pagamento: dados && Number(dados.forma) > 0 ? { codigo: Number(dados.forma), descricao: dados.forma_nome || '' } : null,
		data_base: dados ? dados.data_base : 'DATA_CADASTRO',
		quantidade_parcelas: dados ? Number(dados.qtd) || 1 : 1,
		dias_primeira: dados ? Number(dados.dias) || 0 : 0,
		formato: dados ? dados.formato : 'INTERVALO_PARCELAS',
		dia_intervalo: dados ? Number(dados.intervalo) || 0 : 0,
		observacoes: dados ? String(dados.obs || '').replace(/\0/g, '').trim() : '',
		viagens: lista,
		total_viagens: b.r2(lista.reduce((s, v) => s + v.quantidade, 0)),
		valor_total: b.r2(lista.reduce((s, v) => s + v.valor_total, 0)),
		frete_itens: b.r2(itens ? itens.frete : 0),
		parcelas: parcelas.map((p) => ({ parcela: Number(p.parcela), vencimento: dataIso(p.vencimento), valor: b.r2(p.valor), tipo_recebimento: Number(p.tipo) || 0, tipo_recebimento_nome: p.tipo_nome || '' })),
	};
}

/** Forma de pagamento ativa (para as parcelas do frete): { codigo, descricao, parcelas, dias_entrada, intervalo } ou null. */
async function formaPagamento(codigo, t = null) {
	if (!(Number(codigo) > 0)) return null;
	const [f] = await b.consultar(`SELECT CODIGO, TRIM(DESCRICAO) AS DESCRICAO, NUM_PARCELAS, DIAS_ENTRADA, INTERVALO FROM ${PUB()}.cad_fpgt WHERE CODIGO = :codigo AND ATIVO = 'S'`, { codigo: Number(codigo) }, t);
	return f ? { codigo: Number(f.CODIGO), descricao: f.DESCRICAO, parcelas: Number(f.NUM_PARCELAS) || 1, dias_entrada: Number(f.DIAS_ENTRADA) || 0, intervalo: Number(f.INTERVALO) || 0 } : null;
}

/** Tipo de recebimento padrão da empresa (empresas.REC_PADRAO), como o desktop (ZCAD_FILIALREC_PADRAO). */
async function recebimentoPadrao(filial, t = null) {
	const [e] = await b.consultar(`SELECT REC_PADRAO AS r FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial: Number(filial) || 0 }, t).catch(() => []);
	return e ? Number(e.r) || 0 : 0;
}

/** Tipo de recebimento ativo? */
async function tipoRecebimentoValido(codigo, t = null) {
	if (!(Number(codigo) > 0)) return false;
	const [r] = await b.consultar(`SELECT CODIGO FROM ${FIN()}.tip_rece WHERE CODIGO = :codigo AND ATIVO <> 'N'`, { codigo: Number(codigo) }, t);
	return !!r;
}

module.exports = { siglaUf, MODALIDADES, estrutura, ativa, tipos, capacidades, descricoes, kmDaCidade, ler, formaPagamento, recebimentoPadrao, tipoRecebimentoValido };
