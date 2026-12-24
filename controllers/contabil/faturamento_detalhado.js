const helper = require('../../utils/helper.util');
const faturamento = require('../../services/contabil/faturamento_detalhado');

/*
 * Contábil e Escrita > Escrita fiscal > Apurações > Faturamento detalhado: só a parte HTTP. Permissão 021.01 (o item já
 * existia na árvore do desktop, que não a conferia). Só notas de empresas liberadas (404 na leitura das demais).
 */

const PERMISSAO = '021.01';
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Relatórios &gt; 021 - Relatório Detalhado de Faturamentos &gt; Marcar Acessar (021.01)';

const rota = (contexto, executar) => async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
			return void res.status(403).json({ message: `Você não tem permissão para emitir o faturamento detalhado.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`, permissao: PERMISSAO });
		}
		res.json(await executar(req));
	} catch (erro) {
		if (erro instanceof faturamento.ErroFaturamento) return void res.status(erro.tipo === 'nao_encontrado' ? 404 : 422).json({ message: erro.message });
		console.error(`Faturamento detalhado: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

module.exports.index = rota('carregar as notas', (req) => faturamento.listar(req, req.query));
module.exports.filtros = rota('carregar os filtros avançados', (req) => faturamento.catalogo(req));
module.exports.opcoes = rota('carregar as opções dos filtros', (req) => faturamento.opcoes(req));
module.exports.read = rota('carregar a nota', (req) => faturamento.ler(req, req.params.id));
