const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const rt = require('../../services/financeiro/relatorio_titulos');
const servico = require('../../services/financeiro/transferir_plano');
const regras = require('../../services/financeiro/transferir_plano/regras');
const receber = require('./contas_receber');
const pagar = require('./contas_pagar');
const relatorioPagamentos = require('./relatorio_pagamentos');

/*
 * Financeiro > Movimento de contas > Transferir plano financeiro ("Transferência de movimentação de conta" do desktop):
 * leva recebimentos, pagamentos e lançamentos de conta de um plano financeiro para outro.
 *
 *   GET  /transferir_plano/opcoes   empresas liberadas, limite e período padrão
 *   POST /transferir_plano/previa   o que muda, o que fica e por quê (não grava)
 *   POST /transferir_plano          grava tudo ou nada; 409 se algo mudou desde a prévia
 *
 * Permissão 125.01, a do menu do desktop. Recebimentos e pagamentos seguem a visibilidade das listagens (102.01 e
 * 115.01) e, nos títulos de nota fiscal, a permissão de alterar o plano (141.04 e 143.04).
 */

const RAIZ = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro';
const PERMISSAO = {
	codigo: '125.01',
	mensagem: `Você não tem permissão para transferir o plano financeiro.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${RAIZ} &gt; Movimentação &gt; Movimento de contas &gt; 125 - Transferências &gt; Marcar Acessar (125.01)</small>`,
};
const FALTAS = {
	'102.01': `Os recebimentos ficam de fora: falta a permissão de consultar o contas a receber.<br><small>${RAIZ} &gt; Recebimentos &gt; 102 - Geral &gt; Marcar Consultar (102.01)</small>`,
	'115.01': `Os pagamentos ficam de fora: falta a permissão de consultar o contas a pagar.<br><small>${RAIZ} &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Consultar (115.01)</small>`,
	'141.04': `Os recebimentos de nota fiscal ficam de fora: falta a permissão de alterar o plano deles.<br><small>${RAIZ} &gt; Recebimentos &gt; 141 - Provenientes de faturamento &gt; Marcar Alterar Plano de contas (141.04)</small>`,
	'143.04': `Os pagamentos de nota fiscal ficam de fora: falta a permissão de alterar o plano deles.<br><small>${RAIZ} &gt; Pagamentos &gt; Lançamentos/baixas &gt; 143 - Provenientes de faturamento &gt; Marcar Alterar Plano de contas (143.04)</small>`,
};
const LOG = {
	R: { tabela: 'ct_receb', entidade: 'Conta a receber', campo: 'plano_financeiro' },
	P: { tabela: 'ct_pagar', entidade: 'Conta a pagar', campo: 'centro_custo' },
	L: { tabela: 'mv_conta', entidade: 'Lançamento de conta', campo: 'plano' },
};

const pode = async (req, codigo) => helper.ehSupervisor(req.supervisor) || !!req.restrito || !!(await helper.verificarPermissao(codigo, req.userId));

function responderErro(res, erro, contexto) {
	if (erro instanceof servico.ErroTransferirPlano) return res.status(erro.status).json({ message: erro.message, ...erro.detalhes });
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	// Recusa de um gatilho do banco (alçada, remessa): a mensagem é a do próprio gatilho e nada foi gravado
	const sql = erro && erro.parent && erro.parent.sqlState === '45000' ? erro.parent.sqlMessage : null;
	if (sql) return res.status(409).json({ message: `Nada foi alterado: ${sql}` });
	console.error(`Transferir plano financeiro: erro ao ${contexto}:`, erro);
	return res.status(statusDoErro(erro)).json({ message: `Erro ao ${contexto}. Nada foi alterado; tente novamente.` });
}

const rota = (contexto, fn) => async (req, res) => {
	try {
		if (!(await pode(req, PERMISSAO.codigo))) return res.status(403).json({ message: PERMISSAO.mensagem, permissao: PERMISSAO.codigo });
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** O que o usuário vê de cada tipo e o que falta liberar. */
async function acessoDe(req) {
	const [permitidas, recebimentos, verPagar, nota141, nota143, contas] = await Promise.all([
		filiais.permitidas(req), receber.acessoRecebimentos(req), pode(req, '115.01'), pode(req, '141.04'), pode(req, '143.04'), servico.acessoContas(req),
	]);
	const regraReceber = receber.condicaoAcesso(recebimentos, 'ct_receb').replace(/^ AND /, '');
	const { regras: regrasPagar, aviso } = verPagar ? await relatorioPagamentos.acessoPagamentos(req) : { regras: null, aviso: null };
	const faltas = [[recebimentos.permitido, '102.01'], [verPagar, '115.01'], [nota141, '141.04'], [nota143, '143.04']].filter(([ok]) => !ok).map(([, c]) => c);
	return {
		R: recebimentos.permitido ? (regraReceber ? [regraReceber] : []) : null,
		P: regrasPagar,
		filiais: (coluna) => (permitidas === null ? '' : permitidas.length ? ` AND ${coluna} IN (${permitidas.map(Number).join(',')})` : ' AND 1 = 0'),
		contas: contas.condicao,
		contaLiberada: contas.liberada,
		semNota: { ...(nota141 ? {} : { R: '141.04' }), ...(nota143 ? {} : { P: '143.04' }) },
		faltas, aviso,
	};
}

async function lerPedido(req) {
	const { pedido, problemas } = regras.lerPedido(req.body);
	if (problemas.length) throw new servico.ErroTransferirPlano(422, problemas.join('<br>'), { erros: problemas });
	if (pedido.filial && !(await filiais.liberada(req, pedido.filial))) throw new servico.ErroTransferirPlano(403, 'Esta empresa não está liberada para você.');
	return pedido;
}

const nomePlano = (p) => `${p.codigo} - ${p.nome}`;
const plano = (p) => ({ codigo: p.codigo, nome: p.nome, cod_contabil: p.cod_contabil, ativo: p.ativo, receita_despesa: p.receita_despesa });

/** Registro como a tela mostra (sem as colunas usadas só na análise). */
function publico(i) {
	const comum = { chave: i.chave, tipo: i.tipo, codigo: i.codigo, estado: i.estado, motivo: i.motivo, valor: i.valor, data: i.data || null, empresa: i.empresa || null };
	if (i.tipo === 'L') {
		return { ...comum, liberado: i.liberado, conta: i.conta_nome ? `${i.conta} - ${i.conta_nome}` : null, natureza: i.natureza || null, historico: i.historico || '',
			conciliado: !!i.conciliado, titulos: i.titulos, pelo_titulo: i.pelo_titulo };
	}
	return { ...comum, id: helper.verificarCodificarPk(i.codigo), documento: i.documento || '', parcela: i.parcela, pessoa: i.pessoa || '', vencimento: i.vencimento || null,
		pago: i.pago, nota: i.nota, agrupado: i.agrupado, alcada: !!i.alcada };
}

/** GET /transferir_plano/opcoes */
module.exports.opcoes = rota('carregar a tela', async (req, res) => {
	const hoje = new Date();
	res.json({
		empresas: await rt.empresasDoUsuario(req), limite: servico.LIMITE,
		// Como o desktop: do primeiro dia do mês até hoje
		padroes: { data_inicial: rt.iso(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), data_final: rt.iso(hoje) },
	});
});

/** POST /transferir_plano/previa */
module.exports.previa = rota('montar a prévia', async (req, res) => {
	const pedido = await lerPedido(req);
	const acesso = await acessoDe(req);
	const r = await servico.analisar(req, pedido, acesso);
	const relevante = { '102.01': 'R', '141.04': 'R', '115.01': 'P', '143.04': 'P' };
	res.json({
		origem: plano(r.origem), destino: plano(r.destino), limite: servico.LIMITE, resumo: r.resumo, esperado: r.esperado,
		avisos: [...r.avisos, ...(acesso.aviso && pedido.tipos.includes('P') ? [acesso.aviso] : [])],
		bloqueios: r.bloqueios,
		permissoes_faltando: acesso.faltas.filter((c) => pedido.tipos.includes(relevante[c])).map((codigo) => ({ codigo, mensagem: FALTAS[codigo] })),
		itens: r.itens.map(publico),
	});
});

/** POST /transferir_plano */
module.exports.efetivar = rota('transferir o plano financeiro', async (req, res) => {
	const esperado = req.body && req.body.esperado;
	if (!esperado || typeof esperado !== 'object') {
		throw new servico.ErroTransferirPlano(422, 'Faça a prévia antes de transferir: a gravação confere se os registros continuam como a prévia mostrou.');
	}
	const pedido = await lerPedido(req);
	const r = await servico.efetivar(req, pedido, esperado, await acessoDe(req));

	// Depois do commit: um registro no histórico de cada título e lançamento e um resumo no log do desktop
	const troca = `plano transferido de ${nomePlano(r.origem)} para ${nomePlano(r.destino)}`;
	const logs = r.itens.filter((i) => i.estado === 'muda').map((i) => {
		const { tabela, entidade, campo } = LOG[i.tipo];
		return { tabela, entidade, registroId: i.codigo, acao: 'A', rotulos: { [campo]: 'Plano financeiro' },
			antes: { [campo]: pedido.origem }, depois: { [campo]: pedido.destino }, descricao: `${i.documento ? `doc. ${i.documento} - ` : ''}${troca}` };
	});
	for (let i = 0; i < logs.length; i += 500) await auditoria.registrarLote(req, logs.slice(i, i + 500));
	const q = Object.fromEntries(Object.keys(regras.TIPOS).map((t) => [regras.TIPOS[t], r.esperado[t].length]));
	await auditoria.logDesktop(req, '5', `TRANSFERIR PLANO FINANCEIRO (MaestriaTech) - DE ${nomePlano(r.origem)} PARA ${nomePlano(r.destino)} - PERIODO ${rt.br(pedido.ini)} A ${rt.br(pedido.fim)}`
		+ ` - RECEBIMENTOS=${q.recebimentos} PAGAMENTOS=${q.pagamentos} LANCAMENTOS=${q.lancamentos}`);

	res.json({ message: `${regras.milhar(r.total)} registro(s) transferido(s) para o plano ${nomePlano(r.destino)}.`, total: r.total, ...q });
});

module.exports._interno = { acessoDe, publico };
