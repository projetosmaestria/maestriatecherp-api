const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const precoVenda = require('../../services/precos/venda');
const custoItem = require('../../services/vendas/custo_item_venda');
const regras = require('../../services/vendas/atualizacao_valores');
const pedidoVersao = require('../../services/vendas/pedido_versao');
const { PERMISSAO, consultar, executar, pode, semPermissao, numero, registroParaAcao, podeVer, entidade } = require('./pedido_venda').interno;
const { consultaDo } = require('./pedido_venda_acoes').interno;
const precosVenda = require('./pedido_venda_precos');

/*
 * "Atualizar custos e valores do orçamento" (menu da consulta do desktop, 017.70; ORCAMENTOS.pas 4462 e
 * uAtualizacaoValoresOrcamento.pas), pela grid (selecionados) e pelo "Mais ações":
 *
 *   POST /pedidos_venda/atualizar_valores/previa { codigos, precos?, custos? }   antes e depois de cada item, sem gravar
 *   POST /pedidos_venda/atualizar_valores { registros: [{ codigo, versao, manter: [seq], precos, custos }] }
 *
 * A gravação passa pela rotina do PUT /pedidos_venda/:id (pedido_venda_gravacao.js atualizarValores): preço mínimo,
 * desconto máximo, valor unitário (017.61), impostos recalculados, parcelas na proporção do novo total, versão contra
 * alteração simultânea e auditoria ("custos e valores atualizados"). Só orçamentos e OS em aberto (EA).
 */

const P = () => bancoEmpresa.prefixo();
const LIMITE = 50;
const CAMINHO_017 = PERMISSAO.novo.caminho;
const PERM = {
	atualizar: { codigo: '017.70', nome: 'Atualizar Custos e Valores do Orçamento', caminho: CAMINHO_017 },
};
const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const nomeDe = (r) => `${String(r.tipo) === '3' ? 'OS' : 'Orçamento'} ${r.codigo}`;

/** Registro que o usuário vê, com a consulta da tela; senão o motivo. */
async function registroVisivel(req, codigo) {
	const r = codigo ? await registroParaAcao(codigo) : null;
	if (!r || !(await podeVer(req, r))) return { erro: `Registro ${codigo} não encontrado.` };
	if (!(await pode(consultaDo(r), req))) return { erro: `Sem permissão para consultar o registro ${codigo}.` };
	if (r.situacao !== 'EA' || String(r.tipo) === '4') return { erro: `${nomeDe(r)}: custos e valores só são atualizados em orçamentos e ordens de serviço em aberto.` };
	return { r };
}

/** Itens, cabeçalho, regras da empresa e o cálculo novo de cada item. */
async function calcular(req, r, { precos, custos, manter = [] }) {
	const codigo = r.codigo;
	const [cab] = await consultar(`
		SELECT c.FILIAL filial, c.CLIENTE cliente, c.FORMA_PAGAMENTO forma, c.TABELA_PRECO_ID tabela, c.TOTAL_GERAL total_geral, c.TIPO tipo,
		       TRIM(cl.NOME) cliente_nome, e.ATUALIZA_PRECO_ORCAMENTO_PEDIDO regra_preco, e.ATUALIZA_CUSTO_ORCAMENTO_PEDIDO regra_custo
		  FROM ${P()}_principal.cad_orca c
		  LEFT JOIN ${P()}_publico.cad_clie cl ON cl.CODIGO = c.CLIENTE
		  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
		 WHERE c.CODIGO = :codigo`, { codigo });
	const produtos = await consultar(`
		SELECT i.SEQUENCIA sequencia, i.PRODUTO codigo, TRIM(p.DESCRICAO) descricao, TRIM(i.UNIDADE) unidade, i.QUANTIDADE quantidade, i.UNITARIO unitario,
		       i.DESCONTO desconto, i.TABELA tabela, i.ITEM_UNID item_unid, i.FATOR_VAL fator_val, i.FATOR_QTDE fator_qtde, i.CUSTO_MEDIO custo_medio,
		       i.ULT_CUSTO ult_custo, i.PADRONIZADO padronizado
		  FROM ${P()}_principal.pro_orca i LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = i.PRODUTO
		 WHERE i.ORCAMENTO = :codigo ORDER BY i.SEQUENCIA`, { codigo });
	const servicos = await consultar(`
		SELECT i.SEQUENCIA sequencia, i.SERVICO codigo, TRIM(s.APLICACAO) descricao, i.QUANTIDADE quantidade, i.UNITARIO unitario, i.DESCONTO desconto,
		       i.CUSTO_MEDIO custo_medio, i.ULT_CUSTO ult_custo
		  FROM ${P()}_principal.ser_orca i LEFT JOIN ${P()}_publico.cad_serv s ON s.CODIGO = i.SERVICO
		 WHERE i.ORCAMENTO = :codigo ORDER BY i.SEQUENCIA`, { codigo });
	const regraPreco = regras.regraParametro(cab.regra_preco);
	const regraCusto = regras.regraParametro(cab.regra_custo);
	const atualizarPrecos = regras.decidir(regraPreco, precos);
	const atualizarCustos = regras.decidir(regraCusto, custos);
	const tabelaCab = Number(cab.tabela) || 0;
	const [ctx, base, perm] = await Promise.all([
		precoVenda.carregar({
			filial: cab.filial, cliente: cab.cliente, forma: cab.forma, tabela: tabelaCab,
			produtos: produtos.map((i) => ({ produto: Number(i.codigo), tabela: Number(i.tabela) || tabelaCab, itemUnid: Number(i.item_unid) || 0, fatorVal: numero(i.fator_val) || 1 })),
			servicos: servicos.map((s) => ({ servico: Number(s.codigo) })),
		}),
		custoItem.carregar({ produtos: produtos.map((i) => i.codigo), servicos: servicos.map((s) => s.codigo) }),
		precosVenda.permissoes(req),
	]);
	const manterSeq = new Set((manter || []).map(Number));
	const itens = [
		...produtos.map((i) => {
			const preco = ctx.produto({ produto: Number(i.codigo), tabela: Number(i.tabela) || tabelaCab, itemUnid: Number(i.item_unid) || 0, fatorVal: numero(i.fator_val) || 1 });
			const novo = regras.novoItem({
				atual: { ...i, quantidade: numero(i.quantidade), unitario: numero(i.unitario), desconto: numero(i.desconto), padronizado: Number(i.padronizado) > 0 },
				preco, custo: custoItem.custoDoItem(base.produtos.get(Number(i.codigo)), { indice: base.indice, fatorQtde: numero(i.fator_qtde) || 1 }),
				precos: atualizarPrecos, custos: atualizarCustos, manter: manterSeq.has(Number(i.sequencia)), semMinimo: perm.abaixo_minimo, casas: ctx.casas,
			});
			return { tipo: 'P', sequencia: Number(i.sequencia), chave: Number(i.sequencia), codigo: Number(i.codigo), descricao: i.descricao || `Produto ${i.codigo}`, unidade: i.unidade || '', quantidade: numero(i.quantidade), tabela: Number(i.tabela) || 0, ...novo };
		}),
		...servicos.map((s) => {
			const preco = ctx.servico({ servico: Number(s.codigo) });
			const novo = regras.novoItem({
				atual: { ...s, quantidade: numero(s.quantidade), unitario: numero(s.unitario), desconto: numero(s.desconto) },
				preco: { ...preco, sem_preco: !(numero(preco.unitario) > 0) }, custo: custoItem.custoDoItem(base.servicos.get(Number(s.codigo))),
				precos: atualizarPrecos, custos: atualizarCustos, manter: manterSeq.has(1000 + Number(s.sequencia)), semMinimo: perm.abaixo_minimo, casas: 2,
			});
			return { tipo: 'S', sequencia: Number(s.sequencia), chave: 1000 + Number(s.sequencia), codigo: Number(s.codigo), descricao: s.descricao || `Serviço ${s.codigo}`, unidade: 'SV', quantidade: numero(s.quantidade), ...novo };
		}),
	];
	const soma = (campo) => Math.round(itens.reduce((t, i) => t + numero(i[campo]), 0) * 100) / 100;
	const liquidoAntes = soma('total_antes');
	const liquidoDepois = soma('total');
	return {
		codigo, nome: nomeDe(r), entidade: entidade(r), cliente_nome: cab.cliente_nome || '', itens,
		regras: { precos: regraPreco, custos: regraCusto }, precos: atualizarPrecos, custos: atualizarCustos,
		pode_manter: perm.alterar_unitario, sem_minimo: perm.abaixo_minimo,
		totais: {
			itens_antes: liquidoAntes, itens_depois: liquidoDepois, total_geral_antes: numero(cab.total_geral),
			// Os impostos são recalculados ao gravar: a estimativa mantém a diferença atual entre o total e os itens
			total_geral_estimado: Math.round((numero(cab.total_geral) + liquidoDepois - liquidoAntes) * 100) / 100,
			custo_antes: Math.round(itens.reduce((t, i) => t + i.custo_medio_antes * i.quantidade, 0) * 100) / 100,
			custo_depois: Math.round(itens.reduce((t, i) => t + i.custo_medio * i.quantidade, 0) * 100) / 100,
		},
		muda: itens.some((i) => i.muda_preco || i.muda_custo),
		versao: (await pedidoVersao.calcular(codigo).catch(() => null) || {}).versao || null,
	};
}

const listaCodigos = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(',')).map(codigoDe).filter((c) => c > 0))];

/** POST /pedidos_venda/atualizar_valores/previa */
module.exports.previa = async function (req, res) {
	try {
		if (!(await pode(PERM.atualizar, req))) return semPermissao(res, 'atualizar custos e valores do orçamento', PERM.atualizar);
		const b = req.body || {};
		const codigos = listaCodigos(b.codigos);
		if (!codigos.length) return res.status(422).json({ message: 'Escolha os orçamentos.', erros: ['Escolha os orçamentos.'] });
		if (codigos.length > LIMITE) return res.status(422).json({ message: `Atualize até ${LIMITE} orçamentos de cada vez.`, erros: [`Atualize até ${LIMITE} orçamentos de cada vez.`] });
		const data = [];
		const recusados = [];
		for (const codigo of codigos) {
			const { r, erro } = await registroVisivel(req, codigo);
			if (erro) { recusados.push({ codigo, motivo: erro }); continue; }
			data.push(await calcular(req, r, { precos: b.precos, custos: b.custos }));
		}
		res.json({ data, recusados });
	} catch (erro) {
		console.error('Erro na prévia da atualização de custos e valores:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao calcular os custos e valores.' });
	}
};

/** Resposta capturada da rotina de gravação (que escreve direto na resposta). */
function captura() {
	return {
		statusCode: 200, corpo: null, headersSent: false,
		status(c) { this.statusCode = c; return this; },
		json(b) { this.corpo = b; this.headersSent = true; return this; },
		setHeader() { return this; },
	};
}

/** POST /pedidos_venda/atualizar_valores */
module.exports.atualizar = async function (req, res) {
	try {
		if (!(await pode(PERM.atualizar, req))) return semPermissao(res, 'atualizar custos e valores do orçamento', PERM.atualizar);
		const lista = Array.isArray((req.body || {}).registros) ? req.body.registros : [];
		if (!lista.length) return res.status(422).json({ message: 'Escolha os orçamentos.', erros: ['Escolha os orçamentos.'] });
		if (lista.length > LIMITE) return res.status(422).json({ message: `Atualize até ${LIMITE} orçamentos de cada vez.` });
		const perm = await precosVenda.permissoes(req);
		const gravacao = require('./pedido_venda_gravacao');
		const resultados = [];
		for (const pedido of lista) {
			const codigo = codigoDe(pedido && pedido.codigo);
			const { r, erro } = await registroVisivel(req, codigo);
			if (erro) { resultados.push({ codigo, ok: false, message: erro }); continue; }
			const manter = Array.isArray(pedido.manter) ? pedido.manter.map(Number).filter((n) => n > 0) : [];
			if (manter.length && !perm.alterar_unitario) {
				resultados.push({ codigo, ok: false, message: `${nomeDe(r)}: manter um preço diferente do preço do cliente exige a permissão Alterar Valor Unitário do Produto (017.61). Nada foi gravado.` });
				continue;
			}
			const calc = await calcular(req, r, { precos: pedido.precos, custos: pedido.custos, manter });
			if (!calc.muda) { resultados.push({ codigo, ok: true, message: `${nomeDe(r)}: custos e valores já estão atualizados.`, sem_mudanca: true }); continue; }
			const produtos = calc.itens.filter((i) => i.tipo === 'P');
			const servicos = calc.itens.filter((i) => i.tipo === 'S');
			const corpo = {
				versao: pedido.versao,
				produtos: produtos.map((i) => ({ sequencia: i.sequencia, produto: i.codigo, quantidade: i.quantidade, unitario: i.unitario, desconto: i.desconto, tabela: i.tabela })),
				servicos: servicos.map((i) => ({ sequencia: i.sequencia, servico: i.codigo, quantidade: i.quantidade, unitario: i.unitario, desconto: i.desconto })),
			};
			const subReq = Object.assign(Object.create(req), { params: { id: String(codigo) }, body: corpo });
			const saida = captura();
			const mudou = calc.itens.filter((i) => i.muda_preco).length;
			await gravacao.atualizarValores(subReq, saida, {
				permissao: PERM.atualizar,
				descricao: `custos e valores atualizados (${mudou} ${mudou === 1 ? 'item com preço novo' : 'itens com preço novo'}${calc.custos ? ', custos do cadastro' : ''})`,
				parcelas: async (total, transaction) => {
					const atuais = await consultar(`SELECT PARCELA parcela, VALOR valor, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') vencimento, TIPO_RECEB tipo_receb
						FROM ${P()}_principal.par_orca WHERE ORCAMENTO = :codigo ORDER BY PARCELA`, { codigo }, transaction);
					if (!atuais.length) return null;
					return regras.parcelasProporcionais(atuais.map((p) => ({ parcela: Number(p.parcela), valor: numero(p.valor), vencimento: p.vencimento, tipo_receb: Number(p.tipo_receb) || 0 })), total);
				},
				depoisDeGravar: calc.custos ? async (transaction) => {
					for (const i of produtos) {
						await executar(`UPDATE ${P()}_principal.pro_orca SET CUSTO_MEDIO = :cm, ULT_CUSTO = :uc WHERE ORCAMENTO = :codigo AND SEQUENCIA = :s`,
							{ cm: i.custo_medio, uc: i.ult_custo, codigo, s: i.sequencia }, transaction);
					}
					for (const i of servicos) {
						await executar(`UPDATE ${P()}_principal.ser_orca SET CUSTO_MEDIO = :cm, ULT_CUSTO = :uc WHERE ORCAMENTO = :codigo AND SEQUENCIA = :s`,
							{ cm: Math.round(i.custo_medio * 100) / 100, uc: Math.round(i.ult_custo * 100) / 100, codigo, s: i.sequencia }, transaction);
					}
				} : null,
			});
			const c = saida.corpo || {};
			resultados.push({
				codigo, ok: saida.statusCode === 200, status: saida.statusCode, message: c.message || '', erros: c.erros || [], versao: c.versao || null,
				total_geral: c.total_geral,
			});
		}
		const ok = resultados.filter((x) => x.ok).length;
		res.json({
			message: ok === resultados.length ? (ok === 1 ? resultados[0].message : `${ok} registros atualizados.`) : `${ok} de ${resultados.length} registros atualizados.`,
			resultados,
		});
	} catch (erro) {
		console.error('Erro ao atualizar custos e valores:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao atualizar os custos e valores.' });
	}
};

module.exports.PERM = PERM;
