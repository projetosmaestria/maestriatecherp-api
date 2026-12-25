/*
 * Pendências entre a empresa e o contador (docs/contador/01_decisoes.md, etapa 6, entrega 2): regras puras, sem banco.
 * Quem pede é um dos lados (EMPRESA ou CONTADOR), e só esse lado altera, conclui, reabre, cancela ou exclui. A resposta do
 * outro lado deixa a pendência RESPONDIDA; uma mensagem de quem pediu devolve para ABERTA.
 */

const SITUACOES = { ABERTA: 'Aberta', RESPONDIDA: 'Respondida', CONCLUIDA: 'Concluída', CANCELADA: 'Cancelada' };
const LADOS = { EMPRESA: 'Empresa', CONTADOR: 'Contador' };
const LIMITE = 10 * 1024 * 1024;
const LIMITE_TOTAL = 20 * 1024 * 1024; // a mensagem inteira, para caber na requisição
const MAX_ARQUIVOS = 5;
const MAX_TEXTO = 2000;

class ErroPendencia extends Error {
	constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
}

const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const br = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dataValida = (v) => { const d = new Date(`${v}T00:00:00Z`); return /^20\d{2}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; };
const ativa = (situacao) => situacao === 'ABERTA' || situacao === 'RESPONDIDA';
const ladoDe = (req) => (req.contador ? 'CONTADOR' : 'EMPRESA');
const outro = (lado) => (lado === 'CONTADOR' ? 'EMPRESA' : 'CONTADOR');
/** Com quem a pendência está: quem precisa agir agora, ou null. */
const vez = (p) => (p.situacao === 'ABERTA' ? outro(p.lado) : p.situacao === 'RESPONDIDA' ? p.lado : null);

// Extensão -> [tipo, assinatura do conteúdo]: um arquivo renomeado (ex.: programa como .pdf) é recusado
const comeca = (...bytes) => (c) => bytes.every((x, i) => c[i] === x);
const ZIP = comeca(0x50, 0x4b);
const OLE = comeca(0xd0, 0xcf, 0x11, 0xe0);
const TEXTO = (c) => !c.slice(0, 1024).includes(0) || comeca(0xff, 0xfe)(c) || comeca(0xfe, 0xff)(c);
const TIPOS = {
	pdf: ['application/pdf', (c) => c.slice(0, 1024).includes('%PDF')], jpg: ['image/jpeg', comeca(0xff, 0xd8)], jpeg: ['image/jpeg', comeca(0xff, 0xd8)], png: ['image/png', comeca(0x89, 0x50, 0x4e, 0x47)],
	doc: ['application/msword', OLE], docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', ZIP],
	xls: ['application/vnd.ms-excel', OLE], xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ZIP],
	txt: ['text/plain', TEXTO], xml: ['application/xml', TEXTO], zip: ['application/zip', ZIP],
};
const extensao = (nome) => (/\.([a-z0-9]+)$/i.exec(nome) || ['', ''])[1].toLowerCase();
const mime = (nome) => (TIPOS[extensao(nome)] || ['application/octet-stream'])[0];

/** Anexos da mensagem ([{ nome, conteudo (base64 ou data URL) }]): { arquivos: [{ nome, conteudo }], erros }. */
function lerArquivos(lista, limite = LIMITE) {
	const itens = Array.isArray(lista) ? lista : [];
	if (itens.length > MAX_ARQUIVOS) return { arquivos: [], erros: [`Envie até ${MAX_ARQUIVOS} arquivos por mensagem.`] };
	const erros = [];
	const arquivos = itens.map((a) => {
		const nome = texto(a && a.nome).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
		const conteudo = Buffer.from(String((a && a.conteudo) || '').replace(/^data:[^,]*,/, ''), 'base64');
		const ext = extensao(nome);
		const tipo = Object.prototype.hasOwnProperty.call(TIPOS, ext) ? TIPOS[ext] : null;
		if (!nome || !conteudo.length) erros.push(`${nome || 'Arquivo'}: está vazio.`);
		else if (!tipo) erros.push(`${nome}: tipo não aceito. Envie PDF, imagem, Word, Excel, TXT, XML ou ZIP.`);
		else if (conteudo.length > limite) erros.push(`${nome}: passa de ${Math.floor(limite / 1048576)} MB.`);
		else if (!tipo[1](conteudo)) erros.push(`${nome}: o conteúdo não é de um arquivo ${ext.toUpperCase()}.`);
		return { nome: nome.length > 150 ? `${nome.slice(0, 149 - ext.length)}.${ext}` : nome, conteudo };
	});
	if (!erros.length && arquivos.reduce((s, a) => s + a.conteudo.length, 0) > LIMITE_TOTAL) erros.push(`Os arquivos somam mais de ${LIMITE_TOTAL / 1048576} MB. Envie em mais de uma mensagem.`);
	return { arquivos, erros };
}

/** Mensagem: texto, arquivos ou os dois. */
function lerMensagem(corpo = {}, limite = LIMITE, { exigirTexto = '' } = {}) {
	const t = texto(corpo.texto);
	const { arquivos, erros } = lerArquivos(corpo.arquivos, limite);
	if (exigirTexto && !t) erros.unshift(exigirTexto);
	else if (!t && !arquivos.length && !erros.length) erros.push('Escreva a mensagem ou anexe um arquivo.');
	if (t.length > MAX_TEXTO) erros.push(`A mensagem tem até ${MAX_TEXTO.toLocaleString('pt-BR')} caracteres.`);
	return { texto: t, arquivos, erros };
}

/** Título e prazo. Prazo vazio = sem prazo; `atual` = o já gravado, que pode ter vencido. */
function lerDados(corpo = {}, { hoje = hojeSP(), atual = null } = {}) {
	const erros = [];
	const linha = { TITULO: texto(corpo.titulo).replace(/\s+/g, ' '), PRAZO: texto(corpo.prazo) || null };
	if (!linha.TITULO) erros.push('Informe o título.');
	else if (linha.TITULO.length > 120) erros.push('O título tem até 120 caracteres.');
	if (linha.PRAZO && !dataValida(linha.PRAZO)) erros.push('O prazo não é uma data válida.');
	else if (linha.PRAZO && linha.PRAZO !== atual && linha.PRAZO < hoje) erros.push('O prazo não pode ser uma data que já passou.');
	return { linha, erros };
}

module.exports = { SITUACOES, LADOS, LIMITE, LIMITE_TOTAL, MAX_ARQUIVOS, MAX_TEXTO, TIPOS, ErroPendencia, texto, br, hojeSP, ativa, ladoDe, outro, vez, mime, lerArquivos, lerMensagem, lerDados };
