const { b, T, ErroCobranca, texto, digitos, n, data, hoje, somarDias } = require('./comum');

/*
 * Título a receber (ct_receb) + tipo de recebimento (tip_rece) + pagador (cad_clie) → boleto normalizado, igual para
 * todos os bancos. As regras seguem o desktop (u_dm_boleto.pas):
 *   juros    valor por dia = valor do título × JUROS do tipo (% ao dia), a partir do vencimento + DIAS_MULTA + 1
 *   multa    % = VALOR_MULTA do título sobre o valor, senão MULTA do tipo; mesma data dos juros
 *   desconto de pontualidade (VALORDESCONTOPONTUALIDADE) até o vencimento + CARENCIADESCONTOPONTUALIDADE
 *   protesto PROTESTAR + DIAS_PROTESTO (TIPO_DIAS corridos/úteis); negativação NEGATIVACAO_AUTOMATICA + DIAS_NEGATIVACAO_AUTOMATICA
 *   pagador  o responsável financeiro do título quando há, senão o cliente; endereço de cobrança (_C) quando preenchido
 *   mensagens INSTRUCOES_CAIXA do tipo + INSTRUCOES_BOLETO do título (até 5 linhas)
 */

async function lerTitulo(t, codigo, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT R.CODIGO, R.FILIAL, TRIM(R.DOCUMENTO) AS DOCUMENTO, R.CLIENTE, IFNULL(R.RESPONSAVEL_FINANCEIRO_ID, 0) AS RESPONSAVEL,
			R.VALOR, R.VENCIMENTO, R.DATA_LANCAMENTO, R.VALOR_PAGO, R.DATA_PGTO, R.TIPO_RECEBIMENTO, R.PARCELA, TRIM(R.NUM_BLOQUETO) AS NUM_BLOQUETO,
			R.EM_REMESSA, R.AGRUP_DESTINO, IFNULL(R.VALOR_MULTA, 0) AS VALOR_MULTA, IFNULL(R.VALORDESCONTOPONTUALIDADE, 0) AS DESCONTO_PONTUALIDADE,
			IFNULL(R.CARENCIADESCONTOPONTUALIDADE, 0) AS CARENCIA_PONTUALIDADE, IFNULL(R.ACRESCIMO, 0) AS ACRESCIMO, R.INSTRUCOES_BOLETO,
			IFNULL(R.CONTA_DESCONTO, 0) AS CONTA_DESCONTO, R.DATA_REGISTRO_BOLETO_API
		FROM ${T.receber()} R WHERE R.CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: n(codigo) }, t);
	return l || null;
}

async function lerTipo(t, tipo) {
	const [l] = await b.consultar(`SELECT CODIGO, IFNULL(JUROS, 0) AS JUROS, IFNULL(MULTA, 0) AS MULTA, IFNULL(DIAS_MULTA, 0) AS DIAS_MULTA,
			IFNULL(PROTESTAR, 'N') AS PROTESTAR, IFNULL(DIAS_PROTESTO, 0) AS DIAS_PROTESTO, IFNULL(TIPO_DIAS, 'C') AS TIPO_DIAS,
			IFNULL(NEGATIVACAO_AUTOMATICA, 'N') AS NEGATIVAR, IFNULL(DIAS_NEGATIVACAO_AUTOMATICA, 0) AS DIAS_NEGATIVACAO,
			IFNULL(ACEITE, 'N') AS ACEITE, INSTRUCOES_CAIXA, IFNULL(QUEM_IMPRIME, 'C') AS QUEM_IMPRIME
		FROM ${T.tipo()} WHERE CODIGO = :tipo`, { tipo: n(tipo) }, t);
	return l || {};
}

async function lerPagador(t, codigo) {
	const [c] = await b.consultar(`SELECT CODIGO, TRIM(NOME) AS NOME, TRIM(CPF) AS DOC, TRIM(EMAIL) AS EMAIL,
			TRIM(ENDERECO) AS ENDERECO, TRIM(NUMERO) AS NUMERO, TRIM(COMPLEMENTO) AS COMPLEMENTO, TRIM(BAIRRO) AS BAIRRO, TRIM(CEP) AS CEP,
			TRIM(CIDADE) AS CIDADE, TRIM(ESTADO) AS UF,
			TRIM(IFNULL(ENDERECO_C, '')) AS ENDERECO_C, TRIM(IFNULL(NUMERO_C, '')) AS NUMERO_C, TRIM(IFNULL(COMPLEMENTO_C, '')) AS COMPLEMENTO_C,
			TRIM(IFNULL(BAIRRO_C, '')) AS BAIRRO_C, TRIM(IFNULL(CEP_C, '')) AS CEP_C, TRIM(IFNULL(CIDADE_C, '')) AS CIDADE_C, TRIM(IFNULL(ESTADO_C, '')) AS UF_C,
			TRIM(IFNULL(EMAIL_C, '')) AS EMAIL_C
		FROM ${T.cliente()} WHERE CODIGO = :codigo`, { codigo: n(codigo) }, t);
	return c || null;
}

function pagadorDe(c) {
	const cobranca = texto(c.ENDERECO_C) && digitos(c.CEP_C).length === 8;
	const s = cobranca ? '_C' : '';
	const endereco = [texto(c[`ENDERECO${s}`]), texto(c[`NUMERO${s}`])].filter(Boolean).join(', ');
	return {
		codigo: n(c.CODIGO), documento: digitos(c.DOC), nome: texto(c.NOME), endereco,
		// Logradouro e número separados (bancos que pedem o número em campo próprio, ex.: Cresol)
		logradouro: texto(c[`ENDERECO${s}`]), numero: texto(c[`NUMERO${s}`]), bairro: texto(c[`BAIRRO${s}`]),
		cidade: texto(c[`CIDADE${s}`]), cep: digitos(c[`CEP${s}`]), uf: texto(c[`UF${s}`]).toUpperCase(),
		email: texto(c.EMAIL_C) || texto(c.EMAIL),
	};
}

/** Problemas do pagador que o banco recusaria (conferidos antes de enviar). */
function conferirPagador(p) {
	const erros = [];
	if (![11, 14].includes(p.documento.length)) erros.push('CPF/CNPJ do cliente inválido');
	if (!p.nome) erros.push('cliente sem nome');
	if (!p.endereco) erros.push('cliente sem endereço');
	if (!p.bairro) erros.push('cliente sem bairro');
	if (!p.cidade) erros.push('cliente sem cidade');
	if (p.cep.length !== 8) erros.push('CEP do cliente inválido');
	if (!/^[A-Z]{2}$/.test(p.uf)) erros.push('UF do cliente inválida');
	return erros;
}

const linhas = (t) => String(t ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

/**
 * Boleto normalizado do título. opcoes: { nossoNumero, pix, pdf }. Lança 422 com o motivo quando o título não pode
 * ir ao banco (baixado, agrupado, sem valor, pagador incompleto).
 */
async function montar(t, codigo, opcoes = {}) {
	const tit = await lerTitulo(t, codigo);
	if (!tit) throw new ErroCobranca(404, `Título a receber ${codigo} não encontrado.`);
	const ident = `Título ${tit.CODIGO}${tit.DOCUMENTO ? ` (doc. ${tit.DOCUMENTO})` : ''}`;
	const erros = [];
	if (n(tit.VALOR_PAGO) > 0 || data(tit.DATA_PGTO)) erros.push('já está baixado');
	if (n(tit.AGRUP_DESTINO) > 0) erros.push('foi agrupado ou desmembrado');
	if (n(tit.CONTA_DESCONTO) > 0) erros.push('foi descontado no banco (Desconto de duplicatas)');
	if (!(n(tit.VALOR) > 0)) erros.push('não tem valor');
	const vencimento = data(tit.VENCIMENTO);
	if (!vencimento) erros.push('não tem vencimento');
	const tipo = await lerTipo(t, tit.TIPO_RECEBIMENTO);
	const cad = await lerPagador(t, n(tit.RESPONSAVEL) || tit.CLIENTE);
	if (!cad) erros.push('não tem cliente');
	const pagador = cad ? pagadorDe(cad) : null;
	if (pagador) erros.push(...conferirPagador(pagador));
	if (erros.length) throw new ErroCobranca(422, `${ident}: ${erros.join('; ')}.`, { erros, titulo: tit.CODIGO });

	const valor = Math.round((n(tit.VALOR) + n(tit.ACRESCIMO)) * 100) / 100;
	const inicioEncargos = somarDias(vencimento, n(tipo.DIAS_MULTA) + 1);
	const jurosDia = Math.round(valor * (n(tipo.JUROS) / 100) * 100) / 100;
	const multaPerc = n(tit.VALOR_MULTA) > 0 ? (n(tit.VALOR_MULTA) / n(tit.VALOR)) * 100 : n(tipo.MULTA);
	const lancamento = data(tit.DATA_LANCAMENTO);
	const hj = hoje();
	return {
		titulo: n(tit.CODIGO), filial: n(tit.FILIAL), tipo: n(tit.TIPO_RECEBIMENTO),
		seuNumero: texto(tit.DOCUMENTO) || String(tit.CODIGO), identificacao: String(tit.CODIGO),
		nossoNumero: opcoes.nossoNumero || null,
		valor, vencimento, emissao: lancamento && lancamento <= hj ? lancamento : hj,
		parcela: n(tit.PARCELA) || 1, especie: 'DM', aceite: tipo.ACEITE === 'S',
		bancoEmite: false, bancoDistribui: texto(tipo.QUEM_IMPRIME) === 'B',
		juros: jurosDia >= 0.01 ? { valorDia: jurosDia, data: inicioEncargos } : null,
		multa: multaPerc > 0 ? { percentual: Math.round(multaPerc * 100) / 100, data: inicioEncargos } : null,
		desconto: n(tit.DESCONTO_PONTUALIDADE) > 0 ? { valor: n(tit.DESCONTO_PONTUALIDADE), data: somarDias(vencimento, n(tit.CARENCIA_PONTUALIDADE)) } : null,
		protesto: tipo.PROTESTAR === 'S' && n(tipo.DIAS_PROTESTO) > 0 ? { dias: n(tipo.DIAS_PROTESTO), uteis: tipo.TIPO_DIAS === 'U' } : null,
		negativacao: tipo.NEGATIVAR === 'S' && n(tipo.DIAS_NEGATIVACAO) > 0 ? { dias: n(tipo.DIAS_NEGATIVACAO) } : null,
		mensagens: [...linhas(tipo.INSTRUCOES_CAIXA), ...linhas(tit.INSTRUCOES_BOLETO)].slice(0, 5),
		pagador, pix: opcoes.pix !== false, pdf: !!opcoes.pdf,
	};
}

module.exports = { montar, lerTitulo, lerPagador, pagadorDe, conferirPagador };
