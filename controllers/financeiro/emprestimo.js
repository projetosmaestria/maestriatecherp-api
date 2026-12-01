const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const emprestimo = require('../../services/financeiro/emprestimo');
const { ErroBaixa } = require('../../services/financeiro/baixa');

/*
 * Financeiro > Movimentação > Financiamentos/empréstimos (Emprestimo.pas do SAX desktop, permissão 124.01).
 *
 *   GET  /emprestimo/parcelas   sugestão de parcelas e prazo médio a partir do documento, total, quantidade e prazos
 *   POST /emprestimo            efetua o empréstimo (crédito na conta destino, juros na conta caixa padrão e parcelas em ct_pagar)
 */

const PERMISSAO = {
	codigo: '124.01',
	acao: 'acessar e efetuar financiamentos/empréstimos',
	caminho: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; 124 - Financiamentos/empréstimos &gt; Marcar Acessar (124.01)',
};

async function exigirPermissao(req, res) {
	if (req.restrito || helper.ehSupervisor(req.supervisor) || (await helper.verificarPermissao(PERMISSAO.codigo, req.userId))) {
		return true;
	}
	res.status(403).json({
		message: `Você não tem permissão para ${PERMISSAO.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSAO.caminho}</small>`,
		permissao: PERMISSAO.codigo,
	});
	return false;
}

const pk = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

function erro(res, e, contexto) {
	if (e instanceof emprestimo.ErroEmprestimo || e instanceof ErroBaixa) {
		return res.status(e.status).json({
			message: e.message,
			erros: Array.isArray(e.detalhes) ? e.detalhes : undefined,
		});
	}
	// Gatilhos de ct_pagar (alçadas/remessa) levantam SQLSTATE 45000
	const sqlState = e && (e.sqlState || (e.original && e.original.sqlState) || (e.parent && e.parent.sqlState));
	if (sqlState === '45000') {
		const msg = (e.original && e.original.sqlMessage) || (e.parent && e.parent.sqlMessage) || e.message;
		return res.status(409).json({ message: msg });
	}
	console.error(`${contexto}:`, e);
	return res.status(500).json({ message: `Não foi possível ${contexto.toLowerCase()} agora.` });
}

const ROTULOS_CONTA = {
	conta: 'Conta movimento',
	data: 'Data do lançamento',
	tipo: 'Crédito/débito',
	valor: 'Valor',
	documento: 'Documento',
	fornecedor: 'Fornecedor',
};

const ROTULOS_PAGAR = {
	documento: 'Documento',
	parcela: 'Parcela',
	valor: 'Valor',
	vencimento: 'Vencimento',
	competencia: 'Competência',
	fornecedor: 'Fornecedor',
	historico: 'Histórico',
};

/** GET /emprestimo/parcelas */
module.exports.parcelas = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		const q = req.query || {};
		const lista = emprestimo.gerarParcelas({
			documento: q.documento,
			total: Number(q.total) || 0,
			quantidade: q.quantidade,
			dias_primeira: q.dias_primeira,
			intervalo: q.intervalo,
			hoje: q.data_lancamento,
		});
		res.json({ data: lista, prazo_medio: emprestimo.prazoMedio(lista, q.data_lancamento) });
	} catch (e) {
		erro(res, e, 'Gerar as parcelas do empréstimo');
	}
};

/** POST /emprestimo */
module.exports.efetuar = async function (req, res) {
	try {
		if (!(await exigirPermissao(req, res))) return;
		const b = req.body || {};
		const pedido = {
			...b,
			filial: pk(b.filial),
			fornecedor: pk(b.fornecedor),
			conta_destino: pk(b.conta_destino),
			plano_financeiro: pk(b.plano_financeiro),
			centro_custo: pk(b.centro_custo),
			plano_juros: pk(b.plano_juros),
			centro_custo_juros: pk(b.centro_custo_juros),
			tipo_pagamento: pk(b.tipo_pagamento),
		};

		const r = await emprestimo.efetuar(pedido, { usuario: Number(req.userId) || 0, req });

		await auditoria.registrar(req, {
			tabela: 'mv_conta',
			entidade: 'Movimento de conta',
			registroId: r.lancamento_credito,
			acao: 'I',
			rotulos: ROTULOS_CONTA,
			descricao: `Empréstimo doc. ${r.documento} - crédito na conta ${r.conta_destino.codigo} (${r.conta_destino.nome})`,
			depois: {
				conta: `${r.conta_destino.codigo} - ${r.conta_destino.nome}`,
				data: r.data_lancamento,
				tipo: 'Crédito',
				valor: r.valor_credito,
				documento: r.documento,
				fornecedor: `${r.fornecedor.codigo} - ${r.fornecedor.nome}`,
			},
		});

		for (const p of r.parcelas) {
			await auditoria.registrar(req, {
				tabela: 'ct_pagar',
				entidade: 'Contas a pagar',
				registroId: p.codigo,
				acao: 'I',
				rotulos: ROTULOS_PAGAR,
				descricao: `doc. ${p.documento} - gerado por financiamento/empréstimo (doc. ${r.documento})`,
				depois: {
					documento: p.documento,
					parcela: p.parcela,
					valor: p.valor,
					vencimento: p.vencimento,
					competencia: p.competencia,
					fornecedor: `${r.fornecedor.codigo} - ${r.fornecedor.nome}`,
					historico: r.historico,
				},
			});
		}

		res.status(201).json({
			message: `Financiamento/empréstimo efetuado: crédito lançado na conta ${r.conta_destino.nome} e ${r.parcelas.length} parcela(s) gerada(s) no contas a pagar.`,
			lancamento_credito: helper.verificarCodificarPk(r.lancamento_credito),
			lancamentos_juros: r.lancamentos_juros.map((id) => helper.verificarCodificarPk(id)),
			conta_caixa_juros: r.conta_caixa_juros,
			data_lancamento: r.data_lancamento,
			valor_credito: r.valor_credito,
			valor_juros: r.valor_juros,
			valor_pagar: r.valor_pagar,
			parcelas: r.parcelas.map((p) => ({ ...p, codigo: helper.verificarCodificarPk(p.codigo) })),
		});
	} catch (e) {
		erro(res, e, 'Efetuar o financiamento/empréstimo');
	}
};

module.exports._interno = { PERMISSAO };
