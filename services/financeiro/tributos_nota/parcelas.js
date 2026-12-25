const b = require('../../fiscal/tributacao/banco');
const { repartir } = require('../../vendas/nota_saida_nucleo/regras');
const { totalDasParcelas } = require('../../vendas/nota_saida/regras');
const rateio = require('../rateio');

/*
 * Parcelas da nota quando a alteração dos tributos muda o total (decisões 5 e 6 de docs/faturamento_saida/04_alterar_tributos.md;
 * RecalculaParcelas de VENDAS/AltTributos.pas): refaz os títulos a receber só se nenhum foi recebido, tem boleto ou está
 * em remessa; senão a alteração inteira é recusada (409). Contas a pagar da nota nunca mudam: só o aviso da diferença.
 */

const num = (v) => Number(v) || 0;
const r2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const moeda = (v) => `R$ ${num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const executar = (sql, repl, t) => t.sequelize.query(sql, { replacements: repl, transaction: t });

/** Por que o título impede refazer as parcelas ('' se não impede). Pura. */
function motivoDoTitulo(x) {
	if (num(x.VALOR_PAGO) > 0 || texto(x.PAGO_EM)) return 'já foi recebido';
	if (texto(x.PARCIAL) === 'S') return 'teve recebimento parcial';
	if (texto(x.EM_REMESSA) === 'S') return 'está em remessa no banco';
	if (texto(x.NUM_BLOQUETO) || num(x.BOLETO_API) || texto(x.BOLETO_WEB)) return 'tem boleto';
	if (num(x.CONTA_DESCONTO) > 0) return 'foi descontado no banco';
	if (num(x.AGRUP_DESTINO) > 0) return 'foi agrupado ou tem responsável financeiro';
	return '';
}

/**
 * Valores novos dos títulos (pura). Parcelas como a regra da empresa ("Cobrança do frete") geraria: a mesma regra com o
 * total novo. Parcelas combinadas de outro jeito: mantém a proporção entre elas. Os centavos ficam na última.
 */
function novosValores(valores, totalAntes, totalDepois, { cobrancaFrete = 0, extrasAntes = {}, extrasDepois = {} } = {}) {
	const pelaRegra = repartir(totalAntes, valores.length, { cobrancaFrete, extras: extrasAntes });
	if (valores.every((v, i) => Math.abs(num(v) - pelaRegra[i]) < 0.015)) return repartir(totalDepois, valores.length, { cobrancaFrete, extras: extrasDepois });
	const novos = valores.map((v) => r2((num(v) * totalDepois) / totalAntes));
	novos[novos.length - 1] = r2(totalDepois - novos.slice(0, -1).reduce((s, v) => s + v, 0));
	return novos;
}

const extrasDe = (nf) => ({
	frete: num(nf.VALOR_FRETE), seguro: num(nf.VALOR_SEGURO), outras: num(nf.VALOR_OUTRAS_DESPESAS), st: num(nf.VALOR_ICMS_SUB), ipi: num(nf.VALOR_IPI), icmsRecolhido: num(nf.VALOR_ICMS_REC),
});

/** Situação do boleto do SAX Web de cada título (cobrança registrada), se a empresa usa. */
async function boletosWeb(codigos) {
	const mapa = await require('../cobranca_bancaria').situacaoDosTitulos(codigos); // eslint-disable-line global-require
	return new Map([...mapa].filter(([, x]) => ['PENDENTE', 'ENVIADO', 'REGISTRADO', 'LIQUIDADO'].includes(texto(x.situacao))).map(([k, x]) => [k, texto(x.situacao)]));
}

/**
 * O que acontece com as parcelas se a nota passar de `antes` para `depois` (linhas de cad_nf). Sem gravar.
 * @returns {{ acao: 'nenhuma'|'refazer'|'impedida'|'avisar', mensagem, titulos: { codigo, documento, parcela, antes, depois }[] }}
 */
async function planejar(t, antes, depois, { travar = false } = {}) {
	const nada = { acao: 'nenhuma', mensagem: '', titulos: [] };
	const alvo = (nf) => totalDasParcelas(num(nf.TOTAL_NF), {
		totalNf: antes.TR_TOTAL_NF, produtosLiquido: num(antes.TOTAL_PRODUTOS) - num(antes.DESC_PROD), servicosLiquido: num(antes.TOTAL_SERVICOS) - num(antes.DESC_SERV),
	});
	const de = alvo(antes);
	const para = alvo(depois);
	if (Math.abs(de - para) < 0.005) return nada;
	const chave = { nota: num(antes.CODIGO), pessoa: num(antes.CODIGO_CLI_FOR) };
	if (texto(antes.CLI_FOR) === 'F') {
		const [x] = await b.consultar(`SELECT COUNT(*) QTD, IFNULL(SUM(VALOR), 0) VALOR FROM ${b.FIN()}.ct_pagar WHERE CHAVE_MVTO = :nota AND FORNECEDOR = :pessoa AND IFNULL(AGRUP_ORIGEM, 0) = 0`, chave, t);
		if (!num(x && x.QTD)) return nada;
		return { ...nada, acao: 'avisar', mensagem: `O total da nota passa de ${moeda(antes.TOTAL_NF)} para ${moeda(depois.TOTAL_NF)}, e as contas a pagar dela somam ${moeda(x.VALOR)}. Os títulos não mudam: confira-os em Financeiro > Pagamentos.` };
	}
	if (texto(antes.TIPO_TRANSACAO) === 'D') return nada;
	const titulos = await b.consultar(`SELECT CODIGO, TRIM(DOCUMENTO) DOCUMENTO, PARCELA, VALOR, VALOR_PAGO, IF(DATA_PGTO > '1900-01-01', DATE_FORMAT(DATA_PGTO, '%Y-%m-%d'), '') PAGO_EM, PARCIAL,
			EM_REMESSA, TRIM(IFNULL(NUM_BLOQUETO, '')) NUM_BLOQUETO, IF(IFNULL(TRIM(BOLETO_API_ID), '') <> '' OR DATA_REGISTRO_BOLETO_API > '1900-01-01', 1, 0) BOLETO_API,
			CONTA_DESCONTO, AGRUP_DESTINO, MOEDA_ID, indice_moeda
		FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota AND CLIENTE = :pessoa AND IFNULL(AGRUP_ORIGEM, 0) = 0 ORDER BY PARCELA, CODIGO${travar ? ' FOR UPDATE' : ''}`, chave, t);
	if (!titulos.length) return nada;
	const web = await boletosWeb(titulos.map((x) => num(x.CODIGO)));
	const impedem = titulos.map((x) => ({ x, motivo: motivoDoTitulo({ ...x, BOLETO_WEB: web.get(num(x.CODIGO)) || '' }) })).filter((i) => i.motivo);
	const muda = `O total a receber passaria de ${moeda(de)} para ${moeda(para)}`;
	if (impedem.length) {
		return { ...nada, acao: 'impedida', mensagem: `${muda}, mas as parcelas não podem ser refeitas: ${impedem.map((i) => `${i.x.DOCUMENTO || `título ${i.x.CODIGO}`} ${i.motivo}`).join('; ')}. Nada foi alterado.` };
	}
	const soma = r2(titulos.reduce((s, x) => s + num(x.VALOR), 0));
	if (Math.abs(soma - de) >= 0.015) {
		return { ...nada, acao: 'impedida', mensagem: `${muda}, mas as parcelas somam ${moeda(soma)}: foram alteradas depois do faturamento. Acerte as parcelas em Financeiro > Recebimentos antes de mudar o total. Nada foi alterado.` };
	}
	if (!(para > 0)) return { ...nada, acao: 'impedida', mensagem: `${muda}: exclua os títulos antes. Nada foi alterado.` };
	const valores = novosValores(titulos.map((x) => num(x.VALOR)), de, para, { cobrancaFrete: antes.COBRANCA_FRETE, extrasAntes: extrasDe(antes), extrasDepois: extrasDe(depois) });
	if (valores.some((v) => !(v > 0))) return { ...nada, acao: 'impedida', mensagem: `${muda}, e uma das parcelas ficaria sem valor. Nada foi alterado.` };
	return {
		acao: 'refazer', mensagem: `As parcelas a receber passam de ${moeda(de)} para ${moeda(para)}, com os mesmos vencimentos.`,
		titulos: titulos.map((x, i) => ({ codigo: num(x.CODIGO), documento: x.DOCUMENTO, parcela: num(x.PARCELA), antes: r2(x.VALOR), depois: valores[i], indice: num(x.MOEDA_ID) ? num(x.indice_moeda) : 0 })),
	};
}

/** Grava os valores planejados (na transação da nota) e refaz o rateio de cada título. Devolve os logs. */
async function gravar(t, plano) {
	const logs = [];
	for (const x of plano.titulos.filter((i) => Math.abs(i.antes - i.depois) >= 0.005)) {
		await executar(`UPDATE ${b.FIN()}.ct_receb SET VALOR = :valor${x.indice > 0 ? ', VALOR_MOEDA_CONVERTIDO = :convertido' : ''} WHERE CODIGO = :codigo`,
			{ valor: x.depois, codigo: x.codigo, ...(x.indice > 0 ? { convertido: r2(x.depois / x.indice) } : {}) }, t);
		const r = await rateio.recalcular(t, 'R', x.codigo);
		logs.push({
			tabela: 'ct_receb', entidade: 'Conta a receber', registroId: x.codigo, acao: 'A', antes: { valor: moeda(x.antes) }, depois: { valor: moeda(x.depois) },
			rotulos: { valor: 'Valor' }, descricao: `${x.documento ? `doc. ${x.documento} - ` : ''}valor refeito pela alteração dos tributos da nota`,
		});
		if (r) logs.push(r.log);
	}
	return logs;
}

module.exports = { planejar, gravar, novosValores, motivoDoTitulo, moeda };
