const c = require('../cnab240');

/*
 * Sicoob (756) — CNAB 240 de cobrança: remessa e retorno.
 *
 * Fonte de verdade: planilha oficial do Sicoob "Layout CNAB240" (docs/manuais/bancos/sicoob/
 * sicoob_cobranca_layout_cnab240_2024-10.xls, abas "03.Remessa - Opção CNAB240", "04.Retorno - Opção CNAB240" e
 * "02.Especificações do Boleto"), resumida em docs/manuais/bancos/sicoob/cnab240_cobranca.md (seções citadas abaixo
 * como "doc 3.3" etc.). Onde o desktop (ACBr, ACBrBancoSicoob.pas) faz diferente e isso pode mudar a aceitação pelo
 * banco, o ponto virou uma opção em OPCOES (doc seção 6), para o "teste dourado" com os arquivos reais da cliente.
 *
 * Interface (cnab240.js):
 *   gerarRemessa({ convenio, empresa, nsa, data, itens, opcoes }) → { conteudo, registros, nome, titulos, valorTotal }
 *   lerRetorno(texto) → { banco, beneficiario, convenio, agencia, conta, nsa, dataGeracao, dataCredito, teste, ocorrencias }
 */

// Lido na hora do uso: bancos/sicoob.js também carrega este arquivo (require circular).
const perfil = () => require('./sicoob');

const BANCO = '756';

/**
 * Pontos em que a planilha e o desktop (ACBr) divergem ou que dependem do contrato. O padrão segue a planilha; cada
 * um pode ser trocado por convênio (convenio.opcoes_cnab) ou na chamada (opcoes), até a conferência com o arquivo real.
 */
const OPCOES = {
	// Header de arquivo 33–52: planilha = brancos; ACBr grava o convênio (doc 6 item 1). true = como o ACBr.
	convenioNoHeader: false,
	// Tipo de formulário no nosso número (P 52): 1, 3, 4 ou 6; ACBr usa sempre 4 (doc 3.3.1 e 6 item 3).
	tipoFormulario: '4',
	// Carteira (P 58 e 1ª posição do campo livre do código de barras): 1 = simples (Contracapa "1/01").
	carteira: '1',
	// Segmento S (mensagens 5 a 9): a planilha fala em "4 segmentos por título" e o ACBr sempre manda (doc 6 item 14).
	segmentoS: true,
	// Segmentos dos movimentos que não são entrada (baixa, prorrogação, valor). A planilha não diz; o padrão aqui é só
	// o P, que leva o vencimento e o valor novos. O ACBr manda P, Q, R e S em todo movimento: 'PQRS' fica igual a ele.
	segmentosInstrucao: 'P',
	// Código de movimento da alteração de valor: 47 "Alteração do valor nominal do título" (planilha, doc 3.8). O ACBr
	// não gera o 47; quem altera valor pelo desktop usa 31 "Alterações de outros dados". Trocar para '31' se recusado.
	movimentoValor: '47',
	// Totais do trailer de lote (24–46): títulos de todos os movimentos do lote, como o ACBr. false = só as entradas.
	totaisTodosMovimentos: true,
};

const MOVIMENTOS = { ENTRADA: '01', BAIXA: '02', VENCIMENTO: '06' }; // VALOR: OPCOES.movimentoValor

// Espécie do título (P 107–108, doc 3.9); sigla desconhecida → 99 outros, como o ACBr.
const ESPECIES = {
	CH: '01', DM: '02', DMI: '03', DS: '04', DSI: '05', DR: '06', LC: '07', NCC: '08', NCE: '09', NCI: '10', NCR: '11', NP: '12', NPR: '13',
	TM: '14', TS: '15', NS: '16', RC: '17', FAT: '18', ND: '19', AP: '20', ME: '21', PC: '22', NF: '23', DD: '24', CPR: '25', CC: '31', BDP: '32',
};

// ------------------------------------------------------------------------------------------- conta do convênio

/** Agência/cooperativa: '4340' ou '4340-7' → { numero: '4340', dv: '7' } (sem DV → '0', como o ACBr e o retorno). */
function cooperativa(agencia) {
	const [n, dv] = String(agencia ?? '').split('-');
	return { numero: c.soDigitos(n).slice(-4).padStart(4, '0'), dv: c.soDigitos(dv).slice(0, 1) || '0' };
}

/** Conta corrente: '000001837-6' → { numero: '1837', dv: '6' }; só dígitos ('18376') → o último é o DV. */
function contaCorrente(convenio) {
	const conta = (convenio.conta && (convenio.conta.numero || convenio.conta.conta)) || convenio.conta_corrente || convenio.contaCorrente || '';
	const t = String(conta);
	if (t.includes('-')) {
		const [n, dv] = t.split('-');
		return { numero: c.soDigitos(n), dv: c.soDigitos(dv).slice(0, 1) || '0' };
	}
	const d = c.soDigitos(t);
	return { numero: d.slice(0, -1), dv: d.slice(-1) || '0' };
}

const numeroCliente = (cv) => c.soDigitos(cv.numero_cliente ?? cv.numeroCliente ?? '');
const modalidade = (cv) => c.num(cv.modalidade ?? cv.codigoModalidade ?? 1, 2);
const agenciaDe = (cv) => (cv.conta && cv.conta.agencia) || cv.agencia || '';

function opcoesDe(convenio, extra) {
	return { ...OPCOES, ...((convenio && (convenio.opcoes_cnab || convenio.opcoesCnab)) || {}), ...(extra || {}) };
}

// ------------------------------------------------------------------------------------------- remessa

/** Campos 18–37 comuns aos headers e ao P: cooperativa (5) + DV + conta (12) + DV. */
const contaCampos = (ini, coop, conta) => [
	[ini, ini + 4, c.num(coop.numero, 5)], [ini + 5, ini + 5, c.alfa(coop.dv, 1)],
	[ini + 6, ini + 17, c.num(conta.numero, 12)], [ini + 18, ini + 18, c.num(conta.dv, 1)],
];

const inscricao = (doc) => (c.soDigitos(doc).length === 11 ? '1' : '2');

function headerArquivo(ctx) {
	const { empresa, convenio, nsa, data, o } = ctx;
	return c.linha([
		[1, 3, BANCO], [4, 7, '0000'], [8, 8, '0'], [9, 17, c.alfa('', 9)],
		[18, 18, inscricao(empresa.cnpj)], [19, 32, c.num(empresa.cnpj, 14)],
		[33, 52, c.alfa(o.convenioNoHeader ? numeroCliente(convenio) : '', 20)],
		...contaCampos(53, ctx.coop, ctx.conta),
		[72, 72, '0'], // DV ag/conta (doc 3.1)
		[73, 102, c.alfa(empresa.nome, 30)], [103, 132, c.alfa('SICOOB', 30)], [133, 142, c.alfa('', 10)],
		[143, 143, '1'], [144, 151, c.data8(data)], [152, 157, c.hora6(data)], [158, 163, c.num(nsa, 6)],
		[164, 166, c.num(convenio.layout_arquivo || '081', 3)], [167, 171, '00000'], [172, 191, c.alfa('', 20)],
		// Reservado da empresa: a planilha manda brancos; no arquivo de teste vai "REMESSA-TESTE" (só controle nosso,
		// o banco não lê este campo — confirmar com a cooperativa se há outro jeito de marcar teste).
		[192, 211, c.alfa(String(convenio.arquivo_teste || 'N').toUpperCase() === 'S' ? 'REMESSA-TESTE' : '', 20)],
		[212, 240, c.alfa('', 29)],
	], 'header de arquivo');
}

function headerLote(ctx) {
	const { empresa, convenio, nsa, data } = ctx;
	return c.linha([
		[1, 3, BANCO], [4, 7, '0001'], [8, 8, '1'], [9, 9, 'R'], [10, 11, '01'], [12, 13, c.alfa('', 2)],
		[14, 16, c.num(convenio.layout_lote || '040', 3)], [17, 17, ' '],
		[18, 18, inscricao(empresa.cnpj)], [19, 33, c.num(empresa.cnpj, 15)], [34, 53, c.alfa('', 20)],
		...contaCampos(54, ctx.coop, ctx.conta),
		[73, 73, ' '], [74, 103, c.alfa(empresa.nome, 30)], [104, 143, c.alfa('', 40)], [144, 183, c.alfa('', 40)],
		[184, 191, c.num(nsa, 8)], // número remessa/retorno: o mesmo NSA, como o ACBr (doc 5.2)
		[192, 199, c.data8(data)], [200, 207, '00000000'], [208, 240, c.alfa('', 33)],
	], 'header de lote');
}

/** Nosso número (P 38–57, doc 3.3.1): nº + DV em 10 posições, parcela, modalidade, tipo de formulário, 5 brancos. */
function nossoNumeroCampo(ctx, boleto) {
	const parcela = c.num(Math.min(99, Math.max(1, Number(boleto.parcela) || 1)), 2);
	let numero = '0000000000'; // Sicoob emite (P 61 = 1): o banco numera e o campo vai zerado
	if (!boleto.bancoEmite) {
		if (!Number(boleto.nossoNumero)) throw new Error(`CNAB 240 Sicoob: título ${boleto.identificacao || boleto.seuNumero} sem nosso número.`);
		const dv = perfil().dv(ctx.coop.numero, ctx.cliente, Number(boleto.nossoNumero));
		numero = c.num(`${Number(boleto.nossoNumero)}${dv}`, 10);
	}
	return `${numero}${parcela}${modalidade(ctx.convenio)}${c.num(ctx.o.tipoFormulario, 1)}${' '.repeat(5)}`;
}

/** Protesto/negativação (P 221–223): 1 corridos, 2 úteis, 8 negativação sem protesto, 3 nenhum. */
function protestoCampos(boleto) {
	if (boleto.protesto && Number(boleto.protesto.dias) > 0) return [boleto.protesto.uteis ? '2' : '1', c.num(Math.min(99, boleto.protesto.dias), 2)];
	if (boleto.negativacao && Number(boleto.negativacao.dias) > 0) return ['8', c.num(Math.min(99, boleto.negativacao.dias), 2)];
	return ['3', '00'];
}

const controle = (seq, seg, mov) => [[1, 3, BANCO], [4, 7, '0001'], [8, 8, '3'], [9, 13, c.num(seq, 5)], [14, 14, seg], [15, 15, ' '], [16, 17, mov]];

function segmentoP(ctx, seq, mov, boleto) {
	const juros = boleto.juros && Number(boleto.juros.valorDia) >= 0.01 ? boleto.juros : null;
	const desc = boleto.desconto && Number(boleto.desconto.valor) > 0 ? boleto.desconto : null;
	const [codProtesto, prazoProtesto] = protestoCampos(boleto);
	return c.linha([
		...controle(seq, 'P', mov),
		[18, 22, c.num(ctx.coop.numero, 5)], [23, 23, c.alfa(ctx.coop.dv, 1)], [24, 35, c.num(ctx.conta.numero, 12)], [36, 36, c.num(ctx.conta.dv, 1)],
		[37, 37, ' '],
		[38, 57, nossoNumeroCampo(ctx, boleto)],
		[58, 58, c.num(ctx.o.carteira, 1)], [59, 59, '0'], [60, 60, ' '],
		[61, 61, boleto.bancoEmite ? '1' : '2'], [62, 62, boleto.bancoDistribui ? '1' : '2'],
		[63, 77, c.alfa(boleto.seuNumero, 15)], [78, 85, c.data8(boleto.vencimento)], [86, 100, c.valor(boleto.valor, 15)],
		[101, 105, '00000'], [106, 106, ' '],
		[107, 108, ESPECIES[String(boleto.especie || 'DM').toUpperCase()] || '99'], [109, 109, boleto.aceite ? 'A' : 'N'],
		[110, 117, c.data8(boleto.emissao)],
		// Juros: 1 = valor por dia (montagem.js calcula R$/dia); data maior que o vencimento (doc 6 item 8); 0 = isento
		[118, 118, juros ? '1' : '0'], [119, 126, c.data8(juros && juros.data)], [127, 141, c.valor(juros ? juros.valorDia : 0, 15)],
		// Desconto 1: 1 = valor fixo até a data; 0 = sem desconto
		[142, 142, desc ? '1' : '0'], [143, 150, c.data8(desc && desc.data)], [151, 165, c.valor(desc ? desc.valor : 0, 15)],
		[166, 180, c.valor(0, 15)], [181, 195, c.valor(boleto.abatimento || 0, 15)],
		[196, 220, c.alfa(boleto.identificacao, 25)],
		[221, 221, codProtesto], [222, 223, prazoProtesto],
		[224, 224, '0'], [225, 227, '   '], [228, 229, '09'], [230, 239, '0000000000'], [240, 240, ' '],
	], 'segmento P');
}

function segmentoQ(ctx, seq, mov, boleto) {
	const p = boleto.pagador || {};
	const cep = c.num(p.cep, 8);
	return c.linha([
		...controle(seq, 'Q', mov),
		[18, 18, inscricao(p.documento)], [19, 33, c.num(p.documento, 15)], [34, 73, c.alfa(p.nome, 40)],
		[74, 113, c.alfa(p.endereco, 40)], [114, 128, c.alfa(p.bairro, 15)], [129, 133, cep.slice(0, 5)], [134, 136, cep.slice(5)],
		[137, 151, c.alfa(p.cidade, 15)], [152, 153, c.alfa(p.uf, 2)],
		[154, 154, '0'], [155, 169, c.num(0, 15)], [170, 209, c.alfa('', 40)], // sem sacador/avalista
		[210, 212, '000'], [213, 232, c.alfa('', 20)], [233, 240, c.alfa('', 8)],
	], 'segmento Q');
}

function segmentoR(ctx, seq, mov, boleto) {
	const multa = boleto.multa && Number(boleto.multa.percentual) > 0 ? boleto.multa : null;
	return c.linha([
		...controle(seq, 'R', mov),
		[18, 18, '0'], [19, 26, '00000000'], [27, 41, c.valor(0, 15)], // desconto 2
		[42, 42, '0'], [43, 50, '00000000'], [51, 65, c.valor(0, 15)], // desconto 3
		// Multa: 2 = percentual (montagem.js guarda %), data maior que o vencimento; 0 = isento
		[66, 66, multa ? '2' : '0'], [67, 74, c.data8(multa && multa.data)], [75, 89, c.valor(multa ? multa.percentual : 0, 15)],
		[90, 99, c.alfa('', 10)], [100, 139, c.alfa('', 40)], [140, 179, c.alfa('', 40)], [180, 199, c.alfa('', 20)],
		[200, 207, '00000000'], [208, 210, '000'], [211, 215, '00000'], [216, 216, ' '], [217, 228, c.num(0, 12)],
		[229, 229, ' '], [230, 230, ' '], [231, 231, '0'], [232, 240, c.alfa('', 9)],
	], 'segmento R');
}

function segmentoS(ctx, seq, mov, boleto) {
	const m = (boleto.mensagens || []).map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 5);
	return c.linha([
		...controle(seq, 'S', mov),
		[18, 18, '3'], // tipo de impressão 3 (doc 3.6)
		[19, 58, c.alfa(m[0], 40)], [59, 98, c.alfa(m[1], 40)], [99, 138, c.alfa(m[2], 40)], [139, 178, c.alfa(m[3], 40)], [179, 218, c.alfa(m[4], 40)],
		[219, 240, c.alfa('', 22)],
	], 'segmento S');
}

/**
 * Segmento Y-50 (rateio de crédito, planilha "03.Remessa", REGISTRO DETALHE Y-50): um por fornecedor do rateio, logo
 * depois dos segmentos da entrada. A conta da empresa (convênio) não vai: fica com o restante. Cálculo 1 = valor
 * cobrado, tipo 1 = percentual com 3 casas; crédito no mesmo dia (floating 0, sem data). Rejeições e ISPB em branco.
 * A parcela do rateio (140–145, "Alfa" na planilha) vai em zeros à esquerda: conferir no primeiro arquivo homologado.
 */
function segmentoY50(ctx, seq, mov, boleto, d, parcela) {
	return c.linha([
		...controle(seq, 'Y', mov),
		[18, 19, '50'],
		[20, 24, c.num(ctx.coop.numero, 5)], [25, 25, c.alfa(ctx.coop.dv, 1)], [26, 37, c.num(ctx.conta.numero, 12)], [38, 38, c.num(ctx.conta.dv, 1)], [39, 39, '0'],
		[40, 59, nossoNumeroCampo(ctx, boleto)],
		[60, 60, '1'], [61, 61, '1'], [62, 76, c.valor(d.percentual, 15, 3)],
		[77, 79, c.num(d.banco, 3)], [80, 84, c.num(d.agencia, 5)], [85, 85, c.alfa(d.agenciaDv || '0', 1)],
		[86, 97, c.num(d.conta, 12)], [98, 98, c.alfa(d.contaDv || '0', 1)], [99, 99, '0'],
		[100, 139, c.alfa(d.titular, 40)], [140, 145, c.num(parcela, 6)],
		[146, 148, '000'], [149, 156, '00000000'], [157, 166, c.alfa('', 10)], [167, 174, c.alfa('', 8)], [175, 240, c.alfa('', 66)],
	], 'segmento Y-50');
}

function trailerLote(qtdRegistros, titulos, total) {
	return c.linha([
		[1, 3, BANCO], [4, 7, '0001'], [8, 8, '5'], [9, 17, c.alfa('', 9)],
		[18, 23, c.num(qtdRegistros, 6)], [24, 29, c.num(titulos, 6)], [30, 46, c.valor(total, 17)],
		[47, 52, '000000'], [53, 69, c.valor(0, 17)], [70, 75, '000000'], [76, 92, c.valor(0, 17)],
		[93, 98, '000000'], [99, 115, c.valor(0, 17)], [116, 123, c.alfa('', 8)], [124, 240, c.alfa('', 117)],
	], 'trailer de lote');
}

function trailerArquivo(qtdRegistros) {
	return c.linha([
		[1, 3, BANCO], [4, 7, '9999'], [8, 8, '9'], [9, 17, c.alfa('', 9)],
		[18, 23, '000001'], [24, 29, c.num(qtdRegistros, 6)], [30, 35, '000000'], [36, 240, c.alfa('', 205)],
	], 'trailer de arquivo');
}

/** Nome do arquivo como o desktop (ACBr): cbDDMMnn.rem, nn = NSA % 100 (a planilha não define nome, doc 5.2). */
function nomeArquivo(data, nsa) {
	const d = data instanceof Date ? data : new Date();
	return `cb${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${String((Number(nsa) || 0) % 100).padStart(2, '0')}.rem`;
}

function movimentoDe(item, o) {
	const m = String(item.movimento || 'ENTRADA').toUpperCase();
	if (m === 'VALOR') return c.num(o.movimentoValor, 2);
	if (!MOVIMENTOS[m]) throw new Error(`CNAB 240 Sicoob: movimento "${item.movimento}" não suportado.`);
	return MOVIMENTOS[m];
}

/**
 * Arquivo de remessa com um lote. ENTRADA → P, Q, R (+ S com OPCOES.segmentoS) (+ Y-50 por fornecedor do rateio de
 * crédito, boleto.rateio); BAIXA/VENCIMENTO/VALOR → os
 * segmentos de OPCOES.segmentosInstrucao (padrão só o P, que leva o vencimento e o valor atuais do boleto).
 */
function gerarRemessa({ convenio, empresa, nsa, data = new Date(), itens = [], opcoes = null }) {
	if (!convenio || !empresa) throw new Error('CNAB 240 Sicoob: informe o convênio e a empresa.');
	if (!itens.length) throw new Error('CNAB 240 Sicoob: remessa sem títulos.');
	const o = opcoesDe(convenio, opcoes);
	const ctx = { convenio, empresa, nsa, data, o, coop: cooperativa(agenciaDe(convenio)), conta: contaCorrente(convenio), cliente: numeroCliente(convenio) };
	if (!ctx.cliente) throw new Error('CNAB 240 Sicoob: convênio sem o código do cliente (beneficiário).');
	if (!c.soDigitos(ctx.conta.numero)) throw new Error('CNAB 240 Sicoob: convênio sem a conta corrente.');

	const linhasArq = [headerArquivo(ctx), headerLote(ctx)];
	let seq = 0;
	let titulos = 0;
	let total = 0;
	for (const item of itens) {
		const mov = movimentoDe(item, o);
		const b = item.boleto || {};
		const entrada = mov === MOVIMENTOS.ENTRADA;
		const segs = entrada ? `PQR${o.segmentoS ? 'S' : ''}` : String(o.segmentosInstrucao || 'P').toUpperCase();
		for (const s of segs) {
			seq += 1;
			if (s === 'P') linhasArq.push(segmentoP(ctx, seq, mov, b));
			else if (s === 'Q') linhasArq.push(segmentoQ(ctx, seq, mov, b));
			else if (s === 'R') linhasArq.push(segmentoR(ctx, seq, mov, b));
			else if (s === 'S') linhasArq.push(segmentoS(ctx, seq, mov, b));
			else throw new Error(`CNAB 240 Sicoob: segmento "${s}" desconhecido.`);
		}
		// Rateio de crédito: Y-50 de cada fornecedor só na entrada (os percentuais não mudam nas instruções)
		if (entrada && b.rateio && Array.isArray(b.rateio.destinatarios)) {
			b.rateio.destinatarios.forEach((d, i) => {
				seq += 1;
				linhasArq.push(segmentoY50(ctx, seq, mov, b, d, i + 1));
			});
		}
		if (entrada || o.totaisTodosMovimentos) {
			titulos += 1;
			total += Math.round((Number(b.valor) || 0) * 100);
		}
	}
	// Trailer de lote: header do lote + detalhes + o próprio trailer (doc 3.7)
	linhasArq.push(trailerLote(seq + 2, titulos, total / 100));
	linhasArq.push(trailerArquivo(linhasArq.length + 1));
	return {
		conteudo: linhasArq.join(c.CRLF) + c.CRLF, // CRLF também na última linha
		registros: linhasArq.length, nome: nomeArquivo(data, nsa), titulos, valorTotal: total / 100,
	};
}

// ------------------------------------------------------------------------------------------- retorno

/** Códigos de movimento do retorno (T/U 16–17, doc 4.6) → [tipo do evento, descrição da planilha]. */
const OCORRENCIAS = {
	'02': ['ENTRADA', 'Entrada confirmada'],
	'03': ['REJEICAO', 'Entrada rejeitada'],
	'04': ['OUTRA', 'Transferência de carteira/entrada'],
	'05': ['OUTRA', 'Transferência de carteira/baixa'],
	'06': ['LIQUIDACAO', 'Liquidação'],
	'07': ['ALTERACAO', 'Confirmação do recebimento da instrução de desconto'],
	'08': ['ALTERACAO', 'Confirmação do recebimento do cancelamento do desconto'],
	'09': ['BAIXA', 'Baixa'],
	'11': ['OUTRA', 'Títulos em carteira (em ser)'],
	'12': ['ALTERACAO', 'Confirmação recebimento instrução de abatimento'],
	'13': ['ALTERACAO', 'Confirmação recebimento instrução de cancelamento abatimento'],
	'14': ['ALTERACAO', 'Confirmação recebimento instrução alteração de vencimento'],
	'15': ['OUTRA', 'Franco de pagamento'],
	'17': ['LIQUIDACAO', 'Liquidação após baixa ou liquidação título não registrado'],
	'19': ['PROTESTO', 'Confirmação recebimento instrução de protesto'],
	'20': ['ALTERACAO', 'Confirmação recebimento instrução de sustação/cancelamento de protesto'],
	'23': ['PROTESTO', 'Remessa a cartório (aponte em cartório)'],
	'24': ['ALTERACAO', 'Retirada de cartório e manutenção em carteira'],
	'25': ['PROTESTO', 'Protestado e baixado (baixa por ter sido protestado)'],
	'26': ['REJEICAO', 'Instrução rejeitada'],
	'27': ['ALTERACAO', 'Confirmação do pedido de alteração de outros dados'],
	'28': ['TARIFA', 'Débito de tarifas/custas'],
	'29': ['OUTRA', 'Ocorrências do pagador'],
	'30': ['REJEICAO', 'Alteração de dados rejeitada'],
	'33': ['RATEIO', 'Confirmação da alteração dos dados do rateio de crédito'],
	'34': ['RATEIO', 'Confirmação do cancelamento dos dados do rateio de crédito'],
	'35': ['OUTRA', 'Confirmação do desagendamento do débito automático'],
	'36': ['OUTRA', 'Confirmação de envio de e-mail/SMS'],
	'37': ['OUTRA', 'Envio de e-mail/SMS rejeitado'],
	'38': ['ALTERACAO', 'Confirmação de alteração do prazo limite de recebimento'],
	'39': ['ALTERACAO', 'Confirmação de dispensa de prazo limite de recebimento'],
	'40': ['ALTERACAO', 'Confirmação da alteração do número do título dado pelo beneficiário'],
	'41': ['ALTERACAO', 'Confirmação da alteração do número controle do participante'],
	'42': ['ALTERACAO', 'Confirmação da alteração dos dados do pagador'],
	'43': ['ALTERACAO', 'Confirmação da alteração dos dados do sacador/avalista'],
	'44': ['OUTRA', 'Título pago com cheque devolvido'],
	'45': ['OUTRA', 'Título pago com cheque compensado'],
	'46': ['ALTERACAO', 'Instrução para cancelar protesto confirmada'],
	'47': ['PROTESTO', 'Instrução para protesto para fins falimentares confirmada'],
	'48': ['OUTRA', 'Confirmação de instrução de transferência de carteira/modalidade de cobrança'],
	'49': ['OUTRA', 'Alteração de contrato de cobrança'],
	'50': ['OUTRA', 'Título pago com cheque pendente de liquidação'],
	'51': ['OUTRA', 'Título DDA reconhecido pelo pagador'],
	'52': ['OUTRA', 'Título DDA não reconhecido pelo pagador'],
	'53': ['OUTRA', 'Título DDA recusado pela CIP'],
	'54': ['OUTRA', 'Confirmação da instrução de baixa/cancelamento de título negativado sem protesto'],
	'55': ['ALTERACAO', 'Confirmação de pedido de dispensa de multa'],
	'56': ['ALTERACAO', 'Confirmação do pedido de cobrança de multa'],
	'57': ['ALTERACAO', 'Confirmação do pedido de alteração de cobrança de juros'],
	'58': ['ALTERACAO', 'Confirmação do pedido de alteração do valor/data de desconto'],
	'59': ['ALTERACAO', 'Confirmação do pedido de alteração do beneficiário do título'],
	'60': ['ALTERACAO', 'Confirmação do pedido de dispensa de juros de mora'],
	'80': ['OUTRA', 'Confirmação da instrução de negativação'],
	'85': ['ALTERACAO', 'Confirmação de desistência de protesto'],
	'86': ['ALTERACAO', 'Confirmação de cancelamento do protesto'],
	// Fora da planilha, mas tratados pelo ACBr (doc 4.6)
	'98': ['PROTESTO', 'Protestado'],
	'99': ['REJEICAO', 'Registro recusado'],
};

// Motivos de liquidação/baixa (C044, com 06, 09 e 17 — doc 4.7)
const MOTIVOS_LIQUIDACAO = {
	'01': 'Por saldo', '02': 'Por conta', '03': 'Caixa (dinheiro)', '04': 'Compensação eletrônica', '05': 'Compensação convencional',
	'06': 'Meio eletrônico', '07': 'Após feriado local', '08': 'Em cartório', '30': 'Caixa (cheque)', '32': 'Terminal de autoatendimento',
	'36': 'Correspondente (cheque)', '37': 'Correspondente (dinheiro)',
};
const MOTIVOS_BAIXA = {
	'09': 'Comandada pelo banco', '10': 'Comandada pelo cliente (arquivo)', '11': 'Comandada pelo cliente (on-line)',
	'12': 'Decurso de prazo (cliente)', '13': 'Decurso de prazo (banco)', '14': 'Protestado', '15': 'Título excluído',
};
// Motivos de tarifa (com 28): planilha (03, 04, 08, 11, 21) completada com a FEBRABAN que o ACBr usa
const MOTIVOS_TARIFA = {
	'01': 'Tarifa de extrato de posição', '02': 'Tarifa de manutenção de título vencido', '03': 'Tarifa de sustação/desistência',
	'04': 'Tarifa de protesto', '05': 'Tarifa de outras instruções', '06': 'Tarifa de outras ocorrências', '07': 'Tarifa de envio de duplicata ao pagador',
	'08': 'Custas de protesto', '09': 'Custas de sustação de protesto', '10': 'Custas de cartório distribuidor', '11': 'Custas de edital',
	'12': 'Tarifa de devolução de título vencido', '13': 'Tarifa de registro cobrada na baixa/liquidação', '14': 'Tarifa de reapresentação automática',
	'15': 'Tarifa de rateio de crédito', '16': 'Tarifa de fax', '17': 'Tarifa de prorrogação de vencimento', '18': 'Tarifa de alteração de abatimento/desconto',
	'19': 'Tarifa de arquivo mensal', '20': 'Tarifa de emissão de boleto pré-emitido', '21': 'Tarifa de gravação eletrônica (CRA)',
};
// Motivos de rejeição (C047, com 02, 03, 26 e 30): os citados pela planilha + os mais comuns da FEBRABAN (doc 4.7)
const MOTIVOS_REJEICAO = {
	'01': 'Código do banco inválido', '03': 'Código do segmento inválido', '04': 'Movimento não permitido para a carteira', '05': 'Código de movimento inválido',
	'06': 'Tipo/número de inscrição do beneficiário inválido', '07': 'Agência/conta/DV inválido', '08': 'Nosso número inválido', '09': 'Nosso número duplicado',
	'10': 'Carteira inválida', '11': 'Forma de cadastramento inválida', '13': 'Identificação da emissão inválida', '14': 'Identificação da distribuição inválida',
	'16': 'Data de vencimento inválida', '17': 'Vencimento anterior à emissão', '20': 'Valor do título inválido', '21': 'Espécie do título inválida',
	'22': 'Espécie não permitida para a carteira', '23': 'Aceite inválido', '24': 'Data da emissão inválida', '25': 'Emissão posterior à data de entrada',
	'26': 'Código de juros de mora inválido', '27': 'Valor/taxa de juros inválido', '28': 'Código do desconto inválido', '29': 'Desconto maior ou igual ao valor do título',
	'30': 'Desconto a conceder não confere', '31': 'Já existe desconto anterior', '33': 'Valor do abatimento inválido', '37': 'Código para protesto inválido',
	'38': 'Prazo para protesto inválido', '39': 'Pedido de protesto/negativação não permitido', '40': 'Título com ordem de protesto/negativação emitida',
	'41': 'Cancelamento/sustação sem instrução de protesto/negativação', '44': 'Código da moeda inválido', '45': 'Nome do pagador não informado',
	'46': 'Tipo/número de inscrição do pagador inválido', '47': 'Endereço do pagador não informado', '48': 'CEP inválido', '51': 'CEP incompatível com a UF',
	'52': 'UF inválida', '57': 'Código da multa inválido', '58': 'Data da multa inválida', '59': 'Valor/percentual da multa inválido',
	'60': 'Movimento para título não cadastrado', '63': 'Entrada para título já cadastrado', '79': 'Data de juros de mora inválida', '80': 'Data do desconto inválida',
	'86': 'Seu número inválido',
};

/** Texto de cada motivo conforme a ocorrência (o motivo é alfanumérico de 2 posições: guardado como veio). */
function textoMotivo(ocorrencia, motivo) {
	if (['06', '17'].includes(ocorrencia)) return MOTIVOS_LIQUIDACAO[motivo] || MOTIVOS_BAIXA[motivo];
	if (ocorrencia === '09') return MOTIVOS_BAIXA[motivo] || MOTIVOS_LIQUIDACAO[motivo];
	if (ocorrencia === '28') return MOTIVOS_TARIFA[motivo];
	if (['02', '03', '26', '30', '99'].includes(ocorrencia)) return MOTIVOS_REJEICAO[motivo];
	return undefined;
}

/** T 38–57 → { numero (sem DV), dv, parcela, modalidade }; null em branco (Sicoob emite) ou zerado. */
function lerNossoNumeroT(l) {
	const nn = c.campo(l, 38, 47);
	const d = c.soDigitos(nn);
	if (!d || !Number(d)) return null;
	// 10 posições = nº (9) + DV (1); o ACBr lia só 7 posições a partir da 40 (sem o DV), o que corta números maiores
	return { numero: Number(d.slice(0, -1)) || null, dv: d.slice(-1), parcela: c.campoNum(l, 48, 49), modalidade: c.campoNum(l, 50, 51) };
}

function lerT(l, dataCreditoLote) {
	const ocorrencia = c.campo(l, 16, 17);
	const motivos = [];
	for (let p = 214; p <= 222; p += 2) {
		const m = c.campo(l, p, p + 1).trim();
		if (m && m !== '00') motivos.push(m);
	}
	const nn = lerNossoNumeroT(l);
	return {
		ocorrencia, motivos, nn,
		carteira: c.campo(l, 58, 58).trim(),
		seuNumero: c.campo(l, 59, 73).trim(),
		vencimento: c.campoData(l, 74, 81), // AAAA completo (o ACBr lia só 2 dígitos do ano)
		valorTitulo: c.campoValor(l, 82, 96),
		bancoRecebedor: c.campo(l, 97, 99).replace(/^0+$/, ''),
		agenciaRecebedora: c.campo(l, 100, 104).replace(/^0+$/, ''),
		identificacao: c.campo(l, 106, 130).trim(),
		pagadorDocumento: c.soDigitos(c.campo(l, 134, 148)).slice(c.campo(l, 133, 133) === '1' ? -11 : -14),
		pagadorNome: c.campo(l, 149, 188).trim(),
		tarifa: c.campoValor(l, 199, 213),
		dataCreditoLote,
	};
}

function lerU(l) {
	return {
		juros: c.campoValor(l, 18, 32), desconto: c.campoValor(l, 33, 47), abatimento: c.campoValor(l, 48, 62), iof: c.campoValor(l, 63, 77),
		valorPago: c.campoValor(l, 78, 92), valorLiquido: c.campoValor(l, 93, 107), outrasDespesas: c.campoValor(l, 108, 122),
		outrosCreditos: c.campoValor(l, 123, 137), dataOcorrencia: c.campoData(l, 138, 145), dataCredito: c.campoData(l, 146, 153),
	};
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** T (+ U) → evento normalizado. */
function evento(t, u) {
	const x = u || {};
	const [tipo, descricao] = OCORRENCIAS[t.ocorrencia] || ['OUTRA', `Ocorrência ${t.ocorrencia}`];
	const textos = t.motivos.map((m) => textoMotivo(t.ocorrencia, m)).filter(Boolean);
	let canal = '';
	if (tipo === 'LIQUIDACAO') {
		canal = textos[0] || '';
		if (t.bancoRecebedor && t.bancoRecebedor !== BANCO) canal = [canal, `banco ${t.bancoRecebedor}`].filter(Boolean).join(' - ');
	} else if (tipo === 'BAIXA' || tipo === 'TARIFA') canal = textos.join('; ');
	const dataOcorrencia = x.dataOcorrencia || '';
	const valorPago = r2(x.valorPago);
	const ev = {
		tipo, ocorrencia: t.ocorrencia, motivos: t.motivos,
		descricao: textos.length && tipo !== 'LIQUIDACAO' ? `${descricao}: ${textos.join('; ')}` : descricao,
		nossoNumero: t.nn ? t.nn.numero : null, nossoNumeroDv: t.nn ? t.nn.dv : '', parcela: t.nn ? t.nn.parcela : 0,
		seuNumero: t.seuNumero, identificacao: t.identificacao,
		vencimento: t.vencimento, valorTitulo: r2(t.valorTitulo), valorPago,
		juros: r2(x.juros), desconto: r2(x.desconto), abatimento: r2(x.abatimento), tarifa: r2(t.tarifa),
		valorLiquido: r2(x.valorLiquido), outrasDespesas: r2(x.outrasDespesas), outrosCreditos: r2(x.outrosCreditos),
		dataOcorrencia,
		// Data do crédito: a do U (146–153); sem ela, a do header de lote (200–207 — o ACBr lia a posição 200 do
		// header de arquivo, por engano); na liquidação sem nenhuma das duas, a data da ocorrência.
		dataCredito: x.dataCredito || t.dataCreditoLote || (tipo === 'LIQUIDACAO' ? dataOcorrencia : ''),
		canal,
		pagador: { documento: t.pagadorDocumento, nome: t.pagadorNome },
	};
	const id = ev.nossoNumero || `SN${t.identificacao || t.seuNumero}`;
	ev.chave = `RET:${t.ocorrencia}:${id}:${dataOcorrencia}:${valorPago.toFixed(2)}`;
	// Várias tarifas do mesmo título no mesmo dia (protesto + custas...): o motivo e o valor separam as chaves
	if (tipo === 'TARIFA') ev.chave += `:${t.motivos.join('-')}:${ev.tarifa.toFixed(2)}`;
	return ev;
}

/** Y-50 do retorno com rejeição → evento RATEIO (aviso); null sem rejeição. */
function eventoRateio(t, l) {
	const motivos = [];
	for (let p = 157; p <= 165; p += 2) {
		const m = c.campo(l, p, p + 1).trim();
		if (m && m !== '00') motivos.push(m);
	}
	if (!motivos.length) return null;
	const parcela = c.campo(l, 140, 145).trim();
	const destino = `banco ${c.campo(l, 77, 79)}, agência ${Number(c.soDigitos(c.campo(l, 80, 84))) || 0}, conta ${Number(c.soDigitos(c.campo(l, 86, 97))) || 0}-${c.campo(l, 98, 98)}`;
	const nome = c.campo(l, 100, 139).trim();
	const id = t.nn ? t.nn.numero : `SN${t.identificacao || t.seuNumero}`;
	return {
		tipo: 'RATEIO', ocorrencia: t.ocorrencia, motivos,
		descricao: `Rateio de crédito recusado para ${nome || 'o destinatário'} (${destino}), motivos ${motivos.join(', ')}`,
		nossoNumero: t.nn ? t.nn.numero : null, nossoNumeroDv: t.nn ? t.nn.dv : '', parcela: t.nn ? t.nn.parcela : 0,
		seuNumero: t.seuNumero, identificacao: t.identificacao, vencimento: t.vencimento, valorTitulo: r2(t.valorTitulo), valorPago: 0,
		juros: 0, desconto: 0, abatimento: 0, tarifa: 0, valorLiquido: 0, outrasDespesas: 0, outrosCreditos: 0,
		dataOcorrencia: '', dataCredito: '', canal: 'Rateio de crédito', pagador: { documento: t.pagadorDocumento, nome: t.pagadorNome },
		chave: `RET:Y50:${id}:${t.ocorrencia}:${parcela}:${motivos.join('-')}`,
	};
}

/** Arquivo de retorno → cabeçalho + eventos (um por título, T e U juntos). Lança Error se não for retorno do Sicoob. */
function lerRetorno(texto) {
	const ls = c.linhas(texto);
	const h = ls.find((l) => c.tipoRegistro(l) === '0');
	if (!h) throw new Error('Arquivo sem header de arquivo (registro 0): não é um retorno CNAB 240.');
	if (h.length < 240) throw new Error(`Retorno CNAB 240 com linha de ${h.length} posições (esperado 240).`);
	if (c.campo(h, 1, 3) !== BANCO) throw new Error(`O arquivo é do banco ${c.campo(h, 1, 3)}, não do Sicoob (756).`);
	if (c.campo(h, 143, 143) !== '2') throw new Error('O arquivo não é um retorno (header de arquivo posição 143 diferente de 2).');
	const hl = ls.find((l) => c.tipoRegistro(l) === '1');
	const dataCreditoLote = hl ? c.campoData(hl, 200, 207) : '';
	const conta = c.campo(h, 59, 70);
	const r = {
		banco: BANCO,
		beneficiario: c.soDigitos(c.campo(h, 19, 32)), // CNPJ/CPF do beneficiário
		convenio: hl ? c.campo(hl, 34, 53).trim() : '', // "código convênio da cooperativa" (ou brancos)
		agencia: String(Number(c.soDigitos(c.campo(h, 53, 57))) || 0).padStart(4, '0'),
		conta: `${Number(c.soDigitos(conta)) || 0}${c.campo(h, 71, 71)}`, // como o convenio.conta_corrente: número + DV
		nsa: c.campoNum(h, 158, 163),
		dataGeracao: c.campoData(h, 144, 151),
		horaGeracao: c.campo(h, 152, 157),
		dataCredito: dataCreditoLote,
		teste: /TESTE/i.test(c.campo(h, 172, 211)),
		ocorrencias: [],
	};
	let pendente = null;
	let ultimoT = null;
	const fechar = (u) => { if (pendente) r.ocorrencias.push(evento(pendente, u)); pendente = null; };
	for (const l of ls) {
		if (c.tipoRegistro(l) !== '3') continue;
		const seg = c.segmento(l);
		if (seg === 'T') {
			fechar(null); // T sem U (não deveria acontecer): vai com valores zerados
			pendente = lerT(l, dataCreditoLote);
			ultimoT = pendente;
		} else if (seg === 'U') {
			if (pendente && c.campo(l, 16, 17) === pendente.ocorrencia) fechar(lerU(l));
		} else if (seg === 'Y' && c.campo(l, 18, 19) === '50' && ultimoT) {
			// Y-50 do rateio: só interessa a rejeição (157–166, até 5 motivos C066), que vira aviso
			fechar(null);
			const ev = eventoRateio(ultimoT, l);
			if (ev) r.ocorrencias.push(ev);
		}
		// W (ACBr) não traz dados usados aqui
	}
	fechar(null);
	return r;
}

module.exports = {
	gerarRemessa, lerRetorno, nomeArquivo, cooperativa, contaCorrente,
	OPCOES, MOVIMENTOS, ESPECIES, OCORRENCIAS, MOTIVOS_LIQUIDACAO, MOTIVOS_BAIXA, MOTIVOS_TARIFA, MOTIVOS_REJEICAO,
};
