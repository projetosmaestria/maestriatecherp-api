const helper = require('../../utils/helper.util');
const notaSaida = require('../../services/vendas/nota_saida');
const composicao = require('../../services/vendas/nota_saida/composicao');
const EstoqueMovimento = require('../../services/estoque/movimento');
const { ErroTetoGastos } = require('../../services/financeiro/teto_gastos');
const b = require('../../services/financeiro/baixa/banco');

/*
 * Nota de saída manual (etapa 2 do faturamento de saída, 05/12/2026; docs/faturamento_saida/02_nota_saida_manual.md):
 *   POST /faturamentos/saida/previa   número, impostos, totais, parcelas, crédito e a lista de problemas, sem gravar
 *   POST /faturamentos/saida          grava a nota numa transação (services/vendas/nota_saida)
 *   GET  /faturamentos/saida/opcoes   empresas, transações de saída com as séries e moedas (apoio da tela, etapa 2b)
 *   GET  /faturamentos/saida/devolucao/:nota  itens da nota de origem com o saldo que ainda pode ser devolvido
 *   GET  /faturamentos/saida/composicao/:produto  componentes que a nota grava para o item (só consulta)
 * Todas exigem 031.01 (Saídas > Acessar). As demais permissões (031.02/.03/.06/.07/.08/.11/.13/.14/.15/.19/.21/.22,
 * 033.19, 115.21, 115.22) são conferidas pelo serviço quando o corpo usa o recurso: 403 com o caminho da permissão.
 */

const PREFIXO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ';
const CAMINHOS = {
	'031': `${PREFIXO}Aba Venda e Faturamento &gt; Faturamento &gt; 031 - Saídas`,
	'033': `${PREFIXO}Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos`,
	115: `${PREFIXO}Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral`,
};
const caminhoDa = (codigo) => CAMINHOS[String(codigo || '').split('.')[0]] || '';

function semPermissao(res, acao, permissao) {
	return res.status(403).json({
		message: `Sem permissão para ${acao}.`,
		permissao: { ...permissao, caminho: caminhoDa(permissao.codigo) },
		caminho: caminhoDa(permissao.codigo),
	});
}

async function podeAcessar(req, res, acao) {
	if (await helper.verificarPermissao(notaSaida.PERMISSOES.acessar.codigo, req.userId)) return true;
	semPermissao(res, acao, notaSaida.PERMISSOES.acessar);
	return false;
}

/** Erros conhecidos → resposta; devolve true quando respondeu. */
function responderErro(res, erro) {
	if (erro instanceof notaSaida.ErroNotaSaida) {
		const corpo = { message: erro.message, erros: erro.erros, ...erro.extra };
		if (erro.extra && erro.extra.permissao) {
			corpo.permissao = { ...erro.extra.permissao, caminho: caminhoDa(erro.extra.permissao.codigo) };
			corpo.caminho = corpo.permissao.caminho;
		}
		res.status(erro.status).json(corpo);
		return true;
	}
	if (erro instanceof ErroTetoGastos) {
		res.status(403).json({ message: erro.mensagem, erros: erro.bloqueios, permissao: { ...notaSaida.PERMISSOES.teto, caminho: CAMINHOS[115] } });
		return true;
	}
	if (erro instanceof b.ErroBaixa) {
		const erros = Array.isArray(erro.detalhes) ? erro.detalhes : (erro.detalhes && erro.detalhes.erros) || [erro.message];
		res.status(erro.status || 422).json({ message: `${erro.message} Nada foi gravado.`, erros });
		return true;
	}
	return !!(EstoqueMovimento.responderErro && EstoqueMovimento.responderErro(res, erro));
}

module.exports.previa = async function (req, res) {
	try {
		if (!(await podeAcessar(req, res, 'emitir notas de saída'))) return;
		res.json(await notaSaida.previa(req.body || {}, { req }));
	} catch (erro) {
		if (responderErro(res, erro)) return;
		console.error('Prévia da nota de saída:', erro);
		res.status(500).json({ message: 'Não foi possível calcular a prévia da nota agora.' });
	}
};

module.exports.gravar = async function (req, res) {
	try {
		if (!(await podeAcessar(req, res, 'emitir notas de saída'))) return;
		const r = await notaSaida.gravar(req.body || {}, { req });
		res.status(201).json({ message: `Nota ${r.serie.nome}-${r.numero} gravada.`, ...r });
	} catch (erro) {
		if (responderErro(res, erro)) return;
		console.error('Nota de saída:', erro);
		res.status(500).json({ message: 'Não foi possível gravar a nota. Nada foi gravado.' });
	}
};

module.exports.opcoes = async function (req, res) {
	try {
		if (!(await podeAcessar(req, res, 'emitir notas de saída'))) return;
		res.json(await notaSaida.opcoes({ filial: Number(req.query.filial) || 0 }, { req }));
	} catch (erro) {
		if (responderErro(res, erro)) return;
		console.error('Opções da nota de saída:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as transações e séries agora.' });
	}
};

module.exports.devolucao = async function (req, res) {
	try {
		if (!(await podeAcessar(req, res, 'emitir notas de saída'))) return;
		res.json(await notaSaida.itensDevolucao(Number(req.params.nota) || 0, { req }));
	} catch (erro) {
		if (responderErro(res, erro)) return;
		console.error('Itens da devolução:', erro);
		res.status(500).json({ message: 'Não foi possível carregar os itens da nota de origem agora.' });
	}
};

/** Composição que a nota vai gravar para o produto (só consulta). */
module.exports.composicao = async function (req, res) {
	try {
		if (!(await podeAcessar(req, res, 'emitir notas de saída'))) return;
		const quantidade = Number(String(req.query.quantidade || '1').replace(',', '.'));
		if (!(quantidade > 0)) return res.status(422).json({ message: 'Informe a quantidade do item.' });
		res.json({ componentes: await composicao.doProduto(Number(req.params.produto), { quantidade, unidade: req.query.unidade }) });
	} catch (erro) {
		if (responderErro(res, erro)) return;
		console.error('Composição do item da nota:', erro);
		res.status(500).json({ message: 'Não foi possível consultar a composição do produto agora.' });
	}
};

module.exports.interno = { CAMINHOS, caminhoDa, responderErro };
