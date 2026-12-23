const b = require('./baixa/banco');
const filiais = require('../../utils/filiais_usuario');
const credito = require('./baixa/credito');
const dadosNota = require('../vendas/nota_saida/dados');
const nucleoSaida = require('../vendas/nota_saida_nucleo');
const devolucao = require('../fiscal/tributacao/devolucao');
const calcDevolucao = require('../fiscal/tributacao/calculo/devolucao');
const unidadesEstoque = require('../estoque/unidades');
const db_principal = require('../../databases/sq_principal');

/*
 * Cliente na nota de entrada (docs/nota_entrada/05_cliente_e_lote.md): devolução de venda e retorno (demonstração,
 * locação), como o NF.pas do desktop. Quem diz se a nota é de cliente é a transação (CLI_FOR).
 *   - nota de origem (cad_nf.NF_DEVOLVIDA): nota de saída da mesma empresa e do mesmo cliente (na NFC-e o cliente pode ser
 *     outro), não cancelada, com saldo a devolver em cada item; exigida com "Exige nota referenciada" (REFERENCIAR),
 *     salvo na transação que digita a chave da nota (DIGITAR_CHAVE_NF). Os impostos são os da nota de origem;
 *   - a nota de origem fica DEVOLVIDA e referenciada (fatur_refer), e os vendedores dela vão para a devolução;
 *   - GERA_CREDITO: crédito ou débito do cliente, ou título único a receber/pagar no total da nota (a pagar sai no
 *     fornecedor vinculado ao cliente, FORNECEDOR_COPIA_ID);
 *   - financeiro da transação: contas a receber do cliente; devolução (TIPO D) não gera parcelas;
 *   - comissão: o motor confere se a transação (ou a da origem) gera e lança o estorno.
 * Só vale para cli_for = 'C'. Nota de fornecedor segue como antes (contrato usado pelo aplicativo).
 * faturamento_exclusao.js desfaz tudo isto.
 */

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const maiuscula = (v) => texto(v).toUpperCase();
const sn = (v) => maiuscula(v) === 'S';
const arred = (v, casas = 2) => Math.round((num(v) + Number.EPSILON) * 10 ** casas) / 10 ** casas;
const SERIES_FISCAIS = ['55', '57', '58', '59', '65'];
const SERIES_CONSUMIDOR = ['59', '65'];

class ErroCliente extends Error {
	constructor(status, mensagem) {
		super(mensagem);
		this.status = status;
	}
}

/** A transação (linha de transacoes) usa nota de origem? E exige? Pura. */
const aceitaOrigem = (tr) => maiuscula(tr.TIPO) === 'D' || sn(tr.REFERENCIAR);
const exigeOrigem = (tr) => sn(tr.REFERENCIAR) && !sn(tr.DIGITAR_CHAVE_NF);

const nomeNota = (n) => `${texto(n.SERIE_NOME)}-${num(n.NUMERO_NF)}`;

/** Problemas da nota de origem. Pura. nota: linha de dadosNota.notas + MODELO. */
function conferirOrigem({ nota, filial, cliente, transacao, modelo }) {
	const erros = [];
	const nome = `A nota de origem ${nomeNota(nota)}`;
	if (sn(nota.CANCELADA)) erros.push(`${nome} está cancelada.`);
	if (num(nota.FILIAL) !== num(filial)) erros.push(`${nome} é de outra empresa.`);
	if (maiuscula(nota.ENT_SAI) !== 'S') erros.push(`${nome} não é de saída.`);
	const consumidor = SERIES_CONSUMIDOR.includes(texto(nota.MODELO));
	if (maiuscula(nota.CLI_FOR) !== 'C' || (num(nota.CODIGO_CLI_FOR) !== num(cliente) && !consumidor)) erros.push(`${nome} é de outro cliente.`);
	if (maiuscula(transacao.TIPO) === 'D' && SERIES_FISCAIS.includes(texto(modelo)) && !SERIES_FISCAIS.includes(texto(nota.MODELO))) {
		erros.push(`${nome} não é de série fiscal: a devolução em série fiscal só devolve nota de série fiscal.`);
	}
	return erros;
}

/**
 * Saldo e preço de cada item contra a nota de origem. Pura.
 * @param {object[]} itens itens de faturamento_entrada (numero, quantidade, unitario, unid)
 * @param {object[]} origens devolucao.carregarOrigens com quantidade 0, na mesma ordem
 * @param {boolean} travarValor transação sem "Alterar valor na devolução"
 */
function conferirItens(itens, origens, { travarValor = false } = {}) {
	const erros = [];
	const usado = new Map();
	itens.forEach((item, i) => {
		const o = origens[i] && origens[i].origem;
		if (!o) { erros.push(`Item ${item.numero}: o produto não está na nota de origem.`); return; }
		const fator = (item.unid && item.unid.fatorQtde) || 1;
		const fatorOrigem = o.fatorQtde || 1;
		const saldoBase = calcDevolucao.saldo(o).saldo * fatorOrigem - (usado.get(o.movimentoId) || 0);
		const base = item.quantidade * fator;
		if (base > saldoBase + 1e-6) {
			erros.push(`Item ${item.numero}: a quantidade passa do saldo que ainda pode ser devolvido da nota de origem (${String(arred(Math.max(0, saldoBase) / fator, 4)).replace('.', ',')}).`);
		}
		usado.set(o.movimentoId, (usado.get(o.movimentoId) || 0) + base);
		if (travarValor && Math.abs(item.unitario / fator - o.valorUnitario / fatorOrigem) * base >= 0.01) {
			erros.push(`Item ${item.numero}: a transação não permite mudar o preço na devolução. O da nota de origem é R$ ${((o.valorUnitario / fatorOrigem) * fator).toFixed(2).replace('.', ',')}.`);
		}
	});
	return erros;
}

const modeloDaSerie = async (codigo, t) => {
	const s = num(codigo) ? await dadosNota.serie(num(codigo), t) : null;
	return s ? texto(s.MODELO) : '';
};

/** Transação da empresa (como em faturamento_entrada: a da empresa ou, sem ela, a de mesmo código). */
async function lerTransacao(filial, codigo, t = null) {
	const [tr] = await b.consultar(`SELECT * FROM ${b.PRI()}.transacoes WHERE CODIGO = :codigo ORDER BY (FILIAL = :filial) DESC LIMIT 1`, { codigo: num(codigo), filial: num(filial) }, t);
	return tr || null;
}

/** Nota de origem visível para o usuário, com o modelo da série; null se não existe ou é de empresa não liberada. */
async function lerOrigem(codigo, { req, transaction = null } = {}) {
	const nota = (await dadosNota.notas([codigo], transaction)).get(num(codigo));
	if (!nota || (req && !(await filiais.liberada(req, num(nota.FILIAL))))) return null;
	return { ...nota, MODELO: await modeloDaSerie(nota.SERIE, transaction) };
}

/**
 * Confere o cliente da nota de entrada. Devolve { erros, contexto }; contexto = null quando a nota não é de cliente.
 * Com a transação do banco, a nota de origem é travada: duas devoluções ao mesmo tempo não passam do saldo.
 */
async function conferir({ corpo, filial, serie, transacaoCodigo, entSai = 'E', cliFor, cliente, itens }, { req, transaction = null } = {}) {
	const notaDevolvida = parseInt(corpo.nota_devolvida, 10) || 0;
	// Saída de cliente por POST /faturamentos (integrações) segue como antes
	if (cliFor !== 'C' || maiuscula(entSai) !== 'E') {
		return { erros: notaDevolvida ? ['A nota de origem só vale na nota de entrada de cliente.'] : [], contexto: null };
	}
	// A trava vem antes de qualquer leitura: a primeira leitura fixa a foto do banco (REPEATABLE READ) e, depois dela, a
	// transação não veria a devolução que acabou de levar o saldo
	if (transaction && notaDevolvida) await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.cad_nf WHERE CODIGO = :nota FOR UPDATE`, { nota: notaDevolvida }, transaction);
	const tr = await lerTransacao(filial, transacaoCodigo, transaction);
	const erros = [];
	if (!tr) return { erros, contexto: null }; // a transação inexistente já está na lista de problemas
	if (maiuscula(tr.CLI_FOR) !== 'C') return { erros: [`A transação ${tr.CODIGO} - ${texto(tr.NOME)} é de fornecedor: escolha uma transação de cliente.`], contexto: null };

	const dest = await dadosNota.destinatario('C', cliente, transaction);
	if (dest && !dest.ativo) erros.push(`O cliente ${dest.codigo} - ${dest.nome} está inativo.`);
	const devolucaoVenda = maiuscula(tr.TIPO) === 'D';
	const geraCredito = maiuscula(tr.GERA_CREDITO) || 'NAO_GERAR';
	const contexto = {
		tr, dest, devolucaoVenda, geraCredito, origem: null, fornecedorVinculado: 0, vendedores: [], empresa: await dadosNota.empresa(num(filial), transaction),
		geraReceber: sn(tr.GERA_FINANCEIRO) && !devolucaoVenda,
	};
	if (geraCredito === 'CONTA_PAGAR' && dest) {
		contexto.fornecedorVinculado = num(dest.linha.FORNECEDOR_COPIA_ID);
		if (!contexto.fornecedorVinculado) erros.push(`O cliente ${dest.codigo} - ${dest.nome} não tem fornecedor vinculado, e a transação gera uma conta a pagar para ele. Informe o vínculo no cadastro do cliente.`);
	}

	if (geraCredito === 'CONTA_RECEBER' && dest && !num(dest.tipoRecebimento)) {
		erros.push(`O cliente ${dest.codigo} - ${dest.nome} não tem tipo de recebimento padrão, e a transação gera uma conta a receber para ele. Informe o tipo no cadastro do cliente.`);
	}
	if (contexto.geraReceber) erros.push(...await conferirTipos(corpo.contas_pagar, dest, transaction));

	if (!notaDevolvida) {
		if (exigeOrigem(tr)) erros.push(`A transação ${tr.CODIGO} - ${texto(tr.NOME)} exige a nota de origem.`);
		return { erros, contexto };
	}
	if (!aceitaOrigem(tr)) return { erros: [...erros, `A transação ${tr.CODIGO} - ${texto(tr.NOME)} não usa nota de origem.`], contexto };
	const origem = await lerOrigem(notaDevolvida, { req, transaction });
	if (!origem) return { erros: [...erros, 'A nota de origem não foi encontrada ou é de uma empresa não liberada para você.'], contexto };
	erros.push(...conferirOrigem({ nota: origem, filial, cliente, transacao: tr, modelo: await modeloDaSerie(serie, transaction) }));
	contexto.origem = origem;
	const origens = await devolucao.carregarOrigens({ empresaId: num(filial) }, itens.map((i) => ({ produto: i.produtoId, quantidade: 0, origem: { nota: notaDevolvida, item: i.itemOrigem || 0 } })),
		{ transaction, notaOrigem: notaDevolvida });
	erros.push(...conferirItens(itens, origens, { travarValor: devolucaoVenda && !sn(tr.ALTERAR_VALOR_PRODUTO_DEVOLUCAO) }));
	// Custo do item: o da nota de origem, quando a transação pede (CUSTO_MEDIO_PRODUTO_REFERENCIAR)
	if (sn(tr.CUSTO_MEDIO_PRODUTO_REFERENCIAR)) {
		itens.forEach((item, i) => {
			const o = origens[i] && origens[i].origem;
			if (o && num(o.linha.CUSTO_MEDIO) > 0) item.custoInformado = num(o.linha.CUSTO_MEDIO) * ((item.unid && item.unid.fatorQtde) || 1);
		});
	}
	contexto.vendedores = (await b.consultar(`SELECT VENDEDOR FROM ${b.PRI()}.vend_nf WHERE COD_NF = :nota ORDER BY SEQ`, { nota: notaDevolvida }, transaction)).map((l) => num(l.VENDEDOR)).filter(Boolean);
	return { erros, contexto };
}

const tipoDaParcela = (p, dest) => parseInt((p && (p.tipo_recebimento || p.tipo_pagamento)) || 0, 10) || num(dest && dest.tipoRecebimento);

/** Tipo de recebimento de cada parcela: o informado ou o padrão do cliente; os dois lados precisam existir no cadastro. */
async function conferirTipos(parcelas, dest, transaction) {
	const lista = (Array.isArray(parcelas) ? parcelas : []).map((p) => tipoDaParcela(p, dest));
	const usados = [...new Set(lista.filter(Boolean))];
	const existentes = new Set(usados.length ? (await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.tip_rece WHERE CODIGO IN (:usados)`, { usados }, transaction)).map((l) => num(l.CODIGO)) : []);
	return lista.map((t, i) => (t && existentes.has(t) ? null : `Parcela ${i + 1}: escolha o tipo de recebimento.`)).filter(Boolean);
}

/** Endereço do cliente no cabeçalho da nota (campos do model de cad_nf). */
function enderecoDoCliente(d) {
	return {
		endereco_cli_for: texto(d.endereco), numero_cli_for: texto(d.numero), bairro_cli_for: texto(d.bairro), complemento_cli_for: texto(d.complemento),
		cidade_cli_for: texto(d.cidade), estado_cli_for: d.estado, cep_cli_for: texto(d.cep) || '00000-000',
	};
}

/** Colunas da nota lidas pelo cálculo dos impostos: grave antes de tributacaoNota.gravarTributos. */
async function gravarCabecalho(nota, c, transaction) {
	await nucleoSaida.colunas.atualizar(transaction, b.PRI, 'cad_nf', {
		NF_DEVOLVIDA: c.origem ? num(c.origem.CODIGO) : undefined,
		SOMAR_IPI_BASE_ICMS_DEVOLUCAO: c.devolucaoVenda ? (sn(c.tr.SOMAR_IPI_BASE_ICMS_DEVOLUCAO) ? 'S' : 'N') : undefined,
		CODIGO_IBGE_CLI_FOR: num(c.dest.ibge) || undefined,
	}, { CODIGO: nota });
}

/** Crédito, débito ou título único pela GERA_CREDITO, com o histórico que a exclusão da nota procura. */
async function gravarCredito({ nota, numero, total, serie, plano, filial, depart, vendedor, vencimento, tipoRecebimento, empresa, hoje, c }, transaction) {
	const doc = `${texto(serie.NOME)}-${String(numero).padStart(9, '0')}`;
	if (c.geraCredito === 'CREDITO' || c.geraCredito === 'DEBITO') {
		const tipo = c.geraCredito === 'CREDITO' ? 'C' : 'D';
		await credito.lancar(transaction, {
			cliente: c.dest.codigo, valor: total, data: hoje.data, tipo, caracteristica: maiuscula(c.tr.CARAC_CREDITO) === 'E' ? 'E' : 'N', notaId: nota,
			historico: `${tipo === 'C' ? 'Crédito' : 'Débito'} referente ao Faturamento ${doc}; Cliente: ${c.dest.codigo}/${c.dest.nome}`,
		});
		return { credito: { tipo, valor: total }, receber: [], pagar: [] };
	}
	const parcela = { parcela: 1, valor: total, vencimento: vencimento || hoje.data };
	if (c.geraCredito === 'CONTA_RECEBER') {
		const receber = await gravarReceber({ nota, numero, serie, plano, filial, depart, vendedor, empresa, hoje, c, historico: `Crédito/recebimento do faturamento ${doc}`,
			parcelas: [{ ...parcela, tipo_recebimento: tipoRecebimento || num(c.dest.tipoRecebimento) }] }, transaction);
		return { credito: null, receber, pagar: [] };
	}
	if (c.geraCredito === 'CONTA_PAGAR') {
		const { gravarParcelas } = require('./faturamento_entrada');
		const pagar = await gravarParcelas({
			nf: { codigo: nota, numero_nf: numero }, transaction, hoje, origemApp: false, corpo: { depart },
			dados: { parcelas: [{ ...parcela, documento: `${texto(serie.NOME)}-` }], filial, codigoCliFor: c.fornecedorVinculado, vendedor: 0, centroCusto: plano, serie: num(serie.CODIGO) },
		});
		return { credito: null, receber: [], pagar };
	}
	return { credito: null, receber: [], pagar: [] };
}

/** Títulos a receber do cliente (transação com financeiro que não é devolução). */
function gravarReceber({ nota, numero, serie, plano, filial, depart, vendedor, empresa, hoje, c, historico = '', projeto = 0, atividade = 0, parcelas }, transaction) {
	return nucleoSaida.gravarTitulosReceber(transaction, {
		filial, cliente: c.dest.codigo, responsavel: 0, nota, numero, serie, plano, depart, vendedor, historico, projeto, atividade, empresa: empresa || {}, hoje, parcelas,
	});
}

/** Referência e situação da nota de origem. */
async function ligarOrigem(nota, c, transaction) {
	if (!c.origem) return;
	const origem = num(c.origem.CODIGO);
	await b.executar(`INSERT INTO ${b.PRI()}.fatur_refer (REFERENCIADOR, REFERENCIADO) VALUES (:nota, :origem)`, { nota, origem }, transaction);
	await b.executar(`UPDATE ${b.PRI()}.cad_nf SET DEVOLVIDA = 'S' WHERE CODIGO = :origem`, { origem }, transaction);
}

/** Lotes/séries dos itens de uma nota: Map(item → [{ lote_serie_id, lote, serie, validade, fabricacao, quantidade }]). */
async function lotesDaNota(codigo) {
	const linhas = await b.consultar(`SELECT mls.ITEM, mls.LOTE_SERIE, TRIM(ls.LOTE) AS LOTE, TRIM(ls.SERIE) AS SERIE,
			IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), '') AS VALIDADE,
			IF(ls.DATA_FABRIC > '1900-01-01', DATE_FORMAT(ls.DATA_FABRIC, '%Y-%m-%d'), '') AS FABRICACAO, ABS(mls.QUANTIDADE) AS QUANTIDADE
		FROM ${b.PRI()}.mvto_lotes_series mls LEFT JOIN ${b.PUB()}.lotes_series ls ON ls.CODIGO = mls.LOTE_SERIE
		WHERE mls.CHAVE_MVTO = :codigo AND mls.TIPO = 'F' ORDER BY mls.ITEM, mls.CODIGO`, { codigo });
	const mapa = new Map();
	for (const l of linhas) {
		const lista = mapa.get(num(l.ITEM)) || [];
		lista.push({ lote_serie_id: num(l.LOTE_SERIE), lote: texto(l.LOTE), serie: texto(l.SERIE), validade: l.VALIDADE || '', fabricacao: l.FABRICACAO || '', quantidade: num(l.QUANTIDADE) });
		mapa.set(num(l.ITEM), lista);
	}
	return mapa;
}

/** GET /faturamentos/entrada/devolucao/:nota: o que a nota de origem leva para a nota de entrada (só leitura). */
async function itensDaOrigem(req) {
	const codigo = num(req.params.nota);
	const nota = await lerOrigem(codigo, { req });
	if (!nota) throw new ErroCliente(404, 'Nota de origem não encontrada ou de uma empresa não liberada para você.');
	const tr = await lerTransacao(nota.FILIAL, req.query.transacao);
	if (!tr || maiuscula(tr.ENT_SAI) !== 'E' || maiuscula(tr.CLI_FOR) !== 'C' || !aceitaOrigem(tr)) throw new ErroCliente(422, 'Escolha uma transação de entrada de cliente que use nota de origem.');
	if (num(req.query.filial) && num(req.query.filial) !== num(nota.FILIAL)) throw new ErroCliente(422, 'A nota de origem é de outra empresa.');
	const problemas = conferirOrigem({ nota, filial: nota.FILIAL, cliente: num(req.query.cliente) || nota.CODIGO_CLI_FOR, transacao: tr, modelo: await modeloDaSerie(req.query.serie) });
	if (problemas.length) throw new ErroCliente(422, problemas.join(' '));

	const linhas = await b.consultar(`SELECT mp.ITEM, mp.PRODUTO, mp.UNIDADE, mp.ITEM_UNID, mp.FATOR_QTDE, mp.GRADE, TRIM(p.DESCRICAO) AS DESCRICAO, p.CONTR_LOTE_SERIE, p.TIPO
		FROM ${b.PRI()}.mvto_produtos mp LEFT JOIN ${b.PUB()}.cad_prod p ON p.CODIGO = mp.PRODUTO
		WHERE mp.CHAVE_MVTO = :nota AND mp.TIPO = 'F' AND mp.CANCELADA <> 'S' ORDER BY mp.ITEM`, { nota: codigo });
	const [origens, unidades, lotes] = await Promise.all([
		devolucao.carregarOrigens({ empresaId: num(nota.FILIAL) }, linhas.map((l) => ({ produto: num(l.PRODUTO), quantidade: 0, origem: { nota: codigo, item: num(l.ITEM) } })), { notaOrigem: codigo }),
		unidadesEstoque.doProdutos(db_principal, linhas.map((l) => num(l.PRODUTO)), { uso: 'entrada' }),
		lotesDaNota(codigo),
	]);
	const movimenta = (tipo) => String(tr.MOV_ESTOQUE || '').charAt(num(tipo)) !== 'N';
	const itens = linhas.map((l, i) => {
		const o = origens[i].origem;
		const s = o ? calcDevolucao.saldo(o) : { quantidadeOrigem: 0, devolvida: 0, saldo: 0 };
		const doProduto = unidades.get(num(l.PRODUTO)) || [];
		const fator = num(l.FATOR_QTDE) || 1;
		const igual = (u) => Math.abs(num(u.fator_qtde) - fator) < 1e-6;
		const unidade = doProduto.find((u) => num(u.item) === num(l.ITEM_UNID) && igual(u)) || doProduto.find((u) => maiuscula(u.sigla) === maiuscula(l.UNIDADE) && igual(u));
		let motivo = '';
		if (!(s.saldo > 0)) motivo = 'O item já foi todo devolvido.';
		else if (num(l.GRADE)) motivo = 'O item usa grade: lance a devolução pelo MaestriaTech desktop.';
		else if (doProduto.length && !unidade) motivo = `A unidade da venda (${texto(l.UNIDADE)}) mudou no cadastro do produto.`;
		const doItem = lotes.get(num(l.ITEM)) || [];
		return {
			item: num(l.ITEM), produto: num(l.PRODUTO), descricao: texto(l.DESCRICAO), unidade: unidade ? unidade.sigla : texto(l.UNIDADE), unidade_id: unidade ? unidade.id : null,
			fator_qtde: fator, unidades: doProduto, quantidade: s.quantidadeOrigem, devolvida: s.devolvida, saldo: motivo ? 0 : s.saldo,
			valor_unitario: o ? arred(o.valorUnitario, 6) : 0, desconto: o && o.quantidade > 0 ? arred((o.desconto / o.quantidade) * s.saldo) : 0,
			contr_lote_serie: sn(l.CONTR_LOTE_SERIE) && movimenta(l.TIPO),
			// Os lotes da venda só servem prontos quando volta tudo; na devolução parcial a pessoa distribui
			lotes: !motivo && s.devolvida === 0 ? doItem : [], lotes_origem: doItem, motivo,
		};
	});
	const dest = await dadosNota.destinatario('C', nota.CODIGO_CLI_FOR);
	return {
		nota: { codigo, numero: num(nota.NUMERO_NF), serie: texto(nota.SERIE_NOME), filial: num(nota.FILIAL), cliente: num(nota.CODIGO_CLI_FOR), cliente_nome: dest ? dest.nome : '', devolvida: sn(nota.DEVOLVIDA), total: num(nota.TOTAL_NF) },
		travar_valor: maiuscula(tr.TIPO) === 'D' && !sn(tr.ALTERAR_VALOR_PRODUTO_DEVOLUCAO), itens,
	};
}

module.exports = {
	conferir, tipoDaParcela, enderecoDoCliente, gravarCabecalho, gravarCredito, gravarReceber, ligarOrigem, itensDaOrigem, ErroCliente,
	// regras puras (testes)
	aceitaOrigem, exigeOrigem, conferirOrigem, conferirItens,
};
