const b = require('./banco');

/*
 * Comprovante de pagamento do recebimento (desktop: Cobrança > Comprovante de Pagamento, relatorioComprovanteReceb80col.fr3)
 * e dados do recibo personalizado: os títulos recebidos juntos (mesmo COD_BAIXA, que é único entre as cinco tabelas de
 * vínculo), as formas de pagamento, o troco e as parcelas do cliente ainda em aberto. Só leitura.
 *
 * O comprovante vai para o cliente: só entram os títulos do mesmo cliente do título aberto (uma baixa em lote pode juntar
 * clientes diferentes) e, para quem emite, só os de empresas liberadas e visíveis no contas a receber. Quando algum
 * lançamento é dividido com um título que ficou de fora, os valores das formas não aparecem (só os nomes), para não
 * mostrar um total que não é do cliente.
 */

const n = (v) => Number(v) || 0;
const t = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const FIN = () => b.FIN();
const TABELAS = {
	conta: ['contas_mvtos', 'MVTO_CONTA'], caixa: ['caixas_mvtos', 'MVTO_CAIXA'], cheque: ['contas_cheques', 'CHEQ_EMIT_RECEB'],
	credito: ['contas_cred', 'CREDITO'], creditoCaixa: ['caixas_cred', 'CREDITO'],
};

/** COD_BAIXA do título (0 quando a baixa não deixou vínculo, ex.: só cartão). */
async function codigoDaBaixa(codigo) {
	const linhas = await b.consultar(Object.values(TABELAS).map(([tab]) => `SELECT MAX(COD_BAIXA) cod FROM ${FIN()}.${tab} WHERE CT_PAGAR_RECEB = :codigo AND PAGAR_RECEB = 'R'`).join(' UNION ALL '), { codigo });
	return Math.max(0, ...linhas.map((l) => n(l.cod)));
}

/** Códigos dos títulos da baixa (sem COD_BAIXA, os que dividem os mesmos cartões). */
async function titulosDaBaixa(codigo, codBaixa) {
	const porBaixa = codBaixa ? await b.consultar(Object.values(TABELAS).map(([tab]) => `SELECT CT_PAGAR_RECEB c FROM ${FIN()}.${tab} WHERE COD_BAIXA = :codBaixa AND PAGAR_RECEB = 'R'`).join(' UNION '), { codBaixa }) : [];
	const porCartao = await b.consultar(`SELECT DISTINCT y.CT_RECEB c FROM ${FIN()}.contas_cartoes x JOIN ${FIN()}.contas_cartoes y ON y.CARTAO = x.CARTAO WHERE x.CT_RECEB = :codigo AND x.CARTAO > 0`, { codigo });
	return [...new Set([codigo, ...porBaixa.map((l) => n(l.c)), ...porCartao.map((l) => n(l.c))])].filter(Boolean);
}

const soma = (lista, f = (x) => x.valor) => b.r2(lista.reduce((s, x) => s + n(f(x)), 0));

/**
 * Formas de pagamento a partir dos lançamentos da baixa. `m`: { caixa, conta, cheques, cartoes, creditos }; pago = soma do
 * valor pago dos títulos. No caixa valem os lançamentos do caixa (o Pix também entra na conta, sem contar duas vezes).
 */
function formas(m, pago) {
	const lista = [];
	const por = (tipo, especie) => soma(m.caixa.filter((x) => x.tipo === tipo && x.especie === especie));
	const acrescentar = (forma, valor, detalhe = '') => { if (valor > 0) lista.push({ forma, valor: b.r2(valor), detalhe }); };
	const troco = m.caixa.length ? por('D', 'S') : soma(m.conta.filter((x) => x.tipo === 'D' && x.troco));
	const cartoes = soma(m.cartoes);
	const cheques = soma(m.cheques);
	const usado = soma(m.creditos.filter((x) => x.tipo === 'D')) || por('D', 'T');
	const gerado = soma(m.creditos.filter((x) => x.tipo === 'C')) || por('C', 'T');
	let dinheiro = m.caixa.length ? por('C', 'D') : b.r2(soma(m.conta.filter((x) => x.tipo === 'C')) - soma(m.conta.filter((x) => x.tipo === 'D' && !x.troco)));
	const pix = por('C', 'X');
	const nomeCartoes = [...new Set(m.cartoes.map((x) => t(x.nome)).filter(Boolean))].join(', ');
	const vCartao = cartoes || por('C', 'C');
	const vCheque = cheques || por('C', 'R');
	// Dinheiro gravado já sem o troco (baixas antigas do desktop): soma o troco de volta, como o relatório do desktop
	const total = b.r2(dinheiro + pix + vCartao + vCheque + usado);
	if (troco > 0 && Math.abs(total - b.r2(pago + gerado)) < 0.01) dinheiro = b.r2(dinheiro + troco);
	const contas = [...new Set(m.conta.map((x) => t(x.conta)).filter(Boolean))].join(', ');
	if (m.caixa.length) acrescentar('Dinheiro', dinheiro); else acrescentar('Dinheiro ou depósito em conta', dinheiro, contas);
	acrescentar('Pix', pix);
	acrescentar('Cartão', vCartao, nomeCartoes);
	acrescentar('Cheque', vCheque, m.cheques.map((x) => `nº ${t(x.numero)}${x.vencimento ? ` para ${b.dataValida(x.vencimento).split('-').reverse().join('/')}` : ''}`).join(', '));
	acrescentar('Crédito do cliente', usado);
	return { formas: lista, troco, credito_gerado: gerado };
}

/** Lançamentos da baixa ligados aos títulos mostrados. */
async function lancamentos(codigos, codBaixa) {
	const r = { codigos, codBaixa };
	const vinculo = ([tab, col], alvo) => `JOIN (SELECT DISTINCT ${col} id FROM ${FIN()}.${tab} WHERE COD_BAIXA = :codBaixa AND PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (:codigos)) v ON v.id = ${alvo}.CODIGO`;
	const seHouver = (sql) => (codBaixa ? b.consultar(sql, r) : []);
	const [caixa, conta, cheques, c1, c2, cartoes] = await Promise.all([
		seHouver(`SELECT m.CODIGO id, m.CREDITO_DEBITO tipo, m.TIPO_RECEBIMENTO especie, m.VALOR valor, TRIM(cx.NOME) caixa FROM ${FIN()}.mv_caixa m ${vinculo(TABELAS.caixa, 'm')}
			LEFT JOIN ${FIN()}.mov_caixa mc ON mc.CODIGO = m.COD_MOVCAIXA LEFT JOIN ${FIN()}.ct_mvto cx ON cx.CODIGO = mc.COD_CX`),
		seHouver(`SELECT m.CODIGO id, m.CREDITO_DEBITO tipo, m.VALOR valor, (UPPER(LEFT(LTRIM(m.HISTORICO), 5)) = 'TROCO') troco, TRIM(c.NOME) conta FROM ${FIN()}.mv_conta m ${vinculo(TABELAS.conta, 'm')}
			LEFT JOIN ${FIN()}.ct_mvto c ON c.CODIGO = m.CONTA`),
		seHouver(`SELECT m.CODIGO id, m.VALOR valor, TRIM(m.NUM_CHEQUE) numero, m.VENCIMENTO vencimento FROM ${FIN()}.cheques m ${vinculo(TABELAS.cheque, 'm')}`),
		seHouver(`SELECT m.CODIGO id, m.CREDITO_DEBITO tipo, m.VALOR valor FROM ${FIN()}.cred_clie m ${vinculo(TABELAS.credito, 'm')}`),
		seHouver(`SELECT m.CODIGO id, m.CREDITO_DEBITO tipo, m.VALOR valor FROM ${FIN()}.cred_clie m ${vinculo(TABELAS.creditoCaixa, 'm')}`),
		b.consultar(`SELECT m.CODIGO id, m.VALOR_BRUTO valor, (SELECT TRIM(c.NOME) FROM ${FIN()}.ct_cartao c WHERE c.CARTAO = m.CARTAO AND c.CONTA = m.CONTA LIMIT 1) nome
			FROM ${FIN()}.cartao_mvtos m JOIN (SELECT DISTINCT CARTAO id FROM ${FIN()}.contas_cartoes WHERE CT_RECEB IN (:codigos)) v ON v.id = m.CODIGO`, r),
	]);
	return { caixa, conta: conta.map((x) => ({ ...x, troco: n(x.troco) === 1 })), cheques, creditos: [...c1, ...c2], cartoes };
}

/** Algum lançamento dos títulos mostrados também é dos títulos que ficaram de fora? */
async function dividido(codigos, ocultos, codBaixa) {
	if (!ocultos.length) return false;
	const r = { codigos, ocultos, codBaixa };
	const partes = codBaixa ? Object.values(TABELAS).map(([tab, col]) => `(SELECT 1 ok FROM ${FIN()}.${tab} a JOIN ${FIN()}.${tab} o ON o.${col} = a.${col} AND o.PAGAR_RECEB = 'R' AND o.CT_PAGAR_RECEB IN (:ocultos)
		WHERE a.COD_BAIXA = :codBaixa AND a.PAGAR_RECEB = 'R' AND a.CT_PAGAR_RECEB IN (:codigos) LIMIT 1)`) : [];
	partes.push(`(SELECT 1 ok FROM ${FIN()}.contas_cartoes a JOIN ${FIN()}.contas_cartoes o ON o.CARTAO = a.CARTAO AND o.CT_RECEB IN (:ocultos) WHERE a.CT_RECEB IN (:codigos) LIMIT 1)`);
	return (await b.consultar(partes.join(' UNION ALL '), r)).length > 0;
}

const linhaTitulo = (x) => ({
	codigo: n(x.CODIGO), documento: t(x.DOCUMENTO), parcela: n(x.PARCELA), emissao: b.dataValida(x.DATA_LANCAMENTO), vencimento: b.dataValida(x.VENCIMENTO),
	valor: b.r2(x.VALOR), juros: b.r2(x.JUROS), multa: b.r2(x.VALOR_MULTA), acrescimo: b.r2(x.ACRESCIMO), desconto: b.r2(x.DESCONTO), valor_pago: b.r2(x.VALOR_PAGO),
	data_pagamento: b.dataValida(x.DATA_PGTO), historico: t(x.HISTORICO), filial: n(x.FILIAL), cliente: n(x.CLIENTE),
});
const MAX_ABERTAS = 30;

/**
 * Comprovante da baixa do título (linha de ct_receb em maiúsculas, já conferida pela visibilidade).
 * visivel(linha): o usuário pode ver o título; condicaoAbertas: SQL da visibilidade das parcelas em aberto (apelido r).
 */
async function montar(titulo, { visivel = () => true, condicaoAbertas = '' } = {}) {
	const codigo = n(titulo.CODIGO);
	const codBaixa = await codigoDaBaixa(codigo);
	const todos = await b.consultar(`SELECT * FROM ${FIN()}.ct_receb WHERE CODIGO IN (:l) ORDER BY VENCIMENTO, CODIGO`, { l: await titulosDaBaixa(codigo, codBaixa) });
	// Os originadores de um agrupamento têm os mesmos lançamentos do título agrupado: não entram (desktop: AGRUP_DESTINO = 0)
	const daBaixa = todos.filter((x) => n(x.AGRUP_DESTINO) === 0 || n(x.CODIGO) === codigo);
	const proprio = n(titulo.AGRUP_DESTINO) > 0;
	const doCliente = daBaixa.filter((x) => (proprio ? n(x.CODIGO) === codigo : n(x.CLIENTE) === n(titulo.CLIENTE)));
	const mostrados = doCliente.filter((x) => n(x.CODIGO) === codigo || visivel(x));
	const codigos = mostrados.map((x) => n(x.CODIGO));
	const ocultos = daBaixa.map((x) => n(x.CODIGO)).filter((c) => !codigos.includes(c));
	const titulos = mostrados.map(linhaTitulo);
	const totais = {
		valor: soma(titulos), juros: soma(titulos, (x) => x.juros + x.multa + x.acrescimo), desconto: soma(titulos, (x) => x.desconto), pago: soma(titulos, (x) => x.valor_pago),
	};
	const exato = !(await dividido(codigos, ocultos, codBaixa));
	const mov = await lancamentos(codigos, codBaixa);
	const f = formas(mov, totais.pago);
	const abertas = await b.consultar(`SELECT r.CODIGO codigo, TRIM(r.DOCUMENTO) documento, r.PARCELA parcela, r.VENCIMENTO vencimento, r.VALOR valor FROM ${FIN()}.ct_receb r
		WHERE r.CLIENTE = :cliente AND IFNULL(r.VALOR_PAGO, 0) = 0 AND (r.DATA_PGTO IS NULL OR r.DATA_PGTO <= '1900-01-01') AND IFNULL(r.AGRUP_DESTINO, 0) = 0
		AND IFNULL(r.PROVISAO, 'N') <> 'S' ${condicaoAbertas} ORDER BY r.VENCIMENTO, r.PARCELA, r.CODIGO`, { cliente: n(titulo.CLIENTE) });
	return {
		codigo, cod_baixa: codBaixa, filial: n(titulo.FILIAL), cliente: n(titulo.CLIENTE), data: b.dataValida(titulo.DATA_PGTO),
		caixa: [...new Set(mov.caixa.map((x) => t(x.caixa)).filter(Boolean))].join(', '),
		titulos, totais, valores_formas: exato,
		formas: exato ? f.formas : f.formas.map((x) => ({ forma: x.forma, valor: null, detalhe: '' })),
		troco: exato ? f.troco : 0, credito_gerado: exato ? f.credito_gerado : 0,
		// Títulos do próprio cliente que o usuário não pode ver
		parcial: doCliente.length > mostrados.length,
		em_aberto: { quantidade: abertas.length, valor: soma(abertas), titulos: abertas.slice(0, MAX_ABERTAS).map((x) => ({ codigo: n(x.codigo), documento: t(x.documento), parcela: n(x.parcela), vencimento: b.dataValida(x.vencimento), valor: b.r2(x.valor) })) },
	};
}

module.exports = { montar, codigoDaBaixa, formas };
