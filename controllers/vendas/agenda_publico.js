const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const limiteTaxa = require('../../utils/limite_taxa');
const linkPublico = require('../../utils/link_publico');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/agenda/link');

/*
 * Página pública do link de agendamento da Agenda, SEM login (fora do verificarjwt, endpoints.js). Como no portal do
 * cliente (controllers/geral/projeto_portal_publico.js): quem chama é só o front do SAX Web (App\Controllers\AgendaPublica),
 * pelo servidor, com x-chave-front, x-ip-visitante e x-navegador-visitante (utils/link_publico.js); o código do link
 * (43 caracteres) vai no corpo JSON, nunca na URL.
 *
 *   POST /agenda_publico/conferir      { token }                                     204 se o link vale
 *   POST /agenda_publico/abrir         { token }                                     quem, empresa, título, tipos de reunião
 *   POST /agenda_publico/horarios      { token, tipo, inicio }                       horários livres de 7 dias
 *   POST /agenda_publico/solicitar     { token, tipo, inicio, nome, email, telefone, empresa, assunto, mensagem, site, pagina }
 *                                                                                    pedido de reunião (409 se o horário foi ocupado)
 *   POST /agenda_publico/cancelamento  { token, cancelar }                           o pedido do link de cancelamento do e-mail
 *   POST /agenda_publico/cancelar      { token, cancelar, motivo }                   cancela (pendente ou aceito, ainda por vir)
 *
 * A página nunca mostra a agenda: só os horários livres. Link inexistente, desativado, de colaborador inativo ou
 * bloqueado, sem tipo ou horário, ou de outra empresa: sempre o mesmo 404. "site" é um campo escondido da página
 * (robôs o preenchem): com ele preenchido, a resposta é de sucesso e nada é gravado.
 */

const MENSAGEM_INVALIDO = 'Link de agendamento inválido ou desativado. Peça um novo link a quem o enviou.';
const MAX_CORPO = 16 * 1024;

const limites = {
	porIp: limiteTaxa.criar({ limite: 300, janelaMs: 10 * 60000 }),
	invalidosPorIp: limiteTaxa.criar({ limite: 20, janelaMs: 60 * 60000, bloqueioMs: 60 * 60000 }),
	pedidosPorIp: limiteTaxa.criar({ limite: 10, janelaMs: 60 * 60000 }),
	pedidosPorLink: limiteTaxa.criar({ limite: 40, janelaMs: 60 * 60000 }),
	cancelamentosPorIp: limiteTaxa.criar({ limite: 20, janelaMs: 60 * 60000 }),
};

const naoEncontrado = (res) => res.status(404).json({ message: MENSAGEM_INVALIDO });
function muitasTentativas(res, segundos) {
	if (segundos > 0) res.set('Retry-After', String(segundos));
	return res.status(429).json({ message: 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.' });
}

/* ---------- Middlewares ---------- */

const chaveFront = linkPublico.chaveFront({ rotulo: 'Agenda - link de agendamento', maxCorpo: () => MAX_CORPO, mensagem413: () => 'Texto grande demais.' });

function limitePorIp(req, res, next) {
	const ip = req.ipVisitante;
	if (limites.invalidosPorIp.bloqueado(ip)) return muitasTentativas(res, limites.invalidosPorIp.segundosRestantes(ip));
	if (!limites.porIp.consumir(ip)) return muitasTentativas(res, limites.porIp.segundosRestantes(ip));
	next();
}

/* ---------- Apoio ---------- */

async function linkDaRequisicao(req, res) {
	const l = await servico.localizarPublico(req.body && req.body.token);
	if (l) {
		// Ações de quem pediu: auditoria com o nome informado (sem usuário do sistema)
		req.userId = 0;
		req.origemAuditoria = 'AGENDA_LINK';
		return l;
	}
	const ip = req.ipVisitante;
	limites.invalidosPorIp.consumir(ip);
	if (limites.invalidosPorIp.bloqueado(ip)) muitasTentativas(res, limites.invalidosPorIp.segundosRestantes(ip));
	else naoEncontrado(res);
	return null;
}

function erro(res, e, onde) {
	if (e instanceof bancoEmpresa.ErroSemEmpresa) return naoEncontrado(res);
	if (e instanceof ErroBaixa) return res.status(e.status).json({ message: e.message });
	console.error(`[Agenda - link de agendamento] ${onde}:`, e && e.message ? e.message : e);
	if (!res.headersSent) res.status(503).json({ message: 'Não foi possível atender agora. Tente de novo em alguns minutos.' });
}

const rota = (onde, executar) => async (req, res) => {
	try {
		const l = await linkDaRequisicao(req, res);
		if (!l) return;
		await executar(req, res, l);
	} catch (e) {
		erro(res, e, onde);
	}
};

/* ---------- Rotas ---------- */

module.exports.chaveFront = chaveFront;
module.exports.limitePorIp = limitePorIp;

module.exports.conferir = rota('conferir', async (req, res) => res.status(204).end());

module.exports.abrir = rota('abrir', async (req, res, l) => res.json(await servico.abrirPublico(l)));

module.exports.horarios = rota('horarios', async (req, res, l) => res.json(await servico.horariosPublicos(l, req.body || {})));

module.exports.solicitar = rota('solicitar', async (req, res, l) => {
	const corpo = req.body || {};
	if (String(corpo.site || '').trim()) {
		return res.status(201).json({ situacao: 'P', message: 'Pedido enviado.' });
	}
	const ip = req.ipVisitante;
	if (!limites.pedidosPorIp.consumir(ip)) return muitasTentativas(res, limites.pedidosPorIp.segundosRestantes(ip));
	if (!limites.pedidosPorLink.consumir(`L${l.id}`)) return muitasTentativas(res, limites.pedidosPorLink.segundosRestantes(`L${l.id}`));
	const s = await servico.solicitar(l, corpo, { ip, navegador: req.navegadorVisitante, pagina: corpo.pagina });
	req._usuarioAuditoria = { apelido: 'LINK', nome: `${s.nome} (pelo link de agendamento)` };
	await auditoria.registrar(req, {
		tabela: 'agenda_solicitacao', entidade: 'Pedido de reunião', registroId: s.id, acao: 'I', antes: {},
		depois: { situacao: s.situacao_nome, nome: s.nome, email: s.email, inicio: s.inicio, tipo: s.tipo_titulo },
		rotulos: { situacao: 'Situação', nome: 'Nome', email: 'E-mail', inicio: 'Início', tipo: 'Tipo de reunião' },
		descricao: `Pedido de reunião de ${s.nome} pelo link de agendamento`,
	});
	const confirmado = s.situacao === 'A';
	await servico.notificar(confirmado ? 'confirmado' : 'novo', s);
	// confirmado sozinho: vai para o Google Agenda do colaborador na hora (com o Meet, se o local pedir) e o link vai no e-mail
	const meet = confirmado ? await servico.reuniaoNoGoogle(s) : '';
	const envio = await servico.enviarEmail(confirmado ? 'confirmado' : 'recebido', s, { meet });
	res.status(201).json({
		situacao: s.situacao, inicio: s.inicio, fim: s.fim, email_enviado: envio.ok,
		message: confirmado ? 'Reunião confirmada.' : 'Pedido enviado. Você recebe a confirmação por e-mail.',
	});
});

module.exports.cancelamento = rota('cancelamento', async (req, res, l) => {
	const s = await servico.solicitacaoParaCancelar(l, (req.body || {}).cancelar);
	if (!s) return naoEncontrado(res);
	res.json(servico.resumoPublico(s));
});

module.exports.cancelar = rota('cancelar', async (req, res, l) => {
	const ip = req.ipVisitante;
	if (!limites.cancelamentosPorIp.consumir(ip)) return muitasTentativas(res, limites.cancelamentosPorIp.segundosRestantes(ip));
	const corpo = req.body || {};
	const r = await servico.cancelarPublico(l, corpo.cancelar, corpo.motivo);
	if (!r) return naoEncontrado(res);
	req._usuarioAuditoria = { apelido: 'LINK', nome: `${r.antes.nome} (pelo link de agendamento)` };
	await auditoria.registrar(req, {
		tabela: 'agenda_solicitacao', entidade: 'Pedido de reunião', registroId: r.depois.id, acao: 'A',
		antes: { situacao: r.antes.situacao_nome }, depois: { situacao: r.depois.situacao_nome, motivo: r.depois.motivo },
		rotulos: { situacao: 'Situação', motivo: 'Motivo' }, descricao: `Pedido de reunião cancelado por ${r.antes.nome}`,
	});
	await servico.notificar('cancelado', r.depois);
	await servico.enviarEmail('cancelado', r.depois, { conviteCancelado: r.antes.situacao === 'A' });
	if (r.antes.situacao === 'A') require('../../services/vendas/agenda/google/servico').sincronizarDepois([r.antes.colaborador]);
	res.json({ ...servico.resumoPublico(r.depois), message: 'Reunião cancelada.' });
});
