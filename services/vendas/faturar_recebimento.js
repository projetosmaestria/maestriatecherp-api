const b = require('../financeiro/baixa/banco');
const faturarPedido = require('./faturar_pedido');
const gravacaoPedido = require('./faturar_pedido/gravacao');
const dadosPedido = require('./faturar_pedido/dados');
const previaPedido = require('./faturar_pedido/previa');
const recebimentos = require('./ordem_faturamento/recebimentos');
const fr = require('./ordem_faturamento/faturar_regras');

/*
 * Recebimentos > Mais ações > Gerar faturamento (u_consultaReceber.pas popGerarFaturamento e FuncoesVendas.pas
 * FaturarPeloRecebimento l. 19287): a nota de um título recebido, vindo da parcela de um pedido ou contrato, sem passar
 * por uma ordem de faturamento. A conta é a mesma da ordem de recebimentos (ordem_faturamento/recebimentos.js): os
 * produtos e serviços da parcela no valor recebido, sem movimentar o estoque e sem gerar outro título — o recebido fica
 * ligado à nota (ct_receb.CHAVE_MVTO) e a parcela, marcada como faturada (par_orca.FATURADO).
 *
 * Só com empresas.FATURAR_AO_RECEBER_PARCELA = 'S' na empresa do título. Diferença de propósito do desktop (decisão 13 de
 * 22/12/2026): o pedido não passa para "faturado" a cada parcela. A exclusão e o cancelamento da nota reconhecem o título
 * pelos vínculos sem quantidade (faturar_pedido/estorno.js condicaoNotaDoTitulo) e só desligam o título.
 */

const num = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const sn = (v) => texto(v).toUpperCase() === 'S';
const erro = (status, msg, extra) => new gravacaoPedido.ErroFaturar(status, msg, [msg], extra);

/** O título com a parcela, o pedido e o parâmetro da empresa (FOR UPDATE no título dentro da transação). Null = não existe. */
async function ler(codigo, t = null, { travar = false } = {}) {
	const [r] = await b.consultar(`SELECT CR.CODIGO TITULO, IFNULL(CR.DOCUMENTO, '') DOCUMENTO, CR.FILIAL FILIAL_TITULO, CR.VALOR, IFNULL(CR.VALOR_PAGO, 0) VALOR_PAGO,
			IFNULL(CR.CHAVE_MVTO, 0) CHAVE_MVTO, IFNULL(CR.AGRUP_DESTINO, 0) AGRUP_DESTINO, IFNULL(CR.PARCELA_ID, 0) PARCELA_LIGADA, DATE_FORMAT(CR.DATA_PGTO, '%Y-%m-%d') DATA_PGTO,
			PO.CODIGO PARCELA_ID, PO.PARCELA, IFNULL(PO.ORDEM_FATUR, 0) ORDEM_FATUR, O.CODIGO, O.TIPO, O.SITUACAO, O.FILIAL, O.CLIENTE, O.TRANSACAO, O.SERIE,
			IFNULL(NULLIF(O.CODIGO_RESPONSAVEL_FINANCEIRO, 0), O.CLIENTE_FINANC) RESPONSAVEL, E.FATURAR_AO_RECEBER_PARCELA FATURAR, E.SISTEMA
		FROM ${b.FIN()}.ct_receb CR
		LEFT JOIN ${b.PRI()}.par_orca PO ON PO.CODIGO = CR.PARCELA_ID AND CR.PARCELA_ID > 0
		LEFT JOIN ${b.PRI()}.cad_orca O ON O.CODIGO = PO.ORCAMENTO
		LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = CR.FILIAL
		WHERE CR.CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: num(codigo) }, t);
	return r || null;
}

/** Motivo que impede faturar o título ('' = pode). Pura. */
function motivo(l) {
	const doc = texto(l.DOCUMENTO) || num(l.TITULO);
	if (!sn(l.FATURAR)) return 'A empresa do título não fatura ao receber a parcela. Ligue "Faturar ao receber a parcela" em Empresas > Parâmetros da empresa > Contas a receber.';
	if (!num(l.PARCELA_ID) || !num(l.CODIGO)) return `O título ${doc} não veio da parcela de um pedido ou contrato.`;
	if (num(l.AGRUP_DESTINO) > 0) return `O título ${doc} foi agrupado em outro: fature o pedido pela tela de pedidos.`;
	const m = fr.motivoTitulo({ ...l, NOTA_DA_ORDEM: 0 });
	if (m) return m.replace('entram na ordem de recebimentos', 'são faturados pelo recebimento');
	if (num(l.ORDEM_FATUR) > 0) return `A parcela está na ordem de faturamento ${num(l.ORDEM_FATUR)}: fature pela ordem.`;
	return '';
}

/** Depois da baixa de um título: { titulo, pedido, contrato, valor } quando a tela deve oferecer a nota; senão null. */
async function oferta(codigo) {
	const l = await ler(codigo);
	if (!l || motivo(l)) return null;
	return { titulo: num(l.TITULO), pedido: num(l.CODIGO), contrato: texto(l.TIPO) === '4', valor: fr.valorDoTitulo(l) };
}

/** Pedido ou contrato que originou o título (atalho "Contrato de origem"). Null = título inexistente. */
async function origem(codigo) {
	const l = await ler(codigo);
	if (!l) return null;
	const contrato = texto(l.TIPO) === '4';
	const impede = motivo(l);
	return {
		pedido: num(l.CODIGO) || null, contrato, parcela: num(l.PARCELA) || null, escola: texto(l.SISTEMA).toUpperCase() === 'E',
		mensagem: num(l.CODIGO) ? '' : 'O recebimento selecionado não foi gerado a partir de um contrato.',
		faturar: { pode: !impede, motivo: impede },
	};
}

/** O que a empresa usa e a nota pelo recebimento não faz pelo SAX Web (as mesmas travas da ordem de recebimentos). */
async function foraDoEscopo(l, serie, t = null) {
	const [parametros] = await b.consultar(`SELECT * FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	const motivos = fr.foraDoEscopo({ SERIE: serie && serie.CODIGO }, { parametros, serie, pedidos: [l] });
	return motivos.length ? `Este título não pode ser faturado pelo MaestriaTech: ${motivos.join('; ')}. Fature no MaestriaTech desktop.` : '';
}

const opcoesNucleo = { aceitaContrato: true, recebimento: true };
const ordemDe = (corpo) => ({ TRANSACAO: num(corpo.transacao), DESTINATARIO_NOTA: texto(corpo.destinatario).toUpperCase() === 'RESPONSAVEL' ? 'RESPONSAVEL' : 'CLIENTE' });

/**
 * O que a janela mostra: título, pedido, destinatários, transações, séries com o número e os itens com o valor da nota.
 * `pendencia` = o que impede com a transação e o destinatário escolhidos (a janela mostra e não deixa gravar).
 */
async function previa(codigo, { req, transacao = 0, destinatario = '' } = {}) {
	const l = await ler(codigo);
	if (!l) return null;
	const m = motivo(l);
	if (m) throw erro(409, m);
	const base = await previaPedido.montar(num(l.CODIGO), { req, transacao });
	if (!base) throw erro(404, 'Pedido do título não encontrado.');
	const responsavel = num(l.RESPONSAVEL) !== num(l.CLIENTE) ? num(l.RESPONSAVEL) : 0;
	const nomes = await dadosPedido.nomesClientes([num(l.CLIENTE), responsavel].filter(Boolean));
	const corpo = { transacao: base.transacao ? base.transacao.codigo : 0, destinatario };
	const r = {
		titulo: { codigo: num(l.TITULO), documento: texto(l.DOCUMENTO), valor: fr.valorDoTitulo(l), data_pagamento: l.DATA_PGTO, parcela: num(l.PARCELA) },
		pedido: { codigo: num(l.CODIGO), contrato: texto(l.TIPO) === '4', serie: num(l.SERIE) },
		destinatarios: [
			{ valor: 'CLIENTE', nome: nomes.get(num(l.CLIENTE)) || `Cliente ${num(l.CLIENTE)}` },
			...(responsavel ? [{ valor: 'RESPONSAVEL', nome: nomes.get(responsavel) || `Cliente ${responsavel}` }] : []),
		],
		destinatario: ordemDe(corpo).DESTINATARIO_NOTA,
		transacoes: base.transacoes, transacao: base.transacao, series: base.series, itens: [], pendencia: await foraDoEscopo(l, null),
	};
	if (r.pendencia || !r.transacao) return { ...r, pendencia: r.pendencia || 'Não há transação de venda liberada para você nesta empresa.' };
	try {
		const d = await dadosPedido.carregar(num(l.CODIGO));
		await recebimentos.ajustarRecebimento(d, ordemDe(corpo), l);
		const linha = (tipo) => (i) => ({
			tipo, sequencia: num(i.SEQUENCIA), descricao: texto(tipo === 'P' ? i.DESCRICAO_PRODUTO : i.DESCRICAO_SERVICO), quantidade: num(i.QUANTIDADE),
			valor: fr.arred(num(i.UNITARIO) * num(i.QUANTIDADE) - num(i.DESCONTO)),
		});
		r.itens = [...d.produtos.map(linha('P')), ...d.servicos.map(linha('S'))];
	} catch (e) {
		if (!(e instanceof gravacaoPedido.ErroFaturar)) throw e;
		r.pendencia = fr.motivoDoErro(e);
	}
	return r;
}

/** Grava a nota do título. corpo: { transacao, serie, numero_nf?, plano?, destinatario?, liberar_credito?, observacoes? }. */
async function faturar(codigo, corpo = {}, { req } = {}) {
	const l = await ler(codigo);
	if (!l) throw erro(404, 'Título não encontrado.');
	const m = motivo(l);
	if (m) throw erro(409, m);
	const contexto = {};
	const ganchos = {
		...opcoesNucleo,
		async aoCarregar(t, ds) {
			// De novo com o título travado: dois cliques, a baixa estornada ou a parcela posta numa ordem no meio do caminho
			const atual = await ler(codigo, t, { travar: true });
			const impede = atual ? motivo(atual) : 'O título não existe mais.';
			if (impede) throw erro(409, impede);
			const serie = num(corpo.serie) ? await dadosPedido.serie(num(corpo.serie), t) : null;
			const fora = await foraDoEscopo(atual, serie, t);
			if (fora) throw erro(422, fora);
			if (!num(corpo.transacao)) throw erro(422, 'Escolha a transação do faturamento.');
			Object.assign(contexto, await recebimentos.ajustarRecebimento(ds[0], ordemDe(corpo), atual, { transaction: t }));
		},
		async titulos() {
			return {
				titulos: [{ codigo: num(l.TITULO), cliente: num(l.CLIENTE), parcela: num(l.PARCELA), valor: contexto.valor, documento: texto(l.DOCUMENTO), ligado: true }],
				regerada: false, avisos: [`O título ${texto(l.DOCUMENTO) || num(l.TITULO)} (já recebido) foi ligado à nota, sem gerar outro.`],
			};
		},
		async aposGravar(t, { nota, total }) {
			recebimentos.conferirTotal(contexto, total);
			await b.executar(`UPDATE ${b.FIN()}.ct_receb SET CHAVE_MVTO = :nota WHERE CODIGO = :titulo AND IFNULL(CHAVE_MVTO, 0) = 0`, { nota, titulo: num(l.TITULO) }, t);
			await b.executar(`UPDATE ${b.PRI()}.par_orca SET FATURADO = 'S' WHERE CODIGO = :parcela`, { parcela: num(l.PARCELA_ID) }, t);
		},
	};
	const pedido = num(l.CODIGO);
	const { transacao, serie, numero_nf, plano, observacoes, liberar_credito } = corpo;
	const r = await faturarPedido.faturar([pedido], { transacao, serie, numero_nf, plano, observacoes, liberar_credito }, { req, ganchos });
	return { ...r, titulo: num(l.TITULO), documento: texto(l.DOCUMENTO), pedido };
}

module.exports = { ler, motivo, oferta, origem, previa, faturar };
