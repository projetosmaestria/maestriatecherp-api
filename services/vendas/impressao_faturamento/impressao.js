const PDFDocument = require('pdfkit');
const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const cobranca = require('../../../controllers/financeiro/cobranca');
const dadosBoleto = require('../../financeiro/cobranca/dados');
const { desenharBoleto } = require('../../financeiro/cobranca/boleto_pdf');
const { lerDanfe } = require('./danfe/leitura');
const { desenharDanfe, numerarFolhas } = require('./danfe/pdf');
const regras = require('./regras');

/*
 * Impressão dos faturamentos em um PDF só (o desktop mandava um a um para a impressora ou juntava os PDFs): o DANFE de
 * cada NF-e autorizada, a partir do XML guardado, e, se pedido, a 2ª via dos boletos dos títulos da nota logo depois
 * dela (o "Agrupar boletos na impressão" do desktop). A impressão personalizada e a DANFSe continuam no desktop.
 */

const nomeNota = (n) => `${n.serie}-${String(n.numero).padStart(9, '0')}`;

/** Boletos (2ª via) dos títulos da nota que têm boleto gerado. */
async function boletosDaNota(nota) {
	if (!nota.titulos.length) return [];
	const titulos = await cobranca.titulosPorCodigo(nota.titulos);
	const comBoleto = titulos.filter((x) => !dadosBoleto.motivoSemBoleto(x));
	if (!comBoleto.length) return [];
	const apoio = await dadosBoleto.apoio(comBoleto);
	return comBoleto.map((x) => ({ titulo: x, boleto: dadosBoleto.montarBoleto(x, apoio) }));
}

function gerarBuffer(desenhar) {
	return new Promise((resolve, reject) => {
		const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, autoFirstPage: false, info: { Title: 'Faturamentos', Producer: 'MaestriaTech' } });
		const partes = [];
		doc.on('data', (p) => partes.push(p));
		doc.on('end', () => resolve(Buffer.concat(partes)));
		doc.on('error', reject);
		desenhar(doc).then(() => doc.end()).catch((e) => { reject(e); try { doc.end(); } catch (x) { /* já encerrado */ } });
	});
}

/**
 * Monta o PDF das notas (na ordem dada). Devolve { pdf, impressas, falhas: [{ codigo, nota, motivo }], boletos }.
 * 422 quando nenhuma nota pôde ser impressa.
 */
async function gerarPdf(notas, { boletos: comBoletos = false } = {}) {
	const impressas = [];
	const falhas = [];
	const boletos = [];
	const danfes = [];
	const pdf = await gerarBuffer(async (doc) => {
		for (const nota of notas) {
			const motivo = regras.motivoSemDanfe(nota);
			if (motivo) { falhas.push({ codigo: nota.codigo, nota: nomeNota(nota), motivo }); continue; }
			let dados;
			try {
				dados = lerDanfe(nota.xml, { cancelada: nota.cancelada });
			} catch (erro) {
				falhas.push({ codigo: nota.codigo, nota: nomeNota(nota), motivo: `XML da NF-e inválido (${erro.message})` });
				continue;
			}
			danfes.push(desenharDanfe(doc, dados));
			impressas.push(nota.codigo);
			if (comBoletos) {
				for (const x of await boletosDaNota(nota)) {
					doc.addPage({ size: 'A4', margin: 0 });
					desenharBoleto(doc, x.boleto);
					boletos.push(Number(x.titulo.codigo));
				}
			}
		}
		danfes.forEach((d) => numerarFolhas(doc, d));
		if (!impressas.length) doc.addPage(); // o PDF precisa de uma página; é descartado abaixo
	});
	if (!impressas.length) {
		throw regras.erro(422, `Nenhum faturamento pôde ser impresso pelo MaestriaTech: ${falhas.slice(0, 5).map((f) => `${f.nota} (${f.motivo})`).join('; ')}${falhas.length > 5 ? '...' : ''}.`, { falhas });
	}
	return { pdf, impressas, falhas, boletos };
}

/**
 * Marca as notas e os boletos impressos (como o desktop: cad_nf.IMPRESSO e ct_receb.IMPRESSO). Devolve as notas que
 * passaram a impressas (as que já estavam não geram log).
 */
async function marcar(notas, codigosNotas, codigosBoletos) {
	const mudam = notas.filter((n) => codigosNotas.includes(n.codigo) && !n.impresso).map((n) => n.codigo);
	if (mudam.length) await b.executar(`UPDATE ${b.PRI()}.cad_nf SET IMPRESSO = 'S' WHERE CODIGO IN (:mudam)`, { mudam });
	if (codigosBoletos.length) {
		await b.executar(`UPDATE ${bancoEmpresa.banco('financeiro')}.ct_receb SET IMPRESSO = 'S' WHERE CODIGO IN (:l) AND COALESCE(IMPRESSO, 'N') <> 'S'`, { l: codigosBoletos });
	}
	return mudam;
}

module.exports = { gerarPdf, marcar, nomeNota };
