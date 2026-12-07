const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const b = require('../../services/financeiro/baixa/banco');
const antecipacao = require('../../services/financeiro/antecipacao_cartao');

/*
 * Financeiro > Cartões recebidos > Antecipação (CadAntecipaCartao.pas / AntecipaCartoes.pas). Só a parte HTTP
 * (permissões, contas liberadas, respostas, auditoria e logs do desktop); as regras ficam em
 * services/financeiro/antecipacao_cartao/.
 *
 *   GET    /antecipacao_cartao/opcoes            contas com cartão, empresas, hoje e permissões da tela (157.01)
 *   GET    /antecipacao_cartao/recebiveis        recebíveis disponíveis da conta/cartão (157.02 ou 157.04)
 *   GET    /antecipacao_cartao/                  listagem com totais (157.01; limit=-1 exporta com a 157.07)
 *   GET    /antecipacao_cartao/:codigo           uma antecipação com os recebíveis (157.01)
 *   POST   /antecipacao_cartao/                  inclui (157.02)
 *   PUT    /antecipacao_cartao/:codigo           altera, só em aberto (157.04)
 *   POST   /antecipacao_cartao/:codigo/efetuar   efetua (157.03)
 *   POST   /antecipacao_cartao/:codigo/estornar  estorna (157.05)
 *   DELETE /antecipacao_cartao/:codigo           exclui, só em aberto (157.06)
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de cartões &gt; 157 - Antecipação de cartões';
const PERMISSOES = {
	consultar: { codigo: '157.01', funcao: 'Consultar', acao: 'consultar as antecipações de cartões' },
	novo: { codigo: '157.02', funcao: 'Novo', acao: 'incluir antecipações de cartões' },
	efetuar: { codigo: '157.03', funcao: 'Efetuar', acao: 'efetuar antecipações de cartões' },
	alterar: { codigo: '157.04', funcao: 'Alterar', acao: 'alterar antecipações de cartões' },
	estornar: { codigo: '157.05', funcao: 'Estornar', acao: 'estornar antecipações de cartões' },
	excluir: { codigo: '157.06', funcao: 'Excluir', acao: 'excluir antecipações de cartões' },
	relatorios: { codigo: '157.07', funcao: 'Relatórios', acao: 'exportar as antecipações de cartões' },
};

const LOG = {
	tabela: 'antec_cartao', entidade: 'Antecipação de cartões',
	rotulos: {
		situacao: 'Situação', conta: 'Conta', cartao: 'Cartão', antecipacao: 'Data da antecipação', efetivacao: 'Data da efetivação', recebiveis: 'Recebíveis',
		bruto: 'Valor bruto', recebido: 'Valor recebido', total_juros: 'Tarifa/juros totais', desmembrar: 'Juros desmembrados', centro: 'Centro de custo', historico: 'Histórico',
	},
};

const recusa = (p) => ({
	message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.funcao} (${p.codigo})</small>`,
	permissao: p.codigo,
});

const tem = (req, chave) => helper.verificarPermissao(PERMISSOES[chave].codigo, req.userId);

/** Confere uma das permissões (a primeira da lista é a da mensagem); 403 com o caminho quando nenhuma. */
async function barrar(req, res, chaves) {
	for (const k of chaves) if (await tem(req, k)) return false;
	res.status(403).json(recusa(PERMISSOES[chaves[0]]));
	return true;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof antecipacao.ErroAntecipacao) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	console.error(`Antecipação de cartões: erro ao ${contexto}:`, erro);
	return res.status(statusDoErro(erro)).json({ message: `Erro ao ${contexto}.` });
}

/** Rota protegida: confere as permissões (qualquer uma das chaves) e padroniza o erro. */
const rota = (chaves, contexto, fn) => async (req, res) => {
	try {
		if (await barrar(req, res, chaves)) return;
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** Contas (apelido "ct") e empresas (apelido "E") que o usuário vê. */
const acessoDe = async (req) => ({ contas: await contasAcesso.condicaoCompleta(req, 'ct'), empresas: await filiais.condicao(req, 'E.FILIAL') });
const codigoDe = (v) => Number(helper.verificarDecodificarPk(String(v ?? ''))) || 0;

async function gravarLogs(req, logs) {
	for (const [acao, texto] of logs || []) await auditoria.logDesktop(req, acao, texto);
}

const paraLog = (a) => (a ? {
	situacao: a.situacao_texto, conta: `${a.conta} - ${a.conta_nome}`, cartao: a.cartao_nome, antecipacao: b.dataBr(a.antecipacao), efetivacao: b.dataBr(a.efetivacao),
	recebiveis: (a.recebiveis || []).map((r) => r.codigo).join(', '), bruto: b.moeda(a.bruto), recebido: b.moeda(a.recebido), total_juros: b.moeda(a.total_juros),
	desmembrar: a.desmembrar ? 'Sim' : 'Não', centro: a.centro ? `${a.centro} - ${a.centro_nome}` : '', historico: a.historico,
} : null);

/** Permissões das ações da tela, para mostrar só os botões liberados. */
async function permissoesDaTela(req) {
	const chaves = Object.keys(PERMISSOES);
	const valores = await Promise.all(chaves.map((k) => tem(req, k)));
	return Object.fromEntries(chaves.map((k, i) => [k, !!valores[i]]));
}

module.exports.opcoes = rota(['consultar'], 'carregar a tela de antecipação de cartões', async (req, res) => {
	const [opcoes, permissoes] = await Promise.all([antecipacao.opcoes(await acessoDe(req)), permissoesDaTela(req)]);
	res.json({ ...opcoes, permissoes });
});

module.exports.listar = rota(['consultar'], 'listar as antecipações de cartões', async (req, res) => {
	if (Number(req.query.limit) === -1 && await barrar(req, res, ['relatorios'])) return;
	res.json(await antecipacao.listar(req.query, await acessoDe(req)));
});

module.exports.recebiveis = rota(['novo', 'alterar'], 'buscar os recebíveis de cartão', async (req, res) => {
	const acesso = await acessoDe(req);
	const conta = codigoDe(req.query.conta);
	const [visivel] = await b.consultar(`SELECT ct.CODIGO FROM ${b.FIN()}.ct_mvto ct WHERE ct.CODIGO = :conta ${acesso.contas || ''}`, { conta });
	if (!visivel) return res.status(404).json({ message: 'Conta movimento não encontrada ou não liberada para você.' });
	res.json(await antecipacao.recebiveis({ ...req.query, conta, antecipacao: codigoDe(req.query.antecipacao) }));
});

module.exports.ler = rota(['consultar'], 'carregar a antecipação de cartões', async (req, res) => {
	const a = await antecipacao.ler(codigoDe(req.params.codigo), await acessoDe(req));
	if (!a) return res.status(404).json({ message: 'Antecipação não encontrada ou de conta não liberada para você.' });
	res.json(a);
});

module.exports.incluir = rota(['novo'], 'gravar a antecipação de cartões', async (req, res) => {
	const r = await antecipacao.salvar(req.body || {}, await acessoDe(req));
	await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'I', antes: null, depois: paraLog(r.depois), descricao: `antecipação de cartões ${r.codigo}` });
	await gravarLogs(req, r.logs);
	res.status(201).json({ message: `Antecipação ${r.codigo} gravada com sucesso!`, codigo: r.codigo, antecipacao: r.depois });
});

module.exports.alterar = rota(['alterar'], 'alterar a antecipação de cartões', async (req, res) => {
	const r = await antecipacao.salvar(req.body || {}, await acessoDe(req), codigoDe(req.params.codigo));
	await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'A', antes: paraLog(r.antes), depois: paraLog(r.depois), descricao: `antecipação de cartões ${r.codigo}` });
	await gravarLogs(req, r.logs);
	res.json({ message: `Antecipação ${r.codigo} alterada com sucesso!`, codigo: r.codigo, antecipacao: r.depois });
});

module.exports.efetuar = rota(['efetuar'], 'efetuar a antecipação de cartões', async (req, res) => {
	const r = await antecipacao.efetuar(codigoDe(req.params.codigo), await acessoDe(req));
	await auditoria.registrar(req, { ...LOG, registroId: r.depois.codigo, acao: 'A', antes: paraLog(r.antes), depois: paraLog(r.depois), descricao: `efetivação da antecipação de cartões ${r.depois.codigo}` });
	await gravarLogs(req, r.logs);
	res.json({ message: `Antecipação ${r.depois.codigo} efetuada com sucesso!`, antecipacao: r.depois });
});

module.exports.estornar = rota(['estornar'], 'estornar a antecipação de cartões', async (req, res) => {
	const r = await antecipacao.estornar(codigoDe(req.params.codigo), await acessoDe(req));
	await auditoria.registrar(req, { ...LOG, registroId: r.depois.codigo, acao: 'A', antes: paraLog(r.antes), depois: paraLog(r.depois), descricao: `estorno da antecipação de cartões ${r.depois.codigo}` });
	await gravarLogs(req, r.logs);
	res.json({ message: `Antecipação ${r.depois.codigo} estornada com sucesso!`, antecipacao: r.depois });
});

module.exports.excluir = rota(['excluir'], 'excluir a antecipação de cartões', async (req, res) => {
	const r = await antecipacao.excluir(codigoDe(req.params.codigo), await acessoDe(req));
	await auditoria.registrar(req, { ...LOG, registroId: r.antes.codigo, acao: 'E', antes: paraLog(r.antes), depois: null, descricao: `antecipação de cartões ${r.antes.codigo}` });
	await gravarLogs(req, r.logs);
	res.json({ message: `Antecipação ${r.antes.codigo} excluída com sucesso!` });
});

module.exports._interno = { PERMISSOES, paraLog };
