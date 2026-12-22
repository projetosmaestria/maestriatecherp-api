const c = require('../comum');
const faturarPedido = require('../../vendas/faturar_pedido');
const { interno } = require('../../../controllers/vendas/pedido_venda');
const lista = require('./lista');
const { edicoes } = require('./detalhe');

/*
 * Autorizar, faturar, enviar e reenviar edição do contrato da Editora (untPlanoContrato.pas: MenuPedidoFaturamentoClick,
 * MenuFaturarPedidoAutorizadoClick, EnviarEdio1Click e ReenviarEdio1Click). A nota sai pela rotina única do faturamento
 * do pedido (services/vendas/faturar_pedido); aqui ficam só as regras da assinatura:
 *   faturar    o contrato inteiro ou parte dele, como um pedido
 *   enviar     uma nota só com a edição que ainda não foi enviada
 *   reenviar   nova nota da edição já enviada (transação de reenvio): movimenta o estoque, não muda o contrato
 */

const PRI = c.PRI;
const SITUACOES_FATURAR = ['AI', 'AP', 'FP'];
const SITUACOES_ENVIO = ['AI', 'AP', 'FP', 'FI'];
const LIMITE_MOTIVO = 500;
const PREFIXO_MOTIVO = 'Motivo do reenvio: ';

/** Contrato visível e com assinatura: o contrato comum é faturado pela ordem de faturamento. */
async function contratoDaEditora(id, acesso) {
	const contrato = await lista.ler(id, acesso);
	if (contrato.da_editora !== 'S') throw c.erro(409, 'Este contrato não tem assinatura de periódico: fature pela Ordem de faturamento, no módulo Vendas.');
	return contrato;
}

async function autorizar(id, { usuario, restricao }) {
	return c.b.emTransacao(null, async (t) => {
		await c.b.consultar(`SELECT CODIGO FROM ${PRI()}.cad_orca WHERE CODIGO = :id FOR UPDATE`, { id }, t);
		const contrato = await contratoDaEditora(id, { restricao, transaction: t });
		if (contrato.situacao !== 'EA') throw c.erro(409, `Só o contrato em aberto pode ser autorizado: este está ${contrato.situacao_nome.toLowerCase()}.`);
		const [{ n }] = await c.b.consultar(`SELECT COUNT(*) AS n FROM ${PRI()}.par_orca WHERE ORCAMENTO = :id`, { id }, t);
		if (!Number(n)) throw c.erro(422, 'O contrato não tem parcelas: gere as parcelas no cadastro antes de autorizar.');
		const quando = interno.agora();
		await c.b.executar(`UPDATE ${PRI()}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora WHERE CODIGO = :id AND SITUACAO = 'EA'`, { ...quando, id }, t);
		await interno.gravarObservacao(id, usuario, 'Pedido de faturamento autorizado pelo MaestriaTech', quando, t);
		return contrato;
	});
}

async function edicaoDoContrato(contrato, sequencia, t = null) {
	const e = (await edicoes(contrato, t)).find((x) => x.sequencia === Number(sequencia));
	if (!e) throw c.erro(404, 'Edição não encontrada no contrato.');
	return e;
}

function conferirEnvio(contrato, edicao, reenvio) {
	if (!SITUACOES_ENVIO.includes(contrato.situacao)) throw c.erro(409, `O contrato está ${contrato.situacao_nome.toLowerCase()}: autorize o pedido de faturamento antes de enviar a edição.`);
	if (reenvio && edicao.envio !== 'ENVIADA') throw c.erro(409, `A edição ${edicao.nome} ainda não foi enviada: use "Enviar edição".`);
	if (!reenvio && edicao.envio === 'ENVIADA') throw c.erro(409, `A edição ${edicao.nome} já foi enviada: use "Reenviar edição".`);
}

/** Transações que servem ao envio (sem a marca de reenvio) ou ao reenvio (com a marca). */
async function transacoesDe(empresa, reenvio) {
	const l = await c.b.consultar(`SELECT CODIGO AS codigo FROM ${PRI()}.transacoes WHERE FILIAL = :empresa AND IFNULL(REENVIO_PRODUTO_EDICOES, 'N') ${reenvio ? "= 'S'" : "<> 'S'"}`, { empresa });
	return new Set(l.map((x) => Number(x.codigo)));
}
const SEM_TRANSACAO_REENVIO = 'Nenhuma transação liberada para você está marcada para reenvio de edições. Marque "Reenvio de produto/edições" no cadastro da transação.';

/** Prévia da janela de faturar: `edicao` = { sequencia, reenvio } limita a nota a uma edição. */
async function previa(id, { req, transacao = 0, edicao = null, restricao }) {
	const contrato = await contratoDaEditora(id, { restricao });
	const montar = (codigo) => faturarPedido.previa(contrato.codigo, { req, transacao: codigo, contratoEditora: true });
	if (!edicao) return { ...await montar(transacao), contrato };
	const item = await edicaoDoContrato(contrato.codigo, edicao.sequencia);
	conferirEnvio(contrato, item, edicao.reenvio);
	const permitidas = await transacoesDe(contrato.empresa, edicao.reenvio);
	let dados = await montar(transacao);
	const transacoes = dados.transacoes.filter((x) => permitidas.has(x.codigo));
	if (!transacoes.length) throw c.erro(422, edicao.reenvio ? SEM_TRANSACAO_REENVIO : 'Nenhuma transação de venda está liberada para você nesta empresa.');
	// A transação do contrato pode não servir (ex.: a de venda no reenvio): vai a primeira que serve
	if (!dados.transacao || !permitidas.has(dados.transacao.codigo)) dados = await montar(transacoes[0].codigo);
	const doItem = dados.itens.find((x) => x.tipo === 'P' && x.sequencia === item.sequencia);
	const quantidade = edicao.reenvio ? item.quantidade : (doItem ? doItem.saldo : 0);
	return {
		...dados, contrato, transacoes, edicao: { sequencia: item.sequencia, nome: item.nome, reenvio: !!edicao.reenvio },
		pedido: { ...dados.pedido, pode_faturar: true }, parcelas: dados.transacao && dados.transacao.gera_financeiro ? dados.parcelas : [],
		itens: quantidade > 0 ? [{
			pedido: contrato.codigo, tipo: 'P', sequencia: item.sequencia, codigo: item.produto, descricao: item.nome, unidade: '', quantidade: item.quantidade, faturada: item.faturada, unitario: item.unitario, desconto: item.desconto,
			movimenta_estoque: true, ...(doItem || {}), saldo: quantidade, maximo: quantidade,
		}] : [],
	};
}

const marcarComoPedido = async (t, [d]) => { d.comoPedido = true; };

/** Deixa no pedido lido só a edição escolhida, com o frete proporcional a ela. */
const soAEdicao = (sequencia, reenvio) => async (t, [d]) => {
	const valor = (l) => Number(l.QUANTIDADE) * Number(l.UNITARIO);
	const total = d.produtos.reduce((s, l) => s + valor(l), 0);
	const linha = d.produtos.find((l) => Number(l.SEQUENCIA) === sequencia);
	const fracao = linha && total > 0 && !reenvio ? valor(linha) / total : 0;
	d.comoPedido = true;
	d.naoConsome = reenvio;
	d.servicos = [];
	d.produtos = linha ? [{ ...linha, ...(reenvio ? { QTDE_MOV: 0, QTDE_FATURADA: 0 } : {}), QTDE_SEPARADA: linha.QUANTIDADE }] : [];
	d.pedido = { ...d.pedido, VALOR_FRETE: Number(d.pedido.VALOR_FRETE) * fracao, VALOR_SEGURO: Number(d.pedido.VALOR_SEGURO) * fracao };
};

async function faturar(id, corpo, { req, restricao }) {
	const contrato = await contratoDaEditora(id, { restricao });
	if (!SITUACOES_FATURAR.includes(contrato.situacao)) throw c.erro(409, `O contrato está ${contrato.situacao_nome.toLowerCase()}: só o contrato autorizado, com saldo a faturar, pode ser faturado.`);
	const { pedidos, ...dados } = corpo;
	return { contrato, nota: await faturarPedido.faturar(contrato.codigo, dados, { req, ganchos: { aceitaContrato: true, situacoes: SITUACOES_FATURAR, aoCarregar: marcarComoPedido } }) };
}

async function enviar(id, sequencia, corpo, { req, restricao, reenvio = false }) {
	const contrato = await contratoDaEditora(id, { restricao });
	const edicao = await edicaoDoContrato(contrato.codigo, sequencia);
	conferirEnvio(contrato, edicao, reenvio);
	const { pedidos, motivo, ...dados } = corpo;
	const texto = interno.paraLatin1(c.texto(motivo));
	if (reenvio && !texto) throw c.erro(422, 'Informe o motivo do reenvio.');
	if (texto.length > LIMITE_MOTIVO) throw c.erro(422, `O motivo do reenvio tem até ${LIMITE_MOTIVO} caracteres.`);
	if (!(await transacoesDe(contrato.empresa, reenvio)).has(Number(dados.transacao))) {
		throw c.erro(422, reenvio ? 'Escolha uma transação marcada para reenvio de edições.' : 'A transação escolhida é de reenvio: escolha a de envio.');
	}
	if (reenvio) dados.observacoes = [`${PREFIXO_MOTIVO}${texto}`, c.texto(dados.observacoes)].filter(Boolean).join(' - ');
	const nota = await faturarPedido.faturar(contrato.codigo, dados, {
		req, ganchos: { aceitaContrato: true, situacoes: SITUACOES_ENVIO, aoCarregar: soAEdicao(edicao.sequencia, reenvio) },
	});
	return { contrato, edicao, nota };
}

module.exports = { SITUACOES_FATURAR, SITUACOES_ENVIO, autorizar, previa, faturar, enviar, soAEdicao, conferirEnvio };
