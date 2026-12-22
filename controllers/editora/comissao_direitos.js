const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const s = require('../../services/editora/direitos_autorais/comissao');
const pagamento = require('../../services/editora/direitos_autorais/pagamento');
const { erro } = require('../../services/editora/comum');
const { criarRota, permissao, codigoDe, extrasDe, filtrosDe } = require('./rota');

/*
 * Editora > Direitos autorais > Comissão. Permissão 476 (.01 Consultar, .02 Novo, .04 Excluir, .05 Relatórios, .06 Gerar
 * pagamentos). As regras ficam em services/editora/direitos_autorais/{comissao,comissao_calculo,pagamento}.js.
 */

const p = (funcao, nome, acao) => permissao(`476.${funcao}`, nome, acao, 'Aba Editora &gt; Direitos Autorais &gt; 476 - Comissão');
const PERMISSOES = {
	consultar: p('01', 'Consultar', 'consultar as comissões de direitos autorais'), novo: p('02', 'Novo', 'calcular comissões de direitos autorais'),
	excluir: p('04', 'Excluir', 'excluir ou estornar comissões'), relatorios: p('05', 'Relatórios', 'emitir o relatório de comissões'), pagar: p('06', 'Finalizar', 'finalizar as comissões e gerar os pagamentos'),
};
const LOG = { tabela: 'direitosautorais_comissao', entidade: 'Comissão de direitos autorais', rotulos: s.ROTULOS };
const LOG_LOTE = { ...LOG, tabela: 'direitosautorais_lotecomissao', entidade: 'Lote de comissões de direitos autorais' };
const rota = criarRota('Comissão de direitos autorais');
const restricaoDe = (req) => filiais.condicao(req, s.EMPRESA);

async function conferirEmpresa(req, empresa) {
	if (!Number(empresa)) throw erro(422, 'Escolha a empresa.');
	if (!await filiais.liberada(req, empresa)) throw erro(403, 'Esta empresa não está liberada para você.');
}

module.exports.index = rota(PERMISSOES.consultar, 'carregar as comissões', async (req, res) => {
	res.json(await s.listar(req.query, { extras: extrasDe(req, s), restricao: await restricaoDe(req) }));
});

module.exports.filtros = rota(PERMISSOES.consultar, 'carregar os filtros', async (req, res) => res.json(await filtrosDe(s)));

module.exports.previa = rota(PERMISSOES.novo, 'calcular as comissões', async (req, res) => {
	await conferirEmpresa(req, req.query.empresa);
	res.json(await s.previa(req.query));
});

module.exports.read = rota(PERMISSOES.consultar, 'carregar a comissão', async (req, res) => {
	res.json(await s.detalhe(codigoDe(req.params.id), { restricao: await restricaoDe(req) }));
});

module.exports.create = rota(PERMISSOES.novo, 'gravar as comissões', async (req, res) => {
	const corpo = req.body || {};
	await conferirEmpresa(req, corpo.empresa);
	const lote = await s.criar(corpo);
	await auditoria.registrar(req, { ...LOG_LOTE, registroId: lote.lote, acao: 'I', depois: s.paraLog(lote), descricao: `Lote ${lote.lote}` });
	res.status(201).json({ ...lote, message: `Lote ${lote.lote} gravado com ${lote.comissoes} ${lote.comissoes === 1 ? 'comissão' : 'comissões'}.` });
});

module.exports.delete = rota(PERMISSOES.excluir, 'excluir a comissão', async (req, res) => {
	const x = await s.excluir(codigoDe(req.params.id), { restricao: await restricaoDe(req) });
	await auditoria.registrar(req, { ...LOG, registroId: x.codigo, acao: 'E', antes: s.paraLog(x), descricao: `${x.autor_nome} - ${x.produto_nome}` });
	res.json({ message: 'Comissão excluída: os itens voltaram a ficar sem comissão.' });
});

module.exports.lote = rota(PERMISSOES.consultar, 'carregar o lote', async (req, res) => res.json(await s.lerLote(codigoDe(req.params.lote), { restricao: await restricaoDe(req) })));

module.exports.finalizar = rota(PERMISSOES.pagar, 'finalizar o lote', async (req, res) => {
	const { antes, depois, titulos } = await pagamento.finalizar(codigoDe(req.params.lote), req.body || {}, { usuario: req.userId, restricao: await restricaoDe(req) });
	await auditoria.registrar(req, { ...LOG_LOTE, registroId: depois.lote, acao: 'A', antes: s.paraLog(antes), depois: s.paraLog(depois), descricao: `Lote ${depois.lote} finalizado, títulos a pagar ${titulos.map((t) => t.codigo).join(', ')}` });
	res.json({ message: `Lote ${depois.lote} finalizado: ${titulos.length} ${titulos.length === 1 ? 'título a pagar gerado' : 'títulos a pagar gerados'}.`, titulos });
});

module.exports.estornar = rota(PERMISSOES.excluir, 'estornar a finalização', async (req, res) => {
	const { antes, depois, titulos } = await pagamento.estornar(codigoDe(req.params.lote), { restricao: await restricaoDe(req) });
	await auditoria.registrar(req, { ...LOG_LOTE, registroId: depois.lote, acao: 'A', antes: s.paraLog(antes), depois: s.paraLog(depois), descricao: `Lote ${depois.lote} reaberto, títulos a pagar ${titulos.join(', ')} excluídos` });
	res.json({ message: `Lote ${depois.lote} reaberto: ${titulos.length} ${titulos.length === 1 ? 'título a pagar excluído' : 'títulos a pagar excluídos'}.` });
});

module.exports.excluirLote = rota(PERMISSOES.excluir, 'excluir o lote', async (req, res) => {
	const lote = await s.excluirLote(codigoDe(req.params.lote), { restricao: await restricaoDe(req) });
	await auditoria.registrar(req, { ...LOG_LOTE, registroId: lote.lote, acao: 'E', antes: s.paraLog(lote), descricao: `Lote ${lote.lote}` });
	res.json({ message: `Lote ${lote.lote} excluído: os itens voltaram a ficar sem comissão.` });
});

module.exports.relatorio = rota(PERMISSOES.relatorios, 'emitir o relatório', async (req, res) => res.json(await s.relatorio(req.query, { restricao: await restricaoDe(req) })));
