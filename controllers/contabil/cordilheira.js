const archiver = require('archiver');
const helper = require('../../utils/helper.util');
const cordilheira = require('../../services/contabil/cordilheira');
const consulta = require('../../services/contabil/cordilheira/consulta');
const filtros = require('./cordilheira_filtros');

/*
 * Contábil e Escrita > Exportação > Cordilheira: só a parte HTTP. As regras, a gravação e a auditoria ficam em
 * services/contabil/cordilheira. Permissão 1070: .01 Consultar (e baixar o arquivo), .02 Gerar (e a prévia), .03 Excluir,
 * .04 Encerrar, .05 Reabrir, .06 Relatórios (conferida no front). Só empresas liberadas (404).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 1070 - Exportação contábil (Cordilheira)';
const permissao = (codigo, funcao, acao) => ({ codigo, acao, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})` });
const PERMISSAO = {
	consultar: permissao('1070.01', 'Consultar', 'consultar a exportação para o Cordilheira'),
	gerar: permissao('1070.02', 'Gerar', 'gerar arquivos para o Cordilheira'),
	excluir: permissao('1070.03', 'Excluir', 'excluir lotes da exportação para o Cordilheira'),
	encerrar: permissao('1070.04', 'Encerrar', 'encerrar lotes da exportação para o Cordilheira'),
	reabrir: permissao('1070.05', 'Reabrir', 'reabrir lotes da exportação para o Cordilheira'),
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, encerrado: 409 };

/** Rota com permissão e tratamento de erro. */
const rota = (contexto, exigida, executar) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(exigida.codigo, req.userId))) {
			return void res.status(403).json({ message: `Você não tem permissão para ${exigida.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${exigida.caminho}</small>`, permissao: exigida.codigo });
		}
		await executar(req, res);
	} catch (erro) {
		if (erro instanceof cordilheira.ErroLote) return void res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
		console.error(`Cordilheira: erro ao ${contexto}:`, erro);
		if (res.headersSent) return void res.destroy(erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};
const reais = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const lancamentos = (n) => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'lançamento' : 'lançamentos'}`;
const anexo = (res, tipo, nome) => {
	res.setHeader('Content-Type', tipo);
	res.setHeader('Content-Disposition', `attachment; filename="${nome.replace(/[^\w.-]/g, '_')}"`);
};

module.exports.index = rota('carregar os lotes', PERMISSAO.consultar, async (req, res) => res.json(await consulta.listar(req, req.query)));
module.exports.filtros = rota('carregar os filtros avançados', PERMISSAO.consultar, async (req, res) => res.json(await filtros.catalogo(req)));
module.exports.opcoes = rota('carregar as empresas', PERMISSAO.consultar, async (req, res) => res.json(await consulta.opcoes(req)));
module.exports.read = rota('carregar o lote', PERMISSAO.consultar, async (req, res) => res.json(await consulta.ler(req, req.params.id)));
module.exports.lancamentos = rota('carregar os lançamentos do lote', PERMISSAO.consultar, async (req, res) => res.json(await consulta.lancamentos(req, req.params.id, req.query)));
module.exports.contas = rota('carregar o resumo por conta', PERMISSAO.consultar, async (req, res) => res.json(await consulta.contas(req, req.params.id)));

module.exports.previa = rota('montar a prévia', PERMISSAO.gerar, async (req, res) => res.json(await cordilheira.previa(req, req.body || {})));
module.exports.gerar = rota('gerar o arquivo', PERMISSAO.gerar, async (req, res) => {
	const { lotes } = await cordilheira.gerar(req, req.body || {});
	const qtd = lotes.reduce((s, l) => s + l.qtd_lancamentos, 0);
	const quais = lotes.length === 1 ? `Lote ${lotes[0].lote} gerado` : `${lotes.length} lotes gerados`;
	res.status(201).json({ lotes, message: `${quais}: ${lancamentos(qtd)}, ${reais(lotes.reduce((s, l) => s + Math.round(l.total * 100), 0) / 100)}.` });
});
module.exports.refazer = rota('gerar o arquivo de novo', PERMISSAO.gerar, async (req, res) => {
	const r = await cordilheira.refazer(req, req.params.id, req.body || {});
	res.json({ ...r, message: `Lote ${r.lote} gerado de novo: ${lancamentos(r.qtd_lancamentos)}, ${reais(r.total)}.` });
});
module.exports.encerrar = rota('encerrar o lote', PERMISSAO.encerrar, async (req, res) => {
	const r = await cordilheira.encerrar(req, req.params.id);
	res.json({ ...r, message: `Lote ${r.lote} encerrado.` });
});
module.exports.reabrir = rota('reabrir o lote', PERMISSAO.reabrir, async (req, res) => {
	const r = await cordilheira.reabrir(req, req.params.id);
	res.json({ ...r, message: `Lote ${r.lote} reaberto.` });
});
module.exports.delete = rota('excluir os lotes', PERMISSAO.excluir, async (req, res) => {
	const r = await cordilheira.excluir(req, req.params.id);
	res.json({ message: `${r.length === 1 ? `Lote ${r[0].lote} excluído` : `${r.length} lotes excluídos`}. Os lançamentos voltaram para a fila da exportação.` });
});

module.exports.arquivo = rota('baixar o arquivo', PERMISSAO.consultar, async (req, res) => {
	const a = await cordilheira.arquivo(req, req.params.id);
	anexo(res, 'application/octet-stream', a.nome);
	res.send(a.conteudo);
});
module.exports.arquivos = rota('baixar os arquivos', PERMISSAO.consultar, async (req, res) => {
	const codigos = await cordilheira.arquivos(req, req.query.lotes);
	anexo(res, 'application/zip', `cordilheira_lotes_${codigos[0]}_a_${codigos[codigos.length - 1]}.zip`);
	const zip = archiver('zip', { zlib: { level: 9 } });
	zip.on('error', (e) => { console.error('Cordilheira: erro ao montar o zip:', e); res.destroy(e); });
	zip.pipe(res);
	for (const codigo of codigos) {
		const a = await cordilheira.arquivo(req, codigo);
		zip.append(a.conteudo, { name: a.nome });
	}
	await zip.finalize();
});

module.exports.PERMISSAO = PERMISSAO;
