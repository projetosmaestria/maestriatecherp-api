const permissao = require('../../utils/permissao_configuracoes');
const auditoria = require('../../utils/auditoria');
const listagem = require('../../utils/listagem_sql');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { respondeuFiltroInvalido } = require('../../utils/listagem_cadastro');
const servico = require('../../services/parametro/ibpt');
const filtros = require('./ibpt_filtros');

/*
 * Parâmetros e Configurações > Tabela IBPT (1072.01 Consultar, 1072.02 Importar, 1072.03 Relatórios, conferida no front):
 *   GET  /ibpt               texto, tipo, avancado, colunas, ordem, offset, limit, somente_total
 *   GET  /ibpt/filtros       catálogo do filtro avançado
 *   GET  /ibpt/situacao      quantidades, UF, versão e vigência da tabela que está valendo
 *   GET  /ibpt/importacoes   as últimas importações
 *   POST /ibpt/conferir      { nome, conteudo (base64), uf?, vigencia_inicio?, vigencia_fim? }: prévia, sem gravar
 *   POST /ibpt/importar      o mesmo corpo + confirmar_reducao: troca a tabela inteira
 */

const ROTULOS = {
	uf: 'UF', versao: 'Versão', vigencia_inicio: 'Início da vigência', vigencia_fim: 'Fim da vigência', arquivo: 'Arquivo',
	ncm: 'Itens de NCM', nbs: 'Itens de NBS', servicos: 'Itens de serviço',
};
const semTabela = (erro) => (erro && (erro.original || erro).errno) === 1146;

const rota = (contexto, exigida, executar) => async function (req, res) {
	try {
		if (!(await permissao.exigir(req, res, permissao[exigida]))) return;
		await executar(req, res);
	} catch (erro) {
		if (respondeuFiltroInvalido(erro, res)) return;
		if (erro instanceof servico.ErroArquivo) return void res.status(422).json({ message: erro.message, linhas: erro.erros });
		if (erro instanceof servico.ErroIbpt) return void res.status(erro.status).json({ message: erro.message, ...erro.dados });
		if (semTabela(erro)) return void res.status(409).json({ message: 'O banco desta empresa ainda não tem a Tabela IBPT. Atualize o MaestriaTech desktop ou avise o suporte.' });
		console.error(`Tabela IBPT: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
	}
};

module.exports.index = rota('carregar a tabela', 'IBPT_CONSULTAR', async (req, res) => {
	const pagina = listagem.preparar(req.query, {
		campos: filtros.campos(), colunas: filtros.colunas(), permitido: await filtros.permitido(req),
		ordenacoes: servico.ORDENACOES, padrao: `i.TABELA, ${servico.CODIGO}, i.EX`, desempate: 'i.TABELA, i.EX, i.ID',
	});
	res.json(await servico.listar(req.query, pagina));
});

module.exports.filtros = rota('carregar os filtros', 'IBPT_CONSULTAR', async (req, res) => {
	const campos = catalogoPublico(filtros.campos(), await filtros.permitido(req)).map((c) => (c.campo === 'tipo' ? { ...c, opcoes: filtros.opcoesTipo() } : c));
	res.json({ campos, atalhos: filtros.ATALHOS });
});

module.exports.situacao = rota('consultar a situação da tabela', 'IBPT_CONSULTAR', async (req, res) => res.json(await servico.situacao()));
module.exports.importacoes = rota('listar as importações', 'IBPT_CONSULTAR', async (req, res) => res.json({ data: await servico.importacoes() }));
module.exports.conferir = rota('conferir o arquivo', 'IBPT_IMPORTAR', async (req, res) => res.json(await servico.conferir(req.body || {})));

module.exports.importar = rota('importar a tabela', 'IBPT_IMPORTAR', async (req, res) => {
	const r = await servico.importar(req.body || {}, req.userId);
	await auditoria.registrar(req, { tabela: 'ibpt', entidade: 'Tabela IBPT', registroId: 1, acao: 'A', antes: r.antes, depois: r.depois, rotulos: ROTULOS });
	res.json({ id: r.id, total: r.total, message: `Tabela IBPT importada: ${r.total.toLocaleString('pt-BR')} itens.` });
});
