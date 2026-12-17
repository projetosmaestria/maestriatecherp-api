const {
	CRLF, num, alfa, valor, campo, campoNum, campoValor, linha, data6, dataInvertida, campoData6, campoDataInvertida, documento10, motivosDe, abrirRetorno, chaveDe, r2, soDigitos, isoDe,
} = require('../cnab400');
const { ErroCobranca } = require('../comum');

/*
 * Sicredi (748) — CNAB 400 de cobrança: remessa e retorno.
 * Referência: docs/manuais/bancos/sicredi/cnab400_cobranca.md (manual oficial 3.0, de fevereiro/2026). Posições a partir
 * de 1 e inclusivas, como no manual.
 *
 * Remessa: header (0), um detalhe (1) por comando e trailer (9). O registro 2 (mensagens do boleto) é opcional e só serve
 * ao boleto impresso pelo Sicredi: aqui quem imprime é a empresa. Instruções usadas: 01 cadastro, 02 pedido de baixa,
 * 06 alteração de vencimento. Não existe instrução para alterar o valor (o motor baixa o boleto e emite outro).
 * O boleto vai como normal (posição 6 em branco), sem o QR Code Pix, que só o registro 8 do retorno traria.
 */

const BANCO = '748';
const NOME = 'Sicredi';
const MOVIMENTOS = { ENTRADA: '01', BAIXA: '02', VENCIMENTO: '06' };
/** Espécie do documento. DS (serviço) vai como "por indicação", a única que o Sicredi aceita. */
const ESPECIES = { DM: 'A', DMI: 'A', DR: 'B', NP: 'C', NPR: 'D', NS: 'E', RC: 'G', LC: 'H', ND: 'I', DS: 'J', DSI: 'J' };

const perfil = () => require('./sicredi');

// ------------------------------------------------------------------------------------------- remessa

function header(x) {
	return linha([
		[1, 1, '0'], [2, 2, '1'], [3, 9, 'REMESSA'], [10, 11, '01'], [12, 26, alfa('COBRANCA', 15)], [27, 31, x.codigo], [32, 45, num(x.cnpj, 14)],
		[46, 76, alfa('', 31)], [77, 79, BANCO], [80, 94, alfa('SICREDI', 15)], [95, 102, dataInvertida(x.data)], [103, 110, alfa('', 8)],
		[111, 117, num(x.nsa, 7)], [118, 390, alfa('', 273)], [391, 394, '2.00'], [395, 400, num(1, 6)],
	], 'header');
}

/** Dias de protesto/negativação: mínimo 3 (3 e 4 são dias úteis; a partir de 5, corridos), máximo 99. */
const dias = (d) => num(Math.min(99, Math.max(3, Number(d))), 2);

function detalhe(x, seq, movimento, bol) {
	const entrada = movimento === 'ENTRADA';
	const juros = bol.juros && Number(bol.juros.valorDia) >= 0.01 ? bol.juros : null;
	const multa = bol.multa && Number(bol.multa.percentual) > 0 ? bol.multa : null;
	const desc = bol.desconto && Number(bol.desconto.valor) > 0 ? bol.desconto : null;
	const protesto = entrada && bol.protesto && Number(bol.protesto.dias) > 0 ? bol.protesto : null;
	// O Sicredi não aceita protesto e negativação no mesmo título
	const negativacao = entrada && !protesto && bol.negativacao && Number(bol.negativacao.dias) > 0 ? bol.negativacao : null;
	const p = bol.pagador || {};
	const n8 = perfil().nossoNumero8(bol.nossoNumero);
	const endereco = [p.endereco, p.bairro].map((s) => String(s || '').trim()).filter(Boolean).join(' ');
	return linha([
		[1, 1, '1'], [2, 2, 'A'], [3, 3, 'A'], [4, 4, 'A'], [5, 16, alfa('', 12)], [17, 17, 'A'], [18, 18, 'A'], [19, 19, 'A'], [20, 20, 'B'],
		[21, 28, juros ? dataInvertida(juros.data) : num(0, 8)], [29, 36, multa ? dataInvertida(multa.data) : num(0, 8)], [37, 47, alfa('', 11)],
		[48, 56, `${n8}${perfil().dv(n8, { agencia: x.agencia, numeroCliente: x.codigo })}`], [57, 62, alfa('', 6)], [63, 70, dataInvertida(x.data)], [71, 71, ' '],
		[72, 72, 'N'], [73, 73, ' '], [74, 74, 'B'], [75, 78, num(0, 4)], [79, 82, alfa('', 4)], // impresso e postado pela empresa, sem carnê
		[83, 92, num(0, 10)], [93, 96, valor(multa ? multa.percentual : 0, 4)], [97, 108, num(0, 12)],
		[109, 110, MOVIMENTOS[movimento]], [111, 120, alfa(documento10(bol.seuNumero || bol.identificacao), 10)], [121, 126, data6(bol.vencimento)],
		[127, 139, valor(bol.valor, 13)], [140, 148, alfa('', 9)], [149, 149, ESPECIES[String(bol.especie || 'DM').toUpperCase()] || 'K'], [150, 150, bol.aceite ? 'S' : 'N'],
		[151, 156, data6(bol.emissao)], [157, 158, protesto ? '06' : '00'], [159, 160, protesto ? dias(protesto.dias) : '00'], [161, 173, valor(juros ? juros.valorDia : 0, 13)],
		[174, 179, desc ? data6(desc.data || bol.vencimento) : '000000'], [180, 192, valor(desc ? desc.valor : 0, 13)],
		[193, 194, negativacao ? '06' : '00'], [195, 196, negativacao ? dias(negativacao.dias) : '00'], [197, 205, num(0, 9)], [206, 218, valor(bol.abatimento || 0, 13)],
		[219, 219, soDigitos(p.documento).length === 11 ? '1' : '2'], [220, 220, '0'], [221, 234, num(p.documento, 14)], [235, 274, alfa(p.nome, 40)],
		[275, 314, alfa(endereco, 40)], [315, 319, num(0, 5)], [320, 325, num(0, 6)], [326, 326, ' '], [327, 334, num(p.cep, 8)], [335, 339, num(0, 5)],
		[340, 353, alfa('', 14)], [354, 394, alfa('', 41)], [395, 400, num(seq, 6)],
	], 'detalhe');
}

/**
 * Nome do arquivo (manual): CCCCCMDD.XXX = beneficiário, mês (1 a 9, O, N, D) e dia. A extensão é livre, mas não pode
 * se repetir no dia: usa o número da remessa.
 */
function nomeArquivo(codigo, data, nsa) {
	const t = isoDe(data);
	const mes = Number(t.slice(5, 7));
	return `${codigo}${mes > 9 ? 'OND'[mes - 10] : mes}${t.slice(8, 10)}.${num(Number(nsa) % 1000, 3)}`;
}

/** Remessa. { convenio, empresa: { nome, cnpj }, nsa, data, itens: [{ movimento, boleto }] } → { conteudo, registros, nome }. */
function gerarRemessa({ convenio = {}, empresa = {}, nsa, data = new Date(), itens = [] }) {
	if (!(Number(nsa) > 0)) throw new ErroCobranca(422, 'Número sequencial da remessa inválido.');
	if (!itens.length) throw new ErroCobranca(422, 'Remessa sem títulos.');
	if (!soDigitos(empresa.cnpj)) throw new ErroCobranca(422, 'Informe o CNPJ da empresa beneficiária.');
	const x = { codigo: perfil().codigoBeneficiario(convenio.numero_cliente), agencia: convenio.conta && convenio.conta.agencia, cnpj: empresa.cnpj, data, nsa };
	const saida = [header(x)];
	for (const item of itens) {
		if (item.movimento === 'VALOR') throw new ErroCobranca(422, 'O Sicredi não altera o valor do boleto por arquivo: baixe o boleto e emita outro.');
		if (!MOVIMENTOS[item.movimento]) throw new ErroCobranca(422, `Movimento de remessa desconhecido: ${item.movimento}.`);
		saida.push(detalhe(x, saida.length + 1, item.movimento, item.boleto || {}));
	}
	saida.push(linha([[1, 1, '9'], [2, 2, '1'], [3, 5, BANCO], [6, 10, x.codigo], [11, 394, alfa('', 384)], [395, 400, num(saida.length + 1, 6)]], 'trailer'));
	return { conteudo: saida.join(CRLF) + CRLF, registros: saida.length, nome: nomeArquivo(x.codigo, data, nsa) };
}

// ------------------------------------------------------------------------------------------- retorno

/** Ocorrências do retorno (tabela 7.2) → tipo do evento e descrição. */
const OCORRENCIAS = {
	'02': ['ENTRADA', 'Entrada confirmada'],
	'03': ['REJEICAO', 'Entrada rejeitada'],
	'06': ['LIQUIDACAO', 'Liquidação normal'],
	'07': ['OUTRA', 'Intenção de pagamento: aguarde a liquidação'],
	'09': ['BAIXA', 'Baixado por pedido do beneficiário'],
	10: ['BAIXA', 'Baixado pela cooperativa'],
	12: ['ALTERACAO', 'Abatimento concedido'],
	13: ['ALTERACAO', 'Abatimento cancelado'],
	14: ['ALTERACAO', 'Vencimento alterado'],
	15: ['LIQUIDACAO', 'Liquidação em cartório'],
	17: ['LIQUIDACAO', 'Liquidação após baixa: confira o título'],
	19: ['ALTERACAO', 'Instrução de protesto recebida'],
	20: ['ALTERACAO', 'Sustação de protesto recebida'],
	23: ['PROTESTO', 'Entrada do título em cartório'],
	24: ['REJEICAO', 'Entrada rejeitada por CEP irregular'],
	27: ['REJEICAO', 'Baixa rejeitada'],
	28: ['TARIFA', 'Tarifa'],
	29: ['OUTRA', 'Pagador não reconhece a dívida'],
	30: ['REJEICAO', 'Alteração rejeitada'],
	32: ['REJEICAO', 'Instrução rejeitada'],
	33: ['ALTERACAO', 'Alteração de outros dados confirmada'],
	34: ['ALTERACAO', 'Retirado de cartório e mantido em carteira'],
	35: ['OUTRA', 'Pagador reconheceu a dívida'],
	78: ['ALTERACAO', 'Pedido de negativação recebido'],
	79: ['ALTERACAO', 'Pedido de exclusão de negativação recebido'],
	80: ['ALTERACAO', 'Negativação confirmada'],
	81: ['REJEICAO', 'Negativação rejeitada'],
	82: ['ALTERACAO', 'Exclusão de negativação confirmada'],
	83: ['REJEICAO', 'Exclusão de negativação rejeitada'],
	84: ['ALTERACAO', 'Negativação excluída por outros motivos'],
	85: ['OUTRA', 'Ocorrência da negativação'],
};

/** Motivos (tabela 7.3): os que dependem do cadastro do título, do pagador ou do arquivo, e os da liquidação. */
const MOTIVOS = {
	'01': 'Código do banco inválido', '02': 'Código do registro detalhe inválido', '03': 'Código da ocorrência inválido', '04': 'Ocorrência não permitida para a carteira',
	'05': 'Código de ocorrência não numérico', '07': 'Cooperativa/conta/dígito inválidos', '08': 'Nosso número inválido', '09': 'Nosso número duplicado', 10: 'Carteira inválida',
	14: 'Título protestado', 15: 'Cooperativa/carteira/conta/nosso número inválidos', 16: 'Data de vencimento inválida', 17: 'Vencimento anterior à emissão',
	18: 'Vencimento fora do prazo de operação', 20: 'Valor do título inválido', 21: 'Espécie do título inválida', 22: 'Espécie não permitida para a carteira',
	24: 'Data de emissão inválida', 28: 'Código do desconto inválido', 29: 'Desconto maior ou igual ao valor do título', 31: 'Já existe desconto anterior', 33: 'Valor do abatimento inválido',
	34: 'Abatimento maior ou igual ao valor do título', 36: 'Já existe abatimento anterior', 38: 'Prazo para protesto/negativação inválido', 39: 'Protesto não permitido para o título',
	40: 'Título com ordem de protesto/negativação emitida', 41: 'Sustação sem instrução de protesto', 44: 'Cooperativa beneficiária não prevista', 45: 'Nome do pagador inválido',
	46: 'CPF/CNPJ do pagador inválido', 47: 'Endereço do pagador não informado', 48: 'CEP irregular', 49: 'Tipo de pessoa do beneficiário final inválido', 50: 'CEP de banco correspondente',
	53: 'CPF/CNPJ do beneficiário final inválido', 54: 'Beneficiário final não informado', 60: 'Movimento para título não cadastrado', 63: 'Entrada para título já cadastrado',
	A1: 'Praça do pagador não cadastrada', A2: 'Tipo de cobrança divergente com a praça do pagador', A3: 'Cooperativa depositária divergente', A4: 'Beneficiário não cadastrado ou com CNPJ inválido',
	A5: 'Pagador não cadastrado', A6: 'Data da instrução inválida', A7: 'Ocorrência não pode ser comandada', A8: 'Pago fora da rede Sicredi', B4: 'Tipo de moeda inválido',
	B5: 'Tipo de desconto/juros inválido', B6: 'Mensagem padrão não cadastrada', B7: 'Seu número inválido', B8: 'Percentual de multa inválido', B9: 'Valor ou percentual de juros inválido',
	C1: 'Data limite do desconto inválida', C2: 'Aceite inválido', C3: 'Campo alterado inválido', C4: 'Título ainda não confirmado pela centralizadora', C5: 'Título rejeitado pela centralizadora',
	C6: 'Título já liquidado', C7: 'Título já baixado', C8: 'Mesma instrução pendente de confirmação', C9: 'Abatimento anterior não existe ou não confirmado', D1: 'Título em dia',
	D2: 'Espécie não permite protesto/negativação', D3: 'Baixa pendente de confirmação', D5: 'Quantidade inválida de boletos', D6: 'Tipo de impressão inválido', D7: 'Cidade ou UF do pagador não informada',
	D8: 'Sequência do nosso número do ano esgotada', F3: 'Título caucionado/descontado', F4: 'Instrução com caracteres inválidos', F6: 'Nosso número ou parcela fora de sequência', F7: 'Falta comprovante de prestação de serviço',
	F8: 'Nome do beneficiário incompleto', F9: 'CPF/CNPJ incompatível com o nome', G1: 'CPF/CNPJ do pagador incompatível com a espécie', G5: 'Praça de pagamento incompatível com o endereço',
	H1: 'Nome do pagador incompleto', H2: 'Sustação judicial', H3: 'Pagador não encontrado', H4: 'Alteração de carteira', H5: 'Pago fora da rede Sicredi (compensação)', H6: 'Pago fora da rede Sicredi (compensação)',
	H7: 'Espécie exige beneficiário pessoa jurídica', H8: 'Pago fora da rede Sicredi (contingência)', I1: 'Pagador e beneficiário final são a mesma pessoa', I2: 'Aguardar um dia útil após o vencimento para protestar',
	J1: 'Endereço do pagador igual ao do portador', J2: 'Endereço incompleto ou não informado', J3: 'Rua ou número inexistente', J8: 'Erro de preenchimento do título', K1: 'Título apresentado em duplicidade', K2: 'Título já protestado',
	L4: 'Dados do pagador em branco ou inválidos', L6: 'Instrução inválida para pessoa física', L7: 'Negativação e protesto automáticos juntos', M1: 'Dívida reconhecida pelo pagador', M2: 'Dívida não reconhecida pelo pagador',
	N1: 'Decurso de prazo', N2: 'Determinação judicial', N3: 'Solicitação da empresa', N4: 'Comunicado devolvido pelos correios', N5: 'Outros', P1: 'Confirmado com QR Code', P2: 'Confirmado sem QR Code',
	P6: 'Identificador do Pix duplicado ou inválido', PX: 'Pago pelo QR Code Pix', S1: 'Rejeitado pela empresa de negativação',
	X0: 'Pago com cheque', X1: 'Regularização: rede Sicredi', X2: 'Regularização: compensação', X3: 'Regularização: banco correspondente', X4: 'Regularização: compensação', X5: 'Regularização: compensação',
	X6: 'Pago com cheque, bloqueado 24 horas', X7: 'Pago com cheque, bloqueado 48 horas', X8: 'Pago com cheque, bloqueado 72 horas', X9: 'Pago com cheque, bloqueado 96 horas', XA: 'Pago com cheque, bloqueado 120 horas', XB: 'Pago com cheque, bloqueado 144 horas',
};

/** Motivos da ocorrência 28 (tabela 7.4). */
const MOTIVOS_TARIFA = {
	'03': 'Sustação', '04': 'Protesto', '08': 'Custas de protesto', A9: 'Manutenção de título vencido', B1: 'Baixa da carteira', B3: 'Registro de entrada do título', E1: 'Tarifa não detalhada',
	F5: 'Entrada na rede Sicredi', S4: 'Inclusão de negativação', S5: 'Exclusão de negativação',
};

function descricaoDe(ocorrencia, motivos, sinal) {
	const base = (OCORRENCIAS[ocorrencia] || [null, `Ocorrência ${ocorrencia}`])[1];
	if (ocorrencia === '19' && sinal === 'D') return `${base}: desprezada pelo banco`;
	const tabela = ocorrencia === '28' ? MOTIVOS_TARIFA : MOTIVOS;
	return motivos.length ? `${base}: ${motivos.map((m) => `${m} ${tabela[m] || 'motivo não catalogado'}`).join('; ')}` : base;
}

function eventoDe(l, nsa) {
	const ocorrencia = campo(l, 109, 110);
	let [tipo] = OCORRENCIAS[ocorrencia] || ['OUTRA'];
	const motivos = motivosDe(l);
	const liquidacao = tipo === 'LIQUIDACAO';
	if (ocorrencia === '19' && campo(l, 295, 295) === 'D') tipo = 'REJEICAO';
	let canal = '';
	if (liquidacao) {
		if (motivos.includes('PX')) canal = 'Pix';
		else if (ocorrencia === '15') canal = 'Em cartório';
		else canal = /^COMPE/.test(campo(l, 127, 131)) ? 'Compensação' : campo(l, 127, 132).trim() ? 'Rede Sicredi' : '';
	} else if (tipo === 'BAIXA') canal = motivos.includes('14') ? 'Protestado' : ocorrencia === '10' ? 'Comandada pela cooperativa' : 'Comandada pelo cliente';
	// Nosso número em 48-62, sem edição: ano, byte, sequencial e DV (9 dígitos)
	const nn = soDigitos(campo(l, 48, 62)).replace(/^0+(?=\d{9})/, '');
	const ev = {
		tipo, ocorrencia, motivos, descricao: descricaoDe(ocorrencia, motivos, campo(l, 295, 295)),
		nossoNumero: nn.length === 9 ? Number(nn.slice(0, 8)) : 0, dvNossoNumero: nn.length === 9 ? nn.slice(8) : '',
		seuNumero: campo(l, 117, 126).trim(), identificacao: '', vencimento: campoData6(l, 147), valorTitulo: campoValor(l, 153, 165),
		// Só a ocorrência 28 é cobrança de tarifa (nas outras o valor, se vier, é informativo): despesas + custas de protesto
		tarifa: tipo === 'TARIFA' ? r2(campoValor(l, 176, 188) + campoValor(l, 189, 201)) : 0,
		abatimento: campoValor(l, 228, 240), desconto: campoValor(l, 241, 253), valorPago: campoValor(l, 254, 266), juros: r2(campoValor(l, 267, 279) + campoValor(l, 280, 292)),
		dataOcorrencia: campoData6(l, 111), dataCredito: campoDataInvertida(l, 329), canal,
	};
	if (liquidacao && !ev.dataCredito) ev.dataCredito = ev.dataOcorrencia;
	ev.chave = chaveDe(ev, nsa, campo(l, 395, 400).trim());
	return ev;
}

/** Retorno CNAB 400 do Sicredi. Os registros 8 (boleto híbrido) e 9 (trailer) não geram ocorrência. */
function lerRetorno(texto) {
	const { header: h, detalhes } = abrirRetorno(texto, BANCO, NOME);
	const nsa = campoNum(h, 111, 117);
	return {
		banco: BANCO, beneficiario: campo(h, 27, 31).trim().replace(/^0+(?=\d)/, ''), agencia: '', conta: '', nsa, dataGeracao: campoDataInvertida(h, 95), teste: false,
		ocorrencias: detalhes.map((l) => eventoDe(l, nsa)),
	};
}

module.exports = { gerarRemessa, lerRetorno, nomeArquivo, MOVIMENTOS, ESPECIES, OCORRENCIAS, MOTIVOS, MOTIVOS_TARIFA };
