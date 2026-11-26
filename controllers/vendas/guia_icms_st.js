const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/guia_icms_st');

/*
 * Venda e Faturamento > Vendas > Informações p/Guia Recolhimento ICMS-ST (TFRM_CadastroItensGuiaSubstituicaoTributaria
 * do desktop): só a parte HTTP. As regras ficam em services/vendas/guia_icms_st.
 *
 *   GET    /guia_icms_st/opcoes                 empresas liberadas e situações
 *   GET    /guia_icms_st                         notas de compra (empresa, de, ate, fornecedor, texto, situacao, ordem, offset, limit)
 *   GET    /guia_icms_st/:nota                   a nota com os itens, os totais e os pagamentos da guia
 *   POST   /guia_icms_st/:nota                   grava a guia { itens, gerar_pagamento, pagamento }
 *   DELETE /guia_icms_st/:nota/pagamentos        exclui os pagamentos da guia { titulos } (vazio = todos)
 *
 * Como no desktop, a tela não tem permissão própria; gerar o pagamento exige 115.02 (Pagamentos - Lançamentos > Novo)
 * e excluí-lo 115.04 (Excluir). Só as notas das empresas liberadas ao usuário.
 */

const { PERMISSOES } = servico.tabelas;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso';
const TELA = 'Guia ICMS-ST';

function negar(res, p, acao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.caminho} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
		permissao: p.codigo,
	});
}

const contexto = async (req) => ({
	filiais: await filiais.condicao(req, 'n.FILIAL'),
	filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL'),
	empresaLiberada: async (codigo) => {
		const lista = await filiais.permitidas(req);
		return lista === null || lista.includes(Number(codigo));
	},
});

/** Rota com o tratamento de erros (ErroBaixa → status e mensagem; o resto → 500 com log). */
const rota = (acao, executar) => async (req, res) => {
	try {
		await executar(req, res, await contexto(req));
	} catch (erro) {
		if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
		console.error(`${TELA}: erro ao ${acao}:`, erro);
		return res.status(500).json({ message: `Não foi possível ${acao}.` });
	}
	return undefined;
};

module.exports.opcoes = rota('carregar as opções', async (req, res, ctx) => {
	const [dados, podeGerar, podeExcluir] = await Promise.all([
		servico.consulta.opcoes(ctx), helper.verificarPermissao(PERMISSOES.gerar.codigo, req.userId), helper.verificarPermissao(PERMISSOES.excluir.codigo, req.userId),
	]);
	res.json({ ...dados, pode: { gerar_pagamento: Boolean(podeGerar), excluir_pagamento: Boolean(podeExcluir) } });
});

module.exports.index = rota('consultar as notas', async (req, res, ctx) => {
	res.json(await servico.consulta.listar(req.query, ctx));
});

module.exports.nota = rota('carregar a nota', async (req, res, ctx) => {
	res.json(await servico.consulta.detalhe(req.params.nota, ctx));
});

module.exports.gravar = rota('gravar a guia', async (req, res, ctx) => {
	const corpo = req.body || {};
	const gerar = corpo.gerar_pagamento === true || corpo.gerar_pagamento === 'S';
	if (gerar && !(await helper.verificarPermissao(PERMISSOES.gerar.codigo, req.userId))) return negar(res, PERMISSOES.gerar, 'gerar o pagamento da guia');
	const r = await servico.gravacao.gravar(req.params.nota, corpo, ctx);
	await auditoria.logDesktop(req, '5', r.log.slice(0, 1000));
	if (r.mudancas.length) {
		const { antes, depois, rotulos } = servico.gravacao.auditoriaDosItens(r.mudancas);
		await auditoria.registrar(req, {
			tabela: 'recuperacao_st', entidade: 'Guia ICMS-ST', registroId: r.nota.codigo, acao: 'A', antes, depois, rotulos,
			descricao: `Guia ICMS-ST da nota ${r.nota.rotulo}${r.titulo ? `: pagamento ${r.documento} (título ${r.titulo})` : ''}`,
		});
	}
	res.json({
		total: r.total, titulo: r.titulo, documento: r.documento,
		message: r.titulo ? `Pagamento gerado: título ${r.titulo} (${r.documento}).` : 'Valores da guia gravados.',
	});
});

module.exports.excluirPagamentos = rota('excluir os pagamentos da guia', async (req, res, ctx) => {
	if (!(await helper.verificarPermissao(PERMISSOES.excluir.codigo, req.userId))) return negar(res, PERMISSOES.excluir, 'excluir o pagamento da guia');
	const r = await servico.gravacao.excluirPagamentos(req.params.nota, { titulos: (req.body || {}).titulos }, ctx);
	for (const texto of r.logs) await auditoria.logDesktop(req, '3', texto.slice(0, 1000));
	if (r.excluidos.length) {
		await auditoria.registrar(req, {
			tabela: 'recuperacao_st', entidade: 'Guia ICMS-ST', registroId: r.nota.codigo, acao: 'E',
			antes: Object.fromEntries(r.excluidos.map((p) => [`titulo_${p.codigo}`, `${p.documento} R$ ${servico.regras.moeda(p.valor)}`])), depois: {},
			rotulos: Object.fromEntries(r.excluidos.map((p) => [`titulo_${p.codigo}`, `Pagamento ${p.codigo}`])),
			descricao: `Pagamentos da guia ICMS-ST excluídos da nota ${r.nota.rotulo}`,
		});
	}
	res.json({ excluidos: r.excluidos.map((p) => p.codigo), orfaos_zerados: r.orfaos_zerados, message: `${r.excluidos.length} pagamento(s) excluído(s).` });
});
