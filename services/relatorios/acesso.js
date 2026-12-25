const helper = require('../../utils/helper.util');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const fontes = require('./fontes');
const { ErroRelatorio } = require('./definicao');

/*
 * Acesso ao gerador de relatórios: permissão 1071 e, em cada assunto, a permissão e a visibilidade da tela de origem.
 * Usado pelas rotas e pelo envio agendado, que roda com o acesso de cada destinatário (agendamento/envio.js).
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Venda e Faturamento, Contábil e Escrita ou Financeiro &gt; Supervisor &gt; 1071 - Meus relatórios';
const PERMISSOES = {
	consultar: ['1071.01', 'Consultar'], novo: ['1071.02', 'Novo'], alterar: ['1071.03', 'Alterar'], excluir: ['1071.04', 'Excluir'],
	exportar: ['1071.05', 'Exportar'], compartilhar: ['1071.06', 'Compartilhar com todos'], agendar: ['1071.07', 'Agendar envio'],
};

const usuarioDe = (req) => Number(req.userId) || 0;
const supervisor = (req) => !!req.restrito || helper.ehSupervisor(req.supervisor);
const pode = (req, acao) => helper.verificarPermissao(PERMISSOES[acao][0], req.userId);

class Negado extends Error {
	constructor(message, permissao = null) { super(message); this.permissao = permissao; }
}

async function exigir(req, acao, oque) {
	if (await pode(req, acao)) return;
	const [codigo, nome] = PERMISSOES[acao];
	throw new Negado(`Você não tem permissão para ${oque}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${nome} (${codigo})</small>`, codigo);
}

/** Rota com as respostas de erro comuns: 403, 404, 422 (com a lista) e 500. */
const rota = (oque, trabalho) => async (req, res) => {
	try {
		await exigir(req, 'consultar', 'abrir os relatórios');
		await trabalho(req, res);
	} catch (erro) {
		if (res.headersSent || res.destroyed) return;
		if (erro instanceof Negado) res.status(403).json({ message: erro.message, permissao: erro.permissao });
		else if (erro instanceof ErroRelatorio) res.status(erro.status).json({ message: erro.message, erros: erro.erros });
		else if (erro instanceof ErroFiltro) res.status(422).json({ message: erro.message, erros: [erro.message] });
		else {
			console.error(`Meus relatórios: erro ao ${oque}:`, erro);
			res.status(500).json({ message: `Erro ao ${oque}.` });
		}
	}
};

/** Permissão para cada campo da fonte: os que têm código próprio (ex.: custos) só com ele. */
async function permitidoNaFonte(req, fonte, acesso) {
	const codigos = [...new Set([...Object.values(fonte.campos()), ...Object.values(fonte.filtros())].map((c) => c.permissao).filter(Boolean))];
	const liberados = new Set();
	for (const codigo of codigos) if (await helper.verificarPermissao(codigo, req.userId)) liberados.add(codigo);
	return (chave, campo) => (!campo.permissao || liberados.has(campo.permissao)) && (!acesso.permitido || acesso.permitido(chave, campo));
}

/** Fonte com o acesso do colaborador conferido (403 com o caminho da permissão da tela de origem). */
async function abrirFonte(req, chave) {
	const fonte = fontes.obter(chave);
	if (!fonte) throw new ErroRelatorio('Assunto do relatório desconhecido.');
	const acesso = await fonte.acesso(req);
	if (acesso.negado) throw new Negado(acesso.negado, acesso.permissao);
	return { fonte, acesso, permitido: await permitidoNaFonte(req, fonte, acesso) };
}

module.exports = { PERMISSOES, Negado, usuarioDe, supervisor, pode, exigir, rota, permitidoNaFonte, abrirFonte };
