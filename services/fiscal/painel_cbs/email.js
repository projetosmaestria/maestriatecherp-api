const nodemailer = require('nodemailer');
const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const notificacao = require('../../../utils/notificacao');
const filiais = require('../../../utils/filiais_usuario');
const { PRI, PUB, ErroPainel } = require('./estrutura');
const regras = require('./regras');

/*
 * E-mail dos alertas da CBS (decisões de 22/12/2026 em docs/fiscal/email_alertas_cbs.md). Módulo único: todo alerta da
 * CBS que vai por e-mail passa por aqui, no mesmo ponto em que o aviso do sino é criado. O e-mail só sai quando o aviso
 * do sino sai, então vale a mesma regra de não repetir de cada alerta (não há outra).
 *
 *   avisar(usuarios, aviso, { alerta, base, filial, email })   sino (como antes) + e-mail a quem pode receber
 *   aoCriarAviso(usuario, idAviso, aviso, contexto)             só o e-mail de um aviso já criado (resumo diário)
 *   adicionais(filial, alerta, conteudo)                        e-mails adicionais da empresa (resumo, travado, fechamento)
 *   resumoAdicionais(agora)                                     resumo diário dos e-mails adicionais, só com novidade
 *   situacao(req) / gravarEscolha(req, receber) / teste(req)    painel: interruptor pessoal e e-mail de teste
 *
 * Quem recebe (decisões 2 e 4): quem recebeu o aviso do sino, com e-mail no cadastro de colaboradores (cad_vend.EMAIL),
 * sem ter desligado para si (cbs_alerta_email_usuario.RECEBER = 'N') e com alguma filial da empresa do alerta liberada e
 * com o parâmetro "Enviar os alertas da CBS por e-mail" ligado. Servidor (decisão 9): a conta de notas e documentos da
 * primeira filial da raiz que a tiver; sem nenhuma, a do financeiro; sem as duas, não sai e quem configura é avisado.
 * Falha (decisão 10): uma tentativa, registrada no aviso do sino (avisoslog.EMAIL_*) e no log, e um aviso por dia no
 * sino de quem configura. Sem o script_email_alertas_cbs, nada muda (só o sino).
 */

const XLOG = bancoEmpresa.banco('xlog');
// Alertas que vão por e-mail (decisão 5) e os que também vão aos e-mails adicionais (decisão 3)
const ALERTAS = {
	CREDENCIAL: 'credencial recusada', BUSCA: 'busca na Receita', DEBITOS: 'documentos de débito para conferir', DARF_VENCIDO: 'DARF vencido',
	RESUMO: 'resumo diário', TRAVADO: 'crédito travado', FECHAMENTO: 'fechamento do período',
};
const COM_ADICIONAIS = ['RESUMO', 'TRAVADO', 'FECHAMENTO'];
const MAX_ADICIONAIS = 5;
const EMAIL_VALIDO = /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[^\s@;,<>"]+$/;
const PERMISSAO_CONFIGURA = '315.03';
const CAMINHO_SERVIDOR = 'Parâmetros > Empresas > editar a empresa > E-mail de envio';
const CAMINHO_PARAMETRO = 'Parâmetros > Empresas > Parâmetros da empresa > Contábil: alertas da CBS';
const CAMINHO_MEU_EMAIL = 'Cadastros > Colaboradores > editar o seu cadastro > E-mail';
const CAMINHOS = {
	'accounting/cbs_panel': 'Contábil e Escrita > Relatórios gerenciais > Painel da CBS',
	'accounting/ibs_cbs_credits': 'Contábil e Escrita > Relatórios gerenciais > Créditos de CBS/IBS',
	'accounting/cbs_debits': 'Contábil e Escrita > Relatórios gerenciais > Débitos de CBS',
	'accounting/cbs_payments': 'Contábil e Escrita > Relatórios gerenciais > Pagamentos de CBS',
};
const SEM_SCRIPT = 'O banco desta empresa ainda não recebeu a atualização do e-mail dos alertas da CBS (script_email_alertas_cbs). Fale com o suporte da MaestriaTech.';

const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const n2 = (f) => String(f).padStart(2, '0');

// Transporte do nodemailer (os testes trocam por um de captura: jsonTransport/streamTransport)
const opcoes = { transporte: (config) => nodemailer.createTransport(config) };

/* ---------- estrutura e parâmetros ---------- */

const guardado = bancoEmpresa.porEmpresa(() => ({ valor: null }));

/** O banco tem a tabela da escolha, os dois parâmetros e as colunas do registro no aviso do sino? */
async function estrutura() {
	const g = guardado();
	if (g.valor !== null) return g.valor;
	const pri = `${bancoEmpresa.prefixo()}_principal`;
	const xlog = `${bancoEmpresa.prefixo()}_xlog`;
	const [l] = await b.consultar(`SELECT
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cbs_alerta_email_usuario') tabela,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME IN ('cbs_alerta_email', 'cbs_alerta_email_adicionais')) parametros,
		(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :xlog AND TABLE_NAME = 'avisoslog' AND COLUMN_NAME IN ('EMAIL_SITUACAO', 'EMAIL_PARA', 'EMAIL_EM', 'EMAIL_ERRO')) avisos,
		(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME = 'cbs_alerta_resumo') resumo`, { pri, xlog });
	const pronto = !!l && Number(l.tabela) === 1 && Number(l.parametros) === 2 && Number(l.avisos) === 4 && Number(l.resumo) === 1;
	// Só guarda quando está pronto: aplicado o script, vale sem reiniciar a API
	if (pronto) g.valor = true;
	return pronto;
}

/** Lista de e-mails adicionais: { validos, invalidos } (separados por ";", também aceita "," e espaço). */
function listaEmails(texto) {
	const itens = t(texto).split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean);
	const validos = [];
	const invalidos = [];
	for (const x of itens) {
		if (!EMAIL_VALIDO.test(x)) invalidos.push(x);
		else if (!validos.some((v) => v.toLowerCase() === x.toLowerCase())) validos.push(x);
	}
	return { validos, invalidos };
}

/**
 * Validação do parâmetro "E-mails adicionais" na gravação de Parâmetros da empresa. Devolve { valor } (normalizado com
 * "; ") ou { erro } com a mensagem para o 422 (lista os inválidos).
 */
function validarAdicionais(texto, rotulo = 'E-mails adicionais para os alertas da CBS') {
	const { validos, invalidos } = listaEmails(texto);
	if (invalidos.length) return { erro: `${rotulo}: e-mail inválido (${invalidos.join(', ')})` };
	if (validos.length > MAX_ADICIONAIS) return { erro: `${rotulo}: no máximo ${MAX_ADICIONAIS} e-mails (foram ${validos.length})` };
	return { valor: validos.join('; ') };
}

/** Empresas com os parâmetros do e-mail: [{ filial, nome, base, ligado, adicionais: [] }], em ordem de filial. */
async function empresas() {
	const todas = await require('./consulta').empresas(null).then((e) => e.todas);
	const linhas = todas.length ? await b.consultar(`SELECT empresa_id f, cbs_alerta_email ligado, cbs_alerta_email_adicionais adicionais FROM ${PRI}.empresa_parametros WHERE empresa_id IN (:lista)`,
		{ lista: todas.map((e) => e.filial) }) : [];
	const mapa = new Map(linhas.map((l) => [Number(l.f), l]));
	return todas.map((e) => {
		const p = mapa.get(e.filial) || {};
		return { filial: e.filial, nome: e.nome, base: e.base, ligado: t(p.ligado).toUpperCase() === 'S', adicionais: listaEmails(p.adicionais).validos.slice(0, MAX_ADICIONAIS) };
	});
}

/* ---------- servidor de envio (decisão 9) ---------- */

/**
 * Conta que envia: a de notas e documentos (a da NF-e) da primeira filial da lista que a tiver; sem nenhuma, a do
 * financeiro da primeira que a tiver. Devolve { transporte, de, assinatura, conta, filial } ou null.
 */
async function servidor(listaFiliais) {
	const lista = [...new Set((listaFiliais || []).map(Number))].sort((a, c) => a - c);
	const orcamento = require('../../vendas/orcamento_email');
	for (const f of lista) {
		const emp = await orcamento.contaEmpresa(f).catch(() => null);
		const c = emp && emp.nfe && emp.nfe.conta;
		if (c) return { transporte: c.transporte, de: c.de, assinatura: c.assinatura, conta: 'notas e documentos', filial: f };
	}
	const financeiro = require('../../../utils/email_financeiro');
	for (const f of lista) {
		const s = await financeiro.smtpFinanceiro(f).catch(() => ({ erro: true }));
		if (!s.erro) return { transporte: s.transporte, de: s.de, assinatura: s.assinatura, conta: 'financeiro', filial: f };
	}
	return null;
}

/** Filiais da raiz (ou das raízes) das filiais informadas, para a escolha do servidor. */
const daRaiz = (emps, lista) => {
	const bases = new Set(emps.filter((e) => lista.includes(e.filial)).map((e) => e.base));
	return emps.filter((e) => bases.has(e.base)).map((e) => e.filial);
};

/* ---------- conteúdo (decisões 7 e 8) ---------- */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Endereço público do SAX Web (SAXWEB_URL_PUBLICA, por empresa: EMPRESA_<PREFIXO>_SAXWEB_URL_PUBLICA) ou ''. */
function enderecoPublico() {
	const u = t(bancoEmpresa.config('SAXWEB_URL_PUBLICA'));
	return /^https?:\/\/[^\s]+$/i.test(u) ? u.replace(/\/+$/, '') : '';
}

/** Assunto: sempre começando com "CBS:" (sem repetir "de CBS"/"da CBS" no meio). */
function assunto(titulo, empresaNome = '') {
	let s = t(titulo);
	if (!/^CBS:/i.test(s)) s = `CBS: ${s.replace(/\s+(de|da)\s+CBS\b/i, '')}`;
	return `${s}${empresaNome ? ` - ${empresaNome}` : ''}`.slice(0, 200);
}

/**
 * E-mail de um alerta: { assunto, html, texto }. linhas: o texto do sino (uma linha por motivo); link: caminho da tela
 * no SAX Web; empresasNomes: nomes das empresas para o rodapé; adicional: e-mail adicional (rodapé diferente).
 */
function montar({ titulo, linhas, link, empresasNomes = [], adicional = false }) {
	const url = enderecoPublico();
	const tela = Object.keys(CAMINHOS).find((k) => String(link || '').replace(/^\/+/, '').startsWith(k));
	const caminho = CAMINHOS[tela || 'accounting/cbs_panel'];
	const endereco = url && link ? `${url}/${String(link).replace(/^\/+/, '')}` : '';
	const empresasTexto = empresasNomes.filter(Boolean).join(', ');
	const ressalva = 'Os valores e as situações são os informados segundo a Receita Federal nas últimas buscas do MaestriaTech e podem mudar até o fechamento da apuração.';
	const porque = adicional
		? 'Você recebe este e-mail porque o seu endereço está nos e-mails adicionais dos alertas da CBS da empresa. Para deixar de receber, peça para retirá-lo em Parâmetros da empresa.'
		: 'Você recebe este e-mail porque tem acesso a este alerta no MaestriaTech. Para deixar de receber, desligue "Receber os alertas por e-mail" no Painel da CBS.';
	const textos = (linhas || []).map(t).filter(Boolean);
	const texto = [
		titulo, '', ...textos, '',
		endereco ? `Abrir no MaestriaTech: ${endereco}` : `No MaestriaTech: ${caminho}`, '', '--', ressalva, empresasTexto ? `Empresa: ${empresasTexto}` : '', porque,
	].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n').trim();
	const botao = endereco
		? `<p style="margin:24px 0"><a href="${esc(endereco)}" style="background:#375265;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">Abrir no MaestriaTech</a></p>`
		: `<p style="margin:24px 0">No MaestriaTech: <strong>${esc(caminho)}</strong></p>`;
	const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(titulo)}</title></head>
<body style="margin:0;padding:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
<div role="article" aria-label="${esc(titulo)}" style="max-width:600px;margin:0 auto;padding:24px 16px">
<div style="background:#ffffff;border-radius:12px;padding:24px;border:1px solid #dde3e8">
<h1 style="font-size:20px;line-height:1.3;margin:0 0 16px;color:#375265">${esc(titulo)}</h1>
${textos.map((l) => `<p style="font-size:15px;line-height:1.5;margin:0 0 10px">${esc(l)}</p>`).join('\n')}
${botao}
</div>
<p style="font-size:12px;line-height:1.5;color:#52606d;margin:16px 4px 0">${esc(ressalva)}${empresasTexto ? `<br>Empresa: ${esc(empresasTexto)}` : ''}</p>
<p style="font-size:12px;line-height:1.5;color:#52606d;margin:8px 4px 0">${esc(porque)}</p>
</div></body></html>`;
	return { assunto: assunto(titulo, empresasNomes.length === 1 ? empresasNomes[0] : ''), html, texto };
}

/* ---------- envio e registro ---------- */

async function despachar(srv, para, conteudo) {
	try {
		await opcoes.transporte(srv.transporte).sendMail({
			from: srv.de, to: para, subject: conteudo.assunto, html: conteudo.html,
			text: srv.assinatura ? `${conteudo.texto}\n\n${srv.assinatura}` : conteudo.texto,
		});
		return { ok: true };
	} catch (erro) {
		return { ok: false, erro: String((erro && erro.message) || erro).slice(0, 250) };
	}
}

/** Registro do envio no aviso do sino (decisão 12). Nunca lança. */
function registrar(idAviso, para, r) {
	if (!(Number(idAviso) > 0)) return Promise.resolve();
	return b.executar(`UPDATE ${XLOG}.avisoslog SET EMAIL_SITUACAO = :s, EMAIL_PARA = :para, EMAIL_EM = NOW(), EMAIL_ERRO = :erro WHERE ID = :id`,
		{ id: Number(idAviso), s: r.ok ? 'ENVIADO' : 'FALHOU', para: t(para).slice(0, 150), erro: r.ok ? null : t(r.erro).slice(0, 255) || null })
		.catch((e) => console.error('[e-mail CBS] registro no aviso:', e.message));
}

/**
 * Falha do envio (decisão 10): log e um aviso por dia no sino de quem configura (315.03 e supervisores), com o motivo.
 * O controle do dia fica em cbs_alerta_resumo (usuário 0, como o do fechamento).
 */
async function falhou(motivo, agora = require('./consulta').agoraLocal()) {
	console.error(`[e-mail CBS] ${motivo}`);
	try {
		const marcou = await b.executar(`INSERT IGNORE INTO ${PRI}.cbs_alerta_resumo (USUARIO_ID, MOTIVO, QUANTIDADE, VALOR, ENVIADO_EM) VALUES (0, :m, 1, 0, NOW())`, { m: `EMAIL_FALHA:${agora.data}` });
		if (!marcou) return false;
		const { usuariosComPermissao } = require('../debito_cbs/avisos');
		const usuarios = new Set([...(await usuariosComPermissao(PERMISSAO_CONFIGURA)), ...(await require('./formato_novo').supervisores())]);
		const aviso = {
			tipo: 'AVISO', titulo: 'CBS: os alertas não saíram por e-mail', situacao: 'E', link: 'param/companies',
			mensagem: `${motivo} Os alertas continuam no sino. Confira o servidor de e-mail em ${CAMINHO_SERVIDOR} (notas e documentos ou financeiro). Este aviso sai uma vez por dia.`,
		};
		for (const u of usuarios) await notificacao.criar(u, aviso).catch(() => {});
		return true;
	} catch (e) {
		console.error('[e-mail CBS] aviso da falha:', e.message);
		return false;
	}
}

/** Colaboradores: Map(codigo → { email, supervisor, receber }). */
async function colaboradores(codigos) {
	const lista = [...new Set((codigos || []).map(Number).filter((x) => x > 0))];
	if (!lista.length) return new Map();
	const [cad, escolhas] = await Promise.all([
		b.consultar(`SELECT CODIGO u, TRIM(EMAIL) email, SUPERVISOR s FROM ${PUB}.cad_vend WHERE CODIGO IN (:lista)`, { lista }),
		b.consultar(`SELECT USUARIO u, RECEBER r FROM ${PRI}.cbs_alerta_email_usuario WHERE USUARIO IN (:lista)`, { lista }),
	]);
	const receber = new Map(escolhas.map((l) => [Number(l.u), t(l.r).toUpperCase() !== 'N']));
	return new Map(cad.map((l) => [Number(l.u), {
		email: meuEmail(l.email), supervisor: t(l.s).toUpperCase() === 'S', receber: receber.has(Number(l.u)) ? receber.get(Number(l.u)) : true,
	}]));
}

/** O primeiro e-mail válido do cadastro ("=" vira "@", como o desktop grava alguns) ou null. */
function meuEmail(texto) {
	for (const x of t(texto).replace(/=/g, '@').split(/[;,\s]+/)) if (EMAIL_VALIDO.test(x)) return x;
	return null;
}

/** Filiais do alerta: a filial, as da raiz ou, sem as duas, todas. */
const doAlerta = (emps, { filial, base }) => {
	if (filial !== undefined && filial !== null && filial !== '') return emps.filter((e) => e.filial === Number(filial));
	if (base) return emps.filter((e) => e.base === String(base));
	return emps;
};

/**
 * Destinatários de um alerta entre os usuários que receberam o aviso do sino: [{ usuario, email, filiais }] (filiais =
 * as do alerta liberadas a ele com o envio ligado). Regras das decisões 2 e 4.
 */
async function destinatarios(usuarios, ctx, emps) {
	const ligadas = doAlerta(emps, ctx).filter((e) => e.ligado);
	if (!ligadas.length) return [];
	const cad = await colaboradores(usuarios);
	const saida = [];
	for (const u of [...new Set(usuarios.map(Number))]) {
		const c = cad.get(u);
		if (!c || !c.email || !c.receber) continue;
		const req = { userId: u, supervisor: c.supervisor ? 'S' : 'N' };
		const delas = [];
		for (const e of ligadas) if (await filiais.liberada(req, e.filial)) delas.push(e);
		if (delas.length) saida.push({ usuario: u, email: c.email, empresas: delas });
	}
	return saida;
}

/**
 * Envia o e-mail de um alerta aos que receberam o aviso do sino. avisos: Map(usuario → id do aviso). ctx: { alerta,
 * base, filial, email: { titulo, mensagem, linhas, link } (o conteúdo do e-mail, quando difere do sino) }. Nunca lança.
 */
async function enviarAosUsuarios(avisos, aviso, ctx = {}) {
	try {
		if (!ALERTAS[ctx.alerta] || !avisos.size || !(await estrutura())) return 0;
		const emps = await empresas();
		const lista = await destinatarios([...avisos.keys()], ctx, emps);
		if (!lista.length) return 0;
		const srv = await servidor(daRaiz(emps, lista.flatMap((d) => d.empresas.map((e) => e.filial))));
		const sobre = ctx.email || {};
		let enviados = 0;
		const falhas = [];
		for (const d of lista) {
			if (!srv) { await registrar(avisos.get(d.usuario), d.email, { ok: false, erro: 'Sem servidor de e-mail configurado' }); continue; }
			const linhas = typeof sobre.linhas === 'function' ? sobre.linhas(d) : (sobre.linhas || t(sobre.mensagem || aviso.mensagem).split('\n'));
			if (!linhas.length) continue;
			const titulo = typeof sobre.titulo === 'function' ? sobre.titulo(d, linhas) : (sobre.titulo || aviso.titulo);
			const conteudo = montar({ titulo, linhas, link: sobre.link || aviso.link, empresasNomes: d.empresas.map((e) => `${n2(e.filial)} - ${e.nome}`) });
			const r = await despachar(srv, d.email, conteudo);
			await registrar(avisos.get(d.usuario), d.email, r);
			if (r.ok) enviados += 1; else falhas.push(`${d.email}: ${r.erro}`);
		}
		if (!srv) await falhou(`O alerta "${ALERTAS[ctx.alerta]}" não saiu por e-mail: nenhuma empresa da raiz tem a conta de notas e documentos nem a do financeiro configurada.`);
		else if (falhas.length) await falhou(`O servidor de e-mail (${srv.conta}, ${srv.transporte.host}) não aceitou o alerta "${ALERTAS[ctx.alerta]}": ${falhas.slice(0, 3).join('; ')}.`);
		return enviados;
	} catch (e) {
		console.error(`[e-mail CBS] ${ctx.alerta || ''}:`, e.message);
		return 0;
	}
}

/**
 * Sino + e-mail: cria o aviso para cada usuário (como as rotinas faziam) e, para os que recebem, o e-mail. Devolve
 * quantos avisos do sino saíram (o mesmo número de antes).
 */
async function avisar(usuarios, aviso, ctx = {}) {
	const ids = new Map();
	for (const u of usuarios || []) {
		const id = await notificacao.criar(u, aviso).catch(() => null);
		if (id !== null && id !== undefined) ids.set(Number(u), id);
	}
	await enviarAosUsuarios(ids, aviso, ctx);
	return ids.size;
}

/** E-mail de um aviso já criado (resumo diário, um por pessoa). */
const aoCriarAviso = (usuario, idAviso, aviso, ctx = {}) => enviarAosUsuarios(new Map([[Number(usuario), idAviso]]), aviso, ctx);

/**
 * E-mails adicionais de uma empresa (decisão 3): só resumo diário, crédito travado e fechamento. Sem aviso no sino:
 * o envio fica no log. Devolve quantos saíram.
 */
async function adicionais(filial, alerta, { titulo, linhas, link }) {
	try {
		if (!COM_ADICIONAIS.includes(alerta) || !(await estrutura())) return 0;
		const emps = await empresas();
		const e = emps.find((x) => x.filial === Number(filial));
		if (!e || !e.ligado || !e.adicionais.length) return 0;
		const srv = await servidor(daRaiz(emps, [e.filial]));
		if (!srv) { await falhou(`O alerta "${ALERTAS[alerta]}" não saiu para os e-mails adicionais da empresa ${n2(e.filial)}: nenhuma empresa da raiz tem servidor de e-mail configurado.`); return 0; }
		const conteudo = montar({ titulo, linhas, link, empresasNomes: [`${n2(e.filial)} - ${e.nome}`], adicional: true });
		let n = 0;
		const falhas = [];
		for (const para of e.adicionais) {
			const r = await despachar(srv, para, conteudo);
			console.log(`[e-mail CBS] ${ALERTAS[alerta]} da empresa ${e.filial} para o e-mail adicional ${para}: ${r.ok ? 'enviado' : `falhou (${r.erro})`}`);
			if (r.ok) n += 1; else falhas.push(`${para}: ${r.erro}`);
		}
		if (falhas.length) await falhou(`O servidor de e-mail (${srv.conta}, ${srv.transporte.host}) não aceitou o alerta "${ALERTAS[alerta]}" para os e-mails adicionais: ${falhas.slice(0, 3).join('; ')}.`);
		return n;
	} catch (erro) {
		console.error(`[e-mail CBS] adicionais (${alerta}):`, erro.message);
		return 0;
	}
}

/**
 * Resumo diário dos e-mails adicionais (rotina das 08:00): por empresa com o envio ligado e e-mails adicionais, os
 * motivos de atenção dela, só quando há novidade desde o último resumo enviado a eles (controle em cbs_alerta_resumo,
 * usuário 0, motivo EMAIL:<filial>:<bloco>:<motivo>).
 */
async function resumoAdicionais(agora = require('./consulta').agoraLocal()) {
	try {
		if (!(await estrutura())) return 0;
		const alvo = (await empresas()).filter((e) => e.ligado && e.adicionais.length);
		if (!alvo.length) return 0;
		const painel = await require('./consulta').montar({ req: null, pode: async () => true, agora });
		let n = 0;
		for (const e of alvo) {
			const emp = painel.empresas.find((x) => x.filial === e.filial);
			const atuais = regras.resumo(emp ? [emp] : []);
			const prefixo = `EMAIL:${e.filial}:`;
			const anteriores = new Map((await b.consultar(`SELECT MOTIVO motivo, QUANTIDADE quantidade, VALOR valor FROM ${PRI}.cbs_alerta_resumo WHERE USUARIO_ID = 0 AND MOTIVO LIKE :p`, { p: `${prefixo}%` }))
				.map((l) => [String(l.motivo).slice(prefixo.length), l]));
			if (atuais.length && regras.novidade(atuais, anteriores)) {
				n += await adicionais(e.filial, 'RESUMO', { titulo: regras.tituloResumo(atuais), linhas: atuais.map((m) => m.texto), link: regras.LINKS.PAINEL });
			}
			const motivos = atuais.map((m) => `${prefixo}${m.motivo}`.slice(0, 80));
			await b.executar(`DELETE FROM ${PRI}.cbs_alerta_resumo WHERE USUARIO_ID = 0 AND MOTIVO LIKE :p${motivos.length ? ' AND MOTIVO NOT IN (:motivos)' : ''}`, { p: `${prefixo}%`, motivos });
			for (const m of atuais) {
				await b.executar(`INSERT INTO ${PRI}.cbs_alerta_resumo (USUARIO_ID, MOTIVO, QUANTIDADE, VALOR, ENVIADO_EM) VALUES (0, :motivo, :q, :v, NOW())
					ON DUPLICATE KEY UPDATE QUANTIDADE = VALUES(QUANTIDADE), VALOR = VALUES(VALOR), ENVIADO_EM = VALUES(ENVIADO_EM)`, { motivo: `${prefixo}${m.motivo}`.slice(0, 80), q: m.quantidade, v: m.valor });
			}
		}
		return n;
	} catch (erro) {
		console.error('[e-mail CBS] resumo dos e-mails adicionais:', erro.message);
		return 0;
	}
}

/* ---------- painel: interruptor pessoal e e-mail de teste ---------- */

async function exigir() {
	if (!(await estrutura())) throw new ErroPainel(409, SEM_SCRIPT, { semScript: true });
}

const reqUsuario = (req) => ({ userId: req.userId, supervisor: req.supervisor, restrito: req.restrito });

/** { empresa_ligado, receber, meu_email, sem_script } do usuário logado. */
async function situacao(req) {
	if (!(await estrutura())) return { empresa_ligado: false, receber: false, meu_email: null, sem_script: true };
	const emps = await empresas();
	let ligado = false;
	for (const e of emps) if (e.ligado && await filiais.liberada(reqUsuario(req), e.filial)) { ligado = true; break; }
	const c = (await colaboradores([req.userId])).get(Number(req.userId));
	return { empresa_ligado: ligado, receber: c ? c.receber : true, meu_email: c ? c.email : null, sem_script: false };
}

/** Liga ou desliga os e-mails para o usuário logado (decisão 4), com auditoria. Devolve a situação nova. */
async function gravarEscolha(req, receber) {
	await exigir();
	const u = Number(req.userId);
	const [antes] = await b.consultar(`SELECT RECEBER r FROM ${PRI}.cbs_alerta_email_usuario WHERE USUARIO = :u`, { u });
	const valor = receber ? 'S' : 'N';
	await b.executar(`INSERT INTO ${PRI}.cbs_alerta_email_usuario (USUARIO, RECEBER, ALTERADO_EM) VALUES (:u, :r, NOW())
		ON DUPLICATE KEY UPDATE RECEBER = VALUES(RECEBER), ALTERADO_EM = VALUES(ALTERADO_EM)`, { u, r: valor });
	const rotulo = (v) => (v === 'N' ? 'Não' : 'Sim');
	await require('../../../utils/auditoria').registrar(req, {
		tabela: 'cbs_alerta_email_usuario', entidade: 'Alertas da CBS por e-mail do colaborador', registroId: u, acao: antes ? 'A' : 'I',
		antes: antes ? { receber: rotulo(t(antes.r).toUpperCase()) } : null, depois: { receber: rotulo(valor) }, rotulos: { receber: 'Receber os alertas por e-mail' },
	});
	return situacao(req);
}

/**
 * E-mail de teste para o próprio usuário (decisão 11): servidor da primeira filial liberada com o envio ligado (ou a
 * primeira liberada). Devolve { enviado_para, conta }; lança 422 sem e-mail ou sem servidor e 502 se o servidor recusar.
 */
async function teste(req) {
	await exigir();
	const c = (await colaboradores([req.userId])).get(Number(req.userId));
	if (!c || !c.email) throw new ErroPainel(422, `O seu cadastro não tem e-mail. Preencha em ${CAMINHO_MEU_EMAIL} e tente de novo.`);
	const emps = await empresas();
	const liberadas = [];
	for (const e of emps) if (await filiais.liberada(reqUsuario(req), e.filial)) liberadas.push(e);
	if (!liberadas.length) throw new ErroPainel(422, 'Nenhuma empresa está liberada para você em Colaboradores > Liberação de filial.');
	const escolhida = liberadas.find((e) => e.ligado) || liberadas[0];
	const srv = await servidor(daRaiz(emps, [escolhida.filial]));
	if (!srv) throw new ErroPainel(422, `A empresa ${n2(escolhida.filial)} - ${escolhida.nome} não tem servidor de e-mail configurado (nem o de notas e documentos, nem o do financeiro). Configure em ${CAMINHO_SERVIDOR} e tente de novo.`);
	const conteudo = montar({
		titulo: 'CBS: e-mail de teste dos alertas',
		linhas: [
			'Este é um e-mail de teste dos alertas da CBS do MaestriaTech.',
			'Se ele chegou, os alertas da CBS chegam a este endereço: os críticos na hora (credencial recusada, busca da Receita parada, nota cancelada no MaestriaTech com débito, nota não emitida pelo MaestriaTech e DARF vencido), o resumo diário das 08:00, o crédito travado das segundas-feiras e o fechamento do período.',
			escolhida.ligado ? 'O envio dos alertas por e-mail está ligado nesta empresa.' : `O envio dos alertas por e-mail ainda não está ligado nesta empresa: ligue em ${CAMINHO_PARAMETRO}.`,
			`Enviado pela conta de ${srv.conta} da empresa ${n2(srv.filial)}.`,
		],
		link: regras.LINKS.PAINEL, empresasNomes: [`${n2(escolhida.filial)} - ${escolhida.nome}`],
	});
	const r = await despachar(srv, c.email, conteudo);
	console.log(`[e-mail CBS] teste do usuário ${req.userId} para ${c.email}: ${r.ok ? 'enviado' : `falhou (${r.erro})`}`);
	if (!r.ok) throw new ErroPainel(502, `O servidor de e-mail (conta de ${srv.conta}, ${srv.transporte.host}) não aceitou o envio: ${r.erro}. Confira a configuração em ${CAMINHO_SERVIDOR}.`);
	return { enviado_para: c.email, conta: srv.conta };
}

module.exports = {
	ALERTAS, COM_ADICIONAIS, MAX_ADICIONAIS, CAMINHOS, SEM_SCRIPT, opcoes,
	estrutura, listaEmails, validarAdicionais, empresas, servidor, enderecoPublico, assunto, montar, colaboradores, meuEmail, destinatarios,
	avisar, aoCriarAviso, adicionais, resumoAdicionais, falhou, situacao, gravarEscolha, teste,
};
