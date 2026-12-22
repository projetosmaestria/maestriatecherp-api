/*
 * Mala direta de faturamentos (SAX desktop: TForm_EtiqFatur, Utilitários > Etiquetas > 112 - Faturamentos): regras puras,
 * testadas sem banco. A consulta fica em ./consulta.js.
 *
 * Diferenças intencionais em relação ao desktop (docs/mala_direta/06_levantamento_faturamentos.md):
 *   - SQL com parâmetros e só as empresas liberadas ao usuário;
 *   - uma linha por nota: etiqueta de marketplace, código de rastreamento e 1ª parcela por subconsulta (os JOINs do
 *     desktop repetiam a nota com mais de um rastreamento);
 *   - etiqueta de marketplace pela tabela etiqueta_nf_plug4market (o filtro do desktop usava uma coluna que não existe);
 *   - nota de fornecedor (devolução) com o nome e a cidade do fornecedor (o desktop buscava o código em clientes);
 *   - um período (emissão ou vencimento), uma expedição ou a busca é obrigatório: não lista todas as notas de uma vez.
 */
const { texto, inteiro, opcao, data, condicaoTexto, conferirProblemas } = require('../comum');

const LOCALIDADES = { IGUAL: 'Igual a', DIFERENTE: 'Diferente de' };
const SIM_NAO = { TODOS: 'Todos', S: 'Sim', N: 'Não' };
const ORDENS = { EMISSAO: 'Emissão e cliente', CLIENTE: 'Cliente', NUMERO: 'Número da nota', VENCIMENTO: 'Vencimento' };
const ORDEM_SQL = {
	EMISSAO: 'N.DATA_EMISSAO, NOME, N.NUMERO_NF, N.CODIGO', CLIENTE: 'NOME, N.DATA_EMISSAO, N.CODIGO', NUMERO: 'N.FILIAL, S.SERIE, N.NUMERO_NF, N.CODIGO',
	VENCIMENTO: 'VENCIMENTO, NOME, N.CODIGO',
};

/** Transação da tela ("filial:código", como nas telas de estoque) → [filial, código] ou null. */
function lerTransacao(v, problemas) {
	const t = String(v ?? '').trim();
	if (!t) return null;
	const m = /^(\d+):(\d+)$/.exec(t);
	if (!m) { problemas.push('Transação inválida'); return null; }
	return { filial: Number(m[1]), codigo: Number(m[2]) };
}

/** Período "de/até": datas inválidas ou invertidas entram nos problemas. */
function lerPeriodo(q, campo, nome, problemas) {
	const [de, ate] = [data(q[`${campo}_de`]), data(q[`${campo}_ate`])];
	if (de === null || ate === null) problemas.push(`Data de ${nome} inválida: use dd/mm/aaaa`);
	else if (de && ate && de > ate) problemas.push(`Data de ${nome} inicial maior que a final`);
	return { [`${campo}_de`]: de || '', [`${campo}_ate`]: ate || '' };
}

/** Filtros da tela normalizados; `decodificar` desfaz os códigos codificados (vendedor, transportadora, expedição). */
function filtros(q = {}, decodificar = (x) => x) {
	const problemas = [];
	const cod = (v) => inteiro(decodificar(String(v ?? '').trim()));
	const simNao = (campo, nome) => opcao(q[campo], SIM_NAO, 'TODOS', `${nome} inválido`, problemas);
	const f = {
		texto: texto(q.texto),
		filial: cod(q.filial),
		...lerPeriodo(q, 'emissao', 'emissão', problemas),
		...lerPeriodo(q, 'vencimento', 'vencimento', problemas),
		transacao: lerTransacao(q.transacao, problemas),
		serie: inteiro(q.serie),
		cidade: texto(q.cidade, 50),
		estado: texto(q.estado, 2).toUpperCase(),
		localidade: opcao(q.localidade, LOCALIDADES, 'IGUAL', 'Localidade inválida', problemas),
		vendedor: cod(q.vendedor),
		transportadora: cod(q.transportadora),
		expedicao: cod(q.expedicao),
		danfe_impressa: simNao('danfe_impressa', 'Filtro "DANFE simplificado impresso"'),
		etiqueta_impressa: simNao('etiqueta_impressa', 'Filtro "etiqueta impressa"'),
		etiqueta_marketplace: simNao('etiqueta_marketplace', 'Filtro "etiqueta de marketplace"'),
		etiqueta_correios: simNao('etiqueta_correios', 'Filtro "etiqueta dos Correios"'),
		ordem: opcao(q.ordem, ORDENS, 'EMISSAO', 'Ordem inválida', problemas),
	};
	const limitado = ['texto', 'emissao_de', 'emissao_ate', 'vencimento_de', 'vencimento_ate', 'expedicao'].some((c) => f[c]);
	if (!problemas.length && !limitado) problemas.push('Informe um período de emissão ou de vencimento, a expedição ou o que procurar');
	conferirProblemas(problemas);
	return f;
}

/** Nome, cidade ou UF do destinatário: cliente (C) ou, na nota de fornecedor, o fornecedor (F). */
const destinatario = (cliente, fornecedor) => `IF(N.CLI_FOR = 'F', F.${fornecedor}, C.${cliente})`;

/** Vencimento da 1ª parcela a receber da nota (sem ela, a emissão, como o desktop). */
const vencimento = (fin) => `IFNULL((SELECT MIN(CR.VENCIMENTO) FROM ${fin}.ct_receb CR
			WHERE CR.CHAVE_MVTO = N.CODIGO AND CR.PARCELA = 1 AND CR.PARCIAL = 'N' AND CR.AGRUP_ORIGEM = 0), N.DATA_EMISSAO)`;

// Etiqueta de marketplace gravada e a dos Correios já impressa (a nota pode ter mais de um código de rastreamento)
const existeMarketplace = (pri) => `EXISTS (SELECT 1 FROM ${pri}.etiqueta_nf_plug4market EM WHERE EM.NOTA_FISCAL_ID = N.CODIGO)`;
const existeCorreios = (pri) => `EXISTS (SELECT 1 FROM ${pri}.codigo_rastreamento R WHERE R.COD_NF = N.CODIGO AND R.ETIQUETA_CORREIO_IMPRESSA = 'S')`;

/**
 * Notas com o vencimento da 1ª parcela no período ou, sem parcela, emitidas nele. Parte das parcelas do período (índice em
 * VENCIMENTO), porque calcular o vencimento de cada nota da base levava perto de um minuto nas maiores.
 */
function notasDoVencimento(f, { pri, fin }) {
	const periodo = (coluna) => [f.vencimento_de && `${coluna} >= :vencimento_de`, f.vencimento_ate && `${coluna} <= :vencimento_ate`].filter(Boolean).join(' AND ');
	const primeiraParcela = "PARCELA = 1 AND PARCIAL = 'N' AND AGRUP_ORIGEM = 0";
	return `(SELECT CR.CHAVE_MVTO CODIGO FROM ${fin}.ct_receb CR WHERE ${periodo('CR.VENCIMENTO')} AND CR.CHAVE_MVTO > 0 AND ${primeiraParcela}
			UNION SELECT NV.CODIGO FROM ${pri}.cad_nf NV WHERE ${periodo('NV.DATA_EMISSAO')}
				AND NOT EXISTS (SELECT 1 FROM ${fin}.ct_receb CR WHERE CR.CHAVE_MVTO = NV.CODIGO AND ${primeiraParcela}))`;
}

/** Condições (N = cad_nf, S = series, C = cad_clie, F = cad_forn) e os parâmetros. */
function condicoes(f, { pri, fin }) {
	const { where, replacements } = condicaoTexto(f.texto, [destinatario('NOME', 'RAZAO_SOCIAL')], ['N.NUMERO_NF', 'N.CODIGO', 'N.PEDIDO']);
	const w = ["N.CANCELADA = 'N'", "N.ERRO_GRAV = 'N'", ...where];
	const r = { ...replacements };
	const comparar = (coluna, operador, campo) => { if (f[campo]) { w.push(`${coluna} ${operador} :${campo}`); r[campo] = f[campo]; } };
	comparar('N.FILIAL', '=', 'filial');
	comparar('N.DATA_EMISSAO', '>=', 'emissao_de');
	comparar('N.DATA_EMISSAO', '<=', 'emissao_ate');
	comparar('N.SERIE', '=', 'serie');
	comparar('N.VEND1', '=', 'vendedor');
	comparar('N.TRANSPORTADORA', '=', 'transportadora');
	if (f.transacao) { w.push('N.FILIAL = :transacao_filial AND N.TRANSACAO = :transacao'); r.transacao_filial = f.transacao.filial; r.transacao = f.transacao.codigo; }
	if (f.expedicao) { w.push(`N.CODIGO IN (SELECT FE.FATUR FROM ${pri}.fatur_exped FE WHERE FE.EXPED = :expedicao)`); r.expedicao = f.expedicao; }
	if (f.cidade || f.estado) {
		const partes = [];
		if (f.cidade) { partes.push(`IFNULL(${destinatario('CIDADE', 'CIDADE')}, '') = :cidade`); r.cidade = f.cidade; }
		if (f.estado) { partes.push(`IFNULL(${destinatario('ESTADO', 'ESTADO')}, '') = :estado`); r.estado = f.estado; }
		w.push(`${f.localidade === 'DIFERENTE' ? 'NOT ' : ''}(${partes.join(' AND ')})`);
	}
	if (f.danfe_impressa !== 'TODOS') w.push(`IFNULL(N.DANFE_SIMPLIFICADA_IMPRESSA, 'N') = '${f.danfe_impressa}'`);
	if (f.etiqueta_impressa !== 'TODOS') w.push(`IFNULL(N.ETIQUETA_IMPRESSA, 'N') = '${f.etiqueta_impressa}'`);
	if (f.etiqueta_marketplace !== 'TODOS') w.push(`${f.etiqueta_marketplace === 'N' ? 'NOT ' : ''}${existeMarketplace(pri)}`);
	if (f.etiqueta_correios !== 'TODOS') w.push(`N.CODIGO IN (SELECT R.COD_NF FROM ${pri}.codigo_rastreamento R WHERE R.COD_NF > 0 AND IFNULL(R.ETIQUETA_CORREIO_IMPRESSA, 'N') = '${f.etiqueta_correios}')`);
	// O período do vencimento entra como JOIN (subconsulta no FROM), não no WHERE
	let join = '';
	if (f.vencimento_de || f.vencimento_ate) {
		join = `JOIN ${notasDoVencimento(f, { pri, fin })} NOTAS_VENC ON NOTAS_VENC.CODIGO = N.CODIGO`;
		if (f.vencimento_de) r.vencimento_de = f.vencimento_de;
		if (f.vencimento_ate) r.vencimento_ate = f.vencimento_ate;
	}
	return { join, sql: w.join('\n\t\tAND '), replacements: r };
}

const ordem = (f) => ORDEM_SQL[f.ordem];

module.exports = { LOCALIDADES, SIM_NAO, ORDENS, filtros, condicoes, ordem, destinatario, vencimento, existeMarketplace, existeCorreios };
