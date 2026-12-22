const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const s = require('../../services/editora/direitos_autorais/apuracao');
const { erro } = require('../../services/editora/comum');
const { criarRota, permissao, codigoDe, codigosDe, extrasDe, filtrosDe } = require('./rota');

/*
 * Editora > Direitos autorais > Apuração. Permissão 475 (.01 Consultar, .02 Novo, .03 Alterar, .04 Excluir, .05 Relatórios).
 * As regras ficam em services/editora/direitos_autorais/apuracao.js.
 */

const p = (funcao, nome, acao) => permissao(`475.${funcao}`, nome, acao, 'Aba Editora &gt; Direitos Autorais &gt; 475 - Apuração');
const PERMISSOES = {
	consultar: p('01', 'Consultar', 'consultar as apurações de direitos autorais'), novo: p('02', 'Novo', 'apurar direitos autorais'), alterar: p('03', 'Alterar', 'refazer a apuração'),
	excluir: p('04', 'Excluir', 'excluir apurações'), relatorios: p('05', 'Relatórios', 'emitir o relatório de apuração'),
};
const LOG = { tabela: 'direitosautorais_ordem', entidade: 'Apuração de direitos autorais', rotulos: s.ROTULOS };
const rota = criarRota('Apuração de direitos autorais');
const restricaoDe = (req) => filiais.condicao(req, 'o.LIG_ID_FILIAL');

async function conferirEmpresa(req, empresa) {
	if (!Number(empresa)) throw erro(422, 'Escolha a empresa.');
	if (!await filiais.liberada(req, empresa)) throw erro(403, 'Esta empresa não está liberada para você.');
}

module.exports.index = rota(PERMISSOES.consultar, 'carregar as apurações', async (req, res) => {
	res.json(await s.listar(req.query, { extras: extrasDe(req, s), restricao: await restricaoDe(req) }));
});

module.exports.filtros = rota(PERMISSOES.consultar, 'carregar os filtros', async (req, res) => res.json(await filtrosDe(s)));

module.exports.previa = rota(PERMISSOES.novo, 'calcular a apuração', async (req, res) => {
	const { empresa, inicio, fim, produto } = req.query;
	await conferirEmpresa(req, empresa);
	res.json(await s.previa({ empresa: Number(empresa), inicio, fim, produto: Number(produto) || 0 }));
});

module.exports.read = rota(PERMISSOES.consultar, 'carregar a apuração', async (req, res) => {
	res.json(await s.detalhe(codigoDe(req.params.id), { restricao: await restricaoDe(req), recebidas: req.query.recebidas === 'S' }));
});

module.exports.create = rota(PERMISSOES.novo, 'gravar a apuração', async (req, res) => {
	const corpo = req.body || {};
	await conferirEmpresa(req, corpo.empresa);
	const nova = await s.criar(corpo);
	await auditoria.registrar(req, { ...LOG, registroId: nova.codigo, acao: 'I', depois: s.paraLog(nova), descricao: nova.descricao });
	res.status(201).json({ ...nova, message: `Apuração ${nova.codigo} gravada com ${nova.itens} ${nova.itens === 1 ? 'item' : 'itens'}.` });
});

module.exports.refazer = rota(PERMISSOES.alterar, 'refazer a apuração', async (req, res) => {
	const { antes, depois } = await s.refazer(codigoDe(req.params.id), { restricao: await restricaoDe(req) });
	await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: s.paraLog(antes), depois: s.paraLog(depois), descricao: `${depois.descricao} (apuração refeita)` });
	res.json({ ...depois, message: `Apuração ${depois.codigo} refeita: ${depois.itens} ${depois.itens === 1 ? 'item' : 'itens'}.` });
});

module.exports.delete = rota(PERMISSOES.excluir, 'excluir as apurações', async (req, res) => {
	const ids = codigosDe(req.params.ids);
	if (!ids.length) throw erro(422, 'Informe as apurações.');
	const excluidas = await s.excluir(ids, { restricao: await restricaoDe(req) });
	for (const a of excluidas) await auditoria.registrar(req, { ...LOG, registroId: a.codigo, acao: 'E', antes: s.paraLog(a), descricao: a.descricao });
	res.json({ message: excluidas.length === 1 ? 'Apuração excluída.' : `${excluidas.length} apurações excluídas.`, excluidos: excluidas.map((a) => a.codigo) });
});

module.exports.duplicadas = rota(PERMISSOES.consultar, 'procurar os itens repetidos', async (req, res) => {
	const data = await s.duplicados(await restricaoDe(req));
	res.json({ total: data.length, data });
});

module.exports.removerDuplicadas = rota(PERMISSOES.excluir, 'excluir os itens repetidos', async (req, res) => {
	const itens = await s.removerDuplicados(await restricaoDe(req));
	for (const apuracao of new Set(itens.map((i) => i.apuracao))) {
		const lista = itens.filter((i) => i.apuracao === apuracao);
		await auditoria.registrar(req, {
			...LOG, registroId: apuracao, acao: 'E', antes: { itens: lista.map((i) => `NF ${i.numero_nf}, ${i.produto_nome}, ${i.autor_nome}, parcela ${i.parcela}`).join('; ').slice(0, 2000) },
			descricao: `${lista.length} item(ns) repetido(s) excluído(s) da apuração ${apuracao}`,
		});
	}
	res.json({ message: itens.length ? `${itens.length} item(ns) repetido(s) excluído(s).` : 'Não há itens repetidos.', excluidos: itens.length });
});

module.exports.relatorio = rota(PERMISSOES.relatorios, 'emitir o relatório', async (req, res) => res.json(await s.relatorio(req.query, await restricaoDe(req))));
