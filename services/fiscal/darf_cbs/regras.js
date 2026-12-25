const { ehDiaUtil } = require('../../financeiro/remessa_pagamento/dias_uteis');

/*
 * DARF da CBS — regras puras. Decisões de 22/12/2026 em docs/fiscal/darf_cbs.md.
 * API da Receita: docs.receitafederal.gov.br/apuracao-cbs/gerar-darf-contrib.html (v1.2) e gerar-darf-ad.html (v1.3).
 */

const TOLERANCIA = 0.05;
// DARF do adquirente: de 1 a 99 chaves, e a soma dos valores principais de pelo menos R$ 10,00
const MAX_CHAVES = 99;
const MINIMO_ADQUIRENTE = 10;
// Alertas: vencendo em até 2 dias e título baixado sem a Receita confirmar depois de 3 dias úteis
const DIAS_AVISO_VENCIMENTO = 2;
const DIAS_UTEIS_CONFIRMACAO = 3;

const TIPOS = { CONTRIBUINTE: 'Saldo do período', ADQUIRENTE: 'Notas do fornecedor' };
const CAMINHOS_API = { CONTRIBUINTE: 'pcont', ADQUIRENTE: 'rad' };
const SITUACOES = {
	SOLICITADO: 'Aguardando a Receita',
	GERADO: 'Gerado',
	ERRO: 'Erro',
	SUBSTITUIDO: 'Substituído',
	VENCIDO: 'Vencido',
	PAGO: 'Pago segundo a Receita',
};
// DARF que ainda vale (impede outro para o mesmo período ou a mesma nota)
const ABERTAS = ['SOLICITADO', 'GERADO'];
const OPCOES = ['PAGAMENTO_TOTAL', 'PAGAMENTO_PARCIAL'];

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

/** 'AAAA-MM' ou 'MM/AAAA' → { iso: 'AAAA-MM-01', receita: 'MM/AAAA' } (ou null). */
function periodo(valor) {
	const s = String(valor || '').trim();
	let m = /^(\d{4})-(\d{2})(-\d{2})?$/.exec(s);
	let ano; let mes;
	if (m) { ano = m[1]; mes = m[2]; } else {
		m = /^(\d{2})\/(\d{4})$/.exec(s);
		if (!m) return null;
		[, mes, ano] = m;
	}
	if (Number(mes) < 1 || Number(mes) > 12) return null;
	return { iso: `${ano}-${mes}-01`, receita: `${mes}/${ano}` };
}

/**
 * Pedido do DARF do saldo do período: { opcao, valor } contra o saldo devedor segundo a Receita.
 * Devolve a lista de problemas (vazia = pode pedir).
 */
function problemasContribuinte({ saldo, opcao, valor }) {
	const p = [];
	if (!OPCOES.includes(opcao)) p.push('Escolha pagamento total ou parcial.');
	if (!(r2(saldo) > 0)) p.push('O período não tem saldo devedor segundo a Receita.');
	if (opcao === 'PAGAMENTO_PARCIAL') {
		if (!(r2(valor) > 0)) p.push('Informe o valor do pagamento parcial.');
		else if (r2(valor) > r2(saldo) + TOLERANCIA) p.push(`O valor parcial passa do saldo devedor (R$ ${r2(saldo).toFixed(2).replace('.', ',')}).`);
	}
	return p;
}

/**
 * Pedido do DARF das notas do fornecedor. docs: [{ chave, aApropriar, valor? }] (valor só no parcial).
 * Devolve a lista de problemas (vazia = pode pedir).
 */
function problemasAdquirente({ docs, opcao }) {
	const p = [];
	if (!OPCOES.includes(opcao)) p.push('Escolha pagamento total ou parcial.');
	if (!docs.length) p.push('Escolha pelo menos uma nota em "Aguardando o fornecedor".');
	if (docs.length > MAX_CHAVES) p.push(`Escolha no máximo ${MAX_CHAVES} notas por DARF (vieram ${docs.length}).`);
	const chaves = docs.map((d) => digitos(d.chave));
	if (chaves.some((c) => !c || c.length > 100)) p.push('Há nota sem chave de acesso válida.');
	if (new Set(chaves).size !== chaves.length) p.push('Há nota repetida.');
	docs.filter((d) => !(r2(d.aApropriar) > 0)).forEach((d) => p.push(`A nota ${d.numero || d.chave} não tem CBS aguardando o pagamento do fornecedor.`));
	const parcial = opcao === 'PAGAMENTO_PARCIAL';
	if (parcial) {
		docs.forEach((d) => {
			if (!(r2(d.valor) > 0)) p.push(`Informe o valor da nota ${d.numero || d.chave}.`);
			else if (r2(d.valor) > r2(d.aApropriar) + TOLERANCIA) p.push(`O valor da nota ${d.numero || d.chave} passa da CBS a apropriar (R$ ${r2(d.aApropriar).toFixed(2).replace('.', ',')}).`);
		});
	}
	const soma = r2(docs.reduce((s, d) => s + (parcial ? r2(d.valor) : r2(d.aApropriar)), 0));
	if (docs.length && soma < MINIMO_ADQUIRENTE) p.push(`A Receita só gera o DARF com pelo menos R$ 10,00 (as notas escolhidas somam R$ ${soma.toFixed(2).replace('.', ',')}).`);
	return p;
}

/** Corpo enviado à Receita. */
function corpoPedido(tipo, { periodoReceita, opcao, valor, docs = [] }) {
	if (tipo === 'CONTRIBUINTE') {
		const c = { urlRetorno: '', pa: periodoReceita, opcaoPagamento: opcao };
		if (opcao === 'PAGAMENTO_PARCIAL') c.valorDarfParcial = r2(valor);
		return c;
	}
	const c = { urlRetorno: '', chaveDFE: docs.map((d) => digitos(d.chave)), opcaoPagamento: opcao };
	if (opcao === 'PAGAMENTO_PARCIAL') c.valorDarfParcial = docs.map((d) => r2(d.valor));
	return c;
}

/**
 * Lê o arquivo de retorno do DARF. Devolve { gerado: true, vencimento, principal, multa, juros, total, codigoBarras,
 * pix, link, numero } ou { gerado: false, codigo, mensagem }.
 */
function lerRetorno(texto) {
	let j;
	try { j = typeof texto === 'string' ? JSON.parse(texto) : texto; } catch (e) { return { gerado: false, codigo: 'ARQUIVO_INVALIDO', mensagem: 'O arquivo da Receita não é um JSON válido.' }; }
	if (!j || typeof j !== 'object') return { gerado: false, codigo: 'ARQUIVO_INVALIDO', mensagem: 'O arquivo da Receita veio vazio.' };
	const codigo = String(j.cdRetorno || '').slice(0, 60);
	if (codigo !== 'DARF_GERADO' || !j.darf || !j.informacoesPagamento) {
		const invalidos = Array.isArray(j.dadosInvalidos) ? j.dadosInvalidos.map(String).slice(0, 10) : [];
		const mensagem = [String(j.mensagem || '').trim() || 'A Receita não gerou o DARF.', invalidos.length ? `Dados recusados: ${invalidos.join(', ')}.` : ''].filter(Boolean).join(' ');
		return { gerado: false, codigo: codigo || null, mensagem: mensagem.slice(0, 500) };
	}
	const i = j.informacoesPagamento;
	const vencimento = /^\d{4}-\d{2}-\d{2}$/.test(String(i.dataMaximaPagamento || '')) ? i.dataMaximaPagamento : null;
	const codigoBarras = digitos(j.darf.codigoBarras);
	const principal = r2(i.valorDarfPrincipal);
	const total = r2(i.valorDarfTotal) || r2(principal + r2(i.valorDarfMulta) + r2(i.valorDarfJuros));
	if (!vencimento || !(total > 0) || ![44, 48].includes(codigoBarras.length)) {
		return { gerado: false, codigo: 'ARQUIVO_INVALIDO', mensagem: 'O DARF da Receita veio sem vencimento, valor ou código de barras válido.' };
	}
	const link = String(j.darf.linkDarfPDF || '').trim();
	const informado = digitos(j.darf.numeroDocumento || j.darf.numeroDARF);
	return {
		gerado: true, vencimento, principal, multa: r2(i.valorDarfMulta), juros: r2(i.valorDarfJuros), total, codigoBarras,
		pix: String(j.darf.chavePIX || '').trim().slice(0, 1000) || null, link: link || null,
		numero: informado ? informado.slice(-17).padStart(17, '0') : numeroDoCodigo(codigoBarras),
	};
}

function modulo10(bloco) {
	let soma = 0;
	let peso = 2;
	for (let i = bloco.length - 1; i >= 0; i--) {
		const p = Number(bloco[i]) * peso;
		soma += p > 9 ? Math.floor(p / 10) + (p % 10) : p;
		peso = peso === 2 ? 1 : 2;
	}
	return (10 - (soma % 10)) % 10;
}

function modulo11(bloco) {
	let soma = 0;
	let peso = 2;
	for (let i = bloco.length - 1; i >= 0; i--) {
		soma += Number(bloco[i]) * peso;
		peso = peso === 9 ? 2 : peso + 1;
	}
	const resto = soma % 11;
	if (resto === 0 || resto === 1) return 0;
	if (resto === 10) return 1;
	return 11 - resto;
}

/**
 * Código de barras de arrecadação (44, começa com 8) → linha digitável de 48 (4 blocos de 11 + DV de cada). O 3º dígito
 * diz o cálculo do DV: 6 ou 7 módulo 10; 8 ou 9 módulo 11. Já com 48 dígitos, devolve como veio.
 */
function linhaDigitavel(codigo) {
	const c = digitos(codigo);
	if (c.length === 48) return c;
	if (c.length !== 44) return '';
	const dv = ['6', '7'].includes(c[2]) ? modulo10 : modulo11;
	return [0, 11, 22, 33].map((i) => { const b = c.slice(i, i + 11); return b + dv(b); }).join('');
}

/** Linha digitável com os espaços dos blocos (para a tela e o histórico). */
const linhaFormatada = (linha) => (digitos(linha).length === 48 ? digitos(linha).match(/.{12}/g).map((b) => `${b.slice(0, 11)}-${b[11]}`).join(' ') : digitos(linha));

/** Código de barras de 44 dígitos a partir do que a Receita devolveu (44, ou a linha de 48 sem os DVs). */
function codigoBarras44(codigo) {
	const c = digitos(codigo);
	if (c.length === 44) return c;
	if (c.length === 48) return [0, 12, 24, 36].map((i) => c.slice(i, i + 11)).join('');
	return '';
}

/**
 * Número do DARF (17 dígitos) lido do código de barras de 44 posições: posições 20 a 36 (a conferir em produção
 * restrita; usado só quando o retorno da Receita não traz numeroDocumento/numeroDARF). Vazio = null.
 */
function numeroDoCodigo(codigo) {
	const n = codigoBarras44(codigo).slice(19, 36);
	return n.length === 17 && /[1-9]/.test(n) ? n : null;
}

/** Divide o principal entre as notas na proporção de cada uma (o arredondamento fica na última). */
function ratear(principal, docs) {
	const total = r2(principal);
	const base = docs.reduce((s, d) => s + r2(d.valor), 0);
	if (!docs.length) return [];
	if (!(base > 0)) return docs.map((d, i) => ({ ...d, parte: i === docs.length - 1 ? total : 0 }));
	let usado = 0;
	return docs.map((d, i) => {
		const parte = i === docs.length - 1 ? r2(total - usado) : r2((total * r2(d.valor)) / base);
		usado = r2(usado + parte);
		return { ...d, parte };
	});
}

/**
 * Abatimento num conjunto de títulos abertos do fornecedor (na ordem do vencimento): [{ codigo, saldo }] e o valor.
 * Devolve { itens: [{ codigo, valor }], resto } — o que não coube fica em resto.
 */
function abatimentos(titulos, valor) {
	let falta = r2(valor);
	const itens = [];
	for (const t of titulos) {
		if (!(falta > 0)) break;
		const v = r2(Math.min(falta, r2(t.saldo)));
		if (!(v > 0)) continue;
		itens.push({ codigo: t.codigo, valor: v });
		falta = r2(falta - v);
	}
	return { itens, resto: falta };
}

/**
 * Pago segundo a Receita: o saldo (devedor do período ou a apropriar das notas) da busca mais recente caiu do saldo da
 * geração pelo menos o principal do DARF (com a tolerância).
 */
function pagoSegundoReceita({ saldoNaGeracao, principal, saldoAtual }) {
	if (saldoAtual === null || saldoAtual === undefined) return false;
	return r2(saldoAtual) <= r2(Math.max(0, r2(saldoNaGeracao) - r2(principal))) + TOLERANCIA;
}

/** Dias úteis (sem fins de semana e feriados nacionais) contados depois de "de" até "ate" (AAAA-MM-DD). */
function diasUteisEntre(de, ate) {
	if (!de || !ate || ate <= de) return 0;
	let n = 0;
	const d = new Date(`${de}T12:00:00Z`);
	const fim = new Date(`${ate}T12:00:00Z`);
	for (d.setUTCDate(d.getUTCDate() + 1); d <= fim; d.setUTCDate(d.getUTCDate() + 1)) {
		if (ehDiaUtil(d.toISOString().slice(0, 10))) n++;
	}
	return n;
}

module.exports = {
	TOLERANCIA, MAX_CHAVES, MINIMO_ADQUIRENTE, DIAS_AVISO_VENCIMENTO, DIAS_UTEIS_CONFIRMACAO, TIPOS, CAMINHOS_API, SITUACOES, ABERTAS, OPCOES,
	r2, digitos, periodo, problemasContribuinte, problemasAdquirente, corpoPedido, lerRetorno, linhaDigitavel, linhaFormatada, codigoBarras44, numeroDoCodigo,
	ratear, abatimentos, pagoSegundoReceita, diasUteisEntre, modulo10, modulo11,
};
