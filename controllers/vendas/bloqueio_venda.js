const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/bloqueio_venda');

/*
 * Venda e Faturamento > Cadastros > Parâmetros de bloqueio de vendas (TForm_ParametrosBloqueiaVenda do desktop): só a
 * parte HTTP (permissão, resposta e log). As regras ficam em services/vendas/bloqueio_venda.
 *
 *   GET /bloqueio_venda   parâmetros, campos por assunto e etapas (362.01)
 *   PUT /bloqueio_venda   grava (362.01: o desktop só confere a permissão ao abrir a tela, e gravar faz parte dela)
 */

const PERMISSAO = '362.01';
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 362 - Parâmetros de bloqueio de vendas';
const { GRUPOS, MOMENTOS } = servico.campos;
const LOG = {
	tabela: 'bloq_venda', entidade: 'Parâmetros de bloqueio de vendas',
	rotulos: { ...Object.fromEntries(GRUPOS.map((g) => [g.chave, g.rotulo])), momentos: 'Quando conferir' },
};

async function permitido(req, res, acao) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao} os parâmetros de bloqueio de vendas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Consultar (${PERMISSAO})</small>`, permissao: PERMISSAO });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message] });
	console.error(`Parâmetros de bloqueio de vendas: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const num = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
function valorLog(c, v) {
	if (c.tipo === 'sn') return v === 'S' ? 'sim' : 'não';
	if (!Number(v)) return 'não confere';
	if (c.tipo === 'dias') return `${v} dia(s)`;
	return c.tipo === 'moeda' ? `R$ ${num(v)}` : `${num(v, c.casas || 2)}%`;
}

/** Parâmetros como aparecem no log: uma linha por assunto e uma para as etapas. */
function paraLog(p) {
	if (!p) return null;
	const linhas = Object.fromEntries(GRUPOS.map((g) => [g.chave, g.campos.filter((c) => !p.indisponiveis.includes(c.chave))
		.map((c) => `${c.rotulo.replace(/ \((dias|R\$|%)\)$/, '')}: ${valorLog(c, p.campos[c.chave])}`).join('; ')]));
	linhas.momentos = MOMENTOS.map((m) => {
		const v = p.momentos[m.chave];
		return `${m.rotulo}: ${v.bloqueio === 'S' ? 'bloqueia' : v.mensagem === 'S' ? 'só mensagem' : 'não confere'}`;
	}).join('; ');
	return linhas;
}

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json({ ...await servico.ler(), grupos: GRUPOS, etapas: MOMENTOS.map(({ chave, rotulo }) => ({ chave, rotulo })), historico_id: helper.verificarCodificarPk(1) });
	} catch (erro) {
		responderErro(res, erro, 'carregar os parâmetros de bloqueio de vendas');
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const { antes, depois } = await servico.gravar(req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: 1, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: 'Parâmetros de bloqueio de vendas' });
		res.json({ message: 'Parâmetros de bloqueio de vendas gravados. Valem no MaestriaTech e no MaestriaTech desktop.' });
	} catch (erro) {
		responderErro(res, erro, 'gravar os parâmetros de bloqueio de vendas');
	}
};

module.exports.paraLog = paraLog;
