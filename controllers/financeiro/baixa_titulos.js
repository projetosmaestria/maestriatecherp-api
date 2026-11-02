const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const baixa = require('../../services/financeiro/baixa');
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
	R: { baixar: ['102.08', 'Recebimentos', '102 - Geral', 'Baixar'], estornar: ['102.09', 'Recebimentos', '102 - Geral', 'Estornar'] },
	P: {
		baixar: ['115.07', 'Pagamentos', '115 - Geral', 'Baixar'], estornar: ['115.08', 'Pagamentos', '115 - Geral', 'Estornar'],
		semAprovacao: ['115.15', 'Pagamentos', '115 - Geral', 'Baixar pagamento sem aprovação'],
	},
};
const NOMES = { R: { tabela: 'ct_receb', entidade: 'Conta a receber', titulo: 'título a receber' }, P: { tabela: 'ct_pagar', entidade: 'Conta a pagar', titulo: 'título a pagar' } };
const ROTULOS = { data_pagamento: 'Data do pagamento', valor_pago: 'Valor pago', caixa: 'Caixa' };

function semPermissao(res, [codigo, grupo, item, funcao], acao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; ${grupo} &gt; Lançamentos/baixas &gt; ${item} &gt; Marcar ${funcao} (${codigo})</small>`,
		permissao: codigo,
	});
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
 * especie?: 'D' (dinheiro) | 'X' (Pix), conta? (sem caixa aberto), conta_pix? (Pix), historico? }.
 */
module.exports.baixar = async function (req, res) {
	try {
		const d = req.body || {};
		const tipo = tipoDe(d.tipo);
		if (!tipo) return res.status(422).json({ message: 'Informe o tipo dos títulos (R = a receber, P = a pagar).' });
		const p = PERMISSOES[tipo];
		if (!(await helper.verificarPermissao(p.baixar[0], req.userId))) return semPermissao(res, p.baixar, `baixar ${tipo === 'R' ? 'recebimentos' : 'pagamentos'}`);
		const pedido = baixa.normalizarPedido({
			tipo, data: d.data, especie: d.especie || 'D', conta: d.conta, contaPix: d.conta_pix, historico: d.historico,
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
			if (tipo === 'P' && t.liberado === 'N') precisaAprovacao = true;
		}
		if (precisaAprovacao && !(await helper.verificarPermissao(p.semAprovacao[0], req.userId))) {
			return semPermissao(res, p.semAprovacao, 'baixar pagamentos ainda não aprovados');
		}
		if (pedido.conta || pedido.contaPix) {
			for (const c of [pedido.conta, pedido.contaPix].filter(Boolean)) {
				const conta = await baixa.conta.dados(null, c);
				if (conta && !(await filiais.liberada(req, conta.filial))) return res.status(422).json({ message: `A conta ${conta.nome} é de uma empresa não liberada para você.` });
			}
		}

		const r = await baixa.baixar(pedido, { usuario: req.userId });
		const n = NOMES[tipo];
		for (const f of r.titulos) {
			await auditoria.registrar(req, {
				tabela: n.tabela, entidade: n.entidade, registroId: f.codigo, acao: 'A', antes: f.antes, depois: f.depois, rotulos: ROTULOS,
				descricao: `baixa ${r.destino.tipo === 'caixa' ? `no caixa ${r.destino.sessao}` : `na conta ${r.destino.conta_nome}`} (doc. ${f.documento || f.codigo})`,
			});
			await auditoria.logDesktop(req, '5', `BAIXA DE ${tipo === 'R' ? 'RECEBIMENTO' : 'PAGAMENTO'} - Documento: ${f.documento || f.codigo}; Valor Pago: ${baixa.banco.moeda(f.valor_pago)}; Data do Pgto.: ${baixa.banco.dataBr(r.data)}`);
		}
		res.status(201).json({
			message: `${r.titulos.length > 1 ? `${r.titulos.length} títulos baixados` : 'Título baixado'} ${r.destino.tipo === 'caixa' ? `no caixa ${r.destino.caixa_nome}` : `na conta ${r.destino.conta_nome}`}.`,
			cod_baixa: r.cod_baixa, destino: { ...r.destino, saldos: undefined },
			titulos: r.titulos.map((f) => ({ codigo: helper.verificarCodificarPk(f.codigo), documento: f.documento, valor_pago: f.valor_pago, lancamento_caixa: f.lancamento_caixa || null, lancamento_conta: f.lancamento_conta || null })),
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
		const codigo = Number(helper.verificarDecodificarPk(d.codigo)) || 0;
		const t = codigo ? await baixa.titulo.ler(null, tipo, codigo) : null;
		if (!t) return res.status(404).json({ message: `${NOMES[tipo].titulo[0].toUpperCase()}${NOMES[tipo].titulo.slice(1)} ${d.codigo || ''} não encontrado.`.trim() });
		const acesso = tipo === 'R' ? await acessoRecebimentos(req) : {};
		if (tipo === 'R' && !acesso.permitido) return res.status(403).json({ message: 'Acesso negado aos recebimentos.' });
		const bloqueio = await bloqueioDoTitulo(req, tipo, t, acesso);
		if (bloqueio) return res.status(bloqueio.status).json({ message: bloqueio.message });

		const r = await baixa.estornar({ tipo, codigo });
		const n = NOMES[tipo];
		await auditoria.registrar(req, {
			tabela: n.tabela, entidade: n.entidade, registroId: r.codigo, acao: 'A', antes: r.antes, depois: r.depois, rotulos: ROTULOS,
			descricao: `estorno da baixa (doc. ${r.documento || r.codigo})${r.sessoes.length ? `; saiu do caixa ${r.sessoes.join(', ')}` : ''}`,
		});
		await auditoria.logDesktop(req, '5', `ESTORNO DE BAIXA DE ${tipo === 'R' ? 'RECEBIMENTO' : 'PAGAMENTO'} - Cód.: ${r.codigo}; Documento: ${r.documento || r.codigo}`);
		res.json({ message: 'Baixa estornada: o título voltou a ficar em aberto.', sessoes: r.sessoes, lancamentos_excluidos: r.lancamentos_excluidos });
	} catch (erro) {
		return responderErro(res, erro, 'estornar a baixa');
	}
};
