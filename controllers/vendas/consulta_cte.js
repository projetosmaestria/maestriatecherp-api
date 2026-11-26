const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/consulta_cte');

/*
 * Venda e Faturamento > Vendas > Consulta CTE (TFRM_ConsultaCTE do desktop): só a parte HTTP. As regras ficam em
 * services/vendas/consulta_cte.
 *
 *   GET    /consulta_cte/opcoes        empresas, séries, transações, situações e o período inicial
 *   GET    /consulta_cte               lista (texto, empresa, de, ate, transacao, serie, cancelamento, situacoes, ordem, offset, limit)
 *   GET    /consulta_cte/:id           detalhe com as abas do desktop e o que impede excluir
 *   GET    /consulta_cte/:id/xml       XML guardado do CT-e (tipo=carta: o da carta de correção)
 *   DELETE /consulta_cte/:id           exclui o CT-e não transmitido ou rejeitado
 * Permissões do desktop (033 - Faturamento - Consultas): 033.01 para a tela; a exclusão exige 033.04 e 033.09, como o
 * btnExcluir; 033.22 mostra o total de registros. Só os CT-e das empresas liberadas ao usuário.
 */

const { PERMISSOES, NOMES_PERMISSOES } = servico.tabelas;
const tela = criarTela({
	nome: 'Consulta CTE',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 033 - Faturamento - Consultas',
	permissoes: { acessar: PERMISSOES.consultar, excluir_saida: PERMISSOES.excluir_saida, excluir_entrada: PERMISSOES.excluir_entrada, totalizar: PERMISSOES.totalizar },
	nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'consultar os CT-e',
});

const contexto = async (req) => ({ filiais: await filiais.condicao(req, 'c.LIG_ID_FILIAL'), filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL') });
const podeDe = (u) => ({ excluir: Boolean(u.pode.excluir_saida && u.pode.excluir_entrada), totalizar: Boolean(u.pode.totalizar) });

module.exports.opcoes = tela.rota('carregar as opções', {}, async (req, res, usuario) => {
	res.json({ ...(await servico.consulta.opcoes(await contexto(req))), pode: podeDe(usuario) });
});

module.exports.index = tela.rota('consultar os CT-e', {}, async (req, res) => {
	res.json(await servico.consulta.listar(req.query, await contexto(req)));
});

module.exports.detalhe = tela.rota('carregar o CT-e', {}, async (req, res, usuario) => {
	res.json({ ...(await servico.consulta.detalhe(req.params.id, await contexto(req))), pode: podeDe(usuario) });
});

module.exports.xml = tela.rota('baixar o XML do CT-e', {}, async (req, res) => {
	const r = await servico.consulta.xml(req.params.id, req.query.tipo === 'carta' ? 'carta' : 'cte', await contexto(req));
	res.set('Content-Type', 'application/xml; charset=utf-8').set('Content-Disposition', `attachment; filename="${r.nome.replace(/[^\w.-]/g, '')}"`).send(r.conteudo);
});

// As duas permissões de exclusão do desktop (saída e entrada) são exigidas juntas, como no btnExcluir
module.exports.excluir = tela.rota('excluir o CT-e', { exige: 'excluir_saida', acao: 'excluir CT-e' }, async (req, res, usuario) => {
	if (!usuario.pode.excluir_entrada) {
		return res.status(403).json({ message: `Você não tem permissão para excluir CT-e.<br><br><b>Solicite a um supervisor a liberação da permissão</b> ${NOMES_PERMISSOES['033.09']} (033.09).`, permissao: '033.09' });
	}
	const r = await servico.gravacao.excluir(req.params.id, await contexto(req));
	const c = r.cte;
	await auditoria.logDesktop(req, '3', `Exclusão cadastro CTE código: ${c.id}`);
	await auditoria.registrar(req, {
		tabela: 'cad_cte', entidade: 'CT-e', registroId: c.id, acao: 'E',
		antes: { numero: c.numero, serie: c.serie, emissao: c.emissao, situacao: c.situacao_nome, tomador: c.tomador_nome, total: c.total_prestacao, titulos: r.titulos.join(', ') },
		depois: {}, rotulos: { numero: 'Número', serie: 'Série', emissao: 'Emissão', situacao: 'Situação', tomador: 'Tomador', total: 'Total da prestação', titulos: 'Títulos excluídos' },
		descricao: `CT-e ${c.serie ? `${c.serie}-` : ''}${c.numero} excluído`,
	});
	return res.json({ excluido: c.id, titulos: r.titulos, message: `CT-e ${c.numero || c.id} excluído.` });
});
