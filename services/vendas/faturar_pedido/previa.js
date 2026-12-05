const dados = require('./dados');
const regras = require('./regras');
const nucleo = require('../../financeiro/nota_nucleo');
const transacaoVenda = require('../../fiscal/tributacao/transacao_venda');
const b = require('../../financeiro/baixa/banco');

/*
 * GET /pedidos_venda/:id/faturar: o que a janela "Faturar pedido" mostra antes de gravar (como o FaturDireto do
 * desktop): transações de venda liberadas ao usuário, séries da empresa com o número que a nota vai receber e se ele
 * pode ser trocado (NUM_AUTO), plano financeiro e setor padrão, itens com o que falta faturar e o máximo de agora,
 * parcelas do pedido e o bloqueio de venda do cliente. Só leitura.
 */

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();

async function montar(codigo, { req, transacao: escolhida = 0 } = {}) {
	const d = await dados.carregar(codigo);
	if (!d) return null;
	const p = d.pedido;
	const filial = num(p.FILIAL);
	const lista = (await transacaoVenda.listar(req, filial)).filter((t) => String(t.tipo || '').toUpperCase() === 'V');
	const codTr = num(escolhida) || num(p.TRANSACAO) || (lista[0] && num(lista[0].codigo)) || 0;
	const tr = codTr ? await dados.transacao(filial, codTr) : null;
	const aFaturar = dados.itensAFaturar(d, tr);
	const series = (await dados.seriesDaEmpresa(filial)).map((s) => {
		const r = nucleo.regraNumero({ numAuto: s.NUM_AUTO, ultNf: s.ULT_NF, pedido: num(p.CODIGO) });
		const modo = texto(s.NUM_AUTO) || '0';
		return { codigo: num(s.CODIGO), nome: texto(s.NOME), serie: texto(s.SERIE), modelo: texto(s.MODELO), numero: r.numero, numero_editavel: ['2', '3'].includes(modo), numero_obrigatorio: modo === '3' };
	});
	const [plano] = tr && num(tr.CENTRO_CUSTO) ? await b.consultar(`SELECT CODIGO, NOME AS DESCRICAO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, { c: num(tr.CENTRO_CUSTO) }).catch(() => []) : [];
	const situacaoPedido = texto(tr && tr.SITUACAO_PEDIDO).toUpperCase() || 'A';
	const linha = (i, tipo) => ({
		tipo, sequencia: i.sequencia, codigo: tipo === 'P' ? i.produto : i.servico, descricao: i.descricao,
		unidade: tipo === 'P' ? texto(i.linha.UNIDADE) : '', quantidade: num(i.linha.QUANTIDADE), faturada: num(i.linha.QTDE_MOV),
		saldo: i.saldo, maximo: i.maximo, unitario: num(i.linha.UNITARIO), desconto: num(i.linha.DESCONTO), movimenta_estoque: tipo === 'P' ? !!i.movimenta : false,
	});
	return {
		pedido: {
			codigo: num(p.CODIGO), filial, tipo: texto(p.TIPO), situacao: texto(p.SITUACAO), cliente: num(p.CLIENTE),
			responsavel_financeiro: num(p.CLIENTE_FINANC) || null, total: num(p.TOTAL_GERAL), setor: num(p.SETOR),
			pode_faturar: regras.TIPOS_FATURAVEIS.includes(String(p.TIPO)) && regras.SITUACOES_FATURAVEIS.includes(texto(p.SITUACAO).toUpperCase()),
		},
		transacoes: lista.map((t) => ({ codigo: num(t.codigo), nome: t.nome })),
		transacao: tr ? {
			codigo: num(tr.CODIGO), nome: texto(tr.NOME), gera_financeiro: texto(tr.GERA_FINANCEIRO).toUpperCase() === 'S',
			confere_separacao: aFaturar.verificaSeparacao, setor: num(tr.SETOR), transmite_automatico: texto(tr.TRANSMITE_SEFAZ_AUTOMATICAMENTE).toUpperCase() === 'S',
			situacao_pedido: situacaoPedido, plano: plano ? { codigo: num(plano.CODIGO), descricao: texto(plano.DESCRICAO) } : null,
		} : null,
		series,
		itens: [...aFaturar.produtos.map((i) => linha(i, 'P')), ...aFaturar.servicos.map((i) => linha(i, 'S'))],
		parcelas: d.parcelas.map((x) => ({ parcela: num(x.PARCELA), valor: num(x.VALOR), vencimento: String(x.VENCIMENTO instanceof Date ? x.VENCIMENTO.toISOString() : x.VENCIMENTO).slice(0, 10), tipo_recebimento: num(x.TIPO_RECEB) })),
	};
}

module.exports = { montar };
