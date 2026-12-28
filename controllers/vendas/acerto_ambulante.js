const auditoria = require('../../utils/auditoria');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/acerto_ambulante');

/*
 * Vendas > Acerto de Venda Ambulante (TForm_AcertoVendaAmbulante do desktop): só a parte HTTP. Sem permissão própria,
 * como no desktop: vale o login. As regras ficam em services/vendas/acerto_ambulante.
 *
 *   GET    /acerto_ambulante/opcoes              setores ativos, despesas cadastradas e situações
 *   GET    /acerto_ambulante/filtros             campos do filtro avançado e os filtros prontos
 *   GET    /acerto_ambulante/produtos?setor=&acerto=   produtos do setor (para o acerto novo ou ao trocar o setor)
 *   GET    /acerto_ambulante                     lista (texto, situacoes, ordem, offset, limit)
 *   GET    /acerto_ambulante/:id                 acerto completo (produtos, despesas e totais)
 *   POST   /acerto_ambulante                     novo
 *   PUT    /acerto_ambulante/:id                 alterar (finalizado ou faturado: só despesas e observação)
 *   POST   /acerto_ambulante/:id/finalizar       finalizar
 *   POST   /acerto_ambulante/:id/estornar        estornar a finalização
 *   DELETE /acerto_ambulante/:id                 excluir (só em aberto)
 */

const LOG = {
	tabela: 'acerto_venda_ambulante', entidade: 'Acerto de venda ambulante',
	rotulos: { vendedor: 'Vendedor', setor: 'Setor', data: 'Data', situacao: 'Situação', total_produtos: 'Total de produtos', total_descontos: 'Descontos', saldo_final: 'Saldo final', observacao: 'Observação' },
};
const moeda = (v) => `R$ ${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const paraLog = (a) => (a ? {
	vendedor: `${a.vendedor} - ${a.vendedor_nome || ''}`, setor: `${a.setor} - ${a.setor_nome || ''}`, data: a.data, situacao: a.situacao_nome,
	total_produtos: moeda(a.total_produtos), total_descontos: moeda(a.total_descontos), saldo_final: moeda(a.saldo_final), observacao: a.observacao,
} : null);
const registrar = (req, acao, a, antes, depois) => auditoria.registrar(req, { ...LOG, registroId: a.codigo, acao, antes: paraLog(antes), depois: paraLog(depois), descricao: `${a.codigo} - ${a.vendedor_nome || ''}` });

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message] });
	console.error(`Acerto de Venda Ambulante: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}
const rota = (contexto, executar) => async (req, res) => {
	try {
		await executar(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};
const id = (req) => Number(req.params.id) || 0;

module.exports.opcoes = rota('carregar as opções', async (req, res) => res.json(await servico.consulta.opcoes()));
module.exports.filtros = rota('carregar o filtro avançado', async (req, res) => res.json(servico.consulta.filtros()));
module.exports.produtos = rota('carregar os produtos do setor', async (req, res) => {
	const produtos = await servico.consulta.produtosDoSetor(req.query.setor, req.query.acerto);
	res.json({ data: servico.regras.calcular({ produtos }).linhas });
});
module.exports.index = rota('carregar os acertos', async (req, res) => res.json(await servico.consulta.listar(req.query)));
module.exports.read = rota('carregar o acerto', async (req, res) => {
	const a = await servico.consulta.ler(id(req));
	if (!a) return res.status(404).json({ message: 'Acerto não encontrado.' });
	return res.json(a);
});

const gravar = (novo) => rota('gravar o acerto', async (req, res) => {
	const r = await servico.gravacao.gravar(novo ? 0 : id(req), req.body || {});
	await registrar(req, r.antes ? 'A' : 'I', r.depois, r.antes, r.depois);
	res.status(r.antes ? 200 : 201).json({ codigo: r.codigo, avisos: r.avisos, message: `Acerto ${r.codigo} gravado.` });
});
module.exports.create = gravar(true);
module.exports.update = gravar(false);

module.exports.finalizar = rota('finalizar o acerto', async (req, res) => {
	const r = await servico.gravacao.finalizar(id(req));
	await registrar(req, 'A', r.depois, r.antes, r.depois);
	res.json({ message: `Acerto ${r.depois.codigo} finalizado.` });
});
module.exports.estornar = rota('estornar o acerto', async (req, res) => {
	const r = await servico.gravacao.estornar(id(req));
	await registrar(req, 'A', r.depois, r.antes, r.depois);
	res.json({ message: `Finalização do acerto ${r.depois.codigo} estornada.` });
});
module.exports.delete = rota('excluir o acerto', async (req, res) => {
	const a = await servico.gravacao.excluir(id(req));
	await registrar(req, 'E', a, a, null);
	res.json({ message: `Acerto ${a.codigo} excluído.` });
});
