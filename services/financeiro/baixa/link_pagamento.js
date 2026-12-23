const b = require('./banco');
const conta = require('./conta');
const titulo = require('./titulo');
const cartao = require('./cartao');
const credito = require('./credito');
const comissao = require('./comissao');

/*
 * Baixa de títulos a receber pagos por link de pagamento (XKEY Pagamentos, PIX Sicredi e BB Pay), portada do SAX desktop:
 *   - uBaixaTituloLinkPagamento.pas: título pago pelo link (avulso, parcela do link de um agrupamento e cada título da
 *     baixa direta). Valor pago = valor do título + juros − desconto do link; PROVISAO 'N', RECEBIMENTO_ANTECIPADO 'N',
 *     VALOR_ORIGINAL = valor; juros e desconto só são gravados quando maiores que zero.
 *       crédito/débito: recebíveis em cartao_mvtos + contas_cartoes (uBaixaCartaoLinkPagamento / lancarCartaoBaixa);
 *       demais: lançamento na conta do tipo de recebimento quando ele gera movimento de conta (MOVIMENTO_CONTA = 'S'),
 *               conciliado na data quando o parâmetro "conciliação automática na baixa" (CONCILIACAO_BAIXA) está ligado,
 *               com o saldo da conta e o vínculo contas_mvtos com o COD_BAIXA.
 *   - uLinkPagamentoOrcamento.pas: título gerado pelo link de um orçamento/pedido, já baixado, com o crédito antecipado
 *     do cliente quando o tipo de recebimento usa recebimento antecipado (USA_PAG_REC_ANTECIPADO = 'S').
 * Título já baixado não é baixado de novo (nova tentativa depois de falha, ou baixa feita por outra rotina).
 * Qualquer título em aberto pode gerar link (XKEY Pagamentos ou PIX Sicredi): ao ser pago, o título assume o tipo de
 * recebimento do link (tipoDoLink) antes da baixa, e é nele que a conta/cartão e as regras da baixa são lidas.
 *
 * Diferenças em relação ao desktop (correções):
 *   - tudo na transação de quem chama: uma falha desfaz o título e os lançamentos juntos (o desktop gravava o título e
 *     "desfazia" com outro UPDATE se o lançamento falhasse);
 *   - título gerado por agrupamento: os originadores recebem os mesmos vínculos da baixa (conta e cartão), como a baixa
 *     de recebimentos (o desktop ligava só o cartão);
 *   - a comissão do título é liberada como na baixa de recebimentos (parâmetros TIPO_PGTO_COMIS e LIBER_COMIS); a baixa
 *     pelo link do desktop não liberava.
 * O cartão vem resolvido por quem chama (escolha do usuário ou automática, services/financeiro/link_pagamento/cartao.js).
 */

const METODOS_CARTAO = ['CREDITO', 'DEBITO'];
const usaCartao = (link) => METODOS_CARTAO.includes(String(link.metodo || '').toUpperCase());

/** Título a receber com o tipo de recebimento (conta e regras da baixa). */
async function lerTitulo(t, codigo) {
	const [l] = await b.consultar(`
		SELECT R.CODIGO AS codigo, R.FILIAL AS filial, TRIM(R.DOCUMENTO) AS documento, R.CLIENTE AS cliente, R.VALOR AS valor,
		       IFNULL(R.VALOR_PAGO, 0) AS valor_pago, DATE_FORMAT(R.DATA_PGTO, '%Y-%m-%d') AS data_pagamento,
		       IFNULL(R.JUROS, 0) AS juros, IFNULL(R.DESCONTO, 0) AS desconto, R.CENTRO_CUSTO AS plano, R.DEPART AS centro,
		       IFNULL(R.AGRUP_ORIGEM, 0) AS agrup_origem, IFNULL(R.AGRUP_DESTINO, 0) AS agrup_destino, IFNULL(R.CHAVE_MVTO, 0) AS chave_mvto,
		       TRIM(C.NOME) AS cliente_nome, R.TIPO_RECEBIMENTO AS tipo_recebimento, TRIM(T.NOME) AS tipo_nome, IFNULL(T.CONTA, 0) AS conta,
		       IFNULL(T.MOVIMENTO_CONTA, 'N') AS movimento_conta, IFNULL(T.USA_PAG_REC_ANTECIPADO, 'N') AS antecipado
		  FROM ${b.FIN()}.ct_receb R
		  LEFT JOIN ${b.FIN()}.tip_rece T ON T.CODIGO = R.TIPO_RECEBIMENTO
		  LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = R.CLIENTE
		 WHERE R.CODIGO = :codigo FOR UPDATE`, { codigo: Number(codigo) || 0 }, t);
	return l ? { ...l, baixado: titulo.baixado(l) } : null;
}

/**
 * Tipo de recebimento que o título passa a ter quando é pago pelo link (0 = não muda):
 *   - PIX Sicredi: o tipo da cobrança (conta_receber_pix.PIX_TIPO_RECEBIMENTO_ID, o tipo cujos dados do Sicredi geraram o PIX);
 *   - BB Pay: o tipo usado na geração (gravado no link); no link do desktop, a mesma regra abaixo com tip_rece.BBPAY = 'S';
 *   - XKEY Pagamentos: o do próprio título quando ele já é marcado para o link (tip_rece.INCREAZY = 'S'); senão o primeiro
 *     tipo ativo marcado da filial do título. Sem tipo marcado na filial o título segue com o seu (o pagamento já aconteceu).
 */
async function tipoDoLink(t, link, tit) {
	if (Number(link.pix_id) > 0) {
		const [c] = await b.consultar(`SELECT IFNULL(PIX_TIPO_RECEBIMENTO_ID, 0) AS tipo FROM ${b.FIN()}.conta_receber_pix
			WHERE ID = :id AND PIX_TIPO = 'COBRANCA'`, { id: Number(link.pix_id) }, t);
		return Number(c && c.tipo) || 0;
	}
	if (Number(link.tipo_recebimento_id) > 0) {
		const [gravado] = await b.consultar(`SELECT CODIGO AS tipo FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, { c: Number(link.tipo_recebimento_id) }, t);
		if (gravado) return Number(gravado.tipo);
	}
	const [marcado] = await b.consultar(`SELECT CODIGO AS tipo FROM ${b.FIN()}.tip_rece
		WHERE ${link.bbpay ? 'BBPAY' : 'INCREAZY'} = 'S' AND IFNULL(ATIVO, 'S') <> 'N' AND (CODIGO = :atual OR FILIAL = :filial)
		ORDER BY (CODIGO = :atual) DESC, CODIGO LIMIT 1`, { atual: Number(tit.tipo_recebimento) || 0, filial: Number(tit.filial) || 0 }, t);
	return Number(marcado && marcado.tipo) || 0;
}

/** Conta da baixa do BB Pay: a do cartão "BB Pay" do tipo de recebimento; sem ela, a conta do tipo. */
async function contaDoBbpay(t, tipo) {
	const [l] = await b.consultar(`SELECT IFNULL(BBPAY_CONTA_PIXBOLETO, 0) AS conta FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND BBPAY = 'S'`, { c: Number(tipo) || 0 }, t);
	return Number(l && l.conta) || 0;
}

async function conciliarNaBaixa(t) {
	const [p] = await b.consultar(`SELECT CONCILIACAO_BAIXA AS c FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => [null]);
	return String((p && p.c) || '').toUpperCase() === 'S';
}

const r2dec = (v) => Math.round((Number(v) || 0) * 100) / 100;
function somarDias(iso, dias) {
	const d = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + (Number(dias) || 0));
	return d.toISOString().slice(0, 10);
}

/**
 * Recebíveis do cartão como lancarCartaoBaixa do desktop (sem banco): débito = um recebível com crédito no dia seguinte;
 * crédito pela administradora = um recebível no intervalo do cartão; crédito pela loja = um por parcela, bruto dividido
 * (a última leva a sobra), líquido = líquido total / parcelas, a cada intervalo. Líquido com 2 casas.
 */
function recebiveisCartao(c, { valor, parcelas, data }) {
	const bruto = r2dec(valor);
	const taxa = Number(c.taxa) || 0;
	const liquido = (v) => r2dec(v - (taxa * v) / 100);
	if (c.tipo === 'D') return [{ parcela: 1, bruto, liquido: liquido(bruto), taxa, vencimento: somarDias(data, 1) }];
	if (c.financiamento !== 'L') return [{ parcela: 1, bruto, liquido: liquido(bruto), taxa, vencimento: somarDias(data, c.intervalo) }];
	const n = Math.max(1, Math.floor(Number(parcelas) || 1));
	const liquidoParcela = r2dec(liquido(bruto) / n);
	const lista = [];
	let soma = 0;
	for (let k = 1; k <= n; k++) {
		const parte = k < n ? r2dec(bruto / n) : r2dec(bruto - soma);
		soma = r2dec(soma + parte);
		lista.push({ parcela: k, bruto: parte, liquido: liquidoParcela, taxa, vencimento: somarDias(data, (Number(c.intervalo) || 0) * k) });
	}
	return lista;
}

/** Lança os recebíveis do cartão do link para o título (TBaixaCartaoLinkPagamento.lancarCartao). Devolve os códigos. */
async function lancarCartao(t, { tit, cartaoId, link, valor, data }) {
	const c = await cartao.ler(t, cartaoId);
	if (!c) throw new b.ErroBaixa(409, `Cartão ${cartaoId} não encontrado no cadastro de cartões das contas.`);
	if (String(c.ativo).toUpperCase() === 'N') throw new b.ErroBaixa(409, `O cartão ${c.nome} está inativo no cadastro da conta.`);
	const esperado = String(link.metodo).toUpperCase() === 'DEBITO' ? 'D' : 'C';
	if (c.tipo !== esperado) throw new b.ErroBaixa(409, `O cartão ${c.nome} não é do tipo do pagamento (${String(link.metodo).toUpperCase() === 'DEBITO' ? 'débito' : 'crédito'}).`);
	if (Number(c.filial) > 0 && Number(tit.filial) > 0 && Number(c.filial) !== Number(tit.filial)) {
		throw new b.ErroBaixa(409, `O cartão ${c.nome} pertence à conta da empresa ${c.filial}, mas o título ${tit.documento} é da empresa ${tit.filial}.`);
	}
	const parcelas = esperado === 'D' ? 1 : Math.max(1, Number(link.parcelas_pagas) || 1);
	const historico = `Cartão cadastrado na baixa do documento N.º ${tit.documento} do cliente ${tit.cliente}-${tit.cliente_nome || ''}`;
	const mvtos = [];
	for (const p of recebiveisCartao(c, { valor, parcelas, data })) {
		const id = await cartao.inserir(t, c, p, { data, doc: link.nsu || '', autorizacao: '', historico });
		await cartao.vincular(t, { titulo: tit.codigo, mvto: id });
		mvtos.push(id);
	}
	if (String(c.integrar_conciliadora).toUpperCase() === 'S' && (await cartao.integracaoAtiva(t, c.filial))) {
		await cartao.pendenciaConciliadora(t, tit.codigo);
	}
	return { cartao: c, mvtos, parcelas };
}

/**
 * Baixa o título pago pelo link. Use dentro de b.comTravaCodBaixa e da transação de quem chama.
 * link: { id, metodo, nsu, parcelas_pagas }; cartaoId: cartão resolvido (crédito/débito); codBaixa: reservado pela trava.
 * Devolve { codigo, documento, valor_pago, destino: 'cartao'|'conta'|'sem_movimento', lancamento?, mvtos?, ja_baixado? }.
 */
async function baixarTitulo(t, { codigo, link, juros = 0, desconto = 0, cartaoId = 0, codBaixa, logs = [] }) {
	let tit = await lerTitulo(t, codigo);
	if (!tit) throw new b.ErroBaixa(404, `Título ${codigo} não encontrado para a baixa.`);
	if (tit.baixado) return { codigo: tit.codigo, documento: tit.documento, ja_baixado: true };
	if (Number(tit.agrup_destino) > 0) {
		throw new b.ErroBaixa(409, `O título ${tit.documento} foi substituído por um agrupamento/desmembramento e não pode ser baixado pelo link.`);
	}
	// qualquer título em aberto pode gerar o link: ao ser pago, ele assume o tipo de recebimento do link (conta e regras da baixa)
	const tipoAnterior = Number(tit.tipo_recebimento) || 0;
	const tipoNovo = await tipoDoLink(t, link, tit);
	if (tipoNovo > 0 && tipoNovo !== tipoAnterior) {
		await b.executar(`UPDATE ${b.FIN()}.ct_receb SET TIPO_RECEBIMENTO = :tipo WHERE CODIGO = :codigo`, { tipo: tipoNovo, codigo: tit.codigo }, t);
		logs.push(`TIPO DE RECEBIMENTO ALTERADO PELO LINK DE PAGAMENTO - Titulo: ${tit.codigo}; Link: ${link.id}; Tipo anterior: ${tipoAnterior}; Tipo do link: ${tipoNovo}`);
		tit = await lerTitulo(t, codigo);
	}
	if (link.bbpay) tit.conta = (await contaDoBbpay(t, tit.tipo_recebimento)) || tit.conta;
	const j = b.r2(juros);
	const d = b.r2(desconto);
	const valorPago = b.r2(Number(tit.valor) + j - d);
	if (!(valorPago > 0)) throw new b.ErroBaixa(409, `O valor a baixar do título ${tit.documento} ficou zerado (desconto maior que o valor).`);
	const comCartao = usaCartao(link);
	const geraMovimento = String(tit.movimento_conta).toUpperCase() === 'S';
	if (!comCartao && geraMovimento && !(Number(tit.conta) > 0)) {
		throw new b.ErroBaixa(409, `O tipo de recebimento do título ${tit.documento} gera movimento de conta, mas não tem conta informada no cadastro.`);
	}
	if (comCartao && !(Number(cartaoId) > 0)) throw new b.ErroBaixa(409, 'Informe o cartão do pagamento antes de baixar o título.');
	const hoje = b.agora().data;
	await titulo.gravarBaixa(t, 'R', tit.codigo, {
		data: hoje, valorPago, juros: j > 0 ? j : undefined, desconto: d > 0 ? d : undefined,
		extras: { RECEBIMENTO_ANTECIPADO: 'N', VALOR_ORIGINAL: b.r2(tit.valor) },
	});
	const resultado = { codigo: tit.codigo, documento: tit.documento, valor_pago: valorPago, destino: 'sem_movimento', tipo_recebimento: Number(tit.tipo_recebimento) || 0, tipo_anterior: tipoAnterior };
	if (comCartao) {
		const lanc = await lancarCartao(t, { tit, cartaoId, link, valor: valorPago, data: hoje });
		Object.assign(resultado, { destino: 'cartao', mvtos: lanc.mvtos, cartao_nome: lanc.cartao.nome });
		logs.push(`BAIXA POR CARTAO VIA LINK DE PAGAMENTO - Titulo: ${tit.codigo}; Link: ${link.id}; Metodo: ${String(link.metodo).toUpperCase()}; Parcelas: ${lanc.parcelas}; NSU: ${link.nsu || ''}; Cartao: ${cartaoId}; Valor: ${b.moeda(valorPago)}`);
	} else if (geraMovimento) {
		const historico = `Baixa via link de pagamento - Documento: ${tit.documento}; Valor: ${b.moeda(valorPago)}; Cliente: ${tit.cliente} ${tit.tipo_nome || ''}`;
		const lancamento = await conta.lancar(t, {
			conta: tit.conta, tipo: 'C', valor: valorPago, historico, plano: tit.plano, centro: tit.centro, data: hoje,
			conciliacao: (await conciliarNaBaixa(t)) ? hoje : '',
		});
		await titulo.vincularConta(t, { tipo: 'R', titulo: tit.codigo, lancamento, codBaixa, rateio: valorPago });
		Object.assign(resultado, { destino: 'conta', lancamento, conta: Number(tit.conta) });
	}
	if (Number(tit.agrup_origem) > 0) await titulo.vincularOriginadores(t, { titulo: tit.codigo, grupo: tit.agrup_origem, codBaixa });
	else await comissao.liberarNaBaixa(t, tit);
	logs.push(`BAIXA DE RECEBIMENTO VIA LINK DE PAGAMENTO - Cod.: ${tit.codigo}; Documento: ${tit.documento}; Valor Pago: ${b.moeda(valorPago)}; Data do Pgto.: ${b.dataBr(hoje)}`);
	return resultado;
}

/**
 * Gera e baixa o título do link de um orçamento/pedido (TLinkPagamentoOrcamento.efetivarPorSlug + baixarTitulo).
 * dados: { orcamento, filial, cliente, clienteNome, vendedor, tipoRecebimento, plano, centro, projeto, atividade, valor }.
 * Use dentro de b.comTravaCodBaixa e da transação de quem chama. Devolve { codigo, documento, destino, credito? }.
 */
async function gerarTituloDoOrcamento(t, { link, dados, cartaoId = 0, codBaixa, logs = [] }) {
	const [tipo] = await b.consultar(`SELECT TRIM(NOME) AS nome, IFNULL(CONTA, 0) AS conta, IFNULL(MOVIMENTO_CONTA, 'N') AS movimento,
		IFNULL(USA_PAG_REC_ANTECIPADO, 'N') AS antecipado FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, { c: Number(dados.tipoRecebimento) || 0 }, t);
	if (!tipo) throw new b.ErroBaixa(409, `Tipo de recebimento ${dados.tipoRecebimento} não encontrado.`);
	const comCartao = usaCartao(link);
	const movimenta = String(tipo.movimento).toUpperCase() === 'S';
	const antecipado = String(tipo.antecipado).toUpperCase() === 'S';
	if (!comCartao && movimenta && !(Number(tipo.conta) > 0)) {
		throw new b.ErroBaixa(409, `O tipo de recebimento ${tipo.nome} gera movimento de conta, mas não tem conta configurada.`);
	}
	if (comCartao && !(Number(cartaoId) > 0)) throw new b.ErroBaixa(409, 'Informe o cartão do pagamento antes de gerar o título.');
	const valor = b.r2(dados.valor);
	if (!(valor > 0)) throw new b.ErroBaixa(409, 'O link do orçamento não tem valor para gerar o título.');
	const hoje = b.agora().data;
	const documento = `ORCAMENTO ${dados.orcamento}`;
	// baixas-somente-leitura: o título nasce em aberto (VALOR_PAGO 0) e é baixado logo abaixo, como o desktop
	const codigo = await b.inserir(`INSERT INTO ${b.FIN()}.ct_receb (FILIAL, CLIENTE, VENDEDOR, TIPO_RECEBIMENTO, DOCUMENTO, VALOR, VALOR_PAGO, DATA_PGTO,
			VENCIMENTO, DATA_LANCAMENTO, COMPETENCIA, HISTORICO, TIPO_EQUIFAX, IMPRESSO, EM_REMESSA, PARCIAL, PROVISAO, PARCELA, CENTRO_CUSTO, DEPART,
			ID_PROJETO, ID_ATIVIDADE)
		VALUES (:filial, :cliente, :vendedor, :tipo, :documento, :valor, 0, '0000-00-00', :hoje, :hoje, :competencia, CONVERT(:historico USING latin1),
			'0', 'N', 'N', 'N', 'N', 1, :plano, :centro, :projeto, :atividade)`, {
		filial: Number(dados.filial) || 0, cliente: Number(dados.cliente) || 0, vendedor: Number(dados.vendedor) || 0, tipo: Number(dados.tipoRecebimento),
		documento, valor, hoje, competencia: b.competencia(hoje),
		historico: `Titulo gerado a partir do link de pagamento do orcamento/pedido num. ${dados.orcamento} - Cliente: ${b.ascii(dados.clienteNome || '')}`,
		plano: Number(dados.plano) || 0, centro: Number(dados.centro) || 0, projeto: Number(dados.projeto) || 0, atividade: Number(dados.atividade) || 0,
	}, t);
	await titulo.gravarBaixa(t, 'R', codigo, { data: hoje, valorPago: valor, extras: { RECEBIMENTO_ANTECIPADO: antecipado ? 'S' : 'N' } });
	const historico = `Baixa via link de pagamento do orcamento/pedido - Documento: ${documento}; Valor: ${b.moeda(valor)}; Cliente: ${dados.cliente} - Tipo Recebimento ${tipo.nome}`;
	const resultado = { codigo, documento, valor_pago: valor, destino: 'sem_movimento' };
	const tit = { codigo, filial: dados.filial, documento, cliente: dados.cliente, cliente_nome: dados.clienteNome };
	if (comCartao) {
		const lanc = await lancarCartao(t, { tit, cartaoId, link, valor, data: hoje });
		Object.assign(resultado, { destino: 'cartao', mvtos: lanc.mvtos, cartao_nome: lanc.cartao.nome });
	} else if (movimenta) {
		const lancamento = await conta.lancar(t, { conta: tipo.conta, tipo: 'C', valor, historico, plano: dados.plano, centro: dados.centro, data: hoje });
		await titulo.vincularConta(t, { tipo: 'R', titulo: codigo, lancamento, codBaixa });
		Object.assign(resultado, { destino: 'conta', lancamento, conta: Number(tipo.conta) });
	}
	if (antecipado) {
		resultado.credito = await credito.lancar(t, { cliente: dados.cliente, valor, data: hoje, historico, tipo: 'C', orcamento: dados.orcamento });
		// Reforma Tributária (chamado 52508): pendência da nota de débito do pedido. O cliente já pagou pelo link, então o
		// pedido não é recusado aqui; quem emite a nota confere os itens com saldo
		const notaDebito = require('../../vendas/nota_debito_antecipacao/registro');
		if (Number(dados.orcamento) > 0 && await notaDebito.exige(t, { filial: dados.filial, data: hoje })) {
			const id = await notaDebito.registrar(t, { filial: dados.filial, cliente: dados.cliente, orcamento: dados.orcamento, credClieId: resultado.credito, ctReceb: codigo, data: hoje, valor, limitar: false });
			if (id) resultado.nota_debito = { id, prazo: require('../../vendas/nota_debito_antecipacao/regras').prazo(hoje) };
		}
	}
	logs.push(`BAIXA DO TITULO GERADO PELO LINK DE PAGAMENTO DO ORCAMENTO/PEDIDO - Cod.: ${codigo}; Valor: ${b.moeda(valor)}; Recebimento Antecipado: ${antecipado ? 'S' : 'N'}; Movimento de Conta: ${movimenta && !comCartao ? 'S' : 'N'}; Cartao: ${comCartao ? 'S' : 'N'}`);
	return resultado;
}

module.exports = { baixarTitulo, gerarTituloDoOrcamento, recebiveisCartao, usaCartao, lerTitulo };
