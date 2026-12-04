const Sequelize = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const email = require('../../utils/email_financeiro');
const xkeychat = require('../../services/integracao/xkeychat');
const fila = require('../../services/integracao/xkeychat_fila');
const cobrancaWhats = require('../../services/integracao/xkeychat_cobranca');
const carta = require('../../services/financeiro/cobranca/carta');
const dados = require('../../services/financeiro/cobranca/dados');
const boletoPdf = require('../../services/financeiro/cobranca/boleto_pdf');
const cobranca = require('./cobranca');
const acoes = require('./cobranca_acoes');

/*
 * Financeiro > Recebimentos > Cobranças: carta de cobrança e boleto (2ª via) por e-mail ou WhatsApp.
 * Desktop: ImprimeDuplicatas (Opcao_CartaCobranca, Opcao_CartaCobrancaWhats, Opcao_BoletoBancario,
 * Opcao_BoletoBancarioWhats) e FuncoesFinanceiro (enviarBoletoPorEmail, inserirHistoricoDeCobranca).
 *
 * - E-mail pelo servidor do financeiro da empresa (utils/email_financeiro.js); WhatsApp pelo XKEYchat da empresa do título
 *   (fila services/integracao/xkeychat_fila.js: a mensagem vai para a fila na hora e é enviada sem esperar; a situação
 *   aparece em Integrações > Envios do XKEYchat). Cliente com "Não receber mensagens por WhatsApp" não recebe.
 * - Um envio por título, como o desktop; o assunto é "Documento <documento>".
 * - Limite por envio: parâmetro do sistema ENVIO_MAX_SIMULTANEIO_EMAIL (Parâmetros > E-mail no desktop).
 * - O que é gravado (e-mail: só quando o envio dá certo; WhatsApp: quando entra na fila — DATA_ENVIADO e o STATUS de
 *   ct_receb_envios são preenchidos pela fila quando o XKEYchat aceita a mensagem):
 *     carta: ct_receb.DATA_ULTIMA_COBRANCA = hoje e cobranca_conta_receber (ENVIO_ID 0 = enviada pela tela);
 *     boleto por e-mail: DATA_ENVIO_BOLETO_EMAIL, STATUS_ENVIO_EMAIL = 'ENVIADO' e IMPRESSO = 'S';
 *     boleto por WhatsApp: ct_receb_envios (TIPO WHATSAPP) e IMPRESSO = 'S';
 *     boleto: histórico de cobrança (hist_cob) quando a empresa tem HISTORICO_COBRANCA_AUTOMATICO = 'S'.
 * - Boleto por e-mail exige também 033.20 (Faturamento > Enviar e-mail), como o desktop.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: Sequelize.QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ').slice(0, 19);
const LIMITE_LOTE = 100;
const { nomeTitulo } = acoes._interno;

const PERMISSAO_EMAIL_BOLETO = {
	codigo: '033.20',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Faturamento &gt; 033 - Faturamento &gt; Marcar Enviar e-mail (033.20)',
};

/** Limite de envios por vez do desktop (0 = sem limite, além do teto do SAX Web). */
async function limiteEnvio() {
	const [p] = await consultar(`SELECT ENVIO_MAX_SIMULTANEIO_EMAIL v FROM ${PRI()}.parametros LIMIT 1`).catch(() => [null]);
	const v = n(p && p.v);
	return v > 0 ? Math.min(v, LIMITE_LOTE) : LIMITE_LOTE;
}

async function historicoAutomatico(filial) {
	const [e] = await consultar(`SELECT HISTORICO_COBRANCA_AUTOMATICO v FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: filial }).catch(() => [null]);
	return t(e && e.v).toUpperCase() === 'S';
}

async function gravarHistorico(req, codigo, texto) {
	const momento = agora();
	await db_financeiro.query(`INSERT INTO ${FIN()}.hist_cob (CODIGO_CR, DATA_LANCAMENTO, HORA_LANCAMENTO, historico_cobranca, COD_USUARIO)
		VALUES (:codigo, :data, :hora, :texto, :usuario)`, { replacements: { codigo, data: momento.slice(0, 10), hora: momento.slice(11), texto, usuario: n(req.userId) } });
}

/** Lê e confere o modelo de carta para o canal; devolve o modelo ou { erro }. */
async function modeloParaEnvio(id, canal, filiais) {
	const m = await carta.modelo(id);
	if (!m) return { erro: 'Modelo de carta de cobrança não encontrado.' };
	if (m.ativo === false) return { erro: `O modelo "${m.descricao}" está inativo. Escolha um modelo ativo (ou reative-o em Financeiro > Modelos de carta de cobrança).` };
	if (!t(m.texto)) return { erro: `O modelo "${m.descricao}" está vazio. Preencha o texto em Financeiro > Modelos de carta de cobrança.` };
	if (!carta.FORMATOS_WEB.includes(m.formato)) return { erro: `O modelo "${m.descricao}" é do formato ${m.formato_nome}, que o MaestriaTech não envia.` };
	if (canal === 'whatsapp' && !carta.FORMATOS_WHATSAPP.includes(m.formato)) return { erro: `O modelo "${m.descricao}" é de e-mail (HTML). Para WhatsApp, escolha um modelo de WhatsApp.` };
	if (canal === 'email' && m.modelo_aprovado) return { erro: `O modelo "${m.descricao}" é um modelo aprovado do MaestriaTech Chat (só WhatsApp). Para e-mail, escolha um modelo de e-mail ou de texto.` };
	const outras = [...new Set(filiais.filter((f) => f !== m.filial))];
	if (outras.length) return { erro: `O modelo "${m.descricao}" é da empresa ${m.filial} e há títulos da empresa ${outras.join(', ')}. Envie cada empresa com um modelo dela.` };
	return m;
}

/** Corpo do e-mail do modelo: HTML como está; texto simples vira HTML com as quebras de linha. */
const htmlDoTexto = (texto) => `<div style="white-space:pre-line;font-family:Arial,sans-serif;font-size:14px">${String(texto).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</div>`;

/** Conferências comuns e a lista de títulos do lote; responde o erro e devolve null. */
async function prepararLote(req, res, canal) {
	if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.acessar))) return null;
	if (!['email', 'whatsapp'].includes(canal)) { res.status(422).json({ message: 'Escolha o envio por e-mail ou por WhatsApp.' }); return null; }
	const limite = await limiteEnvio();
	const codigos = (req.body && req.body.codigos) || [];
	const qtd = Array.isArray(codigos) ? codigos.length : String(codigos).split(',').filter(Boolean).length;
	if (qtd > limite) {
		res.status(422).json({ message: `O limite de envio por vez é de ${limite} títulos (parâmetro do sistema "envio máximo simultâneo de e-mail"). Selecione até ${limite} e envie de novo.`, limite });
		return null;
	}
	const titulos = await cobranca.titulosDaSelecao(req, res, codigos, limite);
	if (!titulos) return null;
	if (canal === 'whatsapp') {
		const inativas = [];
		for (const f of [...new Set(titulos.map((x) => n(x.filial)))]) if (!(await xkeychat.ativo(f))) inativas.push(f);
		if (inativas.length) {
			res.status(422).json({ message: `O envio por WhatsApp usa o MaestriaTech Chat, que não está ativo para a empresa ${inativas.join(', ')} (Parâmetros > Integrações > MaestriaTech Chat).` });
			return null;
		}
	}
	return { titulos, limite };
}

/** Contato do título para o canal ('' quando não tem). */
function contato(titulo, apoio, canal) {
	const c = apoio.clientes.get(n(titulo.cliente)) || {};
	if (canal === 'email') return String(c.email_cobranca || '').split(/[;,\s]+/).map(t).filter((e) => email.EMAIL_VALIDO.test(e)).join(', ');
	return xkeychat.telefone(c.celular);
}

function resposta(res, enviados, falhas, objeto) {
	const a = objeto === 'carta' ? 'a' : 'o';
	const partes = [];
	if (enviados.length) partes.push(`${enviados.length === 1 ? `1 ${objeto} enviad${a}` : `${enviados.length} ${objeto}s enviad${a}s`}.`);
	if (falhas.length) partes.push(`${falhas.length === 1 ? `1 não foi enviad${a}` : `${falhas.length} não foram enviad${a}s`}.`);
	res.status(enviados.length ? 200 : 422).json({ message: partes.join(' '), enviados, falhas });
}

/**
 * Cobrança por WhatsApp (carta ou boleto) pelo XKEYchat: um envio por título na fila, sem esperar. Grava na hora o que
 * o desktop grava (cobranca_conta_receber / ct_receb_envios "AGUARDANDO", última cobrança, impresso, histórico); a fila
 * completa a data de envio quando o XKEYchat aceita a mensagem. Responde enviados (na fila) e falhas (com o motivo).
 */
async function enviarPeloXkeychat(req, res, { titulos, apoio, modelo, anexarBoleto, objeto, origem }) {
	const enviados = [];
	const falhas = [];
	const historico = new Map();
	const hoje = agora().slice(0, 10);
	const ids = [];
	for (const x of titulos) {
		const { item, motivo } = await cobrancaWhats.itemDaCobranca({ titulos: [x], modelo, anexarBoleto, origem, apoio });
		if (motivo) { falhas.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), motivo }); continue; }
		if (anexarBoleto && !item.arquivo) { falhas.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), motivo: modelo && modelo.modelo_aprovado && !modelo.anexo_boleto ? `o modelo aprovado "${modelo.descricao}" não leva anexo; escolha um modelo com o boleto` : (dados.motivoSemBoleto(x) || 'título sem boleto') }); continue; }
		const momento = agora();
		const registros = {};
		const [r] = await fila.enfileirar([item], { usuarioId: req.userId });
		if (r.situacao !== 'PENDENTE') { falhas.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), motivo: r.motivo, bloqueado: r.situacao === 'BLOQUEADO' }); continue; }
		ids.push(...(r.ids || [r.id]));
		const destino = xkeychat.telefone(item.telefone);
		if (objeto === 'carta') {
			await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET DATA_ULTIMA_COBRANCA = :hoje WHERE CODIGO = :c`, { replacements: { hoje, c: n(x.codigo) } });
			const [idCob] = await db_financeiro.query(`INSERT INTO ${FIN()}.cobranca_conta_receber (CONTA_RECEBER_ID, ENVIO_ID, MENSAGEM, DATA_ENVIADO, DATA_CADASTRO, CARTA_COBRANCA_ID, DESCRICAO_PARAMETRO_COBRANCA)
				VALUES (:c, 0, :mensagem, NULL, :momento, :carta, '')`, { replacements: { c: n(x.codigo), mensagem: String(item.texto || '').slice(0, 60000), momento, carta: modelo.id } });
			registros.cobranca_conta_receber = n(idCob);
		} else {
			await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET IMPRESSO = 'S' WHERE CODIGO = :c`, { replacements: { c: n(x.codigo) } });
			const [idEnv] = await db_financeiro.query(`INSERT INTO ${FIN()}.ct_receb_envios (CT_RECEB_ID, CARTA_COBRANCA_ID, DATA_ENVIO, HORA_ENVIO, TIPO, CONTATO, STATUS, data_cadastro, hora_cadastro)
				VALUES (:c, :carta, :data, :hora, 'WHATSAPP', :contato, 'AGUARDANDO', :data, :hora)`, { replacements: { c: n(x.codigo), carta: modelo ? modelo.id : 0, data: momento.slice(0, 10), hora: momento.slice(11), contato: destino } });
			registros.ct_receb_envios = n(idEnv);
			if (!historico.has(n(x.filial))) historico.set(n(x.filial), await historicoAutomatico(n(x.filial)));
			if (historico.get(n(x.filial))) await gravarHistorico(req, n(x.codigo), 'O BOLETO FOI ENVIADO POR WHATSAPP');
		}
		// A fila marca os registros quando o XKEYchat aceitar a mensagem (último envio do título: o anexo, se houver)
		const ultimo = (r.ids || [r.id]).slice(-1)[0];
		await db_financeiro.query(`UPDATE ${PRI()}.xkeychat_envio SET OPCOES = :o WHERE ID = :id`, { replacements: { id: ultimo, o: JSON.stringify({ ...(item.opcoes || {}), registros }) } });
		await auditoria.registrar(req, {
			tabela: 'ct_receb', entidade: 'Conta a receber', registroId: x.codigo, acao: 'A',
			rotulos: objeto === 'carta' ? { carta_cobranca: 'Carta de cobrança enviada', data_ultima_cobranca: 'Última cobrança' } : { boleto_enviado: 'Boleto enviado' },
			antes: objeto === 'carta' ? { carta_cobranca: '', data_ultima_cobranca: dados.dataIso(x.data_ultima_cobranca) || '' } : { boleto_enviado: '' },
			depois: objeto === 'carta'
				? { carta_cobranca: `${modelo.id}/${modelo.descricao} por WhatsApp (MaestriaTech Chat) para ${destino}`, data_ultima_cobranca: hoje }
				: { boleto_enviado: `2ª via por WhatsApp (MaestriaTech Chat) para ${destino}${modelo ? ` (modelo ${modelo.id}/${modelo.descricao})` : ''}` },
			descricao: `doc. ${t(x.documento)} - Cobranças`,
		});
		enviados.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), para: destino, envio: r.id });
	}
	if (ids.length) fila.processarAgora(ids);
	const a = objeto === 'carta' ? 'a' : 'o';
	const partes = [];
	if (enviados.length) partes.push(`${enviados.length === 1 ? `1 ${objeto} na fila de envio do MaestriaTech Chat` : `${enviados.length} ${objeto}s na fila de envio do MaestriaTech Chat`} (acompanhe em Integrações > Envios do MaestriaTech Chat).`);
	if (falhas.length) partes.push(`${falhas.length === 1 ? `1 não será enviad${a}` : `${falhas.length} não serão enviad${a}s`}.`);
	res.status(enviados.length ? 200 : 422).json({ message: partes.join(' '), enviados, falhas, xkeychat: true });
}

/** GET /cobranca/cartas?filial= — modelos de carta de cobrança da empresa. */
module.exports.cartas = async function (req, res) {
	try {
		if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.acessar))) return;
		res.json({ data: await carta.modelos(n(req.query.filial)), limite: await limiteEnvio(), whatsapp: await xkeychat.ativo(n(req.query.filial)) });
	} catch (erro) {
		console.error('Modelos de carta de cobrança:', erro);
		res.status(500).json({ message: 'Erro ao carregar os modelos de carta de cobrança.' });
	}
};

/** POST /cobranca/carta/previa { codigos, carta } — texto da carta dos primeiros títulos (até 10). */
module.exports.previa = async function (req, res) {
	try {
		if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.acessar))) return;
		const titulos = await cobranca.titulosDaSelecao(req, res, ((req.body && req.body.codigos) || []).slice(0, 10), 10);
		if (!titulos) return;
		const m = await carta.modelo(req.body.carta);
		if (!m) return res.status(422).json({ message: 'Escolha o modelo de carta de cobrança.' });
		if (!t(m.texto)) return res.status(422).json({ message: `O modelo "${m.descricao}" está vazio. Preencha o texto em Financeiro > Modelos de carta de cobrança.` });
		const apoio = await dados.apoio(titulos);
		const lista = [];
		const bloqueados = await fila.clientesBloqueados(titulos.map((x) => x.cliente));
		for (const x of titulos) {
			const texto = m.modelo_aprovado
				? `Modelo aprovado do MaestriaTech Chat: ${m.template_nome || m.template_id}\n${Object.entries(await carta.parametrosDoModelo(m, x)).map(([k, v]) => `${k}: ${v}`).join('\n')}`
				: await carta.cartaDoTitulo(m, x);
			const c = apoio.clientes.get(n(x.cliente)) || {};
			lista.push({
				codigo: helper.verificarCodificarPk(x.codigo), titulo: nomeTitulo(x), cliente: t(c.nome) || t(c.apelido),
				email: contato(x, apoio, 'email'), celular: t(c.celular), formato: m.formato, nao_receber_whatsapp: bloqueados.has(n(x.cliente)),
				html: m.formato === 'EMAIL_HTML' ? texto : htmlDoTexto(texto),
			});
		}
		res.json({ modelo: { id: m.id, descricao: m.descricao, formato: m.formato, formato_nome: m.formato_nome }, data: lista });
	} catch (erro) {
		console.error('Prévia da carta de cobrança:', erro);
		res.status(500).json({ message: 'Erro ao montar a carta de cobrança.' });
	}
};

/** POST /cobranca/carta/enviar { codigos, carta, canal: email|whatsapp } */
module.exports.enviarCarta = async function (req, res) {
	try {
		const canal = t(req.body && req.body.canal);
		const lote = await prepararLote(req, res, canal);
		if (!lote) return;
		const { titulos } = lote;
		const m = await modeloParaEnvio(req.body.carta, canal, titulos.map((x) => n(x.filial)));
		if (m.erro) return res.status(422).json({ message: m.erro });
		const apoio = await dados.apoio(titulos);
		const smtps = new Map();
		const enviados = [];
		const falhas = [];
		const hoje = agora().slice(0, 10);

		if (canal === 'whatsapp') return enviarPeloXkeychat(req, res, { titulos, apoio, modelo: m, anexarBoleto: false, objeto: 'carta', origem: 'cobranca_carta' });

		for (const x of titulos) {
			const destino = contato(x, apoio, canal);
			if (!destino) { falhas.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), motivo: canal === 'email' ? 'cliente sem e-mail válido no cadastro' : 'cliente sem celular no cadastro' }); continue; }
			const texto = await carta.cartaDoTitulo(m, x);
			let r;
			if (canal === 'email') {
				if (!smtps.has(n(x.filial))) smtps.set(n(x.filial), await email.smtpFinanceiro(n(x.filial)));
				const smtp = smtps.get(n(x.filial));
				if (smtp.erro) { falhas.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), motivo: smtp.erro }); continue; }
				r = await email.enviar(smtp, { para: destino, assunto: `Documento ${t(x.documento)}`, ...(m.formato === 'EMAIL_HTML' ? { html: texto } : { texto }) });
			}
			if (!r.ok) { falhas.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), motivo: r.erro }); continue; }

			const momento = agora();
			await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET DATA_ULTIMA_COBRANCA = :hoje WHERE CODIGO = :c`, { replacements: { hoje, c: n(x.codigo) } });
			await db_financeiro.query(`INSERT INTO ${FIN()}.cobranca_conta_receber (CONTA_RECEBER_ID, ENVIO_ID, MENSAGEM, DATA_ENVIADO, DATA_CADASTRO, CARTA_COBRANCA_ID, DESCRICAO_PARAMETRO_COBRANCA)
				VALUES (:c, 0, :mensagem, :momento, :momento, :carta, '')`, { replacements: { c: n(x.codigo), mensagem: texto.slice(0, 60000), momento, carta: m.id } });
			await auditoria.registrar(req, {
				tabela: 'ct_receb', entidade: 'Conta a receber', registroId: x.codigo, acao: 'A',
				rotulos: { carta_cobranca: 'Carta de cobrança enviada', data_ultima_cobranca: 'Última cobrança' },
				antes: { carta_cobranca: '', data_ultima_cobranca: dados.dataIso(x.data_ultima_cobranca) || '' },
				depois: { carta_cobranca: `${m.id}/${m.descricao} por ${canal === 'email' ? 'e-mail' : 'WhatsApp'} para ${destino}`, data_ultima_cobranca: hoje },
				descricao: `doc. ${t(x.documento)} - Cobranças`,
			});
			enviados.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), para: destino });
		}
		resposta(res, enviados, falhas, 'carta');
	} catch (erro) {
		console.error('Envio da carta de cobrança:', erro);
		res.status(500).json({ message: 'Erro ao enviar a carta de cobrança.' });
	}
};

/** POST /cobranca/boleto/enviar { codigos, canal: email|whatsapp, carta? } — 2ª via do boleto em PDF com o texto do modelo. */
module.exports.enviarBoleto = async function (req, res) {
	try {
		const canal = t(req.body && req.body.canal);
		if (canal === 'email' && !(await helper.verificarPermissao(PERMISSAO_EMAIL_BOLETO.codigo, req.userId))) {
			if (!(await cobranca.exigir(req, res, cobranca.PERMISSAO.acessar))) return;
			return res.status(403).json({ message: `Você não tem permissão para enviar o boleto por e-mail.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSAO_EMAIL_BOLETO.caminho}</small>`, permissao: PERMISSAO_EMAIL_BOLETO.codigo });
		}
		const lote = await prepararLote(req, res, canal);
		if (!lote) return;
		const r0 = await acoes._interno.boletosDaSelecao(req, res, lote.titulos.map((x) => n(x.codigo)));
		if (!r0) return;
		const { titulos, boletos, apoio } = r0;
		let m = null;
		if (n(req.body.carta)) {
			m = await modeloParaEnvio(req.body.carta, canal, titulos.map((x) => n(x.filial)));
			if (m.erro) return res.status(422).json({ message: m.erro });
		}
		if (canal === 'whatsapp') return enviarPeloXkeychat(req, res, { titulos, apoio, modelo: m, anexarBoleto: true, objeto: 'boleto', origem: 'cobranca_boleto' });
		const smtps = new Map();
		const historico = new Map();
		const enviados = [];
		const falhas = [];

		for (let i = 0; i < titulos.length; i++) {
			const x = titulos[i];
			const b = boletos[i];
			const destino = contato(x, apoio, canal);
			if (!destino) { falhas.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), motivo: canal === 'email' ? 'cliente sem e-mail válido no cadastro' : 'cliente sem celular no cadastro' }); continue; }
			const pdf = await boletoPdf.gerar([b], { titulo: `Boleto ${b.documento}` });
			const arquivo = `${n(x.codigo)}-${t(x.documento).replace(/[^\w.-]+/g, '_') || 'boleto'}.pdf`;
			const padrao = `Olá, ${t(b.pagador.nome)}.\n\nSegue em anexo o boleto do documento ${b.documento}, no valor de R$ ${b.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}, com vencimento em ${b.vencimento.split('-').reverse().join('/')}.\n\nLinha digitável: ${boletoPdf.linhaFormatada(b.linha_digitavel)}\n\n${b.beneficiario.nome}`;
			const texto = m ? await carta.cartaDoTitulo(m, x) : padrao;
			let r;
			if (canal === 'email') {
				if (!smtps.has(n(x.filial))) smtps.set(n(x.filial), await email.smtpFinanceiro(n(x.filial)));
				const smtp = smtps.get(n(x.filial));
				if (smtp.erro) { falhas.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), motivo: smtp.erro }); continue; }
				r = await email.enviar(smtp, {
					para: destino, assunto: `Documento ${t(x.documento)}`, html: m && m.formato === 'EMAIL_HTML' ? texto : htmlDoTexto(texto),
					anexos: [{ filename: arquivo, content: pdf, contentType: 'application/pdf' }],
				});
			}
			if (!r.ok) { falhas.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), motivo: r.erro }); continue; }

			const momento = agora();
			if (canal === 'email') {
				await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET DATA_ENVIO_BOLETO_EMAIL = :momento, STATUS_ENVIO_EMAIL = 'ENVIADO', IMPRESSO = 'S' WHERE CODIGO = :c`, { replacements: { momento, c: n(x.codigo) } });
			} else {
				await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET IMPRESSO = 'S' WHERE CODIGO = :c`, { replacements: { c: n(x.codigo) } });
				await db_financeiro.query(`INSERT INTO ${FIN()}.ct_receb_envios (CT_RECEB_ID, CARTA_COBRANCA_ID, DATA_ENVIO, HORA_ENVIO, TIPO, CONTATO, STATUS, data_cadastro, hora_cadastro)
					VALUES (:c, :carta, :data, :hora, 'WHATSAPP', :contato, 'ENVIADO', :data, :hora)`, { replacements: { c: n(x.codigo), carta: m ? m.id : 0, data: momento.slice(0, 10), hora: momento.slice(11), contato: destino } });
			}
			if (!historico.has(n(x.filial))) historico.set(n(x.filial), await historicoAutomatico(n(x.filial)));
			if (historico.get(n(x.filial))) await gravarHistorico(req, n(x.codigo), canal === 'email' ? 'O BOLETO FOI ENVIADO POR EMAIL' : 'O BOLETO FOI ENVIADO POR WHATSAPP');
			await auditoria.registrar(req, {
				tabela: 'ct_receb', entidade: 'Conta a receber', registroId: x.codigo, acao: 'A',
				rotulos: { boleto_enviado: 'Boleto enviado' }, antes: { boleto_enviado: '' },
				depois: { boleto_enviado: `2ª via por ${canal === 'email' ? 'e-mail' : 'WhatsApp'} para ${destino}${m ? ` (modelo ${m.id}/${m.descricao})` : ''}` },
				descricao: `doc. ${t(x.documento)} - Cobranças`,
			});
			enviados.push({ codigo: n(x.codigo), titulo: nomeTitulo(x), para: destino });
		}
		resposta(res, enviados, falhas, 'boleto');
	} catch (erro) {
		console.error('Envio do boleto (cobrança):', erro);
		res.status(500).json({ message: 'Erro ao enviar o boleto.' });
	}
};

module.exports._interno = { modeloParaEnvio };
