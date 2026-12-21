/*
 * Regras puras dos holerites (sem banco): competência, totais, IRRF pela tabela, validação do cadastro e dos dados do
 * pagamento. Mesmas contas do desktop (FINANCEIRO/forms_cadastro/u_cadastroHolerite.pas e u_dm_holerite.pas).
 */

const MAX_ITENS = 200;
const MAX_OBSERVACAO = 200;
const MAX_LOTE = 500;

// Situação do pagamento na listagem (o desktop tinha só a caixa "Pagamento gerado")
const SITUACOES = {
	TODOS: 'Todos',
	SEM_PAGAMENTO: 'Sem pagamento gerado',
	COM_PAGAMENTO: 'Com pagamento gerado',
	PAGOS: 'Pagamento baixado',
};

class ErroHolerite extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const numero = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = String(v ?? '').trim();
	if (!t) return 0;
	// Aceita 1.234,56 e 1234.56
	const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
	return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
};
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

/** Competência "MM/AAAA" válida (mês 01 a 12, ano de 1900 a 2100) ou ''. Aceita "AAAA-MM". */
function competencia(v) {
	const t = String(v ?? '').trim();
	let m = /^(\d{1,2})\/(\d{4})$/.exec(t);
	if (!m) {
		const iso = /^(\d{4})-(\d{2})$/.exec(t);
		if (iso) m = [t, iso[2], iso[1]];
	}
	if (!m) return '';
	const mes = Number(m[1]);
	const ano = Number(m[2]);
	if (mes < 1 || mes > 12 || ano < 1900 || ano > 2100) return '';
	return `${String(mes).padStart(2, '0')}/${ano}`;
}

/** Competência para ordenar e comparar ("2026-06"). */
const competenciaIso = (c) => (competencia(c) ? `${c.slice(3)}-${c.slice(0, 2)}` : '');

/** CPF com dígitos verificadores válidos (o desktop conferia com o ACBrValidador ao localizar o funcionário). */
function cpfValido(v) {
	const d = digitos(v);
	if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
	const dv = (n) => {
		let soma = 0;
		for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
		const resto = (soma * 10) % 11;
		return resto === 10 ? 0 : resto;
	};
	return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/**
 * Totais do holerite (TotalizaValores do desktop): soma dos itens; com "Somar salário base", o salário entra nos
 * vencimentos e INSS + IRRF + FGTS nos descontos (como o desktop). Líquido = vencimentos - descontos.
 */
function totais({ itens = [], somar = false, salario = 0, inss = 0, irrf = 0, fgts = 0 }) {
	let vencimentos = itens.reduce((s, i) => s + (Number(i.vencimento) || 0), 0);
	let descontos = itens.reduce((s, i) => s + (Number(i.desconto) || 0), 0);
	if (somar) {
		vencimentos += Number(salario) || 0;
		descontos += (Number(inss) || 0) + (Number(irrf) || 0) + (Number(fgts) || 0);
	}
	return { vencimentos: r2(vencimentos), descontos: r2(descontos), liquido: r2(vencimentos - descontos) };
}

/**
 * IRRF pela tabela progressiva (CalculoImposto do desktop): percorre as faixas em ordem; a primeira cujo valor final
 * cobre a base define a faixa (faixa 1 = isento). Imposto = base x alíquota - dedução; se não passar da dedução, fica
 * isento (faixa 0). A última faixa sem valor final (0 ou vazio) vale para qualquer base acima — no desktop ela não
 * calculava nada, porque o valor final vazio virava 0.
 */
function calcularIrrf(base, faixas = []) {
	const valorBase = Number(base) || 0;
	const resultado = { faixa: 0, aliquota: 0, deducao: 0, valor: 0 };
	if (valorBase <= 0) return resultado;
	const ordenadas = [...faixas].sort((a, b) => Number(a.faixa) - Number(b.faixa));
	for (let i = 0; i < ordenadas.length; i++) {
		const f = ordenadas[i];
		const final = Number(f.valor_final) || 0;
		const semTeto = final <= 0 && i === ordenadas.length - 1;
		if (!semTeto && valorBase > final) continue;
		resultado.faixa = Number(f.faixa) || 0;
		if (resultado.faixa === 1) return resultado;
		if (valorBase >= (Number(f.valor_inicial) || 0)) {
			const bruto = (valorBase * (Number(f.aliquota) || 0)) / 100;
			const deducao = Number(f.deducao) || 0;
			if (bruto > deducao) {
				return { faixa: resultado.faixa, aliquota: Number(f.aliquota) || 0, deducao, valor: r2(bruto - deducao) };
			}
			return { faixa: 0, aliquota: 0, deducao: 0, valor: 0 };
		}
	}
	return resultado;
}

function valorCampo(corpo, campo, rotulo, erros, { minimo = 0 } = {}) {
	const v = numero(corpo[campo]);
	if (Number.isNaN(v)) { erros.push(`${rotulo}: valor inválido.`); return 0; }
	if (v < minimo) { erros.push(`${rotulo}: não pode ser negativo.`); return 0; }
	if (v > 99999999.99) { erros.push(`${rotulo}: valor muito alto.`); return 0; }
	return r2(v);
}

/**
 * Lê e confere o cadastro do holerite. `eventos`: Map código → { tipo: 'V' | 'D', descricao } dos vencimentos/descontos
 * usados (lidos pelo chamador). Devolve os dados prontos para gravar, com os totais recalculados (o total da tela não
 * é aceito como veio).
 */
function validarCadastro(corpo = {}, { eventos = new Map() } = {}) {
	const erros = [];
	const funcionario = Number(corpo.funcionario) || 0;
	if (funcionario <= 0) erros.push('Informe o funcionário.');
	const comp = competencia(corpo.competencia);
	if (!comp) erros.push('Informe uma competência válida (mês/ano).');
	const salario = valorCampo(corpo, 'salario_base', 'Salário base', erros);
	const inss = valorCampo(corpo, 'inss', 'INSS', erros);
	const fgts = valorCampo(corpo, 'fgts', 'FGTS', erros);
	const fgtsMes = valorCampo(corpo, 'fgts_mes', 'FGTS do mês', erros);
	const baseIrrf = valorCampo(corpo, 'base_irrf', 'Base do IRRF', erros);
	const valorIrrf = valorCampo(corpo, 'valor_irrf', 'Valor do IRRF', erros);
	const faixaIrrf = Number.isInteger(Number(corpo.faixa_irrf)) && Number(corpo.faixa_irrf) >= 0 ? Number(corpo.faixa_irrf) : 0;
	const somar = corpo.somar_salario_base === true || corpo.somar_salario_base === 'S';
	const observacao = String(corpo.observacao ?? '').trim();
	if (observacao.length > MAX_OBSERVACAO) erros.push(`Observação: até ${MAX_OBSERVACAO} caracteres.`);

	const lista = Array.isArray(corpo.itens) ? corpo.itens : [];
	if (lista.length > MAX_ITENS) erros.push(`Até ${MAX_ITENS} vencimentos/descontos por holerite.`);
	const itens = [];
	lista.slice(0, MAX_ITENS).forEach((i, pos) => {
		const n = pos + 1;
		const evento = Number(i && i.evento) || 0;
		const vencimento = numero(i && i.vencimento);
		const desconto = numero(i && i.desconto);
		if (evento <= 0) { erros.push(`Item ${n}: informe o vencimento/desconto.`); return; }
		if (Number.isNaN(vencimento) || Number.isNaN(desconto) || vencimento < 0 || desconto < 0) { erros.push(`Item ${n}: valor inválido.`); return; }
		if (vencimento > 0 && desconto > 0) { erros.push(`Item ${n}: lance só um valor, vencimento ou desconto.`); return; }
		if (vencimento === 0 && desconto === 0) { erros.push(`Item ${n}: informe um valor.`); return; }
		const cadastro = eventos.get(evento);
		if (!cadastro) { erros.push(`Item ${n}: vencimento/desconto ${evento} não encontrado.`); return; }
		// O desktop só habilitava o campo do tipo do evento
		if (cadastro.tipo === 'D' && vencimento > 0) { erros.push(`Item ${n}: ${cadastro.descricao} é um desconto; lance o valor como desconto.`); return; }
		if (cadastro.tipo !== 'D' && desconto > 0) { erros.push(`Item ${n}: ${cadastro.descricao} é um vencimento; lance o valor como vencimento.`); return; }
		itens.push({ evento, descricao: cadastro.descricao, vencimento: r2(vencimento), desconto: r2(desconto) });
	});

	const t = totais({ itens, somar, salario, inss, irrf: valorIrrf, fgts });
	if (!erros.length && t.liquido < 0) erros.push('O valor líquido não pode ficar negativo.');
	if (erros.length) throw new ErroHolerite(422, erros[0], { erros });
	return {
		funcionario, competencia: comp, salario_base: salario, inss, fgts, fgts_mes: fgtsMes, base_irrf: baseIrrf,
		valor_irrf: valorIrrf, faixa_irrf: faixaIrrf, somar_salario_base: somar, observacao, itens,
		total_vencimentos: t.vencimentos, total_descontos: t.descontos, liquido: t.liquido,
	};
}

/** Documento do título (desktop: dígitos da competência e, com o fornecedor achado, "/código"). */
const documentoPagamento = (comp, fornecedor) => `${digitos(comp)}${fornecedor ? `/${fornecedor}` : ''}`;

/** Histórico do título como o desktop. */
const historicoPagamento = (comp, nome, { lote = false } = {}) => `PAGAMENTO DE HOLERITE ${lote ? 'POR LOTE ' : ''}REFERENTE ${comp}${nome ? `, ${nome}` : ''}`;

/**
 * Lê e confere os dados do título a gerar (individual e lote). Fornecedor e documento só no individual (no lote
 * vêm do CPF de cada funcionário). Datas em AAAA-MM-DD.
 */
function validarPagamento(corpo = {}, { lote = false, dataValida = (d) => d } = {}) {
	const erros = [];
	const empresa = Number(corpo.empresa) || 0;
	if (empresa <= 0) erros.push('Escolha a empresa do pagamento.');
	const plano = Number(corpo.plano) || 0;
	if (plano <= 0) erros.push('Informe o plano financeiro.');
	const tipoPagamento = Number(corpo.tipo_pagamento) || 0;
	if (tipoPagamento <= 0) erros.push('Informe o tipo de pagamento.');
	const vencimento = dataValida(corpo.vencimento);
	if (!vencimento) erros.push('Informe o vencimento.');
	const dados = { empresa, plano, tipo_pagamento: tipoPagamento, vencimento, centro: Number(corpo.centro) || 0, serie: Number(corpo.serie) || 0 };
	if (!lote) {
		dados.fornecedor = Number(corpo.fornecedor) || 0;
		if (dados.fornecedor <= 0) erros.push('Informe o fornecedor (o cadastro do funcionário como fornecedor).');
		dados.documento = String(corpo.documento ?? '').trim();
		if (!dados.documento) erros.push('Informe o documento.');
		if (dados.documento.length > 30) erros.push('Documento: até 30 caracteres.');
		dados.historico = String(corpo.historico ?? '').trim().slice(0, 500);
	} else {
		dados.holerites = [...new Set((Array.isArray(corpo.holerites) ? corpo.holerites : []).map(Number).filter((c) => c > 0))];
		if (!dados.holerites.length) erros.push('Selecione os holerites do lote.');
		if (dados.holerites.length > MAX_LOTE) erros.push(`Até ${MAX_LOTE} holerites por lote.`);
	}
	if (erros.length) throw new ErroHolerite(422, erros[0], { erros });
	return dados;
}

module.exports = {
	MAX_ITENS, MAX_OBSERVACAO, MAX_LOTE, SITUACOES, ErroHolerite,
	r2, numero, digitos, competencia, competenciaIso, cpfValido, totais, calcularIrrf, validarCadastro,
	documentoPagamento, historicoPagamento, validarPagamento,
};
