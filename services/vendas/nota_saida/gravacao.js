const db_principal = require('../../../databases/sq_principal');
const b = require('../../financeiro/baixa/banco');
const Faturamento = require('../../../models/financeiro/faturamentos');
const Produto = require('../../../models/compra/produto');
const Transacoes = require('../../../models/geral/transacoes');
const nucleo = require('../../financeiro/nota_nucleo');
const tributacaoNota = require('../../fiscal/tributacao/nota');
const { ErroCalculo } = require('../../fiscal/tributacao/contexto');
const agrupamento = require('../../financeiro/agrupamento');
const rateio = require('../../financeiro/rateio');
const tetoGastos = require('../../financeiro/teto_gastos');
const credito = require('../../financeiro/baixa/credito');
const creditoFornecedor = require('../../financeiro/baixa/credito_fornecedor');
const composicaoDespesa = require('../composicao_despesa');
const { gravarComposicao } = require('./composicao');
const rastreabilidade = require('../../financeiro/rastreabilidade_nfe');
const dadosVeiculo = require('../../financeiro/dados_veiculo_nfe');
const auditoria = require('../../../utils/auditoria');
const nucleoSaida = require('../nota_saida_nucleo');
const contaCorrenteVendedor = require('../conta_corrente_vendedor/faturamento');
const { conferir, ErroNotaSaida, pode } = require('./conferencia');
const regras = require('./regras');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Gravação da nota de saída manual (POST /faturamentos/saida), etapa 2 do faturamento de saída (decisões de 05/12/2026,
 * docs/faturamento_saida/02_nota_saida_manual.md). Tudo numa transação (decisão 3): conferência completa (422 com a
 * lista, 403 com a permissão que falta), crédito do cliente (409; libera 031.08), número pela série (409 repetido),
 * cad_nf, vendedores, produtos pela rotina única de estoque com o setor do item (lotes inclusive), serviços, outras
 * despesas, tributos pelo serviço único, títulos a receber (com responsável financeiro) ou contas a pagar com rateio,
 * crédito/débito ou título pela GERA_CREDITO da transação, notas referenciadas (fatur_refer), origem da devolução
 * marcada DEVOLVIDA, exportação (dados_exportacao, drawback, moeda), comissões, datas de compra e auditoria.
 * A transmissão fica fora (a tela chama depois). ERRO_GRAV = 'N'.
 */

const { num, texto, sn, arred } = regras;
const MODELO_NOME = { 55: 'NF-e', 65: 'NFC-e', 99: 'NFS-e', '01': 'não fiscal' };

/** Lança 403 (primeira permissão que falta) ou 422 (todos os problemas) da conferência. */
function exigirConferencia(r) {
	if (r.faltando.length) {
		const p = r.faltando[0];
		throw new ErroNotaSaida(403, `Sem permissão para ${p.acao}.`, [`Sem permissão para ${p.acao}.`], { permissao: { codigo: p.codigo, nome: p.nome } });
	}
	if (r.erros.length) throw new ErroNotaSaida(422, r.erros.join(' '), r.erros);
}

/**
 * Bloqueio de venda do cliente (núcleo comum, como o faturar pedido); libera quem tem 031.08 ou é supervisor. Como no desktop
 * (NF.pas l. 29585), só os itens aprovados são conferidos: cortesia, garantia e repasse direto não pedem
 * liberação (o bloqueio do grupo do cliente vale sempre).
 */
async function conferirCredito(c, { req, transaction }) {
	const produtos = c.produtos.filter(regras.aprovado);
	const servicos = c.servicos.filter(regras.aprovado);
	if (!c.dest || c.dest.tipo !== 'C' || c.tipo !== 'V') return null;
	const totalProd = c.produtos.reduce((s, p) => s + p.bruto, 0);
	const descProd = c.produtos.reduce((s, p) => s + p.desconto, 0);
	const totalServ = c.servicos.reduce((s, x) => s + x.bruto, 0);
	const descServ = c.servicos.reduce((s, x) => s + x.desconto, 0);
	const entrada = {
		pedido: 0, cliente: c.dest.codigo, redeGrupo: num(c.dest.redeGrupo), centroCusto: c.n.depart, empresa: c.n.filial,
		formaPagamento: num(c.forma), vendedores: c.vendedores,
		itens: produtos.map((p) => ({ produto: p.produto, tabela: p.tabela || c.tabela, permuta: 'N' })),
		total: arred(totalProd - descProd + totalServ - descServ),
		descontoProdutosPct: totalProd ? arred((descProd * 100) / totalProd) : 0,
		descontoServicosPct: totalServ ? arred((descServ * 100) / totalServ) : 0,
		servicos: servicos.map((x) => x.servico), soGrupo: !produtos.length && !servicos.length,
	};
	try {
		const permissao = (c.permissoes && c.permissoes.liberarVenda) || regras.PERMISSOES.liberarVenda;
		const autorizado = !!(c.perfil && c.perfil.liberadas && c.perfil.liberadas.has(permissao.codigo));
		return await nucleoSaida.conferirCredito({ entrada, req, transaction, permissao, liberar: c.n.liberarCredito || autorizado, autorizado });
	} catch (e) {
		if (e instanceof nucleoSaida.ErroCredito) throw new ErroNotaSaida(409, e.message, e.erros, e.extra);
		throw e;
	}
}

/** Colunas do cabeçalho fora do model (transporte, volumes, devolução, moeda, exportação...) */
function extrasCabecalho(c, { numero }) {
	const n = c.n;
	const o = c.outrasDespesas;
	return {
		FRETE: n.frete || undefined, TRANSPORTADORA: n.transportadora || undefined, PLACA_VEICULO: n.placa || undefined,
		ESTADO_VEICULO: n.ufPlaca || undefined, RNTC_VEICULO: n.rntc || undefined,
		QUANTIDADE: n.volumes.quantidade || undefined, ESPECIE: n.volumes.especie || undefined, MARCA: n.volumes.marca || undefined,
		NUMERO: n.volumes.numero || undefined, PESO_BRUTO: n.volumes.pesoBruto || undefined, PESO_LIQUIDO: n.volumes.pesoLiquido || undefined,
		VALOR_FRETE: arred(n.valorFrete), VALOR_SEGURO: arred(n.valorSeguro),
		VALOR_OUTRAS_DESPESAS: o ? arred(o.outras) : 0, DESP_ADUAN: o ? arred(o.aduaneira) : 0, IOF: o ? arred(o.iof) : 0,
		NF_DEVOLVIDA: c.origem ? num(c.origem.CODIGO) : undefined,
		ID_MOEDA: n.moeda ? n.moeda.id : undefined, indice_moeda: n.moeda ? n.moeda.indice : undefined,
		ADIC_FINANCEIRO: n.adicional ? arred(n.adicional) : undefined,
		FORMA_PAGAMENTO: c.forma || undefined, TABELA: c.tabela || undefined,
		ID_PROJETO: n.projeto || undefined, ID_ATIVIDADE: n.atividade || undefined,
		PARA_CONSUMO: n.consumidorFinal || undefined, INDICADOR_PRESENCA: n.presenca === null ? undefined : n.presenca,
		DADOS5: n.dadosAdicionais || undefined, CODIGO_IBGE_CLI_FOR: num(c.dest.ibge) || undefined,
		SUBTR_ISSQN: c.servicos.length ? (n.subtrairIss ? 'S' : 'N') : undefined,
		COMPETENCIA: undefined, ERRO_GRAV: 'N', NUMERO_NF: numero,
		// Colunas do perfil (SAX PDV: caixa, situação da separação)
		...((c.perfil && c.perfil.colunasCabecalho) || {}),
	};
}

/** Itens de produto pela rotina única de estoque (setor do item, inclusive nos lotes) e as colunas extras do item. */
async function gravarProdutos(t, { c, nf, req, hoje }) {
	const avisos = [];
	if (!c.produtos.length) return avisos;
	const trModelo = await Transacoes.findOne({ where: { codigo: num(c.tr.CODIGO), filial: c.n.filial }, transaction: t });
	// Complementar: só valores, nunca mexe no estoque
	const transacao = c.complementar ? { ...(trModelo.get ? trModelo.get({ plain: true }) : trModelo), mov_estoque: 'NNNNNNNNNN', mov_saldo: 'N' } : trModelo;
	// Leitura só do cadastro: o modelo é do banco público (outra conexão), sem a transação da nota (como no faturar pedido)
	const modelos = new Map((await Produto.findAll({ where: { codigo: [...new Set(c.produtos.map((p) => p.produto))] } })).map((x) => [num(x.codigo), x]));
	const indiceCusto = num(c.par.INDICE) || 1;
	// Cortesia, garantia ou repasse direto que a transação não tira do estoque: o movimento fica gravado sem mexer no saldo
	const semEstoque = { ...(transacao.get ? transacao.get({ plain: true }) : transacao), mov_estoque: 'NNNNNNNNNNNN' };
	for (const [indice, p] of c.produtos.entries()) {
		const item = {
			produto: modelos.get(p.produto), produtoId: p.produto, quantidade: p.quantidade, unitario: p.unitario, desconto: p.desconto,
			total: p.bruto, cfop: p.cfop, numero: p.numero, lotes: p.movimenta ? p.lotes : undefined, unid: p.unid,
			tributosDigitados: p.tributosDigitados, rastro: p.rastro, veiculo: p.veiculo, ...(p.custo !== null ? { custoInformado: p.custo } : {}),
			// Colunas extras do item, gravadas pela rotina única no INSERT do movimento (só as que o banco tem)
			colunasSeExistirem: {
				CODIGO_DRAWBACK: p.drawback || undefined, CODIGO_NF_REFERENCIADA: p.origem && p.origem.nota ? p.origem.nota : undefined,
				ID_MOEDA: c.n.moeda ? c.n.moeda.id : undefined, indice_moeda: c.n.moeda ? c.n.moeda.indice : undefined,
				COMPLEMENTO: p.complemento || undefined, PRECO_TABELA: p.precoTabela || undefined, COD_TABELA: p.precoTabela ? num(p.tabela || c.tabela) || undefined : undefined, ORDEM_COMPRA: p.ordemCompra || undefined,
				COD_PROD_CLIE: p.codigoCliente || undefined, STATUS: p.situacao,
				...(p.creditoPresumido ? {
					CODIGO_CREDITO_PRESUMIDO: p.creditoPresumido.codigo, PERCENTUAL_CREDITO_PRESUMIDO: p.creditoPresumido.percentual, VALOR_CREDITO_PRESUMIDO: p.creditoPresumido.valor,
				} : {}),
				...(c.perfil && c.perfil.colunasItem ? c.perfil.colunasItem(p) : {}),
			},
		};
		const g = await nucleo.gravarItem({
			nf, item, indice, transacao: p.regraSituacao.estoque ? transacao : semEstoque, setor: p.setor, hoje, transaction: t, req, filial: c.n.filial, casasQtde: c.casasQtde, indiceCusto,
			fornecedor: c.n.cliFor === 'F' ? c.n.codigoCliFor : 0, despesas: c.outrasDespesas ? c.outrasDespesas.itens[indice] : null,
		});
		avisos.push(...g.avisos);
	}
	return avisos;
}

async function gravarServicos(t, { c, nf, hoje }) {
	for (const [indice, s] of c.servicos.entries()) {
		await nucleoSaida.colunas.inserir(t, b.PRI, 'mvto_servicos', {
			CHAVE_MVTO: nf.codigo, ITEM: indice + 1, SERVICO: s.servico, COMPLEMENTO: s.complemento, QUANTIDADE: s.quantidade,
			VALOR_UNITARIO: s.unitario, VALOR_DESCONTO: s.desconto, TOTAL: arred(s.bruto - s.desconto), DATA_MVTO: c.dataEmissao || hoje.data,
			CFOP: s.cfop || undefined, CUSTO_MEDIO: s.custo !== null ? arred(s.custo) : (num(s.cad.CUSTO_MEDIO) || undefined), ULT_CUSTO: s.custo !== null ? arred(s.custo) : undefined, CANCELADA: 'N', VEIO_PED: 'N', STATUS: s.situacao,
		});
	}
}

/**
 * Dados da NFS-e no cabeçalho (cad_nf), que o cálculo dos tributos não grava: item da lista de serviço, tributação do
 * município, responsável pela retenção do ISS. Vêm da regra de ISS; sem item na regra, vale o do cadastro do serviço, com a
 * tributação do município quando o item só tem uma. Devolve os avisos do que falta (só para a série de NFS-e).
 */
async function gravarDadosNfse(t, { c, chave, resultado }) {
	const calculados = resultado && resultado.servicos;
	if (!c.servicos.length || !calculados) return [];
	const cab = (calculados.totais && calculados.totais.issCabecalho) || {};
	const itemRegra = num(cab.itemListaServico);
	const daRegra = calculados.itens.find((i) => i.considerado && i.iss && num(i.iss.itemListaServico) === itemRegra && itemRegra > 0);
	const item = itemRegra || num((c.servicos.find((s) => num(s.cad.CODIGO_LISTA_SERVICO)) || { cad: {} }).cad.CODIGO_LISTA_SERVICO);
	let tributacao = num(cab.tributacaoMunicipioId);
	if (item && !tributacao) {
		const l = await b.consultar(`SELECT ID FROM ${b.PRI()}.tributacao_municipio WHERE CODIGO_SERVICO_ID = :item LIMIT 2`, { item }, t);
		if (l.length === 1) tributacao = num(l[0].ID);
	}
	const comIss = calculados.itens.filter((i) => i.considerado && i.iss && num(i.iss.valor) > 0);
	const retidos = comIss.filter((i) => num(i.iss.retido) > 0);
	const avisos = [];
	if (retidos.length && retidos.length < comIss.length) avisos.push('Só parte dos serviços retém o ISS, e a NFS-e tem um único responsável pela retenção: a nota ficou com o tomador como responsável.');
	await nucleoSaida.colunas.atualizar(t, b.PRI, 'cad_nf', {
		ITEM_SERVICO: item || undefined, TRIBUTACAO_MUNICIPIO_ID: tributacao || undefined, RESP_RETENCAO_ISS: retidos.length ? 'T' : 'P',
		CODIGO_SERVICO_MUNICIPIO: texto(daRegra && daRegra.iss.codigoServicoMunicipio) || undefined,
		CODIGO_BENEFICIO_MUNICIPIO: texto(daRegra && daRegra.iss.codigoBeneficioMunicipio) || undefined,
		SITUACAO_ISS_LONDRINA: daRegra ? texto(cab.situacaoIssLondrina) || undefined : undefined,
	}, { CODIGO: chave });
	if (texto(c.serie.MODELO) !== '99') return avisos;
	if (!item) return [...avisos, 'A NFS-e não vai ser aceita sem o item da lista de serviço: informe-o na regra de ISS ou no cadastro do serviço.'];
	if (!tributacao) return [...avisos, 'A NFS-e não vai ser aceita sem a tributação do município: informe-a na regra de ISS (o item da lista de serviço tem mais de uma ou nenhuma).'];
	return avisos;
}

/** Parcelas do financeiro: as digitadas ou as da forma de pagamento (com a conferência da 031.19 e da soma). */
async function parcelasDoFinanceiro(c, { total, cab, req }) {
	// SAX PDV: as parcelas saem do pagamento informado na estação (à vista e a prazo), já com o total da nota calculado
	if (c.perfil && c.perfil.parcelas) {
		const parcelas = await c.perfil.parcelas({ total, c });
		const semTipo = regras.parcelasSemTipo(parcelas, c.receber);
		if (semTipo.length) throw new ErroNotaSaida(422, semTipo.join(' '), semTipo);
		return parcelas;
	}
	const extras = {
		frete: num(cab.VALOR_FRETE), seguro: num(cab.VALOR_SEGURO), outras: num(cab.VALOR_OUTRAS_DESPESAS), st: num(cab.VALOR_ICMS_SUB),
		ipi: num(cab.VALOR_IPI), icmsRecolhido: num(cab.VALOR_ICMS_REC),
	};
	const tipoPadrao = c.dest.tipo === 'C' ? num(c.dest.tipoRecebimento) : 0;
	const geradas = c.formaReg ? regras.parcelasDaForma({
		total, forma: c.formaReg, base: c.dataEmissao, cobrancaFrete: c.empresa && c.empresa.COBRANCA_FRETE, extras, tipo: tipoPadrao,
	}) : [];
	const informadas = c.n.parcelas && c.n.parcelas.length ? c.n.parcelas.map((p) => ({ ...p, tipo: p.tipo || tipoPadrao })) : null;
	const permVencimentos = c.permissoes ? c.permissoes.vencimentos : regras.PERMISSOES.vencimentos;
	if (permVencimentos && informadas && c.receber && c.formaReg && regras.parcelasAlteradas(informadas, geradas) && !(await pode(permVencimentos, req))) {
		const p = permVencimentos;
		throw new ErroNotaSaida(403, 'Sem permissão para alterar os vencimentos ou valores das parcelas da forma de pagamento.',
			['Sem permissão para alterar os vencimentos ou valores das parcelas da forma de pagamento.'], { permissao: { codigo: p.codigo, nome: p.nome } });
	}
	const parcelas = informadas || geradas;
	const semTipo = regras.parcelasSemTipo(parcelas, c.receber);
	if (semTipo.length) throw new ErroNotaSaida(422, semTipo.join(' '), semTipo);
	const soma = arred(parcelas.reduce((s, p) => s + p.valor, 0));
	if (Math.abs(soma - total) >= 0.01) {
		const msg = `A soma das parcelas (R$ ${soma.toFixed(2).replace('.', ',')}) é diferente do total a cobrar da nota (R$ ${total.toFixed(2).replace('.', ',')}).`;
		throw new ErroNotaSaida(422, msg, [msg]);
	}
	return parcelas;
}

/** Contas a pagar (destinatário fornecedor), como a nota de entrada, com o rateio de cada parcela (115.21) e o teto. */
async function gravarContasPagar(t, { c, nf, parcelas, req, hoje }) {
	await tetoGastos.exigir(req, parcelas.map((p) => ({ plano: c.plano, centro: c.n.depart, projeto: c.n.projeto, atividade: 0, competencia: hoje.competencia, valor: p.valor })));
	const { gravarParcelas } = require('../../financeiro/faturamento_entrada');
	const gravadas = await gravarParcelas({
		nf, transaction: t, hoje, origemApp: false, corpo: { depart: c.n.depart },
		dados: {
			parcelas: parcelas.map((p) => ({ valor: p.valor, vencimento: p.vencimento, parcela: p.parcela, historico: regras.historicoDaParcela(c.n.historicos, p.parcela), tipo_pagamento: p.tipo, id_projeto: c.n.projeto, documento: `${texto(c.serie.NOME)}-` })),
			filial: c.n.filial, codigoCliFor: c.n.codigoCliFor, vendedor: c.vendedores[0] || 0, centroCusto: c.plano, serie: num(c.serie.CODIGO),
		},
	});
	const logs = [];
	for (const [i, g] of gravadas.entries()) {
		const linhas = parcelas[i].rateio;
		if (linhas && linhas.length) {
			const r = await rateio.salvar(t, { tipo: 'P', codigo: g.codigo, linhas, usuario: num(req && req.userId) });
			logs.push(r.log);
		}
	}
	return { titulos: gravadas.map((g) => ({ codigo: g.codigo, fornecedor: g.fornecedor, parcela: g.parcela, valor: num(g.valor), vencimento: g.vencimento, documento: g.documento })), logs };
}

/** Crédito/débito ou título pela GERA_CREDITO da transação (NF.pas l. 35197-35300), com o histórico do desktop. */
async function gravarCredito(t, { c, nf, numero, total, hoje, parcelas }) {
	const doc = `${texto(c.serie.NOME)}-${String(numero).padStart(9, '0')}`;
	const quem = c.n.cliFor === 'F' ? 'Fornecedor' : 'Cliente';
	const sufixo = `; ${quem}: ${c.dest.codigo}/${c.dest.nome}`;
	if (c.geraCredito === 'CREDITO' || c.geraCredito === 'DEBITO') {
		const tipo = c.geraCredito === 'CREDITO' ? 'C' : 'D';
		const historico = `${tipo === 'C' ? 'Crédito' : 'Débito'} referente ao Faturamento ${doc}${sufixo}`;
		if (c.n.cliFor === 'F') await creditoFornecedor.lancar(t, { fornecedor: c.dest.codigo, valor: total, data: hoje.data, historico, tipo });
		else await credito.lancar(t, { cliente: c.dest.codigo, valor: total, data: hoje.data, historico, tipo, caracteristica: texto(c.tr.CARAC_CREDITO).toUpperCase() === 'E' ? 'E' : 'N', notaId: nf });
		return [];
	}
	const vencimento = (parcelas[0] && parcelas[0].vencimento) || c.dataEmissao;
	if (c.geraCredito === 'CONTA_RECEBER') {
		return nucleoSaida.gravarTitulosReceber(t, {
			filial: c.n.filial, cliente: c.dest.codigo, responsavel: 0, nota: nf, numero, serie: c.serie, plano: c.plano, depart: c.n.depart,
			vendedor: c.vendedores[0] || 0, historico: `Crédito/recebimento do faturamento ${doc}`, projeto: c.n.projeto, atividade: c.n.atividade,
			moeda: c.n.moeda && c.n.moeda.id, indiceMoeda: c.n.moeda && c.n.moeda.indice, empresa: c.empresa, hoje, parcelas: [{ parcela: 1, valor: total, vencimento, tipo_recebimento: (parcelas[0] && parcelas[0].tipo) || num(c.dest.tipoRecebimento) }],
		});
	}
	if (c.geraCredito === 'CONTA_PAGAR') {
		const { gravarParcelas } = require('../../financeiro/faturamento_entrada');
		const g = await gravarParcelas({
			nf: { codigo: nf, numero_nf: numero }, transaction: t, hoje, origemApp: false, corpo: { depart: c.n.depart },
			dados: { parcelas: [{ valor: total, vencimento, parcela: 1, documento: `${texto(c.serie.NOME)}-` }], filial: c.n.filial, codigoCliFor: c.dest.codigo, vendedor: 0, centroCusto: c.plano, serie: num(c.serie.CODIGO) },
		});
		return g.map((x) => ({ codigo: x.codigo, fornecedor: x.fornecedor, parcela: 1, valor: num(x.valor), vencimento: x.vencimento, documento: x.documento }));
	}
	return [];
}

/**
 * Grava a nota. corpo: ver regras.normalizar (e o Swagger de POST /faturamentos/saida).
 * Devolve { nota, numero, serie, total, titulos, transmitir_automatico, credito_liberado, avisos }.
 * opcoes.perfil: quem grava (padrão a tela Nota de saída; o SAX PDV passa o dele, ver conferencia.permissoesDoPerfil).
 * opcoes.aoGravar(t, { nota, numero, serie, total, titulos, c, hoje }): o que o perfil grava junto, na mesma transação
 * (o retorno vai em `extra` na resposta; um erro desfaz a nota inteira).
 */
/**
 * opcoes: { req, notaDebito, perfil, aoGravar }. notaDebito ({ aoGravar(t, { nota, numero, serie, total }) }) é só da emissão da nota de débito
 * de pagamento antecipado (services/vendas/nota_debito_antecipacao/emissao.js): conferência própria (ver conferir) e,
 * sem bloqueio de venda, comissões e datas de compra; aoGravar roda na mesma transação (a pendência vira EMITIDA).
 */
async function gravar(corpo, { req, notaDebito = null, perfil = null, aoGravar = null } = {}) {
	const n = regras.normalizar(corpo);
	const executar = () => db_principal.transaction(async (t) => {
		const hoje = nucleo.hojeLocal();
		const r = await conferir(n, { req, transaction: t, hoje, notaDebito: !!notaDebito, perfil });
		exigirConferencia(r);
		const { c } = r;
		await travaFiscal.exigirNovos({ filial: n.filial, serie: c.serie.CODIGO, data: c.dataEmissao }, 'incluir a nota', (m) => new ErroNotaSaida(409, m, [m]), t);
		const avisos = [...r.avisos];
		const cred = c.notaDebito ? null : await conferirCredito(c, { req, transaction: t });
		avisos.push(...nucleoSaida.avisosCredito(cred));

		let numeracao;
		try {
			// SAX PDV em contingência (etapa 7b): o número já foi dado pela estação, sem conexão, e está no documento entregue
			numeracao = perfil && perfil.numeroFixo
				? await nucleo.numeroFixoDaSerie({ serie: num(c.serie.CODIGO), numero: perfil.numeroFixo }, { transaction: t })
				: await nucleo.numeroDaSerie({ serie: num(c.serie.CODIGO), informado: n.numeroNf, cliFor: n.cliFor, codigoCliFor: n.codigoCliFor }, { transaction: t });
		} catch (e) {
			if (e instanceof nucleo.ErroNumeracao) throw new ErroNotaSaida(e.status, e.message, [e.message]);
			throw e;
		}
		const numero = numeracao.numero;
		const usuario = num(req && req.userId);
		const d = c.dest;
		const nf = await Faturamento.create({
			filial: n.filial, serie: num(c.serie.CODIGO), transacao: num(c.tr.CODIGO), cli_for: n.cliFor, codigo_cli_for: d.codigo, numero_nf: numero,
			data_cadastro: hoje.data, data_emissao: c.dataEmissao, dt_saida_entrada: c.dataEmissao, hora_saida_entrada: hoje.hora, situacao_nfe: 'N',
			depart: n.depart || num(c.tr.DEPART), centro_custo: c.plano, vendedor_id: c.vendedores[0] || usuario, usuario_faturamento_id: usuario || null,
			pedido: 0, observacoes: n.observacoes, endereco_cli_for: texto(d.endereco), numero_cli_for: texto(d.numero), complemento_cli_for: texto(d.complemento),
			bairro_cli_for: texto(d.bairro), cidade_cli_for: texto(d.cidade), estado_cli_for: d.estado, cep_cli_for: texto(d.cep) || '00000-000',
			base_icms: 0, valor_icms: 0, total_nf: 0, val_prod_manip: 0,
		}, { transaction: t });
		const chave = num(nf.codigo);
		await nucleoSaida.colunas.atualizar(t, b.PRI, 'cad_nf', extrasCabecalho(c, { numero }), { CODIGO: chave });
		if (c.outrasDespesas) await composicaoDespesa.gravarNaNota(chave, c.outrasDespesas.despesas, { transaction: t });
		await nucleoSaida.gravarVendedores(t, chave, c.vendedores);

		const notaGravada = { codigo: chave, numero_nf: numero, dt_saida_entrada: c.dataEmissao };
		avisos.push(...await gravarProdutos(t, { c, nf: notaGravada, req, hoje }));
		await gravarComposicao(t, { c, nota: chave });
		await gravarServicos(t, { c, nf: notaGravada, hoje });

		let tributos;
		try {
			tributos = await tributacaoNota.gravarTributos(chave, {
				transaction: t, tributosProdutos: new Map(c.produtos.map((p, i) => [i + 1, p.tributosGrupos])),
				ibscbsProdutos: new Map(c.produtos.map((p, i) => [i + 1, p.ibscbs])),
				tributosServicos: new Map(c.servicos.map((s, i) => [i + 1, s.tributosDigitados ? s.tributos : null])),
			});
		} catch (e) {
			if (!(e instanceof ErroCalculo)) throw e;
			const lista = (e.detalhes && e.detalhes.length ? e.detalhes : [e.message]).map((x) => `Impostos: ${x}`);
			throw new ErroNotaSaida(422, lista.join(' '), lista);
		}
		avisos.push(...(tributos.avisos || []));
		avisos.push(...await gravarDadosNfse(t, { c, chave, resultado: tributos.resultado }));
		const total = arred(tributos.total);

		// Drawback só nos CFOPs 7.127/7.211 (CFOP final do item, depois do cálculo)
		if (c.produtos.some((p) => p.drawback)) {
			const cfops = new Map((await b.consultar(`SELECT ITEM, CFOP FROM ${b.PRI()}.mvto_produtos WHERE CHAVE_MVTO = :chave AND TIPO = 'F'`, { chave }, t)).map((l) => [num(l.ITEM), l.CFOP]));
			const erros = regras.conferirDrawback(c.produtos.map((p, i) => ({ numero: p.numero, drawback: p.drawback, cfop: cfops.get(i + 1) })));
			if (erros.length) throw new ErroNotaSaida(422, erros.join(' '), erros);
		}

		// Financeiro
		const [cab] = await b.consultar(`SELECT * FROM ${b.PRI()}.cad_nf WHERE CODIGO = :chave`, { chave }, t);
		const produtosLiquido = arred(c.produtos.reduce((s, p) => s + p.bruto - p.desconto, 0));
		const servicosLiquido = arred(c.servicos.reduce((s, x) => s + x.bruto - x.desconto, 0));
		const aCobrar = regras.totalDasParcelas(total, { totalNf: c.tr.TOTAL_NF, produtosLiquido, servicosLiquido });
		let titulos = [];
		let parcelas = [];
		const logsRateio = [];
		if (c.geraFinanceiro && aCobrar > 0) {
			parcelas = await parcelasDoFinanceiro(c, { total: aCobrar, cab, req });
			if (c.receber) {
				titulos = await nucleoSaida.gravarTitulosReceber(t, {
					filial: n.filial, cliente: d.codigo, responsavel: n.responsavel, nota: chave, numero, serie: c.serie, plano: c.plano,
					depart: n.depart || num(c.tr.DEPART), vendedor: c.vendedores[0] || 0, historico: n.observacoes.slice(0, 200), projeto: n.projeto,
					atividade: n.atividade, moeda: n.moeda && n.moeda.id, indiceMoeda: n.moeda && n.moeda.indice, empresa: c.empresa, hoje,
					parcelas: parcelas.map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo_recebimento: p.tipo, historico: regras.historicoDaParcela(n.historicos, p.parcela) || undefined })),
				});
			} else {
				const g = await gravarContasPagar(t, { c, nf: notaGravada, parcelas, req, hoje });
				titulos = g.titulos;
				logsRateio.push(...g.logs);
			}
		}
		if (c.geraCredito !== 'NAO_GERAR' && total > 0) titulos.push(...await gravarCredito(t, { c, nf: chave, numero, total, hoje, parcelas }));

		// Referenciadas (a origem da devolução também, para a NF-e), origem DEVOLVIDA e exportação
		const refs = [...new Set([...(c.origem ? [num(c.origem.CODIGO)] : []), ...n.referenciadas])];
		for (const ref of refs) await b.executar(`INSERT INTO ${b.PRI()}.fatur_refer (REFERENCIADOR, REFERENCIADO) VALUES (:nota, :ref)`, { nota: chave, ref }, t);
		if (c.origem) await b.executar(`UPDATE ${b.PRI()}.cad_nf SET DEVOLVIDA = 'S' WHERE CODIGO = :origem`, { origem: num(c.origem.CODIGO) }, t);
		if (c.exportacao) {
			await b.executar(`INSERT INTO ${b.PRI()}.dados_exportacao (FATUR, LOCAL_EMBARQUE, UF_EMBARQUE) VALUES (:nota, CONVERT(:local USING latin1), :uf)`,
				{ nota: chave, local: n.exportacao.localEmbarque, uf: n.exportacao.ufEmbarque }, t);
		}

		// Venda para cliente: comissões na mesma transação (decisão 3) e datas de compra
		let comissoes = null;
		if (c.tipo === 'V' && d.tipo === 'C' && !c.notaDebito) {
			comissoes = (await nucleoSaida.gerarComissoes({ notas: [chave], req, transaction: t })).resultado;
			await nucleoSaida.datasDeCompra(t, { cliente: d.codigo, total, hoje, atualizaRede: sn(c.par.ATUALIZA_DATA_COMPRA_REDE_GRUPO) });
		}

		// Conta corrente do vendedor na transação da nota (a nota de débito de pagamento antecipado não é venda)
		const contaCorrente = c.notaDebito ? null : await contaCorrenteVendedor.lancar(t, { nota: chave });
		if (contaCorrente) avisos.push(...contaCorrente.avisos);

		const extra = aoGravar ? await aoGravar(t, { nota: chave, numero, serie: c.serie, total, titulos, c, hoje }) : null;

		const nomeSerie = texto(c.serie.NOME);
		if (notaDebito && typeof notaDebito.aoGravar === 'function') {
			await notaDebito.aoGravar(t, { nota: chave, numero, serie: { codigo: num(c.serie.CODIGO), nome: nomeSerie }, total });
		}
		const entidade = (perfil && perfil.entidade) || 'Nota de saída';
		const permLiberar = (c.permissoes && c.permissoes.liberarVenda) || regras.PERMISSOES.liberarVenda;
		await auditoria.registrar(req, {
			tabela: 'cad_nf', entidade, registroId: chave, acao: 'I', antes: null,
			depois: {
				numero: `${nomeSerie}-${numero}`, transacao: `${c.tr.CODIGO} - ${texto(c.tr.NOME)}`, destinatario: `${d.codigo} - ${d.nome}`,
				total, itens: c.produtos.length + c.servicos.length, situacoes: regras.descreverSituacoes(c.produtos, c.servicos), creditos_presumidos: regras.descreverCreditos(c.produtos), tributos_servicos: regras.descreverTributosServicos(c.servicos),
				ibscbs_produtos: regras.descreverIbsCbs(c.produtos), rastreabilidade: rastreabilidade.descrever(c.produtos), veiculos: dadosVeiculo.descrever(c.produtos), origem: c.origem ? `${texto(c.origem.SERIE_NOME)}-${c.origem.NUMERO_NF}` : '',
				referenciadas: refs.join(', '), credito_liberado: cred && cred.liberado ? 'Sim' : 'Não',
			},
			rotulos: {
				numero: 'Número', transacao: 'Transação', destinatario: n.cliFor === 'F' ? 'Fornecedor' : 'Cliente', total: 'Total', itens: 'Itens', situacoes: 'Situação dos itens', creditos_presumidos: 'Crédito presumido', tributos_servicos: 'Tributos digitados nos serviços',
				ibscbs_produtos: 'IBS/CBS digitado nos produtos', rastreabilidade: 'Rastreabilidade digitada', veiculos: 'Dados dos veículos',
				origem: 'Nota de origem', referenciadas: 'Notas referenciadas', credito_liberado: `Bloqueio de venda liberado (${permLiberar.codigo})`,
			},
			descricao: `${c.notaDebito ? 'nota de débito de pagamento antecipado' : entidade.toLowerCase()} ${nomeSerie}-${numero} gravada${cred && cred.liberado ? ` com o bloqueio de venda liberado (${permLiberar.codigo})` : ''}`,
		});
		return {
			resposta: {
				nota: chave, numero, serie: { codigo: num(c.serie.CODIGO), nome: nomeSerie, modelo: texto(c.serie.MODELO), tipo: MODELO_NOME[texto(c.serie.MODELO)] || '' },
				total, titulos, transmitir_automatico: sn(c.tr.TRANSMITE_SEFAZ_AUTOMATICAMENTE), credito_liberado: !!(cred && cred.liberado), comissoes: regras.contarComissoes(comissoes), avisos,
				...(extra ? { extra } : {}),
			},
			comissoes, logsRateio, contaCorrente,
		};
	});
	// Com responsável financeiro, o número do grupo dos títulos é reservado (trava nomeada, como o agrupamento)
	const r = n.responsavel ? await agrupamento.comTrava('R', executar) : await executar();
	// Depois do commit: log de usuário das comissões e dos rateios (falha não desfaz a nota)
	await nucleoSaida.registrarLogsComissoes(req, r.comissoes);
	await contaCorrenteVendedor.registrarLogs(req, r.contaCorrente || {});
	for (const log of r.logsRateio) await auditoria.registrar(req, log).catch((e) => console.error('Log do rateio', e && e.message));
	return r.resposta;
}

module.exports = { gravar, exigirConferencia, extrasCabecalho };
