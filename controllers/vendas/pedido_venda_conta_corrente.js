const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const aprovacao = require('../../services/vendas/conta_corrente_vendedor/aprovacao');
const calculo = require('../../services/vendas/conta_corrente_vendedor/aprovacao_calculo');
const { PERMISSAO, SITUACOES, LOG, pode, semPermissao, entidade, paraLatin1, apelidoUsuario, ehContrato } = require('./pedido_venda').interno;
const { registroDaRota, nomeRegistro } = require('./pedido_venda_acoes').interno;

/*
 * Aprovação do pedido pela conta corrente do vendedor (menu da consulta de orçamentos do SAX desktop, "Aprovação Conta
 * Corrente", uFrmAprovacaoContaCorrenteVendedor.pas), em orçamentos, ordens de serviço e pedidos:
 *
 *   GET    /pedidos_venda/:id/conta_corrente   464.11  itens com o limite do crédito, saldos do vendedor e a aprovação gravada
 *   POST   /pedidos_venda/:id/conta_corrente   464.11  { itens: [{ id, valor }], observacao, confirmar_margem }
 *   DELETE /pedidos_venda/:id/conta_corrente   464.11  retira a aprovação, antes de faturar
 *
 * Custo e margem só com a 464.13. Crédito que deixa a margem abaixo da mínima da empresa pede confirmação (o desktop
 * tinha a trava desligada no código). Com parte do pedido faturada, a aprovação já lançada não muda.
 * Regras e diferenças do desktop: docs/conta_corrente_vendedor/01_aprovacao_e_faturamento.md.
 */

const CAMINHO = PERMISSAO.novo.caminho.replace(/Aba Venda e Faturamento.*/, 'Aba Venda e Faturamento &gt; 464 - Conta Corrente do Vendedor');
const PERMISSOES = {
	aprovar: { codigo: '464.11', nome: 'Aprovar Conta Corrente do Vendedor', caminho: CAMINHO },
	margem: { codigo: '464.13', nome: 'Visualizar Lucro', caminho: CAMINHO },
};
const LIMITE_OBSERVACAO = 1000;
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const maiuscula = (t) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
const ROTULOS = { credito_conta_corrente: 'Crédito na conta corrente do vendedor', itens_credito_conta_corrente: 'Crédito por item', observacao_credito: 'Observação do crédito' };

/** Por que o registro não recebe a aprovação, ou ''. */
function impedimento(r) {
	if (ehContrato(r)) return 'Contratos não têm aprovação pela conta corrente do vendedor.';
	if (['EA', 'AI', 'AP', 'FP'].includes(r.situacao)) return '';
	return `${maiuscula(nomeRegistro(r))} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()} e não recebe a aprovação pela conta corrente do vendedor.`;
}

/** Por que a aprovação gravada não muda mais, ou ''. */
const travada = (d) => (d.faturado && d.aprovacao && d.aprovacao.total > 0 ? 'Parte do registro já foi faturada com este crédito: a aprovação não muda mais.' : '');

const paraLog = (a, itens) => ({
	credito_conta_corrente: a && a.total > 0 ? `R$ ${moeda(a.total)}` : '',
	itens_credito_conta_corrente: a ? itens.filter((i) => a.itens.get(i.id) > 0).map((i) => `${i.produto} (item ${i.sequencia}): R$ ${moeda(a.itens.get(i.id))}`).join('; ') : '',
	observacao_credito: a ? a.observacao : '',
});
const registrarLog = (req, r, antes, depois, descricao) => auditoria.registrar(req, {
	...LOG, rotulos: { ...LOG.rotulos, ...ROTULOS }, entidade: entidade(r), registroId: r.codigo, acao: 'A', antes, depois, descricao: `nº ${r.codigo} - ${descricao}`,
});

/** GET /pedidos_venda/:id/conta_corrente */
module.exports.consultar = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		if (!(await pode(PERMISSOES.aprovar, req))) return semPermissao(res, 'aprovar pedidos pela conta corrente do vendedor', PERMISSOES.aprovar);
		const d = await aprovacao.ler(r.codigo);
		const verMargem = await pode(PERMISSOES.margem, req);
		const a = d.aprovacao && d.aprovacao.total > 0 ? d.aprovacao : null;
		const semDebito = d.saldo.pedido >= 0 || !(d.limite > 0);
		const motivo = impedimento(r) || travada(d) || (semDebito ? 'Este registro não gera débito na conta corrente do vendedor: não há crédito a aprovar.' : '');
		const avisos = [...d.avisos];
		if (d.faturado && !motivo) avisos.push('Parte do registro já foi faturada: o crédito entra só na proporção do que falta faturar.');
		res.json({
			nome: maiuscula(nomeRegistro(r)), registro: d.registro, vendedor: d.vendedor, saldo: d.saldo, limite: d.limite,
			itens: d.itens.map((i) => ({ ...i, motivo: calculo.MOTIVOS[i.motivo] || '' })),
			aprovacao: a ? { total: a.total, usuario: a.usuario_nome, observacao: a.observacao } : null,
			pode_gravar: !motivo, motivo, pode_retirar: !!a && !d.faturado, avisos,
			// Custo e margem: só com a 464.13 (o desktop esconde as colunas)
			margem: verMargem ? { custo: d.custo, tabela: Math.round(d.itens.reduce((s, i) => s + i.tabela, 0) * 100) / 100, antes: calculo.margem(d.itens, d.custo), minima: d.margem_minima } : null,
		});
	} catch (erro) {
		console.error('Erro ao consultar a aprovação pela conta corrente do vendedor:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar a aprovação pela conta corrente do vendedor.' });
	}
};

/** POST /pedidos_venda/:id/conta_corrente { itens: [{ id, valor }], observacao, confirmar_margem } */
module.exports.aprovar = async function (req, res) {
	try {
		const corpo = req.body || {};
		if (!(await pode(PERMISSOES.aprovar, req))) return semPermissao(res, 'aprovar pedidos pela conta corrente do vendedor', PERMISSOES.aprovar);
		const observacao = String(corpo.observacao ?? '').replace(/\0/g, '').trim();
		if (observacao.length > LIMITE_OBSERVACAO) return res.status(422).json({ message: `A observação deve ter até ${LIMITE_OBSERVACAO} caracteres.` });
		const usuario = Number(req.userId) || 0;
		const quem = await apelidoUsuario(usuario);
		const verMargem = await pode(PERMISSOES.margem, req);
		const resultado = await db_principal.transaction(async (t) => {
			const r = await registroDaRota(req, res, t);
			if (!r) return null;
			const d = await aprovacao.ler(r.codigo, t);
			const recusa = impedimento(r) || travada(d) || (d.saldo.pedido >= 0 ? 'O registro não gera débito na conta corrente do vendedor: não há crédito a aprovar.' : '');
			if (recusa) return { status: 409, message: recusa };
			const c = calculo.conferirCreditos(corpo.itens, d.itens);
			if (c.erros.length) return { status: 422, message: c.erros.join(' '), erros: c.erros };
			const margem = calculo.margem(d.itens, d.custo, c.total);
			if (d.margem_minima > 0 && margem !== null && margem < d.margem_minima && corpo.confirmar_margem !== true) {
				return {
					status: 422, codigo: 'margem_minima',
					message: verMargem ? `Com este crédito a margem fica em ${moeda(margem)}%, abaixo da mínima da empresa (${moeda(d.margem_minima)}%).` : 'Com este crédito a margem fica abaixo da mínima da empresa.',
				};
			}
			await aprovacao.gravar(t, {
				codigo: r.codigo, usuario, observacao: paraLatin1(observacao), creditos: c.creditos,
				observacaoLancamento: paraLatin1(aprovacao.observacaoDoLancamento({ dados: d, total: c.total, usuario: { codigo: usuario, nome: quem.apelido || quem.nome || '' }, observacao })),
			});
			const nova = { total: c.total, observacao, itens: new Map(c.creditos.map((x) => [x.id, x.valor])) };
			return { status: 200, r, total: c.total, antes: paraLog(d.aprovacao, d.itens), depois: paraLog(nova, d.itens), abaixo: corpo.confirmar_margem === true };
		});
		if (!resultado) return;
		const { status, r, total, antes, depois, abaixo, ...falha } = resultado;
		if (status !== 200) return res.status(status).json(falha);
		await registrarLog(req, r, antes, depois, `aprovado pela conta corrente do vendedor${abaixo ? ' com a margem abaixo da mínima' : ''}`);
		res.json({ message: `${maiuscula(nomeRegistro(r))}: crédito de R$ ${moeda(total)} aprovado na conta corrente do vendedor. Ele é lançado ao faturar.`, codigo: r.codigo, total });
	} catch (erro) {
		console.error('Erro ao aprovar pela conta corrente do vendedor:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao aprovar pela conta corrente do vendedor. Nada foi gravado.' });
	}
};

/** DELETE /pedidos_venda/:id/conta_corrente */
module.exports.retirar = async function (req, res) {
	try {
		if (!(await pode(PERMISSOES.aprovar, req))) return semPermissao(res, 'retirar a aprovação pela conta corrente do vendedor', PERMISSOES.aprovar);
		const resultado = await db_principal.transaction(async (t) => {
			const r = await registroDaRota(req, res, t);
			if (!r) return null;
			const d = await aprovacao.ler(r.codigo, t);
			if (!d.aprovacao) return { status: 409, message: `${maiuscula(nomeRegistro(r))} não tem aprovação pela conta corrente do vendedor. Atualize a tela.` };
			if (d.faturado) return { status: 409, message: 'O registro já tem produtos faturados: a aprovação não pode ser retirada.' };
			await aprovacao.retirar(t, r.codigo);
			return { status: 200, r, antes: paraLog(d.aprovacao, d.itens) };
		});
		if (!resultado) return;
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });
		const { r, antes } = resultado;
		await registrarLog(req, r, antes, paraLog(null, []), 'aprovação pela conta corrente do vendedor retirada');
		res.json({ message: `${maiuscula(nomeRegistro(r))}: aprovação pela conta corrente do vendedor retirada.`, codigo: r.codigo });
	} catch (erro) {
		console.error('Erro ao retirar a aprovação pela conta corrente do vendedor:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao retirar a aprovação. Nada foi alterado.' });
	}
};
