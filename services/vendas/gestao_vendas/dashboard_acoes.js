const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const parametrosCliente = require('../../../utils/parametros_cliente');
const ra = require('./dashboard_acoes_regras');
const t = require('./tabelas');

/*
 * Ações do Dashboard da Gestão de Vendas (etapa 2): efetuar contato, agendar/reagendar/concluir retorno, atualizar
 * telefone e e-mail e a lista de clientes que vão perder a carteira na troca automática de vendedor. Regras puras em
 * dashboard_acoes_regras.js; a parte HTTP (permissões, auditoria) em controllers/vendas/gestao_vendas.js.
 *
 * ctx: o do dashboard ({ usuario, pode, filiais, ... }) com as permissões 482.01/.02/.04/.09/.10 e 479.09.
 * O cliente precisa estar na carteira de um vendedor que o usuário vê (a mesma regra da prévia).
 */

const numero = (v) => Number(v) || 0;
const CACHE_MS = 60 * 1000;
const cachePrevisao = new Map();

/** Cliente da carteira de um vendedor visível ao usuário (404 se não), com o que as ações usam. */
async function clienteVisivel(id, ctx, lerVendedor) {
	const codigo = numero(id);
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido, VENDEDOR AS vendedor, REDE_GRUPO AS rede,
		TRIM(CELULAR) AS celular, TRIM(EMAIL) AS email, TRIM(EMAIL_C) AS email_cobranca, TRIM(TELEFONE_COM) AS telefone, TRIM(TELEFONE_RES) AS telefone_res,
		IF(DATA_ULT_CONTATO > '1900-01-01', DATE_FORMAT(DATA_ULT_CONTATO, '%Y-%m-%d'), NULL) AS ultimo_contato,
		IF(DATA_HORA_RETORNO > '1900-01-01', DATE_FORMAT(DATA_HORA_RETORNO, '%Y-%m-%d %H:%i'), NULL) AS retorno, RETORNO_CONCLUIDO AS retorno_concluido,
		IF(DATA_RECAD > '1900-01-01', DATE_FORMAT(DATA_RECAD, '%Y-%m-%d'), NULL) AS recadastro
		FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: codigo });
	if (!c) throw new ErroBaixa(404, 'Cliente não encontrado.');
	const vendedor = numero(c.vendedor);
	if (vendedor !== ctx.usuario.codigo && (!ctx.pode.vendedores || !(await lerVendedor(vendedor, ctx)))) {
		throw new ErroBaixa(404, 'Cliente não encontrado na carteira dos vendedores que você pode ver.');
	}
	return { ...c, codigo, vendedor, rede: numero(c.rede), outro: vendedor !== ctx.usuario.codigo };
}

// ---------------------------------------------------------------- contatos efetuados

/**
 * Contatos (compradores) e os contatos efetuados do cliente (50 por vez, a partir de `offset`), com os totais do
 * desktop (total e não efetivados), o vendedor do cliente (sem vendedor o desktop avisa) e o que o usuário pode fazer.
 */
async function contatos(c, ctx, { offset = 0 } = {}) {
	const inicio = Math.max(parseInt(offset, 10) || 0, 0);
	const [compradores, efetuados, [totais], [vendedor]] = await Promise.all([
		b.consultar(`SELECT TRIM(NOME) AS nome, TRIM(SETOR) AS setor, TRIM(TELEFONE) AS telefone, TRIM(CELULAR) AS celular, TRIM(EMAIL) AS email
			FROM ${b.PUB()}.cli_cont WHERE CLIENTE = :c AND COMPRADOR = 'S' ORDER BY SEQUENCIA LIMIT 20`, { c: c.codigo }),
		b.consultar(`SELECT a.ID_AUDITORIA AS id, DATE_FORMAT(a.DATA_REGISTRO, '%Y-%m-%d') AS data, TIME_FORMAT(a.HORA_REGISTRO, '%H:%i') AS hora,
			a.\`STATUS\` AS canal, a.EFETIVADO AS efetivado, a.MENSAGEM AS mensagem, a.LIG_ID_USUARIO AS usuario,
			TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) AS usuario_nome
			FROM ${b.PUB()}.cad_clie_auditoria a LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = a.LIG_ID_USUARIO
			WHERE a.LIG_ID_CLIENTE = :c AND a.\`STATUS\` IN (:canais) ORDER BY a.DATA_REGISTRO DESC, a.HORA_REGISTRO DESC, a.ID_AUDITORIA DESC LIMIT 50 OFFSET :inicio`,
		{ c: c.codigo, canais: Object.keys(t.CANAIS), inicio }),
		b.consultar(`SELECT COUNT(*) AS total, SUM(IFNULL(EFETIVADO, 'N') <> 'S') AS nao_efetivados FROM ${b.PUB()}.cad_clie_auditoria
			WHERE LIG_ID_CLIENTE = :c AND \`STATUS\` IN (:canais)`, { c: c.codigo, canais: Object.keys(t.CANAIS) }),
		c.vendedor ? b.consultar(`SELECT TRIM(COALESCE(NULLIF(TRIM(APELIDO), ''), NOME)) AS nome FROM ${b.PUB()}.cad_vend WHERE CODIGO = :v`, { v: c.vendedor }) : [null],
	]);
	const podeOutro = !c.outro || ctx.pode.contatos_outros;
	return {
		cliente: { codigo: c.codigo, nome: c.nome, apelido: c.apelido, rede: c.rede, ultimo_contato: c.ultimo_contato, celular: c.celular, telefone: c.telefone, telefone_res: c.telefone_res,
			vendedor: c.vendedor || 0, vendedor_nome: (vendedor && vendedor.nome) || '' },
		compradores,
		efetuados: efetuados.map((x) => ({ ...x, id: numero(x.id), usuario: numero(x.usuario), canal_nome: t.CANAIS[x.canal] || x.canal, efetivado: x.efetivado === 'S' })),
		totais: { contatos: numero(totais && totais.total), nao_efetivados: numero(totais && totais.nao_efetivados) },
		proximo: inicio + efetuados.length < numero(totais && totais.total) ? inicio + efetuados.length : null,
		canais: ra.CANAIS_NOVOS,
		pode: { novo: Boolean(ctx.pode.contatos_novo && podeOutro), excluir: Boolean(ctx.pode.contatos_excluir && podeOutro) },
	};
}

/**
 * Novo contato efetuado (btnGravarClick do desktop): grava com o usuário logado e, se efetivado, a data do último
 * contato no cliente e em todos os clientes da mesma rede/grupo. Devolve o registro e os clientes atualizados.
 */
async function incluirContato(c, corpo, ctx) {
	const d = ra.contato(corpo);
	const { data, hora } = b.agora();
	return b.emTransacao(null, async (tr) => {
		const id = await b.inserir(`INSERT INTO ${b.PUB()}.cad_clie_auditoria (LIG_ID_CLIENTE, LIG_ID_USUARIO, REGISTRO, \`STATUS\`, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO, DATA_ALTERACAO, EFETIVADO)
			VALUES (:c, :u, 'False', :canal, :mensagem, :data, :hora, :data, :efetivado)`,
		{ c: c.codigo, u: ctx.usuario.codigo, canal: d.canal, mensagem: d.mensagem, data, hora, efetivado: d.efetivado ? 'S' : 'N' }, tr);
		let atualizados = [];
		if (d.efetivado) {
			atualizados = c.rede
				? (await b.consultar(`SELECT CODIGO AS codigo FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c OR REDE_GRUPO = :r`, { c: c.codigo, r: c.rede }, tr)).map((x) => numero(x.codigo))
				: [c.codigo];
			await b.executar(`UPDATE ${b.PUB()}.cad_clie SET DATA_ULT_CONTATO = :data WHERE CODIGO IN (:codigos)`, { data, codigos: atualizados }, tr);
		}
		return { id: numero(id), data, hora, ...d, atualizados };
	});
}

/** Exclui um contato manual do cliente pelo código do registro (o desktop procurava pelo vendedor e não achava os de outro usuário). */
async function excluirContato(c, idContato) {
	const [a] = await b.consultar(`SELECT ID_AUDITORIA AS id, \`STATUS\` AS canal, MENSAGEM AS mensagem, DATE_FORMAT(DATA_REGISTRO, '%Y-%m-%d') AS data,
		TIME_FORMAT(HORA_REGISTRO, '%H:%i:%s') AS hora, EFETIVADO AS efetivado FROM ${b.PUB()}.cad_clie_auditoria
		WHERE ID_AUDITORIA = :id AND LIG_ID_CLIENTE = :c AND \`STATUS\` IN (:canais)`, { id: numero(idContato), c: c.codigo, canais: Object.keys(t.CANAIS) });
	if (!a) throw new ErroBaixa(404, 'Contato não encontrado neste cliente.');
	await b.executar(`DELETE FROM ${b.PUB()}.cad_clie_auditoria WHERE ID_AUDITORIA = :id`, { id: numero(a.id) });
	return { ...a, id: numero(a.id), canal_nome: t.CANAIS[a.canal] || a.canal };
}

// ---------------------------------------------------------------- observações

/** Observações do cliente (Form_ObsCliente do desktop), da mais recente para a mais antiga, 50 por vez a partir de `offset`. */
async function observacoes(c, ctx, { offset = 0 } = {}) {
	const inicio = Math.max(parseInt(offset, 10) || 0, 0);
	const [linhas, [t0]] = await Promise.all([
		b.consultar(`SELECT o.CODIGO AS id, IF(o.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d'), NULL) AS data,
			TIME_FORMAT(o.HORA_CADASTRO, '%H:%i') AS hora, o.OBSERVACAO AS texto, o.USUARIO AS usuario, TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) AS usuario_nome
			FROM ${b.PRI()}.obs_cli o LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = o.USUARIO
			WHERE o.CLIENTE = :c ORDER BY o.DATA_CADASTRO DESC, o.HORA_CADASTRO DESC, o.CODIGO DESC LIMIT 50 OFFSET :inicio`, { c: c.codigo, inicio }),
		b.consultar(`SELECT COUNT(*) AS total FROM ${b.PRI()}.obs_cli WHERE CLIENTE = :c`, { c: c.codigo }),
	]);
	const total = numero(t0 && t0.total);
	return {
		data: linhas.map((l) => ({ ...l, id: numero(l.id), usuario: numero(l.usuario), texto: String(l.texto || '') })),
		total, proximo: inicio + linhas.length < total ? inicio + linhas.length : null,
		pode: { novo: Boolean(ctx.pode.observacoes_novo), excluir: Boolean(ctx.pode.observacoes_excluir) },
	};
}

async function incluirObservacao(c, corpo, ctx) {
	const texto = ra.observacao(corpo);
	const { data, hora } = b.agora();
	const id = await b.inserir(`INSERT INTO ${b.PRI()}.obs_cli (CLIENTE, USUARIO, DATA_CADASTRO, HORA_CADASTRO, OBSERVACAO) VALUES (:c, :u, :data, :hora, :texto)`,
		{ c: c.codigo, u: ctx.usuario.codigo, data, hora, texto });
	return { id: numero(id), data, hora, texto };
}

/** Exclui a observação do cliente (404 se for de outro cliente). */
async function excluirObservacao(c, idObservacao) {
	const [o] = await b.consultar(`SELECT CODIGO AS id, OBSERVACAO AS texto FROM ${b.PRI()}.obs_cli WHERE CODIGO = :id AND CLIENTE = :c`, { id: numero(idObservacao), c: c.codigo });
	if (!o) throw new ErroBaixa(404, 'Observação não encontrada neste cliente.');
	await b.executar(`DELETE FROM ${b.PRI()}.obs_cli WHERE CODIGO = :id AND CLIENTE = :c`, { id: numero(o.id), c: c.codigo });
	return { id: numero(o.id), texto: String(o.texto || '') };
}

// ---------------------------------------------------------------- retorno

/** Observação mais recente do cliente (a do último agendamento, gravada por Agendar retorno). */
async function ultimaObservacao(codigo, tr = null) {
	const [o] = await b.consultar(`SELECT o.CODIGO AS codigo, o.OBSERVACAO AS texto, o.USUARIO AS usuario, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') AS data,
		TRIM(COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME)) AS usuario_nome
		FROM ${b.PRI()}.obs_cli o LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = o.USUARIO WHERE o.CLIENTE = :c ORDER BY o.CODIGO DESC LIMIT 1`, { c: codigo }, tr);
	return o ? { ...o, codigo: numero(o.codigo), usuario: numero(o.usuario), texto: String(o.texto || '') } : null;
}

/** Retorno do cliente e os responsáveis que podem ser escolhidos. */
async function lerRetorno(c, ctx) {
	const responsaveis = ctx.pode.vendedores
		? await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido FROM ${b.PUB()}.cad_vend WHERE CODIGO <> 0 AND (ATIVO = 'S' OR CODIGO IN (:u, :v)) ORDER BY NOME`,
			{ u: ctx.usuario.codigo, v: c.vendedor })
		: await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido FROM ${b.PUB()}.cad_vend WHERE CODIGO IN (:u, :v) AND CODIGO <> 0 ORDER BY NOME`,
			{ u: ctx.usuario.codigo, v: c.vendedor });
	return {
		cliente: { codigo: c.codigo, nome: c.nome, apelido: c.apelido, vendedor: c.vendedor },
		retorno: c.retorno, concluido: c.retorno_concluido === 'S', observacao: c.retorno ? await ultimaObservacao(c.codigo) : null,
		responsaveis: responsaveis.map((r) => ({ codigo: numero(r.codigo), nome: r.nome || '', apelido: r.apelido || '' })),
		responsavel_padrao: c.vendedor || ctx.usuario.codigo,
		pode: { gravar: !c.outro || Boolean(ctx.pode.contatos_outros) },
	};
}

/**
 * Agenda (ou reagenda) o retorno: data/hora no cliente, não concluído, e a observação do agendamento (TFRM_RetornoCliente).
 * Reagendar altera só a observação do último agendamento (o desktop regravava todas as observações do usuário no cliente).
 */
async function gravarRetorno(c, corpo, ctx, { reagendar = false } = {}) {
	const d = ra.retorno(corpo);
	const [resp] = await b.consultar(`SELECT CODIGO AS codigo FROM ${b.PUB()}.cad_vend WHERE CODIGO = :r`, { r: d.responsavel });
	if (!resp) throw new ErroBaixa(422, 'Responsável não encontrado no cadastro de colaboradores.', { erros: ['Responsável não encontrado no cadastro de colaboradores.'] });
	if (!ctx.pode.vendedores && ![ctx.usuario.codigo, c.vendedor].includes(d.responsavel)) throw new ErroBaixa(403, 'Você só pode escolher você mesmo ou o vendedor do cliente como responsável.');
	const { data, hora } = b.agora();
	return b.emTransacao(null, async (tr) => {
		await b.executar(`UPDATE ${b.PUB()}.cad_clie SET DATA_HORA_RETORNO = :dh, RETORNO_CONCLUIDO = 'N' WHERE CODIGO = :c`, { dh: d.dataHora, c: c.codigo }, tr);
		// Reagendar só reaproveita a observação quando há retorno em aberto (sem ele, a última observação pode ser outra anotação)
		const obs = reagendar && c.retorno && c.retorno_concluido !== 'S' ? await ultimaObservacao(c.codigo, tr) : null;
		let codigoObs;
		if (obs) {
			await b.executar(`UPDATE ${b.PRI()}.obs_cli SET USUARIO = :u, DATA_CADASTRO = :data, HORA_CADASTRO = :hora, OBSERVACAO = :texto WHERE CODIGO = :o`,
				{ u: d.responsavel, data, hora, texto: d.observacao, o: obs.codigo }, tr);
			codigoObs = obs.codigo;
		} else {
			codigoObs = await b.inserir(`INSERT INTO ${b.PRI()}.obs_cli (CLIENTE, USUARIO, DATA_CADASTRO, HORA_CADASTRO, OBSERVACAO) VALUES (:c, :u, :data, :hora, :texto)`,
				{ c: c.codigo, u: d.responsavel, data, hora, texto: d.observacao }, tr);
		}
		return { retorno: d.dataHora.slice(0, 16), observacao: d.observacao, responsavel: d.responsavel, observacao_codigo: numero(codigoObs), antes: { retorno: c.retorno, concluido: c.retorno_concluido === 'S' } };
	});
}

/** Conclui o retorno do cliente (ppClienteConcluirRetornoClick do aviso do desktop). */
async function concluirRetorno(c) {
	if (!c.retorno) throw new ErroBaixa(422, 'Este cliente não tem retorno agendado.');
	if (c.retorno_concluido === 'S') throw new ErroBaixa(422, 'O retorno deste cliente já está concluído.');
	await b.executar(`UPDATE ${b.PUB()}.cad_clie SET RETORNO_CONCLUIDO = 'S' WHERE CODIGO = :c`, { c: c.codigo });
	return { retorno: c.retorno };
}

// ---------------------------------------------------------------- telefone e e-mail

const separar = (v) => String(v || '').split(/[;,]/).map((e) => e.trim()).filter(Boolean);

function lerTelefoneEmail(c) {
	return {
		cliente: { codigo: c.codigo, nome: c.nome, apelido: c.apelido, recadastro: c.recadastro },
		celular: c.celular || '', emails: separar(c.email), emails_cobranca: separar(c.email_cobranca),
	};
}

/**
 * Grava celular, e-mails do cliente e de cobrança (TfrmAlteraEMail.btnConfirmaClick): só quando algo mudou; renova a
 * data de recadastro e grava o histórico do cliente com o antes e o depois.
 */
async function gravarTelefoneEmail(c, corpo, ctx) {
	const depois = ra.telefoneEmail(corpo);
	const antes = { celular: c.celular || '', email: c.email || '', email_cobranca: c.email_cobranca || '' };
	const mudou = ['celular', 'email', 'email_cobranca'].some((k) => String(antes[k]).trim() !== String(depois[k]).trim());
	if (!mudou) return { alterado: false, antes, depois };
	const { data, hora } = b.agora();
	await b.emTransacao(null, async (tr) => {
		await b.executar(`UPDATE ${b.PUB()}.cad_clie SET CELULAR = :celular, EMAIL = :email, EMAIL_C = :email_cobranca, DATA_RECAD = :data WHERE CODIGO = :c`,
			{ ...depois, data, c: c.codigo }, tr);
		await b.inserir(`INSERT INTO ${b.PUB()}.cad_clie_auditoria (LIG_ID_CLIENTE, LIG_ID_USUARIO, REGISTRO, \`STATUS\`, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
			VALUES (:c, :u, 'True', 'ALTERAÇÃO TELEFONE OU EMAIL', :mensagem, :data, :hora)`,
		{ c: c.codigo, u: ctx.usuario.codigo, mensagem: ra.mensagemTelefoneEmail(antes, depois), data, hora }, tr);
	});
	return { alterado: true, antes, depois, recadastro: data };
}

// ---------------------------------------------------------------- troca automática de vendedor

/** Parâmetros da troca automática (Parâmetros do sistema) e se o vendedor participa dela. */
async function parametrosAlteracao(vendedor) {
	const s = await parametrosCliente.sistema().catch(() => ({}));
	const ativa = String(s.ALTERACAO_AUTOMATICA_VENDEDOR || 'N') === 'S';
	const dias = numero(s.ALTERACAO_AUTOMATICA_VEND_DIAS);
	const novo = numero(s.ALTERACAO_AUTOMATIC_VENDEDOR_ID);
	const [v] = await b.consultar(`SELECT IFNULL(ATUALIZAR_CLIENTES_VENDEDOR_AUT, 'S') AS aut FROM ${b.PUB()}.cad_vend WHERE CODIGO = :v`, { v: vendedor }).catch(() => [{ aut: 'S' }]);
	const participa = !v || v.aut !== 'N';
	let motivo = '';
	if (!ativa) motivo = 'A alteração automática de vendedor está desligada nos Parâmetros do sistema.';
	else if (!dias) motivo = 'Os dias sem compra da alteração automática de vendedor estão zerados nos Parâmetros do sistema.';
	else if (vendedor === novo) motivo = 'Este é o vendedor que recebe os clientes na alteração automática.';
	else if (!participa) motivo = 'Este vendedor está marcado para não ter os clientes trocados automaticamente (cadastro do colaborador).';
	return { ativa: !motivo, motivo, dias, novo };
}

/**
 * Dias que faltam para cada cliente ativo do vendedor trocar de vendedor (Map codigo → restantes; só os que trocam).
 * Guardado por um minuto, como a classificação da carteira.
 */
async function previsoes(vendedor) {
	const p = await parametrosAlteracao(vendedor);
	if (!p.ativa) return { ...p, mapa: new Map(), detalhes: new Map() };
	const chave = `${b.PUB()}|${vendedor}|${p.dias}`;
	const guardado = cachePrevisao.get(chave);
	if (guardado && Date.now() - guardado.em < CACHE_MS) return { ...p, ...guardado.dados };
	const linhas = await b.consultar(`SELECT c.CODIGO AS codigo, c.REDE_GRUPO AS rede,
		IF(c.ULTIMA_COMPRA > '1900-01-01', DATEDIFF(CURDATE(), c.ULTIMA_COMPRA), NULL) AS dias_compra,
		COALESCE((SELECT DATEDIFF(CURDATE(), MAX(h.DATA)) FROM ${b.PUB()}.historico_vendedor_cliente h WHERE h.CLIENTE_ID = c.CODIGO),
			DATEDIFF(CURDATE(), IF(c.DATA_RECAD > '1900-01-01', c.DATA_RECAD, IF(c.DATA_CADASTRO > '1900-01-01', c.DATA_CADASTRO, NULL)))) AS dias_troca
		FROM ${b.PUB()}.cad_clie c WHERE c.ATIVO = 'S' AND c.VENDEDOR = :v`, { v: vendedor });
	const redes = [...new Set(linhas.map((l) => numero(l.rede)).filter(Boolean))];
	const porRede = new Map();
	if (redes.length) {
		const [compras, trocas] = await Promise.all([
			b.consultar(`SELECT REDE_GRUPO AS rede, MIN(IF(ULTIMA_COMPRA > '1900-01-01', DATEDIFF(CURDATE(), ULTIMA_COMPRA), NULL)) AS dias
				FROM ${b.PUB()}.cad_clie WHERE REDE_GRUPO IN (:r) GROUP BY REDE_GRUPO`, { r: redes }),
			b.consultar(`SELECT c.REDE_GRUPO AS rede, MIN(DATEDIFF(CURDATE(), h.DATA)) AS dias FROM ${b.PUB()}.historico_vendedor_cliente h
				JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = h.CLIENTE_ID WHERE c.REDE_GRUPO IN (:r) GROUP BY c.REDE_GRUPO`, { r: redes }),
		]);
		for (const x of compras) porRede.set(numero(x.rede), { compra: x.dias, troca: null });
		for (const x of trocas) porRede.set(numero(x.rede), { ...(porRede.get(numero(x.rede)) || { compra: null }), troca: x.dias });
	}
	const mapa = new Map();
	const detalhes = new Map();
	for (const l of linhas) {
		const codigo = numero(l.codigo);
		const rede = porRede.get(numero(l.rede));
		const restantes = ra.previsao(l, rede, p.dias);
		if (restantes === null) continue;
		mapa.set(codigo, restantes);
		detalhes.set(codigo, { dias_compra: l.dias_compra === null ? null : numero(l.dias_compra), dias_troca: l.dias_troca === null ? null : numero(l.dias_troca), rede: numero(l.rede) });
	}
	const dados = { mapa, detalhes };
	cachePrevisao.set(chave, { em: Date.now(), dados });
	if (cachePrevisao.size > 200) cachePrevisao.delete(cachePrevisao.keys().next().value);
	return { ...p, ...dados };
}

/** Clientes do vendedor que trocam de vendedor em até 15 dias (a tela "Clientes para Alteração Automática de Vendedor"). */
async function alteracaoAutomatica(v) {
	const p = await previsoes(v.codigo);
	const base = { vendedor: { codigo: v.codigo, nome: v.nome }, ativa: p.ativa, motivo: p.motivo, dias: p.dias, janela: ra.JANELA_ALTERACAO, data: [] };
	if (!p.ativa) return base;
	const codigos = [...p.mapa].filter(([, r]) => r <= ra.JANELA_ALTERACAO).map(([c]) => c);
	if (!codigos.length) return base;
	const [linhas, novo] = await Promise.all([
		b.consultar(`SELECT c.CODIGO AS codigo, TRIM(c.NOME) AS nome, TRIM(c.APELIDO) AS apelido, TRIM(c.CIDADE) AS cidade, TRIM(c.ESTADO) AS estado,
			IF(c.ULTIMA_COMPRA > '1900-01-01', DATE_FORMAT(c.ULTIMA_COMPRA, '%Y-%m-%d'), NULL) AS ultima_compra, TRIM(rg.NOME) AS rede_nome,
			IF(c.DATA_ATRIBUICAO_VENDEDOR > '1900-01-01', DATEDIFF(CURDATE(), c.DATA_ATRIBUICAO_VENDEDOR), NULL) AS dias_vendedor
			FROM ${b.PUB()}.cad_clie c LEFT JOIN ${b.PUB()}.redes_grupos rg ON rg.CODIGO = c.REDE_GRUPO AND c.REDE_GRUPO <> 0 WHERE c.CODIGO IN (:c)`, { c: codigos }),
		b.consultar(`SELECT TRIM(COALESCE(NULLIF(TRIM(APELIDO), ''), NOME)) AS nome FROM ${b.PUB()}.cad_vend WHERE CODIGO = :n`, { n: p.novo }),
	]);
	const data = linhas.map((l) => {
		const codigo = numero(l.codigo);
		const restantes = p.mapa.get(codigo);
		return { ...l, codigo, dias_vendedor: l.dias_vendedor === null ? null : numero(l.dias_vendedor), ...p.detalhes.get(codigo), restantes, faixa: ra.faixa(restantes) };
	}).sort((a, x) => a.restantes - x.restantes || String(a.nome).localeCompare(String(x.nome)));
	return { ...base, novo_vendedor: { codigo: p.novo, nome: (novo[0] && novo[0].nome) || '' }, data };
}

function limparCache() {
	cachePrevisao.clear();
}

module.exports = {
	clienteVisivel, observacoes, incluirObservacao, excluirObservacao, contatos, incluirContato, excluirContato, lerRetorno, gravarRetorno, concluirRetorno, lerTelefoneEmail, gravarTelefoneEmail,
	parametrosAlteracao, previsoes, alteracaoAutomatica, limparCache,
};
