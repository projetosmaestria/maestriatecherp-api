/*
 * Cálculos puros (sem banco) do faturamento das ordens de aluguel, iguais aos do SAX desktop
 * (IMOBILIARIA/forms_consulta/u_consultaordenslocacoes.pas e data_module/u_dm_ordens_locacoes.pas).
 *
 * O desktop é Delphi 2007 de 32 bits: as contas rodam na FPU x87 com precisão estendida (64 bits de mantissa) e o
 * RoundTo(v, -2) é Round(v / 0,01) * 0,01 com arredondamento bancário (metade para o par). Para o centavo sair igual
 * nos casos de meio centavo (ex.: aluguel de valor ímpar dividido entre dois proprietários), as contas que entram no
 * RoundTo são refeitas aqui em aritmética exata (BigInt) arredondada como a FPU (`x87`). Os valores gravados no banco
 * e os do histórico (FormatFloat '###,##0.00') passam por 15 dígitos significativos e meio para cima (`dec2`), como o
 * Zeos manda o Double para o MySQL e como o FormatFloat formata.
 */

// ------------------------------------------------------------------ aritmética exata (x87)

const ZERO = { n: 0n, d: 1n };
const ehRacional = (v) => v !== null && typeof v === 'object' && typeof v.n === 'bigint';

/** Valor exato de um Double (ou repassa um racional). */
function racional(v) {
	if (ehRacional(v)) return v;
	const x = Number(v) || 0;
	if (x === 0) return ZERO;
	const dv = new DataView(new ArrayBuffer(8));
	dv.setFloat64(0, x);
	const alto = dv.getUint32(0);
	const baixo = dv.getUint32(4);
	const sinal = alto >>> 31 ? -1n : 1n;
	const expoente = (alto >>> 20) & 0x7ff;
	let mantissa = (BigInt(alto & 0xfffff) << 32n) | BigInt(baixo);
	let e;
	if (expoente === 0) e = -1074;
	else {
		mantissa |= 1n << 52n;
		e = expoente - 1075;
	}
	return e >= 0 ? { n: sinal * mantissa * (1n << BigInt(e)), d: 1n } : { n: sinal * mantissa, d: 1n << BigInt(-e) };
}

const bits = (x) => (x === 0n ? 0 : x.toString(2).length);

/** Arredonda o racional para `p` bits de mantissa (metade para o par), como a FPU. */
function arredondarBits(r, p) {
	if (r.n === 0n) return ZERO;
	const sinal = r.n < 0n ? -1n : 1n;
	const N = r.n < 0n ? -r.n : r.n;
	const D = r.d;
	let e = bits(N) - bits(D) - p;
	for (let tentativa = 0; tentativa < 4; tentativa++) {
		const num = e >= 0 ? N : N << BigInt(-e);
		const den = e >= 0 ? D << BigInt(e) : D;
		let q = num / den;
		const resto = num - q * den;
		if (q >= 1n << BigInt(p)) { e++; continue; }
		if (q < 1n << BigInt(p - 1)) { e--; continue; }
		const dobro = resto * 2n;
		if (dobro > den || (dobro === den && (q & 1n) === 1n)) q++;
		return e >= 0 ? { n: sinal * q * (1n << BigInt(e)), d: 1n } : { n: sinal * q, d: 1n << BigInt(-e) };
	}
	throw new Error('arredondarBits: não convergiu');
}

const estendido = (r) => arredondarBits(r, 64);
/** Racional para Double (número do JavaScript). */
const paraDouble = (r) => {
	const x = arredondarBits(racional(r), 53);
	return Number(x.n) / Number(x.d);
};

/** Operações com o resultado na precisão estendida da FPU (aceitam números ou racionais). */
const x87 = {
	soma: (a, b) => { const x = racional(a); const y = racional(b); return estendido({ n: x.n * y.d + y.n * x.d, d: x.d * y.d }); },
	sub: (a, b) => { const x = racional(a); const y = racional(b); return estendido({ n: x.n * y.d - y.n * x.d, d: x.d * y.d }); },
	mul: (a, b) => { const x = racional(a); const y = racional(b); return estendido({ n: x.n * y.n, d: x.d * y.d }); },
	div: (a, b) => {
		const x = racional(a);
		const y = racional(b);
		if (y.n === 0n) throw new Error('Divisão por zero');
		const sinal = y.n < 0n ? -1n : 1n;
		return estendido({ n: sinal * x.n * y.d, d: sinal * y.n * x.d });
	},
};

/** Inteiro mais próximo, metade para o par (Round do Delphi). */
function inteiroBancario(r) {
	const sinal = r.n < 0n ? -1n : 1n;
	const N = r.n < 0n ? -r.n : r.n;
	let q = N / r.d;
	const dobro = (N - q * r.d) * 2n;
	if (dobro > r.d || (dobro === r.d && (q & 1n) === 1n)) q++;
	return sinal * q;
}

const CENTESIMO = 0.01;
/**
 * RoundTo(valor, -2) do Delphi 2007: o argumento vira Double (passagem do parâmetro), é dividido por 0,01 (Double) na
 * precisão estendida, arredondado para o inteiro par mais próximo e multiplicado de volta por 0,01.
 */
function roundTo2(valor) {
	const v = racional(paraDouble(valor));
	const q = x87.div(v, CENTESIMO);
	const i = inteiroBancario(q);
	return paraDouble(x87.mul({ n: i, d: 1n }, CENTESIMO));
}

/** Rateio pela quota: RoundTo((valor * quota) / 100, -2). */
const ratear = (valor, quota) => roundTo2(x87.div(x87.mul(valor, quota), 100));
/** Taxa pela quota e percentual: RoundTo((valor * quota * percentual) / 10000, -2). */
const ratearTaxa = (valor, quota, percentual) => roundTo2(x87.div(x87.mul(x87.mul(valor, quota), percentual), 10000));

// ------------------------------------------------------------------ valores gravados e formatados

/**
 * Centavos (BigInt, com sinal) do valor arredondado meio para cima depois de `digitos` dígitos significativos: 15 é como o
 * Zeos manda o Double para o MySQL (o banco arredonda o texto); 18 é o FormatFloat do Delphi 2007 (Extended). Ex.: 4080,345
 * (Double 4080,34499999999979991) grava 4080.35 e sai 4.080,34 no histórico, como no desktop.
 */
function centavosDe(v, digitos = 15) {
	const x = Number(v) || 0;
	if (x === 0 || !Number.isFinite(x)) return 0n;
	const sinal = x < 0 ? -1n : 1n;
	const texto = Math.abs(x).toPrecision(digitos);
	let inteiro;
	let fracao;
	if (/e/i.test(texto)) {
		// Fora da faixa usual (menor que 1e-6): fica zero; maior que 1e21 não ocorre em valores de aluguel
		const fixo = Math.abs(x).toFixed(20);
		[inteiro, fracao = ''] = fixo.split('.');
	} else {
		[inteiro, fracao = ''] = texto.split('.');
	}
	const milesimos = BigInt(inteiro + (fracao + '000').slice(0, 3));
	let centavos = milesimos / 10n;
	if (milesimos % 10n >= 5n) centavos++;
	return sinal * centavos;
}

/** Valor com 2 casas como fica gravado no banco (texto, para o MySQL não reinterpretar). */
function dec2s(v) {
	const c = centavosDe(v);
	const a = c < 0n ? -c : c;
	return `${c < 0n ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}
const dec2 = (v) => Number(dec2s(v));

/** FormatFloat('###,##0.00', v) com separadores do Brasil (1.234,56): 18 dígitos significativos, meio para cima. */
function fmt(v) {
	const c = centavosDe(v, 18);
	const a = c < 0n ? -c : c;
	const inteiro = String(a / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
	return `${c < 0n ? '-' : ''}${inteiro},${String(a % 100n).padStart(2, '0')}`;
}

/** FormatFloat('#000', n) / ('#00', n) / ('00', n): mínimo de dígitos com zeros à esquerda. */
const pad = (n, digitos) => {
	const v = Math.trunc(Number(n) || 0);
	return `${v < 0 ? '-' : ''}${String(Math.abs(v)).padStart(digitos, '0')}`;
};

// ------------------------------------------------------------------ textos e documentos

const ACENTOS = [['Á', 'A'], ['á', 'a'], ['Â', 'A'], ['â', 'a'], ['Ã', 'A'], ['ã', 'a'], ['À', 'A'], ['à', 'a'], ['Ç', 'C'], ['ç', 'c'],
	['É', 'E'], ['é', 'e'], ['Ê', 'E'], ['ê', 'e'], ['È', 'E'], ['è', 'e'], ['Í', 'I'], ['í', 'i'], ['Î', 'I'], ['î', 'i'], ['Ì', 'I'], ['ì', 'i'],
	['Ó', 'O'], ['ó', 'o'], ['Ô', 'O'], ['ô', 'o'], ['Õ', 'O'], ['õ', 'o'], ['Ò', 'O'], ['ò', 'o'], ['Ú', 'U'], ['ú', 'u'], ['Û', 'U'], ['û', 'u'],
	['Ù', 'U'], ['ù', 'u'], ['Ü', 'U'], ['ü', 'u'], ['º', 'o.'], ['ª', 'a.'], ['°', '.'], ['&', 'E'], ['\x1F', '']];
/** Acentos() de Funcoes.pas: tira os acentos (e troca º, ª, °, &). */
function acentos(texto) {
	let t = String(texto ?? '');
	for (const [de, para] of ACENTOS) t = t.split(de).join(para);
	return t;
}

/** Parte do imóvel no documento: Trim(Acentos(StringReplace(LeftStr(nome, 8), ' ', ''))). */
const imovelDocumento = (nome) => acentos(String(nome ?? '').slice(0, 8).split(' ').join('')).trim();

/** Documento do título da parcela (aluguel ou 13º): IMOVEL/PROP/LOCACAO/PARCELA-ULTIMA. */
const documentoParcela = (imovel, proprietario, locacao, parcela, ultima) =>
	`${imovelDocumento(imovel)}/${pad(proprietario, 3)}/${pad(locacao, 3)}/${pad(parcela, 2)}-${pad(ultima, 2)}`;

/** Documento do título de extra/faturamento de loja: EX|FT + IMOVEL/PROP/LOCACAO/MMAAAA. */
const documentoExtra = (tipo, imovel, proprietario, locacao, mes, ano) =>
	`${tipo}${imovelDocumento(imovel)}/${pad(proprietario, 3)}/${pad(locacao, 3)}/${pad(mes, 2)}${pad(ano, 4)}`;

/** Documento do título agrupado sem repasse (extras/fatur. loja de vários lançamentos): EX|FT + IMOVEL/LOCACAO/MMAAAA*. */
const documentoSemRepasse = (tipo, imovel, locacao, mes, ano) =>
	`${tipo}${imovelDocumento(imovel)}/${pad(locacao, 3)}/${pad(mes, 2)}${pad(ano, 4)}*`;

/** FormatDateTime('mm/yyyy', data): data vazia do Delphi (0) sai 12/1899. */
function mesAno(data) {
	const t = String(data ?? '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || t.startsWith('0000')) return '12/1899';
	return `${t.slice(5, 7)}/${t.slice(0, 4)}`;
}

/** Competência do faturamento: mês anterior ao da data de referência da ordem (Funcionalidade #1491). */
function competenciaAnterior(dataRefer) {
	const t = String(dataRefer ?? '').slice(0, 10);
	let ano = Number(t.slice(0, 4)) || 0;
	let mes = (Number(t.slice(5, 7)) || 0) - 1;
	if (mes === 0) {
		mes = 12;
		ano -= 1;
	}
	return { ano, mes };
}

/** Início do histórico do aluguel/13º: IMOVEIS REF: MM/AAAA PROP: nome cnpj LOC: nome cpf. */
const cabecalhoHistorico = ({ imoveis, referencia, proprietario, cnpj, locatario }) =>
	`${imoveis} REF: ${referencia} PROP: ${proprietario ?? ''} ${cnpj ?? ''} LOC: ${locatario} `;

// ------------------------------------------------------------------ imposto de renda (CalculoImposto2026)

/**
 * CalculoImposto2026 do data module: desconto simplificado e redutor da tabela de redução (tabela_reducao) e alíquota
 * da tabela do IR (tabela_irpf) vigentes no mês da referência da ordem.
 *   tabelas = { reducao: null | { valor, indice, faixas: [{ final, deducao }] (ordem da FAIXA) },
 *               irpf: null | { id, faixas: [{ faixa, inicial, final, aliquota, deducao }] (ordem da FAIXA) } }
 * Devolve { valor, aliquota, faixa, tabela } (valor sem arredondar, como o desktop).
 */
function calcularImposto2026(base, tabelas = {}) {
	const valorBase = Number(base) || 0;
	let descontoMenor = 0;
	let descontoMaior = 0;
	let limite = 0;
	let limiteMaximo = 0;
	let valorReducao = 0;
	let indice = 0;
	const reducao = tabelas.reducao;
	if (reducao) {
		valorReducao = Number(reducao.valor) || 0;
		indice = Number(reducao.indice) || 0;
		const faixas = reducao.faixas || [];
		if (faixas.length) {
			descontoMenor = Number(faixas[0].deducao) || 0;
			limite = Number(faixas[0].final) || 0;
			const ultima = faixas[faixas.length - 1];
			limiteMaximo = Number(ultima.final) || 0;
			descontoMaior = Number(ultima.deducao) || 0;
		}
	}
	const redutor = valorBase >= limiteMaximo ? 0 : valorReducao - (valorBase * indice);
	const baseCalculo = valorBase <= limite ? valorBase - descontoMenor : valorBase - descontoMaior;

	let faixa = 0;
	let valor = 0;
	let aliquota = 0;
	const irpf = tabelas.irpf;
	if (irpf && Number(irpf.id) > 0) {
		for (const f of irpf.faixas || []) {
			if (baseCalculo <= (Number(f.final) || 0)) {
				faixa = Number(f.faixa) || 0;
				if (faixa === 1) break;
				if (baseCalculo >= (Number(f.inicial) || 0)) {
					valor = (baseCalculo * (Number(f.aliquota) || 0)) / 100;
					const deducao = Number(f.deducao) || 0;
					valor = valor > deducao ? valor - deducao : 0;
					if (valor > redutor) {
						valor -= redutor;
						aliquota = Number(f.aliquota) || 0;
					} else {
						// Isento pelo redutor: encerra para não assumir a faixa seguinte
						valor = 0;
						faixa = 0;
					}
					break;
				}
			}
		}
	}
	return { valor, aliquota, faixa, tabela: irpf ? Number(irpf.id) || 0 : 0 };
}

/**
 * CalculoImposto do data module (regra usada pelo desktop até a do IR 2026, de 06/02/2026): só a tabela do IR, sem
 * desconto simplificado nem redutor. Não é usada no faturamento; serve à conferência das ordens faturadas antes.
 */
function calcularImpostoAnterior(base, irpf) {
	const valorBase = Number(base) || 0;
	let faixa = 0;
	let valor = 0;
	let aliquota = 0;
	if (irpf && Number(irpf.id) > 0) {
		for (const f of irpf.faixas || []) {
			if (valorBase <= (Number(f.final) || 0)) {
				faixa = Number(f.faixa) || 0;
				if (faixa === 1) break;
				if (valorBase >= (Number(f.inicial) || 0)) {
					valor = (valorBase * (Number(f.aliquota) || 0)) / 100;
					if (valor > (Number(f.deducao) || 0)) {
						valor -= Number(f.deducao) || 0;
						aliquota = Number(f.aliquota) || 0;
						break;
					}
					valor = 0;
					faixa = 0;
				}
			}
		}
	}
	return { valor, aliquota, faixa, tabela: irpf ? Number(irpf.id) || 0 : 0 };
}

module.exports = {
	calcularImpostoAnterior,
	racional, arredondarBits, paraDouble, x87, roundTo2, ratear, ratearTaxa, centavosDe, dec2, dec2s, fmt, pad,
	acentos, imovelDocumento, documentoParcela, documentoExtra, documentoSemRepasse, mesAno, competenciaAnterior,
	cabecalhoHistorico, calcularImposto2026,
};
