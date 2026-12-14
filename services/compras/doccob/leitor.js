/*
 * Leitor do arquivo DOCCOB 3.0A (Documento de Cobrança, EDI PROCEDA): mesmo layout lido pelo desktop
 * (objetos/uArquivoDoccob.pas). Posições do layout contadas a partir de 1, como no manual (Copy do Delphi).
 *
 *   000 cabeçalho do intercâmbio · 350 cabeçalho do documento · 351 transportadora (CNPJ e razão social)
 *   352 documento de cobrança (fatura) · 353 conhecimento cobrado na fatura anterior · 354 nota do conhecimento anterior
 *   355 total do arquivo (quantidade e valor dos documentos)
 *
 * Diferente do desktop:
 *  - os registros são reconhecidos pelo identificador em qualquer linha (o desktop lia 000, 350 e 351 nas três primeiras
 *    linhas) e a linha inválida vira erro da linha em vez de parar o arquivo;
 *  - o 354 é lido nas posições do layout (série na 4 com 3 posições, emissão na 15 com 8): o desktop lia a série a
 *    partir da 3 (com o "4" do identificador) e o ano a partir da 18;
 *  - cada nota (354) fica no conhecimento (353) que vem antes dela; o desktop casava pela posição na lista e quebrava
 *    quando um conhecimento tinha mais de uma nota ou nenhuma;
 *  - data limite em branco ou zerada fica vazia (o desktop dava erro de data inválida);
 *  - o 355 é lido para conferir os totais.
 */

const TIPOS_DOCUMENTO = { 0: 'Nota fiscal fatura', 1: 'Romaneio' };
const ACOES = { I: 'Incluir', E: 'Excluir' };

/** Trecho da linha pela posição do layout (1 = primeira coluna). */
const campo = (linha, posicao, tamanho) => linha.substr(posicao - 1, tamanho);
const texto = (linha, posicao, tamanho) => campo(linha, posicao, tamanho).trim();
const digitos = (v) => String(v || '').replace(/\D/g, '');
/** Número com 2 casas implícitas ("0000001234" = 12,34); vazio ou inválido = 0, como o StrToFloatDef do desktop. */
const valor = (linha, posicao, tamanho) => {
	const t = texto(linha, posicao, tamanho);
	return /^\d+$/.test(t) ? Number(t) / 100 : 0;
};
/** Número sem os zeros da esquerda ("0000001234" = "1234"); texto que não é número fica como veio. */
const semZeros = (t) => (/^\d+$/.test(t) ? String(Number(t)) : t);

/** DDMMAAAA → AAAA-MM-DD (null se a data não existe). */
function dataDDMMAAAA(t) {
	if (!/^\d{8}$/.test(t)) return null;
	const iso = `${t.slice(4, 8)}-${t.slice(2, 4)}-${t.slice(0, 2)}`;
	const d = new Date(`${iso}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * CNPJ ou CPF só com dígitos. O layout tem 14 posições; CPF vem com zeros à esquerda ("000" + 11 dígitos), como o
 * desktop tratava no destinatário.
 */
function documentoFiscal(v) {
	const d = digitos(v);
	if (d.length === 14 && d.startsWith('000') && !/^0+$/.test(d)) {
		const cpf = d.slice(3);
		if (cpfValido(cpf) && !cnpjValido(d)) return cpf;
	}
	return /^0*$/.test(d) ? '' : d;
}

function cnpjValido(d) {
	if (!/^\d{14}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
	const dv = (base) => {
		const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
		const resto = base.split('').reduce((s, c, i) => s + Number(c) * pesos[i], 0) % 11;
		return resto < 2 ? 0 : 11 - resto;
	};
	return dv(d.slice(0, 12)) === Number(d[12]) && dv(d.slice(0, 13)) === Number(d[13]);
}

function cpfValido(d) {
	if (!/^\d{11}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
	const dv = (base) => {
		const resto = (base.split('').reduce((s, c, i) => s + Number(c) * (base.length + 1 - i), 0) * 10) % 11;
		return resto === 10 ? 0 : resto;
	};
	return dv(d.slice(0, 9)) === Number(d[9]) && dv(d.slice(0, 10)) === Number(d[10]);
}

function formatarDocumento(v) {
	const d = digitos(v);
	if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
	if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
	return d;
}

function registro352(linha) {
	const numero = texto(linha, 18, 10);
	const emissao = dataDDMMAAAA(texto(linha, 28, 8));
	const vencimento = dataDDMMAAAA(texto(linha, 36, 8));
	const erros = [];
	if (!/^\d+$/.test(numero) || Number(numero) === 0) erros.push('número do documento inválido');
	if (!emissao) erros.push('data de emissão inválida');
	if (!vencimento) erros.push('data de vencimento inválida');
	const tipo = texto(linha, 14, 1);
	const acao = texto(linha, 167, 1).toUpperCase();
	return {
		erros,
		documento: {
			filial_emissora: texto(linha, 4, 10),
			tipo,
			tipo_descricao: TIPOS_DOCUMENTO[tipo] || '',
			serie: texto(linha, 15, 3),
			numero: semZeros(numero),
			emissao,
			vencimento,
			valor: valor(linha, 44, 15),
			tipo_cobranca: texto(linha, 59, 3),
			valor_icms: valor(linha, 62, 15),
			valor_juros: valor(linha, 77, 15),
			data_limite: dataDDMMAAAA(texto(linha, 92, 8)),
			valor_desconto: valor(linha, 100, 15),
			agente_cobranca: texto(linha, 115, 35),
			agencia: texto(linha, 150, 4),
			agencia_dv: texto(linha, 154, 1),
			conta: texto(linha, 155, 10),
			conta_dv: texto(linha, 165, 2),
			acao: acao || 'I',
			acao_descricao: ACOES[acao || 'I'] || acao,
			conhecimentos: [],
			notas_sem_conhecimento: [],
		},
	};
}

function registro353(linha) {
	const numero = texto(linha, 19, 12);
	const emissao = dataDDMMAAAA(texto(linha, 46, 8));
	const erros = [];
	if (!/^\d+$/.test(numero) || Number(numero) === 0) erros.push('número do conhecimento inválido');
	if (!emissao) erros.push('data de emissão inválida');
	const remetente = documentoFiscal(texto(linha, 54, 14));
	const destinatario = documentoFiscal(texto(linha, 68, 14));
	const emissor = documentoFiscal(texto(linha, 82, 14));
	return {
		erros,
		conhecimento: {
			filial_emissora: texto(linha, 4, 10),
			serie: texto(linha, 14, 5),
			numero: semZeros(numero),
			valor_frete: valor(linha, 31, 15),
			emissao,
			cnpj_remetente: remetente,
			cnpj_remetente_formatado: formatarDocumento(remetente),
			cnpj_destinatario: destinatario,
			cnpj_destinatario_formatado: formatarDocumento(destinatario),
			cnpj_emissor: emissor,
			cnpj_emissor_formatado: formatarDocumento(emissor),
			notas: [],
		},
	};
}

function registro354(linha) {
	const emissor = documentoFiscal(texto(linha, 45, 14));
	return {
		serie: texto(linha, 4, 3),
		numero: semZeros(texto(linha, 7, 8)),
		emissao: dataDDMMAAAA(texto(linha, 15, 8)),
		peso: valor(linha, 23, 7),
		valor: valor(linha, 30, 15),
		cnpj_emissor: emissor,
		cnpj_emissor_formatado: formatarDocumento(emissor),
	};
}

/**
 * Lê o arquivo (Buffer ou texto; o EDI vem em latin1). Devolve
 * { cabecalho: { remetente, destinatario, data, hora, intercambio, documento }, transportadora: { cnpj, nome },
 *   documentos: [{ linha, ...documento, conhecimentos: [{ linha, ...conhecimento, notas: [...] }] }],
 *   total: { quantidade, valor } | null, erros: [{ linha, mensagem }] }.
 */
function ler(entrada) {
	const conteudo = Buffer.isBuffer(entrada) ? entrada.toString('latin1') : String(entrada || '');
	const resultado = { cabecalho: {}, transportadora: { cnpj: '', cnpj_formatado: '', nome: '' }, documentos: [], total: null, erros: [] };
	let documento = null;
	let conhecimento = null;
	const erro = (linha, mensagem) => resultado.erros.push({ linha, mensagem });

	conteudo.split(/\r?\n/).forEach((bruta, i) => {
		const linha = bruta.replace(/\r$/, '');
		const numeroLinha = i + 1;
		if (!linha.trim()) return;
		const id = linha.slice(0, 3);
		if (id === '000') {
			resultado.cabecalho = {
				remetente: texto(linha, 4, 35), destinatario: texto(linha, 39, 35),
				data: texto(linha, 74, 6), hora: texto(linha, 80, 4), intercambio: texto(linha, 84, 12),
			};
		} else if (id === '350') {
			resultado.cabecalho.documento = texto(linha, 4, 14);
		} else if (id === '351') {
			const cnpj = documentoFiscal(texto(linha, 4, 14));
			resultado.transportadora = { cnpj, cnpj_formatado: formatarDocumento(cnpj), nome: texto(linha, 18, 40) };
		} else if (id === '352') {
			const r = registro352(linha);
			conhecimento = null;
			if (r.erros.length) {
				erro(numeroLinha, `Documento de cobrança com ${r.erros.join(' e ')}: ele e os conhecimentos dele ficam de fora.`);
				documento = null;
				return;
			}
			documento = { linha: numeroLinha, ...r.documento };
			resultado.documentos.push(documento);
		} else if (id === '353') {
			if (!documento) {
				erro(numeroLinha, 'Conhecimento (353) sem um documento de cobrança (352) válido antes dele.');
				conhecimento = null;
				return;
			}
			const r = registro353(linha);
			if (r.erros.length) {
				erro(numeroLinha, `Conhecimento com ${r.erros.join(' e ')}.`);
				conhecimento = null;
				return;
			}
			conhecimento = { linha: numeroLinha, ...r.conhecimento };
			documento.conhecimentos.push(conhecimento);
		} else if (id === '354') {
			if (!documento) {
				erro(numeroLinha, 'Nota (354) sem um documento de cobrança (352) válido antes dela.');
				return;
			}
			const nota = { linha: numeroLinha, ...registro354(linha) };
			if (conhecimento) conhecimento.notas.push(nota);
			else documento.notas_sem_conhecimento.push(nota);
		} else if (id === '355') {
			resultado.total = { quantidade: Number(texto(linha, 4, 4)) || 0, valor: valor(linha, 8, 15) };
		} else {
			erro(numeroLinha, `Registro "${id}" não é do layout DOCCOB.`);
		}
	});
	return resultado;
}

module.exports = { ler, dataDDMMAAAA, documentoFiscal, formatarDocumento, digitos, cnpjValido, cpfValido, TIPOS_DOCUMENTO, ACOES };
