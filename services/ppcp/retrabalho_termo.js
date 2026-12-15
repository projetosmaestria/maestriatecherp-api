const PDFDocument = require('pdfkit');
const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const xkeychat = require('../integracao/xkeychat');
const fila = require('../integracao/xkeychat_fila');
const WhatsappAprovacao = require('../financeiro/whatsapp_aprovacao');
const { logoEmpresa } = require('../etiquetas/dados');
const servico = require('./retrabalho');

/*
 * PPCP > Retrabalhos > Termo de entrega (docs/retrabalhos/termo_entrega.md; scripts_banco/script_retrabalho_termo.sql).
 *
 * O termo registra a entrega do item refeito ao responsável na obra:
 *   - forma P (PDF): o termo é impresso e assinado na obra; o assinado volta como anexo do retrabalho (confirma o termo);
 *   - forma X (XKEYchat, só com a integração ativa na empresa do retrabalho): o PDF e a mensagem com o pedido de
 *     confirmação vão pela fila do XKEYchat ao celular do responsável. O webhook (MESSAGE_RECEIVED) traz a resposta:
 *     SIM (ou ok, confirmo, recebi) confirma o termo e passa o retrabalho para Resolvido; NÃO ou qualquer outro texto
 *     deixa o termo "Com problema" e avisa no sino quem enviou e quem registrou o retrabalho. Respostas valem por
 *     PRAZO_DIAS; depois o termo aparece como "Sem resposta" (pode ser reenviado);
 *   - forma W (WhatsApp Web, sem o XKEYchat): a tela abre o wa.me com o texto; a confirmação é manual (anexar o
 *     assinado ou "Marcar como confirmado").
 *
 * Situação gravada: G gerado (aguardando assinatura), A aguardando resposta, C confirmado, D com problema.
 * Situação mostrada (SQL.termo de controllers/ppcp/retrabalho_filtros.js): G, A, C, D e mais F (falha no envio pela
 * fila) e X (sem resposta no prazo).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const T = () => `${PRI()}.retrabalho_termo`;
const consultar = (sql, replacements = {}, transaction) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction) => db.query(sql, { replacements, transaction });
const texto = (v) => (v === undefined || v === null ? '' : String(v).replace(/\r\n/g, '\n').trim());

const { PRAZO_TERMO: PRAZO_DIAS } = require('../../controllers/ppcp/retrabalho_filtros');
const FORMAS = { P: 'PDF para assinatura', X: 'WhatsApp pelo MaestriaTech Chat', W: 'WhatsApp Web' };
const SITUACOES = {
	N: 'Sem termo', G: 'Aguardando assinatura', A: 'Aguardando resposta', C: 'Confirmado', D: 'Com problema',
	F: 'Falha no envio', X: 'Sem resposta',
};
const CONFIRMACOES = { W: 'pela resposta no WhatsApp', A: 'pelo termo assinado anexado', M: 'manualmente' };
const ROTULOS = { termo_entrega: 'Termo de entrega' };

const TEXTO_PADRAO = 'Declaro que recebi o item refeito descrito neste termo, referente ao retrabalho nº {retrabalho} do pedido {obra}, '
	+ 'em perfeito estado e conforme o combinado, na data e hora indicadas.';
const MENSAGEM_PADRAO = [
	'Olá, {responsavel}!',
	'A {empresa} entregou o item refeito do retrabalho nº {retrabalho} (pedido {obra}, {cliente}).',
	'Produto: {produto}',
	'Entrega: {data_entrega}',
	'',
	'Segue o termo de entrega em PDF.',
	'Responda SIM para confirmar o recebimento ou NÃO se houver algum problema.',
].join('\n');
const MARCADORES = ['{responsavel}', '{empresa}', '{retrabalho}', '{obra}', '{cliente}', '{produto}', '{data_entrega}', '{descricao}'];
const AGRADECIMENTO = 'Obrigado! Recebimento do retrabalho nº {retrabalho} confirmado.';
const RETORNO_PROBLEMA = 'Obrigado pela resposta. Registramos a sua mensagem sobre o retrabalho nº {retrabalho} e a nossa equipe vai entrar em contato.';

const pad2 = (n) => String(n).padStart(2, '0');
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const horaCurta = (h) => (h ? String(h).slice(0, 5) : '');
const dataHoraBr = (v) => (v ? `${dataBr(v)} ${String(v).slice(11, 16)}` : '');
function erro422(erros) {
	const e = new Error(erros[0]);
	e.status = 422;
	e.erros = erros;
	return e;
}
function erroStatus(status, message, extras = {}) {
	const e = new Error(message);
	e.status = status;
	Object.assign(e, extras);
	return e;
}

/** Celular no formato do XKEYchat (55 + DDD + número) ou ''. */
const celular = (v) => xkeychat.telefone(v);
/** Celular formatado para leitura: (48) 99999-9999. */
function celularBr(tel) {
	const d = String(tel || '').replace(/^55/, '');
	if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
	if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
	return String(tel || '');
}

/* ---------------------------------------------------------------- leitura */

const SELECT = () => `t.ID id, t.RETRABALHO retrabalho, t.FILIAL filial, DATE_FORMAT(t.DATA_ENTREGA, '%Y-%m-%d') data_entrega,
	TIME_FORMAT(t.HORA_ENTREGA, '%H:%i') hora_entrega, t.RESPONSAVEL responsavel, t.DOCUMENTO documento, t.OBSERVACAO observacao,
	t.FORMA forma, t.CELULAR celular, t.SITUACAO situacao_gravada, t.ENVIO_ID envio_id, DATE_FORMAT(t.DATA_ENVIO, '%Y-%m-%d %H:%i:%s') data_envio,
	t.RESPOSTA resposta, DATE_FORMAT(t.DATA_RESPOSTA, '%Y-%m-%d %H:%i:%s') data_resposta, t.CONFIRMADO_POR confirmado_por, t.ANEXO_ID anexo_id,
	xe.SITUACAO envio_situacao, xe.ERRO envio_erro, xe.SESSAO_ID sessao_id,
	CASE WHEN t.SITUACAO = 'A' AND xe.SITUACAO IN ('FALHA', 'CANCELADO', 'BLOQUEADO') THEN 'F'
		WHEN t.SITUACAO = 'A' AND t.DATA_ENVIO < DATE_SUB(NOW(), INTERVAL ${PRAZO_DIAS} DAY) THEN 'X' ELSE t.SITUACAO END situacao,
	t.CRIADO_POR criado_por, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) criado_por_nome, DATE_FORMAT(t.CRIADO_EM, '%Y-%m-%d %H:%i:%s') criado_em`;
const FROM = () => `FROM ${T()} t
	LEFT JOIN ${PRI()}.xkeychat_envio xe ON xe.ID = t.ENVIO_ID
	LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = t.CRIADO_POR AND t.CRIADO_POR > 0`;

function formatar(l) {
	const t = { ...l };
	['id', 'retrabalho', 'filial', 'criado_por'].forEach((k) => { t[k] = Number(t[k]) || 0; });
	t.envio_id = Number(t.envio_id) || null;
	t.anexo_id = Number(t.anexo_id) || null;
	t.forma_nome = FORMAS[t.forma] || t.forma;
	t.situacao_nome = SITUACOES[t.situacao] || t.situacao;
	if (t.situacao === 'C' && CONFIRMACOES[t.confirmado_por]) t.situacao_detalhe = `Confirmado ${CONFIRMACOES[t.confirmado_por]}`;
	if (t.situacao === 'A' && t.envio_situacao) t.situacao_detalhe = (fila.NOMES_SITUACAO || {})[t.envio_situacao] || t.envio_situacao;
	if (t.situacao === 'F') t.situacao_detalhe = t.envio_erro || 'A mensagem não foi enviada.';
	t.celular_formatado = celularBr(t.celular);
	delete t.sessao_id;
	return t;
}

async function lerTermo(id, transaction) {
	const [l] = await consultar(`SELECT ${SELECT()} ${FROM()} WHERE t.ID = :id`, { id: Number(id) || 0 }, transaction);
	return l ? formatar(l) : null;
}

async function termos(retrabalhoId) {
	const linhas = await consultar(`SELECT ${SELECT()} ${FROM()} WHERE t.RETRABALHO = :r ORDER BY t.ID DESC`, { r: retrabalhoId });
	return linhas.map(formatar);
}

/** Textos da empresa (vazios = padrão). */
async function parametros(filial) {
	const [p] = await consultar(`SELECT retrabalho_termo_texto texto, retrabalho_termo_mensagem mensagem FROM ${PRI()}.empresa_parametros WHERE empresa_id = :f LIMIT 1`, { f: Number(filial) || 0 })
		.catch(() => []);
	return { texto: texto(p && p.texto) || TEXTO_PADRAO, mensagem: texto(p && p.mensagem) || MENSAGEM_PADRAO };
}

/** Dados do pedido usados no termo (contato e endereço do cliente). */
async function dadosPedido(r) {
	if (!r.pedido) return {};
	const [p] = await consultar(`SELECT NULLIF(TRIM(o.CONTATO), '') contato, NULLIF(TRIM(c.CELULAR), '') celular, NULLIF(TRIM(c.ENDERECO), '') endereco,
			NULLIF(TRIM(c.NUMERO), '') numero, NULLIF(TRIM(c.BAIRRO), '') bairro, NULLIF(TRIM(c.CPF), '') documento
		FROM ${PRI()}.cad_orca o LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE AND o.CLIENTE > 0 WHERE o.CODIGO = :p`, { p: r.pedido }).catch(() => []);
	return p || {};
}

/**
 * GET /retrabalho/:id/termos — termos do retrabalho e os valores sugeridos para um termo novo: responsável e celular
 * do último termo da mesma obra (pedido); sem ele, o contato do pedido e o celular do cliente.
 */
async function painel(r) {
	const [lista, ped, ativo] = await Promise.all([termos(r.codigo), dadosPedido(r), xkeychat.ativo(r.filial).catch(() => false)]);
	let anterior = lista.find((t) => t.celular || t.responsavel) || null;
	if (!anterior && r.pedido) {
		const [ult] = await consultar(`SELECT t.RESPONSAVEL responsavel, t.CELULAR celular, t.DOCUMENTO documento FROM ${T()} t
			JOIN ${PRI()}.retrabalho x ON x.CODIGO = t.RETRABALHO WHERE x.PEDIDO = :p AND x.CODIGO <> :r ORDER BY t.ID DESC LIMIT 1`, { p: r.pedido, r: r.codigo });
		anterior = ult || null;
	}
	const cel = celular((anterior && anterior.celular) || ped.celular);
	return {
		termos: lista,
		xkeychat: !!ativo,
		liberado: ['E', 'R'].includes(r.situacao),
		motivo_bloqueio: ['E', 'R'].includes(r.situacao) ? '' : 'O termo de entrega é gerado quando o retrabalho está Enviado ou Resolvido.',
		prazo_dias: PRAZO_DIAS,
		sugestao: {
			data_entrega: servico.hoje(),
			hora_entrega: (() => { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; })(),
			responsavel: texto((anterior && anterior.responsavel) || ped.contato),
			documento: texto(anterior && anterior.documento),
			celular: cel,
			celular_formatado: celularBr(cel),
		},
	};
}

/* ---------------------------------------------------------------- textos */

function valoresDo(r, termo, empresa) {
	return {
		'{responsavel}': texto(termo.responsavel) || 'responsável',
		'{empresa}': texto(empresa) || texto(r.empresa) || 'empresa',
		'{retrabalho}': String(r.codigo),
		'{obra}': texto(r.pedido_numero) || (r.op ? `OP ${r.op}` : '-'),
		'{cliente}': texto(r.cliente_apelido || r.cliente_nome) || '-',
		'{produto}': texto(r.produto_descricao) || '-',
		'{data_entrega}': `${dataBr(termo.data_entrega)}${termo.hora_entrega ? ` ${horaCurta(termo.hora_entrega)}` : ''}`,
		'{descricao}': texto(r.descricao).slice(0, 500),
	};
}
function preencher(modelo, valores) {
	return String(modelo || '').replace(/\{(responsavel|empresa|retrabalho|obra|cliente|produto|data_entrega|descricao)\}/g, (m) => valores[m] ?? m);
}

/* ---------------------------------------------------------------- PDF */

async function empresaDoTermo(filial) {
	const [e] = await consultar(`SELECT TRIM(RAZAO_SOCIAL) razao, NULLIF(TRIM(NOME_FANTASIA), '') fantasia, TRIM(CNPJ) cnpj, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero,
			TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) uf, TRIM(TELEFONE) telefone, TRIM(EMAIL) email
		FROM ${PRI()}.empresas WHERE FILIAL = :f LIMIT 1`, { f: Number(filial) || 0 }).catch(() => []);
	return e || {};
}

function cnpjFormatado(v) {
	const d = String(v || '').replace(/\D/g, '');
	return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : String(v || '');
}

/**
 * PDF do termo (A4, pdfkit): cabeçalho com o logo e os dados da empresa, os dados do retrabalho e da entrega, a
 * declaração (parâmetro da empresa) e os campos de assinatura. Termo já confirmado sai com o quadro da confirmação.
 */
async function pdf(r, termo, { usuario = '' } = {}) {
	const [empresa, logo, par, ped] = await Promise.all([empresaDoTermo(r.filial), logoEmpresa(r.filial).catch(() => null), parametros(r.filial), dadosPedido(r)]);
	const nomeEmpresa = empresa.fantasia || empresa.razao || r.empresa || '';
	const valores = valoresDo(r, termo, nomeEmpresa);
	const doc = new PDFDocument({ size: 'A4', margin: 42, info: { Title: `Termo de entrega - retrabalho ${r.codigo}`, Author: nomeEmpresa } });
	const partes = [];
	doc.on('data', (c) => partes.push(c));
	const fim = new Promise((ok) => doc.on('end', () => ok(Buffer.concat(partes))));

	const L = doc.page.margins.left;
	const W = doc.page.width - L - doc.page.margins.right;
	const COR = '#375265';

	// Cabeçalho
	let y = doc.page.margins.top;
	let xTexto = L;
	if (logo) {
		try { doc.image(logo, L, y, { fit: [110, 50] }); xTexto = L + 122; } catch (e) { /* logo inválido: sai sem */ }
	}
	doc.font('Helvetica-Bold').fontSize(12).fillColor('#000').text(empresa.razao || nomeEmpresa, xTexto, y, { width: W - (xTexto - L) });
	doc.font('Helvetica').fontSize(8.5).fillColor('#333');
	const linhasEmpresa = [
		empresa.cnpj ? `CNPJ ${cnpjFormatado(empresa.cnpj)}` : '',
		[empresa.endereco, empresa.numero].filter(Boolean).join(', ') + (empresa.bairro ? ` - ${empresa.bairro}` : ''),
		[empresa.cidade, empresa.uf].filter(Boolean).join('/'),
		[empresa.telefone, empresa.email].filter(Boolean).join(' · '),
	].filter((l) => l && l.trim());
	doc.text(linhasEmpresa.join('\n'), xTexto, doc.y + 2, { width: W - (xTexto - L) });
	y = Math.max(doc.y, y + 52) + 12;
	doc.moveTo(L, y).lineTo(L + W, y).lineWidth(1).strokeColor(COR).stroke();

	// Título
	y += 14;
	doc.font('Helvetica-Bold').fontSize(16).fillColor(COR).text('TERMO DE ENTREGA', L, y, { width: W, align: 'center' });
	doc.font('Helvetica').fontSize(10).fillColor('#333').text(`Retrabalho nº ${r.codigo} · termo nº ${termo.id}`, L, doc.y + 2, { width: W, align: 'center' });
	y = doc.y + 14;

	// Dados
	const local = [ped.endereco, ped.numero].filter(Boolean).join(', ') + (ped.bairro ? ` - ${ped.bairro}` : '');
	const cidadeUf = [r.cidade, r.uf].filter(Boolean).join('/');
	const campos = [
		['Cliente', texto(r.cliente_nome) + (r.cliente_apelido && r.cliente_apelido !== r.cliente_nome ? ` (${r.cliente_apelido})` : '') || '-'],
		['Pedido / obra', valores['{obra}']],
		['Dealer', texto(r.dealer)],
		['Local', [local, cidadeUf].filter((v) => v && v.trim()).join(' - ')],
		['Produto', r.produto ? `${r.produto} - ${texto(r.produto_descricao)}` : ''],
		['Classificação', texto(r.classificacao_nome)],
		['O que foi refeito', texto(r.descricao).slice(0, 1200)],
		['Data da entrega', valores['{data_entrega}']],
		['Responsável na obra', texto(termo.responsavel) + (termo.documento ? ` · documento ${termo.documento}` : '')],
		['Observação', texto(termo.observacao)],
	].filter(([, v]) => v && String(v).trim());
	const COL = 120;
	for (const [rotulo, valor] of campos) {
		const alt = Math.max(doc.font('Helvetica').fontSize(10).heightOfString(String(valor), { width: W - COL - 10 }), 12);
		if (y + alt > doc.page.height - 260) { doc.addPage(); y = doc.page.margins.top; }
		doc.font('Helvetica-Bold').fontSize(9).fillColor('#555').text(rotulo, L, y + 1, { width: COL });
		doc.font('Helvetica').fontSize(10).fillColor('#000').text(String(valor), L + COL + 10, y, { width: W - COL - 10 });
		y += alt + 7;
		doc.moveTo(L, y - 3).lineTo(L + W, y - 3).lineWidth(0.4).strokeColor('#ddd').stroke();
	}

	// Declaração
	y += 10;
	const declaracao = preencher(par.texto, valores);
	doc.font('Helvetica').fontSize(10.5).fillColor('#000').text(declaracao, L, y, { width: W, align: 'justify', lineGap: 2 });
	y = doc.y + 16;

	// Confirmação já registrada
	if (termo.situacao === 'C') {
		const quando = dataHoraBr(termo.data_resposta);
		const linha = termo.confirmado_por === 'W'
			? `Recebimento confirmado pelo WhatsApp ${celularBr(termo.celular)} em ${quando} - resposta: "${texto(termo.resposta).slice(0, 200)}"`
			: `Recebimento confirmado ${CONFIRMACOES[termo.confirmado_por] || ''}${quando ? ` em ${quando}` : ''}.`;
		const alt = doc.font('Helvetica-Bold').fontSize(9.5).heightOfString(linha, { width: W - 16 }) + 12;
		doc.roundedRect(L, y, W, alt, 4).fillAndStroke('#eef6ee', '#7bb37b');
		doc.fillColor('#1d5e1d').text(linha, L + 8, y + 6, { width: W - 16 });
		y += alt + 14;
	}

	// Assinatura
	if (y > doc.page.height - 190) { doc.addPage(); y = doc.page.margins.top; }
	y = Math.max(y + 30, doc.page.height - 200);
	const meia = (W - 30) / 2;
	const linhaAssinatura = (x, yy, largura, rotulo) => {
		doc.moveTo(x, yy).lineTo(x + largura, yy).lineWidth(0.7).strokeColor('#000').stroke();
		doc.font('Helvetica').fontSize(8.5).fillColor('#444').text(rotulo, x, yy + 3, { width: largura, align: 'center' });
	};
	linhaAssinatura(L, y, meia, 'Assinatura do responsável na obra');
	linhaAssinatura(L + meia + 30, y, meia, 'Nome legível');
	y += 48;
	linhaAssinatura(L, y, meia, 'Documento (RG ou CPF)');
	linhaAssinatura(L + meia + 30, y, meia, 'Data e hora do recebimento');

	// Rodapé
	const agora = servico.agora();
	doc.font('Helvetica').fontSize(7.5).fillColor('#777')
		.text(`Emitido em ${dataHoraBr(agora)}${usuario ? ` por ${usuario}` : ''} · ${nomeEmpresa}`, L, doc.page.height - doc.page.margins.bottom - 10, { width: W, align: 'center', lineBreak: false });
	doc.end();
	return fim;
}

/* ---------------------------------------------------------------- gravação */

function reqSintetico(usuarioId) {
	return { userId: usuarioId, headers: {}, ip: 'MaestriaTech Chat', origemAuditoria: 'WHATSAPP' };
}

/** Linha do histórico do retrabalho (Histórico de alterações). */
async function registrarHistorico(req, r, antes, depois, descricao) {
	await auditoria.registrar(req, {
		tabela: 'retrabalho', entidade: 'Retrabalho', registroId: r.codigo, acao: 'A', rotulos: ROTULOS,
		antes: { termo_entrega: antes || '' }, depois: { termo_entrega: depois || '' }, descricao,
	}).catch((e) => console.warn('Termo de entrega: histórico não gravado', e.message));
}

function resumoTermo(t) {
	if (!t) return '';
	const base = `nº ${t.id} (${FORMAS[t.forma] || t.forma}) - ${texto(t.responsavel)}${t.celular ? ` ${celularBr(t.celular)}` : ''}`;
	return `${base}: ${SITUACOES[t.situacao] || t.situacao}${t.resposta ? ` - resposta "${texto(t.resposta).slice(0, 120)}"` : ''}`;
}

/** Passa o retrabalho para Resolvido (confirmação do termo), com o histórico. */
async function resolver(req, r, motivo) {
	if (r.situacao === 'R') return false;
	await executar(`UPDATE ${PRI()}.retrabalho SET SITUACAO = 'R', DATA_RESOLUCAO = IFNULL(DATA_RESOLUCAO, :hoje), ALTERADO_POR = :u, ALTERADO_EM = :agora WHERE CODIGO = :c`,
		{ hoje: servico.hoje(), u: Number(req.userId) || 0, agora: servico.agora(), c: r.codigo });
	const depois = await servico.carregar(r.codigo);
	await auditoria.registrar(req, {
		tabela: 'retrabalho', entidade: 'Retrabalho', rotulos: servico.ROTULOS, registroId: r.codigo, acao: 'A',
		antes: servico.paraLog(r), depois: servico.paraLog(depois), descricao: `Retrabalho ${r.codigo}: resolvido (${motivo})`,
	}).catch((e) => console.warn('Termo de entrega: auditoria da resolução', e.message));
	return true;
}

/** Valida o corpo de um termo novo. */
function validar(corpo, { xkeychatAtivo }) {
	const erros = [];
	const forma = String(corpo.forma || 'P').trim().toUpperCase();
	if (!FORMAS[forma]) erros.push('Forma inválida (use P, X ou W).');
	if (forma === 'X' && !xkeychatAtivo) erros.push('O MaestriaTech Chat não está ativo para a empresa do retrabalho: gere o PDF ou envie pelo WhatsApp Web.');
	const data = servico.dataValida(corpo.data_entrega);
	if (!data) erros.push('Informe a data da entrega.');
	else if (data > servico.hoje()) erros.push('A data da entrega não pode ser futura.');
	const horaTxt = texto(corpo.hora_entrega);
	const hora = /^([01]\d|2[0-3]):[0-5]\d$/.test(horaTxt) ? `${horaTxt}:00` : null;
	if (horaTxt && !hora) erros.push('Hora da entrega inválida (use hh:mm).');
	const responsavel = texto(corpo.responsavel).slice(0, 100);
	if (!responsavel) erros.push('Informe o nome do responsável na obra.');
	const cel = celular(corpo.celular);
	if ((forma === 'X' || forma === 'W') && !cel) erros.push('Informe um celular válido com DDD para enviar pelo WhatsApp.');
	return {
		erros,
		dados: {
			forma, data_entrega: data, hora_entrega: hora, responsavel, documento: texto(corpo.documento).slice(0, 30),
			observacao: texto(corpo.observacao).slice(0, 1000), celular: forma === 'P' ? (cel || '') : cel,
		},
	};
}

/** Põe o PDF e a mensagem na fila do XKEYchat; grava ENVIO_ID (a mensagem de texto) e a situação A. */
async function enfileirar(req, r, termo) {
	const [par, empresa, usuario] = await Promise.all([parametros(r.filial), empresaDoTermo(r.filial), nomeUsuario(req.userId)]);
	const valores = valoresDo(r, termo, empresa.fantasia || empresa.razao);
	const mensagem = preencher(par.mensagem, valores).slice(0, 4000);
	const arquivo = await pdf(r, termo, { usuario });
	const comum = {
		empresaId: r.filial, origem: 'retrabalho_termo', registroTabela: r.pedido ? 'pedido' : 'retrabalho', registroId: r.pedido || 0,
		destinatario: termo.responsavel, telefone: termo.celular, opcoes: { retrabalho: r.codigo, termo: termo.id },
	};
	// Primeiro o PDF, depois o texto com o pedido de confirmação (a resposta vem para a última mensagem)
	const [docR, txtR] = await fila.enfileirar([
		{ ...comum, arquivo: { conteudo: arquivo, nome: `termo-entrega-retrabalho-${r.codigo}.pdf`, tipo: 'application/pdf' } },
		{ ...comum, texto: mensagem },
	], { usuarioId: req.userId });
	const recusa = [docR, txtR].find((x) => x.situacao !== 'PENDENTE');
	if (recusa) throw erroStatus(recusa.situacao === 'BLOQUEADO' ? 409 : 422, recusa.motivo || 'O MaestriaTech Chat recusou o envio.');
	await executar(`UPDATE ${T()} SET SITUACAO = 'A', ENVIO_ID = :envio, DATA_ENVIO = :agora, RESPOSTA = NULL, RESPOSTA_MENSAGEM_ID = NULL, DATA_RESPOSTA = NULL,
			CONFIRMADO_POR = NULL, ALTERADO_POR = :u, ALTERADO_EM = :agora WHERE ID = :id`,
	{ envio: txtR.id, agora: servico.agora(), u: Number(req.userId) || 0, id: termo.id });
	fila.processarAgora([...(docR.ids || [docR.id]), ...(txtR.ids || [txtR.id])]);
	return mensagem;
}

async function nomeUsuario(id) {
	if (!Number(id)) return '';
	const [v] = await consultar(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :id`, { id: Number(id) }).catch(() => []);
	return v ? v.nome : '';
}

/**
 * POST /retrabalho/:id/termo — gera o termo. Forma P devolve o termo (o PDF sai por GET .../pdf); X põe na fila do
 * XKEYchat; W devolve o link do WhatsApp Web com o texto.
 */
async function criar(req, r, corpo = {}) {
	if (!['E', 'R'].includes(r.situacao)) throw erro422(['O termo de entrega é gerado quando o retrabalho está Enviado ou Resolvido.']);
	const ativo = await xkeychat.ativo(r.filial).catch(() => false);
	const { erros, dados } = validar(corpo, { xkeychatAtivo: ativo });
	if (erros.length) throw erro422(erros);
	const agora = servico.agora();
	const [id] = await db.query(`INSERT INTO ${T()} (RETRABALHO, FILIAL, DATA_ENTREGA, HORA_ENTREGA, RESPONSAVEL, DOCUMENTO, OBSERVACAO, FORMA, CELULAR, SITUACAO, CRIADO_POR, CRIADO_EM)
		VALUES (:r, :f, :data_entrega, :hora_entrega, :responsavel, :documento, :observacao, :forma, :celular, 'G', :u, :agora)`,
	{ replacements: { ...dados, r: r.codigo, f: r.filial, u: Number(req.userId) || 0, agora }, type: QueryTypes.INSERT });
	let termo = await lerTermo(id);
	let mensagem = '';
	let linkWhatsapp = '';
	if (dados.forma === 'X') {
		try {
			mensagem = await enfileirar(req, r, termo);
		} catch (erro) {
			await executar(`DELETE FROM ${T()} WHERE ID = :id`, { id }); // nada foi enviado: o termo não fica
			throw erro;
		}
	} else if (dados.forma === 'W') {
		const [par, empresa] = await Promise.all([parametros(r.filial), empresaDoTermo(r.filial)]);
		mensagem = preencher(par.mensagem, valoresDo(r, termo, empresa.fantasia || empresa.razao))
			.replace(/\n?Segue o termo de entrega em PDF\.\n?/, '\n')
			.replace(/Responda SIM para confirmar o recebimento ou NÃO se houver algum problema\./, 'Por favor, confirme o recebimento respondendo esta mensagem.');
		linkWhatsapp = `https://wa.me/${dados.celular}?text=${encodeURIComponent(mensagem)}`;
	}
	termo = await lerTermo(id);
	await registrarHistorico(req, r, '', resumoTermo(termo), `Retrabalho ${r.codigo}: termo de entrega nº ${id} ${dados.forma === 'X' ? 'enviado pelo MaestriaTech Chat' : 'gerado'}`);
	return { termo, mensagem, link_whatsapp: linkWhatsapp };
}

/** Termo de um retrabalho visível (404 se não for dele). */
async function termoDo(r, termoId) {
	const t = await lerTermo(termoId);
	if (!t || t.retrabalho !== r.codigo) throw erroStatus(404, `Termo de entrega ${termoId} não encontrado.`);
	return t;
}

/** POST /retrabalho/termo/:termoId/reenviar — de novo pela fila do XKEYchat (aguardando, sem resposta, falha ou com problema). */
async function reenviar(req, r, termo, corpo = {}) {
	if (termo.situacao === 'C') throw erro422(['Este termo já foi confirmado.']);
	if (!(await xkeychat.ativo(r.filial).catch(() => false))) throw erroStatus(409, 'O MaestriaTech Chat não está ativo para a empresa do retrabalho.');
	const cel = corpo.celular ? celular(corpo.celular) : termo.celular;
	if (!cel) throw erro422(['Informe um celular válido com DDD para enviar pelo WhatsApp.']);
	if (cel !== termo.celular || termo.forma !== 'X') {
		await executar(`UPDATE ${T()} SET CELULAR = :c, FORMA = 'X' WHERE ID = :id`, { c: cel, id: termo.id });
	}
	const atual = await lerTermo(termo.id);
	await enfileirar(req, r, atual);
	const depois = await lerTermo(termo.id);
	await registrarHistorico(req, r, resumoTermo(termo), resumoTermo(depois), `Retrabalho ${r.codigo}: termo de entrega nº ${termo.id} reenviado pelo MaestriaTech Chat`);
	return depois;
}

/**
 * Confirma o termo: termo assinado anexado (A) ou confirmação manual (M). Passa o retrabalho para Resolvido.
 * `anexo` = { nome, tipo, tamanho, conteudo } já validado por servico.lerAnexos.
 */
async function confirmar(req, r, termo, { anexo = null, observacao = '' } = {}) {
	if (termo.situacao === 'C' && !anexo) throw erro422(['Este termo já foi confirmado.']);
	let anexoId = null;
	await db.transaction(async (transaction) => {
		if (anexo) {
			const [qtd] = await consultar(`SELECT COUNT(*) n FROM ${PRI()}.retrabalho_anexo WHERE RETRABALHO = :r`, { r: r.codigo }, transaction);
			if (Number(qtd.n) >= servico.LIMITE_ANEXOS) throw erro422([`Até ${servico.LIMITE_ANEXOS} fotos ou arquivos por retrabalho: exclua algum antes de anexar o termo assinado.`]);
			const [id] = await db.query(`INSERT INTO ${PRI()}.retrabalho_anexo (RETRABALHO, NOME_ORIGINAL, TIPO, TAMANHO, CONTEUDO, ORIGEM, CRIADO_POR, CRIADO_EM)
				VALUES (:r, :nome, :tipo, :tamanho, :conteudo, 'W', :u, :agora)`,
			{ replacements: { r: r.codigo, nome: anexo.nome, tipo: anexo.tipo, tamanho: anexo.tamanho, conteudo: anexo.conteudo, u: Number(req.userId) || 0, agora: servico.agora() }, transaction, type: QueryTypes.INSERT });
			anexoId = id;
		}
		const obs = texto(observacao).slice(0, 1000);
		await executar(`UPDATE ${T()} SET CONFIRMADO_POR = IF(SITUACAO = 'C', CONFIRMADO_POR, :por), SITUACAO = 'C', ANEXO_ID = IFNULL(:anexo, ANEXO_ID),
				DATA_RESPOSTA = IFNULL(DATA_RESPOSTA, :agora), RESPOSTA = IF(:obs = '', RESPOSTA, :obs), ALTERADO_POR = :u, ALTERADO_EM = :agora WHERE ID = :id`,
		{ por: anexo ? 'A' : 'M', anexo: anexoId, agora: servico.agora(), obs, u: Number(req.userId) || 0, id: termo.id }, transaction);
	});
	const depois = await lerTermo(termo.id);
	await registrarHistorico(req, r, resumoTermo(termo), resumoTermo(depois),
		`Retrabalho ${r.codigo}: termo de entrega nº ${termo.id} ${anexo ? `assinado anexado (${anexo.nome})` : 'confirmado manualmente'}`);
	const resolvido = await resolver(req, r, anexo ? 'termo de entrega assinado' : 'termo de entrega confirmado');
	return { termo: depois, resolvido, anexo_id: anexoId };
}

/* ---------------------------------------------------------------- resposta pelo WhatsApp (webhook) */

const SIM = new Set(['sim', 's', 'ok', 'okay', 'confirmo', 'confirmado', 'confirmada', 'recebi', 'recebido', 'recebida', 'certo', 'correto', 'tudo', 'perfeito', 'beleza', 'blz', 'positivo']);
// Palavras que indicam problema na entrega: com qualquer uma delas a resposta nunca confirma.
const PROBLEMA = /\b(nao|n|mas|porem|falt\w*|errad\w*|defeit\w*|risc\w*|quebr\w*|amass\w*|danific\w*|incomplet\w*|problema\w*|torto|torta|sujo|suja|pendente)\b/;
/** SIM quando a resposta começa por uma palavra de confirmação ("Sim", "Ok", "Recebi tudo certo") e não fala de problema. */
function classificar(textoResposta) {
	const t = String(textoResposta || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ').trim();
	if (!t || PROBLEMA.test(t)) return 'NAO';
	return SIM.has(t.split(' ')[0]) ? 'SIM' : 'NAO';
}

/** DDD + últimos 8 dígitos (o WhatsApp pode trazer o celular sem o 9 da frente). */
function chaveTelefone(tel) {
	const d = String(tel || '').replace(/\D/g, '').replace(/^55/, '');
	return d.length >= 10 ? `${d.slice(0, 2)}${d.slice(-8)}` : '';
}

/** Termo aguardando resposta da conversa (pela sessão do envio; sem ela, pelo celular), o mais recente. */
async function termoPendente(empresaId, msg) {
	const linhas = await consultar(`SELECT t.ID id, t.RETRABALHO retrabalho, t.CELULAR celular, t.CRIADO_POR criado_por, xe.SESSAO_ID sessao,
			DATE_FORMAT(t.DATA_ENVIO, '%Y-%m-%d %H:%i:%s') data_envio
		FROM ${T()} t LEFT JOIN ${PRI()}.xkeychat_envio xe ON xe.ID = t.ENVIO_ID
		WHERE t.FILIAL = :e AND t.SITUACAO = 'A' AND t.DATA_ENVIO >= DATE_SUB(NOW(), INTERVAL ${PRAZO_DIAS} DAY)
		ORDER BY t.DATA_ENVIO DESC, t.ID DESC LIMIT 200`, { e: Number(empresaId) || 0 }).catch(() => []);
	if (!linhas.length) return null;
	if (msg.sessionId) {
		const porSessao = linhas.find((l) => l.sessao && String(l.sessao) === String(msg.sessionId));
		if (porSessao) return porSessao;
	}
	const chave = chaveTelefone(msg.telefone);
	return chave ? linhas.find((l) => chaveTelefone(l.celular) === chave) || null : null;
}

async function avisar(usuarios, dados) {
	for (const u of [...new Set(usuarios.map(Number).filter(Boolean))]) {
		await notificacao.criar(u, dados).catch((e) => console.warn('Termo de entrega: notificação não gravada', e.message));
	}
}

/**
 * Evento MESSAGE_RECEIVED do webhook do XKEYchat. Devolve { passar: true } quando a mensagem não é resposta a um termo
 * (ou quando a confirmação de faturamento do app enviada ao mesmo contato é mais recente): o webhook segue para ela.
 */
async function processarWebhook(empresaId, corpo) {
	try {
		const msg = WhatsappAprovacao.extrairMensagem(corpo && corpo.content);
		if (!msg) return { passar: true };
		if (msg.direction && msg.direction !== 'TO_HUB') return { passar: true };
		const pendente = await termoPendente(empresaId, msg);
		if (!pendente) return { passar: true };
		const faturamento = await WhatsappAprovacao.envioPendente(empresaId, msg).catch(() => null);
		if (faturamento && String(faturamento.DATA_ENVIO || '') > pendente.data_envio) return { passar: true };

		if (!(await WhatsappAprovacao.reivindicar(msg.id, empresaId))) return { ignorado: 'mensagem já processada' };
		let confirmada;
		try {
			confirmada = await xkeychat.obterMensagem(empresaId, msg.id);
		} catch (erro) {
			if (erro.status === 404) return { ignorado: 'mensagem não encontrada no MaestriaTech Chat' };
			await WhatsappAprovacao.liberar(msg.id);
			return { erro: `não foi possível confirmar a mensagem no MaestriaTech Chat: ${erro.message}` };
		}
		if (!confirmada || String(confirmada.id || msg.id) !== msg.id) return { ignorado: 'mensagem diferente no MaestriaTech Chat' };
		if (confirmada.direction && confirmada.direction !== 'TO_HUB') return { ignorado: 'mensagem não foi enviada pelo contato (MaestriaTech Chat)' };
		return await aplicarResposta(pendente.id, String(confirmada.text ?? msg.text ?? ''), msg.id, confirmada.sessionId || msg.sessionId || null);
	} catch (erro) {
		console.error('Termo de entrega: erro no webhook', erro);
		return { erro: erro.message || String(erro) };
	}
}

/** Grava a resposta (SIM confirma e resolve; o resto deixa "Com problema" e avisa) e responde ao contato. */
async function aplicarResposta(termoId, textoResposta, mensagemId, sessaoId) {
	const antes = await lerTermo(termoId);
	if (!antes || antes.situacao_gravada !== 'A') return { ignorado: 'termo não está aguardando resposta' };
	const r = await servico.carregar(antes.retrabalho);
	if (!r) return { ignorado: 'retrabalho não existe mais' };
	const tipo = classificar(textoResposta);
	const nova = tipo === 'SIM' ? 'C' : 'D';
	const [, meta] = await executar(`UPDATE ${T()} SET SITUACAO = :s, CONFIRMADO_POR = IF(:s = 'C', 'W', NULL), RESPOSTA = :resp, RESPOSTA_MENSAGEM_ID = :m, DATA_RESPOSTA = :agora,
			ALTERADO_EM = :agora WHERE ID = :id AND SITUACAO = 'A'`,
	{ s: nova, resp: textoResposta.slice(0, 1000), m: mensagemId, agora: servico.agora(), id: termoId });
	const afetadas = typeof meta === 'number' ? meta : meta && meta.affectedRows;
	if (afetadas === 0) return { ignorado: 'termo já respondido' };
	const depois = await lerTermo(termoId);
	const req = reqSintetico(antes.criado_por);
	await registrarHistorico(req, r, resumoTermo(antes), resumoTermo(depois),
		`Retrabalho ${r.codigo}: termo de entrega nº ${termoId} ${nova === 'C' ? 'confirmado' : 'com problema'} pelo WhatsApp ${celularBr(antes.celular)}`);
	const valores = valoresDo(r, depois, '');
	let resolvido = false;
	if (nova === 'C') {
		resolvido = await resolver(req, r, `confirmado pelo WhatsApp ${celularBr(antes.celular)}`);
		await avisar([antes.criado_por], {
			tipo: 'RETRABALHO_TERMO', titulo: `Retrabalho ${r.codigo}: entrega confirmada`,
			mensagem: `${texto(antes.responsavel) || 'O responsável'} (${celularBr(antes.celular)}) confirmou o recebimento do retrabalho ${r.codigo}${resolvido ? '; o retrabalho passou para Resolvido' : ''}.`,
			link: `ppcp/reworks/view/${r.codigo}`, registroTabela: 'retrabalho', registroId: r.codigo,
		});
	} else {
		await avisar([antes.criado_por, r.criado_por], {
			tipo: 'RETRABALHO_TERMO', titulo: `Retrabalho ${r.codigo}: problema na entrega`,
			mensagem: `${texto(antes.responsavel) || 'O responsável'} (${celularBr(antes.celular)}) respondeu ao termo de entrega do retrabalho ${r.codigo}: "${textoResposta.slice(0, 300)}". O termo ficou "Com problema" e o retrabalho continua ${servico.SITUACOES[r.situacao] || r.situacao}.`,
			link: `ppcp/reworks/view/${r.codigo}`, registroTabela: 'retrabalho', registroId: r.codigo, situacao: 'E',
		});
	}
	try {
		await xkeychat.enviarTexto({ empresaId: r.filial, telefone: antes.celular, texto: preencher(nova === 'C' ? AGRADECIMENTO : RETORNO_PROBLEMA, valores), sessionId: sessaoId || undefined });
	} catch (erro) {
		console.warn('Termo de entrega: resposta ao contato não enviada', termoId, erro.message);
	}
	return { termo: termoId, situacao: nova, resolvido };
}

module.exports = {
	PRAZO_DIAS, FORMAS, SITUACOES, TEXTO_PADRAO, MENSAGEM_PADRAO, MARCADORES,
	painel, termos, lerTermo, termoDo, criar, reenviar, confirmar, pdf, nomeUsuario, processarWebhook, aplicarResposta,
	// puras (testes)
	classificar, chaveTelefone, preencher, valoresDo, celularBr, validar,
};
