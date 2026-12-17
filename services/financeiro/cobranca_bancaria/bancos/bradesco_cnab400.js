const {
	CRLF, num, alfa, valor, campo, campoNum, campoValor, linha, data6, campoData6, documento10, motivosDe, abrirRetorno, chaveDe, r2, soDigitos,
} = require('../cnab400');
const { ErroCobranca } = require('../comum');

/*
 * Bradesco (237) — CNAB 400 de cobrança: remessa e retorno.
 * Referência: docs/manuais/bancos/bradesco/cnab400_cobranca.md (manual oficial, versão de março/2023). Posições a partir
 * de 1 e inclusivas, como no manual.
 *
 * Remessa: header (0), um registro de transação (1) por comando e trailer (9). O tipo 2 (mensagens) é só para boleto
 * emitido pelo banco; aqui quem emite é a empresa. Ocorrências usadas: 01 remessa, 02 pedido de baixa, 06 alteração de
 * vencimento, 20 alteração de valor.
 * Multa: o layout leva só o percentual (o banco cobra a partir do dia seguinte ao vencimento). Juros: valor por dia.
 * Instrução automática (157-160), só na entrada: 06 protestar, 07 negativar ou 18 baixar por decurso de prazo, e os dias.
 */

const BANCO = '237';
const NOME = 'Bradesco';
const MOVIMENTOS = { ENTRADA: '01', BAIXA: '02', VENCIMENTO: '06', VALOR: '20' };
const ESPECIES = { DM: '01', NP: '02', NS: '03', RC: '05', LC: '10', ND: '11', DS: '12' };

// O perfil (bradesco.js) requer este arquivo: lido na hora do uso (evita o require circular)
const perfil = () => require('./bradesco');

// ------------------------------------------------------------------------------------------- remessa

function header(x) {
	return linha([
		[1, 1, '0'], [2, 2, '1'], [3, 9, 'REMESSA'], [10, 11, '01'], [12, 26, alfa('COBRANCA', 15)], [27, 46, num(x.codigo, 20)],
		[47, 76, alfa(x.nome, 30)], [77, 79, BANCO], [80, 94, alfa('BRADESCO', 15)], [95, 100, data6(x.data)], [101, 108, alfa('', 8)],
		[109, 110, 'MX'], [111, 117, num(x.nsa, 7)], [118, 394, alfa('', 277)], [395, 400, num(1, 6)],
	], 'header');
}

/** Protesto, negativação ou decurso de prazo na entrada (só cabe uma das três). Dias: 2 posições, mínimo 3 no protesto. */
function instrucao(convenio, bol) {
	const dias = (d, minimo) => num(Math.min(99, Math.max(minimo, Number(d))), 2);
	if (bol.protesto && Number(bol.protesto.dias) > 0) return ['06', dias(bol.protesto.dias, 3)];
	if (bol.negativacao && Number(bol.negativacao.dias) > 0) return ['07', dias(bol.negativacao.dias, 3)];
	if (Number(convenio.dias_baixa) > 0) return ['18', dias(convenio.dias_baixa, 1)];
	return ['00', '00'];
}

function transacao(x, seq, movimento, bol) {
	const entrada = movimento === 'ENTRADA';
	const multa = bol.multa && Number(bol.multa.percentual) > 0 ? Number(bol.multa.percentual) : 0;
	const desc = bol.desconto && Number(bol.desconto.valor) > 0 ? bol.desconto : null;
	const [inst, dias] = entrada ? instrucao(x.convenio, bol) : ['00', '00'];
	const p = bol.pagador || {};
	const cep = num(p.cep, 8);
	const endereco = [p.endereco, p.bairro, p.cidade, p.uf].map((s) => String(s || '').trim()).filter(Boolean).join(' ');
	return linha([
		[1, 1, '1'], [2, 20, num(0, 19)],
		[21, 21, '0'], [22, 24, num(x.carteira, 3)], [25, 29, num(x.agencia, 5)], [30, 36, x.conta.conta], [37, 37, alfa(x.conta.dv, 1)],
		[38, 62, alfa(bol.identificacao || bol.seuNumero, 25)], [63, 65, '000'], [66, 66, multa ? '2' : '0'], [67, 70, valor(multa, 4)],
		[71, 81, perfil().nossoNumero11(bol.nossoNumero)], [82, 82, perfil().dv(bol.nossoNumero, x.carteira)], [83, 92, num(0, 10)],
		[93, 93, '2'], [94, 94, 'N'], [95, 105, alfa('', 11)], [106, 106, '2'], [107, 108, '  '], // emitido e enviado pela empresa
		[109, 110, MOVIMENTOS[movimento]], [111, 120, alfa(documento10(bol.seuNumero || bol.identificacao), 10)],
		[121, 126, data6(bol.vencimento)], [127, 139, valor(bol.valor, 13)], [140, 147, num(0, 8)],
		[148, 149, ESPECIES[String(bol.especie || 'DM').toUpperCase()] || '99'], [150, 150, 'N'], [151, 156, data6(bol.emissao)],
		[157, 158, inst], [159, 160, dias], [161, 173, valor(bol.juros ? bol.juros.valorDia : 0, 13)],
		[174, 179, desc ? data6(desc.data || bol.vencimento) : '000000'], [180, 192, valor(desc ? desc.valor : 0, 13)], [193, 205, num(0, 13)],
		[206, 218, valor(bol.abatimento || 0, 13)], [219, 220, soDigitos(p.documento).length === 11 ? '01' : '02'], [221, 234, num(p.documento, 14)],
		[235, 274, alfa(p.nome, 40)], [275, 314, alfa(endereco, 40)], [315, 326, alfa('', 12)], [327, 331, cep.slice(0, 5)], [332, 334, cep.slice(5)],
		[335, 394, alfa('', 60)], [395, 400, num(seq, 6)],
	], 'transação');
}

/** Nome do arquivo (manual): CBDDMMnn.REM, sem repetir no dia; .TST na homologação. */
function nomeArquivo(data, nsa, teste = false) {
	const d = data6(data);
	return `CB${d.slice(0, 4)}${num(Number(nsa) % 100, 2)}.${teste ? 'TST' : 'REM'}`;
}

/** Remessa. { convenio, empresa: { nome, cnpj }, nsa, data, itens: [{ movimento, boleto }] } → { conteudo, registros, nome }. */
function gerarRemessa({ convenio = {}, empresa = {}, nsa, data = new Date(), itens = [] }) {
	if (!(Number(nsa) > 0)) throw new ErroCobranca(422, 'Número sequencial da remessa inválido.');
	if (!itens.length) throw new ErroCobranca(422, 'Remessa sem títulos.');
	const codigo = soDigitos(convenio.numero_cliente);
	if (!(Number(codigo) > 0)) throw new ErroCobranca(422, 'Informe o código da empresa no Bradesco no convênio.');
	const problema = perfil().conferirNumeroCliente(codigo);
	if (problema) throw new ErroCobranca(422, problema);
	const x = { convenio, codigo, nome: empresa.nome, data, nsa, carteira: perfil().carteiraDe(convenio.carteira), agencia: perfil().agenciaDe(convenio).agencia, conta: perfil().contaDe(convenio) };
	const saida = [header(x)];
	for (const item of itens) {
		if (!MOVIMENTOS[item.movimento]) throw new ErroCobranca(422, `Movimento de remessa desconhecido: ${item.movimento}.`);
		saida.push(transacao(x, saida.length + 1, item.movimento, item.boleto || {}));
	}
	saida.push(linha([[1, 1, '9'], [2, 394, alfa('', 393)], [395, 400, num(saida.length + 1, 6)]], 'trailer'));
	return { conteudo: saida.join(CRLF) + CRLF, registros: saida.length, nome: nomeArquivo(data, nsa, String(convenio.arquivo_teste).toUpperCase() === 'S') };
}

// ------------------------------------------------------------------------------------------- retorno

/** Ocorrências do retorno (posições 109-110) → tipo do evento e descrição. */
const OCORRENCIAS = {
	'02': ['ENTRADA', 'Entrada confirmada'],
	'03': ['REJEICAO', 'Entrada rejeitada'],
	'06': ['LIQUIDACAO', 'Liquidação normal'],
	'07': ['OUTRA', 'Exclusão do pagador do débito automático confirmada'],
	'08': ['OUTRA', 'Exclusão do pagador do débito automático rejeitada'],
	'09': ['BAIXA', 'Baixado por pedido do beneficiário'],
	10: ['BAIXA', 'Baixado pelo banco'],
	11: ['OUTRA', 'Em ser (título pendente)'],
	12: ['ALTERACAO', 'Abatimento concedido'],
	13: ['ALTERACAO', 'Abatimento cancelado'],
	14: ['ALTERACAO', 'Vencimento alterado'],
	15: ['LIQUIDACAO', 'Liquidação em cartório'],
	16: ['OUTRA', 'Título pago em cheque, ainda vinculado: aguarde a liquidação'],
	17: ['LIQUIDACAO', 'Liquidação após baixa ou de título não registrado: confira o título'],
	18: ['OUTRA', 'Acerto de depositária'],
	19: ['ALTERACAO', 'Instrução de protesto recebida'],
	20: ['ALTERACAO', 'Sustação de protesto recebida'],
	21: ['OUTRA', 'Acerto do controle do participante'],
	22: ['OUTRA', 'Título com pagamento cancelado: confira e estorne a baixa do título manualmente'],
	23: ['PROTESTO', 'Entrada do título em cartório'],
	24: ['REJEICAO', 'Entrada rejeitada por CEP irregular'],
	25: ['ALTERACAO', 'Instrução de protesto falimentar recebida'],
	27: ['REJEICAO', 'Baixa rejeitada'],
	28: ['TARIFA', 'Débito de tarifas/custas'],
	29: ['OUTRA', 'Ocorrência do pagador'],
	30: ['REJEICAO', 'Alteração de outros dados rejeitada'],
	31: ['OUTRA', 'Inclusão do cadastro do pagador confirmada'],
	32: ['REJEICAO', 'Instrução rejeitada'],
	33: ['ALTERACAO', 'Alteração de outros dados confirmada'],
	34: ['ALTERACAO', 'Retirado de cartório e mantido em carteira'],
	35: ['OUTRA', 'Agendamento do débito automático cancelado'],
	37: ['OUTRA', 'Inclusão do cadastro do pagador rejeitada'],
	38: ['OUTRA', 'Alteração do pagador confirmada'],
	39: ['OUTRA', 'Alteração do cadastro do pagador rejeitada'],
	40: ['OUTRA', 'Estorno de pagamento: o banco desfez o pagamento; confira e estorne a baixa do título manualmente'],
	55: ['ALTERACAO', 'Protesto sustado judicialmente'],
	66: ['BAIXA', 'Título baixado por pagamento via Pix'],
	68: ['OUTRA', 'Acerto dos dados do rateio de crédito'],
	69: ['OUTRA', 'Cancelamento do rateio de crédito'],
	73: ['ALTERACAO', 'Pedido de negativação recebido'],
	74: ['ALTERACAO', 'Pedido de exclusão de negativação recebido'],
};

/** Motivos de recusa e observações da entrada (ocorrências 02, 03, 24, 27, 30 e 32). */
const MOTIVOS = {
	'01': 'Código do banco inválido', '02': 'Código do registro detalhe inválido', '03': 'Código da ocorrência inválido',
	'04': 'Código de ocorrência não permitido para a carteira', '05': 'Código de ocorrência não numérico', '07': 'Agência/conta/dígito inválido',
	'08': 'Nosso número inválido', '09': 'Nosso número duplicado', 10: 'Carteira inválida', 13: 'Identificação da emissão do boleto inválida',
	15: 'Características da cobrança incompatíveis', 16: 'Data de vencimento inválida', 17: 'Vencimento anterior à emissão',
	18: 'Vencimento fora do prazo de operação', 20: 'Valor do título inválido', 21: 'Espécie do título inválida', 22: 'Espécie não permitida para a carteira',
	23: 'Tipo de pagamento não contratado', 24: 'Data de emissão inválida', 26: 'Código de juros de mora inválido', 27: 'Valor/taxa de juros de mora inválido',
	28: 'Código do desconto inválido', 29: 'Desconto maior ou igual ao valor do título', 30: 'Desconto a conceder não confere', 31: 'Já existe desconto anterior',
	32: 'Valor do IOF inválido', 33: 'Valor do abatimento inválido', 34: 'Abatimento maior ou igual ao valor do título', 36: 'Já existe abatimento anterior',
	38: 'Prazo para protesto/negativação inválido', 39: 'Protesto/negativação não permitido para o título', 40: 'Título com ordem de protesto/negativação emitida',
	41: 'Sustação de título sem instrução de protesto/negativação', 42: 'Código para baixa/devolução inválido', 43: 'Prazo para baixa/devolução inválido',
	44: 'Código da moeda inválido', 45: 'Nome do pagador não informado ou inválido', 46: 'CPF/CNPJ do pagador inválido', 47: 'Endereço do pagador não informado',
	48: 'CEP inválido', 49: 'CEP sem praça de cobrança', 50: 'CEP de banco correspondente', 52: 'UF inválida', 53: 'CPF/CNPJ do beneficiário final inválido',
	54: 'Beneficiário final não informado', 57: 'Código da multa inválido', 58: 'Data da multa inválida', 59: 'Valor/percentual da multa inválido',
	60: 'Movimento para título não cadastrado', 63: 'Entrada para título já cadastrado', 65: 'Limite excedido', 66: 'Número de autorização inexistente',
	76: 'Pagador eletrônico (DDA)', 77: 'Transferência para desconto não permitida para a carteira', 79: 'Data de juros de mora inválida', 80: 'Data do desconto inválida',
	85: 'Título com pagamento vinculado', 86: 'Seu número inválido', 94: 'Título em cessão fiduciária', 97: 'Instrução não permitida para título negativado',
	98: 'Inclusão bloqueada por determinação judicial', 99: 'Telefone do beneficiário não informado',
	A3: 'Beneficiário final, sacador e pagador devem ser iguais', A6: 'Espécie não aceita pagamento parcial', P1: 'Registrado com QR Code Pix', P2: 'Registrado sem QR Code Pix',
	P3: 'Chave Pix inválida', P4: 'Chave Pix sem cadastro', P5: 'Chave Pix não é do beneficiário', P6: 'Identificador do Pix duplicado', P7: 'Identificador do Pix inválido',
	P8: 'Alteração não permitida: QR Code pago ou cancelado',
};

/** Motivos da ocorrência 28 (tarifas e custas). */
const MOTIVOS_TARIFA = {
	'02': 'Permanência de título', '03': 'Sustação/exclusão de negativação', '04': 'Protesto/negativação', '08': 'Custas de protesto', 12: 'Registro',
	13: 'Título pago no Bradesco', 14: 'Título pago na compensação', 15: 'Título baixado não pago', 16: 'Alteração de vencimento', 17: 'Concessão de abatimento',
	18: 'Cancelamento de abatimento', 19: 'Concessão de desconto', 20: 'Cancelamento de desconto', 22: 'Título pago na internet', 33: 'Pagamento no guichê de caixa',
	37: 'Título pago na compensação eletrônica', 38: 'Título baixado pago em cartório', 41: 'Baixa por decurso de prazo', 43: 'Baixa por remessa', 45: 'Baixa a pedido',
	46: 'Baixa de título protestado', 57: 'Pagamento no Bradesco Expresso', 83: 'Rateio de crédito', 96: 'Pagamento em outras mídias', 97: 'Pagamento no Net Empresa',
	98: 'Título pago vencido', 99: 'Baixa por decurso de prazo',
};

/** Por que o boleto saiu do banco (ocorrências 09 e 10). */
const MOTIVOS_BAIXA = {
	'00': 'Comandada pela agência', 10: 'Comandada pelo cliente', 14: 'Protestado', 16: 'Decurso de prazo', 18: 'Pagador não aceitou o débito',
	19: 'Pendente de ação do pagador', 20: 'Transferido para desconto',
};

/** Onde foi pago (posições 302-304; só para a empresa que contratou a informação). */
const CANAIS = {
	'001': 'Agência', '002': 'Autoatendimento', '013': 'Fone Fácil', '014': 'Internet', '024': 'Autoatendimento', '027': 'Pag Contas', '035': 'Net Empresa', '052': 'Shop Credit',
	'066': 'Mobile banking', '067': 'Débito automático', '073': 'Pag For', '074': 'Boca do caixa', '075': 'Retaguarda', '076': 'Subcentro', '077': 'Cartão de crédito',
	'078': 'Compensação eletrônica', '082': 'Bradesco Expresso', '094': 'Banco 24 Horas', 515: 'Next',
};

function descricaoDe(ocorrencia, motivos, sinal) {
	const base = (OCORRENCIAS[ocorrencia] || [null, `Ocorrência ${ocorrencia}`])[1];
	if (['19', '25'].includes(ocorrencia) && sinal === 'D') return `${base}: desprezada pelo banco`;
	const tabela = ocorrencia === '28' ? MOTIVOS_TARIFA : ['09', '10'].includes(ocorrencia) ? MOTIVOS_BAIXA : ['02', '03', '24', '27', '30', '32'].includes(ocorrencia) ? MOTIVOS : null;
	if (!tabela || !motivos.length) return base;
	return `${base}: ${motivos.map((m) => `${m} ${tabela[m] || 'motivo não catalogado'}`).join('; ')}`;
}

function eventoDe(l, nsa) {
	const ocorrencia = campo(l, 109, 110);
	let [tipo] = OCORRENCIAS[ocorrencia] || ['OUTRA'];
	const motivos = motivosDe(l);
	const valorPago = campoValor(l, 254, 266);
	// Pago pelo QR Code Pix: com o valor recebido é pagamento; sem ele, só a saída do boleto
	if (ocorrencia === '66' && valorPago > 0) tipo = 'LIQUIDACAO';
	const liquidacao = tipo === 'LIQUIDACAO';
	// O banco recusou a instrução de protesto ("D" = desprezada)
	if (['19', '25'].includes(ocorrencia) && campo(l, 295, 295) === 'D') tipo = 'REJEICAO';
	let canal = '';
	if (liquidacao) canal = ocorrencia === '66' ? 'Pix' : CANAIS[campo(l, 302, 304)] || (ocorrencia === '15' ? 'Em cartório' : '');
	else if (tipo === 'BAIXA') canal = ocorrencia === '66' ? 'Pagamento via Pix' : MOTIVOS_BAIXA[motivos[0] || (ocorrencia === '10' ? '00' : '10')] || '';
	const ev = {
		tipo, ocorrencia, motivos, descricao: descricaoDe(ocorrencia, motivos, campo(l, 295, 295)),
		nossoNumero: campoNum(l, 71, 81), dvNossoNumero: campo(l, 82, 82), carteira: campo(l, 22, 24).replace(/^0(?=\d\d)/, ''),
		seuNumero: campo(l, 117, 126).trim(), identificacao: campo(l, 38, 62).trim(),
		vencimento: campoData6(l, 147), valorTitulo: campoValor(l, 153, 165), bancoRecebedor: campo(l, 166, 168), agenciaRecebedora: campo(l, 169, 173),
		// Na ocorrência 28, a tarifa vem em 176-188 e as custas de protesto em 189-201. Na entrada (02) o valor é só informado
		tarifa: r2(campoValor(l, 176, 188) + (ocorrencia === '28' ? campoValor(l, 189, 201) : 0)),
		// Na liquidação o desconto (241-253) já traz o abatimento concedido
		desconto: campoValor(l, 241, 253), abatimento: liquidacao ? 0 : campoValor(l, 228, 240), valorPago, juros: campoValor(l, 267, 279),
		dataOcorrencia: campoData6(l, 111), dataCredito: campoData6(l, 296), canal,
	};
	if (liquidacao) {
		ev.tarifa = 0;
		if (!ev.dataCredito) ev.dataCredito = ev.dataOcorrencia;
	}
	ev.chave = chaveDe(ev, nsa, campo(l, 395, 400).trim());
	return ev;
}

/** Retorno CNAB 400 do Bradesco → { banco, beneficiario (código da empresa), agencia, conta, nsa, dataGeracao, teste, ocorrencias }. */
function lerRetorno(texto) {
	const { header: h, detalhes } = abrirRetorno(texto, BANCO, NOME);
	const nsa = campoNum(h, 109, 113);
	const d = detalhes[0] || '';
	return {
		banco: BANCO, beneficiario: campo(h, 27, 46).trim().replace(/^0+(?=\d)/, ''), agencia: d ? campo(d, 25, 29) : '', conta: d ? `${campo(d, 30, 36)}-${campo(d, 37, 37)}` : '',
		nsa, dataGeracao: campoData6(h, 95), teste: false, ocorrencias: detalhes.map((l) => eventoDe(l, nsa)),
	};
}

module.exports = { gerarRemessa, lerRetorno, nomeArquivo, MOVIMENTOS, ESPECIES, OCORRENCIAS, MOTIVOS, MOTIVOS_TARIFA, MOTIVOS_BAIXA, CANAIS };
