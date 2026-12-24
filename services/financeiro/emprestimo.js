const b = require('./baixa/banco');
const conta = require('./baixa/conta');
const titulo = require('./baixa/titulo');
const filiais = require('../../utils/filiais_usuario');
const contasAcesso = require('./contas_acesso');
const vencimentos = require('../../utils/vencimento');

/*
 * Financiamentos e empréstimos (TForm_Emprestimo / Emprestimo.pas do SAX desktop, permissão 124.01).
 *
 * Em uma única transação (o desktop gravava sem transação):
 *   1. Lança o crédito do valor líquido na conta movimento destino (mv_conta tipo 'C', atualizando SALDO_SISTEMA,
 *      sem conciliar), usando o serviço único de baixa (baixa/conta.js).
 *   2. Se houver juros (> 0), lança o par 'C' + 'D' do valor dos juros na conta caixa padrão do usuário/empresa
 *      (conta_vendedor PADRAO = 'S' -> empresas.CONTA_CAIXA -> 0, como Cad.FINANCEIRO.Tag no uMenuSax.pas), sem
 *      alterar o saldo da conta (efeito líquido zero), com o plano financeiro e centro de custo de juros.
 *   3. Gera as parcelas em aberto em ct_pagar via baixa/titulo.js#inserirPagar (passa pela trava verificar_baixas.js
 *      e aciona normalmente o gatilho de aprovação por alçadas quando ativo na empresa).
 */

class ErroEmprestimo extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const r2 = b.r2;
const n = (v) => Number(v) || 0;
const p2 = (x) => String(x).padStart(2, '0');
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const competenciaValida = (c) => /^(0[1-9]|1[0-2])\/\d{4}$/.test(String(c || '').trim());

const isoDe = (d) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
const utc = (iso) => new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
function somarDias(iso, dias) {
	const d = utc(iso);
	d.setUTCDate(d.getUTCDate() + Number(dias || 0));
	return isoDe(d);
}
const diasEntre = (de, ate) => Math.round((utc(ate) - utc(de)) / 86400000);

/** Monta o documento de uma parcela no formato "<base>-01/0N", respeitando o limite de 30 caracteres de ct_pagar.DOCUMENTO. */
function documentoParcela(base, parcela, totalParcelas) {
	const limpo = texto(base);
	const sufixo = `-${p2(parcela)}/${p2(totalParcelas)}`;
	if (!limpo) return sufixo.slice(1);
	return `${limpo.slice(0, Math.max(1, 30 - sufixo.length))}${sufixo}`;
}

/** Divide `total` em `quantidade` parcelas iguais (2 casas); a última fecha a diferença de centavos. */
function dividir(total, quantidade) {
	const q = Math.min(Math.max(1, parseInt(quantidade, 10) || 1), 360);
	const parte = r2(total / q);
	const valores = [];
	let soma = 0;
	for (let i = 1; i <= q; i++) {
		const v = i < q ? parte : r2(total - soma);
		valores.push(v);
		soma = r2(soma + v);
	}
	return valores;
}

/**
 * Gera a sugestão de parcelas (GeraParcelas do Emprestimo.pas): 1ª vence em `hoje + dias_primeira` e as seguintes
 * a cada `intervalo` dias.
 */
function gerarParcelas({ documento = '', total = 0, quantidade = 1, dias_primeira = 0, intervalo = 30, hoje } = {}) {
	const dia0 = b.dataValida(hoje) || b.agora().data;
	const q = Math.min(Math.max(1, parseInt(quantidade, 10) || 1), 360);
	const primeira = Math.max(0, parseInt(dias_primeira, 10) || 0);
	const passo = Math.max(0, parseInt(intervalo, 10) || 0);
	const baseData = somarDias(dia0, primeira);
	const valores = dividir(Math.max(0, r2(total)), q);
	const lista = [];
	for (let i = 1; i <= q; i++) {
		const vencimento = somarDias(baseData, passo * (i - 1));
		lista.push({
			parcela: i,
			documento: documentoParcela(documento, i, q),
			valor: valores[i - 1],
			vencimento,
		});
	}
	return lista;
}

/** Prazo médio em dias das parcelas em relação à data base (`hoje`). */
function prazoMedio(parcelas, hoje) {
	const dia0 = b.dataValida(hoje) || b.agora().data;
	if (!Array.isArray(parcelas) || !parcelas.length) return 0;
	const soma = parcelas.reduce((acc, p) => acc + (b.dataValida(p.vencimento) ? diasEntre(dia0, p.vencimento) : 0), 0);
	return r2(soma / parcelas.length);
}

/** Histórico padrão do desktop quando o usuário deixa o campo em branco (Emprestimo.pas:290-296). */
function historicoPadrao({ documento, valor_credito, valor_juros, valor_pagar }) {
	return `Referente a parcela de Empréstimo - Documento: ${documento}, Valor do crédito: ${b.moeda(valor_credito)}, Juros: ${b.moeda(valor_juros)}, Valor a pagar: ${b.moeda(valor_pagar)}`;
}

/**
 * Normaliza e valida todos os campos do pedido sem consultar o banco. Acumula todos os problemas para responder 422
 * com a lista completa (padrão do SAX Web).
 */
function validarPedido(corpo = {}) {
	const erros = [];
	const planoFinanceiro = parseInt(corpo.plano_financeiro, 10) || 0;
	const centroCusto = parseInt(corpo.centro_custo, 10) || 0;
	const documento = texto(corpo.documento);
	const valorCredito = r2(corpo.valor_credito);
	const valorPagar = r2(corpo.valor_pagar);
	const valorJuros = r2(valorPagar - valorCredito);
	const contaDestino = parseInt(corpo.conta_destino, 10) || 0;
	const planoJuros = parseInt(corpo.plano_juros, 10) || 0;
	const centroCustoJuros = parseInt(corpo.centro_custo_juros, 10) || 0;
	const filial = parseInt(corpo.filial, 10) || 0;
	const fornecedor = parseInt(corpo.fornecedor, 10) || 0;
	const tipoPagamento = parseInt(corpo.tipo_pagamento, 10) || 0;
	const competencia = texto(corpo.competencia);
	const dataInformada = texto(corpo.data_lancamento);
	const dataLancamento = dataInformada ? b.dataValida(dataInformada) : b.agora().data;
	const historicoInformado = texto(corpo.historico);

	if (!(planoFinanceiro > 0)) erros.push('Informe o plano financeiro (empréstimo/pagamento).');
	if (!documento) erros.push('Informe o número do documento.');
	else if (documento.length > 30) erros.push('O documento aceita no máximo 30 caracteres.');
	if (!(valorCredito > 0)) erros.push('Informe o valor do crédito (maior que zero).');
	if (!(valorPagar > 0)) erros.push('Informe o valor a pagar (maior que zero).');
	else if (valorCredito > 0 && valorPagar < valorCredito) erros.push('O valor a pagar não pode ser menor que o valor do crédito.');
	if (!(contaDestino > 0)) erros.push('Informe a conta destino (conta movimento).');
	if (!(planoJuros > 0)) erros.push('Informe o plano financeiro (juros).');
	if (!(filial > 0)) erros.push('Informe a empresa.');
	if (!(fornecedor > 0)) erros.push('Informe o fornecedor.');
	if (!(tipoPagamento > 0)) erros.push('Informe o tipo de pagamento.');
	if (!competenciaValida(competencia)) erros.push('Informe a competência no formato MM/AAAA.');
	if (dataInformada && !dataLancamento) erros.push('Data do lançamento inválida.');

	const parcelasBrutas = Array.isArray(corpo.parcelas) ? corpo.parcelas : [];
	if (!parcelasBrutas.length) {
		erros.push('Informe ao menos uma parcela.');
	} else if (parcelasBrutas.length > 360) {
		erros.push('Informe no máximo 360 parcelas.');
	}

	const parcelas = parcelasBrutas.map((p, idx) => {
		const num = parseInt(p && p.parcela, 10) || (idx + 1);
		const doc = texto(p && p.documento);
		const val = r2(p && p.valor);
		const venc = b.dataValida(p && p.vencimento);
		if (!doc) erros.push(`Parcela ${num}: informe o documento.`);
		else if (doc.length > 30) erros.push(`Parcela ${num}: documento aceita no máximo 30 caracteres.`);
		if (!(val > 0)) erros.push(`Parcela ${num}: informe um valor maior que zero.`);
		if (!venc) erros.push(`Parcela ${num}: informe uma data de vencimento válida.`);
		else if (vencimentos.erro(venc)) erros.push(`Parcela ${num}: ${vencimentos.erro(venc)}`);
		return { parcela: num, documento: doc, valor: val, vencimento: venc };
	});

	if (parcelas.length && valorPagar > 0) {
		const soma = r2(parcelas.reduce((s, p) => s + p.valor, 0));
		if (Math.abs(soma - valorPagar) > 0.009) {
			erros.push(`A soma das parcelas (R$ ${b.moeda(soma)}) precisa ser igual ao valor a pagar (R$ ${b.moeda(valorPagar)}).`);
		}
	}

	const historico = historicoInformado || historicoPadrao({ documento, valor_credito: valorCredito, valor_juros: Math.max(0, valorJuros), valor_pagar: valorPagar });

	return {
		erros,
		dados: {
			plano_financeiro: planoFinanceiro,
			centro_custo: Math.max(0, centroCusto),
			documento,
			valor_credito: valorCredito,
			valor_juros: Math.max(0, valorJuros),
			valor_pagar: valorPagar,
			conta_destino: contaDestino,
			plano_juros: planoJuros,
			centro_custo_juros: Math.max(0, centroCustoJuros),
			filial,
			fornecedor,
			tipo_pagamento: tipoPagamento,
			competencia,
			data_lancamento: dataLancamento,
			historico,
			parcelas,
		},
	};
}

/**
 * Conta caixa padrão do usuário/empresa (Cad.FINANCEIRO.Tag em uMenuSax.pas:1574-1585):
 * 1) conta_vendedor com PADRAO = 'S' para o colaborador; 2) empresas.CONTA_CAIXA da filial; 3) 0.
 */
async function contaCaixaPadrao(t, usuario, filial) {
	if (n(usuario) > 0) {
		const [cv] = await b.consultar(`SELECT CONTA AS conta FROM ${b.FIN()}.conta_vendedor WHERE PADRAO = 'S' AND VENDEDOR = :u LIMIT 1`, { u: n(usuario) }, t);
		if (cv && n(cv.conta) > 0) return n(cv.conta);
	}
	const [emp] = await b.consultar(`SELECT CONTA_CAIXA AS conta FROM ${b.PRI()}.empresas WHERE FILIAL = :f LIMIT 1`, { f: n(filial) }, t);
	if (emp && n(emp.conta) > 0) return n(emp.conta);
	return 0;
}

/**
 * Efetua o financiamento/empréstimo em transação única:
 * valida cadastros e permissões de filial/conta, lança o crédito na conta destino, lança os juros (se > 0) na conta
 * caixa padrão (C + D sem alterar saldo) e gera as parcelas em aberto em ct_pagar.
 */
async function efetuar(pedidoBruto, { usuario = 0, req = null, transaction = null } = {}) {
	const { erros, dados } = validarPedido(pedidoBruto);
	if (erros.length) throw new ErroEmprestimo(422, erros.join(' '), erros);

	if (req && !(await filiais.liberada(req, dados.filial))) {
		throw new ErroEmprestimo(404, `Empresa ${dados.filial} não encontrada.`);
	}

	return b.emTransacao(transaction, async (t) => {
		const problemas = [];

		const [empresa] = await b.consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome FROM ${b.PRI()}.empresas WHERE FILIAL = :f LIMIT 1`, { f: dados.filial }, t);
		if (!empresa) problemas.push(`Empresa ${dados.filial} não encontrada.`);

		const [forn] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(RAZAO_SOCIAL) AS razao_social, TRIM(NOME_FANTASIA) AS fantasia FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c LIMIT 1`, { c: dados.fornecedor }, t);
		if (!forn) problemas.push(`Fornecedor ${dados.fornecedor} não encontrado.`);

		const contaDest = await conta.dados(t, dados.conta_destino);
		if (!contaDest) {
			problemas.push(`Conta movimento ${dados.conta_destino} não encontrada.`);
		} else {
			if (req && !(await filiais.liberada(req, contaDest.filial))) {
				throw new ErroEmprestimo(404, `Conta movimento ${dados.conta_destino} não encontrada.`);
			}
			if (req && !(await contasAcesso.liberada(req, contaDest.codigo))) {
				throw new ErroEmprestimo(403, contasAcesso.MENSAGEM);
			}
			if (String(contaDest.tipo || '').toUpperCase() === 'C') {
				problemas.push(`A conta ${contaDest.nome} é do tipo Caixa; escolha uma conta movimento que não seja caixa.`);
			}
			if (String(contaDest.ativa || '').toUpperCase() === 'N') {
				problemas.push(`A conta movimento ${contaDest.nome} está inativa.`);
			}
		}

		const [plano] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TIPO AS tipo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c LIMIT 1`, { c: dados.plano_financeiro }, t);
		if (!plano) problemas.push(`Plano financeiro ${dados.plano_financeiro} não encontrado.`);
		else if (String(plano.tipo || '').toUpperCase() !== 'O') problemas.push(`O plano financeiro ${plano.nome} não é operacional.`);

		const [planoJuros] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TIPO AS tipo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c LIMIT 1`, { c: dados.plano_juros }, t);
		if (!planoJuros) problemas.push(`Plano financeiro de juros ${dados.plano_juros} não encontrado.`);
		else if (String(planoJuros.tipo || '').toUpperCase() !== 'O') problemas.push(`O plano financeiro de juros ${planoJuros.nome} não é operacional.`);

		if (dados.centro_custo > 0) {
			const [cc] = await b.consultar(`SELECT CODIGO AS codigo FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c LIMIT 1`, { c: dados.centro_custo }, t);
			if (!cc) problemas.push(`Centro de custo ${dados.centro_custo} não encontrado.`);
		}
		if (dados.centro_custo_juros > 0) {
			const [ccj] = await b.consultar(`SELECT CODIGO AS codigo FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c LIMIT 1`, { c: dados.centro_custo_juros }, t);
			if (!ccj) problemas.push(`Centro de custo de juros ${dados.centro_custo_juros} não encontrado.`);
		}

		const [tipoPag] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, ATIVO AS ativo FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c LIMIT 1`, { c: dados.tipo_pagamento }, t);
		if (!tipoPag) problemas.push(`Tipo de pagamento ${dados.tipo_pagamento} não encontrado.`);
		else if (String(tipoPag.ativo || '').toUpperCase() === 'N') problemas.push(`O tipo de pagamento ${tipoPag.nome} está inativo.`);

		if (problemas.length) throw new ErroEmprestimo(422, problemas.join(' '), problemas);

		const nomeFornecedor = texto(forn.razao_social) || texto(forn.fantasia);
		const histCredito = `Empréstimo - Documento: ${dados.documento}, Juros: ${b.moeda(dados.valor_juros)}, Fornecedor: ${dados.fornecedor}/${nomeFornecedor}`;

		// 1. Lança o crédito na conta destino e atualiza SALDO_SISTEMA (Lanca_Conta + Saldo_Conta 'C', 'S')
		const lancamentoCredito = await conta.lancar(t, {
			conta: dados.conta_destino,
			tipo: 'C',
			valor: dados.valor_credito,
			plano: dados.plano_financeiro,
			centro: dados.centro_custo,
			data: dados.data_lancamento,
			historico: histCredito,
			saldo: true,
		});

		// 2. Lança os juros (C + D sem alterar saldo) na conta caixa padrão (Cad.FINANCEIRO.Tag)
		const lancamentosJuros = [];
		let contaCaixa = 0;
		if (dados.valor_juros > 0) {
			contaCaixa = await contaCaixaPadrao(t, usuario, dados.filial);
			const histJuros = `Juros de empréstimo - Documento: ${dados.documento}, Valor do empréstimo: ${b.moeda(dados.valor_credito)}, Fornecedor: ${dados.fornecedor}/${nomeFornecedor}`;
			const idC = await conta.lancar(t, {
				conta: contaCaixa,
				tipo: 'C',
				valor: dados.valor_juros,
				plano: dados.plano_juros,
				centro: dados.centro_custo_juros,
				data: dados.data_lancamento,
				historico: histJuros,
				saldo: false,
			});
			const idD = await conta.lancar(t, {
				conta: contaCaixa,
				tipo: 'D',
				valor: dados.valor_juros,
				plano: dados.plano_juros,
				centro: dados.centro_custo_juros,
				data: dados.data_lancamento,
				historico: histJuros,
				saldo: false,
			});
			if (idC) lancamentosJuros.push(idC);
			if (idD) lancamentosJuros.push(idD);
		}

		// 3. Gera as parcelas em aberto no contas a pagar (ct_pagar)
		const parcelasGeradas = [];
		for (const p of dados.parcelas) {
			const codigo = await titulo.inserirPagar(t, {
				filial: dados.filial,
				documento: p.documento,
				fornecedor: dados.fornecedor,
				valor: p.valor,
				data: p.vencimento,
				historico: dados.historico,
				plano: dados.plano_financeiro,
				centro: dados.centro_custo,
				tipoPagamento: dados.tipo_pagamento,
				lancamento: dados.data_lancamento,
				competencia: dados.competencia,
				serie: 0,
				parcela: p.parcela,
				pago: false,
			});
			parcelasGeradas.push({
				codigo,
				parcela: p.parcela,
				documento: p.documento,
				valor: p.valor,
				vencimento: p.vencimento,
				competencia: dados.competencia,
			});
		}

		return {
			lancamento_credito: lancamentoCredito,
			lancamentos_juros: lancamentosJuros,
			conta_caixa_juros: contaCaixa,
			conta_destino: { codigo: contaDest.codigo, nome: contaDest.nome },
			fornecedor: { codigo: forn.codigo, nome: nomeFornecedor },
			filial: dados.filial,
			documento: dados.documento,
			data_lancamento: dados.data_lancamento,
			valor_credito: dados.valor_credito,
			valor_juros: dados.valor_juros,
			valor_pagar: dados.valor_pagar,
			competencia: dados.competencia,
			historico: dados.historico,
			parcelas: parcelasGeradas,
		};
	});
}

module.exports = {
	ErroEmprestimo,
	documentoParcela,
	gerarParcelas,
	prazoMedio,
	historicoPadrao,
	validarPedido,
	contaCaixaPadrao,
	efetuar,
};
