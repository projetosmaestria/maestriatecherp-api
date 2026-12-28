const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/tagliari_planilha');

/*
 * Tagliari > Planilhas de emplacamento: só a parte HTTP (permissão, resposta e log). As regras ficam em
 * services/geral/tagliari_planilha. Permissão 1075, conferida também na consulta: a listagem tem dados pessoais dos proprietários.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 1075 - Planilhas de emplacamento';
const FUNCOES = {
	'01': ['consultar as planilhas de emplacamento', 'Consultar'], '02': ['importar planilhas de emplacamento', 'Importar'],
	'03': ['alterar o acompanhamento dos emplacamentos', 'Alterar'],
};
const LOG = {
	tabela: 'tagliari_planilha', entidade: 'Emplacamento',
	rotulos: { situacao: 'Situação', motivo: 'Motivo da venda perdida', subregiao: 'Sub-região', observacoes: 'Observações', arquivo: 'Arquivo', quantidade: 'Emplacamentos incluídos', meses: 'Meses' },
};
const SEM_TABELA = 'Este banco ainda não tem a tabela das planilhas de emplacamento. Aplique a atualização do MaestriaTech e abra a tela de novo.';

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message] });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (/tagliari_planilha/.test(String(erro && erro.message)) && /doesn't exist/.test(String(erro && erro.message))) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Planilhas de emplacamento: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/** Envolve o método com a permissão e o tratamento de erro. */
const com = (funcao, contexto, rotina) => async (req, res) => {
	try {
		if (!(await helper.verificarPermissao(`1075.${funcao}`, req.userId))) {
			const [acao, nome] = FUNCOES[funcao];
			return res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${nome}</small>` });
		}
		return await rotina(req, res);
	} catch (erro) {
		return responderErro(res, erro, contexto);
	}
};
const usuarioDe = (req) => ({ id: req.userId, total: req.restrito === true || helper.ehSupervisor(req.supervisor) });
const paraLog = (r) => ({ situacao: r.situacao_nome, motivo: r.motivo, subregiao: r.subregiao_nome, observacoes: r.observacoes });

module.exports.index = com('01', 'carregar os emplacamentos', async (req, res) => {
	const catalogo = servico.catalogo.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	res.json(await servico.listar(req.query, usuarioDe(req), { extras: pedidas.filter((c) => catalogo[c].sql) }));
});

module.exports.filtros = com('01', 'carregar os filtros avançados', async (req, res) => {
	const campos = servico.catalogo.campos();
	res.json({ campos: catalogoPublico(campos).map((c) => (campos[c.campo].opcoes ? { ...c, opcoes: campos[c.campo].opcoes } : c)), atalhos: servico.catalogo.ATALHOS });
});

module.exports.opcoes = com('01', 'carregar as listas', async (req, res) => res.json(await servico.opcoes(usuarioDe(req))));

module.exports.read = com('01', 'carregar o emplacamento', async (req, res) => {
	const r = await servico.ler(req.params.id, usuarioDe(req));
	if (!r) return res.status(404).json({ message: 'Emplacamento não encontrado.' });
	return res.json(r);
});

async function alterar(req, res, chassis) {
	const alterados = await servico.alterar(chassis, req.body || {}, usuarioDe(req));
	for (const { antes, depois } of alterados) {
		await auditoria.registrar(req, { ...LOG, registroId: depois.chassi, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.chassi} - ${depois.produto}` });
	}
	res.json({ alterados: alterados.length, message: alterados.length ? `${alterados.length} emplacamento(s) alterado(s).` : 'Nada mudou.' });
}
module.exports.update = com('03', 'alterar o emplacamento', (req, res) => alterar(req, res, [req.params.id]));
module.exports.updateLote = com('03', 'alterar os emplacamentos', (req, res) => alterar(req, res, (req.body || {}).chassis));

module.exports.conferir = com('02', 'conferir a planilha', async (req, res) => res.json(servico.paraTela(await servico.conferir(req.body || {}))));

module.exports.importar = com('02', 'importar a planilha', async (req, res) => {
	const r = await servico.importar(req.body || {});
	const arquivo = String((req.body || {}).arquivo || 'planilha').slice(0, 150);
	// Um registro por importação (a planilha pode ter milhares de linhas): o registro é o último mês importado
	await auditoria.registrar(req, {
		...LOG, tabela: 'tagliari_planilha_importacao', entidade: 'Planilha de emplacamento', registroId: r.meses[r.meses.length - 1], acao: 'I',
		depois: { arquivo, quantidade: r.gravados, meses: r.meses.map((m) => m.split('-').reverse().join('/')).join(', ') }, descricao: arquivo,
	});
	res.status(201).json({ gravados: r.gravados, totais: r.totais, message: `${r.gravados.toLocaleString('pt-BR')} emplacamento(s) importado(s).` });
});
