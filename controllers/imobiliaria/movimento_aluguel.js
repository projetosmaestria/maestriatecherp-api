const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const movimento = require('../../services/imobiliaria/movimento_aluguel');
const filtrosMovimento = require('./movimento_aluguel_filtros');

/*
 * Imobiliária > Relatórios gerenciais > Movimento de aluguel por período: só a parte HTTP (permissão, empresas liberadas, leitura
 * da requisição e resposta). Regras em services/imobiliaria/movimento_aluguel.js. Só consulta: nada é gravado.
 *
 * Permissão, como o desktop (menu Relatórios gerenciais): 457.01 (457 - Gerenciais, Acessar).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Relatórios > 457 - Gerenciais (IMOBILIARIA-TREEVIEW.TRV)
const PERMISSAO = { codigo: '457.01', funcao: 'Acessar (457.01)' };
const CAMINHO = `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Relatórios &gt; 457 - Gerenciais &gt; Marcar ${PERMISSAO.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

async function barrar(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para consultar o movimento de aluguel por período.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: PERMISSAO.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof movimento.ErroMovimento) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Movimento de aluguel: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

function consulta(contexto, executar) {
	return async function (req, res) {
		try {
			if (await barrar(req, res)) return;
			res.json(await executar(req, { filiais: await filiais.permitidas(req) }));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

const pad = (x) => String(x).padStart(2, '0');

/** GET /movimento_aluguel — linhas ordem × locação × imóvel × proprietário com os filtros do desktop, os totais e a página. */
module.exports.index = consulta('carregar o movimento de aluguel',
	async (req, acesso) => movimento.listar(req.query, { permitido: await filtrosMovimento.permitido(req), acesso }));

/** GET /movimento_aluguel/filtros — catálogo do filtro avançado. */
module.exports.filtros = async (req, res) => {
	if (await barrar(req, res)) return;
	return filtrosMovimento.catalogo(req, res);
};

/** GET /movimento_aluguel/opcoes — empresas liberadas e o período inicial (o mês atual). */
module.exports.opcoes = consulta('carregar as opções da tela', async (req) => {
	const hoje = new Date();
	const ano = hoje.getFullYear();
	const mes = hoje.getMonth() + 1;
	return {
		empresas: await filtrosMovimento.empresasLiberadas(req),
		filial_inicial: 0,
		data_inicio: `${ano}-${pad(mes)}-01`,
		data_fim: `${ano}-${pad(mes)}-${pad(new Date(ano, mes, 0).getDate())}`,
	};
});

/** GET /movimento_aluguel/relatorio — linhas com os lançamentos e os documentos gerados (PDF do desktop). */
module.exports.relatorio = consulta('montar o relatório do movimento de aluguel',
	async (req, acesso) => movimento.relatorio(req.query, { permitido: await filtrosMovimento.permitido(req), acesso }));

/** GET /movimento_aluguel/planilha_anual — os 12 meses por locação (planilha do desktop). */
module.exports.planilhaAnual = consulta('montar a planilha anual', (req, acesso) => movimento.planilhaAnual(req.query, { acesso }));

/** GET /movimento_aluguel/:chave/resumo (chave = ordem-locação-imóvel-proprietário) — lançamentos e títulos gerados (prévia). */
module.exports.resumo = consulta('carregar o movimento da ordem', (req, acesso) => movimento.resumo(req.params.id, acesso));

module.exports._interno = { PERMISSAO, CAMINHO };
