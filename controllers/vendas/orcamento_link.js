const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const linkCalc = require('../../services/compras/cotacao_link');
const xkeychat = require('../../services/integracao/xkeychat');
const fila = require('../../services/integracao/xkeychat_fila');
const { LOG, entidade } = require('./pedido_venda').interno;

/*
 * Link online do orçamento/pedido para o cliente (sem login) — lado da equipe, no "Mais ações" das telas de Vendas.
 * Mesma segurança do link da cotação e do portal do projeto: o código (32 bytes) só sai para o front do SAX Web, que o
 * cifra com o CNPJ (App\Libraries\LinkPublico, contexto "orcamento") e monta <front>/orcamento/<código>. O banco guarda o
 * SHA-256 (TOKEN_HASH) e o código cifrado pela API (TOKEN_CIFRADO, AES-256-GCM com chave derivada de
 * LINK_PUBLICO_CHAVE_FRONT), para o mesmo link poder ser mandado de novo sem invalidar o que o cliente já recebeu.
 *
 *   GET  /pedidos_venda/:id/link            situação do link (sem o código): validade, envio, acessos
 *   POST /pedidos_venda/:id/link            { novo } o link ativo (ou um novo, se não houver ou novo = true; o novo
 *                                           encerra o anterior): { link: { codigo, expira_em }, cliente, mensagem }
 *   POST /pedidos_venda/:id/link/envio      { canal C|W, para } registra o envio (copiado ou WhatsApp Web)
 *   POST /pedidos_venda/:id/link/whatsapp   { link, para } pelo XKEYchat da empresa (409 sem_xkeychat sem ele)
 *   POST /pedidos_venda/:id/link/revogar    encerra o link
 *   GET  /pedidos_venda/:id/link/acessos    acessos do link (data, IP, navegador, ação)
 *
 * Só orçamentos (TIPO 1 e 2) e pedidos; OS, contrato e devolução não. Cancelado e reprovado não têm link.
 * Permissão: a de imprimir/enviar do registro (017.09 em aberto, 019.08 pedido), como o "Enviar por e-mail".
 * Validade: orçamento em aberto até a validade dele, com teto em orcamento_validade_link_dias (Empresas > Parâmetros da
 * empresa, padrão 30, até 90); pedido, o teto. O link do orçamento (FASE O) encerra quando ele vira pedido; cancelado,
 * reprovado ou excluído também encerra (conferido a cada acesso, inclusive o que mudou pelo desktop).
 * A página do cliente fica em orcamento_publico.js.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const consultar = (sql, replacements) => db.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements) => db.query(sql, { replacements });
const CANAIS = { C: 'link copiado', W: 'WhatsApp', X: 'WhatsApp pelo MaestriaTech Chat', E: 'e-mail' };
const ACOES_ACESSO = { V: 'Abriu o link', D: 'Baixou o PDF' };
const FASE_PEDIDO = ['AI', 'AP', 'FP', 'FI', 'BM'];
const LINK_FORMATO = /^https?:\/\/[^\s"'<>]{1,400}\/orcamento\/[A-Za-z0-9_-]{60,200}$/;
const VALIDADE_PADRAO = 30;
const VALIDADE_MAXIMA = 90;

/** Data e hora de São Paulo (AAAA-MM-DD hh:mm:ss), deslocada em dias. */
function agora(dias = 0) {
	return new Date(Date.now() + dias * 86400000).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ').slice(0, 19);
}
const dataHoraBr = (v) => {
	const s = String(v || '');
	return /^\d{4}-\d{2}-\d{2}/.test(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}${s.length > 10 ? ` ${s.slice(11, 16)}` : ''}` : '';
};
const dataSql = (col, alias) => `IF(${col} > '1900-01-01', DATE_FORMAT(${col}, '%Y-%m-%d'), NULL) ${alias}`;

/* ---------- código cifrado (para reenviar o mesmo link) ---------- */

function chaveCifra() {
	const base = String(process.env.LINK_PUBLICO_CHAVE_FRONT || '');
	return base.length >= 32 ? crypto.createHash('sha256').update(`saxweb-orcamento-link|${base}`, 'utf8').digest() : null;
}
function cifrarToken(token) {
	const chave = chaveCifra();
	if (!chave) return null;
	const iv = crypto.randomBytes(12);
	const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
	const cifrado = Buffer.concat([c.update(token, 'utf8'), c.final()]);
	return Buffer.concat([iv, cifrado, c.getAuthTag()]).toString('base64url');
}
function decifrarToken(texto) {
	const chave = chaveCifra();
	if (!chave || !texto) return null;
	try {
		const b = Buffer.from(String(texto), 'base64url');
		const d = crypto.createDecipheriv('aes-256-gcm', chave, b.subarray(0, 12));
		d.setAuthTag(b.subarray(b.length - 16));
		const token = Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]).toString('utf8');
		return linkCalc.tokenComFormato(token) ? token : null;
	} catch (e) {
		return null;
	}
}

/* ---------- regras ---------- */

/** Fase do registro para o link: 'O' orçamento em aberto, 'P' pedido, ou { erro } quando não pode ter link. */
function faseDoRegistro(r) {
	if (!['1', '2'].includes(String(r.tipo))) return { erro: 'O link online é só para orçamentos e pedidos (ordem de serviço, contrato e devolução ainda não têm).' };
	if (r.situacao === 'CA') return { erro: 'Registro cancelado não tem link online.' };
	if (r.situacao === 'RE') return { erro: 'Orçamento reprovado não tem link online.' };
	if (FASE_PEDIDO.includes(r.situacao)) return { fase: 'P' };
	if (r.situacao === 'EA') return { fase: 'O' };
	return { erro: 'Este registro não pode ter link online.' };
}

/** O link ainda vale para o registro como ele está agora (situação mudada pelo SAX Web ou pelo desktop)? */
function linkValeParaRegistro(link, r) {
	const f = faseDoRegistro(r);
	if (f.erro) return false;
	return !(link.fase === 'O' && f.fase === 'P');
}

async function validadeMaxima(filial) {
	const [p] = await consultar(`SELECT orcamento_validade_link_dias d FROM ${PRI()}.empresa_parametros WHERE empresa_id = :f`, { f: Number(filial) || 0 }).catch(() => []);
	const d = Number(p && p.d);
	return d >= 1 ? Math.min(d, VALIDADE_MAXIMA) : VALIDADE_PADRAO;
}

/** Dados do registro que o link usa (validade, cliente e empresa). */
async function dadosRegistro(codigo) {
	const [d] = await consultar(`SELECT c.CODIGO codigo, ${dataSql('c.DATA_VALIDADE', 'validade')}, c.CLIENTE cliente_codigo,
			COALESCE(NULLIF(TRIM(cl.APELIDO), ''), TRIM(cl.NOME)) cliente_nome, TRIM(cl.EMAIL) cliente_email, TRIM(cl.CELULAR) cliente_celular,
			TRIM(c.CONTATO) contato, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) empresa, c.VENDEDOR vendedor
		FROM ${PRI()}.cad_orca c
		LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
		LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
		WHERE c.CODIGO = :codigo`, { codigo });
	return d || null;
}

/** Link ativo mais recente do registro (sem conferir a situação do registro) ou null. */
async function linkAtivo(codigo) {
	const [l] = await consultar(`SELECT ID id, FASE fase, TOKEN_CIFRADO cifrado, DATE_FORMAT(CRIADO_EM, '%Y-%m-%d %H:%i:%s') criado_em, CRIADO_POR criado_por,
			DATE_FORMAT(EXPIRA_EM, '%Y-%m-%d %H:%i:%s') expira_em, DATE_FORMAT(ENVIADO_EM, '%Y-%m-%d %H:%i:%s') enviado_em, ENVIADO_CANAL enviado_canal,
			ENVIADO_PARA enviado_para, DATE_FORMAT(PRIMEIRO_ACESSO, '%Y-%m-%d %H:%i:%s') primeiro_acesso,
			DATE_FORMAT(ULTIMO_ACESSO, '%Y-%m-%d %H:%i:%s') ultimo_acesso, ACESSOS acessos
		FROM ${PRI()}.orcamento_link WHERE ORCAMENTO_ID = :codigo AND REVOGADO_EM IS NULL AND EXPIRA_EM > :agora
		ORDER BY ID DESC LIMIT 1`, { codigo, agora: agora() });
	return l || null;
}

function situacao(l, r) {
	if (!l) return { ativo: false };
	const vale = linkValeParaRegistro(l, r);
	return {
		ativo: vale, encerrado_motivo: vale ? null : 'O orçamento virou pedido, foi cancelado ou reprovado: o link do orçamento foi encerrado.',
		criado_em: l.criado_em, expira_em: l.expira_em, enviado_em: l.enviado_em, enviado_canal: l.enviado_canal ? CANAIS[l.enviado_canal] || l.enviado_canal : null,
		enviado_para: l.enviado_para || null, primeiro_acesso: l.primeiro_acesso, ultimo_acesso: l.ultimo_acesso, acessos: Number(l.acessos) || 0,
	};
}

/** Registro da rota com a permissão de imprimir/enviar (017.09/019.08) e que pode ter link; senão responde e devolve null. */
async function registroComLink(req, res) {
	const r = await require('./pedido_venda_acoes').conferirImpressao(req, res);
	if (!r) return null;
	const f = faseDoRegistro(r);
	if (f.erro) { res.status(422).json({ message: f.erro, erros: [f.erro] }); return null; }
	return { r, fase: f.fase };
}

function semTabela(erro) {
	return erro && erro.parent && erro.parent.errno === 1146;
}
function responderErro(res, erro, acao) {
	if (semTabela(erro)) return res.status(503).json({ message: 'O link online do orçamento ainda não está disponível nesta base (script_orcamento_email_link.sql). Fale com o suporte.' });
	console.error(`Link do orçamento: erro ao ${acao}:`, erro);
	if (!res.headersSent) res.status(500).json({ message: `Erro ao ${acao}.` });
}

async function registrarLog(req, r, descricao, antes, depois) {
	await auditoria.registrar(req, {
		...LOG, rotulos: { ...LOG.rotulos, link_online: 'Link online' }, entidade: entidade(r), registroId: r.codigo, acao: 'A',
		antes: { link_online: antes || '' }, depois: { link_online: depois || '' }, descricao: `nº ${r.codigo} - ${descricao}`,
	});
}

/* ---------- rotas ---------- */

/** GET /pedidos_venda/:id/link */
module.exports.situacao = async function (req, res) {
	try {
		const ok = await require('./pedido_venda_acoes').conferirImpressao(req, res);
		if (!ok) return;
		const f = faseDoRegistro(ok);
		const l = f.erro ? null : await linkAtivo(ok.codigo);
		res.json({ pode_ter_link: !f.erro, motivo: f.erro || null, ...situacao(l, ok), configurado: !!chaveCifra() });
	} catch (erro) { responderErro(res, erro, 'consultar o link'); }
};

/** POST /pedidos_venda/:id/link { novo } */
module.exports.obter = async function (req, res) {
	try {
		const ok = await registroComLink(req, res);
		if (!ok) return;
		const { r, fase } = ok;
		if (!chaveCifra()) return res.status(503).json({ message: 'O link online ainda não está configurado nesta instalação (LINK_PUBLICO_CHAVE_FRONT no .env da API e do MaestriaTech). Fale com o suporte.' });
		const d = await dadosRegistro(r.codigo);
		if (!d) return res.status(404).json({ message: 'Registro de venda não encontrado.' });
		const novo = req.body && (req.body.novo === true || req.body.novo === 'S');

		let atual = await linkAtivo(r.codigo);
		if (atual && !linkValeParaRegistro(atual, r)) atual = null;
		let token = atual && !novo ? decifrarToken(atual.cifrado) : null;
		let expira = atual && token ? atual.expira_em : null;
		let gerado = false;
		if (!token) {
			const hoje = agora().slice(0, 10);
			if (fase === 'O' && d.validade && d.validade < hoje) {
				return res.status(422).json({ message: `O orçamento venceu em ${dataHoraBr(d.validade)}. Altere a validade antes de gerar o link.`, erros: ['Orçamento vencido.'] });
			}
			const dias = await validadeMaxima(r.filial);
			expira = agora(dias);
			if (fase === 'O' && d.validade && `${d.validade} 23:59:59` < expira) expira = `${d.validade} 23:59:59`;
			token = linkCalc.gerarToken();
			const t = agora();
			await db.transaction(async (transaction) => {
				await db.query(`UPDATE ${PRI()}.orcamento_link SET REVOGADO_EM = :t, REVOGADO_POR = :u WHERE ORCAMENTO_ID = :codigo AND REVOGADO_EM IS NULL`,
					{ replacements: { t, u: Number(req.userId) || 0, codigo: r.codigo }, transaction });
				await db.query(`INSERT INTO ${PRI()}.orcamento_link (ORCAMENTO_ID, FILIAL, FASE, TOKEN_HASH, TOKEN_CIFRADO, CRIADO_EM, CRIADO_POR, EXPIRA_EM)
					VALUES (:codigo, :filial, :fase, :hash, :cifrado, :t, :u, :expira)`,
				{ replacements: { codigo: r.codigo, filial: Number(r.filial) || null, fase, hash: linkCalc.hashToken(token), cifrado: cifrarToken(token), t, u: Number(req.userId) || 0, expira }, transaction });
			});
			gerado = true;
			await registrarLog(req, r, atual ? 'link online gerado de novo (o anterior foi encerrado)' : 'link online gerado',
				atual ? `ativo até ${dataHoraBr(atual.expira_em)}` : '', `ativo até ${dataHoraBr(expira)}`);
		}
		const tipo = fase === 'P' ? 'pedido' : 'orçamento';
		const cliente = d.cliente_nome || '';
		res.status(gerado ? 201 : 200).json({
			link: { codigo: token, expira_em: expira, novo: gerado },
			cliente: { nome: cliente, email: d.cliente_email || '', whatsapp: linkCalc.celularWhatsapp(d.cliente_celular) },
			mensagem: `Olá${cliente ? `, ${cliente}` : ''}! Segue o ${tipo} nº ${r.codigo}${d.empresa ? ` da ${d.empresa}` : ''} para você ver online:\n{link}\n\nO link vale até ${dataHoraBr(expira)}.`,
			xkeychat: !!(r.filial && (await xkeychat.ativo(r.filial).catch(() => false))),
		});
	} catch (erro) { responderErro(res, erro, 'gerar o link'); }
};

/** Grava o envio no link ativo do registro (e-mail pelo POST /pedidos_venda/:id/email, ou os canais abaixo). */
async function registrarEnvio(req, r, canal, para) {
	const l = await linkAtivo(r.codigo);
	if (!l) return;
	await executar(`UPDATE ${PRI()}.orcamento_link SET ENVIADO_EM = :t, ENVIADO_POR = :u, ENVIADO_CANAL = :canal, ENVIADO_PARA = :para WHERE ID = :id`,
		{ t: agora(), u: Number(req.userId) || 0, canal, para: String(para || '').slice(0, 255), id: l.id });
	await registrarLog(req, r, `link online enviado (${CANAIS[canal]})`, l.enviado_em ? `${dataHoraBr(l.enviado_em)} (${CANAIS[l.enviado_canal] || ''})` : '',
		`${dataHoraBr(agora())} (${CANAIS[canal]}${para ? ` para ${para}` : ''})`);
}
module.exports.registrarEnvio = registrarEnvio;

/** POST /pedidos_venda/:id/link/envio { canal C|W, para } */
module.exports.envio = async function (req, res) {
	try {
		const ok = await registroComLink(req, res);
		if (!ok) return;
		const canal = String((req.body && req.body.canal) || '').toUpperCase();
		if (!['C', 'W'].includes(canal)) return res.status(422).json({ message: 'Canal de envio inválido.' });
		if (!(await linkAtivo(ok.r.codigo))) return res.status(409).json({ message: 'O registro não tem link ativo. Gere o link antes de enviar.' });
		const para = String((req.body && req.body.para) || '').replace(/[^\d\s()+@._a-zA-Z-]/g, '').trim().slice(0, 255);
		await registrarEnvio(req, ok.r, canal, para);
		res.json({ message: 'Envio registrado.' });
	} catch (erro) { responderErro(res, erro, 'registrar o envio do link'); }
};

/** POST /pedidos_venda/:id/link/whatsapp { link, para, mensagem } — fila de envios do XKEYchat (origem "orcamento"). */
module.exports.whatsapp = async function (req, res) {
	try {
		const ok = await registroComLink(req, res);
		if (!ok) return;
		const { r } = ok;
		if (!(await linkAtivo(r.codigo))) return res.status(409).json({ message: 'O registro não tem link ativo. Gere o link antes de enviar.' });
		if (!r.filial || !(await xkeychat.ativo(r.filial))) {
			return res.status(409).json({ message: `O MaestriaTech Chat não está ativo para a empresa ${r.filial || 'do registro'}: o envio abre o WhatsApp Web.`, sem_xkeychat: true });
		}
		const link = String((req.body && req.body.link) || '').trim();
		if (!LINK_FORMATO.test(link)) return res.status(422).json({ message: 'Link do orçamento inválido. Gere o link de novo.' });
		const d = await dadosRegistro(r.codigo);
		const telefone = xkeychat.telefone((req.body && req.body.para) || (d && d.cliente_celular));
		if (!telefone) return res.status(422).json({ message: 'O cliente não tem celular válido no cadastro (DDD + número). Informe o celular ou envie por e-mail.', erros: ['Celular do cliente inválido ou vazio.'] });
		let mensagem = String((req.body && req.body.mensagem) || '').slice(0, 2000).replace('{link}', link);
		if (!mensagem.trim()) mensagem = link;
		if (!mensagem.includes(link)) mensagem = `${mensagem.trim()}\n${link}`;
		const [envio] = await fila.enfileirar([{
			empresaId: r.filial, origem: 'orcamento', registroTabela: 'cad_orca', registroId: r.codigo, clienteId: Number(r.cliente) || null,
			destinatario: (d && d.cliente_nome) || '', telefone, texto: mensagem, opcoes: { vendedor: Number(r.vendedor) || 0, ocultar_links: true },
		}], { usuarioId: req.userId });
		if (!envio || envio.situacao !== 'PENDENTE') return res.status(422).json({ message: (envio && envio.motivo) || 'O MaestriaTech Chat não aceitou o envio.' });
		fila.processarAgora(envio.ids || [envio.id]);
		await registrarEnvio(req, r, 'X', telefone);
		res.json({ message: `Link na fila de envio do MaestriaTech Chat para ${telefone}. Acompanhe em Integrações > Envios do MaestriaTech Chat.`, envio: envio.id, para: telefone, xkeychat: true });
	} catch (erro) { responderErro(res, erro, 'enviar o link pelo MaestriaTech Chat'); }
};

/** POST /pedidos_venda/:id/link/revogar */
module.exports.revogar = async function (req, res) {
	try {
		const r = await require('./pedido_venda_acoes').conferirImpressao(req, res);
		if (!r) return;
		const l = await linkAtivo(r.codigo);
		if (!l) return res.status(409).json({ message: 'O registro não tem link ativo.' });
		await executar(`UPDATE ${PRI()}.orcamento_link SET REVOGADO_EM = :t, REVOGADO_POR = :u WHERE ORCAMENTO_ID = :codigo AND REVOGADO_EM IS NULL`,
			{ t: agora(), u: Number(req.userId) || 0, codigo: r.codigo });
		await registrarLog(req, r, 'link online encerrado', `ativo até ${dataHoraBr(l.expira_em)}`, 'encerrado');
		res.json({ message: 'Link encerrado. Quem abrir o endereço vai ver "link inválido ou expirado"; para mandar de novo, gere um link novo.' });
	} catch (erro) { responderErro(res, erro, 'encerrar o link'); }
};

/** GET /pedidos_venda/:id/link/acessos */
module.exports.acessos = async function (req, res) {
	try {
		const r = await require('./pedido_venda_acoes').conferirImpressao(req, res);
		if (!r) return;
		const linhas = await consultar(`SELECT DATE_FORMAT(a.DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora, a.IP ip, a.NAVEGADOR navegador, a.ACAO acao, a.LINK_ID link
			FROM ${PRI()}.orcamento_link_acesso a JOIN ${PRI()}.orcamento_link l ON l.ID = a.LINK_ID
			WHERE l.ORCAMENTO_ID = :codigo ORDER BY a.ID DESC LIMIT 200`, { codigo: r.codigo });
		res.json({ data: linhas.map((a) => ({ ...a, acao_nome: ACOES_ACESSO[a.acao] || a.acao })) });
	} catch (erro) { responderErro(res, erro, 'consultar os acessos do link'); }
};

module.exports._interno = { faseDoRegistro, linkValeParaRegistro, agora, dataHoraBr, cifrarToken, decifrarToken, ACOES_ACESSO };
