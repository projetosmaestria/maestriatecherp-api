const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const recebimentos = require('../../services/imobiliaria/recebimento_imovel');
const filtrosRecebimento = require('./recebimento_imovel_filtros');

/*
 * Imobiliária > Relatórios gerenciais > Recebimentos por imóvel: só a parte HTTP (permissão, empresas liberadas, leitura
 * da requisição e resposta). Regras em services/imobiliaria/recebimento_imovel.js. Só consulta: nada é gravado.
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
		message: `Você não tem permissão para consultar os recebimentos por imóvel.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: PERMISSAO.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof recebimentos.ErroRecebimento) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Recebimentos por imóvel: erro ao ${contexto}:`, erro);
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

/** GET /recebimento_imovel — títulos de aluguel com os filtros do desktop, os totais e a página. */
module.exports.index = consulta('carregar os recebimentos por imóvel',
	async (req, acesso) => recebimentos.listar(req.query, { permitido: await filtrosRecebimento.permitido(req), acesso }));

/** GET /recebimento_imovel/filtros — catálogo do filtro avançado. */
module.exports.filtros = async (req, res) => {
	if (await barrar(req, res)) return;
	return filtrosRecebimento.catalogo(req, res);
};

/** GET /recebimento_imovel/opcoes — empresas liberadas e o período inicial (o mês atual, como o desktop). */
module.exports.opcoes = consulta('carregar as opções da tela', async (req) => {
	const hoje = new Date();
	const ano = hoje.getFullYear();
	const mes = hoje.getMonth() + 1;
	return {
		empresas: await filtrosRecebimento.empresasLiberadas(req),
		filial_inicial: 0,
		data_inicio: `${ano}-${pad(mes)}-01`,
		data_fim: `${ano}-${pad(mes)}-${pad(new Date(ano, mes, 0).getDate())}`,
		tipo_data: 'vencimento',
		ordem_data: 'vencimento',
	};
});

/** GET /recebimento_imovel/:codigo/resumo — o título com as ligações ao movimento e os repasses (prévia). */
module.exports.resumo = consulta('carregar o título', (req, acesso) => recebimentos.resumo(helper.verificarDecodificarPk(req.params.id), acesso));

module.exports._interno = { PERMISSAO, CAMINHO };
