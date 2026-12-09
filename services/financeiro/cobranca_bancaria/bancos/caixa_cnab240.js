const {
	CRLF, num, alfa, valor, data8, hora6, linha, campo, campoNum, campoValor, campoData, linhas, tipoRegistro, segmento,
} = require('../cnab240');
const { ErroCobranca } = require('../comum');

/*
 * Caixa (104) — CNAB 240 de cobrança SIGCB: remessa e retorno.
 * Referência: docs/manuais/bancos/caixa/cnab240_sigcb_cobranca.md (manual oficial da Caixa, abril/2017). As seções
 * citadas nos comentários ("3.3", "4.7"...) são desse levantamento. Posições 1-based e inclusivas, como no manual.
 *
 * Divergências com o desktop (ACBr, que segue o manual de 2007) ficam em PADRAO, sobrepostas pelo convênio, até
 * chegarem os arquivos reais da cliente (teste dourado):
 *   layout_arquivo / layout_lote  101/060 (manual 2017) × 050/030 (ACBr) × 107/067 (código de 7 dígitos, laravel-boleto)
 *   email_no_r       false: R 180-229 em brancos (manual 2017); true: e-mail do pagador ali, como o ACBr (manual 2007)
 *   brancos_acbr     false: Q 210-212 com zeros e P 240 = autoriza_parcial (manual); true: brancos, como o ACBr
 *   literal_producao texto do header 192-211 fora de teste ('REMESSA-PRODUCAO' como o ACBr; o manual aceita brancos)
 *   dias_baixa       prazo de baixa/devolução (P 225-227) quando o boleto não traz baixa.dias: o desktop usa
 *                    tip_rece.DIAS_BAIXA_DEVOLUCAO (o núcleo deve repassar em convenio.dias_baixa)
 *
 * Movimentos de remessa (nota C004, seção 3.9): ENTRADA 01 (P+Q+R), BAIXA 02 (P), VENCIMENTO 06 (P com o novo
 * vencimento), VALOR 47 "alteração do valor nominal" (P com o novo valor; confirmada no retorno pela ocorrência 61).
 */

const BANCO = '104';

const PADRAO = {
	layout_arquivo: '101',
	layout_lote: '060',
	arquivo_teste: 'N',
	literal_teste: 'REMESSA-TESTE',
	literal_producao: 'REMESSA-PRODUCAO',
	email_no_r: false,
	brancos_acbr: false,
	/** P 240 (nota C092): 1 = não autoriza pagamento parcial. */
	autoriza_parcial: '1',
	/** Prazo de baixa/devolução em dias corridos (P 225-227, 1 a 999). O manual: brancos = D+5, 000 = D+1. */
	dias_baixa: 60,
};

const MOVIMENTOS = { ENTRADA: '01', BAIXA: '02', VENCIMENTO: '06', VALOR: '47' };

/** Espécie do título (nota C015, seção 3.10). */
const ESPECIES = {
	CH: '01', DM: '02', DMI: '03', DS: '04', DSI: '05', DR: '06', LC: '07', NCC: '08', NCE: '09', NCI: '10', NCR: '11', NP: '12', NPR: '13',
	TM: '14', TS: '15', NS: '16', RC: '17', FAT: '18', ND: '19', AP: '20', ME: '21', PC: '22', NF: '23', DD: '24', CPR: '25', CC: '31', BP: '32', OU: '99',
};

// O perfil (caixa.js) requer este arquivo: as funções dele são lidas na hora do uso (evita o require circular).
const perfil = () => require('./caixa');

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

function somarDias(iso, dias) {
	const t = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(t)) return '';
	return new Date(t + dias * 86400000).toISOString().slice(0, 10);
}

/** Agência (5) e DV: do convênio (conta.dv_agencia ou "0562-x") ou, sem ele, módulo 11 da agência (a confirmar). */
function agenciaDv(convenio) {
	const conta = (convenio && convenio.conta) || {};
	const [ag, dvTexto] = String(conta.agencia ?? '').split('-');
	const agencia = soDigitos(ag);
	if (!agencia || Number(agencia) <= 0) throw new ErroCobranca(422, 'Informe a agência da Caixa na conta do convênio.');
	const informado = String(conta.dv_agencia ?? convenio.dv_agencia ?? dvTexto ?? '').trim();
	const dvAg = informado ? informado.slice(-1).toUpperCase() : String(perfil().modulo11(agencia));
	return { agencia: num(agencia, 5), dv: dvAg };
}

const inscricao = (doc) => (soDigitos(doc).length === 11 ? '1' : '2');

// ------------------------------------------------------------------------------------------- remessa

function headerArquivo(c, x) {
	return linha([
		[1, 3, BANCO], [4, 7, '0000'], [8, 8, '0'], [9, 17, alfa('', 9)],
		[18, 18, inscricao(x.cnpj)], [19, 32, num(x.cnpj, 14)], [33, 52, num(0, 20)],
		[53, 57, x.ag.agencia], [58, 58, alfa(x.ag.dv, 1)], [59, 64, x.codigo], [65, 71, num(0, 7)], [72, 72, '0'],
		[73, 102, alfa(x.nome, 30)], [103, 132, alfa('CAIXA ECONOMICA FEDERAL', 30)], [133, 142, alfa('', 10)],
		[143, 143, '1'], [144, 151, data8(x.data)], [152, 157, hora6(x.data)], [158, 163, num(x.nsa, 6)],
		[164, 166, num(c.layout_arquivo, 3)], [167, 171, num(0, 5)], [172, 191, alfa('', 20)],
		[192, 211, alfa(x.teste ? c.literal_teste : c.literal_producao, 20)], [212, 215, alfa('', 4)], [216, 240, alfa('', 25)],
	], 'header de arquivo');
}

function headerLote(c, x) {
	return linha([
		[1, 3, BANCO], [4, 7, num(1, 4)], [8, 8, '1'], [9, 9, 'R'], [10, 11, '01'], [12, 13, '00'],
		[14, 16, num(c.layout_lote, 3)], [17, 17, ' '], [18, 18, inscricao(x.cnpj)], [19, 33, num(x.cnpj, 15)],
		[34, 39, x.codigo], [40, 53, num(0, 14)], [54, 58, x.ag.agencia], [59, 59, alfa(x.ag.dv, 1)],
		[60, 65, x.codigo], [66, 72, num(0, 7)], [73, 73, '0'], [74, 103, alfa(x.nome, 30)],
		[104, 143, alfa('', 40)], [144, 183, alfa('', 40)], [184, 191, num(x.nsa, 8)], [192, 199, data8(x.data)],
		[200, 207, num(0, 8)], [208, 240, alfa('', 33)],
	], 'header de lote');
}

/** Segmento P (seção 3.3). */
function segmentoP(c, x, seq, mov, bol) {
	const juros = bol.juros && Number(bol.juros.valorDia) >= 0.01 ? bol.juros : null;
	const desc = bol.desconto && Number(bol.desconto.valor) > 0 ? bol.desconto : null;
	// Desconto depois do vencimento é recusado/ajustado pela Caixa (motivo AE): limita ao vencimento
	const dataDesc = desc ? (String(desc.data || bol.vencimento) > String(bol.vencimento) ? bol.vencimento : desc.data || bol.vencimento) : '';
	const prot = bol.protesto && Number(bol.protesto.dias) > 0 ? Math.min(90, Math.max(2, Number(bol.protesto.dias))) : 0;
	// Prazo de baixa: não pode ser menor que o do protesto (com protesto, vale o protesto)
	const diasBaixa = Math.min(999, Math.max(1, Number((bol.baixa && bol.baixa.dias) || c.dias_baixa) || PADRAO.dias_baixa, prot));
	const nn = perfil().nossoNumero17(bol.nossoNumero);
	const ident = String(bol.seuNumero || bol.identificacao || '');
	return linha([
		[1, 3, BANCO], [4, 7, num(1, 4)], [8, 8, '3'], [9, 13, num(seq, 5)], [14, 14, 'P'], [15, 15, ' '], [16, 17, mov],
		[18, 22, x.ag.agencia], [23, 23, alfa(x.ag.dv, 1)], [24, 29, x.codigo], [30, 37, num(0, 8)], [38, 39, '00'],
		[40, 40, '0'], [41, 42, nn.slice(0, 2)], [43, 57, nn.slice(2)],
		[58, 58, '1'], [59, 59, '1'], [60, 60, '2'],
		[61, 61, '2'], [62, 62, '0'], // emissão e postagem pelo beneficiário (modalidade 14)
		[63, 73, alfa(bol.seuNumero || bol.identificacao, 11)], [74, 77, alfa('', 4)],
		[78, 85, data8(bol.vencimento)], [86, 100, valor(bol.valor, 15)], [101, 105, num(0, 5)], [106, 106, '0'],
		[107, 108, ESPECIES[String(bol.especie || 'DM').toUpperCase()] || '99'], [109, 109, bol.aceite ? 'A' : 'N'],
		[110, 117, data8(bol.emissao)],
		[118, 118, juros ? '1' : '3'], [119, 126, juros ? data8(juros.data || somarDias(bol.vencimento, 1)) : num(0, 8)], [127, 141, valor(juros ? juros.valorDia : 0, 15)],
		[142, 142, desc ? '1' : '0'], [143, 150, desc ? data8(dataDesc) : num(0, 8)], [151, 165, valor(desc ? desc.valor : 0, 15)],
		[166, 180, num(0, 15)], [181, 195, valor(bol.abatimento || 0, 15)],
		// Uso da empresa (nota: "igual ao seu número"); volta no T 106-130 com os 25 caracteres
		[196, 220, alfa(ident, 25)],
		[221, 221, prot ? '1' : '3'], [222, 223, num(prot, 2)],
		[224, 224, '1'], [225, 227, num(diasBaixa, 3)],
		[228, 229, '09'], [230, 239, num(0, 10)], [240, 240, c.brancos_acbr ? ' ' : alfa(c.autoriza_parcial, 1)],
	], 'segmento P');
}

/** Segmento Q (seção 3.4). */
function segmentoQ(c, seq, mov, bol) {
	const p = bol.pagador || {};
	const cep = num(p.cep, 8);
	const aval = bol.beneficiarioFinal && soDigitos(bol.beneficiarioFinal.documento) ? bol.beneficiarioFinal : null;
	return linha([
		[1, 3, BANCO], [4, 7, num(1, 4)], [8, 8, '3'], [9, 13, num(seq, 5)], [14, 14, 'Q'], [15, 15, ' '], [16, 17, mov],
		[18, 18, inscricao(p.documento)], [19, 33, num(p.documento, 15)], [34, 73, alfa(p.nome, 40)],
		[74, 113, alfa(p.endereco, 40)], [114, 128, alfa(p.bairro, 15)], [129, 133, cep.slice(0, 5)], [134, 136, cep.slice(5)],
		[137, 151, alfa(p.cidade, 15)], [152, 153, alfa(p.uf, 2)],
		[154, 154, aval ? inscricao(aval.documento) : '0'], [155, 169, num(aval ? aval.documento : 0, 15)], [170, 209, alfa(aval ? aval.nome : '', 40)],
		[210, 212, c.brancos_acbr ? alfa('', 3) : num(0, 3)], [213, 232, alfa('', 20)], [233, 240, alfa('', 8)],
	], 'segmento Q');
}

/** Segmento R (seção 3.5): multa e as duas primeiras mensagens do título (mensagens 3 e 4). */
function segmentoR(c, seq, mov, bol) {
	const multa = bol.multa && Number(bol.multa.percentual) > 0 ? bol.multa : null;
	const msgs = (bol.mensagens || []).map((m) => String(m || '').trim()).filter(Boolean);
	const email = c.email_no_r ? String((bol.pagador && bol.pagador.email) || '').split(/[;,\s]+/)[0] : '';
	return linha([
		[1, 3, BANCO], [4, 7, num(1, 4)], [8, 8, '3'], [9, 13, num(seq, 5)], [14, 14, 'R'], [15, 15, ' '], [16, 17, mov],
		[18, 18, '0'], [19, 26, num(0, 8)], [27, 41, num(0, 15)],
		[42, 42, '0'], [43, 50, num(0, 8)], [51, 65, num(0, 15)],
		// Data da multa sempre explícita (sem ela a Caixa assume o vencimento): vencimento + 1 quando não vier
		[66, 66, multa ? '2' : '0'], [67, 74, multa ? data8(multa.data || somarDias(bol.vencimento, 1)) : num(0, 8)], [75, 89, valor(multa ? multa.percentual : 0, 15)],
		[90, 99, alfa('', 10)], [100, 139, alfa(msgs[0], 40)], [140, 179, alfa(msgs[1], 40)],
		[180, 229, c.email_no_r ? String(email).slice(0, 50).padEnd(50, ' ') : alfa('', 50)], [230, 240, alfa('', 11)],
	], 'segmento R');
}

function trailerLote(qtdRegistros, qtdTitulos, total) {
	return linha([
		[1, 3, BANCO], [4, 7, num(1, 4)], [8, 8, '5'], [9, 17, alfa('', 9)], [18, 23, num(qtdRegistros, 6)],
		[24, 29, num(qtdTitulos, 6)], [30, 46, valor(total, 17)], [47, 52, num(0, 6)], [53, 69, num(0, 17)],
		[70, 75, num(0, 6)], [76, 92, num(0, 17)], [93, 123, alfa('', 31)], [124, 240, alfa('', 117)],
	], 'trailer de lote');
}

function trailerArquivo(qtdLotes, qtdRegistros) {
	return linha([
		[1, 3, BANCO], [4, 7, '9999'], [8, 8, '9'], [9, 17, alfa('', 9)], [18, 23, num(qtdLotes, 6)], [24, 29, num(qtdRegistros, 6)],
		[30, 35, alfa('', 6)], [36, 240, alfa('', 205)],
	], 'trailer de arquivo');
}

/** Nome do arquivo como o desktop: cbDDMMnn.rem (nn = NSA % 100). */
function nomeArquivo(data, nsa) {
	const d = data instanceof Date ? data : new Date();
	return `cb${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${String(Number(nsa) % 100).padStart(2, '0')}.rem`;
}

/**
 * Remessa de um lote. { convenio, empresa: { nome, cnpj }, nsa, data, itens: [{ movimento, boleto }] }
 * → { conteudo, registros, nome }.
 */
function gerarRemessa({ convenio = {}, empresa = {}, nsa, data = new Date(), itens = [] }) {
	const c = { ...PADRAO };
	for (const k of Object.keys(PADRAO)) if (convenio[k] !== undefined && convenio[k] !== null && convenio[k] !== '') c[k] = convenio[k];
	if (!(Number(nsa) > 0)) throw new ErroCobranca(422, 'Número sequencial da remessa (NSA) inválido.');
	if (!itens.length) throw new ErroCobranca(422, 'Remessa sem títulos.');
	if (!soDigitos(empresa.cnpj)) throw new ErroCobranca(422, 'Informe o CNPJ da empresa beneficiária.');
	const x = {
		codigo: perfil().codigoBeneficiario(convenio), ag: agenciaDv(convenio), nome: empresa.nome, cnpj: empresa.cnpj,
		nsa: Number(nsa), data, teste: String(c.arquivo_teste).toUpperCase() === 'S' || c.arquivo_teste === true,
	};
	const saida = [headerArquivo(c, x), headerLote(c, x)];
	let seq = 0;
	let total = 0;
	for (const item of itens) {
		const mov = MOVIMENTOS[item.movimento];
		if (!mov) throw new ErroCobranca(422, `Movimento de remessa desconhecido: ${item.movimento}.`);
		const bol = item.boleto || {};
		saida.push(segmentoP(c, x, ++seq, mov, bol));
		if (item.movimento === 'ENTRADA') {
			saida.push(segmentoQ(c, ++seq, mov, bol));
			saida.push(segmentoR(c, ++seq, mov, bol));
		}
		total += Number(bol.valor) || 0;
	}
	saida.push(trailerLote(seq + 2, itens.length, total));
	saida.push(trailerArquivo(1, saida.length + 1));
	return { conteudo: saida.join(CRLF) + CRLF, registros: saida.length, nome: nomeArquivo(data, nsa) };
}

// ------------------------------------------------------------------------------------------- retorno

/** Códigos de movimento do retorno (nota C044, seção 4.7) → tipo do evento e descrição. */
const OCORRENCIAS = {
	'01': ['OUTRA', 'Solicitação de impressão de títulos confirmada'],
	'02': ['ENTRADA', 'Entrada confirmada'],
	'03': ['REJEICAO', 'Entrada rejeitada'],
	'04': ['OUTRA', 'Transferência de carteira/entrada'],
	'05': ['OUTRA', 'Transferência de carteira/baixa'],
	'06': ['LIQUIDACAO', 'Liquidação'],
	'07': ['ALTERACAO', 'Instrução de desconto confirmada'],
	'08': ['ALTERACAO', 'Cancelamento do desconto confirmado'],
	'09': ['BAIXA', 'Baixa'],
	'12': ['ALTERACAO', 'Instrução de abatimento confirmada'],
	'13': ['ALTERACAO', 'Cancelamento de abatimento confirmado'],
	'14': ['ALTERACAO', 'Alteração de vencimento confirmada'],
	'17': ['LIQUIDACAO', 'Liquidação após baixa ou de título não registrado: confira o título'],
	'19': ['PROTESTO', 'Instrução de protesto confirmada'],
	'20': ['PROTESTO', 'Sustação/cancelamento de protesto confirmado'],
	'23': ['PROTESTO', 'Remessa a cartório'],
	'24': ['PROTESTO', 'Retirada de cartório'],
	'25': ['BAIXA', 'Protestado e baixado'],
	'26': ['REJEICAO', 'Instrução rejeitada'],
	'27': ['ALTERACAO', 'Alteração de outros dados confirmada'],
	'28': ['TARIFA', 'Débito de tarifas/custas'],
	'30': ['REJEICAO', 'Alteração de dados rejeitada'],
	'44': ['OUTRA', 'Estorno de baixa/liquidação: o banco desfez a baixa ou o pagamento; confira e estorne a baixa do título manualmente'],
	'45': ['ALTERACAO', 'Alteração de dados feita no sistema on-line da Caixa'],
	'46': ['LIQUIDACAO', 'Liquidação on-line'],
	'47': ['OUTRA', 'Estorno de liquidação on-line: o banco desfez o pagamento; confira e estorne a baixa do título manualmente'],
	'51': ['OUTRA', 'Título DDA reconhecido pelo pagador'],
	'52': ['OUTRA', 'Título DDA não reconhecido pelo pagador'],
	'53': ['OUTRA', 'Título DDA recusado pela CIP'],
	'61': ['ALTERACAO', 'Alteração do valor nominal confirmada'],
	'62': ['ALTERACAO', 'Alteração do valor mínimo/máximo confirmada'],
};

/** Motivos de rejeição mais comuns (tabela A, ocorrências 02, 03, 26 e 30; seção 4.8). */
const MOTIVOS_REJEICAO = {
	'04': 'Código do movimento não permitido para a carteira', '05': 'Código do movimento inválido',
	'06': 'Tipo/número de inscrição do beneficiário inválido', '07': 'Agência/conta/DV inválidos', '08': 'Nosso número inválido',
	'09': 'Nosso número duplicado', 10: 'Carteira inválida', 13: 'Identificação da emissão do boleto inválida',
	14: 'Identificação da distribuição do boleto inválida', 16: 'Data de vencimento inválida', 17: 'Vencimento anterior à emissão',
	20: 'Valor do título inválido', 21: 'Espécie do título inválida', 23: 'Aceite inválido', 24: 'Data da emissão inválida',
	26: 'Código de juros de mora inválido', 27: 'Valor/taxa de juros inválido', 28: 'Código do desconto inválido',
	29: 'Desconto maior ou igual ao valor do título', 33: 'Abatimento inválido', 34: 'Abatimento maior ou igual ao valor do título',
	37: 'Código para protesto inválido', 38: 'Prazo para protesto inválido', 42: 'Código para baixa/devolução inválido',
	43: 'Prazo para baixa/devolução inválido', 45: 'Nome do pagador não informado', 46: 'Tipo/número de inscrição do pagador inválidos',
	47: 'Endereço do pagador não informado', 48: 'CEP inválido', 49: 'CEP sem praça de cobrança', 51: 'CEP incompatível com a UF',
	52: 'UF inválida', 57: 'Código da multa inválido', 58: 'Data da multa inválida', 59: 'Valor/percentual da multa inválido',
	60: 'Movimento para título não cadastrado', 63: 'Entrada para título já cadastrado', 73: 'Código do beneficiário inválido',
	74: 'Beneficiário não pertence à cobrança eletrônica', 79: 'Número sequencial do arquivo inválido', 80: 'Versão do layout do arquivo inválida',
	81: 'Literal REMESSA-TESTE só vale na fase de testes', 82: 'Literal REMESSA-TESTE obrigatória na fase de testes',
	87: 'Número da remessa inválido', 88: 'Número da remessa menor ou igual ao anterior',
	AA: 'Código de desconto sem data/valor', AC: 'Forma de cadastramento inválida', AD: 'Datas de desconto fora de ordem',
	AE: 'Data de desconto após o vencimento', AF: 'Título não está em aberto', AI: 'Data de protesto/devolução anterior à atual',
	A4: 'Pagador DDA', VB: 'Registro duplicado', VC: 'Beneficiário deve ser padrão CNAB 240', VE: 'Número do documento inválido',
	VN: 'Forma de emissão inválida', VO: 'Forma de entrega inválida', VP: 'Forma de entrega inválida', VR: 'Tipo de juros ao mês inválido',
	VS: 'Percentual de juros ao mês inválido', VW: 'Prazo de multa inválido', VX: 'Descontos fora de ordem decrescente',
	VY: 'Descontos fora de ordem decrescente', VZ: 'Descontos fora de ordem decrescente', WT: 'Literal da remessa inválida',
	WY: 'Dias de protesto fora de 2 a 90', XY: 'Prazo de desconto/multa sem valor', YA: 'Data de juros inválida',
	YB: 'Data de desconto inválida', YC: 'E-mail inválido', YD: 'Código de ocorrência inválido', YG: 'Remessa sem registro tipo 9',
	YJ: 'Trailer não encontrado', YY: 'Dias de devolução fora de 1 a 999', ZW: 'Data/valor sem código de desconto',
	ZY: 'Desconto de valor fixo exige valor do título',
};

/** Tarifas (tabela B, ocorrência 28). */
const MOTIVOS_TARIFA = {
	'01': 'Extrato de posição', '02': 'Manutenção de título vencido', '03': 'Sustação', '04': 'Protesto', '05': 'Outras instruções',
	'06': 'Outras ocorrências', '07': 'Envio de duplicata', '08': 'Custas de protesto', '09': 'Custas de sustação', 10: 'Cartório distribuidor',
	11: 'Edital', 12: 'Redisponibilização de retorno', 13: 'Tarifa de registro cobrada na baixa/liquidação', 14: 'Reapresentação automática',
	15: 'Banco de pagadores', 16: 'Fax', 17: 'Aviso por e-mail', 18: 'Boleto pré-impresso matricial', 19: 'Boleto pré-impresso A4',
	20: 'Boleto padrão Caixa', 21: 'Boleto/carnê', 31: 'Aviso de vencido', 42: 'Alteração cadastral sem aviso', 45: '2ª via',
};

/** Canal da liquidação/baixa (tabela C, posição 214-215 nas ocorrências 06, 09, 17) e forma (tabela D, 216-217). */
const CANAIS = {
	'02': 'Casa lotérica', '03': 'Agência Caixa', '04': 'Compensação eletrônica', '05': 'Compensação convencional', '06': 'Internet banking',
	'07': 'Correspondente bancário', '08': 'Em cartório',
	'09': 'Comandada pelo banco', 10: 'A pedido do beneficiário (arquivo)', 11: 'A pedido do beneficiário (on-line)',
	12: 'Decurso de prazo (beneficiário)', 13: 'Decurso de prazo (banco)', 14: 'Protestado',
};
const FORMAS = { '01': 'dinheiro', '02': 'cheque' };

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

function canalDe(ocorrencia, pares) {
	const canal = CANAIS[pares[0]] || '';
	if (['06', '17', '46'].includes(ocorrencia)) {
		const forma = ['02', '03', '08'].includes(pares[0]) ? FORMAS[pares[1]] : '';
		return canal ? `${canal}${forma ? ` (${forma})` : ''}` : (ocorrencia === '46' ? 'On-line' : '');
	}
	if (['09', '25'].includes(ocorrencia)) return canal || (ocorrencia === '25' ? 'Protestado' : '');
	return '';
}

/** Descrição: ocorrência + motivos (rejeição ou tarifa) com o texto do manual. */
function descricaoDe(ocorrencia, tipo, motivos) {
	const base = (OCORRENCIAS[ocorrencia] || [null, `Ocorrência ${ocorrencia}`])[1];
	const tabela = tipo === 'REJEICAO' || ocorrencia === '02' ? MOTIVOS_REJEICAO : ocorrencia === '28' ? MOTIVOS_TARIFA : null;
	if (!tabela || !motivos.length) return base;
	return `${base}: ${motivos.map((m) => `${m} ${tabela[m] || 'motivo não catalogado'}`).join('; ')}`;
}

function eventoDe(t, u, dataCreditoLote) {
	const ocorrencia = campo(t, 16, 17);
	const [tipo] = OCORRENCIAS[ocorrencia] || ['OUTRA'];
	const pares = [0, 1, 2, 3, 4].map((i) => campo(t, 214 + i * 2, 215 + i * 2));
	const motivos = pares.map((m) => m.trim()).filter((m) => m && m !== '00');
	const ev = {
		tipo, ocorrencia, motivos, descricao: descricaoDe(ocorrencia, tipo, motivos),
		nossoNumero: campoNum(t, 42, 56), modalidade: campo(t, 40, 41), dvNossoNumero: campo(t, 57, 57),
		seuNumero: campo(t, 59, 69).trim(), identificacao: campo(t, 106, 130).trim(),
		vencimento: campoData(t, 74, 81), valorTitulo: campoValor(t, 82, 96),
		bancoRecebedor: campo(t, 97, 99), agenciaRecebedora: campo(t, 100, 104),
		tarifa: campoValor(t, 199, 213),
		valorPago: 0, valorLiquido: 0, juros: 0, desconto: 0, abatimento: 0, outrasDespesas: 0, outrosCreditos: 0,
		dataOcorrencia: '', dataCredito: '',
		canal: canalDe(ocorrencia, pares.map((m) => m.trim())),
	};
	if (u) {
		Object.assign(ev, {
			juros: campoValor(u, 18, 32), desconto: campoValor(u, 33, 47), abatimento: campoValor(u, 48, 62),
			valorPago: campoValor(u, 78, 92), valorLiquido: campoValor(u, 93, 107), outrasDespesas: campoValor(u, 108, 122),
			outrosCreditos: campoValor(u, 123, 137), dataOcorrencia: campoData(u, 138, 145), dataCredito: campoData(u, 146, 153),
		});
	}
	if (tipo === 'LIQUIDACAO' && !ev.dataCredito) ev.dataCredito = dataCreditoLote || ev.dataOcorrencia;
	ev.chave = `RET:${ocorrencia}:${ev.nossoNumero}:${ev.dataOcorrencia}:${r2(ev.valorPago).toFixed(2)}`;
	return ev;
}

/**
 * Retorno CNAB 240 da Caixa → { banco, beneficiario, agencia, conta, nsa, dataGeracao, teste, preCritica, ocorrencias }.
 * T e U do mesmo título (mesmo lote e código de movimento, U logo depois do T) viram um evento.
 */
function lerRetorno(texto) {
	const ls = linhas(texto);
	const header = ls.find((l) => tipoRegistro(l) === '0');
	if (!header || campo(header, 1, 3) !== BANCO) throw new ErroCobranca(422, 'O arquivo não é um retorno CNAB 240 da Caixa (104).');
	const ls240 = ls.filter((l) => l.length >= 240);
	if (ls240.length !== ls.length) throw new ErroCobranca(422, 'O arquivo não está no formato CNAB 240 (há linhas com menos de 240 colunas).');
	const codigoArquivo = campo(header, 143, 143);
	if (codigoArquivo === '1') throw new ErroCobranca(422, 'O arquivo é uma remessa, não um retorno.');
	const r = {
		banco: BANCO,
		beneficiario: campo(header, 59, 64).replace(/^0+(?=\d)/, ''),
		agencia: `${campo(header, 53, 57)}${campo(header, 58, 58).trim() ? `-${campo(header, 58, 58)}` : ''}`,
		conta: '',
		nsa: campoNum(header, 158, 163),
		dataGeracao: campoData(header, 144, 151),
		// A literal RETORNO-TESTE pode vir no "uso do banco" (172-191) ou na situação (192-211): procura nos dois (a confirmar)
		teste: /TESTE/.test(campo(header, 172, 211)),
		preCritica: ['3', '4', '5'].includes(codigoArquivo),
		ocorrencias: [],
	};
	let dataCreditoLote = '';
	let pendente = null;
	const fechar = (u = null) => {
		if (pendente) r.ocorrencias.push(eventoDe(pendente, u, dataCreditoLote));
		pendente = null;
	};
	for (const l of ls) {
		const tipo = tipoRegistro(l);
		if (tipo === '1') {
			fechar();
			dataCreditoLote = campoData(l, 200, 207);
			if (r.beneficiario === '' || /^0*$/.test(r.beneficiario)) r.beneficiario = campo(l, 60, 65).replace(/^0+(?=\d)/, '');
			continue;
		}
		if (tipo !== '3') { fechar(); continue; }
		const seg = segmento(l);
		if (seg === 'T') {
			fechar();
			pendente = l;
		} else if (seg === 'U') {
			if (pendente && campo(pendente, 4, 7) === campo(l, 4, 7) && campo(pendente, 16, 17) === campo(l, 16, 17)) fechar(l);
			else fechar(); // U sem o T correspondente: ignorado
		}
		// W (pré-crítica) e Y (opcionais) não geram evento
	}
	fechar();
	return r;
}

module.exports = { gerarRemessa, lerRetorno, nomeArquivo, PADRAO, MOVIMENTOS, ESPECIES, OCORRENCIAS, MOTIVOS_REJEICAO, MOTIVOS_TARIFA, CANAIS };
