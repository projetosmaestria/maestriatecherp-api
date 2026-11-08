const crypto = require('crypto');
const fs = require('fs');
const b = require('../baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { ErroAlcada } = require('./motor');

/*
 * Anexos do título a pagar para a aprovação (visualizador interno do aplicativo, sem gravar no aparelho):
 *   A<id>  arquivo anexado ao título (principal.anexo_conta_pagar → anexo.ARQUIVO; o desktop anexa em Pagamentos, 115.17)
 *   X<nf>  XML da NF-e da nota que gerou o título (ct_pagar.CHAVE_MVTO → cad_nf.CHAVE_NFE → nfe_destinadas.XML;
 *          nota de emissão própria: xml_fatur)
 *   F<id>  foto da nota tirada no aplicativo (cad_nf_fotos)
 * Cada arquivo é aberto por um link assinado que vale 5 minutos (GET /alcadas/anexo/<token>, sem JWT): o token leva a
 * empresa, o título, o anexo, o usuário e a validade, assinados com HMAC-SHA256 do SECRET da API.
 */

const PRI = b.PRI;
const FIN = b.FIN;
const VALIDADE_MIN = 5;

const b64 = (v) => Buffer.from(v).toString('base64url');
const assinar = (dados) => crypto.createHmac('sha256', String(process.env.SECRET || '')).update(dados).digest('base64url');

function mimeDoConteudo(buf, tipo = '') {
	if (buf && buf.length >= 4) {
		if (buf.slice(0, 4).toString() === '%PDF') return 'application/pdf';
		if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
		if (buf.slice(1, 4).toString() === 'PNG') return 'image/png';
		if (buf.slice(0, 5).toString() === '<?xml' || buf.slice(0, 4).toString() === '<nfe' || buf.slice(0, 7).toString() === '<nfeProc') return 'application/xml';
	}
	const t = String(tipo).toLowerCase();
	if (t.includes('pdf')) return 'application/pdf';
	if (t.includes('imag') || t.includes('jp')) return 'image/jpeg';
	if (t.includes('png')) return 'image/png';
	if (t.includes('xml')) return 'application/xml';
	return 'application/octet-stream';
}
const tipoDoMime = (m) => (m === 'application/pdf' ? 'pdf' : m.startsWith('image/') ? 'imagem' : m === 'application/xml' ? 'xml' : 'arquivo');

async function notaDoTitulo(pagarId, t = null) {
	const [n] = await b.consultar(`SELECT f.CODIGO AS codigo, f.NUMERO_NF AS numero, TRIM(f.CHAVE_NFE) AS chave
		FROM ${FIN()}.ct_pagar p JOIN ${PRI()}.cad_nf f ON f.CODIGO = p.CHAVE_MVTO WHERE p.CODIGO = :p AND p.CHAVE_MVTO > 0`, { p: pagarId }, t).catch(() => []);
	return n || null;
}

async function xmlDaNota(nota, t = null) {
	if (!nota) return null;
	if (nota.chave) {
		const [d] = await b.consultar(`SELECT XML AS xml FROM ${PRI()}.nfe_destinadas WHERE CHAVE_NFE = :c AND LENGTH(XML) > 0 ORDER BY ID DESC LIMIT 1`, { c: nota.chave }, t).catch(() => []);
		if (d && d.xml) return String(d.xml);
	}
	const [x] = await b.consultar(`SELECT XML_NFE AS xml FROM ${PRI()}.xml_fatur WHERE FATUR = :f AND LENGTH(XML_NFE) > 0 ORDER BY CODIGO DESC LIMIT 1`, { f: nota.codigo }, t).catch(() => []);
	return x && x.xml ? String(x.xml) : null;
}

/** Anexos do título: [{ ref, nome, tipo: pdf|imagem|xml|arquivo, tamanho }]. */
async function listar(pagarId, t = null) {
	const lista = [];
	const anexos = await b.consultar(`SELECT a.ID AS id, TRIM(a.DESCRICAO) AS descricao, a.TIPO_ARQUIVO AS tipo, LENGTH(a.ARQUIVO) AS tamanho, SUBSTRING(a.ARQUIVO, 1, 8) AS inicio
		FROM ${PRI()}.anexo_conta_pagar v JOIN ${PRI()}.anexo a ON a.ID = v.ANEXO_ID WHERE v.CONTA_PAGAR_ID = :p ORDER BY a.ID`, { p: pagarId }, t).catch(() => []);
	for (const a of anexos) {
		const mime = mimeDoConteudo(a.inicio ? Buffer.from(a.inicio) : null, a.tipo);
		lista.push({ ref: `A${a.id}`, nome: a.descricao || `Anexo ${a.id}`, tipo: tipoDoMime(mime), tamanho: Number(a.tamanho) || 0 });
	}
	const nota = await notaDoTitulo(pagarId, t);
	if (nota) {
		const xml = await xmlDaNota(nota, t);
		if (xml) lista.push({ ref: `X${nota.codigo}`, nome: `XML NF-e ${nota.numero}`, tipo: 'xml', tamanho: Buffer.byteLength(xml) });
		const fotos = await b.consultar(`SELECT ID AS id, NOME_ARQUIVO AS nome, TAMANHO AS tamanho FROM ${PRI()}.cad_nf_fotos WHERE NF_ID = :n ORDER BY ID`, { n: nota.codigo }, t).catch(() => []);
		for (const f of fotos) lista.push({ ref: `F${f.id}`, nome: f.nome || `Foto ${f.id}`, tipo: 'imagem', tamanho: Number(f.tamanho) || 0 });
	}
	return lista;
}

/** Link assinado (5 minutos) para abrir o anexo: { caminho, expira_em }. O aplicativo junta à URL da API. */
async function link(pagarId, ref, usuarioId) {
	if (!(await listar(pagarId)).some((a) => a.ref === ref)) throw new ErroAlcada(404, 'Anexo não encontrado neste título.');
	const exp = Date.now() + VALIDADE_MIN * 60000;
	const dados = b64(JSON.stringify({ e: bancoEmpresa.prefixo(), p: Number(pagarId), r: ref, u: Number(usuarioId), x: exp }));
	return { caminho: `alcadas/anexo/${dados}.${assinar(dados)}`, expira_em: new Date(exp).toISOString() };
}

function lerToken(token) {
	const [dados, sig] = String(token || '').split('.');
	if (!dados || !sig) throw new ErroAlcada(404, 'Link inválido.');
	const esperado = assinar(dados);
	if (sig.length !== esperado.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(esperado))) throw new ErroAlcada(404, 'Link inválido.');
	let d;
	try { d = JSON.parse(Buffer.from(dados, 'base64url').toString()); } catch (e) { throw new ErroAlcada(404, 'Link inválido.'); }
	if (!(d.x > Date.now())) throw new ErroAlcada(410, 'O link do anexo expirou. Abra o anexo de novo pelo título.');
	if (d.e !== bancoEmpresa.prefixo()) throw new ErroAlcada(404, 'Link inválido.');
	return d;
}

/** Conteúdo do anexo do link: { mime, nome, buffer } ou { mime, nome, caminho } (foto em disco). */
async function abrir(token) {
	const d = lerToken(token);
	const tipo = d.r[0];
	const id = Number(d.r.slice(1)) || 0;
	if (tipo === 'A') {
		const [a] = await b.consultar(`SELECT a.ARQUIVO AS arquivo, TRIM(a.DESCRICAO) AS nome, a.TIPO_ARQUIVO AS tipo FROM ${PRI()}.anexo a
			JOIN ${PRI()}.anexo_conta_pagar v ON v.ANEXO_ID = a.ID AND v.CONTA_PAGAR_ID = :p WHERE a.ID = :id`, { p: d.p, id });
		if (!a || !a.arquivo) throw new ErroAlcada(404, 'Anexo não encontrado.');
		const buf = Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo);
		return { mime: mimeDoConteudo(buf, a.tipo), nome: a.nome || `anexo-${id}`, buffer: buf };
	}
	const nota = await notaDoTitulo(d.p);
	if (tipo === 'X' && nota && nota.codigo === id) {
		const xml = await xmlDaNota(nota);
		if (!xml) throw new ErroAlcada(404, 'XML não encontrado.');
		return { mime: 'application/xml', nome: `nfe-${nota.numero}.xml`, buffer: Buffer.from(xml) };
	}
	if (tipo === 'F' && nota) {
		const [f] = await b.consultar(`SELECT CAMINHO AS caminho, NOME_ARQUIVO AS nome, MIME AS mime FROM ${PRI()}.cad_nf_fotos WHERE ID = :id AND NF_ID = :n`, { id, n: nota.codigo });
		if (!f || !fs.existsSync(f.caminho)) throw new ErroAlcada(404, 'Foto não encontrada.');
		return { mime: f.mime || 'image/jpeg', nome: f.nome || `foto-${id}.jpg`, caminho: f.caminho };
	}
	throw new ErroAlcada(404, 'Anexo não encontrado.');
}

module.exports = { listar, link, abrir, _internos: { mimeDoConteudo, lerToken } };
