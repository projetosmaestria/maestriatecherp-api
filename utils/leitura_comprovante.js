const sharp = require('sharp');
const path = require('path');
const os = require('os');
const { QueryTypes } = require('sequelize');
const db = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');

/*
 * Leitura de comprovantes (cupom NFC-e, DANFE de NF-e, recibo impresso) na própria API, sem serviço externo
 * (docs/retrabalhos/despesas.md, decisão 6): sugere fornecedor, documento, data e valor para quem lança a despesa
 * conferir antes de gravar. Nada é gravado aqui.
 *
 *   1. código de barras / QR code (zxing): a chave de 44 dígitos da NF-e/NFC-e dá CNPJ do emitente, modelo, série,
 *      número e ano/mês com certeza (dígito verificador conferido);
 *   2. texto (tesseract.js, português, dados do idioma no pacote @tesseract.js-data/por, sem download): CNPJ/CPF com
 *      dígito conferido, valor total, data, número do documento e o nome do emitente;
 *   3. fornecedor: busca em publico.cad_forn pelo CNPJ/CPF lido.
 *
 * Só imagens (JPG, PNG, WEBP, HEIC, GIF). PDF não é lido (devolve lido: false e o motivo): o responsável digita.
 * Cada campo da sugestão vem com a confiança: "certo" (da chave conferida) ou "provavel" (do texto).
 */

const TIPOS_IMAGEM = /^image\/(jpe?g|png|webp|heic|heif|gif)$/i;
const LARGURA_OCR = 1800;
const TEMPO_MAXIMO_OCR = 45000;
const somenteDigitos = (v) => String(v || '').replace(/\D/g, '');

// ---------------------------------------------------------------- documentos

function cnpjValido(c) {
	c = somenteDigitos(c);
	if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
	const dv = (base) => {
		let soma = 0; let peso = base.length - 7;
		for (const d of base) { soma += Number(d) * peso; peso = peso === 2 ? 9 : peso - 1; }
		const r = soma % 11;
		return r < 2 ? 0 : 11 - r;
	};
	return dv(c.slice(0, 12)) === Number(c[12]) && dv(c.slice(0, 13)) === Number(c[13]);
}

function cpfValido(c) {
	c = somenteDigitos(c);
	if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
	const dv = (n) => {
		let soma = 0;
		for (let i = 0; i < n; i++) soma += Number(c[i]) * (n + 1 - i);
		const r = (soma * 10) % 11;
		return r === 10 ? 0 : r;
	};
	return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

/** Chave de acesso NF-e/NFC-e (44 dígitos) com o dígito verificador (módulo 11) conferido. */
function chaveValida(chave) {
	const c = somenteDigitos(chave);
	if (c.length !== 44) return false;
	let soma = 0; let peso = 2;
	for (let i = 42; i >= 0; i--) { soma += Number(c[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	const r = soma % 11;
	return (r < 2 ? 0 : 11 - r) === Number(c[43]);
}

/** Dados que a chave traz: { chave, uf, ano_mes, cnpj, modelo, serie, numero }. */
function dadosDaChave(chave) {
	const c = somenteDigitos(chave);
	return {
		chave: c, uf: c.slice(0, 2), ano_mes: `20${c.slice(2, 4)}-${c.slice(4, 6)}`, cnpj: c.slice(6, 20),
		modelo: c.slice(20, 22), serie: String(Number(c.slice(22, 25))), numero: String(Number(c.slice(25, 34))),
	};
}

const formatarCnpj = (c) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
const formatarCpf = (c) => c.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');

// ---------------------------------------------------------------- texto

/** Valores em reais do texto (1.234,56 / 1234,56 / R$ 12,00). */
function valoresDoTexto(linha) {
	const achados = [];
	const re = /(?:R\$\s*)?(\d{1,3}(?:[.\s]\d{3})+|\d+)\s?[,]\s?(\d{2})(?!\d)/g;
	let m;
	while ((m = re.exec(linha))) achados.push(Number(`${m[1].replace(/[.\s]/g, '')}.${m[2]}`));
	return achados.filter((v) => v > 0 && v < 10000000);
}

function valorTotal(linhas) {
	// Prioridade: linhas de total/valor pago; senão o maior valor do comprovante
	const chaves = [/valor\s*(a\s*)?pag(ar|o)/i, /valor\s*total/i, /total\s*(geral|a\s*pagar|r\$|da\s*nota|do\s*cupom)?/i, /vl\.?\s*total/i, /importancia|import[aâ]ncia/i];
	for (const re of chaves) {
		for (let i = 0; i < linhas.length; i++) {
			if (!re.test(linhas[i]) || /sub\s*-?\s*total|tributos|troco|desconto|aproximad/i.test(linhas[i])) continue;
			const v = valoresDoTexto(linhas[i]);
			if (v.length) return v[v.length - 1];
			const prox = linhas[i + 1] ? valoresDoTexto(linhas[i + 1]) : [];
			if (prox.length) return prox[prox.length - 1];
		}
	}
	const todos = linhas.flatMap(valoresDoTexto);
	return todos.length ? Math.max(...todos) : null;
}

function dataDoTexto(texto, hoje = new Date()) {
	const re = /(\d{2})[/.-](\d{2})[/.-](\d{4}|\d{2})(?!\d)/g;
	const limite = new Date(hoje.getTime() + 86400000);
	const inicio = new Date(hoje.getFullYear() - 2, hoje.getMonth(), hoje.getDate());
	const datas = [];
	let m;
	while ((m = re.exec(texto))) {
		const [d, mes] = [Number(m[1]), Number(m[2])];
		const ano = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
		if (mes < 1 || mes > 12 || d < 1 || d > 31) continue;
		const dt = new Date(ano, mes - 1, d);
		if (dt.getMonth() !== mes - 1 || dt > limite || dt < inicio) continue;
		datas.push(`${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
	}
	return datas.length ? datas[0] : null;
}

function documentosDoTexto(texto) {
	const cnpjs = []; const cpfs = [];
	for (const m of texto.matchAll(/\d{2}[.\s]?\d{3}[.\s]?\d{3}\s?[/|\\]?\s?\d{4}\s?[-–]?\s?\d{2}/g)) {
		const c = somenteDigitos(m[0]);
		if (cnpjValido(c) && !cnpjs.includes(c)) cnpjs.push(c);
	}
	for (const m of texto.matchAll(/\d{3}\.?\d{3}\.?\d{3}\s?[-–]?\s?\d{2}(?!\d)/g)) {
		const c = somenteDigitos(m[0]);
		if (c.length === 11 && cpfValido(c) && !cpfs.includes(c)) cpfs.push(c);
	}
	return { cnpjs, cpfs };
}

function numeroDocumento(linhas) {
	const re = /(?:n[ºo°.]?\s*(?:do\s*)?(?:cupom|documento|recibo|nota|nfc-?e|nf-?e)?|cupom|extrato|coo|recibo\s*n|nfc-?e\s*n|nota\s*fiscal)\s*[:nº°.#-]*\s*(\d{3,12})/i;
	for (const l of linhas) {
		const m = l.match(re);
		if (m) return String(Number(m[1]));
	}
	return null;
}

/** Nome do emitente: a primeira linha "de nome" do topo do comprovante (antes do CNPJ). */
function nomeEmitente(linhas, cnpj) {
	const idx = cnpj ? linhas.findIndex((l) => somenteDigitos(l).includes(cnpj)) : -1;
	// "Transportes Rápido Ltda  CNPJ 00.000.000/0000-00": o nome na mesma linha, antes do CNPJ
	if (idx >= 0) {
		const antes = linhas[idx].split(/c\s*n\s*p\s*j|\d{2}[.\s]?\d{3}[.\s]?\d{3}/i)[0].replace(/[^\wÀ-ú.&\s-]/g, '').trim();
		if (antes.replace(/[^A-Za-zÀ-ú]/g, '').length >= 4) return antes.replace(/\s{2,}/g, ' ').slice(0, 100);
	}
	const topo = linhas.slice(0, idx > 0 ? idx : 5);
	const ignorar = /^recibo$|documento auxiliar|danfe|nfc-?e|cupom|consumidor|extrato|sat|cnpj|cpf|ie[:\s]|inscri|endere|rua |av\.|avenida|fone|tel/i;
	const candidata = topo.find((l) => l.replace(/[^A-Za-zÀ-ú]/g, '').length >= 4 && !ignorar.test(l));
	return candidata ? candidata.replace(/\s{2,}/g, ' ').trim().slice(0, 100) : null;
}

/** Interpreta o texto lido (exportado para os testes): { cnpjs, cpfs, valor, data, documento, chave, nome }. */
function interpretarTexto(texto, hoje) {
	const linhas = String(texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	const { cnpjs, cpfs } = documentosDoTexto(texto);
	let chave = null;
	for (const m of String(texto).matchAll(/(?:\d[\s.]?){44}/g)) {
		const c = somenteDigitos(m[0]).slice(0, 44);
		if (chaveValida(c)) { chave = c; break; }
	}
	return { cnpjs, cpfs, valor: valorTotal(linhas), data: dataDoTexto(texto, hoje), documento: numeroDocumento(linhas), chave, nome: nomeEmitente(linhas, cnpjs[0]) };
}

// ---------------------------------------------------------------- imagem

async function prepararImagem(buffer) {
	const base = sharp(buffer, { failOn: 'none' }).rotate();
	const meta = await base.metadata();
	const largura = Math.min(LARGURA_OCR, Math.max(meta.width || LARGURA_OCR, 1000));
	const tratada = base.resize({ width: largura, withoutEnlargement: false }).grayscale().normalize();
	const png = await tratada.clone().sharpen().png().toBuffer();
	const { data, info } = await tratada.clone().raw().toBuffer({ resolveWithObject: true });
	return { png, cinza: data, largura: info.width, altura: info.height };
}

/** Códigos de barras e QR codes da imagem (zxing): lista de textos. */
function lerCodigos({ cinza, largura, altura }) {
	const zx = require('@zxing/library');
	const textos = [];
	const dicas = new Map([[zx.DecodeHintType.TRY_HARDER, true]]);
	// Leitores separados (o MultiFormatReader escreve no console a cada formato não achado)
	const leitores = [new zx.QRCodeReader(), new zx.Code128Reader(), new zx.ITFReader()];
	// Imagem inteira, depois metades (o QR da NFC-e fica embaixo; o código da DANFE, em cima)
	const recortes = [[0, altura], [0, Math.floor(altura / 2)], [Math.floor(altura / 2), altura]];
	for (const [y0, y1] of recortes) {
		const h = y1 - y0;
		if (h < 50) continue;
		const lum = new Uint8ClampedArray(cinza.buffer, cinza.byteOffset + y0 * largura, h * largura);
		const imagem = new zx.BinaryBitmap(new zx.HybridBinarizer(new zx.RGBLuminanceSource(lum, largura, h)));
		for (const leitor of leitores) {
			try {
				const r = leitor.decode(imagem, dicas);
				if (r && r.getText() && !textos.includes(r.getText())) textos.push(r.getText());
			} catch (_) { /* nada encontrado neste recorte */ }
		}
		if (textos.length) break;
	}
	return textos;
}

let trabalhador = null;
let trabalhadorPronto = null;
async function ocr(png) {
	if (!trabalhadorPronto) {
		const { createWorker } = require('tesseract.js');
		const dadosPor = require('@tesseract.js-data/por');
		trabalhadorPronto = createWorker('por', 1, {
			langPath: dadosPor.langPath, gzip: dadosPor.gzip, cachePath: path.join(os.tmpdir(), 'saxweb-tesseract'), cacheMethod: 'none',
		}).then((w) => { trabalhador = w; return w; }).catch((e) => { trabalhadorPronto = null; throw e; });
	}
	const w = await trabalhadorPronto;
	let tempo;
	const limite = new Promise((_, rej) => { tempo = setTimeout(() => rej(new Error('tempo esgotado na leitura do texto')), TEMPO_MAXIMO_OCR); });
	try {
		const { data } = await Promise.race([w.recognize(png), limite]);
		return data.text || '';
	} finally { clearTimeout(tempo); }
}

/** Encerra o trabalhador do OCR (testes e desligamento). */
async function encerrar() {
	if (trabalhador) await trabalhador.terminate();
	trabalhador = null; trabalhadorPronto = null;
}

// ---------------------------------------------------------------- fornecedor

async function fornecedorPorDocumento(doc) {
	if (!doc) return null;
	const formatado = doc.length === 14 ? formatarCnpj(doc) : formatarCpf(doc);
	const [f] = await db.query(`SELECT CODIGO codigo, RAZAO_SOCIAL razao, NOME_FANTASIA fantasia, ATIVO ativo FROM ${bancoEmpresa.prefixo()}_publico.cad_forn
		WHERE CNPJ IN (:formatado, :doc) ORDER BY (ATIVO = 'S') DESC, CODIGO LIMIT 1`, { type: QueryTypes.SELECT, replacements: { formatado, doc } });
	return f ? { codigo: Number(f.codigo), nome: (f.fantasia || f.razao || '').trim(), razao_social: (f.razao || '').trim(), ativo: f.ativo !== 'N' } : null;
}

async function cnpjsDaEmpresa() {
	const linhas = await db.query(`SELECT CNPJ cnpj FROM ${bancoEmpresa.prefixo()}_principal.empresas`, { type: QueryTypes.SELECT });
	return new Set(linhas.map((l) => somenteDigitos(l.cnpj)).filter(Boolean));
}

// ---------------------------------------------------------------- leitura

/**
 * Lê o comprovante. Devolve { lido, motivo?, sugestao: { fornecedor, fornecedor_nome, documento_emitente, nome_emitente,
 * documento, data, valor, chave, modelo }, confianca: { campo: 'certo'|'provavel' }, codigos, texto, avisos }.
 */
async function ler(buffer, mime, { hoje = new Date() } = {}) {
	if (!buffer || !buffer.length) return { lido: false, motivo: 'Arquivo vazio.' };
	if (!TIPOS_IMAGEM.test(String(mime || ''))) {
		return { lido: false, motivo: 'A leitura automática funciona com fotos do comprovante (JPG, PNG, WEBP ou HEIC). Para PDF, preencha os campos.' };
	}
	const avisos = [];
	let img;
	try { img = await prepararImagem(buffer); } catch (e) { return { lido: false, motivo: 'Não foi possível abrir a imagem do comprovante.' }; }

	let codigos = [];
	try { codigos = lerCodigos(img); } catch (_) { codigos = []; }
	let texto = '';
	try { texto = await ocr(img.png); } catch (e) { avisos.push(`Texto não lido (${e.message}).`); }

	const lido = interpretarTexto(texto, hoje);
	// Chave: do código de barras / QR (parâmetro p= da NFC-e começa pela chave), senão do texto
	let chave = null;
	for (const c of codigos) {
		const p = (c.match(/[?&]p=(\d{44})/) || [])[1] || (c.match(/(\d{44})/) || [])[1];
		if (p && chaveValida(p)) { chave = p; break; }
	}
	chave = chave || lido.chave;

	const sugestao = {}; const confianca = {};
	const proprios = await cnpjsDaEmpresa().catch(() => new Set());
	if (chave) {
		const k = dadosDaChave(chave);
		Object.assign(sugestao, { chave, modelo: k.modelo === '65' ? 'NFC-e' : k.modelo === '55' ? 'NF-e' : k.modelo, documento_emitente: k.cnpj, documento: k.numero });
		Object.assign(confianca, { documento_emitente: 'certo', documento: 'certo' });
	}
	if (!sugestao.documento_emitente) {
		const doc = lido.cnpjs.find((c) => !proprios.has(c)) || lido.cpfs[0];
		if (doc) { sugestao.documento_emitente = doc; confianca.documento_emitente = 'provavel'; }
		if (lido.cnpjs.length > 1) avisos.push('Mais de um CNPJ no comprovante: confira o fornecedor.');
	}
	if (!sugestao.documento && lido.documento) { sugestao.documento = lido.documento; confianca.documento = 'provavel'; }
	if (lido.valor) { sugestao.valor = Math.round(lido.valor * 100) / 100; confianca.valor = 'provavel'; }
	if (lido.data) { sugestao.data = lido.data; confianca.data = 'provavel'; }
	if (lido.nome) sugestao.nome_emitente = lido.nome;

	if (sugestao.documento_emitente) {
		const f = await fornecedorPorDocumento(sugestao.documento_emitente).catch(() => null);
		if (f) {
			Object.assign(sugestao, { fornecedor: f.codigo, fornecedor_nome: f.nome });
			confianca.fornecedor = confianca.documento_emitente;
			if (!f.ativo) avisos.push(`O fornecedor ${f.codigo} - ${f.nome} está inativo.`);
		} else {
			const d = sugestao.documento_emitente;
			avisos.push(`${d.length === 14 ? 'CNPJ' : 'CPF'} ${d.length === 14 ? formatarCnpj(d) : formatarCpf(d)} sem fornecedor cadastrado.`);
		}
		sugestao.documento_emitente_formatado = sugestao.documento_emitente.length === 14 ? formatarCnpj(sugestao.documento_emitente) : formatarCpf(sugestao.documento_emitente);
	}
	const algum = ['documento_emitente', 'valor', 'data', 'documento'].some((c) => sugestao[c]);
	return {
		lido: algum, motivo: algum ? undefined : 'Não foi possível identificar os dados do comprovante. Confira se a foto está nítida e preencha os campos.',
		sugestao, confianca, codigos, texto: texto.slice(0, 4000), avisos,
	};
}

module.exports = { ler, encerrar, interpretarTexto, chaveValida, dadosDaChave, cnpjValido, cpfValido, lerCodigos, prepararImagem };
