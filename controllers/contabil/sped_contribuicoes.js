const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const cadastro = require('../../services/sped_contribuicoes/cadastro');
const consulta = require('../../services/sped_contribuicoes/consulta');
const execucao = require('../../services/sped_contribuicoes/execucao');
const geracao = require('../../services/sped_contribuicoes/geracao');
const recibos = require('../../services/contabil/sped_recibo');
const filtros = require('./sped_contribuicoes_filtros');
const filtrosLancamento = require('./sped_contribuicoes_lancamentos_filtros');

/*
 * Contábil e Escrita > SPED > Gerar SPED PIS/COFINS: só a parte HTTP. As regras, a gravação e o log dos cadastros ficam em
 * services/sped_contribuicoes (docs/sped_contribuicoes). Permissão 383.01 em tudo, inclusive nas consultas (o arquivo traz o
 * movimento da pessoa jurídica inteira) e nos lançamentos; marcar como transmitido pede também a 383.03.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; 383 - Sped Fiscal e Sped Pis/Cofins';
const ACESSAR = { codigo: '383.01', caminho: `${CAMINHO} &gt; Marcar Acessar (383.01)`, acao: 'gerar o SPED PIS/COFINS' };
const TRANSMITIDA = { codigo: '383.03', caminho: `${CAMINHO} &gt; Marcar "Marcar como transmitida" (383.03)`, acao: 'marcar o SPED PIS/COFINS como transmitido' };
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, leiaute: 422 };
const LOG = {
	tabela: 'sped_contrib_geracao', entidade: 'SPED PIS/COFINS',
	rotulos: { empresa: 'Empresa', periodo: 'Período', finalidade: 'Finalidade', recibo_anterior: 'Recibo do arquivo anterior', situacao: 'Situação', data_transmissao: 'Data da transmissão', recibo: 'Recibo' },
};

/** Rota com permissão e tratamento de erro. */
const rota = (contexto, executar, exigidas = [ACESSAR]) => async function (req, res) {
	try {
		for (const p of exigidas) {
			if (!(await helper.verificarPermissao(p.codigo, req.userId))) {
				return void res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`, permissao: p.codigo });
			}
		}
		await executar(req, res);
	} catch (erro) {
		if (erro instanceof recibos.ErroRecibo) return void res.status(erro.status).json({ message: erro.message });
		if (erro && STATUS_DO_ERRO[erro.tipo]) return void res.status(STATUS_DO_ERRO[erro.tipo]).json({ message: erro.message });
		console.error(`SPED PIS/COFINS: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};
const corpo = (req) => req.body || {};

module.exports.index = rota('listar os arquivos', async (req, res) => res.json(await consulta.listarGeracoes(req, req.query)));
module.exports.filtros = rota('carregar os filtros avançados', async (req, res) => res.json(await filtros.catalogo(req)));
module.exports.opcoes = rota('carregar as opções', async (req, res) => res.json({ ...await consulta.opcoes(req, req.query), pode_transmitir: !!await helper.verificarPermissao(TRANSMITIDA.codigo, req.userId) }));
module.exports.tabelas = rota('carregar as listas', async (req, res) => res.json(consulta.tabelas()));
module.exports.validar = rota('validar o arquivo', async (req, res) => res.json(await execucao.validar(req, corpo(req))));
module.exports.show = rota('abrir a geração', async (req, res) => {
	const g = await consulta.lerGeracao(req, req.params.id);
	res.json({ ...g, recibo_arquivo: g.situacao === 'TRANSMITIDA' ? await recibos.resumo('SPED_PIS_COFINS', g.id) : null });
});

module.exports.gerar = rota('iniciar a geração', async (req, res) => {
	const { id, geracao: g } = await execucao.iniciar(req, corpo(req));
	const periodo = geracao.mesAno(g.ano, g.mes);
	await auditoria.registrar(req, {
		...LOG, registroId: id, acao: 'I', descricao: `SPED PIS/COFINS ${periodo} da empresa ${g.filial} (${geracao.FINALIDADES[g.finalidade]}) gerado`,
		depois: { empresa: g.filial, periodo, finalidade: geracao.FINALIDADES[g.finalidade], recibo_anterior: g.reciboAnterior, situacao: geracao.SITUACOES.PROCESSANDO },
	});
	res.status(202).json({ id, message: 'Geração iniciada. O sino avisa quando o arquivo estiver pronto.' });
});

module.exports.arquivo = rota('baixar o arquivo', async (req, res) => {
	const g = await consulta.geracaoLiberada(req, req.params.id);
	const a = execucao.lerArquivo(g);
	if (!a) return void res.status(409).json({ message: g.SITUACAO === 'PROCESSANDO' ? 'O arquivo ainda está sendo gerado.' : 'Esta geração terminou com erro e não tem arquivo.' });
	if (a.faltando) return void res.status(410).json({ message: 'O arquivo desta geração não está mais no servidor. Gere de novo.' });
	res.setHeader('Content-Type', 'text/plain; charset=ISO-8859-1');
	res.setHeader('Content-Disposition', `attachment; filename="${a.nome}"`);
	res.setHeader('X-Sha256', g.SHA256 || '');
	res.send(a.conteudo);
});

module.exports.transmitida = rota('marcar como transmitido', async (req, res) => {
	const g = await consulta.geracaoLiberada(req, req.params.id);
	const { antes, depois, estoque } = await geracao.marcarTransmitida(g.ID, corpo(req));
	const paraLog = (x) => ({ situacao: geracao.SITUACOES[x.SITUACAO], data_transmissao: x.DATA_TRANSMISSAO || '', recibo: x.RECIBO || '' });
	await auditoria.registrar(req, { ...LOG, registroId: g.ID, acao: 'A', descricao: `SPED PIS/COFINS ${geracao.mesAno(g.ANO, g.MES)} da empresa ${g.FILIAL} marcado como transmitido`, antes: paraLog(antes), depois: paraLog(depois) });
	if (estoque) await auditoria.registrar(req, { tabela: 'sped_contrib_estoque', entidade: 'Estoque de abertura da CBS', registroId: estoque, acao: 'A', antes: { DATA_TRANSMISSAO: null }, depois: { DATA_TRANSMISSAO: depois.DATA_TRANSMISSAO }, rotulos: { DATA_TRANSMISSAO: 'Transmitido em' } });
	res.json({ message: 'Arquivo marcado como transmitido.' });
}, [ACESSAR, TRANSMITIDA]);

// Arquivo do recibo (services/contabil/sped_recibo.js)
const alvoRecibo = async (req) => {
	const g = await consulta.geracaoLiberada(req, req.params.id);
	return { tipo: 'SPED_PIS_COFINS', geracao: g.ID, transmitida: g.SITUACAO === 'TRANSMITIDA', descricao: `SPED PIS/COFINS ${geracao.mesAno(g.ANO, g.MES)} da empresa ${g.FILIAL}` };
};
const GRAVAR_RECIBO = [ACESSAR, { ...TRANSMITIDA, acao: 'anexar ou remover o recibo do SPED PIS/COFINS' }];
module.exports.recibo = rota('baixar o recibo', async (req, res) => { const a = await alvoRecibo(req); recibos.enviar(res, await recibos.abrir(a.tipo, a.geracao)); });
module.exports.gravarRecibo = rota('anexar o recibo', async (req, res) => res.json({ message: 'Recibo anexado.', recibo_arquivo: await recibos.gravar(req, await alvoRecibo(req), corpo(req)) }), GRAVAR_RECIBO);
module.exports.removerRecibo = rota('remover o recibo', async (req, res) => { await recibos.remover(req, await alvoRecibo(req)); res.json({ message: 'Recibo removido.' }); }, GRAVAR_RECIBO);

module.exports.cadastros = rota('carregar as contas, as naturezas e o saldo', async (req, res) => res.json(await consulta.lerCadastros(req, req.query.filial)));
module.exports.gravarContas = rota('gravar as contas', async (req, res) => { await cadastro.gravarContas(req, corpo(req).filial, corpo(req).contas); res.json({ message: 'Contas gravadas.' }); });
module.exports.gravarNaturezas = rota('gravar as naturezas da receita', async (req, res) => { await cadastro.gravarNaturezas(req, corpo(req).filial, corpo(req).naturezas); res.json({ message: 'Naturezas da receita gravadas.' }); });
module.exports.gravarSaldo = rota('gravar o saldo inicial', async (req, res) => { await cadastro.gravarSaldoInicial(req, corpo(req).filial, corpo(req).mes, corpo(req).linhas); res.json({ message: 'Saldo inicial gravado.' }); });

module.exports.lancamentos = rota('listar os lançamentos', async (req, res) => res.json(await consulta.listarLancamentos(req, req.query)));
module.exports.lancamentosFiltros = rota('carregar os filtros avançados', async (req, res) => res.json(await filtrosLancamento.catalogo(req)));
module.exports.lancamento = rota('carregar o lançamento', async (req, res) => res.json(await consulta.lerLancamento(req, req.params.id)));
module.exports.incluirLancamento = rota('gravar o lançamento', async (req, res) => res.status(201).json({ ...await cadastro.incluirLancamento(req, corpo(req)), message: 'Lançamento gravado.' }));
module.exports.alterarLancamento = rota('gravar o lançamento', async (req, res) => res.json({ ...await cadastro.alterarLancamento(req, req.params.id, corpo(req)), message: 'Lançamento gravado.' }));
module.exports.excluirLancamentos = rota('excluir os lançamentos', async (req, res) => {
	const { excluidos } = await cadastro.excluirLancamentos(req, req.params.id ? [req.params.id] : corpo(req).codigos);
	res.json({ excluidos, message: excluidos === 1 ? 'Lançamento excluído.' : `${excluidos} lançamentos excluídos.` });
});
