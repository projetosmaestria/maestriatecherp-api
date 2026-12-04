const nodemailer = require('nodemailer');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const linkCalc = require('../../services/compras/cotacao_link');
const xkeychat = require('../../services/integracao/xkeychat');
const fila = require('../../services/integracao/xkeychat_fila');
const { smtpDaEmpresa } = require('../financeiro/faturamento_acoes');
const { interno: c } = require('./cotacao_compra');
const { interno: acoes } = require('./cotacao_compra_acoes');

/*
 * Compras > Cotações: link do fornecedor (lado do comprador, 029.03 Alterar).
 *
 *   POST /cotacoes_compra/:id/link/:fornecedor            gera o link (um novo invalida o anterior): devolve o token uma única
 *                                                         vez — o banco guarda só o SHA-256. O front (Quotations::link) cifra
 *                                                         o token com o CNPJ (chave LINK_PUBLICO_CHAVE do front) e monta a URL.
 *   POST /cotacoes_compra/:id/link/:fornecedor/envio      registra o envio (W WhatsApp, C link copiado, E e-mail por mailto:)
 *   POST /cotacoes_compra/:id/link/:fornecedor/whatsapp   envia o link pelo XKEYchat da empresa da cotação (fila de envios), quando
 *                                                         ativo; sem ele o front abre o WhatsApp Web (wa.me) e registra com /envio
 *   POST /cotacoes_compra/:id/link/:fornecedor/email      envia o link por e-mail pelo SMTP da empresa (o mesmo da NF-e), com
 *                                                         cópia para o comprador; sem SMTP, 422 com sem_smtp (o front usa mailto:)
 *   POST /cotacoes_compra/:id/link/:fornecedor/revogar    encerra o link
 *
 * Validade: até o prazo para resposta da cotação, com teto em cotacao_validade_link_dias (Empresas > Parâmetros da
 * empresa, até 60). Encerra também ao gerar orçamentos, cancelar ou tirar o fornecedor (cotacao_compra_acoes.js).
 * A página do fornecedor fica em cotacao_publica.js.
 */

const P = () => bancoEmpresa.prefixo();
const { consultar, executar, agora, dataHoraBr } = c;
const CANAIS = { W: 'WhatsApp', X: 'WhatsApp pelo MaestriaTech Chat', C: 'link copiado', E: 'e-mail' };
const LINK_FORMATO = /^https?:\/\/[^\s"'<>]{1,400}\/cotacao\/[A-Za-z0-9_-]{60,200}$/;

const codigoDe = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;
const escaparHtml = (t) => String(t ?? '').replace(/[&<>"']/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]));

function somarDias(dataHora, dias) {
	const d = new Date(`${dataHora.replace(' ', 'T')}`);
	d.setDate(d.getDate() + dias);
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * Confere permissão, cotação (visível, em aberto) e fornecedor (na cotação, sem orçamento). Responde e devolve null se
 * não puder; senão { k, f }.
 */
async function cotacaoEFornecedor(req, res, acao) {
	if (!(await c.exigir(req, res, 'alterar', acao))) return null;
	const codigo = codigoDe(req);
	const k = await c.carregar(codigo, { visivel: await c.visibilidade(req, 'c') });
	if (!k) { res.status(404).json({ message: 'Cotação de compra não encontrada.' }); return null; }
	const fornecedor = parseInt(req.params.fornecedor, 10) || 0;
	const f = k.fornecedores.find((x) => x.fornecedor === fornecedor);
	if (!f) { res.status(404).json({ message: 'Este fornecedor não está na cotação.' }); return null; }
	return { k, f };
}

function podeTerLink(res, k, f) {
	if (k.situacao !== 'EA') {
		res.status(409).json({ message: `A cotação ${k.codigo} não está em aberto (${k.situacao_nome}): os fornecedores não podem mais responder. Reabra a cotação para gerar um link novo.` });
		return false;
	}
	if (f.orcamento > 0) {
		res.status(409).json({ message: `${f.nome} já tem o orçamento ${f.orcamento} gerado por esta cotação: não precisa mais responder.` });
		return false;
	}
	if (k.prazo_resposta && `${k.prazo_resposta}:59` < agora().dataHora) {
		res.status(409).json({ message: `O prazo para resposta (${dataHoraBr(k.prazo_resposta)}) já passou. Altere o prazo em Editar antes de gerar o link.` });
		return false;
	}
	return true;
}

/** Mensagem padrão com os marcadores preenchidos ({link} fica para o front, que monta a URL). */
async function mensagemDoEnvio(k, f) {
	const regras = await c.regrasDaEmpresa(k.filial);
	const [e] = k.filial ? await consultar(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome
		FROM ${P()}_principal.empresas WHERE FILIAL = :filial`, { filial: k.filial }) : [];
	const empresa = (e && e.nome) || k.empresa || 'nossa empresa';
	return {
		regras,
		empresa,
		texto: linkCalc.preencherMensagem(regras.mensagem_envio, {
			fornecedor: f.nome, empresa, cotacao: k.codigo, prazo: k.prazo_resposta ? dataHoraBr(k.prazo_resposta) : 'o quanto antes',
		}),
	};
}

async function emailDoComprador(k) {
	if (!k.comprador_codigo) return '';
	const [v] = await consultar(`SELECT TRIM(EMAIL) email FROM ${P()}_publico.cad_vend WHERE CODIGO = :codigo`, { codigo: k.comprador_codigo });
	const email = String((v && v.email) || '').split(/[;,\s]+/)[0];
	return linkCalc.EMAIL_VALIDO.test(email) ? email : '';
}

/** POST /cotacoes_compra/:id/link/:fornecedor — gera um link novo (invalida o anterior). */
async function gerar(req, res) {
	try {
		const ok = await cotacaoEFornecedor(req, res, 'gerar o link da cotação para o fornecedor');
		if (!ok) return;
		const { k, f } = ok;
		if (!podeTerLink(res, k, f)) return;
		const { regras, texto, empresa } = await mensagemDoEnvio(k, f);
		const token = linkCalc.gerarToken();
		const hash = linkCalc.hashToken(token);
		const criado = agora().dataHora;
		const expira = somarDias(criado, regras.validade_link_dias);
		const usuario = Number(req.userId) || 0;
		const p = `${P()}_principal`;
		await db_principal.transaction(async (transaction) => {
			const [trava] = await consultar(`SELECT SITUACAO s FROM ${p}.cad_cota WHERE CODIGO = :codigo FOR UPDATE`, { codigo: k.codigo }, transaction);
			if (!trava || trava.s !== 'EA') throw Object.assign(new Error('fechada'), { status: 409 });
			await executar(`INSERT INTO ${p}.cotacao_fornecedor_resposta (COTACAO, FORNECEDOR, TOKEN_HASH, LINK_CRIADO_EM, LINK_CRIADO_POR, LINK_EXPIRA_EM, SITUACAO)
				VALUES (:codigo, :fornecedor, :hash, :criado, :usuario, :expira, 'N')
				ON DUPLICATE KEY UPDATE TOKEN_HASH = VALUES(TOKEN_HASH), LINK_CRIADO_EM = VALUES(LINK_CRIADO_EM), LINK_CRIADO_POR = VALUES(LINK_CRIADO_POR),
					LINK_EXPIRA_EM = VALUES(LINK_EXPIRA_EM), LINK_REVOGADO_EM = NULL, SITUACAO = IF(SITUACAO = 'X', 'N', SITUACAO)`,
			{ codigo: k.codigo, fornecedor: f.fornecedor, hash, criado, usuario, expira }, transaction);
		});
		const validade = k.prazo_resposta && `${k.prazo_resposta}:00` < expira ? `${k.prazo_resposta}:00` : expira;
		await auditoria.registrar(req, {
			...c.LOG, registroId: k.codigo, acao: 'A', descricao: `link gerado para ${f.fornecedor} - ${f.nome}`,
			rotulos: { link: `Link de ${f.nome}` },
			antes: { link: f.link.ativo ? `ativo até ${dataHoraBr(f.link.expira_em)} (substituído)` : '' },
			depois: { link: `novo link, válido até ${dataHoraBr(validade)}` },
		});
		res.status(201).json({
			message: f.link.ativo ? `Novo link gerado para ${f.nome}. O link anterior deixou de funcionar.` : `Link gerado para ${f.nome}.`,
			// Mostrado só agora (o banco guarda o hash). Dentro de um objeto: o filtro de credenciais (utils/credenciais.js)
			// tira das respostas os campos de texto com "token" no nome
			link: { codigo: token },
			expira_em: validade.slice(0, 16),
			substituiu: !!f.link.ativo,
			mensagem: texto,
			empresa,
			fornecedor: {
				codigo: f.fornecedor, nome: f.nome, email: linkCalc.EMAIL_VALIDO.test(String(f.email || '').split(/[;,\s]+/)[0]) ? String(f.email).split(/[;,\s]+/)[0] : '',
				celular: f.celular || '', whatsapp: linkCalc.celularWhatsapp(f.celular),
			},
			comprador_email: await emailDoComprador(k),
			// Caminho do WhatsApp: pelo XKEYchat da empresa (fila de envios) ou, sem ele, o WhatsApp Web (wa.me)
			xkeychat: !!(k.filial && (await xkeychat.ativo(k.filial))),
		});
	} catch (erro) {
		if (erro.status === 409) return res.status(409).json({ message: 'A cotação não está mais em aberto.' });
		console.error('Erro ao gerar o link da cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao gerar o link do fornecedor.' });
	}
}

/** Grava o envio (canal e destinatário) e passa "não enviado" para "enviado". */
async function gravarEnvio(req, k, f, canal, para) {
	const p = `${P()}_principal`;
	await executar(`UPDATE ${p}.cotacao_fornecedor_resposta SET ENVIADO_EM = :agora, ENVIADO_POR = :usuario, ENVIADO_CANAL = :canal, ENVIADO_PARA = :para,
		SITUACAO = IF(SITUACAO = 'N', 'E', SITUACAO) WHERE COTACAO = :codigo AND FORNECEDOR = :fornecedor AND TOKEN_HASH IS NOT NULL`,
	{ agora: agora().dataHora, usuario: Number(req.userId) || 0, canal, para: String(para || '').slice(0, 255), codigo: k.codigo, fornecedor: f.fornecedor });
	await auditoria.registrar(req, {
		...c.LOG, registroId: k.codigo, acao: 'A', descricao: `link enviado para ${f.fornecedor} - ${f.nome}`,
		rotulos: { envio: `Envio do link para ${f.nome}` },
		antes: { envio: f.link.enviado_em ? `${dataHoraBr(f.link.enviado_em)} (${CANAIS[f.link.enviado_canal] || ''})` : '' },
		depois: { envio: `${dataHoraBr(agora().dataHora)} (${CANAIS[canal]}${para ? ` para ${para}` : ''})` },
	});
}

/**
 * POST /cotacoes_compra/:id/link/:fornecedor/whatsapp — { link, para } — envia o link pelo XKEYchat da empresa da cotação:
 * a mensagem padrão (Empresas > Parâmetros da empresa) com o link entra na fila de envios (origem "cotacao", fornecedor no
 * envio) e sai sem esperar; o atendente é o do comprador (cad_vend.HELENA_ID), para a resposta cair com ele. Fornecedor não
 * tem "não receber WhatsApp" (o opt-out é só do cliente). Depois de enviado, o histórico do envio guarda o texto sem o link.
 * Sem o XKEYchat ativo: 409 com sem_xkeychat (o front abre o WhatsApp Web).
 */
async function whatsapp(req, res) {
	try {
		const ok = await cotacaoEFornecedor(req, res, 'enviar o link da cotação ao fornecedor');
		if (!ok) return;
		const { k, f } = ok;
		if (!podeTerLink(res, k, f)) return;
		if (!f.link.ativo) return res.status(409).json({ message: `${f.nome} não tem link ativo. Gere o link antes de enviar.` });
		if (!k.filial || !(await xkeychat.ativo(k.filial))) {
			return res.status(409).json({ message: `O MaestriaTech Chat não está ativo para a empresa ${k.filial || 'da cotação'}: o envio abre o WhatsApp Web.`, sem_xkeychat: true });
		}
		const link = String((req.body && req.body.link) || '').trim();
		if (!LINK_FORMATO.test(link)) return res.status(422).json({ message: 'Link da cotação inválido. Gere o link de novo.' });
		const telefone = xkeychat.telefone((req.body && req.body.para) || f.celular);
		if (!telefone) return res.status(422).json({ message: `${f.nome} não tem celular válido no cadastro (DDD + número). Corrija o celular do fornecedor ou envie por e-mail.`, erros: ['Celular do fornecedor inválido ou vazio.'] });

		const { texto } = await mensagemDoEnvio(k, f);
		let mensagem = linkCalc.preencherMensagem(texto, { link });
		if (!mensagem.includes(link)) mensagem = `${mensagem.trim()}\n${link}`;
		const [r] = await fila.enfileirar([{
			empresaId: k.filial, origem: 'cotacao', registroTabela: 'cad_cota', registroId: k.codigo, fornecedorId: f.fornecedor,
			destinatario: f.nome, telefone, texto: mensagem, opcoes: { vendedor: k.comprador_codigo || 0, ocultar_links: true },
		}], { usuarioId: req.userId });
		if (!r || r.situacao !== 'PENDENTE') return res.status(422).json({ message: (r && r.motivo) || 'O MaestriaTech Chat não aceitou o envio.' });
		fila.processarAgora(r.ids || [r.id]);
		await gravarEnvio(req, k, f, 'X', telefone);
		res.json({
			message: `Link na fila de envio do MaestriaTech Chat para ${f.nome} (${telefone}). Acompanhe em Integrações > Envios do MaestriaTech Chat.`,
			envio: r.id, para: telefone, xkeychat: true,
		});
	} catch (erro) {
		console.error('Erro ao enviar o link da cotação pelo MaestriaTech Chat:', erro);
		res.status(500).json({ message: 'Erro ao enviar o link pelo MaestriaTech Chat.' });
	}
}

/** POST /cotacoes_compra/:id/link/:fornecedor/envio — { canal: W|C|E, para } (WhatsApp aberto, link copiado ou mailto:). */
async function envio(req, res) {
	try {
		const ok = await cotacaoEFornecedor(req, res, 'enviar o link da cotação ao fornecedor');
		if (!ok) return;
		const { k, f } = ok;
		if (!podeTerLink(res, k, f)) return;
		if (!f.link.ativo) return res.status(409).json({ message: `${f.nome} não tem link ativo. Gere o link antes de enviar.` });
		const canal = String((req.body && req.body.canal) || '').toUpperCase();
		if (!CANAIS[canal]) return res.status(422).json({ message: 'Canal de envio inválido.' });
		const para = String((req.body && req.body.para) || '').replace(/[^\d\s()+@._a-zA-Z-]/g, '').trim().slice(0, 255);
		await gravarEnvio(req, k, f, canal, para);
		res.json({ message: 'Envio registrado.' });
	} catch (erro) {
		console.error('Erro ao registrar o envio do link da cotação:', erro);
		res.status(500).json({ message: 'Erro ao registrar o envio do link.' });
	}
}

/**
 * POST /cotacoes_compra/:id/link/:fornecedor/email — { link, para } — envia o link pelo SMTP da empresa da cotação (o
 * mesmo da NF-e, Empresa > E-mail no desktop), com cópia para o comprador. Sem SMTP configurado: 422 com sem_smtp,
 * assunto e corpo, para o front abrir o mailto:.
 */
async function email(req, res) {
	try {
		const ok = await cotacaoEFornecedor(req, res, 'enviar o link da cotação ao fornecedor');
		if (!ok) return;
		const { k, f } = ok;
		if (!podeTerLink(res, k, f)) return;
		if (!f.link.ativo) return res.status(409).json({ message: `${f.nome} não tem link ativo. Gere o link antes de enviar.` });
		const link = String((req.body && req.body.link) || '').trim();
		if (!LINK_FORMATO.test(link)) return res.status(422).json({ message: 'Link da cotação inválido. Gere o link de novo.' });
		const para = [...new Set(String((req.body && req.body.para) || f.email || '').split(/[;,\s]+/).map((t) => t.trim()).filter(Boolean))];
		const erros = [];
		if (!para.length) erros.push(`${f.nome} não tem e-mail no cadastro: informe o e-mail.`);
		const invalidos = para.filter((e) => !linkCalc.EMAIL_VALIDO.test(e));
		if (invalidos.length) erros.push(`E-mail inválido: ${invalidos.join(', ')}.`);
		if (para.length > 5) erros.push('Informe no máximo 5 destinatários.');
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });

		const { texto, empresa } = await mensagemDoEnvio(k, f);
		const mensagem = linkCalc.preencherMensagem(texto, { link });
		const assunto = `Cotação de compra nº ${k.codigo} - ${empresa}`;
		const smtp = k.filial ? await smtpDaEmpresa(k.filial) : { erro: 'A cotação não tem empresa.' };
		if (smtp.erro) {
			return res.status(422).json({
				message: 'A empresa da cotação não tem o envio de e-mail configurado no MaestriaTech desktop (Empresa > E-mail: servidor, porta, usuário e senha).',
				sem_smtp: true, assunto, corpo: mensagem, para: para.join(','),
			});
		}

		const copia = await emailDoComprador(k);
		const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2a37;line-height:1.5">
			${escaparHtml(mensagem).replace(escaparHtml(link), '').split(/\n+/).map((l) => `<p style="margin:0 0 10px">${l}</p>`).join('')}
			<p style="margin:16px 0"><a href="${escaparHtml(link)}" style="background:#375265;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">Responder a cotação</a></p>
			<p style="margin:0;color:#5b6b7c;font-size:12px">Se o botão não abrir, copie este endereço no navegador:<br>${escaparHtml(link)}</p>
			<p style="margin:12px 0 0;color:#5b6b7c;font-size:12px">O link é pessoal: não encaminhe a outras pessoas.</p></div>`;
		try {
			await nodemailer.createTransport(smtp.transporte).sendMail({
				from: smtp.de, to: para.join(', '), cc: copia && !para.includes(copia) ? copia : undefined, replyTo: copia || undefined,
				subject: assunto, text: mensagem, html,
			});
		} catch (erroEnvio) {
			console.error('E-mail do link da cotação:', erroEnvio.message);
			return res.status(502).json({ message: `O servidor de e-mail da empresa não aceitou o envio: ${erroEnvio.message}. Confira a configuração em Empresa > E-mail no MaestriaTech desktop.` });
		}
		await gravarEnvio(req, k, f, 'E', para.join(', '));
		res.json({ message: `Link enviado por e-mail para ${para.join(', ')}${copia && !para.includes(copia) ? ` (cópia para ${copia})` : ''}.`, para, copia: copia || null });
	} catch (erro) {
		console.error('Erro ao enviar o link da cotação por e-mail:', erro);
		res.status(500).json({ message: 'Erro ao enviar o link por e-mail.' });
	}
}

/** POST /cotacoes_compra/:id/link/:fornecedor/revogar — encerra o link (o fornecedor vê "link inválido"). */
async function revogar(req, res) {
	try {
		const ok = await cotacaoEFornecedor(req, res, 'revogar o link da cotação');
		if (!ok) return;
		const { k, f } = ok;
		if (!f.link.ativo) return res.status(409).json({ message: `${f.nome} não tem link ativo.` });
		await db_principal.transaction((transaction) => acoes.encerrarLinks(k.codigo, transaction, [f.fornecedor]));
		await auditoria.registrar(req, {
			...c.LOG, registroId: k.codigo, acao: 'A', descricao: `link revogado de ${f.fornecedor} - ${f.nome}`,
			rotulos: { link: `Link de ${f.nome}` }, antes: { link: `ativo até ${dataHoraBr(f.link.expira_em)}` }, depois: { link: 'revogado' },
		});
		res.json({ message: `Link de ${f.nome} revogado. Para ele responder de novo, gere um link novo.` });
	} catch (erro) {
		console.error('Erro ao revogar o link da cotação:', erro);
		res.status(500).json({ message: 'Erro ao revogar o link.' });
	}
}

module.exports = { gerar, envio, email, whatsapp, revogar };
