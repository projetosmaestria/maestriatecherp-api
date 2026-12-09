/*
 * Leitor do arquivo CONEMB 3.1 (Conhecimento de Embarque, EDI PROCEDA): mesmo layout lido pelo desktop
 * (objetos/uArquivoConemb.pas). Posições do layout contadas a partir de 1, como no manual (Copy do Delphi).
 *
 *   000 cabeçalho do intercâmbio · 320 cabeçalho do documento · 321 transportadora (CNPJ e razão social)
 *   322 conhecimento (até 40 notas de 11 posições a partir da 233) · 329 complemento do conhecimento anterior
 *   (meio de transporte, despesas extras, ISS, modelo e chave de acesso do CT-e)
 *
 * Diferente do desktop: os registros são reconhecidos pelo identificador em qualquer linha (o desktop lia 000, 320 e 321
 * nas três primeiras linhas e quebrava com linha em branco), linha inválida vira erro da linha em vez de parar o arquivo,
 * e a nota com série em branco entra quando tem número (o desktop pulava).
 */

const TAMANHO_NOTA = 11;
const MAX_NOTAS = 40;
const INICIO_NOTAS = 233;

const CONDICOES_FRETE = { C: 'CIF', F: 'FOB' };
const TIPOS_CONHECIMENTO = {
	N: 'NORMAL', C: 'COMPLEMENTAR', D: 'CONHECIMENTO DE DEVOLUÇÃO', E: 'NORMAL DE ENTRADA', O: 'NORMAL DE RETORNO',
	R: 'CONHECIMENTO DE REENTREGA', S: 'NORMAL DE SAÍDA', T: 'NORMAL DE TRANSFERÊNCIA INTERNA', W: 'COMPLEMENTAR DE RETORNO',
	X: 'COMPLEMENTAR DE ENTRADA', Y: 'COMPLEMENTAR DE SAÍDA', Z: 'COMPLEMENTAR DE TRANSF. INTERNA',
};

/** Trecho da linha pela posição do layout (1 = primeira coluna). */
const campo = (linha, posicao, tamanho) => linha.substr(posicao - 1, tamanho);
const texto = (linha, posicao, tamanho) => campo(linha, posicao, tamanho).trim();
const digitos = (v) => String(v || '').replace(/\D/g, '');
/** Número com 2 casas implícitas ("0000001234" = 12,34); vazio ou inválido = 0, como o StrToFloatDef do desktop. */
const valor = (linha, posicao, tamanho) => {
	const t = texto(linha, posicao, tamanho);
	return /^\d+$/.test(t) ? Number(t) / 100 : 0;
};

/** DDMMAAAA → AAAA-MM-DD (null se a data não existe). */
function dataDDMMAAAA(t) {
	if (!/^\d{8}$/.test(t)) return null;
	const iso = `${t.slice(4, 8)}-${t.slice(2, 4)}-${t.slice(0, 2)}`;
	const d = new Date(`${iso}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

function cnpjCpfFormatado(v) {
	const d = digitos(v);
	if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
	if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
	return d;
}

/** Notas do conhecimento: até 40 blocos de série (3) + número (8). Bloco sem número é ignorado. */
function notas(linha) {
	const lista = [];
	for (let i = 0; i < MAX_NOTAS; i++) {
		const inicio = INICIO_NOTAS + i * TAMANHO_NOTA;
		const serie = texto(linha, inicio, 3);
		const numero = texto(linha, inicio + 3, 8);
		if (!/^\d+$/.test(numero) || Number(numero) === 0) continue;
		lista.push({ serie, numero: String(Number(numero)) });
	}
	return lista;
}

function registro322(linha) {
	const emissao = dataDDMMAAAA(texto(linha, 31, 8));
	const numero = texto(linha, 19, 12);
	const erros = [];
	if (!/^\d+$/.test(numero) || Number(numero) === 0) erros.push('número do conhecimento inválido');
	if (!emissao) erros.push('data de emissão inválida');
	const condicao = texto(linha, 39, 1).toUpperCase();
	const tipo = texto(linha, 674, 1).toUpperCase();
	const cnpjEmissor = digitos(texto(linha, 205, 14));
	const cnpjEmbarcador = digitos(texto(linha, 219, 14));
	return {
		erros,
		conhecimento: {
			filial_emissora: texto(linha, 4, 10),
			serie: texto(linha, 14, 5),
			numero: /^\d+$/.test(numero) ? String(Number(numero)) : numero,
			emissao,
			condicao_frete: CONDICOES_FRETE[condicao] || 'FOB',
			peso: valor(linha, 40, 7),
			valor_frete: valor(linha, 47, 15),
			base_icms: valor(linha, 62, 15),
			aliquota_icms: valor(linha, 77, 4),
			valor_icms: valor(linha, 81, 15),
			frete_peso: valor(linha, 96, 15),
			frete_valor: valor(linha, 111, 15),
			sec_cat: valor(linha, 126, 15),
			itr: valor(linha, 141, 15),
			despacho: valor(linha, 156, 15),
			pedagio: valor(linha, 171, 15),
			ademe: valor(linha, 186, 15),
			substituicao_tributaria: texto(linha, 201, 1) === '1' ? 'SIM' : 'NÃO',
			cnpj_emissor: cnpjEmissor,
			cnpj_emissor_formatado: cnpjCpfFormatado(cnpjEmissor),
			cnpj_embarcador: cnpjEmbarcador,
			cnpj_embarcador_formatado: cnpjCpfFormatado(cnpjEmbarcador),
			notas: notas(linha),
			acao: texto(linha, 673, 1),
			tipo,
			tipo_descricao: TIPOS_CONHECIMENTO[tipo] || '',
			cfop: texto(linha, 675, 4),
			modelo: texto(linha, 679, 2),
			// Complemento (329): preenchido quando a linha seguinte é o 329
			meio_transporte: '',
			despesas_extras: 0,
			valor_iss: 0,
			modelo_cte: '',
			chave_cte: '',
		},
	};
}

function complemento329(linha) {
	return {
		meio_transporte: texto(linha, 4, 5),
		despesas_extras: valor(linha, 9, 15),
		valor_iss: valor(linha, 24, 15),
		modelo_cte: texto(linha, 135, 2),
		chave_cte: digitos(texto(linha, 137, 44)),
	};
}

/**
 * Lê o arquivo (Buffer ou texto; o EDI vem em latin1). Devolve
 * { cabecalho: { remetente, destinatario, data, intercambio, documento }, transportadora: { cnpj, nome },
 *   conhecimentos: [{ linha, ...conhecimento }], erros: [{ linha, mensagem }] }.
 */
function ler(entrada) {
	const conteudo = Buffer.isBuffer(entrada) ? entrada.toString('latin1') : String(entrada || '');
	const linhas = conteudo.split(/\r?\n/);
	const resultado = { cabecalho: {}, transportadora: { cnpj: '', nome: '' }, conhecimentos: [], erros: [] };
	let ultimo = null;
	linhas.forEach((bruta, i) => {
		const linha = bruta.replace(/\r$/, '');
		const numeroLinha = i + 1;
		if (!linha.trim()) return;
		const id = linha.slice(0, 3);
		if (id === '000') {
			resultado.cabecalho = {
				remetente: texto(linha, 4, 35), destinatario: texto(linha, 39, 35),
				data: texto(linha, 74, 6), hora: texto(linha, 80, 4), intercambio: texto(linha, 84, 12),
			};
		} else if (id === '320') {
			resultado.cabecalho.documento = texto(linha, 4, 14);
		} else if (id === '321') {
			const cnpj = digitos(texto(linha, 4, 14));
			resultado.transportadora = { cnpj, cnpj_formatado: cnpjCpfFormatado(cnpj), nome: texto(linha, 18, 40) };
		} else if (id === '322') {
			const { erros, conhecimento } = registro322(linha);
			if (erros.length) {
				resultado.erros.push({ linha: numeroLinha, mensagem: `Conhecimento com ${erros.join(' e ')}.` });
				ultimo = null;
				return;
			}
			ultimo = { linha: numeroLinha, ...conhecimento };
			resultado.conhecimentos.push(ultimo);
		} else if (id === '329') {
			if (!ultimo) {
				resultado.erros.push({ linha: numeroLinha, mensagem: 'Complemento (329) sem o conhecimento (322) antes dele.' });
				return;
			}
			Object.assign(ultimo, complemento329(linha));
		} else if (id !== '323' && id !== '324') {
			// 323/324 (totais/trailer) não têm dado usado pelo desktop
			resultado.erros.push({ linha: numeroLinha, mensagem: `Registro "${id}" não é do layout CONEMB 3.1.` });
		}
	});
	return resultado;
}

module.exports = { ler, notas, dataDDMMAAAA, cnpjCpfFormatado, TIPOS_CONHECIMENTO, CONDICOES_FRETE, digitos };
