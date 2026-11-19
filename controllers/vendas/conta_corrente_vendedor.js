const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/conta_corrente_vendedor');

/*
 * Venda e Faturamento > Vendas > Conta Corrente do Vendedor (TFrmConsultaContaCorrenteVendedor do desktop): só a parte
 * HTTP (permissões, leitura da requisição, resposta e log). As regras ficam em services/vendas/conta_corrente_vendedor.
 *
 *   GET    /conta_corrente_vendedor/filtros        empresas, opções e o que o usuário pode fazer
 *   GET    /conta_corrente_vendedor                lista com saldo anterior, saldo corrido e totais (filtros do desktop)
 *   GET    /conta_corrente_vendedor/vendedores     vendedores que o usuário pode escolher (busca)
 *   GET    /conta_corrente_vendedor/:id            detalhe (produtos, frete, faturamento e notas referenciadas)
 *   POST   /conta_corrente_vendedor                inclui lançamento direto (464.02)
 *   PUT    /conta_corrente_vendedor/:id            altera lançamento direto não aceito (464.06)
 *   DELETE /conta_corrente_vendedor/:id            exclui lançamento direto não aceito (464.07)
 *   POST   /conta_corrente_vendedor/acoes/:acao    aceitar | estornar_aceite (464.08), verificar | estornar_verificacao (464.09); { ids }
 * Todas exigem 464.01. Ver outros vendedores: 464.10; de outros departamentos: 464.15.
 */

const { PERMISSOES } = servico.tabelas;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 464 - Conta Corrente do Vendedor';
const NOMES = {
	'464.01': 'Consultar', '464.02': 'Lançamento Direto', '464.06': 'Alterar Lançamento Direto', '464.07': 'Excluir Lançamento Direto',
	'464.08': 'Aceitar Lançamento', '464.09': 'Verificação Financeira',
};
const PERMISSAO_ACAO = { aceitar: 'aceitar', estornar_aceite: 'aceitar', verificar: 'verificacao_financeira', estornar_verificacao: 'verificacao_financeira' };
const ROTULOS = {
	empresa: 'Empresa', vendedor: 'Vendedor', movimento: 'Débito/crédito', valor: 'Valor', data: 'Data do lançamento', descricao: 'Descrição',
	observacao: 'Observação', aceite: 'Aceite', verificacao_financeira: 'Verificação financeira',
};

/** O que o usuário pode fazer na tela (cada permissão da 464). */
async function permissoes(userId) {
	const pares = await Promise.all(Object.entries(PERMISSOES).map(async ([k, p]) => [k, await helper.verificarPermissao(p, userId)]));
	return Object.fromEntries(pares);
}

function negar(res, permissao, acao) {
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${NOMES[permissao] || permissao} (${permissao})</small>`, permissao });
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
	console.error(`Conta Corrente do Vendedor: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/**
 * Rota que exige a 464.01 (e a `exige`, se houver) e entrega ao `executar` o usuário da tela
 * ({ codigo, apelido, departamento, prazo_meses, pode }).
 */
const rota = (contexto, { exige = null, acao = contexto } = {}, executar) => async (req, res) => {
	try {
		const pode = await permissoes(req.userId);
		if (!pode.acessar) return negar(res, PERMISSOES.acessar, 'consultar a conta corrente do vendedor');
		if (exige && !pode[exige]) return negar(res, PERMISSOES[exige], acao);
		const usuario = await servico.usuarioDaTela(req.userId, pode);
		return await executar(req, res, usuario);
	} catch (erro) {
		return responderErro(res, erro, contexto);
	}
};

async function registrarLogs(req, logs) {
	for (const texto of logs) await auditoria.logDesktop(req, '5', texto.slice(0, 1000));
}
const registrarHistorico = (req, acao, id, antes, depois) => auditoria.registrar(req, {
	tabela: 'lancamento_conta_corrente', entidade: 'Lançamento de conta corrente', registroId: id, acao, antes, depois, rotulos: ROTULOS,
	ignorar: ['id', 'tipo_documento'], descricao: (depois || antes || {}).descricao || '',
});

module.exports.filtros = rota('carregar as opções da conta corrente', {}, async (req, res, usuario) => {
	res.json({ tela: await servico.opcoes(usuario) });
});

module.exports.index = rota('consultar a conta corrente do vendedor', {}, async (req, res, usuario) => {
	res.json(await servico.listar(req.query, usuario));
});

module.exports.vendedores = rota('buscar os vendedores', {}, async (req, res, usuario) => {
	res.json(await servico.vendedores(req.query, usuario));
});

module.exports.ver = rota('carregar o lançamento', {}, async (req, res, usuario) => {
	res.json(await servico.detalhe(req.params.id, usuario));
});

module.exports.incluir = rota('incluir o lançamento direto', { exige: 'lancamento_direto', acao: 'incluir lançamentos diretos' }, async (req, res, usuario) => {
	const r = await servico.gravar(0, req.body, usuario);
	await registrarLogs(req, r.logs);
	await registrarHistorico(req, 'I', r.id, null, r.depois);
	res.status(201).json({ message: 'Lançamento direto incluído. Ele entra no saldo do vendedor depois do aceite.', id: r.id });
});

module.exports.alterar = rota('alterar o lançamento direto', { exige: 'alterar', acao: 'alterar lançamentos diretos' }, async (req, res, usuario) => {
	const r = await servico.gravar(Number(req.params.id) || 0, req.body, usuario);
	await registrarLogs(req, r.logs);
	await registrarHistorico(req, 'A', r.id, r.antes, r.depois);
	res.json({ message: 'Lançamento direto alterado.', id: r.id });
});

module.exports.excluir = rota('excluir o lançamento direto', { exige: 'excluir', acao: 'excluir lançamentos diretos' }, async (req, res, usuario) => {
	const id = Number(req.params.id) || 0;
	const r = await servico.excluir(id, usuario);
	await registrarLogs(req, r.logs);
	await registrarHistorico(req, 'E', id, r.antes, null);
	res.json({ message: 'Lançamento direto excluído.' });
});

const NOMES_ACAO = {
	aceitar: ['aceitar lançamentos', 'aceito', 'aceitos'], estornar_aceite: ['estornar o aceite de lançamentos', 'com o aceite estornado', 'com o aceite estornado'],
	verificar: ['fazer a verificação financeira', 'verificado', 'verificados'], estornar_verificacao: ['estornar a verificação financeira', 'com a verificação estornada', 'com a verificação estornada'],
};

module.exports.acao = async (req, res) => {
	const acao = req.params.acao;
	if (!PERMISSAO_ACAO[acao]) return res.status(404).json({ message: 'Ação desconhecida.' });
	const [verbo, um, varios] = NOMES_ACAO[acao];
	return rota(verbo, { exige: PERMISSAO_ACAO[acao], acao: verbo }, async (rq, rs, usuario) => {
		const r = await servico.aplicar(acao, rq.body && rq.body.ids, usuario);
		await registrarLogs(rq, r.logs);
		for (const f of r.feitos) await registrarHistorico(rq, 'A', f.id, f.antes, f.depois);
		const n = r.feitos.length;
		const message = n ? `${n} lançamento${n === 1 ? '' : 's'} ${n === 1 ? um : varios}.` : 'Nenhum lançamento selecionado permite esta ação.';
		rs.json({ message, feitos: r.feitos.map((f) => f.id), ignorados: r.ignorados });
	})(req, res);
};
