const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const baixa = require('../../services/financeiro/baixa');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const faturarRecebimento = require('../../services/vendas/faturar_recebimento');
const { acessoRecebimentos, tituloLiberado } = require('./contas_receber');

/*
 * Baixa de títulos pelo SAX Web (ponto único: services/financeiro/baixa/). Com o caixa do usuário aberto, a baixa
 * entra no caixa (Movimento de caixa); sem caixa aberto, na conta informada.
 *
 * Permissões: a receber 102.08 Baixar / 102.09 Estornar (e a visibilidade do contas a receber: vendedor/departamento,
 * origem e 142.04); a pagar 115.07 Baixar / 115.08 Estornar, 115.15 para baixar título não aprovado, e a lista de
 * fornecedores do colaborador. Empresa do título: só as liberadas ao usuário (404 nas demais).
 */

const PERMISSOES = {
	R: {
		baixar: ['102.08', 'Recebimentos', '102 - Geral', 'Baixar'], estornar: ['102.09', 'Recebimentos', '102 - Geral', 'Estornar'],
		novo: ['102.02', 'Recebimentos', '102 - Geral', 'Novo'], alterar: ['102.03', 'Recebimentos', '102 - Geral', 'Alterar'],
	},
	P: {
		novo: ['115.02', 'Pagamentos', '115 - Geral', 'Novo'], alterar: ['115.03', 'Pagamentos', '115 - Geral', 'Alterar'],
		baixar: ['115.07', 'Pagamentos', '115 - Geral', 'Baixar'], estornar: ['115.08', 'Pagamentos', '115 - Geral', 'Estornar'],
		semAprovacao: ['115.15', 'Pagamentos', '115 - Geral', 'Baixar pagamento sem aprovação'],
		alterarData: ['115.14', 'Pagamentos', '115 - Geral', 'Alterar data na Baixa de Pagamento'],
		recibo: ['115.12', 'Pagamentos', '115 - Geral', 'Emitir Recibo (baixados)'],
	},
};

/** Texto do aviso de permissão (o mesmo do 403), para a tela mostrar no cadeado sem chamar a API. */
function textoSemPermissao([codigo, grupo, item, funcao], acao) {
	return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; ${grupo} &gt; Lançamentos/baixas &gt; ${item} &gt; Marcar ${funcao} (${codigo})</small>`;
}
const NOMES = { R: { tabela: 'ct_receb', entidade: 'Conta a receber', titulo: 'título a receber' }, P: { tabela: 'ct_pagar', entidade: 'Conta a pagar', titulo: 'título a pagar' } };
const ROTULOS = { data_pagamento: 'Data do pagamento', valor_pago: 'Valor pago', caixa: 'Caixa', valor: 'Valor' };
const ROTULOS_ORIGINADOR = { ...ROTULOS, valor: 'Valor', desconto: 'Desconto', juros: 'Juros', parcial: 'Parcial', agrup_destino: 'Grupo do agrupamento' };

/** Log dos originadores baixados junto com um título a pagar gerado por agrupamento/desmembramento. */
async function auditarOriginadores(req, f, data) {
	if (!f.agrupamento) return;
	for (const o of f.agrupamento.originadores) {
		await auditoria.registrar(req, {
			tabela: 'ct_pagar', entidade: 'Conta a pagar', registroId: o.codigo, acao: 'A', antes: o.antes, depois: o.depois, rotulos: ROTULOS_ORIGINADOR,
			descricao: `baixa proporcional pela baixa do título ${f.codigo} gerado por agrupamento/desmembramento${o.restante ? `; restante de ${baixa.banco.moeda(o.restante.valor)} no título ${o.restante.codigo}` : ''}`,
		});
		await auditoria.logDesktop(req, '5', `BAIXA AUTO. DE PGTO. AGRUP./DESMEM. - Cód.: ${o.codigo}; Documento: ${o.documento || o.codigo}; Valor Pago: ${baixa.banco.moeda(o.depois.valor_pago)}; Data do Pgto.: ${baixa.banco.dataBr(data)}`);
	}
}

function corpoSemPermissao([codigo, grupo, item, funcao], acao) {
	return {
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; ${grupo} &gt; Lançamentos/baixas &gt; ${item} &gt; Marcar ${funcao} (${codigo})</small>`,
		permissao: codigo,
	};
}

function semPermissao(res, regra, acao) {
	return res.status(403).json(corpoSemPermissao(regra, acao));
}

/**
 * Liberação por supervisor (Responsavel.pas com edtUsuario.Tag = 1): colaborador ativo, com acesso e supervisor, com a
 * senha do login (mesmas regras e tentativas). Devolve { ok, codigo, apelido, nome } ou { ok: false, mensagem }.
 */
async function liberacaoSupervisor(dados) {
	const apelido = String((dados && dados.usuario) || '').trim();
	const senha = String((dados && dados.senha) ?? '');
	if (!apelido || !senha) return { ok: false, mensagem: 'Informe o usuário e a senha do supervisor que libera o pagamento.' };
	const acesso = require('../../services/vendas/colaborador_acesso');
	const r = await acesso.verificarLogin(apelido, senha, 'liberacao');
	// Senha certa mas vencida ou a trocar: vale para a liberação (a troca é feita no login dele)
	let codigo = r && r.ok ? Number(r.codigo) : 0;
	if (!codigo && r && r.troca_senha) {
		const [x] = await baixa.banco.consultar(`SELECT CODIGO AS codigo FROM ${baixa.banco.PUB()}.cad_vend WHERE APELIDO = :a AND ATIVO = 'S' AND ACESSO = 'S' ORDER BY CODIGO LIMIT 1`, { a: r.apelido || apelido });
		codigo = x ? Number(x.codigo) : 0;
	}
	if (!codigo) return { ok: false, mensagem: (r && r.mensagem) || 'Usuário ou senha inválidos.' };
	const [u] = await baixa.banco.consultar(`SELECT CODIGO AS codigo, TRIM(APELIDO) AS apelido, TRIM(NOME) AS nome, SUPERVISOR AS supervisor, ATIVO AS ativo, ACESSO AS acesso
		FROM ${baixa.banco.PUB()}.cad_vend WHERE CODIGO = :c`, { c: codigo });
	if (!u || String(u.ativo).toUpperCase() !== 'S' || String(u.acesso).toUpperCase() !== 'S') return { ok: false, mensagem: 'O colaborador informado está inativo ou sem acesso ao sistema.' };
	if (String(u.supervisor).toUpperCase() !== 'S') return { ok: false, mensagem: `${u.apelido} não é supervisor: só um supervisor libera o pagamento de título ainda não aprovado.` };
	return { ok: true, codigo: u.codigo, apelido: u.apelido, nome: u.nome };
}

/** Lotes contábeis das baixas de um título a pagar (prévia do estorno). */
async function lotesContabeisDoTitulo(codigo) {
	const v = [...(await baixa.titulo.vinculosCaixa(null, 'P', codigo)), ...(await baixa.titulo.vinculosConta(null, 'P', codigo))];
	const cods = [...new Set(v.map((x) => Number(x.cod_baixa)).filter((c) => c > 0))];
	const lotes = new Map();
	for (const c of cods.length ? cods : [0]) for (const l of await baixa.pagarContabil._internos.lotesDaBaixa(null, c, [codigo]).catch(() => [])) lotes.set(Number(l.id), l);
	return [...lotes.values()].map((l) => ({ id: l.id, total: baixa.banco.r2(l.total), encerrado: l.status === 'E' || l.competencia_status === 'E' }));
}

function responderErro(res, erro, acao) {
	if (erro instanceof baixa.ErroBaixa) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	console.error(`Baixa de títulos (${acao}):`, erro);
	return res.status(500).json({ message: `Não foi possível ${acao} agora. Tente novamente.` });
}

const tipoDe = (v) => {
	const t = String(v || '').toUpperCase();
	return t === 'R' || t === 'RECEBER' ? 'R' : t === 'P' || t === 'PAGAR' ? 'P' : '';
};

/** Confere se o usuário pode mexer no título (empresa, vendedor, fornecedor). Devolve a mensagem do bloqueio ou ''. */
async function bloqueioDoTitulo(req, tipo, t, acesso) {
	if (!(await filiais.liberada(req, t.filial))) return { status: 404, message: `${NOMES[tipo].titulo[0].toUpperCase()}${NOMES[tipo].titulo.slice(1)} ${t.codigo} não encontrado.` };
	// Visibilidade do contas a receber (vendedor/departamento 102.14/102.39, origem 141.07/154.01 e 142.04): fora dela, como se não existisse
	if (tipo === 'R' && !tituloLiberado(acesso, t)) return { status: 404, message: `Título a receber ${t.codigo} não encontrado.` };
	if (tipo === 'P' && !(await fornecedorColaborador.liberado(req, t.pessoa))) return { status: 403, message: fornecedorColaborador.MENSAGEM };
	return null;
}

/** GET /baixa_titulos/destino — onde a baixa vai entrar agora: o caixa aberto do usuário ou "informe a conta". */
module.exports.destino = async function (req, res) {
	try {
		const s = await baixa.caixa.abertaDoUsuario(null, req.userId);
		res.json(s
			? { tipo: 'caixa', sessao: helper.verificarCodificarPk(s.id), caixa: s.caixa, caixa_nome: s.caixa_nome, data_abertura: s.data_abertura, mensagem: `A baixa será lançada no caixa ${s.caixa_nome} (sessão ${s.id}), aberto em seu nome.` }
			: { tipo: 'conta', sessao: null, mensagem: 'Você não tem caixa aberto: informe a conta em que a baixa será lançada.' });
	} catch (erro) {
		return responderErro(res, erro, 'consultar o caixa aberto');
	}
};

/**
 * POST /baixa_titulos — { tipo: 'R'|'P', titulos: [{ codigo, desconto?, juros?, multa?, valor_pago? }], data?,
 * especie?: 'D' (dinheiro) | 'X' (Pix), conta? (sem caixa aberto), conta_pix? (Pix), historico?, conciliar? } e, nos
 * pagamentos, valor? (entregue; padrão o total), troco?, antecipar?, parcial? e superior? (confirmações: 409 com
 * { parcial: true, falta } ou { superior: true, sobra } enquanto não vierem).
 */
module.exports.baixar = async function (req, res) {
	try {
		const d = req.body || {};
		const tipo = tipoDe(d.tipo);
		if (!tipo) return res.status(422).json({ message: 'Informe o tipo dos títulos (R = a receber, P = a pagar).' });
		const p = PERMISSOES[tipo];
		if (!(await helper.verificarPermissao(p.baixar[0], req.userId))) return semPermissao(res, p.baixar, `baixar ${tipo === 'R' ? 'recebimentos' : 'pagamentos'}`);
		if (tipo === 'R') return await baixarRecebimento(req, res, d);
		const pedido = baixa.normalizarPedido({
			tipo, data: d.data, especie: d.especie || 'D', conta: d.conta, contaPix: d.conta_pix, historico: d.historico, conciliar: d.conciliar,
			valor: d.valor, troco: d.troco, antecipar: d.antecipar, parcial: d.parcial, superior: d.superior, formas: formasPagar(d.formas),
			titulos: (Array.isArray(d.titulos) ? d.titulos : []).map((x) => (typeof x === 'object' && x ? { ...x, codigo: helper.verificarDecodificarPk(x.codigo) } : { codigo: helper.verificarDecodificarPk(x) })),
		});

		// Acesso a cada título antes de gravar (o serviço confere de novo situação e valores, na transação)
		const acesso = tipo === 'R' ? await acessoRecebimentos(req) : null;
		if (acesso && !acesso.permitido) return res.status(403).json({ message: 'Acesso negado aos recebimentos.' });
		let precisaAprovacao = false;
		for (const x of pedido.titulos) {
			const t = await baixa.titulo.ler(null, tipo, x.codigo);
			if (!t) continue;
			const bloqueio = await bloqueioDoTitulo(req, tipo, t, acesso || {});
			if (bloqueio) return res.status(bloqueio.status).json({ message: bloqueio.message });
			if (tipo === 'P') {
				// Aprovação por alçada: nem 115.15 nem supervisor baixam título que ainda não foi autorizado
				const alcada = await require('../../services/financeiro/alcada/motor').bloqueioDoTitulo(x.codigo);
				if (alcada) return res.status(409).json({ message: alcada.mensagem });
			}
			if (tipo === 'P' && t.liberado === 'N') precisaAprovacao = true;
		}
		let liberadoPor = null;
		if (precisaAprovacao && !(await helper.verificarPermissao(p.semAprovacao[0], req.userId))) {
			// Como o desktop (PAGAR.pas + Responsavel.pas): sem a 115.15, um supervisor libera com usuário e senha (fica no log)
			if (!d.liberacao) return res.status(403).json({ ...corpoSemPermissao(p.semAprovacao, 'baixar pagamentos ainda não aprovados'), liberacao_supervisor: true });
			const lib = await liberacaoSupervisor(d.liberacao);
			if (!lib.ok) return res.status(403).json({ message: lib.mensagem, liberacao_supervisor: true, liberacao_recusada: true });
			liberadoPor = lib;
		}
		if (pedido.conta || pedido.contaPix) {
			for (const c of [pedido.conta, pedido.contaPix].filter(Boolean)) {
				const conta = await baixa.conta.dados(null, c);
				if (conta && !(await filiais.liberada(req, conta.filial))) return res.status(422).json({ message: `A conta ${conta.nome} é de uma empresa não liberada para você.` });
				// Como o desktop (BAIXAR_RECEBER.pas): só as contas liberadas ao usuário em Contas do colaborador (supervisor: todas)
				if (conta && !(await contasAcesso.liberada(req, conta.codigo))) return res.status(422).json({ message: `A conta ${conta.nome} não está liberada para você (Cadastros > Colaboradores > Contas do colaborador).` });
			}
		}

		// Cheques emitidos: a conta do talão precisa estar liberada ao usuário (empresa e Contas do colaborador)
		const folhas = pedido.formas ? pedido.formas.emitidos.map((c) => c.folha) : [];
		if (folhas.length) {
			const contas = await baixa.banco.consultar(`SELECT DISTINCT ce.CONTA AS conta FROM ${baixa.banco.FIN()}.che_emit ce WHERE ce.CODIGO IN (:folhas)`, { folhas });
			for (const { conta: c } of contas) {
				const conta = await baixa.conta.dados(null, c);
				if (conta && !(await filiais.liberada(req, conta.filial))) return res.status(422).json({ message: `A conta ${conta.nome} do cheque é de uma empresa não liberada para você.` });
				if (conta && !(await contasAcesso.liberada(req, conta.codigo))) return res.status(422).json({ message: `A conta ${conta.nome} do cheque não está liberada para você (Cadastros > Colaboradores > Contas do colaborador).` });
			}
		}

		// Data diferente de hoje (sem caixa aberto) só com 115.14, como o desktop (BAIXAR_PAGAR.pas, dtDataPagtoChange)
		const podeAlterarData = await helper.verificarPermissao(p.alterarData[0], req.userId);
		if (liberadoPor) {
			await auditoria.logDesktop(req, '5', `LIBERAÇÃO DE PAGAMENTO DE CONTA REALIZADA PELO RESPONSÁVEL: ${liberadoPor.codigo} (${liberadoPor.apelido}) - Títulos: ${pedido.titulos.map((x) => x.codigo).join(', ')}`);
		}
		const r = await baixa.baixar(pedido, { usuario: req.userId, podeAlterarData, avisoData: textoSemPermissao(p.alterarData, 'alterar a data na baixa de pagamento') });
		const n = NOMES[tipo];
		for (const f of r.titulos) {
			await auditoria.registrar(req, {
				tabela: n.tabela, entidade: n.entidade, registroId: f.codigo, acao: 'A', antes: f.antes, depois: f.depois, rotulos: ROTULOS,
				descricao: `baixa ${r.destino.tipo === 'caixa' ? `no caixa ${r.destino.sessao}` : `na conta ${r.destino.conta_nome}`} (doc. ${f.documento || f.codigo})`,
			});
			await auditoria.logDesktop(req, '5', `BAIXA DE ${tipo === 'R' ? 'RECEBIMENTO' : 'PAGAMENTO'} - Documento: ${f.documento || f.codigo}; Valor Pago: ${baixa.banco.moeda(f.valor_pago)}; Data do Pgto.: ${baixa.banco.dataBr(r.data)}`);
			await auditarOriginadores(req, f, r.data);
			if (f.parcial) {
				await auditoria.registrar(req, {
					tabela: n.tabela, entidade: n.entidade, registroId: f.parcial.novo, acao: 'I', antes: null,
					depois: { valor: f.parcial.restante, vencimento: f.parcial.vencimento }, rotulos: { valor: 'Valor', vencimento: 'Vencimento' },
					descricao: `restante da baixa parcial do título ${f.codigo} (doc. ${f.documento || f.codigo})`,
				});
				await auditoria.logDesktop(req, '1', `PAGAMENTO - Cód.: ${f.parcial.novo}; Documento: ${f.documento || f.codigo}; Valor: ${baixa.banco.moeda(f.parcial.restante)} (restante da baixa parcial do Cód.: ${f.codigo})`);
			}
		}
		for (const c of r.creditos || []) {
			await auditoria.logDesktop(req, '3', `CRÉDITO DE FORNECEDOR - Cód.: ${c.id}; Fornecedor: ${c.fornecedor}; Valor: ${baixa.banco.moeda(c.valor)} - ${c.usado ? 'CRÉDITO USADO' : c.antecipado ? 'PAGAMENTO ANTECIPADO' : 'VALOR PAGO A MAIS'} NA BAIXA ${r.cod_baixa}`);
		}
		for (const c of r.cheques_emitidos || []) {
			await auditoria.logDesktop(req, '1', `Cheque emitido [${c.codigo}] Conta: ${c.conta} Nº Cheque: ${c.numero} Valor:${baixa.banco.moeda(c.valor)} Vcto.:${c.vencimento} - BAIXA ${r.cod_baixa}`);
		}
		for (const c of r.cheques_recebidos || []) {
			await auditoria.logDesktop(req, '2', `CHEQUE RECEBIDO - Cód.: ${c.codigo} - REPASSADO NA BAIXA DE PAGAMENTO ${r.cod_baixa}; Valor: ${baixa.banco.moeda(c.valor)}`);
		}
		const extra = [
			r.parcial ? `restante de R$ ${baixa.banco.moeda(baixa.banco.r2(r.total - r.pago))} em um título novo` : '',
			r.credito_gerado > 0 ? `R$ ${baixa.banco.moeda(r.credito_gerado)} de crédito para o fornecedor` : '',
			r.credito_usado > 0 ? `R$ ${baixa.banco.moeda(r.credito_usado)} do crédito do fornecedor usado` : '',
			(r.cheques_emitidos || []).length ? `${r.cheques_emitidos.length === 1 ? '1 cheque emitido' : `${r.cheques_emitidos.length} cheques emitidos`}` : '',
			(r.cheques_recebidos || []).length ? `${r.cheques_recebidos.length === 1 ? '1 cheque recebido repassado' : `${r.cheques_recebidos.length} cheques recebidos repassados`} ao fornecedor` : '',
			(r.creditos || []).some((c) => c.antecipado) ? 'pagamento antecipado lançado como crédito do fornecedor' : '',
		].filter(Boolean);
		res.status(201).json({
			message: `${r.titulos.length > 1 ? `${r.titulos.length} títulos baixados` : 'Título baixado'} ${r.destino.tipo === 'caixa' ? `no caixa ${r.destino.caixa_nome}` : `na conta ${r.destino.conta_nome}`}${extra.length ? `; ${extra.join('; ')}` : ''}.`,
			cod_baixa: r.cod_baixa, destino: { ...r.destino, saldos: undefined },
			total: r.total, pago: r.pago, troco: r.troco, parcial: !!r.parcial, credito_gerado: r.credito_gerado || 0, credito_usado: r.credito_usado || 0, formas: r.formas,
			cheques_emitidos: r.cheques_emitidos || [], cheques_recebidos: r.cheques_recebidos || [],
			liberado_por: liberadoPor ? { codigo: liberadoPor.codigo, nome: liberadoPor.nome } : null,
			// Integração contábil ativa: a tela pergunta "Deseja fazer o lançamento na contabilidade neste momento?"
			contabil: codificarContabil(await baixa.pagarContabil.sugestao(r.cod_baixa).catch(() => ({ integrar: false }))),
			titulos: r.titulos.map((f) => ({
				codigo: helper.verificarCodificarPk(f.codigo), documento: f.documento, valor_pago: f.valor_pago, lancamento_caixa: f.lancamento_caixa || null, lancamento_conta: f.lancamento_conta || null,
				lancamentos_separados: f.lancamentos_separados || [],
				restante: f.parcial ? { codigo: helper.verificarCodificarPk(f.parcial.novo), valor: f.parcial.restante, vencimento: f.parcial.vencimento } : null,
				originadores: f.agrupamento ? f.agrupamento.originadores.map((o) => ({ codigo: helper.verificarCodificarPk(o.codigo), documento: o.documento, valor_pago: o.depois.valor_pago, restante: o.restante ? o.restante.valor : 0 })) : [],
			})),
		});
	} catch (erro) {
		return responderErro(res, erro, 'baixar os títulos');
	}
};

/** POST /baixa_titulos/estorno — { tipo: 'R'|'P', codigo }. */
module.exports.estornar = async function (req, res) {
	try {
		const d = req.body || {};
		const tipo = tipoDe(d.tipo);
		if (!tipo) return res.status(422).json({ message: 'Informe o tipo do título (R = a receber, P = a pagar).' });
		const p = PERMISSOES[tipo];
		if (!(await helper.verificarPermissao(p.estornar[0], req.userId))) return semPermissao(res, p.estornar, `estornar baixas de ${tipo === 'R' ? 'recebimentos' : 'pagamentos'}`);
		if (tipo === 'R') return await estornarRecebimento(req, res, d);
		const codigo = Number(helper.verificarDecodificarPk(d.codigo)) || 0;
		const t = codigo ? await baixa.titulo.ler(null, tipo, codigo) : null;
		if (!t) return res.status(404).json({ message: `${NOMES[tipo].titulo[0].toUpperCase()}${NOMES[tipo].titulo.slice(1)} ${d.codigo || ''} não encontrado.`.trim() });
		const acesso = tipo === 'R' ? await acessoRecebimentos(req) : {};
		if (tipo === 'R' && !acesso.permitido) return res.status(403).json({ message: 'Acesso negado aos recebimentos.' });
		const bloqueio = await bloqueioDoTitulo(req, tipo, t, acesso);
		if (bloqueio) return res.status(bloqueio.status).json({ message: bloqueio.message });
		// Prévia para a confirmação: títulos originais do agrupamento que voltam a ficar em aberto junto
		if (d.simular === true || d.simular === 'S') {
			const grupo = Number(t.agrup_origem) > 0 && !(await baixa.grupoDeFaturaCartao(null, t.agrup_origem)) ? Number(t.agrup_origem) : 0;
			const origs = grupo ? (await baixa.titulo.originadores(null, grupo, { tipo })).filter((o) => o.codigo !== t.codigo) : [];
			// Créditos do fornecedor que o estorno desfaz (valor pago a mais e "Antecipar")
			const vCredito = await baixa.creditoFornecedor.vinculos(null, [t.codigo]);
			const antecipado = ((await baixa.dadosPagar(null, [t.codigo])).get(t.codigo) || {}).antecipado;
			return res.json({
				codigo: helper.verificarCodificarPk(t.codigo), documento: t.documento, agrupado_em: Number(t.agrup_destino) > 0,
				creditos: vCredito.filter((v) => String(v.tipo || '').toUpperCase() === 'C').map((v) => ({ valor: baixa.banco.r2(v.valor) })),
				creditos_usados: vCredito.filter((v) => String(v.tipo || '').toUpperCase() === 'D').map((v) => ({ valor: baixa.banco.r2(v.valor) })),
				cheques: (await baixa.pagarFormas.vinculosCheques(null, [t.codigo])).map((v) => ({
					tipo: v.emit_rec === 'E' ? 'emitido' : 'recebido', numero: v.numero, valor: baixa.banco.r2(v.valor), vencimento: v.vencimento, situacao: v.situacao,
				})),
				antecipado: antecipado ? baixa.banco.r2(t.valor_pago) : 0,
				lotes_contabeis: await lotesContabeisDoTitulo(t.codigo),
				originadores: origs.map((o) => ({ codigo: helper.verificarCodificarPk(o.codigo), documento: o.documento, valor: baixa.banco.r2(o.valor), valor_pago: baixa.banco.r2(o.valor_pago) })),
			});
		}

		const r = await baixa.estornar({ tipo, codigo });
		const n = NOMES[tipo];
		await auditoria.registrar(req, {
			tabela: n.tabela, entidade: n.entidade, registroId: r.codigo, acao: 'A', antes: r.antes, depois: r.depois, rotulos: ROTULOS,
			descricao: `estorno da baixa (doc. ${r.documento || r.codigo})${r.sessoes.length ? `; saiu do caixa ${r.sessoes.join(', ')}` : ''}`,
		});
		await auditoria.logDesktop(req, '5', `ESTORNO DE BAIXA DE ${tipo === 'R' ? 'RECEBIMENTO' : 'PAGAMENTO'} - Cód.: ${r.codigo}; Documento: ${r.documento || r.codigo}`);
		for (const o of r.originadores || []) {
			await auditoria.registrar(req, {
				tabela: n.tabela, entidade: n.entidade, registroId: o.codigo, acao: 'A', antes: o.antes, depois: o.depois, rotulos: ROTULOS_ORIGINADOR,
				descricao: `estorno da baixa do título ${r.codigo} gerado por agrupamento/desmembramento`,
			});
			await auditoria.logDesktop(req, '5', `ESTORNO DE PAGAMENTO - Cód.: ${o.codigo} - VIA ESTORNO DE PAGAMENTO - Cód.: ${r.codigo}; Documento: ${o.documento || o.codigo}`);
		}
		for (const c of r.creditos || []) {
			await auditoria.logDesktop(req, '3', `CRÉDITO DE FORNECEDOR - Cód.: ${c.codigo}${c.excluido ? ' (excluído)' : ' (Estorno de crédito)'}; Fornecedor: ${c.fornecedor}; Valor: ${baixa.banco.moeda(c.valor)} - VIA ESTORNO DE PAGAMENTO - Cód.: ${r.codigo}`);
		}
		const ch = r.cheques || { emitidos: [], recebidos: [] };
		for (const c of ch.emitidos) await auditoria.logDesktop(req, '3', `CHEQUE EMITIDO - Cód.: ${c.codigo} - VIA ESTORNO DE PAGAMENTO - Cód.: ${r.codigo}; Documento: ${r.documento || r.codigo}; Valor: ${baixa.banco.moeda(c.valor)}`);
		for (const c of ch.recebidos) await auditoria.logDesktop(req, '2', `CHEQUE RECEBIDO - Cód.: ${c.codigo} - VIA ESTORNO DE PAGAMENTO - Cód.: ${r.codigo}; Documento: ${r.documento || r.codigo}; Valor: ${baixa.banco.moeda(c.valor)}`);
		for (const l of r.lotes_contabeis || []) await auditoria.logDesktop(req, '5', `LOTE CONTÁBIL ${l.id} EXCLUÍDO - VIA ESTORNO DE PAGAMENTO - Cód.: ${r.codigo}; Valor: ${baixa.banco.moeda(l.total)}`);
		const qtd = (r.originadores || []).length;
		const creditos = (r.creditos || []).length;
		const partes = [
			creditos ? 'o crédito do fornecedor da baixa foi desfeito' : '',
			ch.emitidos.length ? `${ch.emitidos.length === 1 ? 'a folha do cheque emitido voltou' : `as ${ch.emitidos.length} folhas dos cheques emitidos voltaram`} a ficar em branco` : '',
			ch.recebidos.length ? `${ch.recebidos.length === 1 ? 'o cheque recebido voltou' : `os ${ch.recebidos.length} cheques recebidos voltaram`} para a carteira` : '',
			(r.lotes_contabeis || []).length ? `o lote contábil ${r.lotes_contabeis.map((l) => l.id).join(', ')} foi excluído` : '',
		].filter(Boolean);
		res.json({
			message: `Baixa estornada: o título voltou a ficar em aberto${qtd ? `, junto com ${qtd === 1 ? 'o título original' : `os ${qtd} títulos originais`} do agrupamento` : ''}${partes.length ? `; ${partes.join('; ')}` : ''}.`,
			sessoes: r.sessoes, lancamentos_excluidos: r.lancamentos_excluidos,
		});
	} catch (erro) {
		return responderErro(res, erro, 'estornar a baixa');
	}
};

// ------------------------------------------------------------------------------------------------ recebimentos

const receber = baixa.receber;
const cartoesBaixa = require('../../services/financeiro/baixa/cartao');
const jurosBaixa = require('../../services/financeiro/baixa/juros');
const boletoRegistrado = require('../../services/financeiro/baixa/boleto_registrado');
const PERMISSOES_RECEBER = ['102.17', '102.22', '102.24', '102.25', '102.37'];
const ROTULOS_RECEBER = { ...ROTULOS, desconto: 'Desconto', juros: 'Juros', multa: 'Multa', valor: 'Valor', valor_sem_atualizacao: 'Valor antes do índice financeiro', parcial: 'Parcial', agrup_destino: 'Grupo do agrupamento' };
const cod = (v) => helper.verificarCodificarPk(v);
const decod = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

/** Permissões da baixa de recebimentos que mudam o que a tela deixa fazer: { '102.17': true|false, ... }. */
async function permissoesReceber(req) {
	const r = {};
	for (const c of PERMISSOES_RECEBER) r[c] = await helper.verificarPermissao(c, req.userId);
	return r;
}

/** Contas para a baixa: as liberadas ao usuário (conta_vendedor) e das empresas liberadas; Pix: só as marcadas PIX. */
async function contasDaBaixa(req) {
	const db = require('../../databases/sq_financeiro');
	const { QueryTypes } = require('sequelize');
	const F = baixa.banco.FIN();
	const cond = await contasAcesso.condicaoCompleta(req, 'C');
	return db.query(`SELECT C.CODIGO AS codigo, TRIM(C.NOME) AS nome, C.TIPO_CONTA AS tipo, C.FILIAL AS filial, IFNULL(C.PIX, 'N') AS pix,
		IFNULL(C.ID_PLANOFINANCEIRO_PIX, 0) AS plano_pix, IFNULL(C.ID_CENTROCUSTO_PIX, 0) AS centro_pix
		FROM ${F}.ct_mvto C WHERE IFNULL(C.ATIVA, 'S') = 'S' AND C.TIPO_CONTA NOT IN ('C', 'T') ${cond} ORDER BY C.NOME`, { type: QueryTypes.SELECT });
}

/** Lê os títulos a receber pedidos e confere o acesso a cada um. Devolve { titulos } ou { erro: { status, message } }. */
async function titulosComAcesso(req, codigos) {
	const acesso = await acessoRecebimentos(req);
	if (!acesso.permitido) return { erro: { status: 403, message: 'Acesso negado aos recebimentos.' } };
	const titulos = [];
	for (const c of codigos) {
		const t = await baixa.titulo.ler(null, 'R', c);
		if (!t) return { erro: { status: 404, message: `Título a receber ${cod(c)} não encontrado.` } };
		const bloqueio = await bloqueioDoTitulo(req, 'R', t, acesso);
		if (bloqueio) return { erro: bloqueio };
		titulos.push(t);
	}
	return { titulos };
}

/**
 * GET /baixa_titulos/preparar?codigos=1,2&data=AAAA-MM-DD — dados da janela de baixa de recebimentos: títulos com juros e
 * multa sugeridos, destino (caixa aberto), parâmetros, permissões (com o aviso de cada uma), crédito do cliente, contas,
 * contas Pix, cartões e empresas (depósito de cheque). Permissão 102.08.
 */
module.exports.preparar = async function (req, res) {
	try {
		if (tipoDe(req.query.tipo) === 'P') return await prepararPagamento(req, res);
		if (!(await helper.verificarPermissao('102.08', req.userId))) return semPermissao(res, PERMISSOES.R.baixar, 'baixar recebimentos');
		const codigos = [...new Set(String(req.query.codigos || '').split(',').map((c) => decod(c.trim())).filter((c) => c > 0))];
		if (!codigos.length) return res.status(422).json({ message: 'Escolha ao menos um título.' });
		if (codigos.length > 100) return res.status(422).json({ message: 'Baixe até 100 títulos por vez.' });
		const { erro } = await titulosComAcesso(req, codigos);
		if (erro) return res.status(erro.status).json({ message: erro.message });
		const r = await receber.preparar({ codigos, data: req.query.data, usuario: req.userId });
		const permissoes = await permissoesReceber(req);
		const contas = await contasDaBaixa(req);
		const condFilial = await filiais.condicao(req, 'M.FILIAL');
		const cartoes = await cartoesBaixa.listar(null, { condicaoFilial: condFilial });
		const db = require('../../databases/sq_principal');
		const { QueryTypes } = require('sequelize');
		const empresas = r.parametros.empresa_cheque ? await db.query(`SELECT FILIAL AS filial, TRIM(NOME_REDUZ) AS nome FROM ${baixa.banco.PRI()}.empresas WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY FILIAL`, { type: QueryTypes.SELECT }) : [];
		res.json({
			...r,
			destino: r.destino.tipo === 'caixa' ? { ...r.destino, sessao: cod(r.destino.sessao) } : r.destino,
			titulos: r.titulos.map((t) => ({ ...t, codigo: cod(t.codigo), originadores: (t.originadores || []).map((o) => ({ ...o, codigo: cod(o.codigo) })) })),
			permissoes: Object.fromEntries(PERMISSOES_RECEBER.map((c) => [c, { liberado: permissoes[c], aviso: permissoes[c] ? '' : receber.aviso(c) }])),
			contas: contas.map((c) => ({ codigo: c.codigo, nome: c.nome, filial: c.filial })),
			contas_pix: contas.filter((c) => String(c.pix).toUpperCase() === 'S').map((c) => ({ codigo: c.codigo, nome: c.nome, filial: c.filial, configurada: Number(c.plano_pix) > 0 && Number(c.centro_pix) > 0 })),
			cartoes: cartoes.map((c) => ({
				codigo: c.codigo, nome: c.nome, conta: c.conta, conta_nome: c.conta_nome, filial: c.filial, tipo: c.tipo, financiamento: c.financiamento,
				taxa: Number(c.taxa) || 0, intervalo: Number(c.intervalo) || 0, parcelas_padrao: Number(c.parcelas_padrao) || 1, integrar_conciliadora: c.integrar_conciliadora,
				vencimento_padrao: cartoesBaixa.vencimentoPadrao(c, r.data),
			})),
			empresas,
		});
	} catch (erro) {
		return responderErro(res, erro, 'preparar a baixa');
	}
};

/**
 * GET /baixa_titulos/preparar?tipo=P&codigos=1,2&data=AAAA-MM-DD — janela de baixa de pagamentos (BAIXAR_PAGAR.pas):
 * títulos com juros e multa calculados pelo tipo de pagamento para a data (os gravados no título valem quando há), dias
 * de atraso, originadores (título gerado por agrupamento), o motivo de quem não pode ser baixado; destino (caixa aberto,
 * com a data de abertura, que vira a data do pagamento, e o dinheiro do caixa); parâmetros (Conciliar, histórico de cada
 * título, recibo ao concluir); permissões 115.14 e 115.12 com o aviso; contas liberadas e o histórico já preenchido.
 */
async function prepararPagamento(req, res) {
	const p = PERMISSOES.P;
	if (!(await helper.verificarPermissao(p.baixar[0], req.userId))) return semPermissao(res, p.baixar, 'baixar pagamentos');
	const codigos = [...new Set(String(req.query.codigos || '').split(',').map((c) => decod(c.trim())).filter((c) => c > 0))];
	if (!codigos.length) return res.status(422).json({ message: 'Escolha ao menos um título.' });
	if (codigos.length > 100) return res.status(422).json({ message: 'Baixe até 100 títulos por vez.' });
	const B = baixa.banco;
	const lidos = [];
	for (const c of codigos) {
		const t = await baixa.titulo.ler(null, 'P', c);
		if (!t) return res.status(404).json({ message: `Título a pagar ${cod(c)} não encontrado.` });
		const bloqueio = await bloqueioDoTitulo(req, 'P', t, {});
		if (bloqueio) return res.status(bloqueio.status).json({ message: bloqueio.message });
		lidos.push(t);
	}
	const sessao = await baixa.caixa.abertaDoUsuario(null, req.userId);
	const dataPedida = B.dataValida(req.query.data);
	const data = (sessao && B.dataValida(sessao.data_abertura)) || dataPedida || B.agora().data;
	const regras = await jurosBaixa.regras(null, lidos.map((t) => t.tipo_recebimento));
	const params = await baixa.parametrosPagar(null, lidos.map((t) => t.filial));
	const dados = await baixa.dadosPagar(null, codigos);
	const alcada = require('../../services/financeiro/alcada/motor');
	const [podeData, podeRecibo, podeSemAprovacao] = await Promise.all([p.alterarData, p.recibo, p.semAprovacao].map((x) => helper.verificarPermissao(x[0], req.userId)));
	const titulos = [];
	for (const t of lidos) {
		const regra = regras.get(Number(t.tipo_recebimento)) || {};
		const sug = jurosBaixa.sugestao(t, regra, data);
		const ident = `O título ${t.codigo}${t.documento ? ` (doc. ${t.documento})` : ''}`;
		let bloqueio = '';
		if (t.baixado) bloqueio = `${ident} já está baixado.`;
		else if (Number(t.agrup_destino) > 0) bloqueio = `${ident} foi agrupado ou desmembrado e não é baixado diretamente.`;
		else {
			const a = await alcada.bloqueioDoTitulo(t.codigo);
			if (a) bloqueio = a.mensagem;
		}
		// Sem a 115.15, o título não aprovado continua na baixa: um supervisor libera com usuário e senha (PAGAR.pas)
		const liberacao = !bloqueio && t.liberado === 'N' && !podeSemAprovacao;
		const agrupado = Number(t.agrup_origem) > 0 && !(await baixa.grupoDeFaturaCartao(null, t.agrup_origem));
		const origs = agrupado ? (await baixa.titulo.originadores(null, t.agrup_origem, { tipo: 'P' })).filter((o) => o.codigo !== t.codigo) : [];
		titulos.push({
			codigo: cod(t.codigo), documento: t.documento, filial: t.filial, fornecedor: cod(t.pessoa), vencimento: t.vencimento,
			valor: B.r2(t.valor), desconto: B.r2(t.desconto), juros: sug.juros, multa: sug.multa, dias_atraso: sug.dias_atraso,
			tipo_pagamento: t.tipo_recebimento, tipo_pagamento_nome: regra.nome || '', historico: (dados.get(t.codigo) || {}).historico || '',
			separados: { juros: Number(regra.plano_juros) > 0, multa: Number(regra.plano_multa) > 0, desconto: Number(regra.plano_desconto) > 0 },
			// "Antecipar" já marcado: pelo tipo de pagamento (USA_PAG_REC_ANTECIPADO) ou pelo título (BAIXAR_PAGAR.pas)
			antecipado: String(regra.antecipado || '').toUpperCase() === 'S' || !!(dados.get(t.codigo) || {}).antecipado,
			originadores: origs.map((o) => ({ codigo: cod(o.codigo), documento: o.documento, valor: B.r2(o.valor), vencimento: o.vencimento })),
			bloqueio, liberacao_supervisor: liberacao,
		});
	}
	const abertos = lidos.filter((t, i) => !titulos[i].bloqueio);
	const nomes = await nomesFornecedores(lidos.map((t) => t.pessoa));
	titulos.forEach((t, i) => { t.fornecedor_nome = nomes.get(Number(lidos[i].pessoa)) || ''; });
	const saldos = sessao ? await baixa.caixa.saldosDaSessao(null, sessao.id) : null;
	const contas = sessao ? [] : await contasDaBaixa(req);
	// Fornecedor único: o valor pago a mais vira crédito dele (mostra o saldo atual)
	const fornecedores = [...new Set(abertos.map((t) => Number(t.pessoa)).filter((n) => n > 0))];
	const credito = fornecedores.length === 1 ? await baixa.creditoFornecedor.ler(null, fornecedores[0]) : null;
	res.json({
		data,
		destino: sessao
			? { tipo: 'caixa', sessao: cod(sessao.id), caixa_nome: sessao.caixa_nome, data_abertura: sessao.data_abertura, saldo_dinheiro: B.r2(saldos.dinheiro) }
			: { tipo: 'conta' },
		titulos,
		historico: baixa.historicoPadraoPagar(abertos, dados, regras),
		parametros: {
			conciliacao_baixa: params.conciliacao_baixa, historico_original: params.historico_original, atual_data_pagar: params.atual_data_pagar,
			credito_outro_fornecedor: (await baixa.pagarFormas.parametros(null)).credito_outro,
			recibo_baixa: abertos.some((t) => (params.empresas.get(Number(t.filial)) || {}).recibo_baixa),
		},
		permissoes: {
			'115.14': { liberado: podeData, aviso: podeData ? '' : textoSemPermissao(p.alterarData, 'alterar a data na baixa de pagamento') },
			'115.12': { liberado: podeRecibo, aviso: podeRecibo ? '' : textoSemPermissao(p.recibo, 'emitir recibos de pagamentos baixados') },
		},
		contas: contas.map((c) => ({ codigo: c.codigo, nome: c.nome, filial: c.filial })),
		fornecedor_unico: credito ? { codigo: cod(credito.codigo), nome: credito.nome, credito: credito.credito } : null,
	});
}

/** Nomes dos fornecedores (fantasia ou razão social): Map(codigo → nome). */
async function nomesFornecedores(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) return new Map();
	const linhas = await baixa.banco.consultar(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS nome
		FROM ${baixa.banco.PUB()}.cad_forn WHERE CODIGO IN (:lista)`, { lista });
	return new Map(linhas.map((l) => [Number(l.codigo), l.nome]));
}

/** Formas da baixa de pagamentos vindas da tela (fornecedor do crédito com o código codificado). */
function formasPagar(f) {
	if (!f || typeof f !== 'object') return undefined;
	const cr = f.credito && typeof f.credito === 'object' ? f.credito : { valor: f.credito };
	return { ...f, credito: { valor: cr.valor, fornecedor: cr.fornecedor ? decod(cr.fornecedor) : 0 } };
}

/** Acesso às contas com talão (mesmas regras de Cheques emitidos: empresa e Contas do colaborador). */
async function acessoCheques(req) {
	return { usuario: Number(req.userId) || 0, todos: helper.ehSupervisor(req.supervisor) || !!req.restrito, condicaoFilial: await filiais.condicao(req, 'C.FILIAL') };
}

/**
 * GET /baixa_titulos/pagar/cheques?tipo=contas|folhas|recebidos&conta=&texto= — o que a janela de baixa de pagamentos
 * oferece para pagar com cheque (115.07): contas com talão liberadas ao usuário, folhas em branco do talão de uma conta
 * (SaiCheques.pas) e cheques recebidos em carteira para repassar ao fornecedor (CHEQUESDEP.pas, SITUACAO 'C').
 */
module.exports.chequesPagar = async function (req, res) {
	try {
		const p = PERMISSOES.P;
		if (!(await helper.verificarPermissao(p.baixar[0], req.userId))) return semPermissao(res, p.baixar, 'baixar pagamentos');
		const consulta = require('../../services/financeiro/cheque_emitido/consulta');
		const tipo = String(req.query.tipo || '');
		const texto = String(req.query.texto || '').trim();
		if (tipo === 'contas') return res.json(await consulta.contas({ texto, limite: Number(req.query.limit) || 50, deslocamento: Number(req.query.offset) || 0 }, await acessoCheques(req)));
		if (tipo === 'folhas') {
			const conta = Number(req.query.conta) || 0;
			if (!conta) return res.status(422).json({ message: 'Escolha a conta do talão.' });
			return res.json({ data: await consulta.folhas({ conta, texto }, await acessoCheques(req)) });
		}
		if (tipo === 'recebidos') {
			const B = baixa.banco;
			const termo = `%${texto}%`;
			const where = `WHERE CH.SITUACAO = 'C' ${texto ? 'AND (CH.NUM_CHEQUE LIKE :termo OR CH.EMITENTE LIKE :termo OR CH.BANCO LIKE :termo OR CL.NOME LIKE :termo)' : ''}`;
			const de = `FROM ${B.FIN()}.cheques CH LEFT JOIN ${B.PUB()}.cad_clie CL ON CL.CODIGO = CH.CLIENTE ${where}`;
			const [linhas, [n]] = await Promise.all([
				B.consultar(`SELECT CH.CODIGO AS codigo, TRIM(CH.NUM_CHEQUE) AS numero, TRIM(CH.BANCO) AS banco, TRIM(CH.AGENCIA) AS agencia, TRIM(CH.CONTA) AS conta,
					TRIM(CH.EMITENTE) AS emitente, CH.VALOR AS valor, DATE_FORMAT(CH.VENCIMENTO, '%Y-%m-%d') AS vencimento, CH.CLIENTE AS cliente, TRIM(CL.NOME) AS cliente_nome
					${de} ORDER BY CH.VENCIMENTO, CH.CODIGO LIMIT ${Math.min(Number(req.query.limit) || 50, 200)} OFFSET ${Math.max(Number(req.query.offset) || 0, 0)}`, { termo }),
				B.consultar(`SELECT COUNT(*) AS total ${de}`, { termo }),
			]);
			return res.json({ total: Number(n && n.total) || 0, data: linhas.map((l) => ({ ...l, valor: B.r2(l.valor), cliente: l.cliente ? cod(l.cliente) : null })) });
		}
		return res.status(422).json({ message: 'Informe o tipo: contas, folhas ou recebidos.' });
	} catch (erro) {
		return responderErro(res, erro, 'consultar os cheques');
	}
};

/** GET /baixa_titulos/pagar/credito?fornecedor= — saldo de crédito de um fornecedor para usar na baixa (115.07). */
module.exports.creditoFornecedor = async function (req, res) {
	try {
		const p = PERMISSOES.P;
		if (!(await helper.verificarPermissao(p.baixar[0], req.userId))) return semPermissao(res, p.baixar, 'baixar pagamentos');
		const fornecedor = decod(req.query.fornecedor);
		if (!fornecedor) return res.status(422).json({ message: 'Informe o fornecedor.' });
		const f = await baixa.creditoFornecedor.ler(null, fornecedor);
		if (!f) return res.status(404).json({ message: `Fornecedor ${req.query.fornecedor} não encontrado.` });
		res.json({ codigo: cod(f.codigo), nome: f.nome, credito: f.credito });
	} catch (erro) {
		return responderErro(res, erro, 'consultar o crédito do fornecedor');
	}
};

/** GET /baixa_titulos/credito?cliente=&filial= — crédito disponível de um cliente para a baixa (102.08). */
module.exports.credito = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao('102.08', req.userId))) return semPermissao(res, PERMISSOES.R.baixar, 'baixar recebimentos');
		const cliente = decod(req.query.cliente);
		if (!cliente) return res.status(422).json({ message: 'Informe o cliente.' });
		const r = await receber.creditoDisponivel({ cliente, filial: Number(req.query.filial) || 0 });
		if (!r) return res.status(404).json({ message: `Cliente ${req.query.cliente} não encontrado.` });
		res.json({ ...r, cliente: cod(r.cliente) });
	} catch (erro) {
		return responderErro(res, erro, 'consultar o crédito do cliente');
	}
};

/** GET /baixa_titulos/cartoes/simular?cartao=&valor=&parcelas=&vencimento=&data= — recebíveis do cartão (prévia). */
module.exports.simularCartao = async function (req, res) {
	try {
		const c = await cartoesBaixa.ler(null, req.query.cartao);
		if (!c) return res.status(404).json({ message: 'Cartão não encontrado.' });
		const data = baixa.banco.dataValida(req.query.data) || baixa.banco.agora().data;
		res.json({ cartao: c.nome, parcelas: cartoesBaixa.parcelas(c, { valor: req.query.valor, quantidade: req.query.parcelas, vencimento: req.query.vencimento, data }) });
	} catch (erro) {
		return responderErro(res, erro, 'simular as parcelas do cartão');
	}
};

/** Pedido do SAX Web antigo ({ especie: D|X, conta_pix }) vira formas (o total é preenchido pelo serviço). */
function pedidoRecebimento(d) {
	const titulos = (Array.isArray(d.titulos) ? d.titulos : []).map((x) => (typeof x === 'object' && x ? { ...x, codigo: decod(x.codigo) } : { codigo: decod(x) }));
	const formas = d.formas && typeof d.formas === 'object' ? {
		...d.formas,
		credito: d.formas.credito ? { ...d.formas.credito, cliente: decod(d.formas.credito.cliente) } : undefined,
	} : null;
	return { ...d, titulos, formas, legado: formas ? null : { especie: String(d.especie || 'D').toUpperCase(), contaPix: Number(d.conta_pix) || 0 } };
}

async function baixarRecebimento(req, res, d) {
	const pedido = pedidoRecebimento(d);
	const { titulos, erro } = await titulosComAcesso(req, [...new Set(pedido.titulos.map((x) => x.codigo).filter((c) => c > 0))]);
	if (erro) return res.status(erro.status).json({ message: erro.message });
	// Contas: empresa liberada e liberada ao colaborador (como o desktop)
	const contasPedido = [Number(d.conta) || 0, Number(pedido.formas && pedido.formas.pix && pedido.formas.pix.conta) || 0, (pedido.legado && pedido.legado.contaPix) || 0].filter((c) => c > 0);
	for (const c of [...new Set(contasPedido)]) {
		const conta = await baixa.conta.dados(null, c);
		if (conta && !(await filiais.liberada(req, conta.filial))) return res.status(422).json({ message: `A conta ${conta.nome} é de uma empresa não liberada para você.` });
		if (conta && !(await contasAcesso.liberada(req, conta.codigo))) return res.status(422).json({ message: `A conta ${conta.nome} não está liberada para você (Cadastros > Colaboradores > Contas do colaborador).` });
	}
	for (const c of (pedido.formas && Array.isArray(pedido.formas.cartoes) ? pedido.formas.cartoes : [])) {
		const cad = await cartoesBaixa.ler(null, c.cartao);
		if (cad && !(await filiais.liberada(req, cad.filial))) return res.status(422).json({ message: `O cartão ${cad.nome} é de uma empresa não liberada para você.` });
	}
	// Boleto registrado no banco: a baixa do boleto é pedida junto; se o banco não baixar, a tela pergunta (boleto_em_aberto)
	const permissoes = await permissoesReceber(req);
	const r = await boletoRegistrado.baixarComBoleto(titulos.map((t) => t.codigo), (opcoes) => receber.baixar(pedido, { usuario: req.userId, permissoes, req, ...opcoes }),
		{ semBanco: d.boleto_em_aberto === true || d.boleto_em_aberto === 'S' });
	const boletoPedido = new Set(r.boletos_banco.pedidos);
	const boletoAberto = new Map(r.boletos_banco.em_aberto.map((x) => [x.codigo, x]));
	const onde = r.destino.tipo === 'caixa' ? `no caixa ${r.destino.sessao}` : `na conta ${r.destino.conta_nome}`;
	const formas = Object.entries({ dinheiro: 'dinheiro', pix: 'Pix', cheques: 'cheque', cartoes: 'cartão', credito: 'crédito' }).filter(([k]) => r.formas[k] > 0).map(([k, n]) => `${n} R$ ${baixa.banco.moeda(r.formas[k])}`);
	for (const f of r.titulos) {
		await auditoria.registrar(req, {
			tabela: 'ct_receb', entidade: 'Conta a receber', registroId: f.codigo, acao: 'A', antes: f.antes, depois: f.depois, rotulos: ROTULOS_RECEBER,
			descricao: `baixa ${onde} (doc. ${f.documento || f.codigo})${formas.length ? `: ${formas.join(', ')}` : ''}${r.troco ? `; troco R$ ${baixa.banco.moeda(r.troco)}` : ''}${r.credito_gerado ? `; crédito gerado R$ ${baixa.banco.moeda(r.credito_gerado)}` : ''}${f.parcial ? `; baixa parcial, restante no título ${f.parcial.novo}` : ''}${f.correcao ? `; corrigido pelo índice ${f.correcao.indice}: de R$ ${baixa.banco.moeda(f.correcao.original)} para R$ ${baixa.banco.moeda(f.correcao.corrigido)}` : ''}${boletoPedido.has(f.codigo) ? '; baixa do boleto pedida ao banco' : ''}${boletoAberto.has(f.codigo) ? '; sem a baixa do boleto no banco (confirmado pelo usuário)' : ''}`,
		});
		await auditoria.logDesktop(req, '5', `BAIXA DE RECEBIMENTO - Documento: ${f.documento || f.codigo}; Valor Pago: ${baixa.banco.moeda(f.valor_pago)}; Data do Pgto.: ${baixa.banco.dataBr(r.data)}`);
		if (f.correcao) await auditoria.logDesktop(req, '5', `ATUALIZACAO DO VALOR DO RECEBIMENTO PELO INDICE FINANCEIRO - Cód.: ${f.codigo}; Documento: ${f.documento || f.codigo}; De: ${baixa.banco.moeda(f.correcao.original)}; Para: ${baixa.banco.moeda(f.correcao.corrigido)}`);
		if (boletoPedido.has(f.codigo)) await auditoria.logDesktop(req, '5', `BAIXA NO REGISTRO DO BOLETO VIA API - Cód.: ${f.codigo}; Documento: ${f.documento || f.codigo}`);
		if (boletoAberto.has(f.codigo)) await auditoria.logDesktop(req, '5', `BAIXA DE RECEBIMENTO SEM A BAIXA DO BOLETO NO BANCO - Cód.: ${f.codigo}; Documento: ${f.documento || f.codigo}; Motivo: ${boletoAberto.get(f.codigo).motivo}`);
		// Originadores do agrupamento/desmembramento baixados junto (BAIXA AUTO. DE RECEBIM. AGRUP./DESMEM. do desktop)
		for (const o of (f.agrupamento ? f.agrupamento.originadores : [])) {
			await auditoria.registrar(req, {
				tabela: 'ct_receb', entidade: 'Conta a receber', registroId: o.codigo, acao: 'A', antes: o.antes, depois: o.depois, rotulos: ROTULOS_RECEBER,
				descricao: `baixa automática pelo título ${f.codigo} (agrupamento/desmembramento)${o.restante ? `; restante de R$ ${baixa.banco.moeda(o.restante.valor)} no título ${o.restante.codigo}` : ''}`,
			});
			await auditoria.logDesktop(req, '5', `BAIXA AUTO. DE RECEBIM. AGRUP./DESMEM. - Cód.: ${o.codigo}; Documento: ${o.documento || o.codigo}; Valor Pago: ${baixa.banco.moeda(o.depois.valor_pago)}; Data Pgto.: ${baixa.banco.dataBr(r.data)}`);
		}
	}
	const partes = [`${r.titulos.length > 1 ? `${r.titulos.length} títulos baixados` : r.parcial ? 'Baixa parcial feita' : 'Título baixado'} ${r.destino.tipo === 'caixa' ? `no caixa ${r.destino.caixa_nome}` : `na conta ${r.destino.conta_nome}`}.`];
	if (r.troco > 0) partes.push(`Troco: R$ ${baixa.banco.moeda(r.troco)}.`);
	const corrigidos = r.titulos.filter((f) => f.correcao);
	if (corrigidos.length) partes.push(corrigidos.length === 1 ? `Valor corrigido pelo índice ${corrigidos[0].correcao.indice}: de R$ ${baixa.banco.moeda(corrigidos[0].correcao.original)} para R$ ${baixa.banco.moeda(corrigidos[0].correcao.corrigido)}.` : `${corrigidos.length} títulos corrigidos pelo índice financeiro.`);
	if (r.credito_gerado > 0) partes.push(`Gerado crédito de R$ ${baixa.banco.moeda(r.credito_gerado)} para o cliente.`);
	if (r.parcial && r.titulos[0].parcial) partes.push(`O restante (R$ ${baixa.banco.moeda(r.titulos[0].parcial.restante)}) ficou no título ${cod(r.titulos[0].parcial.novo)}, com vencimento em ${baixa.banco.dataBr(r.titulos[0].parcial.vencimento)}.`);
	const agrupados = r.titulos.filter((f) => f.agrupamento);
	if (agrupados.length) {
		const qtd = agrupados.reduce((s2, f) => s2 + f.agrupamento.originadores.length, 0);
		const restantes = agrupados.reduce((s2, f) => s2 + f.agrupamento.originadores.filter((o) => o.restante).length, 0);
		partes.push(`${qtd} título(s) original(is) do agrupamento também baixado(s)${restantes ? `; ${restantes} título(s) novo(s) com o restante` : ''}.`);
	}
	if (boletoPedido.size) partes.push(boletoPedido.size === 1 ? 'A baixa do boleto foi pedida ao banco.' : `A baixa de ${boletoPedido.size} boletos foi pedida ao banco.`);
	if (boletoAberto.size) partes.push(`${boletoAberto.size === 1 ? 'O boleto não foi baixado' : `${boletoAberto.size} boletos não foram baixados`} no banco: se ainda estiver em aberto, baixe no banco ou pelo MaestriaTech desktop para o cliente não pagar de novo.`);
	if (r.sem_movimento_conta) partes.push('O tipo de recebimento não movimenta conta: nada foi lançado na conta.');
	return res.status(201).json({
		message: partes.join(' '), cod_baixa: r.cod_baixa, destino: { ...r.destino, saldos: undefined }, total: r.total, pago: r.pago, troco: r.troco,
		credito_gerado: r.credito_gerado, credito_usado: r.credito_usado, parcial: r.parcial,
		titulos: r.titulos.map((f) => ({
			codigo: cod(f.codigo), documento: f.documento, valor_pago: f.valor_pago, formas: f.formas, titulo_restante: f.parcial ? cod(f.parcial.novo) : null,
			originadores: f.agrupamento ? f.agrupamento.originadores.map((o) => ({ codigo: cod(o.codigo), documento: o.documento, valor_pago: o.depois.valor_pago, restante: o.restante ? { codigo: cod(o.restante.codigo), valor: o.restante.valor } : null })) : [],
		})),
		cheques: r.cheques, recebiveis: r.recebiveis,
		// A tela pergunta, como nos pagamentos, se o lote contábil é feito agora; e oferece a nota da parcela recebida
		contabil: codificarContabil(await baixa.receberContabil.sugestao({ codBaixa: r.cod_baixa, titulo: r.titulos[0].codigo }).catch(() => ({ integrar: false }))),
		faturar: r.titulos.length === 1 ? await faturarRecebimento.oferta(r.titulos[0].codigo).then((o) => (o ? { ...o, titulo: cod(o.titulo) } : null)).catch(() => null) : null,
		// Antecipação com a nota de débito exigida: pendência criada { id, prazo } (Vendas > Notas de débito de antecipações)
		nota_debito: ((r.creditos || []).find((c) => c.nota_debito) || {}).nota_debito || null,
		boletos_banco: { pedidos: [...boletoPedido].map(cod), em_aberto: [...boletoAberto.values()].map((x) => ({ ...x, codigo: cod(x.codigo) })) },
	});
}

async function estornarRecebimento(req, res, d) {
	const codigo = decod(d.codigo);
	const { erro } = await titulosComAcesso(req, [codigo]);
	if (erro) return res.status(erro.status).json({ message: erro.message });
	const previa = await receber.estornar({ codigo }, { simular: true });
	// Títulos baixados junto: o usuário precisa ter acesso a todos
	const outros = previa.titulos.map((t) => t.codigo).filter((c) => c !== codigo);
	if (outros.length) {
		const r = await titulosComAcesso(req, outros);
		if (r.erro) return res.status(403).json({ message: `Esta baixa foi feita junto com outros títulos (${outros.map(cod).join(', ')}) e você não tem acesso a todos eles: o estorno desfaz a baixa inteira.` });
	}
	const formatar = (x) => ({ ...x, titulos: x.titulos.map((t) => ({ ...t, codigo: cod(t.codigo) })), originadores: (x.originadores || []).map((o) => ({ ...o, codigo: cod(o.codigo) })) });
	if (d.simular === true || d.simular === 'S') return res.json(formatar(previa));
	const r = await receber.estornar({ codigo }, { req });
	for (const f of r.titulos) {
		await auditoria.registrar(req, {
			tabela: 'ct_receb', entidade: 'Conta a receber', registroId: f.codigo, acao: 'A', antes: f.antes, depois: f.depois, rotulos: ROTULOS_RECEBER,
			descricao: `estorno da baixa (doc. ${f.documento || f.codigo})${r.sessoes.length ? `; saiu do caixa ${r.sessoes.join(', ')}` : ''}${r.titulos.length > 1 ? `; baixa de ${r.titulos.length} títulos` : ''}${r.cheques.length ? `; ${r.cheques.length} cheque(s) excluído(s)` : ''}${r.cartoes.length ? `; ${r.cartoes.length} recebível(is) de cartão excluído(s)` : ''}${r.creditos.length ? '; crédito do cliente desfeito' : ''}`,
		});
		await auditoria.logDesktop(req, '5', `ESTORNO DE BAIXA DE RECEBIMENTO - Cód.: ${f.codigo}; Documento: ${f.documento || f.codigo}`);
		for (const o of f.originadores || []) {
			await auditoria.registrar(req, {
				tabela: 'ct_receb', entidade: 'Conta a receber', registroId: o.codigo, acao: 'A', antes: o.antes, depois: o.depois, rotulos: ROTULOS_RECEBER,
				descricao: `estorno da baixa pelo título ${f.codigo} (agrupamento/desmembramento)`,
			});
			await auditoria.logDesktop(req, '5', `ESTORNO DE RECEBIMENTO - Cód.: ${o.codigo} - VIA ESTORNO DE RECEBIMENTO - Cód.: ${f.codigo}; Documento: ${f.documento || f.codigo}`);
		}
	}
	for (const l of r.lotes_contabeis || []) await auditoria.logDesktop(req, '5', `LOTE CONTÁBIL ${l.id} EXCLUÍDO - VIA ESTORNO DE RECEBIMENTO - Cód.: ${codigo}; Valor: ${baixa.banco.moeda(l.total)}`);
	const lotes = (r.lotes_contabeis || []).map((l) => l.id).join(', ');
	res.json({
		message: `${r.titulos.length > 1 ? `Baixa estornada: os ${r.titulos.length} títulos baixados juntos voltaram a ficar em aberto` : 'Baixa estornada: o título voltou a ficar em aberto'}${lotes ? `; o lote contábil ${lotes} foi excluído` : ''}.`,
		titulos: r.titulos.map((t) => cod(t.codigo)), originadores: (r.originadores || []).map((o) => cod(o.codigo)), sessoes: r.sessoes, lancamentos_excluidos: r.lancamentos_excluidos, cheques: r.cheques, cartoes: r.cartoes, creditos: r.creditos,
	});
}

// ------------------------------------------------------------------------------------- lote contábil da baixa

const CONTABIL = { P: () => baixa.pagarContabil, R: () => baixa.receberContabil };

/** Sugestão do lote com os códigos dos títulos como a tela usa. */
function codificarContabil(s) {
	return s.integrar ? { ...s, titulo: s.titulo ? cod(s.titulo) : null, titulos: s.titulos.map((x) => ({ ...x, codigo: cod(x.codigo) })) } : s;
}

/** Baixa (cod_baixa) ou título baixado (titulo) do pedido; com `criacao`, o lote da criação do título (sem baixa). */
const refContabil = (d) => ({ codBaixa: Number(d.cod_baixa) || 0, titulo: decod(d.titulo), criacao: [true, 'S', '1', 1, 'true'].includes(d.criacao) });

/** Quem contabiliza: a baixa pede a permissão de baixar; a criação do título, a de incluir ou a de alterar. True = resposta enviada. */
async function semPermissaoContabil(req, res, tipo, criacao) {
	const p = PERMISSOES[tipo];
	const nome = tipo === 'R' ? 'recebimentos' : 'pagamentos';
	if (!criacao) {
		if (await helper.verificarPermissao(p.baixar[0], req.userId)) return false;
		semPermissao(res, p.baixar, `contabilizar baixas de ${nome}`);
		return true;
	}
	if (await helper.verificarPermissao(p.novo[0], req.userId) || await helper.verificarPermissao(p.alterar[0], req.userId)) return false;
	semPermissao(res, p.novo, `contabilizar a criação de ${nome}`);
	return true;
}

/** Sugestão da baixa pedida, já conferindo a permissão de baixar e o acesso a cada título dela. Null = resposta enviada. */
async function sugestaoComAcesso(req, res, tipo, ref) {
	if (await semPermissaoContabil(req, res, tipo, ref.criacao)) return null;
	if (ref.criacao && !ref.titulo) { res.status(422).json({ message: 'Informe o título a contabilizar.' }); return null; }
	if (!ref.codBaixa && !ref.titulo) { res.status(422).json({ message: 'Informe o código da baixa ou o título baixado.' }); return null; }
	const s = await CONTABIL[tipo]().sugestao(ref);
	const codigos = [...new Set([ref.titulo, ...(s.titulos || []).map((x) => Number(x.codigo))].filter((c) => c > 0))];
	const acesso = tipo === 'R' ? await acessoRecebimentos(req) : {};
	if (tipo === 'R' && !acesso.permitido) { res.status(403).json({ message: 'Acesso negado aos recebimentos.' }); return null; }
	for (const c of codigos) {
		const t = await baixa.titulo.ler(null, tipo, c);
		const bloqueio = t ? await bloqueioDoTitulo(req, tipo, t, acesso) : { status: 404, message: `Título ${cod(c)} não encontrado.` };
		if (bloqueio) { res.status(bloqueio.status).json({ message: bloqueio.message }); return null; }
	}
	return s;
}

/** GET /baixa_titulos/(pagar|receber)/contabil?cod_baixa=|titulo= — sugestão do lote contábil da baixa. */
const contabil = (tipo) => async function (req, res) {
	try {
		const s = await sugestaoComAcesso(req, res, tipo, refContabil(req.query));
		if (s) res.json(codificarContabil(s));
	} catch (erro) {
		return responderErro(res, erro, 'ler a contabilização da baixa');
	}
};
module.exports.contabilPagar = contabil('P');
module.exports.contabilReceber = contabil('R');

/** GET /baixa_titulos/(pagar|receber)/contabil/contas?busca=&limit=&offset= — contas analíticas ativas do plano contábil. */
const contasDoPlano = (tipo) => async function (req, res) {
	try {
		if (await semPermissaoContabil(req, res, tipo, refContabil(req.query).criacao)) return;
		res.json(await CONTABIL[tipo]().contas({ busca: req.query.texto || req.query.busca || '', limit: req.query.limit, offset: req.query.offset }));
	} catch (erro) {
		return responderErro(res, erro, 'listar as contas contábeis');
	}
};

/** GET /baixa_titulos/(pagar|receber)/contabil/historicos?texto=&limit=&offset= — históricos padrão da contabilidade. */
const historicosDoLote = (tipo) => async function (req, res) {
	try {
		if (await semPermissaoContabil(req, res, tipo, refContabil(req.query).criacao)) return;
		res.json(await CONTABIL[tipo]().historicos({ busca: req.query.texto || req.query.busca || '', limit: req.query.limit, offset: req.query.offset }));
	} catch (erro) {
		return responderErro(res, erro, 'listar os históricos contábeis');
	}
};
module.exports.historicosContabeis = historicosDoLote('P');
module.exports.historicosContabeisReceber = historicosDoLote('R');
module.exports.contasContabeis = contasDoPlano('P');
module.exports.contasContabeisReceber = contasDoPlano('R');

/**
 * POST /baixa_titulos/(pagar|receber)/contabil — { cod_baixa | titulo, historico, lancamentos: [{ debito, credito, valor,
 * historico }] } grava o lote; com { recusar: true } registra no log que o usuário não quis contabilizar agora (como o desktop).
 */
const gravarContabil = (tipo) => async function (req, res) {
	try {
		const d = req.body || {};
		const ref = refContabil(d);
		const s = await sugestaoComAcesso(req, res, tipo, ref);
		if (!s) return;
		if (d.recusar === true || d.recusar === 'S') {
			await auditoria.logDesktop(req, '5', `NÃO GEROU ${s.historico || `O LOTE CONTÁBIL ${ref.criacao ? 'DO TÍTULO' : 'DA BAIXA'} ${ref.codBaixa || ref.titulo}`} POR OPÇÃO DO USUÁRIO`);
			return res.json({ message: `${ref.criacao ? 'Título' : 'Baixa'} sem lote contábil: o lançamento pode ser feito depois em ${tipo === 'R' ? 'Recebimentos' : 'Pagamentos'} > Mais ações > Gerar contabilidade.` });
		}
		const r = await CONTABIL[tipo]().gravar(ref, d);
		if (r.criacao) await auditoria.logDesktop(req, '5', `CRIAÇÃO ${tipo === 'R' ? 'RECEBER' : 'PAGAR'}/INTEGRAÇÃO CONTABILIDADE - Lote: ${r.id}; Documento: ${r.titulos[0].documento || r.titulos[0].codigo}; Valor: ${baixa.banco.moeda(r.total)}; Código: ${r.titulos[0].codigo}`);
		else await auditoria.logDesktop(req, '5', `BAIXA ${tipo === 'R' ? 'RECEBER' : 'PAGAR'}/INTEGRAÇÃO CONTABILIDADE - Lote: ${r.id}; Documento: ${r.titulos.length > 1 ? 'BAIXA MÚLTIPLA' : (r.titulos[0].documento || r.titulos[0].codigo)}; Valor Pago: ${baixa.banco.moeda(r.total)}; Código Baixa: ${r.cod_baixa}`);
		res.status(201).json({ message: `Lote contábil ${r.id} gravado (${r.lancamentos} lançamento(s), ${baixa.banco.moeda(r.total)}).`, id: r.id, total: r.total });
	} catch (erro) {
		return responderErro(res, erro, 'gravar o lote contábil');
	}
};
module.exports.gravarContabilPagar = gravarContabil('P');
module.exports.gravarContabilReceber = gravarContabil('R');

/** GET /baixa_titulos/recursos — o que as telas de Recebimentos e Pagamentos mostram conforme a empresa (menu Mais ações). */
module.exports.recursos = async function (req, res) {
	try {
		const [contabilContratado, empresas] = await Promise.all([
			baixa.pagarContabil.contratado(),
			baixa.banco.consultar(`SELECT FILIAL AS filial, FATURAR_AO_RECEBER_PARCELA AS faturar, SISTEMA AS sistema FROM ${baixa.banco.PRI()}.empresas`),
		]);
		const liberadas = await filiais.permitidas(req);
		const minhas = empresas.filter((e) => liberadas === null || liberadas.map(Number).includes(Number(e.filial)));
		res.json({
			contabil: contabilContratado,
			faturar_parcela: minhas.some((e) => String(e.faturar || '').toUpperCase() === 'S'),
			escola: minhas.some((e) => String(e.sistema || '').toUpperCase() === 'E'),
		});
	} catch (erro) {
		return responderErro(res, erro, 'consultar os recursos da empresa');
	}
};
