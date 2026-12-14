const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/publicidade');

/*
 * Contábil > Planejamento e realização em publicidade: só a parte HTTP (permissão, resposta e auditoria). O cálculo
 * fica em services/contabil/publicidade.js. Consultar e exportar: 169.02 (169 - Previsão e Realização de receitas e
 * despesas > Relatórios), a que o menu do desktop confere. Gravar as contas e o saldo acumulado anterior: 169.01
 * (Lançamentos), decisão de 12/12/2026 (o desktop gravava ao gerar o Excel, com a 169.02).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 169 - Previsão e Realização de receitas e despesas';
const PERMISSOES = {
	consultar: { codigo: '169.02', caminho: `${CAMINHO} &gt; Marcar Relatórios (169.02)`, acao: 'emitir o planejamento e realização em publicidade' },
	gravar: { codigo: '169.01', caminho: `${CAMINHO} &gt; Marcar Lançamentos (169.01)`, acao: 'alterar as contas e o saldo anterior do planejamento e realização em publicidade' },
};

const LOG_CONTAS = {
	tabela: 'contabil_publicidade',
	entidade: 'Contas da publicidade',
	rotulos: { receitas: 'Receitas', recuperacao: 'Recuperação de despesa', despesas: 'Despesas' },
};
// O saldo fica em contabil_competencia (12 do ano anterior), mas o log vai para o histórico da publicidade da empresa
const LOG_SALDO = {
	tabela: 'contabil_publicidade',
	entidade: 'Saldo acumulado anterior da publicidade',
	rotulos: { saldo: 'Saldo acumulado anterior' },
};

async function barrarSemPermissao(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return false;
	res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`,
		permissao: p.codigo,
	});
	return true;
}

const rota = (permissao, contexto, acao) => async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, permissao)) return;
		res.json(await acao(req));
	} catch (erro) {
		if (erro instanceof servico.ErroLote) {
			return res.status(erro.tipo === 'nao_encontrado' ? 404 : 422).json({ message: erro.message, ...(erro.detalhes || {}) });
		}
		console.error(`Publicidade: erro ao ${contexto}:`, erro);
		return res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};

const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** GET /contabil_publicidade */
module.exports.index = rota(PERMISSOES.consultar, 'montar o planejamento e realização em publicidade', (req) => servico.consultar(req, req.query));

/** GET /contabil_publicidade/opcoes */
module.exports.opcoes = rota(PERMISSOES.consultar, 'carregar as opções do planejamento e realização em publicidade', (req) => servico.opcoes(req));

/** GET /contabil_publicidade/contas?filial= */
module.exports.contas = rota(PERMISSOES.consultar, 'carregar as contas da publicidade', (req) => servico.contasDaEmpresa(req, req.query));

/** PUT /contabil_publicidade/contas */
module.exports.gravarContas = rota(PERMISSOES.gravar, 'gravar as contas da publicidade', async (req) => {
	const r = await servico.gravarContas(req, req.body || {});
	await auditoria.registrar(req, {
		...LOG_CONTAS, registroId: r.empresa.filial, acao: 'A', antes: r.antes, depois: r.depois,
		descricao: `empresa ${r.empresa.filial} - ${r.empresa.nome}`.slice(0, 80),
	});
	return { message: `Contas da publicidade gravadas (${r.quantidade}).`, quantidade: r.quantidade };
});

/** PUT /contabil_publicidade/saldo_anterior */
module.exports.gravarSaldoAnterior = rota(PERMISSOES.gravar, 'gravar o saldo acumulado anterior', async (req) => {
	const r = await servico.gravarSaldoAnterior(req, req.body || {});
	await auditoria.registrar(req, {
		...LOG_SALDO, registroId: r.empresa.filial, acao: 'A', antes: { saldo: moeda(r.antes) }, depois: { saldo: moeda(r.depois) },
		descricao: `empresa ${r.empresa.filial}, saldo até 12/${r.exercicio - 1}`,
	});
	return { message: 'Saldo acumulado anterior gravado.', valor: r.depois };
});
