const auditoria = require('../../utils/auditoria');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/agenda');

/*
 * Venda e Faturamento > Utilitários > Agenda (TfrmAgenda do desktop): só a parte HTTP. As regras ficam em
 * services/vendas/agenda.
 *
 *   GET    /agenda/opcoes            o próprio colaborador, colaboradores e departamentos (com a 578.05) e o que pode
 *   GET    /agenda                   compromissos do período (inicio, fim, colaboradores, departamentos)
 *   GET    /agenda/leads             busca de lead (texto)
 *   GET    /agenda/relativos         busca do "relativo a" (tipo: CAMPANHA|OPORTUNIDADE|PRODUTO, texto)
 *   GET    /agenda/:id               o compromisso com os envolvidos
 *   POST   /agenda                   novo compromisso (578.02)
 *   PUT    /agenda/:id               altera (578.03)
 *   DELETE /agenda/:id               exclui com as cópias dos envolvidos (578.04)
 *
 * Link de agendamento (578.06; services/vendas/agenda/link.js), sempre o do próprio usuário:
 *   GET    /agenda/link                       configuração do link (ou a sugerida, se ainda não existe) e pendentes
 *   PUT    /agenda/link                       grava a configuração (cria o link na primeira vez)
 *   POST   /agenda/link/novo_codigo           código novo (o endereço anterior deixa de funcionar)
 *   GET    /agenda/solicitacoes               pedidos de reunião (situacao P|A|R|C|todas, inicio e fim opcionais)
 *   POST   /agenda/solicitacoes/:id/aceitar   cria o compromisso e manda a confirmação com o convite
 *   POST   /agenda/solicitacoes/:id/recusar   { motivo } avisa quem pediu
 * A página pública fica em controllers/vendas/agenda_publico.js.
 * Sem a 578.05 o usuário só vê e mexe na própria agenda (e nos compromissos de que participa), como no desktop.
 */

const { PERMISSOES, NOMES_PERMISSOES } = servico.tabelas;
const tela = criarTela({
	nome: 'Agenda',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 578 - Agenda - Vendas &gt; Utilitários',
	permissoes: { acessar: PERMISSOES.consultar, novo: PERMISSOES.novo, alterar: PERMISSOES.alterar, excluir: PERMISSOES.excluir, outros: PERMISSOES.outros, link: PERMISSOES.link },
	nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'consultar a agenda',
});

const podeDe = (u) => ({ novo: Boolean(u.pode.novo), alterar: Boolean(u.pode.alterar), excluir: Boolean(u.pode.excluir), outros: Boolean(u.pode.outros), link: Boolean(u.pode.link) });

const ROTULOS = {
	assunto: 'Assunto', local: 'Local', inicio: 'Início', fim: 'Término', responsavel: 'Responsável', envolvidos: 'Envolvidos',
	lead: 'Lead', relativo: 'Relativo a', lembrete: 'Lembrete', cor: 'Cor',
};
const paraHistorico = (c) => ({
	assunto: c.assunto, local: c.local, inicio: String(c.inicio || '').replace('T', ' '), fim: String(c.fim || '').replace('T', ' '),
	responsavel: c.responsavel_nome ? `${c.responsavel} - ${c.responsavel_nome}` : c.responsavel,
	envolvidos: (c.envolvidos || []).map((e) => e.nome || e.codigo).join(', '),
	lead: c.lead ? `${c.lead}${c.lead_nome ? ` - ${c.lead_nome}` : ''}` : '',
	relativo: c.relativo ? `${c.relativo} ${c.relativo_id}${c.relativo_nome ? ` - ${c.relativo_nome}` : ''}` : '',
	lembrete: c.lembrete ? `${c.minutos_lembrete} min antes` : 'Não', cor: c.cor,
});

module.exports.opcoes = tela.rota('carregar a agenda', {}, async (req, res, usuario) => {
	res.json({ ...(await servico.consulta.opcoes(usuario)), pode: podeDe(usuario) });
});

module.exports.index = tela.rota('consultar os compromissos', {}, async (req, res, usuario) => {
	res.json(await servico.consulta.listar(req.query, usuario));
});

module.exports.leads = tela.rota('buscar leads', {}, async (req, res) => {
	res.json({ data: await servico.consulta.buscarLeads(req.query) });
});

module.exports.relativos = tela.rota('buscar', {}, async (req, res) => {
	res.json({ data: await servico.consulta.buscarRelativos(req.query) });
});

module.exports.detalhe = tela.rota('carregar o compromisso', {}, async (req, res, usuario) => {
	res.json({ ...(await servico.consulta.detalhe(req.params.id, usuario)), pode: podeDe(usuario) });
});

module.exports.novo = tela.rota('gravar o compromisso', { exige: 'novo', acao: 'incluir compromissos' }, async (req, res, usuario) => {
	const r = await servico.gravacao.incluir(req.body || {});
	const depois = await servico.consulta.detalhe(r.id, { ...usuario, pode: { ...usuario.pode, outros: true } });
	await auditoria.registrar(req, {
		tabela: 'agenda', entidade: 'Compromisso', registroId: r.id, acao: 'I', antes: {}, depois: paraHistorico(depois), rotulos: ROTULOS,
		descricao: `Compromisso "${depois.assunto}" incluído`,
	});
	return res.status(201).json({ id: r.id, message: 'Compromisso gravado.' });
});

module.exports.alterar = tela.rota('gravar o compromisso', { exige: 'alterar', acao: 'alterar compromissos' }, async (req, res, usuario) => {
	const r = await servico.gravacao.alterar(req.params.id, req.body || {}, usuario);
	const depois = await servico.consulta.detalhe(r.id, { ...usuario, pode: { ...usuario.pode, outros: true } });
	await auditoria.registrar(req, {
		tabela: 'agenda', entidade: 'Compromisso', registroId: r.id, acao: 'A', antes: paraHistorico(r.antes), depois: paraHistorico(depois), rotulos: ROTULOS,
		descricao: `Compromisso "${depois.assunto}" alterado`,
	});
	return res.json({ id: r.id, message: 'Compromisso alterado.' });
});

module.exports.excluir = tela.rota('excluir o compromisso', { exige: 'excluir', acao: 'excluir compromissos' }, async (req, res, usuario) => {
	// Compromisso de um pedido aceito pelo link: o pedido vira cancelado e quem pediu é avisado (lido antes de excluir)
	const pedido = await servico.link.pedidoDoCompromisso(req.params.id);
	const r = await servico.gravacao.excluir(req.params.id, usuario);
	if (pedido) {
		const s = await servico.link.cancelarPeloColaborador(pedido, usuario);
		if (s) await servico.link.enviarEmail('cancelado', s, { conviteCancelado: true });
	}
	await auditoria.registrar(req, {
		tabela: 'agenda', entidade: 'Compromisso', registroId: r.antes.id, acao: 'E', antes: paraHistorico(r.antes), depois: {}, rotulos: ROTULOS,
		descricao: `Compromisso "${r.antes.assunto}" excluído`,
	});
	return res.json({ excluido: r.antes.id, message: 'Compromisso excluído.' });
});

/* ---------- Link de agendamento (578.06) ---------- */

const ROTULOS_PEDIDO = { situacao: 'Situação', motivo: 'Motivo', compromisso: 'Compromisso' };
const pedidoParaHistorico = (p) => ({ situacao: p.situacao_nome, motivo: p.motivo || '', compromisso: p.agenda ? String(p.agenda) : '' });
const LINK = { exige: 'link', acao: 'usar o link de agendamento' };

module.exports.linkConfiguracao = tela.rota('carregar o link de agendamento', LINK, async (req, res, usuario) => {
	res.json(await servico.link.configuracao(usuario));
});

module.exports.linkGravar = tela.rota('gravar o link de agendamento', LINK, async (req, res, usuario) => {
	const r = await servico.link.gravar(usuario, req.body || {});
	await auditoria.registrar(req, {
		tabela: 'agenda_link', entidade: 'Link de agendamento', registroId: r.depois.id, acao: r.antes ? 'A' : 'I',
		antes: servico.link.paraHistorico(r.antes), depois: servico.link.paraHistorico(r.depois), rotulos: servico.link.ROTULOS_LINK,
		descricao: `Link de agendamento ${r.antes ? 'alterado' : 'criado'}`,
	});
	res.json({ ...servico.link.paraTela(r.depois), message: r.depois.ativo ? 'Link de agendamento gravado. Já pode ser compartilhado.' : 'Link de agendamento gravado (desativado).' });
});

module.exports.linkNovoCodigo = tela.rota('gerar um código novo', LINK, async (req, res, usuario) => {
	const l = await servico.link.novoCodigo(usuario);
	await auditoria.registrar(req, {
		tabela: 'agenda_link', entidade: 'Link de agendamento', registroId: l.id, acao: 'A', antes: { codigo: 'anterior' }, depois: { codigo: 'novo' },
		rotulos: { codigo: 'Código do link' }, descricao: 'Código novo do link de agendamento (o endereço anterior deixou de funcionar)',
	});
	res.json({ ...servico.link.paraTela(l), message: 'Código novo gerado. O endereço anterior não funciona mais.' });
});

module.exports.solicitacoes = tela.rota('consultar os pedidos de reunião', LINK, async (req, res, usuario) => {
	res.json({ data: await servico.link.listarSolicitacoes(usuario, req.query) });
});

/** Mensagem da resposta com o resultado do e-mail a quem pediu. */
const comEmail = (texto, envio) => (envio.ok ? `${texto} Quem pediu foi avisado por e-mail.` : `${texto} Atenção: o e-mail a quem pediu não foi enviado (${envio.erro}).`);

module.exports.aceitar = tela.rota('aceitar o pedido de reunião', LINK, async (req, res, usuario) => {
	const r = await servico.link.aceitar(req.params.id, usuario);
	await auditoria.registrar(req, {
		tabela: 'agenda_solicitacao', entidade: 'Pedido de reunião', registroId: r.depois.id, acao: 'A',
		antes: pedidoParaHistorico(r.antes), depois: pedidoParaHistorico(r.depois), rotulos: ROTULOS_PEDIDO, descricao: `Pedido de reunião de ${r.depois.nome} aceito`,
	});
	const envio = await servico.link.enviarEmail('confirmado', r.depois);
	res.json({ id: r.depois.id, agenda: r.depois.agenda, email: envio, message: comEmail('Pedido aceito e incluído na sua agenda.', envio) });
});

module.exports.recusar = tela.rota('recusar o pedido de reunião', LINK, async (req, res, usuario) => {
	const r = await servico.link.recusar(req.params.id, usuario, (req.body || {}).motivo);
	await auditoria.registrar(req, {
		tabela: 'agenda_solicitacao', entidade: 'Pedido de reunião', registroId: r.depois.id, acao: 'A',
		antes: pedidoParaHistorico(r.antes), depois: pedidoParaHistorico(r.depois), rotulos: ROTULOS_PEDIDO, descricao: `Pedido de reunião de ${r.depois.nome} recusado`,
	});
	const envio = await servico.link.enviarEmail('recusado', r.depois);
	res.json({ id: r.depois.id, email: envio, message: comEmail('Pedido recusado.', envio) });
});
