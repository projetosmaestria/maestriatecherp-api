const dados = require('./dados');
const regras = require('./regras');
const nucleo = require('../../financeiro/nota_nucleo');
const transacaoVenda = require('../../fiscal/tributacao/transacao_venda');
const b = require('../../financeiro/baixa/banco');
const previsaoFaturamento = require('../previsao_viagem/faturamento');
const fretePagar = require('../previsao_viagem/frete_pagar');

/*
 * GET /pedidos_venda/:id/faturar: o que a janela "Faturar pedido" mostra antes de gravar (como o FaturDireto do
 * desktop): transações de venda liberadas ao usuário, séries da empresa com o número que a nota vai receber e se ele
 * pode ser trocado (NUM_AUTO), plano financeiro e setor padrão, itens com o que falta faturar e o máximo de agora,
 * parcelas do pedido e o bloqueio de venda do cliente. Só leitura.
 * Com `pedidos` (etapa 3, vários pedidos do mesmo cliente numa nota, 06/12/2026): a lista dos pedidos com cliente,
 * forma de pagamento e vendedores, o que impede juntá-los (cliente, empresa, transação ou responsável diferentes), os
 * itens de cada um (campo `pedido`), as parcelas de cada pedido e, com a mesma forma, as parcelas juntadas da nota; com
 * formas diferentes, as formas e os tipos de recebimento para a janela escolher.
 */

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => String(v instanceof Date ? v.toISOString() : v).slice(0, 10);

/** `contratoEditora`: aceita o contrato da Editora aprovado (services/editora/contratos/faturamento.js). */
async function montar(codigo, { req, transacao: escolhida = 0, pedidos = [], contratoEditora = false } = {}) {
	const lista = [...new Set([num(codigo), ...(pedidos || []).map(num)].filter((v) => v > 0))];
	const varios = lista.length > 1;
	const ds = [];
	for (const c of lista) {
		const d = await dados.carregar(c);
		if (!d) return varios ? { naoEncontrado: c } : null;
		ds.push(d);
	}
	const d = ds[0];
	const p = d.pedido;
	const filial = num(p.FILIAL);
	// Venda (V) e outras saídas (O), como o desktop (decisão 5 da ordem de faturamento, 20/12/2026)
	const transacoesLista = (await transacaoVenda.listar(req, filial)).filter((t) => ['V', 'O'].includes(String(t.tipo || '').toUpperCase()));
	const codTr = num(escolhida) || num(p.TRANSACAO) || (transacoesLista[0] && num(transacoesLista[0].codigo)) || 0;
	const tr = codTr ? await dados.transacao(filial, codTr) : null;
	const series = (await dados.seriesDaEmpresa(filial)).map((s) => {
		const r = nucleo.regraNumero({ numAuto: s.NUM_AUTO, ultNf: s.ULT_NF, pedido: varios ? 0 : num(p.CODIGO) });
		const modo = texto(s.NUM_AUTO) || '0';
		return {
			codigo: num(s.CODIGO), nome: texto(s.NOME), serie: texto(s.SERIE), modelo: texto(s.MODELO), numero: r.numero,
			numero_editavel: ['2', '3'].includes(modo), numero_obrigatorio: modo === '3', max_vendedores: num(s.MAX_VEND),
		};
	});
	const [plano] = tr && num(tr.CENTRO_CUSTO) ? await b.consultar(`SELECT CODIGO, NOME AS DESCRICAO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, { c: num(tr.CENTRO_CUSTO) }).catch(() => []) : [];
	const situacaoPedido = texto(tr && tr.SITUACAO_PEDIDO).toUpperCase() || 'A';
	const linha = (i, tipo, pedido) => ({
		pedido, tipo, sequencia: i.sequencia, codigo: tipo === 'P' ? i.produto : i.servico, descricao: i.descricao,
		unidade: tipo === 'P' ? texto(i.linha.UNIDADE) : '', quantidade: num(i.linha.QUANTIDADE), faturada: num(i.linha.QTDE_MOV),
		saldo: i.saldo, maximo: i.maximo, unitario: num(i.linha.UNITARIO), desconto: num(i.linha.DESCONTO), movimenta_estoque: tipo === 'P' ? !!i.movimenta : false,
	});
	const tiposAceitos = contratoEditora ? ['4'] : regras.TIPOS_FATURAVEIS;
	const podeFaturar = (x) => tiposAceitos.includes(String(x.TIPO)) && regras.SITUACOES_FATURAVEIS.includes(texto(x.SITUACAO).toUpperCase());
	const parcelasDe = (x) => x.parcelas.map((y) => ({ pedido: num(x.pedido.CODIGO), parcela: num(y.PARCELA), valor: num(y.VALOR), vencimento: dataIso(y.VENCIMENTO), tipo_recebimento: num(y.TIPO_RECEB) }));
	let verificaSeparacao = false;
	const itens = [];
	for (const x of ds) {
		const a = dados.itensAFaturar(x, tr);
		verificaSeparacao = a.verificaSeparacao;
		itens.push(...a.produtos.map((i) => linha(i, 'P', num(x.pedido.CODIGO))), ...a.servicos.map((i) => linha(i, 'S', num(x.pedido.CODIGO))));
	}

	const r = {
		pedido: {
			codigo: num(p.CODIGO), filial, tipo: texto(p.TIPO), situacao: texto(p.SITUACAO), cliente: num(p.CLIENTE),
			responsavel_financeiro: num(p.CLIENTE_FINANC) || null, total: num(p.TOTAL_GERAL), setor: num(p.SETOR),
			pode_faturar: podeFaturar(p),
		},
		transacoes: transacoesLista.map((t) => ({ codigo: num(t.codigo), nome: t.nome })),
		transacao: tr ? {
			codigo: num(tr.CODIGO), nome: texto(tr.NOME), gera_financeiro: texto(tr.GERA_FINANCEIRO).toUpperCase() === 'S',
			confere_separacao: verificaSeparacao, setor: num(tr.SETOR), transmite_automatico: texto(tr.TRANSMITE_SEFAZ_AUTOMATICAMENTE).toUpperCase() === 'S',
			situacao_pedido: situacaoPedido, plano: plano ? { codigo: num(plano.CODIGO), descricao: texto(plano.DESCRICAO) } : null,
		} : null,
		series,
		itens,
		// Dados do veículo novo por item (itens[].dados_veiculo do POST)
		dados_veiculo: true,
		// Rastreabilidade da NF-e digitada por item (Parâmetros do sistema > Lotes e séries)
		rastreabilidade: texto(d.parametros && d.parametros.INFORMAR_RASTREABILIDADE_VENDAS).toUpperCase() === 'S',
		parcelas: parcelasDe(d),
	};
	// Previsão de viagem (chamado 51693, etapa 2): viagens previstas e já faturadas por tipo, o veículo da placa do pedido
	// e se esta nota passa do previsto; modalidade (FOB sem frete pede confirmação, Outro lembra do CT-e)
	const previsoes = [];
	for (const x of ds) {
		const s = await previsaoFaturamento.situacao(num(x.pedido.CODIGO), texto(p.PLACA_VEICULO));
		if (s) previsoes.push({ ...s, valor_frete: num(x.pedido.VALOR_FRETE) });
	}
	if (previsoes.length) {
		r.previsao_viagem = previsoes;
		// Conta a pagar do frete que a nota vai gerar (etapa 3): fornecedor, valor e vencimento propostos, ou o motivo de não gerar
		const fp = await fretePagar.proposta({
			situacoes: previsoes, filial, centro: num(p.DEPART) || num(tr && tr.DEPART), transportadoraPedido: num(p.TRANSPORTADORA),
			emissao: nucleo.hojeLocal().data,
		});
		if (fp) r.frete_pagar = { ...fp, historico: fretePagar.historico(fp, '(número ao gravar)') };
	}
	if (!varios) return r;

	// Vários pedidos: lista, o que impede juntá-los, vendedores, formas de pagamento e as parcelas
	const [clientes, vendedoresNomes, formasNomes] = await Promise.all([
		dados.nomesClientes(ds.map((x) => x.pedido.CLIENTE)),
		dados.nomesVendedores(ds.flatMap((x) => x.vendedores)),
		dados.nomesFormas(ds.map((x) => x.pedido.FORMA_PAGAMENTO)),
	]);
	const formasPedidos = [...new Set(ds.map((x) => num(x.pedido.FORMA_PAGAMENTO)))];
	const vendedores = regras.vendedoresDaNota(ds.map((x) => x.vendedores));
	const emp = d.empresa || {};
	const pendencias = [...regras.conferirJuncao(ds.map((x) => x.pedido), { clientes })];
	for (const x of ds) {
		if (!podeFaturar(x.pedido)) pendencias.push(`Pedido ${num(x.pedido.CODIGO)}: está na situação ${texto(x.pedido.SITUACAO) || 'em aberto'} ou é de um tipo que não é faturado aqui.`);
	}
	r.pedidos = ds.map((x) => ({
		codigo: num(x.pedido.CODIGO), tipo: texto(x.pedido.TIPO), situacao: texto(x.pedido.SITUACAO), filial: num(x.pedido.FILIAL),
		cliente: num(x.pedido.CLIENTE), cliente_nome: clientes.get(num(x.pedido.CLIENTE)) || '', transacao: num(x.pedido.TRANSACAO),
		responsavel_financeiro: num(x.pedido.CLIENTE_FINANC) || null, total: num(x.pedido.TOTAL_GERAL),
		forma_pagamento: num(x.pedido.FORMA_PAGAMENTO) ? { codigo: num(x.pedido.FORMA_PAGAMENTO), descricao: formasNomes.get(num(x.pedido.FORMA_PAGAMENTO)) || '' } : null,
		vendedores: x.vendedores.map((v) => ({ codigo: v, nome: vendedoresNomes.get(v) || '' })), pode_faturar: podeFaturar(x.pedido),
		data_cadastro: dataIso(x.pedido.DATA_CADASTRO),
	}));
	r.pendencias = pendencias;
	r.vendedores = vendedores.map((v) => ({ codigo: v, nome: vendedoresNomes.get(v) || '' }));
	r.formas_diferentes = formasPedidos.length > 1;
	r.parcelas = ds.flatMap(parcelasDe);
	if (!r.formas_diferentes) {
		const juntas = regras.juntarParcelas(ds.map((x) => ({ parcelas: x.parcelas })));
		r.parcelas_nota = juntas.map((y) => ({ parcela: y.PARCELA, valor: num(y.VALOR), vencimento: y.VENCIMENTO, tipo_recebimento: num(y.TIPO_RECEB) }));
	}
	const [formas, tipos, tipoCliente] = await Promise.all([dados.formasAtivas(), dados.tiposRecebimento(filial), dados.tipoRecebimentoCliente(num(p.CLIENTE))]);
	r.formas = formas.map((f) => ({ codigo: num(f.CODIGO), descricao: texto(f.DESCRICAO), parcelas: Math.max(1, num(f.NUM_PARCELAS)), entrada: num(f.DIAS_ENTRADA), intervalo: num(f.INTERVALO) }));
	r.tipos_recebimento = tipos.map((t) => ({ codigo: num(t.CODIGO), nome: texto(t.NOME) }));
	r.tipo_recebimento_padrao = regras.tipoRecebimentoComum(ds.map((x) => x.parcelas)) || tipoCliente || 0;
	r.limite_pedidos = regras.LIMITE_PEDIDOS;
	r.cobranca_frete = num(emp.COBRANCA_FRETE);
	return r;
}

module.exports = { montar };
