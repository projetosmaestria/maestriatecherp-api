const b = require('./banco');
const alcada = require('../alcada/motor');
const conta = require('./conta');
const titulo = require('./titulo');
const caixa = require('../caixa_balcao');
const comissao = require('./comissao');
// Crédito do cliente (lançamentos da tela Créditos de clientes; a baixa usa por receber.js)
const creditoCliente = require('./credito');
// Crédito do fornecedor (lançamentos da tela Créditos de fornecedores; o uso na baixa de pagamentos fica em pagar_formas.js)
const creditoFornecedor = require('./credito_fornecedor');
// Fatura do cartão corporativo (pagamento total/parcial, estorno e a trava da baixa avulsa das compras)
const cartaoCorporativo = require('./cartao_corporativo');
// Rateio do lançamento da baixa (mv_conta_rateio): services/financeiro/rateio.js
const rateio = require('../rateio');
// Juros e multa pelo tipo de recebimento/pagamento (tip_rece), com os planos de juros, multa e desconto à parte
const juros = require('./juros');
// Formas da baixa de pagamentos além do dinheiro: crédito do fornecedor, cheques emitidos e cheques recebidos repassados
const pagarFormas = require('./pagar_formas');
// Lote contábil da baixa de pagamentos (contabil_lote; integração da estrutura contábil com a baixa)
const pagarContabil = require('./pagar_contabil');
const receberContabil = require('./receber_contabil');

/*
 * Serviço único de baixa de títulos (contas a receber e a pagar). Regra do api/CLAUDE.md ("Baixa de títulos"):
 * nenhum outro código grava valor pago, data de pagamento ou COD_CAIXA em ct_receb/ct_pagar, nem os vínculos da
 * baixa (contas_mvtos, caixas_mvtos) e os lançamentos de caixa (mv_caixa). Trava: scripts/verificar_baixas.js.
 *
 *   receber.baixar() / receber.estornar()   recebimentos pela tela com todas as espécies (dinheiro, Pix, cheque, cartão,
 *                     crédito do cliente, troco, baixa parcial e a mais) e o estorno da baixa inteira (receber.js)
 *   baixar()          baixa pela tela (pagamentos): dinheiro/Pix mais, em "formas", o crédito do fornecedor (do próprio ou, com
 *                     CREDITO_OUTRO_CLIENTE_FORNECEDO, de outro), cheques emitidos (folha em branco do talão) e cheques recebidos
 *                     em carteira repassados, todos na mesma baixa (pagar_formas.js, como BAIXAR_PAGAR.pas); com o caixa do usuário aberto, lança no caixa (mv_caixa + caixas_mvtos +
 *                     COD_CAIXA, como o desktop), na data de abertura da sessão e só até o dinheiro dela; sem caixa aberto, lança
 *                     na conta informada (mv_conta + contas_mvtos), com data diferente de hoje só com 115.14 e "Conciliar"
 *                     opcional (padrão CONCILIACAO_BAIXA). Pagamentos, como BAIXAR_PAGAR.pas: juros, multa e desconto em
 *                     lançamentos à parte quando o tipo de pagamento (tip_rece) tem plano próprio; histórico "… Tip.Pag:"
 *                     (HISTORICO_ORIGINAL_BAIXA_MULTIP); multa só no VALOR_PAGO (sem VALOR_MULTA); título gerado por
 *                     agrupamento baixa em proporção os títulos originais (baixarAgrupamentoPagar; fora a fatura do cartão
 *                     corporativo), também pelo extrato e pelo retorno bancário; valor menor que o total = baixa parcial (um
 *                     título, com confirmação; o restante vai para um título novo e o rateio é refeito), maior = troco e/ou
 *                     crédito do fornecedor (com confirmação), "Antecipar" = o valor pago vira crédito do fornecedor
 *   estornar()        desfaz a baixa: tira do caixa (e regrava os saldos da sessão, aberta ou fechada) e/ou da conta; no
 *                     título a pagar gerado por agrupamento, desfaz também a dos títulos originais (o original não é estornado sozinho); o crédito do fornecedor gerado pela baixa
 *                     (valor a mais, "Antecipar") é desfeito, com recusa se já foi usado; o crédito usado volta ao saldo, a folha
 *                     do cheque emitido volta a ficar em branco (recusa se já compensado) e o cheque recebido volta à carteira
 *                     (recusa se a situação mudou), só no estorno do último título da baixa ligado a eles;
 *                     o lote contábil aberto da baixa é excluído e o encerrado bloqueia o estorno (pagar_contabil.js)
 *   gerarPagamentoBaixado / excluirPagamentoGerado   título a pagar já baixado e conciliado (taxas da conciliadora)
 *   baixarPeloExtrato                                baixa pela conciliação do extrato (OFX/Open Finance): lançamento
 *                                                    conciliado + títulos (juros, desconto ou parcial)
 *   baixarPeloRetornoBancario                        baixa pelo retorno da remessa de pagamento (CNAB): lançamento
 *                                                    na conta do convênio, não conciliado (o extrato concilia depois)
 *   link.baixarTitulo / link.gerarTituloDoOrcamento  baixa pelo link de pagamento pago (XKEY Pagamentos / PIX Sicredi):
 *                                                    conta do tipo de recebimento ou recebíveis do cartão (link_pagamento.js)
 * Na baixa e no estorno de títulos a receber, a comissão é liberada/bloqueada como no desktop (comissao.js, parâmetros
 * TIPO_PGTO_COMIS e LIBER_COMIS); a baixa de vários títulos segue o parâmetro PERMITIR_BAIXA_MULTIPLA.
 * Primitivas para quem precisa compor (sempre na transação de quem chama): banco, conta, titulo.
 *
 * Fonte no desktop: BAIXAR_RECEBER.pas / BAIXAR_PAGAR.pas (btnBaixarClick), FuncoesFinanceiro.pas (BaixarPagamento,
 * BaixarRecebimento, GerarPagamento, getProximoCodigoBaixa), DADOS.pas (Lanca_Caixa, Lanca_Conta, Saldo_Conta,
 * Gravar_Caixas_Mvtos, Gravar_Contas_Mvtos).
 */

const NOME = { R: { titulo: 'título a receber', baixa: 'Recebimento', pessoa: 'Cliente' }, P: { titulo: 'título a pagar', baixa: 'Pagamento', pessoa: 'Fornecedor' } };
const MAX_TITULOS = 100;

/** Total devido de um título na baixa: valor − desconto + juros + multa + acréscimo (VALOR_PAGO do desktop). */
function totalDevido(t, ajuste = {}) {
	const desconto = ajuste.desconto !== undefined ? Number(ajuste.desconto) || 0 : Number(t.desconto) || 0;
	const juros = ajuste.juros !== undefined ? Number(ajuste.juros) || 0 : Number(t.juros) || 0;
	const multa = ajuste.multa !== undefined ? Number(ajuste.multa) || 0 : Number(t.multa) || 0;
	const acrescimo = ajuste.acrescimo !== undefined ? Number(ajuste.acrescimo) || 0 : Number(t.acrescimo) || 0;
	return b.r2((Number(t.valor) || 0) - desconto + juros + multa + acrescimo);
}

/**
 * Confere o pedido de baixa (sem banco): tipo, data, espécie, títulos e ajustes. Devolve o pedido normalizado ou
 * lança ErroBaixa 422 com todos os problemas.
 */
function normalizarPedido({ tipo, titulos, data, especie = 'D', conta: contaBaixa, contaPix, historico = '', conciliar = false, valor, troco, antecipar = false, parcial = false, superior = false, formas }) {
	const erros = [];
	if (!NOME[tipo]) erros.push('Tipo de título inválido (R = a receber, P = a pagar).');
	const lista = (Array.isArray(titulos) ? titulos : []).map((x) => (typeof x === 'object' && x ? x : { codigo: x }))
		.map((x) => ({ ...x, codigo: Number(x.codigo) || 0 }));
	if (!lista.length) erros.push('Escolha ao menos um título.');
	if (lista.length > MAX_TITULOS) erros.push(`Baixe até ${MAX_TITULOS} títulos por vez.`);
	if (lista.some((x) => !(x.codigo > 0))) erros.push('Há título sem código na lista.');
	const repetidos = lista.map((x) => x.codigo).filter((c, i, l) => l.indexOf(c) !== i);
	if (repetidos.length) erros.push(`Título repetido na lista: ${[...new Set(repetidos)].join(', ')}.`);
	for (const x of lista) {
		for (const c of ['desconto', 'juros', 'multa', 'valor_pago']) {
			if (x[c] !== undefined && x[c] !== null && x[c] !== '' && !(Number(x[c]) >= 0)) erros.push(`Valor inválido em ${c} do título ${x.codigo}.`);
		}
	}
	const dia = data ? b.dataValida(data) : b.agora().data;
	if (!dia) erros.push('Data do pagamento inválida.');
	if (!['D', 'X'].includes(especie)) erros.push('Espécie inválida: dinheiro (D) ou Pix (X); cheques e crédito do fornecedor vão em "formas".');
	if (especie === 'X' && !(Number(contaPix) > 0)) erros.push('Informe a conta que recebe o Pix.');
	if (especie === 'X' && tipo === 'P') erros.push('Pagamento com Pix é lançado na conta: informe a conta da baixa (sem caixa aberto).');
	// Pagamentos: valor entregue (menor que o total = baixa parcial; maior = troco e/ou crédito do fornecedor)
	const numero = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));
	const valorEntregue = numero(valor);
	const trocoInformado = numero(troco);
	if (valorEntregue !== undefined && !(valorEntregue > 0)) erros.push('Informe o valor pago.');
	if (trocoInformado !== undefined && !(trocoInformado >= 0)) erros.push('Valor inválido no troco.');
	const sim = (v) => v === true || v === 'S';
	if (tipo !== 'P' && (valorEntregue !== undefined || trocoInformado > 0 || sim(antecipar) || formas)) erros.push('Valor pago, troco, formas e "Antecipar" são da baixa de pagamentos; recebimentos usam a janela de recebimentos.');
	// Pagamentos com formas (BAIXAR_PAGAR.pas): dinheiro, crédito do fornecedor, cheques emitidos e cheques recebidos
	let fp = null;
	if (tipo === 'P' && formas) {
		const n = pagarFormas.normalizar(formas);
		erros.push(...n.erros);
		fp = n.formas;
		if (valorEntregue !== undefined) erros.push('Informe o valor pago pelas formas (dinheiro, crédito e cheques), não em "valor".');
	}
	if (erros.length) throw new b.ErroBaixa(422, erros.join(' '), { erros });
	return {
		tipo, titulos: lista, data: dia, dataInformada: !!data, especie, conta: Number(contaBaixa) || 0, contaPix: Number(contaPix) || 0,
		historico: String(historico || '').trim(), conciliar: conciliar === true || conciliar === 'S',
		valor: valorEntregue === undefined ? undefined : b.r2(valorEntregue), troco: b.r2(trocoInformado || 0),
		antecipar: sim(antecipar), parcial: sim(parcial), superior: sim(superior), formas: fp,
	};
}

/** Confere os títulos lidos (sem banco): em aberto, não agrupados e sem baixa parcial. */
function conferirTitulos(pedido, lidos) {
	const erros = [];
	const nome = NOME[pedido.tipo].titulo;
	for (const x of pedido.titulos) {
		const t = lidos.get(x.codigo);
		if (!t) { erros.push(`O ${nome} ${x.codigo} não foi encontrado.`); continue; }
		const ident = `O ${nome} ${t.codigo}${t.documento ? ` (doc. ${t.documento})` : ''}`;
		if (t.baixado) erros.push(`${ident} já está baixado${t.data_pagamento ? ` em ${b.dataBr(t.data_pagamento)}` : ''}.`);
		if (Number(t.agrup_destino) > 0) erros.push(`${ident} foi agrupado ou desmembrado e não é baixado diretamente.`);
		// O desktop baixa junto os títulos de origem do agrupamento (proporcionalmente); a baixa do SAX Web ainda não faz isso
		if (pedido.tipo === 'R' && Number(t.agrup_origem) > 0) erros.push(`${ident} foi gerado por agrupamento/desmembramento: a baixa dele ainda é feita no MaestriaTech desktop.`);
		const devido = totalDevido(t, x);
		if (!(devido > 0)) erros.push(`${ident} não tem valor a baixar.`);
		const pago = x.valor_pago !== undefined && x.valor_pago !== null && x.valor_pago !== '' ? b.r2(x.valor_pago) : devido;
		if (Math.abs(pago - devido) > 0.004) erros.push(`${ident}: o valor pago (R$ ${b.moeda(pago)}) é diferente do total (R$ ${b.moeda(devido)}); baixa parcial ainda é feita no MaestriaTech desktop.`);
	}
	if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });
}

/**
 * Aprovação por alçada (services/financeiro/alcada): título a pagar que está na cadeia e ainda não foi autorizado (AP)
 * não é baixado — nem com "Baixar sem aprovação" (115.15) nem por supervisor. O gatilho de ct_pagar também recusa.
 */
async function conferirAlcada(tipo, codigos, t) {
	if (tipo !== 'P') return;
	const erros = [];
	for (const c of codigos) {
		const bloqueio = await alcada.bloqueioDoTitulo(c, t);
		if (bloqueio) erros.push(bloqueio.mensagem);
	}
	if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });
}

/**
 * Parâmetro do sistema PERMITIR_BAIXA_MULTIPLA (desktop: consulta de recebimentos e de pagamentos): N = um título por vez;
 * SIM_MESMO_PLANO_FINANCEIRO = vários, desde que do mesmo plano financeiro (só nos recebimentos, como o desktop); S = livre.
 */
async function conferirBaixaMultipla(pedido, lidos, t) {
	if (pedido.titulos.length < 2) return;
	const [p] = await b.consultar(`SELECT PERMITIR_BAIXA_MULTIPLA AS v FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	const regra = String((p && p.v) || 'S').trim().toUpperCase();
	if (regra === 'N') {
		throw new b.ErroBaixa(422, 'A baixa de vários títulos de uma vez não é permitida (parâmetro do sistema "Permitir baixa de vários títulos de uma vez"). Baixe um título por vez.');
	}
	if (regra === 'SIM_MESMO_PLANO_FINANCEIRO' && pedido.tipo === 'R') {
		const planos = new Set([...lidos.values()].map((x) => Number(x.plano) || 0));
		if (planos.size > 1) throw new b.ErroBaixa(422, 'Só é permitido baixar juntos títulos do mesmo plano financeiro (parâmetro do sistema "Permitir baixa de vários títulos de uma vez").');
	}
}

/** Parâmetro da empresa PAG_ACEITE (desktop: baixa de pagamentos): título a pagar só é baixado depois do aceite. */
async function conferirAceite(pedido, lidos, t) {
	if (pedido.tipo !== 'P') return;
	const empresas = new Map();
	const erros = [];
	for (const x of lidos.values()) {
		if (!empresas.has(x.filial)) {
			const [e] = await b.consultar(`SELECT PAG_ACEITE AS v FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: x.filial }, t).catch(() => []);
			empresas.set(x.filial, !!e && String(e.v || '').toUpperCase() === 'S');
		}
		if (empresas.get(x.filial) && String(x.aceite || '').toUpperCase() !== 'S') {
			erros.push(`O título a pagar ${x.codigo}${x.documento ? ` (doc. ${x.documento})` : ''} ainda não tem aceite, e a empresa ${x.filial} só baixa pagamentos com aceite (parâmetro da empresa "Só baixar pagamentos com aceite"). Dê o aceite em Mais ações > Dar aceite.`);
		}
	}
	if (erros.length) throw new b.ErroBaixa(409, erros.join(' '), { erros });
}

function historicoDaBaixa(pedido, t, valor) {
	const n = NOME[pedido.tipo];
	const base = `Baixa do ${n.baixa} - Documento: ${t.documento || t.codigo}; Valor: ${b.moeda(valor)}; ${n.pessoa}: ${t.pessoa}`;
	return pedido.historico ? `${base}. ${pedido.historico}` : base;
}

// ---------- baixa de pagamentos (BAIXAR_PAGAR.pas) ----------

/**
 * Parâmetros que a baixa de pagamentos lê: do sistema HISTORICO_ORIGINAL_BAIXA_MULTIP (na baixa de vários títulos, cada
 * lançamento leva o histórico do próprio título), CONCILIACAO_BAIXA ("Conciliar" já marcado) e ATUAL_DATA_PAGAR
 * (vencimento do título com o restante: a data do pagamento ou, com N, o vencimento original); da empresa RECIBO_BAIXA
 * (perguntar se emite o recibo ao concluir).
 */
async function parametrosPagar(t, filiais = []) {
	const [p] = await b.consultar(`SELECT HISTORICO_ORIGINAL_BAIXA_MULTIP AS historico_original, CONCILIACAO_BAIXA AS conciliacao_baixa,
		ATUAL_DATA_PAGAR AS atual_data_pagar FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	const lista = [...new Set(filiais.map(Number).filter((n) => n > 0))];
	const empresas = lista.length ? await b.consultar(`SELECT FILIAL AS filial, IFNULL(RECIBO_BAIXA, 'N') AS recibo_baixa FROM ${b.PRI()}.empresas WHERE FILIAL IN (:lista)`,
		{ lista }, t) : [];
	const s = (v, padrao = 'N') => String(v || padrao).trim().toUpperCase();
	return {
		historico_original: s(p && p.historico_original) === 'S',
		conciliacao_baixa: s(p && p.conciliacao_baixa) === 'S',
		atual_data_pagar: s(p && p.atual_data_pagar, 'S') !== 'N',
		empresas: new Map(empresas.map((e) => [Number(e.filial), { recibo_baixa: s(e.recibo_baixa) === 'S' }])),
	};
}

const textoBlob = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).replace(/\s+$/g, '').trim();

/** Histórico gravado, ID_INTERNA e PAGAMENTO_ANTECIPADO de títulos a pagar: Map(codigo → { historico, id_interna, antecipado }). */
async function dadosPagar(t, codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) return new Map();
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, HISTORICO AS historico, IFNULL(ID_INTERNA, 0) AS id_interna,
		IFNULL(PAGAMENTO_ANTECIPADO, 'N') AS antecipado FROM ${b.FIN()}.ct_pagar WHERE CODIGO IN (:lista)`, { lista }, t);
	return new Map(linhas.map((l) => [Number(l.codigo), {
		historico: textoBlob(l.historico), id_interna: Number(l.id_interna) || 0, antecipado: String(l.antecipado || '').trim().toUpperCase() === 'S',
	}]));
}

/**
 * Histórico que a janela de baixa já traz preenchido, como o desktop (PAGAR.pas, ppBaixarClick + FormShow do
 * BAIXAR_PAGAR.pas): o histórico do título (vários títulos: um por linha) seguido de ", Tip.Pag: <tipo de pagamento>".
 */
function historicoPadraoPagar(titulos, dados, regras) {
	const hist = titulos.map((x) => (dados.get(Number(x.codigo)) || {}).historico || '').filter(Boolean).join('\n');
	const regra = regras.get(Number(titulos[0] && titulos[0].tipo_recebimento)) || {};
	const tipo = regra.nome ? `Tip.Pag: ${regra.nome}` : '';
	return [hist, tipo].filter(Boolean).join(hist && tipo ? ', ' : '');
}

/**
 * Baixa dos originadores de um título a pagar gerado por agrupamento/desmembramento (BAIXAR_PAGAR.pas, btnBaixarClick,
 * "if AGRUP > 0"): o título vai para um grupo novo (MAX(AGRUP_DESTINO) + 1) e cada originador do grupo antigo é baixado
 * pela proporção do VALOR dele sobre o total do grupo: VALOR, VALOR_PAGO (valor − desconto + juros, sem multa, como o
 * desktop), JUROS e DESCONTO rateados; PARCIAL = 'S', AGRUP_DESTINO = grupo novo. Quando a parte é menor que o
 * originador (desmembramento), um título com o restante fica no grupo antigo, com os outros títulos dele — a menos que
 * outro título do grupo antigo, agrupado de novo, já esteja pago (bContinue do desktop). A última parte leva a sobra
 * dos centavos. Os vínculos da baixa (lançamentos com o mesmo COD_BAIXA) também ficam nos originadores.
 */
async function baixarAgrupamentoPagar(t, { tit, desconto = 0, juros: jurosTit = 0, data, vencimentoRestante, codBaixa, idInterna = 0, parcial = false, pago = 0 }) {
	const { ratear } = require('./receber');
	const antigo = Number(tit.agrup_origem);
	// Fatura do cartão corporativo usa o mesmo grupo para ligar as compras: elas não são baixadas com a fatura
	if (await grupoDeFaturaCartao(t, antigo)) return null;
	const novo = await titulo.proximoGrupo(t, 'P');
	await titulo.mudarAgrupOrigem(t, tit.codigo, novo, 'P');
	const origs = (await titulo.originadores(t, antigo, { travar: true, tipo: 'P' })).filter((o) => o.codigo !== tit.codigo);
	const continuar = !(await titulo.segundoAgrupamentoPago(t, antigo, tit.codigo, 'P'));
	// Baixa parcial: VALOR = VALOR_PAGO = o valor pago, repartido entre os originadores (desktop: "VALOR := ValorPgo")
	const valor = parcial ? b.r2(pago) : b.r2(tit.valor);
	const valorPago = parcial ? b.r2(pago) : b.r2(valor - (Number(desconto) || 0) + (Number(jurosTit) || 0));
	const pesos = origs.map((o) => Number(o.valor) || 0);
	const partes = ratear(valor, pesos);
	const pagos = ratear(valorPago, pesos);
	const jurosPartes = ratear(Number(jurosTit) || 0, pesos);
	const descontos = ratear(Number(desconto) || 0, pesos);
	const originadores = [];
	for (const [i, o] of origs.entries()) {
		const antes = { valor: b.r2(o.valor), valor_pago: b.r2(o.valor_pago), data_pagamento: o.data_pagamento, desconto: b.r2(o.desconto), juros: b.r2(o.juros), parcial: o.parcial, agrup_destino: o.agrup_destino };
		await titulo.baixarOriginadorPagar(t, o.codigo, { valor: partes[i], valorPago: pagos[i], desconto: descontos[i], juros: jurosPartes[i], data, grupo: novo, idInterna });
		let restante = null;
		const sobra = b.r2((Number(o.valor) || 0) - partes[i]);
		if (continuar && sobra > 0.004) {
			const codigo = await titulo.inserirRestanteOriginadorPagar(t, o.codigo, { valor: sobra, vencimento: b.dataValida(vencimentoRestante) || data, grupo: antigo, idInterna });
			restante = { codigo, valor: sobra };
		}
		originadores.push({
			codigo: o.codigo, documento: o.documento, antes, restante,
			depois: { valor: partes[i], valor_pago: pagos[i], data_pagamento: data, desconto: descontos[i], juros: jurosPartes[i], parcial: 'S', agrup_destino: novo },
		});
	}
	if (codBaixa) await titulo.vincularOriginadores(t, { titulo: tit.codigo, grupo: novo, codBaixa, tipo: 'P' });
	return { grupo_antigo: antigo, grupo_novo: novo, originadores, restantes_gerados: continuar };
}

/**
 * Grupo de agrupamento que é de uma fatura de cartão corporativo (cartao_fatura.GRUPO): as compras ficam ligadas à
 * fatura (AGRUP_DESTINO) e não são baixadas nem estornadas junto com o título da fatura (cartao_corporativo.js).
 */
async function grupoDeFaturaCartao(t, grupo) {
	if (!(Number(grupo) > 0)) return false;
	const [r] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.cartao_fatura WHERE GRUPO = :g`, { g: Number(grupo) }, t)
		.catch((erro) => { if (/doesn't exist/i.test(erro.message)) return [{ qtd: 0 }]; throw erro; });
	return Number(r && r.qtd) > 0;
}

/** Vencimento do título com o restante do originador: a data do pagamento ou, com ATUAL_DATA_PAGAR = N, o vencimento do título. */
async function vencimentoRestantePagar(t, tit, data) {
	const p = await parametrosPagar(t);
	return p.atual_data_pagar ? data : (b.dataValida(tit.vencimento) || data);
}

/**
 * Colunas a mais que a baixa de pagamentos do desktop grava no título: INADIMPLENCIA zerada e, com um título só, o
 * histórico da janela quando o usuário o mudou (o desktop grava sempre; aqui só quando muda, para não perder acentos do
 * histórico original — o HISTORICO é BLOB lido em latin1 pelo desktop, então o texto novo vai sem acentos).
 */
function extrasTitulo(pedido, tit, dados, regras, plano) {
	if (pedido.tipo !== 'P') return {};
	const extras = { INADIMPLENCIA: '0000-00-00', PAGAMENTO_ANTECIPADO: pedido.antecipar ? 'S' : 'N' };
	// Fornecedor do crédito (o desktop grava o da janela, que começa com o fornecedor dos títulos)
	const fornCredito = plano && plano.credito_fornecedor ? plano.credito_fornecedor.codigo : (plano && plano.fornecedor) || 0;
	if (fornCredito) extras.FORNECEDOR_CREDITO_ID = fornCredito;
	if (pedido.titulos.length === 1 && pedido.historico && pedido.historico !== historicoPadraoPagar([tit], dados, regras)) extras.HISTORICO = b.ascii(pedido.historico);
	return extras;
}

/**
 * Valores da baixa de pagamentos (BAIXAR_PAGAR.pas, Totaliza e btnBaixarClick). O valor entregue é a soma das formas
 * (dinheiro, crédito do fornecedor, cheques emitidos e cheques recebidos; sem formas, `valor` em dinheiro, padrão o
 * total); menos o troco (que sai do dinheiro), é o valor pago. Menor que o total: baixa parcial (um título só, com
 * confirmação `parcial`); maior: a sobra primeiro deixa de usar o crédito do fornecedor (o desktop lança só
 * fCredito − Restante) e o que passar vira crédito do fornecedor dos títulos (um só fornecedor, com confirmação
 * `superior`). "Antecipar": o valor pago vira crédito do fornecedor, além da baixa.
 * `extras`: { folhas, recebidos, creditoFornecedor, parametros } já lidos e travados na transação.
 * `partes`: dinheiro (conta: o entregue, o troco volta à parte; caixa: sem o troco) e cheques emitidos repartidos entre
 * os títulos pelo total de cada um.
 */
function planejarPagamento(pedido, lidos, extras = {}) {
	const { ratear } = require('./receber');
	const TOL = 0.004;
	const linhas = pedido.titulos.map((x) => ({ x, tit: lidos.get(x.codigo), devido: totalDevido(lidos.get(x.codigo), x) }));
	const total = b.r2(linhas.reduce((soma, l) => soma + l.devido, 0));
	const folhas = extras.folhas || [];
	const recebidos = extras.recebidos || [];
	const f = pedido.formas;
	const dinheiro = f ? f.dinheiro : (pedido.valor !== undefined ? pedido.valor : total);
	const credito = f ? f.credito.valor : 0;
	const emitidos = b.r2(folhas.reduce((soma, c) => soma + c.valor, 0));
	const totalRecebidos = b.r2(recebidos.reduce((soma, c) => soma + c.valor, 0));
	const entregue = b.r2(dinheiro + credito + emitidos + totalRecebidos);
	const troco = pedido.troco;
	const pago = b.r2(entregue - troco);
	if (troco > 0 && pago < total - TOL) {
		throw new b.ErroBaixa(422, `O troco só existe quando o valor pago passa do total (R$ ${b.moeda(total)}): zere o troco ou corrija o valor pago.`);
	}
	if (troco > dinheiro + TOL) throw new b.ErroBaixa(422, `O troco (R$ ${b.moeda(troco)}) sai do dinheiro entregue (R$ ${b.moeda(dinheiro)}): zere o troco ou corrija o dinheiro.`);
	if (!(pago > 0)) throw new b.ErroBaixa(422, 'Informe o valor a ser pago.');
	const sobra = b.r2(pago - total);
	const parcial = sobra < -TOL;
	const fornecedores = [...new Set(linhas.map((l) => Number(l.tit.pessoa)).filter((n) => n > 0))];
	if (parcial) {
		if (linhas.length > 1) throw new b.ErroBaixa(422, `Não é possível fazer baixa parcial de vários títulos: o valor pago (R$ ${b.moeda(pago)}) é menor que o total (R$ ${b.moeda(total)}).`);
		if (!pedido.parcial) {
			throw new b.ErroBaixa(409, `O valor pago (R$ ${b.moeda(pago)}) é menor que o total do título (R$ ${b.moeda(total)}). Confirme a baixa parcial: o restante de R$ ${b.moeda(-sobra)} fica em um título novo.`,
				{ parcial: true, falta: b.r2(-sobra) });
		}
	}
	const sobraPositiva = sobra > TOL ? sobra : 0;
	const creditoUsado = b.r2(Math.max(0, credito - sobraPositiva));
	const gerado = b.r2(Math.max(0, sobraPositiva - credito));
	if (gerado > 0) {
		if (pedido.antecipar) throw new b.ErroBaixa(422, `Com "Antecipar", o valor pago vira crédito do fornecedor: informe o valor a mais (R$ ${b.moeda(gerado)}) como troco.`);
		if (fornecedores.length > 1) throw new b.ErroBaixa(422, 'Não é possível pagar a mais na baixa de títulos de vários fornecedores: informe o valor a mais como troco.');
		if (!pedido.superior) {
			throw new b.ErroBaixa(409, `O valor pago (R$ ${b.moeda(pago)}) é maior que o total (R$ ${b.moeda(total)}). Confirme: a diferença de R$ ${b.moeda(gerado)} vira crédito do fornecedor.`,
				{ superior: true, sobra: gerado });
		}
	}
	if (pedido.antecipar && fornecedores.length > 1) throw new b.ErroBaixa(422, 'Com "Antecipar", baixe títulos de um só fornecedor.');
	const pesos = linhas.map((l) => l.devido);
	return {
		total, entregue, troco, pago, parcial, credito: gerado, fornecedor: fornecedores.length === 1 ? fornecedores[0] : 0,
		formas: { dinheiro: b.r2(dinheiro), credito, emitidos, recebidos: totalRecebidos },
		credito_usado: creditoUsado, credito_fornecedor: creditoUsado > 0 ? extras.creditoFornecedor : null,
		folhas, recebidos, parametros: extras.parametros || {},
		partes: { conta: ratear(dinheiro, pesos), caixa: ratear(b.r2(dinheiro - troco), pesos), emitidos: ratear(emitidos, pesos) },
	};
}

/**
 * Baixa títulos (tela de baixa do SAX Web). Com o caixa do usuário aberto, a baixa entra no caixa: lançamento de
 * dinheiro (ou Pix, que também entra na conta do Pix) por título — crédito no recebimento, débito no pagamento —,
 * vínculo em caixas_mvtos com o COD_BAIXA e COD_CAIXA no título; os saldos da sessão são regravados. Sem caixa
 * aberto, lança na conta informada (mv_conta + saldo da conta + contas_mvtos). Sem caixa nem conta: 422.
 *
 * pedido: { tipo: 'R'|'P', titulos: [{ codigo, desconto?, juros?, multa?, valor_pago? }], data?, especie?: 'D'|'X',
 *           conta?, contaPix?, historico?, conciliar?, e nos pagamentos valor? (entregue), troco?, antecipar?,
 *           parcial? (confirma a baixa parcial), superior? (confirma o crédito do valor a mais) };
 *           usuario: código do colaborador (caixa aberto dele).
 * Devolve { cod_baixa, destino: { tipo: 'caixa', sessao, caixa_nome } | { tipo: 'conta', conta, conta_nome }, titulos: [...] }.
 */
async function baixar(pedidoBruto, { usuario, transaction = null, podeAlterarData = true, avisoData = '' } = {}) {
	const pedido = normalizarPedido(pedidoBruto);
	return b.comTravaCodBaixa(() => b.emTransacao(transaction, async (t) => {
		const lidos = new Map();
		for (const x of [...pedido.titulos].sort((p, q) => p.codigo - q.codigo)) {
			const lido = await titulo.ler(t, pedido.tipo, x.codigo, { travar: true });
			if (lido) lidos.set(x.codigo, lido);
		}
		conferirTitulos(pedido, lidos);
		await conferirBaixaMultipla(pedido, lidos, t);
		await conferirAceite(pedido, lidos, t);
		await conferirAlcada(pedido.tipo, [...lidos.keys()], t);
		// Compra, parcela, encargo ou saldo de cartão corporativo: só pela fatura (cartao_corporativo.js)
		await cartaoCorporativo.conferirAvulsa(pedido.tipo, [...lidos.keys()], t);
		if (pedido.tipo === 'R') {
			// Título de venda no cartão (contas_cartoes) é baixado pela conciliação de cartões, não no caixa/conta
			const cartao = await b.consultar(`SELECT DISTINCT CT_RECEB AS codigo FROM ${b.FIN()}.contas_cartoes WHERE CT_RECEB IN (:codigos)`, { codigos: [...lidos.keys()] }, t);
			if (cartao.length) {
				throw new b.ErroBaixa(409, `Título(s) a receber de venda no cartão: ${cartao.map((c) => c.codigo).join(', ')}. A baixa deles é feita pela conciliação de cartões.`, { cartao: cartao.map((c) => c.codigo) });
			}
		}

		const sessao = await caixa.abertaDoUsuario(t, usuario, { travar: true });
		const pagar = pedido.tipo === 'P';
		const regras = pagar ? await juros.regras(t, [...lidos.values()].map((x) => x.tipo_recebimento)) : new Map();
		const params = pagar ? await parametrosPagar(t, [...lidos.values()].map((x) => x.filial)) : null;
		const dados = pagar ? await dadosPagar(t, [...lidos.keys()]) : new Map();
		if (pagar) {
			if (sessao) {
				// Com o caixa aberto, o pagamento é na data de abertura do caixa (BAIXAR_PAGAR.pas, FormShow)
				pedido.data = b.dataValida(sessao.data_abertura) || pedido.data;
			} else if (pedido.data !== b.agora().data && !podeAlterarData) {
				throw new b.ErroBaixa(403, avisoData || 'Você não tem permissão para alterar a data na baixa de pagamento (115.14).', { permissao: '115.14' });
			}
		}
		// Pagamentos: formas (crédito do fornecedor e cheques, lidos e travados), parcial, a maior, troco e antecipar
		let extrasPagar = {};
		if (pagar) {
			const pf = await pagarFormas.parametros(t);
			const f = pedido.formas;
			const fornecedoresTit = [...new Set([...lidos.values()].map((x) => Number(x.pessoa)).filter((n) => n > 0))];
			extrasPagar = {
				parametros: pf,
				folhas: f ? await pagarFormas.lerFolhas(t, f.emitidos) : [],
				recebidos: f ? await pagarFormas.lerRecebidos(t, f.recebidos) : [],
				creditoFornecedor: f ? await pagarFormas.lerCredito(t, f.credito, { fornecedorTitulos: fornecedoresTit.length === 1 ? fornecedoresTit[0] : 0, outroPermitido: pf.credito_outro }) : null,
			};
		}
		const plano = pagar ? planejarPagamento(pedido, lidos, extrasPagar) : null;
		if (plano && plano.parcial) {
			const tit = lidos.get(pedido.titulos[0].codigo);
			if (Number(tit.agrup_origem) > 0 && (await grupoDeFaturaCartao(t, tit.agrup_origem))) {
				throw new b.ErroBaixa(409, `O título ${tit.codigo} é de uma fatura do cartão corporativo: o pagamento parcial da fatura é feito em Financeiro > Cartão corporativo > Faturas.`);
			}
		}
		let destino;
		if (sessao) {
			destino = { tipo: 'caixa', sessao: sessao.id, caixa_nome: sessao.caixa_nome };
			if (pagar && pedido.especie === 'D') {
				// Saldo em dinheiro do caixa (BAIXAR_PAGAR.pas: "Saldo em dinheiro insuficiente no caixa")
				const saldo = b.r2((await caixa.saldosDaSessao(t, sessao.id)).dinheiro);
				const sai = b.r2(plano.formas.dinheiro - plano.troco);
				if (sai > saldo + 0.004) throw new b.ErroBaixa(422, `Saldo em dinheiro insuficiente no caixa ${sessao.caixa_nome}: há ${b.moeda(saldo)} e o pagamento em dinheiro é de ${b.moeda(sai)}.`);
			}
			if (pedido.especie === 'X') {
				const pix = await conta.dados(t, pedido.contaPix);
				if (!pix || pix.tipo === 'C') throw new b.ErroBaixa(422, 'Informe uma conta bancária válida para o Pix.');
				destino.conta_pix = pix.codigo;
				destino.conta_pix_nome = pix.nome;
			}
		} else {
			if (pedido.especie === 'X' && !pedido.conta) pedido.conta = pedido.contaPix;
			if (!pedido.conta) throw new b.ErroBaixa(422, 'Abra o caixa (Financeiro > Movimento de caixa) ou informe a conta em que a baixa será lançada.');
			const c = await conta.dados(t, pedido.conta);
			if (!c) throw new b.ErroBaixa(422, `Conta movimento ${pedido.conta} não encontrada.`);
			if (c.tipo === 'C') throw new b.ErroBaixa(422, `A conta ${c.nome} é um caixa: abra o caixa no Movimento de caixa para baixar por ele.`);
			destino = { tipo: 'conta', conta: c.codigo, conta_nome: c.nome };
		}

		const codBaixa = await b.proximoCodigoBaixa(t);
		const feitos = [];
		const historicos = new Map();
		for (const [i, x] of pedido.titulos.entries()) {
			const tit = lidos.get(x.codigo);
			// valor: o que fica como pago no título; dinheiro: o que sai do caixa (pago) ou da conta (entregue, o troco volta à parte)
			const valor = plano && plano.parcial ? plano.pago : totalDevido(tit, x);
			const dinheiro = plano ? plano.partes[sessao ? 'caixa' : 'conta'][i] : valor;
			let historico = historicoDaBaixa(pedido, tit, valor);
			if (pagar) {
				// Desktop: o texto da janela (histórico do título + tipo de pagamento); vários títulos com o parâmetro
				// HISTORICO_ORIGINAL_BAIXA_MULTIP: o histórico de cada título
				const proprio = (dados.get(tit.codigo) || {}).historico || '';
				const padrao = historicoPadraoPagar([tit], dados, regras);
				historico = pedido.titulos.length > 1 && params.historico_original ? (proprio || padrao) : (pedido.historico || padrao);
				if (!historico) historico = historicoDaBaixa({ ...pedido, historico: '' }, tit, valor);
				historicos.set(tit.codigo, historico);
			}
			const ajustes = { desconto: x.desconto, juros: x.juros, multa: x.multa };
			Object.keys(ajustes).forEach((k) => (ajustes[k] === undefined || ajustes[k] === null || ajustes[k] === '') && delete ajustes[k]);
			const feito = { codigo: tit.codigo, documento: tit.documento, valor_pago: valor, antes: { data_pagamento: tit.data_pagamento, valor_pago: b.r2(tit.valor_pago), caixa: Number(tit.cod_caixa) || '' } };
			// Baixa parcial (pagamentos): o título fica com o valor pago e o restante vai para um título novo, com o rateio
			// refeito nos dois (BAIXAR_PAGAR.pas); vencimento do restante pelo parâmetro ATUAL_DATA_PAGAR
			if (plano && plano.parcial) {
				feito.antes.valor = b.r2(tit.valor);
				const efetivo = { ...tit };
				for (const k of ['desconto', 'juros', 'multa']) if (ajustes[k] !== undefined) efetivo[k] = b.r2(ajustes[k]);
				feito.parcial = await titulo.dividirParcial(t, 'P', efetivo, {
					pago: plano.pago, vencimentoRestante: params.atual_data_pagar ? pedido.data : tit.vencimento, agrupado: Number(tit.agrup_origem) > 0, refazerRateio: true,
				});
			}
			if (destino.tipo === 'caixa') {
				const credito = pedido.tipo === 'R' ? 'C' : 'D';
				const especie = pedido.especie === 'X' ? 'X' : 'D';
				const mc = await caixa.lancar(t, { sessao: destino.sessao, tipo: credito, especie, valor: dinheiro, historico, contaPix: especie === 'X' ? destino.conta_pix : 0 });
				await titulo.vincularCaixa(t, { tipo: pedido.tipo, titulo: tit.codigo, lancamento: mc, codBaixa });
				feito.lancamento_caixa = mc;
				if (especie === 'X') {
					const mv = await conta.lancar(t, {
						conta: destino.conta_pix, tipo: 'C', valor, plano: tit.plano, centro: tit.centro, data: pedido.data,
						historico: `PIX Transferência do caixa: ${destino.sessao}-${destino.caixa_nome} p/ a conta cod.: ${destino.conta_pix}-${destino.conta_pix_nome}`,
					});
					await titulo.vincularConta(t, { tipo: pedido.tipo, titulo: tit.codigo, lancamento: mv, codBaixa, rateio: valor });
					feito.lancamento_conta = mv;
				}
				await titulo.gravarBaixa(t, pedido.tipo, tit.codigo, { data: pedido.data, valorPago: valor, ...ajustes, codCaixa: destino.sessao, extras: extrasTitulo(pedido, tit, dados, regras, plano) });
			} else {
				const extrasMv = { ID_PROJETO: tit.projeto || null, ID_ATIVIDADE: tit.atividade || null };
				const conciliacao = pagar && pedido.conciliar ? pedido.data : '';
				// Pagamento: juros, multa e desconto em lançamentos à parte quando o tipo de pagamento tem plano para eles
				// (BAIXAR_PAGAR.pas, "PAGAMENTO PELA CONTA"); o lançamento principal fica com o restante
				const separados = [];
				if (pagar) {
					const r = regras.get(Number(tit.tipo_recebimento)) || {};
					const v = (k) => b.r2(ajustes[k] !== undefined ? ajustes[k] : tit[k]);
					if (v('juros') > 0 && Number(r.plano_juros) > 0) separados.push({ tipo: 'D', valor: v('juros'), plano: r.plano_juros, centro: r.centro_juros, historico: 'LANÇAMENTO DE JUROS NA BAIXA DO DOCUMENTO' });
					if (v('multa') > 0 && Number(r.plano_multa) > 0) separados.push({ tipo: 'D', valor: v('multa'), plano: r.plano_multa, centro: r.centro_multa, historico: 'LANÇAMENTO DE MULTAS E ACRESCIMOS NA BAIXA DO DOCUMENTO' });
					if (v('desconto') > 0 && Number(r.plano_desconto) > 0) separados.push({ tipo: 'C', valor: v('desconto'), plano: r.plano_desconto, centro: r.centro_desconto, historico: 'LANÇAMENTO DE DESCONTOS NA BAIXA DO DOCUMENTO' });
				}
				let principal = b.r2(dinheiro - separados.reduce((soma, x) => soma + (x.tipo === 'D' ? x.valor : -x.valor), 0));
				const usados = principal > 0 ? separados : [];
				if (!usados.length) principal = dinheiro;
				feito.lancamentos_separados = [];
				for (const x of usados) {
					const mvSep = await conta.lancar(t, { conta: destino.conta, tipo: x.tipo, valor: x.valor, plano: x.plano, centro: x.centro, data: pedido.data, conciliacao, historico: `${x.historico} ${tit.documento || tit.codigo}`, extras: extrasMv });
					await titulo.vincularConta(t, { tipo: pedido.tipo, titulo: tit.codigo, lancamento: mvSep, codBaixa });
					feito.lancamentos_separados.push(mvSep);
				}
				const mv = await conta.lancar(t, {
					conta: destino.conta, tipo: pedido.tipo === 'R' ? 'C' : 'D', valor: principal, plano: tit.plano, centro: tit.centro, data: pedido.data, conciliacao, historico,
					extras: extrasMv,
				});
				await titulo.vincularConta(t, { tipo: pedido.tipo, titulo: tit.codigo, lancamento: mv, codBaixa, rateio: principal });
				feito.lancamento_conta = mv;
				await titulo.gravarBaixa(t, pedido.tipo, tit.codigo, { data: pedido.data, valorPago: valor, ...ajustes, extras: extrasTitulo(pedido, tit, dados, regras, plano) });
			}
			if (pedido.tipo === 'R') feito.comissao = await comissao.liberarNaBaixa(t, tit);
			// Título a pagar gerado por agrupamento/desmembramento: baixa também os originadores (proporcionalmente)
			if (pagar && Number(tit.agrup_origem) > 0) {
				feito.agrupamento = await baixarAgrupamentoPagar(t, {
					tit, desconto: ajustes.desconto !== undefined ? ajustes.desconto : tit.desconto, juros: ajustes.juros !== undefined ? ajustes.juros : tit.juros,
					data: pedido.data, vencimentoRestante: params.atual_data_pagar ? pedido.data : tit.vencimento, codBaixa, idInterna: (dados.get(tit.codigo) || {}).id_interna,
					parcial: plano.parcial, pago: plano.pago,
				});
			}
			feito.depois = { data_pagamento: pedido.data, valor_pago: valor, caixa: destino.tipo === 'caixa' ? destino.sessao : (Number(tit.cod_caixa) || ''), ...(feito.parcial ? { valor: feito.parcial.valor_original } : {}) };
			feitos.push(feito);
		}
		const extras = plano ? await fecharPagamento(t, { pedido, plano, lidos, destino, codBaixa, feitos, regras, historicos }) : {};
		if (destino.tipo === 'caixa') destino.saldos = await caixa.gravarSaldos(t, destino.sessao);
		return { cod_baixa: codBaixa, data: pedido.data, destino, titulos: feitos, ...extras };
	}));
}

/**
 * Fim da baixa de pagamentos (BAIXAR_PAGAR.pas): troco, crédito do valor pago a mais e "Antecipar".
 *   Troco: sem caixa, volta à conta num lançamento de crédito ("TROCO Referente à ..."); no caixa o lançamento de
 *     dinheiro já sai pelo valor pago (o desktop também não lança o troco no caixa).
 *   Valor a mais: crédito do fornecedor (cred_forn C, "Crédito restante da baixa ...") ligado a todos os títulos
 *     (contas_cred / caixas_cred); no caixa também o lançamento "Crédito com o fornecedor" (espécie F).
 *   Antecipar: o valor pago vira crédito do fornecedor (cred_forn C, sem vínculo com a baixa, como o desktop).
 */
async function fecharPagamento(t, { pedido, plano, lidos, destino, codBaixa, feitos, regras, historicos = new Map() }) {
	const primeiro = lidos.get(pedido.titulos[0].codigo);
	const docs = pedido.titulos.map((x) => { const tit = lidos.get(x.codigo); return tit.documento || tit.codigo; }).join(', ');
	const umDoc = pedido.titulos.length === 1;
	const ref = umDoc ? `ref. a baixa do documento ${docs}` : `ref. as baixas dos documentos: ${docs}`;
	const fornecedor = plano.fornecedor ? await creditoFornecedor.ler(t, plano.fornecedor) : null;
	const nomeForn = fornecedor ? `${fornecedor.codigo}-${fornecedor.nome || ''}` : '';
	const r = { total: plano.total, pago: plano.pago, troco: plano.troco, parcial: plano.parcial, credito_gerado: plano.credito, credito_usado: plano.credito_usado, formas: plano.formas, creditos: [] };
	if (plano.troco > 0 && destino.tipo === 'conta') {
		const mv = await conta.lancar(t, {
			conta: destino.conta, tipo: 'C', valor: plano.troco, plano: primeiro.plano, centro: primeiro.centro, data: pedido.data,
			conciliacao: pedido.conciliar ? pedido.data : '', historico: `TROCO Referente à ${pedido.historico || `baixa: ${docs}`}`,
			extras: { ID_PROJETO: primeiro.projeto || null, ID_ATIVIDADE: primeiro.atividade || null },
		});
		await titulo.vincularConta(t, { tipo: 'P', titulo: primeiro.codigo, lancamento: mv, codBaixa });
		feitos[0].lancamento_troco = mv;
	}
	if (plano.credito > 0) {
		if (destino.tipo === 'caixa') {
			const mc = await caixa.lancar(t, { sessao: destino.sessao, tipo: 'C', especie: 'F', valor: plano.credito,
				historico: `Crédito com o fornecedor ${nomeForn} ${ref}${umDoc ? ` valor ${b.moeda(primeiro.valor)}` : ''}` });
			await titulo.vincularCaixa(t, { tipo: 'P', titulo: primeiro.codigo, lancamento: mc, codBaixa });
			feitos[0].lancamento_credito_caixa = mc;
		}
		const id = await creditoFornecedor.lancar(t, { fornecedor: plano.fornecedor, tipo: 'C', valor: plano.credito, data: pedido.data,
			historico: `Crédito restante da baixa ${umDoc ? 'do documento' : 'dos documentos'} ${docs}, Valor ${b.moeda(plano.total)}, Fornecedor ${nomeForn}` });
		for (const x of pedido.titulos) await creditoFornecedor.vincular(t, { destino: destino.tipo, titulo: x.codigo, credito: id, codBaixa });
		r.creditos.push({ id, fornecedor: plano.fornecedor, tipo: 'C', valor: plano.credito });
	}
	if (pedido.antecipar) {
		const regra = regras.get(Number(primeiro.tipo_recebimento)) || {};
		const id = await creditoFornecedor.lancar(t, { fornecedor: plano.fornecedor, tipo: 'C', valor: plano.pago, data: pedido.data,
			historico: `Crédito gerado pela baixa do documento ${docs}, Valor ${b.moeda(plano.pago)}, Fornecedor ${nomeForn} - Tipo Recebimento ${regra.nome || ''} Hist ${pedido.historico}` });
		r.creditos.push({ id, fornecedor: plano.fornecedor, tipo: 'C', valor: plano.pago, antecipado: true });
	}
	// Crédito do fornecedor usado e cheques emitidos e recebidos (pagar_formas.js)
	const g = await pagarFormas.gravar(t, {
		pedido, plano, lidos, destino, codBaixa, docs, ref, umDoc, nomeForn,
		historicoDe: (tit) => historicos.get(tit.codigo) || pedido.historico || `Baixa do documento ${tit.documento || tit.codigo}`,
	});
	r.creditos.push(...g.creditos);
	r.cheques_emitidos = g.cheques_emitidos;
	r.cheques_recebidos = g.cheques_recebidos;
	if (g.comissao) r.comissao_repasse = g.comissao;
	return r;
}

/**
 * Crédito do fornecedor no estorno de um pagamento (PAGAR.pas): o lançamento gerado pelo valor pago a mais sai quando
 * nenhum outro título da baixa ainda o usa; no título "Antecipar" (PAGAMENTO_ANTECIPADO = 'S') entra o débito
 * "Estorno de crédito" com o valor pago. Recusa (409) quando o saldo do fornecedor ficaria negativo: o crédito gerado
 * já foi usado (o desktop deixaria o saldo negativo). Devolve { porFornecedor, sair, antecipado }.
 */
async function conferirCreditoNoEstorno(t, tit, vCredito) {
	if (tit.tipo !== 'P') return null;
	const sair = [];
	for (const v of vCredito.filter((x) => Number(x.credito) > 0)) {
		if ((await creditoFornecedor.vinculosDoLancamento(t, v.credito)) <= 1) sair.push(v);
	}
	const antecipado = ((await dadosPagar(t, [tit.codigo])).get(tit.codigo) || {}).antecipado ? b.r2(tit.valor_pago) : 0;
	const efeito = new Map();
	const somar = (f, v) => efeito.set(Number(f), b.r2((efeito.get(Number(f)) || 0) + v));
	// Crédito gerado que sai diminui o saldo; crédito usado (débito) que sai devolve ao saldo
	for (const v of sair) somar(v.fornecedor, String(v.tipo || '').toUpperCase() === 'D' ? Number(v.valor) : -Number(v.valor));
	if (antecipado > 0) somar(tit.pessoa, -antecipado);
	for (const [f, delta] of efeito) {
		const c = await creditoFornecedor.ler(t, f, { travar: true });
		if (c && b.r2(c.credito + delta) < -0.004) {
			throw new b.ErroBaixa(409, `O crédito gerado nesta baixa para ${c.nome || `o fornecedor ${f}`} (R$ ${b.moeda(-delta)}) já foi usado: o saldo atual é R$ ${b.moeda(c.credito)}. Estorne antes o que usou o crédito.`);
		}
	}
	return { sair, antecipado };
}

/** Desfaz o crédito conferido por conferirCreditoNoEstorno (vínculos, lançamentos e saldo do fornecedor). */
async function desfazerCreditoNoEstorno(t, tit, vCredito, efeito) {
	if (!efeito) return [];
	const feitos = [];
	for (const v of vCredito) await creditoFornecedor.desvincular(t, v);
	for (const v of efeito.sair) {
		await creditoFornecedor.excluirLancamento(t, { credito: v.credito, fornecedor: v.fornecedor, tipo: v.tipo, valor: v.valor });
		feitos.push({ codigo: Number(v.credito), fornecedor: v.fornecedor, tipo: String(v.tipo || 'C').toUpperCase(), valor: b.r2(v.valor), excluido: true });
	}
	if (efeito.antecipado > 0) {
		const id = await creditoFornecedor.lancar(t, { fornecedor: tit.pessoa, tipo: 'D', valor: efeito.antecipado, data: tit.data_pagamento || b.agora().data,
			historico: `Estorno de crédito - Data : ${b.dataBr(b.agora().data)}` });
		feitos.push({ codigo: id, fornecedor: tit.pessoa, tipo: 'D', valor: efeito.antecipado, antecipado: true });
	}
	return feitos;
}

/**
 * Estorna a baixa de um título: exclui os lançamentos de caixa e de conta da baixa (com o saldo da conta),
 * os vínculos, e o título volta a ficar em aberto (COD_CAIXA = 0). As sessões de caixa tocadas têm os saldos
 * regravados (aberta ou fechada). Recusa (409): caixa encerrado (estorne o encerramento antes), lançamento de conta
 * já conciliado (desconcilie antes) e baixas com cheque, cartão ou crédito (estorne no SAX desktop).
 */
async function estornar(pedido, opcoes = {}) {
	// Mesma trava da baixa: estornos simultâneos no mesmo caixa regravariam os saldos da sessão sem ver um ao outro.
	// Com transação de quem chama (conciliação), quem chama já ordena as gravações.
	return opcoes.transaction ? estornarNaTransacao(pedido, opcoes) : b.comTravaCodBaixa(() => estornarNaTransacao(pedido, opcoes));
}

// restaurar: { desconto, juros, multa, acrescimo } de antes da baixa (rotina que gravou esses ajustes na baixa, ex.:
// conciliação marketplace); sem ele, o título fica com os ajustes da baixa, como o desktop
async function estornarNaTransacao({ tipo, codigo }, { transaction = null, restaurar = null } = {}) {
	if (!NOME[tipo]) throw new b.ErroBaixa(422, 'Tipo de título inválido (R = a receber, P = a pagar).');
	return b.emTransacao(transaction, async (t) => {
		const tit = await titulo.ler(t, tipo, codigo, { travar: true });
		if (!tit) throw new b.ErroBaixa(404, `${NOME[tipo].titulo[0].toUpperCase()}${NOME[tipo].titulo.slice(1)} ${codigo} não encontrado.`);
		const ident = `O ${NOME[tipo].titulo} ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''}`;
		if (!tit.baixado) throw new b.ErroBaixa(409, `${ident} não está baixado.`);
		if (tipo === 'R' && Number(tit.agrup_origem) > 0) throw new b.ErroBaixa(409, `${ident} foi gerado por agrupamento/desmembramento: o estorno da baixa dele ainda é feito no MaestriaTech desktop.`);
		if (tipo === 'P' && Number(tit.agrup_destino) > 0) {
			// Originador de agrupamento: o desktop também não estorna direto (PAGAR.pas)
			const [gerado] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DOCUMENTO) AS documento FROM ${b.FIN()}.ct_pagar WHERE AGRUP_ORIGEM = :g ORDER BY CODIGO LIMIT 1`, { g: Number(tit.agrup_destino) }, t);
			throw new b.ErroBaixa(409, `${ident} foi agrupado ou desmembrado: estorne a baixa do título gerado pelo agrupamento${gerado ? ` (título ${gerado.codigo}${gerado.documento ? `, doc. ${gerado.documento}` : ''})` : ''}, que desfaz também a dos títulos originais.`);
		}
		// Título a pagar gerado por agrupamento: os originadores baixados junto voltam a ficar em aberto (PAGAR.pas)
		const grupoP = tipo === 'P' && Number(tit.agrup_origem) > 0 && !(await grupoDeFaturaCartao(t, tit.agrup_origem)) ? Number(tit.agrup_origem) : 0;
		const originadoresP = grupoP ? await titulo.originadores(t, grupoP, { travar: true, tipo: 'P' }) : [];

		const [outros] = await b.consultar(`
			SELECT (SELECT COUNT(*) FROM ${b.FIN()}.contas_cheques WHERE CT_PAGAR_RECEB = :c AND PAGAR_RECEB = :tipo) AS cheques,
			       (SELECT COUNT(*) FROM ${b.FIN()}.caixas_cred WHERE CT_PAGAR_RECEB = :c AND PAGAR_RECEB = :tipo) AS creditos_caixa,
			       (SELECT COUNT(*) FROM ${b.FIN()}.contas_cred WHERE CT_PAGAR_RECEB = :c AND PAGAR_RECEB = :tipo) AS creditos_conta,
			       ${tipo === 'R' ? `(SELECT COUNT(*) FROM ${b.FIN()}.contas_cartoes WHERE CT_RECEB = :c)` : '0'} AS cartoes`, { c: tit.codigo, tipo }, t);
		// Pagamentos: o crédito do fornecedor (gerado pelo valor a mais ou usado como forma de pagamento) e os cheques
		// emitidos e recebidos são desfeitos aqui (PAGAR.pas)
		const vCredito = tipo === 'P' ? await creditoFornecedor.vinculos(t, [tit.codigo]) : [];
		const especiais = (tipo === 'P' ? [] : [['cheques', 'cheque'], ['cartoes', 'cartão'], ['creditos_caixa', 'crédito'], ['creditos_conta', 'crédito']])
			.filter(([k]) => Number(outros[k]) > 0).map(([, n]) => n);
		if (especiais.length) throw new b.ErroBaixa(409, `${ident} foi baixado com ${[...new Set(especiais)].join(' e ')}: o estorno dessa baixa ainda é feito no MaestriaTech desktop.`);
		const efeitoCredito = await conferirCreditoNoEstorno(t, tit, vCredito);
		const efeitoCheques = tipo === 'P' ? await pagarFormas.conferirChequesNoEstorno(t, tit) : null;

		const vCaixa = await titulo.vinculosCaixa(t, tipo, tit.codigo);
		const sessoes = [...new Set(vCaixa.map((v) => Number(v.sessao)).filter((s) => s > 0))];
		for (const s of sessoes) {
			const sessao = await caixa.ler(t, s, { travar: true });
			if (sessao && sessao.situacao === 'E') {
				throw new b.ErroBaixa(409, `${ident} foi baixado no caixa ${s} (${sessao.caixa_nome}), que já foi encerrado: estorne o encerramento no Resumo de caixa antes.`);
			}
		}
		const vConta = await titulo.vinculosConta(t, tipo, tit.codigo);
		for (const v of vConta) {
			const mv = await conta.ler(t, v.lancamento);
			if (mv && mv.conciliado === 'S' && (await titulo.outrosUsos(t, 'conta', v.lancamento, v.id)) === 0) {
				throw new b.ErroBaixa(409, `${ident} tem o lançamento ${mv.id} conciliado em ${b.dataBr(mv.data_conciliacao)}: desconcilie antes de estornar a baixa.`);
			}
		}

		// Lote contábil da baixa: encerrado bloqueia; aberto é excluído junto (lote_contabil.js)
		const contabil = tipo === 'P' ? pagarContabil : receberContabil;
		const lotesContabeis = await contabil.conferirNoEstorno(t, ident, [...vCaixa, ...vConta].map((v) => v.cod_baixa), [tit.codigo]);

		// Os originadores usam os mesmos lançamentos (mesmo COD_BAIXA): tiro os vínculos deles antes de excluir os lançamentos
		if (grupoP) await titulo.desvincularOriginadores(t, { tipo: 'P', grupo: grupoP, codBaixas: [...vCaixa, ...vConta].map((v) => v.cod_baixa) });
		const desfeitos = { caixa: [], conta: [] };
		for (const v of vCaixa) {
			await titulo.desvincularCaixa(t, v.id);
			if ((await titulo.outrosUsos(t, 'caixa', v.lancamento, v.id)) === 0) {
				await caixa.excluirLancamento(t, v.lancamento);
				desfeitos.caixa.push(v.lancamento);
			}
		}
		for (const v of vConta) {
			await titulo.desvincularConta(t, v.id);
			if ((await titulo.outrosUsos(t, 'conta', v.lancamento, v.id)) === 0) {
				const mv = await conta.excluir(t, v.lancamento);
				if (mv) desfeitos.conta.push(mv.id);
			} else await rateio.excluirMovimentoTitulo(t, { tipo, titulo: tit.codigo, lancamento: v.lancamento });
		}
		const creditosDesfeitos = await desfazerCreditoNoEstorno(t, tit, vCredito, efeitoCredito);
		const chequesDesfeitos = await pagarFormas.desfazerChequesNoEstorno(t, efeitoCheques);
		const lotesExcluidos = await contabil.excluirNoEstorno(t, lotesContabeis);
		await titulo.limparBaixa(t, tipo, tit.codigo);
		if (grupoP) await titulo.limparOriginadoresPagar(t, grupoP);
		if (restaurar) await titulo.restaurarAjustes(t, tipo, tit.codigo, restaurar);
		const comissaoEstorno = tipo === 'R' ? await comissao.bloquearNoEstorno(t, tit) : null;
		const saldos = {};
		for (const s of sessoes) saldos[s] = await caixa.gravarSaldos(t, s);
		return {
			codigo: tit.codigo, documento: tit.documento, sessoes, lancamentos_excluidos: desfeitos, saldos, comissao: comissaoEstorno, creditos: creditosDesfeitos, cheques: chequesDesfeitos, lotes_contabeis: lotesExcluidos,
			antes: { data_pagamento: tit.data_pagamento, valor_pago: b.r2(tit.valor_pago), caixa: Number(tit.cod_caixa) || '' },
			depois: { data_pagamento: '', valor_pago: '', caixa: '' },
			originadores: originadoresP.map((o) => ({
				codigo: o.codigo, documento: o.documento, valor: b.r2(o.valor),
				antes: { data_pagamento: o.data_pagamento, valor_pago: b.r2(o.valor_pago), desconto: b.r2(o.desconto), juros: b.r2(o.juros) },
				depois: { data_pagamento: '', valor_pago: '', desconto: 0, juros: 0 },
			})),
		};
	});
}

/**
 * GerarPagamento(..., Baixar = True, Concilia) + BaixarPagamento do desktop: título a pagar já baixado na conta
 * (lançamento de débito conciliado na data, saldos sistema e conciliado, contas_mvtos com COD_BAIXA próprio).
 * conciliar: false lança sem conciliar (GerarPagamento(..., Concilia = False) do desktop, ex.: encargos do desconto de duplicatas).
 * Usado pelas taxas e antecipações da conciliadora. Devolve o CODIGO do ct_pagar; `logs` recebe as linhas do log do desktop.
 */
async function gerarPagamentoBaixado(t, logs, { data, centro, valor, plano, filial, fornecedor, conta: contaId, tipoPagamento, documento, historico, dataLancamento, historicoLancamento, conciliar = true, projeto = 0, atividade = 0, parcela = 0 }) {
	// Já nasce pago: fica fora da aprovação por alçada (inserido em aberto, o gatilho de ct_pagar recusaria a baixa)
	// projeto/atividade/parcela: rateio de crédito no banco (cobranca_bancaria/rateio.js); sem eles, como sempre
	const codigo = await titulo.inserirPagar(t, { filial, documento, fornecedor, valor, data, historico, plano, centro, tipoPagamento, pago: true, projeto, atividade, parcela });
	logs.push(['1', `PAGAMENTO - Cód.: ${codigo}; Documento: ${documento}; Fornecedor: ${fornecedor}; Valor: ${b.moeda(valor)}`]);
	const [tipo] = await b.consultar(`SELECT NOME AS nome FROM ${b.FIN()}.tip_rece WHERE CODIGO = :tipoPagamento`, { tipoPagamento: tipoPagamento || 0 }, t);
	logs.push(['5', `BAIXA DE PAGAMENTO - Documento: ${documento}; Valor Pago: ${b.moeda(valor)}; Data do Pgto.: ${b.dataBr(b.agora().data)}`]);
	const lancamento = await conta.lancar(t, {
		conta: contaId, tipo: 'D', valor, plano, centro, data: dataLancamento || b.agora().data, conciliacao: conciliar ? data : '',
		historico: historicoLancamento || `Baixa do Pagamento - Documento: ${documento}; Valor: ${b.moeda(valor)}; Fornecedor: ${fornecedor} ${tipo ? String(tipo.nome || '').trim() : ''}`,
	});
	await titulo.vincularConta(t, { tipo: 'P', titulo: codigo, lancamento, codBaixa: await b.proximoCodigoBaixa(t) });
	return codigo;
}

/** Desfaz um título a pagar gerado por gerarPagamentoBaixado: lançamento(s) de débito, saldos, contas_mvtos e o título. */
async function excluirPagamentoGerado(t, codigo) {
	for (const v of await titulo.vinculosConta(t, 'P', codigo)) {
		await conta.excluir(t, v.lancamento);
		await titulo.desvincularConta(t, v.id);
	}
	await titulo.excluirPagarGerado(t, codigo);
}

/**
 * Baixa pela conciliação do extrato bancário (OFX / Open Finance): um lançamento na conta da linha do extrato, já
 * conciliado na data do banco (saldo do sistema e saldo conciliado, como Lanca_Conta + Saldo_Conta do desktop), ligado
 * a um ou mais títulos com o mesmo COD_BAIXA (reservado pela trava de quem chama: use dentro de comTravaCodBaixa e da
 * transação da conciliação). Cada título:
 *   { tipo, codigo, valorPago, juros?, multa?, desconto?, parcial?: { vencimentoRestante } }
 * O total pago tem de ser o valor da linha (409 se não for). Pago maior que o devido: a diferença já vem como juros/multa;
 * menor: desconto ou baixa parcial (dividirParcial). Nunca quita o título sem uma dessas escolhas (409).
 * Devolve { lancamento, cod_baixa, titulos: [{ codigo, documento, antes, depois, parcial? }] }.
 */
async function baixarPeloExtrato(t, { conta: contaId, tipoLancamento, data, valorLinha, historico, titulos: lista, codBaixa }) {
	if (!Array.isArray(lista) || !lista.length) throw new b.ErroBaixa(422, 'Escolha ao menos um título.');
	const lidos = [];
	for (const x of [...lista].sort((p, q) => p.codigo - q.codigo)) {
		const tit = await titulo.ler(t, x.tipo, x.codigo, { travar: true });
		const nome = NOME[x.tipo] ? NOME[x.tipo].titulo : 'título';
		if (!tit) throw new b.ErroBaixa(404, `O ${nome} ${x.codigo} não foi encontrado.`);
		const ident = `O ${nome} ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''}`;
		if (tit.baixado) throw new b.ErroBaixa(409, `${ident} já está baixado${tit.data_pagamento ? ` em ${b.dataBr(tit.data_pagamento)}` : ''}.`);
		if (Number(tit.agrup_destino) > 0) throw new b.ErroBaixa(409, `${ident} foi agrupado ou desmembrado e não é baixado diretamente.`);
		if (x.tipo === 'R' && Number(tit.agrup_origem) > 0) throw new b.ErroBaixa(409, `${ident} foi gerado por agrupamento/desmembramento: a baixa dele ainda é feita no MaestriaTech desktop.`);
		if (x.tipo === 'R') {
			const [cartao] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.contas_cartoes WHERE CT_RECEB = :c`, { c: tit.codigo }, t);
			if (Number(cartao && cartao.qtd) > 0) throw new b.ErroBaixa(409, `${ident} é de venda no cartão: a baixa dele é feita pela conciliação de cartões.`);
		}
		// Acréscimo (outros valores) só existe no título a receber
		const ajuste = { desconto: x.desconto, juros: x.juros, multa: x.multa, acrescimo: x.tipo === 'R' ? x.acrescimo : undefined };
		Object.keys(ajuste).forEach((k) => { if (ajuste[k] === undefined || ajuste[k] === null || ajuste[k] === '') delete ajuste[k]; else ajuste[k] = b.r2(ajuste[k]); });
		if (Object.values(ajuste).some((v) => v < 0)) throw new b.ErroBaixa(422, `${ident}: desconto, juros, multa e outros valores não podem ser negativos.`);
		const devido = totalDevido(tit, ajuste);
		const pago = b.r2(x.valorPago);
		if (!(pago > 0)) throw new b.ErroBaixa(422, `${ident}: informe o valor pago.`);
		if (!x.parcial && Math.abs(pago - devido) > 0.004) {
			throw new b.ErroBaixa(409, `${ident}: o valor do banco (R$ ${b.moeda(pago)}) é diferente do total do título (R$ ${b.moeda(devido)}). Escolha como tratar a diferença (juros/multa, desconto ou baixa parcial).`, { diferenca: b.r2(pago - devido), titulo: tit.codigo });
		}
		if (x.parcial && !(pago < devido)) throw new b.ErroBaixa(422, `${ident}: baixa parcial só quando o valor do banco é menor que o total do título.`);
		if (x.tipo === 'P' && x.parcial && Number(tit.agrup_origem) > 0) throw new b.ErroBaixa(409, `${ident} foi gerado por agrupamento/desmembramento: a baixa parcial dele ainda é feita no MaestriaTech desktop.`);
		await conferirAlcada(x.tipo, [tit.codigo], t);
		await cartaoCorporativo.conferirAvulsa(x.tipo, [tit.codigo], t);
		lidos.push({ x, tit, ajuste, pago });
	}
	const total = b.r2(lidos.reduce((s, l) => s + l.pago, 0));
	if (Math.abs(total - b.r2(valorLinha)) > 0.004) throw new b.ErroBaixa(409, `A soma dos títulos (R$ ${b.moeda(total)}) é diferente do valor da linha do extrato (R$ ${b.moeda(valorLinha)}).`);
	const primeiro = lidos[0].tit;
	const lancamento = await conta.lancar(t, {
		conta: contaId, tipo: tipoLancamento, valor: total, plano: primeiro.plano, centro: primeiro.centro, data, conciliacao: data, historico,
		extras: { ID_PROJETO: primeiro.projeto || null, ID_ATIVIDADE: primeiro.atividade || null, COMPETENCIA: b.competencia(data), LANCAMENTO_DIRETO: 'N' },
	});
	const feitos = [];
	for (const { x, tit, ajuste, pago } of lidos) {
		const antes = { data_pagamento: tit.data_pagamento, valor_pago: b.r2(tit.valor_pago), desconto: b.r2(tit.desconto), juros: b.r2(tit.juros), multa: b.r2(tit.multa), valor: b.r2(tit.valor), ...(x.tipo === 'R' ? { acrescimo: b.r2(tit.acrescimo) } : {}) };
		let parcial = null;
		// Parcial com ajuste: o restante é calculado sobre o total já com o desconto/juros/multa/acréscimo informados
		if (x.parcial) parcial = await titulo.dividirParcial(t, x.tipo, { ...tit, ...ajuste }, { pago, vencimentoRestante: x.parcial.vencimentoRestante });
		await titulo.vincularConta(t, { tipo: x.tipo, titulo: tit.codigo, lancamento, codBaixa, rateio: pago });
		await titulo.gravarBaixa(t, x.tipo, tit.codigo, { data, valorPago: pago, ...ajuste });
		// Título a pagar gerado por agrupamento/desmembramento: os originadores são baixados junto (BAIXAR_PAGAR.pas)
		const agrupamento = x.tipo === 'P' && Number(tit.agrup_origem) > 0
			? await baixarAgrupamentoPagar(t, {
				tit, desconto: ajuste.desconto !== undefined ? ajuste.desconto : tit.desconto, juros: ajuste.juros !== undefined ? ajuste.juros : tit.juros,
				data, vencimentoRestante: await vencimentoRestantePagar(t, tit, data), codBaixa, idInterna: ((await dadosPagar(t, [tit.codigo])).get(tit.codigo) || {}).id_interna,
			})
			: null;
		const comissaoFeita = x.tipo === 'R' && !x.parcial ? await comissao.liberarNaBaixa(t, tit) : null;
		feitos.push({
			tipo: x.tipo, codigo: tit.codigo, documento: tit.documento, filial: tit.filial, antes, parcial, comissao: comissaoFeita, agrupamento,
			depois: { data_pagamento: data, valor_pago: pago, ...ajuste, ...(parcial ? { valor: parcial.valor_original } : {}) },
		});
	}
	return { lancamento, cod_baixa: codBaixa, titulos: feitos };
}

// Recebimentos com todas as espécies (dinheiro, Pix, cheque, cartão, crédito do cliente, troco, parcial): receber.js
const receber = require('./receber');

/**
 * Baixa pelo retorno do banco (pagamento por remessa CNAB, services/financeiro/remessa_pagamento): o banco confirmou
 * o pagamento (ocorrência 00). Um lançamento de débito por título na conta do convênio, na data real e com o valor
 * real do pagamento, **sem conciliar** — a conciliação pelo extrato concilia esse lançamento com a linha do banco,
 * sem baixar de novo. Pago a mais que o devido entra como juros; a menos, como desconto. A conexão marca
 * @pagamento_retorno = 1: o gatilho de ct_pagar só aceita a baixa do título enviado ao banco por este caminho.
 * Use dentro de comTravaCodBaixa (o código da baixa é reservado aqui) e da transação de quem chama.
 * pedido: { conta, codigo, data, valorPago, historico } → { codigo, cod_baixa, lancamento, antes, depois } ou null (já baixado).
 */
async function baixarPeloRetornoBancario(t, { conta: contaId, codigo, data, valorPago, historico }) {
	const dia = b.dataValida(data);
	if (!dia) throw new b.ErroBaixa(422, 'Retorno sem a data do pagamento.');
	const c = await conta.dados(t, contaId);
	if (!c) throw new b.ErroBaixa(422, `Conta movimento ${contaId} do convênio não encontrada.`);
	const tit = await titulo.ler(t, 'P', codigo, { travar: true });
	if (!tit) throw new b.ErroBaixa(404, `Título a pagar ${codigo} não encontrado.`);
	if (tit.baixado) return null;
	await conferirAlcada('P', [tit.codigo], t);
	const pago = b.r2(valorPago) || totalDevido(tit);
	const devido = totalDevido(tit);
	const ajustes = {};
	if (pago > devido) ajustes.juros = b.r2((Number(tit.juros) || 0) + (pago - devido));
	if (pago < devido) ajustes.desconto = b.r2((Number(tit.desconto) || 0) + (devido - pago));
	const codBaixa = await b.proximoCodigoBaixa(t);
	await b.executar('SET @pagamento_retorno = 1', {}, t);
	try {
		const mv = await conta.lancar(t, {
			conta: c.codigo, tipo: 'D', valor: pago, plano: tit.plano, centro: tit.centro, data: dia,
			historico: historico || `Pagamento pelo banco: ${tit.documento || tit.codigo}`,
			extras: { ID_PROJETO: tit.projeto || null, ID_ATIVIDADE: tit.atividade || null },
		});
		await titulo.vincularConta(t, { tipo: 'P', titulo: tit.codigo, lancamento: mv, codBaixa, rateio: pago });
		await titulo.gravarBaixa(t, 'P', tit.codigo, { data: dia, valorPago: pago, ...ajustes });
		// Título gerado por agrupamento/desmembramento: os originadores são baixados junto (BAIXAR_PAGAR.pas)
		const agrupamento = Number(tit.agrup_origem) > 0
			? await baixarAgrupamentoPagar(t, {
				tit, desconto: ajustes.desconto !== undefined ? ajustes.desconto : tit.desconto, juros: ajustes.juros !== undefined ? ajustes.juros : tit.juros,
				data: dia, vencimentoRestante: await vencimentoRestantePagar(t, tit, dia), codBaixa, idInterna: ((await dadosPagar(t, [tit.codigo])).get(tit.codigo) || {}).id_interna,
			})
			: null;
		return {
			codigo: tit.codigo, cod_baixa: codBaixa, lancamento: mv, agrupamento,
			antes: { data_pagamento: tit.data_pagamento, valor_pago: b.r2(tit.valor_pago) }, depois: { data_pagamento: dia, valor_pago: pago, ...ajustes },
		};
	} finally {
		await b.executar('SET @pagamento_retorno = 0', {}, t);
	}
}

module.exports = {
	pagarContabil,
	receberContabil,
	banco: b, conta, titulo, caixa, credito: creditoCliente, creditoFornecedor, pagarFormas, ErroBaixa: b.ErroBaixa, receber,
	totalDevido, normalizarPedido, conferirTitulos, conferirBaixaMultipla, conferirAceite, baixar, estornar, comissao,
	gerarPagamentoBaixado, excluirPagamentoGerado, baixarPeloExtrato, baixarPeloRetornoBancario,
	parametrosPagar, dadosPagar, historicoPadraoPagar, baixarAgrupamentoPagar, grupoDeFaturaCartao,
	// Baixa pelo link de pagamento (XKEY Pagamentos / PIX Sicredi): services/financeiro/link_pagamento
	link: require('./link_pagamento'),
	// Fatura do cartão corporativo: services/financeiro/cartao_corporativo
	cartaoCorporativo,
	// Transação de pagamentos com recebimentos (encontro de contas): services/financeiro/transacao_recebimento.js
	transacaoTitulos: require('./transacao_titulos'),
};
