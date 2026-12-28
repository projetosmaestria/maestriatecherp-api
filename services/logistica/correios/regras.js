/*
 * Etiqueta dos Correios (pré-postagem) — regras puras, sem banco nem rede.
 * Origem no SAX desktop: _Shared/integracoes/correio/uIntegracaoCorreioAPI.pas (getPLPJSON, getCotacaoPreco).
 *
 * Diferenças do desktop (decisões de 24/12/2026):
 *   - os dados são conferidos antes do envio e tudo o que falta aparece de uma vez;
 *   - nome do remetente e do destinatário com até 50 caracteres (o desktop cortava em 12);
 *   - serviço adicional da cotação no parâmetro servicosAdicionais (o desktop montava a URL com dois "?");
 *   - diâmetro sempre enviado no rolo; nas outras embalagens só com INFORMAR_DIAMETRO_CORREIO_API = S.
 */

const EMBALAGENS = { '001': 'Envelope', '002': 'Pacote ou caixa', '003': 'Rolo ou cilindro' };
const MEDIDAS = { altura: 'altura', largura: 'largura', comprimento: 'comprimento', diametro: 'diâmetro' };
const EXIGIDAS = { '001': [], '002': ['altura', 'largura', 'comprimento'], '003': ['comprimento', 'diametro'] };
const MAX_LOTE = 50;
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const digitos = (v) => texto(v).replace(/\D/g, '');
const cepValido = (v) => /^\d{8}$/.test(digitos(v)) && !/^0{8}$/.test(digitos(v));
const r2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const gramas = (kg) => Math.round(num(kg) * 1000);
const dataBr = (iso) => iso.split('-').reverse().join('/');
function somarDias(iso, dias) {
	const d = new Date(`${iso}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + num(dias));
	return d.toISOString().slice(0, 10);
}
/** Um mês depois (IncMonth do desktop: 31/01 vira 28/02). */
function somarMes(iso) {
	const [a, m, d] = iso.split('-').map(Number);
	const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
	return new Date(Date.UTC(a, m, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

/** Embalagem digitada na janela. Devolve { valores, erros }. */
function lerEmbalagem(corpo = {}) {
	const erros = [];
	const tipo = texto(corpo.tipo);
	if (!EMBALAGENS[tipo]) erros.push('Escolha o tipo da embalagem.');
	const valores = { tipo };
	for (const [k, nome] of Object.entries(MEDIDAS)) {
		const bruto = texto(corpo[k]).replace(',', '.');
		const v = bruto === '' ? 0 : Number(bruto);
		if (!Number.isFinite(v) || v < 0 || v > 9999) erros.push(`Informe ${k === 'diametro' || k === 'comprimento' ? 'o' : 'a'} ${nome} em centímetros.`);
		valores[k] = r2(v);
	}
	return { valores, erros };
}

/** Tudo o que falta para a pré-postagem, em frases para o usuário ([] = pode enviar). */
function pendencias({ nota, config }) {
	const f = [];
	const { remetente, contrato } = config;
	if (nota.cancelada) f.push('O faturamento está cancelado.');
	if (nota.entrada) f.push('A etiqueta dos Correios é só para nota de saída.');
	if (!config.ativa) f.push('A integração com os Correios está desligada ou sem o acesso preenchido na empresa desta nota.');
	if (!config.servico) f.push(`A transportadora da nota${nota.transportadora_nome ? ` (${nota.transportadora_nome})` : ''} não está ligada a um serviço dos Correios no cadastro da empresa.`);
	const dono = contrato ? 'do contrato do cliente' : 'da empresa';
	if (!config.tem_acesso) f.push(`Falta o usuário, a senha ou o cartão de postagem dos Correios ${dono}.`);
	const falta = (obj, campos) => campos.filter(([k]) => !texto(obj[k])).map(([, nome]) => nome);
	const rem = falta(remetente, [['nome', 'nome'], ['logradouro', 'endereço'], ['numero', 'número'], ['bairro', 'bairro'], ['cidade', 'cidade']]);
	if (!cepValido(remetente.cep)) rem.push('CEP');
	if (!UFS.has(texto(remetente.uf).toUpperCase())) rem.push('UF');
	if (![11, 14].includes(digitos(remetente.documento).length)) rem.push('CNPJ');
	if (rem.length) f.push(`Remetente ${dono} incompleto: ${rem.join(', ')}.`);
	const d = nota.destinatario;
	const des = falta(d, [['nome', 'nome'], ['logradouro', 'endereço'], ['numero', 'número'], ['bairro', 'bairro'], ['cidade', 'cidade']]);
	if (!cepValido(d.cep)) des.push('CEP');
	if (!UFS.has(texto(d.uf).toUpperCase())) des.push('UF');
	if (![11, 14].includes(digitos(d.documento).length)) des.push('CPF ou CNPJ');
	if (des.length) f.push(`Destinatário incompleto na nota: ${des.join(', ')}.`);
	if (gramas(nota.peso) <= 0) f.push('Informe o peso do pacote.');
	if (!EMBALAGENS[nota.embalagem.tipo]) f.push('Informe o tipo e as medidas da embalagem.');
	else {
		const med = EXIGIDAS[nota.embalagem.tipo].filter((k) => !(num(nota.embalagem[k]) > 0)).map((k) => MEDIDAS[k]);
		if (med.length) f.push(`Informe da embalagem: ${med.join(', ')}.`);
	}
	if (!nota.itens.length) f.push('A nota não tem produtos para a declaração de conteúdo.');
	return f;
}

const endereco = (e) => ({
	cep: digitos(e.cep), logradouro: texto(e.logradouro).slice(0, 50), numero: texto(e.numero).slice(0, 6), complemento: texto(e.complemento).slice(0, 30),
	bairro: texto(e.bairro).slice(0, 30), cidade: texto(e.cidade).slice(0, 30), uf: texto(e.uf).toUpperCase(),
});
const pessoa = (p) => ({ nome: texto(p.nome).slice(0, 50), email: texto(p.email).slice(0, 50), cpfCnpj: digitos(p.documento), endereco: endereco(p) });
const medida = (v) => String(Math.ceil(num(v)));

/** Corpo do POST /prepostagem/v1/prepostagens. */
function corpoPrePostagem({ nota, config, hoje }) {
	const e = nota.embalagem;
	const corpo = {
		idCorreios: config.usuario, numeroCartaoPostagem: config.cartao, codigoServico: config.servico, cienteObjetoNaoProibido: '1',
		remetente: pessoa(config.remetente), destinatario: pessoa(nota.destinatario),
		numeroNotaFiscal: String(nota.numero), ...(digitos(nota.chave).length === 44 ? { chaveNFe: digitos(nota.chave) } : {}),
		dataPrevistaPostagem: dataBr(hoje), pesoInformado: String(gramas(nota.peso)), codigoFormatoObjetoInformado: String(Number(e.tipo)),
		itensDeclaracaoConteudo: nota.itens.map((i) => ({ conteudo: texto(i.descricao).slice(0, 60), quantidade: String(Math.max(1, Math.trunc(num(i.quantidade)))), valor: r2(i.valor).toFixed(2) })),
		solicitarColeta: 'S', logisticaReversa: config.logistica_reversa ? 'S' : 'N', dataValidadeLogReversa: dataBr(somarMes(hoje)),
	};
	if (e.tipo !== '001') {
		if (num(e.altura) > 0) corpo.alturaInformada = medida(e.altura);
		if (num(e.largura) > 0) corpo.larguraInformada = medida(e.largura);
		if (num(e.comprimento) > 0) corpo.comprimentoInformado = medida(e.comprimento);
		if (num(e.diametro) > 0 && (e.tipo === '003' || config.informar_diametro)) corpo.diametroInformado = medida(e.diametro);
	}
	return corpo;
}

/** Parâmetros do GET /preco/v1/nacional/<serviço>. */
function parametrosPreco({ nota, config }) {
	const e = nota.embalagem;
	const p = { cepOrigem: digitos(config.remetente.cep), cepDestino: digitos(nota.destinatario.cep), psObjeto: String(gramas(nota.peso)), tpObjeto: String(Number(e.tipo) || 2) };
	if (e.tipo === '002') Object.assign(p, { comprimento: medida(e.comprimento), largura: medida(e.largura), altura: medida(e.altura) });
	if (e.tipo === '003') Object.assign(p, { comprimento: medida(e.comprimento), diametro: medida(e.diametro) });
	if (config.servico_adicional && config.servico_adicional !== '000') p.servicosAdicionais = config.servico_adicional;
	if (config.declarar_valor) p.vlDeclarado = String(Math.trunc(num(nota.total_produtos)));
	return p;
}

/** "1.234,56", "12,30" ou "12.30" → número. */
function preco(v) {
	const t = texto(v);
	return r2(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
}

/** Título do frete do contrato do cliente: valor com o acréscimo e vencimento. */
function tituloFrete({ frete, contrato, hoje }) {
	return { valor: r2(num(frete) * (1 + num(contrato.acrescimo) / 100)), vencimento: somarDias(hoje, contrato.dias_vencimento) };
}

module.exports = { EMBALAGENS, EXIGIDAS, MEDIDAS, MAX_LOTE, UFS, cepValido, digitos, r2, gramas, somarDias, somarMes, lerEmbalagem, pendencias, corpoPrePostagem, parametrosPreco, preco, tituloFrete };
