// Simulador do arquivo de RETORNO CNAB 240 de cobrança do Sicoob (756) para o ambiente demo e os testes (dados
// fictícios). Lê uma remessa gerada por services/financeiro/cobranca_bancaria/bancos/sicoob_cnab240.js (gerarRemessa)
// e devolve o retorno que o banco mandaria, no layout da planilha oficial (docs/manuais/bancos/sicoob/
// cnab240_cobranca.md, seção 4): header de arquivo, header de lote (operação T, layout 044), T + U por título e trailers.
//
//   const { gerar } = require('./demo/retorno_simulado/sicoob');
//   const texto = gerar({ remessa, data, ocorrencias });
//
// remessa: conteúdo da remessa (cooperativa, conta, beneficiário e títulos saem dela).
// ocorrencias: [{ nossoNumero (sem DV), ocorrencia ('02','03','06','09','28'...), motivos (['48'] ou '4851'), valorPago,
//   juros, desconto, abatimento, tarifa, data (AAAA-MM-DD da ocorrência), dataCredito, bancoRecebedor,
//   valorTitulo/vencimento/seuNumero para título que não está na remessa (boleto antigo do desktop) }].
// Sem ocorrências: '02' (entrada confirmada) para cada título de entrada da remessa.
const c = require('../../services/financeiro/cobranca_bancaria/cnab240');

const BANCO = '756';

/** Dados da remessa: conta do header e os títulos dos segmentos P (+ pagador do Q). */
function lerRemessa(remessa) {
	const ls = c.linhas(remessa);
	const h = ls.find((l) => c.tipoRegistro(l) === '0');
	if (!h || c.campo(h, 1, 3) !== BANCO) throw new Error('Retorno simulado: a remessa não é do Sicoob.');
	const titulos = new Map();
	let ultimo = null;
	for (const l of ls) {
		if (c.tipoRegistro(l) !== '3') continue;
		if (c.segmento(l) === 'P') {
			const nn = c.soDigitos(c.campo(l, 38, 47));
			ultimo = {
				movimento: c.campo(l, 16, 17), nossoNumero: Number(nn.slice(0, -1)), dv: nn.slice(-1), resto: c.campo(l, 48, 57),
				seuNumero: c.campo(l, 63, 77).trim(), vencimento: c.campoData(l, 78, 85), valorTitulo: c.campoValor(l, 86, 100),
				identificacao: c.campo(l, 196, 220).trim(), pagador: { tipo: '2', documento: '', nome: '' },
			};
			if (!titulos.has(ultimo.nossoNumero) || ultimo.movimento === '01') titulos.set(ultimo.nossoNumero, ultimo);
		} else if (c.segmento(l) === 'Q' && ultimo) {
			ultimo.pagador = { tipo: c.campo(l, 18, 18), documento: c.campo(l, 19, 33), nome: c.campo(l, 34, 73).trim() };
		}
	}
	return { header: h, titulos };
}

const hoje = (d) => (d instanceof Date ? d : new Date());
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Texto do retorno (CRLF em todas as linhas). */
function gerar({ remessa, data = new Date(), ocorrencias = [] }) {
	const { header: h, titulos } = lerRemessa(remessa);
	const d = hoje(data);
	const coop = `${c.campo(h, 53, 57)}0`; // o retorno devolve o DV da cooperativa como 0
	const conta = c.campo(h, 59, 71);
	const nsa = c.campoNum(h, 158, 163);
	const lista = ocorrencias.length ? ocorrencias
		: [...titulos.values()].filter((t) => t.movimento === '01').map((t) => ({ nossoNumero: t.nossoNumero, ocorrencia: '02' }));

	const linhas = [
		c.linha([
			[1, 3, BANCO], [4, 7, '0000'], [8, 8, '0'], [9, 17, c.alfa('', 9)], [18, 32, c.campo(h, 18, 32)], [33, 52, c.alfa('', 20)],
			[53, 58, coop], [59, 71, conta], [72, 72, '0'], [73, 102, c.campo(h, 73, 102)], [103, 132, c.alfa('SICOOB', 30)], [133, 142, c.alfa('', 10)],
			[143, 143, '2'], [144, 151, c.data8(d)], [152, 157, c.hora6(d)], [158, 163, c.num(nsa, 6)], [164, 166, '081'], [167, 171, '00000'],
			[172, 240, c.alfa('', 69)],
		], 'header de arquivo (retorno)'),
		c.linha([
			[1, 3, BANCO], [4, 7, '0001'], [8, 8, '1'], [9, 9, 'T'], [10, 11, '01'], [12, 13, '  '], [14, 16, '044'], [17, 17, ' '],
			[18, 18, c.campo(h, 18, 18)], [19, 33, c.num(c.campo(h, 19, 32), 15)], [34, 53, c.alfa('', 20)], [54, 59, coop], [60, 72, conta], [73, 73, ' '],
			[74, 103, c.campo(h, 73, 102)], [104, 183, c.alfa('', 80)], [184, 191, c.num(nsa, 8)], [192, 199, c.data8(d)], [200, 207, '00000000'],
			[208, 240, c.alfa('', 33)],
		], 'header de lote (retorno)'),
	];

	let seq = 0;
	for (const oc of lista) {
		const t = titulos.get(Number(oc.nossoNumero)) || {
			nossoNumero: Number(oc.nossoNumero), dv: String(oc.dv ?? '0'), resto: '01014     ', seuNumero: oc.seuNumero || '',
			vencimento: oc.vencimento || '', valorTitulo: Number(oc.valorTitulo) || 0, identificacao: oc.identificacao || oc.seuNumero || '',
			pagador: { tipo: '2', documento: '', nome: '' },
		};
		const cod = c.num(oc.ocorrencia || '02', 2);
		const motivos = Array.isArray(oc.motivos) ? oc.motivos.join('') : String(oc.motivos || '');
		const dataOc = oc.data || iso(d);
		seq += 1;
		linhas.push(c.linha([
			[1, 3, BANCO], [4, 7, '0001'], [8, 8, '3'], [9, 13, c.num(seq, 5)], [14, 14, 'T'], [15, 15, ' '], [16, 17, cod],
			[18, 23, coop], [24, 36, conta], [37, 37, ' '],
			[38, 57, `${c.num(`${t.nossoNumero}${t.dv}`, 10)}${String(t.resto).padEnd(10, ' ').slice(0, 10)}`],
			[58, 58, '1'], [59, 73, c.alfa(t.seuNumero, 15)], [74, 81, c.data8(t.vencimento)], [82, 96, c.valor(t.valorTitulo, 15)],
			[97, 99, c.num(oc.bancoRecebedor || 0, 3)], [100, 104, '00000'], [105, 105, ' '], [106, 130, c.alfa(t.identificacao, 25)],
			[131, 132, '09'], [133, 133, t.pagador.tipo === '1' ? '1' : '2'], [134, 148, c.num(t.pagador.documento, 15)], [149, 188, c.alfa(t.pagador.nome, 40)],
			[189, 198, '0000000000'], [199, 213, c.valor(oc.tarifa || 0, 15)], [214, 223, c.alfa(motivos, 10)], [224, 240, c.alfa('', 17)],
		], 'segmento T'));
		seq += 1;
		const pago = Number(oc.valorPago) || 0;
		const liquido = pago > 0 ? pago - (Number(oc.tarifa) || 0) : 0;
		linhas.push(c.linha([
			[1, 3, BANCO], [4, 7, '0001'], [8, 8, '3'], [9, 13, c.num(seq, 5)], [14, 14, 'U'], [15, 15, ' '], [16, 17, cod],
			[18, 32, c.valor(oc.juros || 0, 15)], [33, 47, c.valor(oc.desconto || 0, 15)], [48, 62, c.valor(oc.abatimento || 0, 15)], [63, 77, c.valor(0, 15)],
			[78, 92, c.valor(pago, 15)], [93, 107, c.valor(liquido, 15)], [108, 122, c.valor(0, 15)], [123, 137, c.valor(0, 15)],
			[138, 145, c.data8(dataOc)], [146, 153, c.data8(oc.dataCredito || '')], [154, 157, '    '], [158, 165, '00000000'], [166, 180, c.valor(0, 15)],
			[181, 210, c.alfa('', 30)], [211, 213, BANCO], [214, 233, c.num(0, 20)], [234, 240, c.alfa('', 7)],
		], 'segmento U'));
	}
	const total = lista.reduce((s, oc) => s + Math.round(((titulos.get(Number(oc.nossoNumero)) || oc).valorTitulo || 0) * 100), 0);
	linhas.push(c.linha([
		[1, 3, BANCO], [4, 7, '0001'], [8, 8, '5'], [9, 17, c.alfa('', 9)], [18, 23, c.num(seq + 2, 6)], [24, 29, c.num(lista.length, 6)],
		[30, 46, c.valor(total / 100, 17)], [47, 115, '0'.repeat(69)], [116, 240, c.alfa('', 125)],
	], 'trailer de lote (retorno)'));
	linhas.push(c.linha([
		[1, 3, BANCO], [4, 7, '9999'], [8, 8, '9'], [9, 17, c.alfa('', 9)], [18, 23, '000001'], [24, 29, c.num(linhas.length + 1, 6)],
		[30, 35, '000000'], [36, 240, c.alfa('', 205)],
	], 'trailer de arquivo (retorno)'));
	return linhas.join(c.CRLF) + c.CRLF;
}

module.exports = { gerar, lerRemessa };
