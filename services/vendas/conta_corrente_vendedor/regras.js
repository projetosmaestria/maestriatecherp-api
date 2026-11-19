const { ErroBaixa } = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras puras da Conta Corrente do Vendedor: filtros (os do desktop), condições SQL da lista, saldo corrido, dados do
 * lançamento direto e o que cada lançamento permite (aceite, verificação financeira, alterar, excluir).
 *
 * Saldo, como o desktop:
 *   - saldo anterior = créditos − débitos ACEITOS antes do início do período (pela data do faturamento, ou a do
 *     lançamento quando não tem faturamento), da empresa e do vendedor filtrados;
 *   - cada linha listada soma (crédito) ou subtrai (débito) do saldo, na ordem da data e do código;
 *   - cad_vend.SALDO_CONTA_CORRENTE é o saldo atual do vendedor: muda quando um lançamento direto é aceito (soma o
 *     efeito) ou tem o aceite estornado (desfaz o efeito).
 */

const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : 0; };
const p2 = (n) => String(n).padStart(2, '0');
const isoLocal = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataIso = (v) => {
	const s = texto(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s) ? s : '';
};
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
/** Valor em reais: aceita "1.234,56", "1234.56" ou número. NaN quando não é número. */
function valorReais(v) {
	if (typeof v === 'number') return v;
	const s = texto(v);
	if (!s) return NaN;
	const normal = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
	return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
}

function erro(status, mensagem) {
	return new ErroBaixa(status, mensagem);
}
function exigir(condicao, mensagem) {
	if (!condicao) throw erro(422, mensagem);
}

/** Lista "A,B" ou array → só os valores de `permitidos`; vazio ou ausente → `padrao`. */
function lista(v, permitidos, padrao) {
	if (v === undefined || v === null || v === '') return padrao;
	const itens = (Array.isArray(v) ? v : String(v).split(',')).map(texto).filter((x) => permitidos.includes(x));
	return [...new Set(itens)];
}

/**
 * Filtros da lista, com os padrões do desktop (inicializarVariaveisFiltroPesquisaContaCorrenteVendedor): mês atual pela
 * data do faturamento, todos os tipos, crédito e débito, só os aceitos, faixas de valor de 0 a 9.999.999,99.
 * O usuário sem "Visualizar saldo de outros vendedores" (464.10) só vê o próprio. O prazo do usuário
 * (PRAZO_MESES_CONTA_CORRENTE) limita a data inicial, como o desktop.
 */
function normalizarFiltros(q = {}, { usuario, hoje = new Date() }) {
	const inicioMes = isoLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 1));
	let de = q.de === undefined || q.de === '' ? inicioMes : dataIso(q.de);
	const ate = q.ate === undefined || q.ate === '' ? isoLocal(hoje) : dataIso(q.ate);
	exigir(de, 'Informe uma data inicial válida.');
	exigir(ate, 'Informe uma data final válida.');
	let minima = '';
	if (usuario.prazo_meses > 0) {
		minima = isoLocal(new Date(hoje.getFullYear(), hoje.getMonth() - usuario.prazo_meses, hoje.getDate()));
		if (de < minima) de = minima;
	}
	exigir(de <= ate, 'A data inicial é maior que a final.');
	const faixa = (nome, padrao) => {
		const v = q[nome] === undefined || q[nome] === '' ? padrao : valorReais(q[nome]);
		exigir(Number.isFinite(v) && v >= 0, 'Informe valores válidos nas faixas de valor.');
		return r2(v);
	};
	const f = {
		texto: texto(q.texto).slice(0, 100),
		empresa: inteiro(q.empresa),
		vendedor: usuario.pode.outros_vendedores ? inteiro(q.vendedor) : usuario.codigo,
		data: t.DATAS[q.data] ? q.data : 'faturamento',
		de, ate, data_minima: minima,
		numero_faturamento: texto(q.numero_faturamento).replace(/[^\d]/g, '').slice(0, 20),
		cliente: inteiro(q.cliente),
		fornecedor: inteiro(q.fornecedor),
		entrada_de: faixa('entrada_de', 0), entrada_ate: faixa('entrada_ate', t.VALOR_MAXIMO),
		saida_de: faixa('saida_de', 0), saida_ate: faixa('saida_ate', t.VALOR_MAXIMO),
		tipos: lista(q.tipos, Object.keys(t.TIPOS_DOCUMENTO), Object.keys(t.TIPOS_DOCUMENTO)),
		movimentos: lista(q.movimentos, Object.keys(t.MOVIMENTOS), Object.keys(t.MOVIMENTOS)),
		aceite: t.ACEITES[q.aceite] ? q.aceite : 'S',
	};
	return f;
}

/** Expressão da data usada no período e na ordem (a do faturamento, ou a do lançamento quando falta; ou o contrário). */
const expressaoData = (f) => (f.data === 'lancamento' ? 'DATE(COALESCE(lcc.DATA_LANCAMENTO, lcc.DATA_FATURAMENTO))' : 'COALESCE(lcc.DATA_FATURAMENTO, DATE(lcc.DATA_LANCAMENTO))');

/**
 * Condições SQL da lista (aliases: lcc = lancamento_conta_corrente, nf = cad_nf, cc = cad_clie e cf = cad_forn da nota).
 * `departamento` (código, ou null) restringe "todos os vendedores" aos do departamento do usuário (sem a 464.15). Devolve { sql, params }.
 * Diferenças de propósito: o período inclui o dia final inteiro também pela data do lançamento (o desktop comparava
 * o datetime com a data e perdia os lançamentos do último dia com hora); SQL com parâmetros.
 */
function condicoes(f, { departamento = null, banco }) {
	const c = [`lcc.TIPO_DOCUMENTO <> '${t.SALDO_ANTERIOR}'`];
	const p = {};
	const movimentos = [];
	if (f.movimentos.includes('CREDITO')) movimentos.push("(lcc.TIPO_MOVIMENTO = 'CREDITO' AND lcc.VALOR BETWEEN :entrada_de AND :entrada_ate)");
	if (f.movimentos.includes('DEBITO')) movimentos.push("(lcc.TIPO_MOVIMENTO = 'DEBITO' AND lcc.VALOR BETWEEN :saida_de AND :saida_ate)");
	c.push(movimentos.length ? `(${movimentos.join(' OR ')})` : '0 = 1');
	Object.assign(p, { entrada_de: f.entrada_de, entrada_ate: f.entrada_ate, saida_de: f.saida_de, saida_ate: f.saida_ate });
	c.push(f.tipos.length ? 'lcc.TIPO_DOCUMENTO IN (:tipos)' : '0 = 1');
	p.tipos = f.tipos.length ? f.tipos : ['-'];
	if (f.aceite !== 'todos') { c.push('lcc.ACEITE = :aceite'); p.aceite = f.aceite; }
	if (f.empresa) { c.push('lcc.EMPRESA_ID = :empresa'); p.empresa = f.empresa; }
	if (f.vendedor) {
		c.push('lcc.USUARIO_VENDEDOR_ID = :vendedor'); p.vendedor = f.vendedor;
	} else if (departamento !== null && departamento !== undefined) {
		c.push(`lcc.USUARIO_VENDEDOR_ID IN (SELECT CODIGO FROM ${banco.PUB}.cad_vend WHERE DEPARTAMENTO_ID = :departamento)`); p.departamento = departamento;
	}
	c.push(`${expressaoData(f)} BETWEEN :de AND :ate`);
	Object.assign(p, { de: f.de, ate: f.ate });
	if (f.numero_faturamento) { c.push('nf.NUMERO_NF LIKE :numero_nf'); p.numero_nf = `%${f.numero_faturamento}%`; }
	if (f.cliente) { c.push('lcc.CLIENTE_ID = :cliente'); p.cliente = f.cliente; }
	if (f.fornecedor) { c.push('lcc.FORNECEDOR_TRANSPORTADOR_ID = :fornecedor'); p.fornecedor = f.fornecedor; }
	if (f.texto) {
		// Como o desktop: número/pedido/cliente-fornecedor da nota, descrição, observação e as notas referenciadas pelo frete
		p.texto = `%${f.texto}%`;
		c.push(`(nf.NUMERO_NF LIKE :texto OR nf.PEDIDO LIKE :texto OR cc.NOME LIKE :texto OR cf.RAZAO_SOCIAL LIKE :texto
			OR nf.CODIGO_CLI_FOR LIKE :texto OR lcc.DESCRICAO LIKE :texto OR lcc.OBSERVACAO LIKE :texto
			OR EXISTS (SELECT 1 FROM ${banco.PRI}.fatur_refer fr
				INNER JOIN ${banco.PRI}.cad_nf nfr ON nfr.CODIGO = fr.REFERENCIADO
				LEFT JOIN ${banco.PUB}.cad_clie ccr ON nfr.CLI_FOR = 'C' AND ccr.CODIGO = nfr.CODIGO_CLI_FOR
				LEFT JOIN ${banco.PUB}.cad_forn cfr ON nfr.CLI_FOR = 'F' AND cfr.CODIGO = nfr.CODIGO_CLI_FOR
				WHERE fr.REFERENCIADOR = nf.CODIGO
				AND (nfr.NUMERO_NF LIKE :texto OR ccr.NOME LIKE :texto OR cfr.RAZAO_SOCIAL LIKE :texto OR nfr.CODIGO_CLI_FOR LIKE :texto)))`);
	}
	return { sql: c.join(' AND '), params: p };
}

/** Efeito do lançamento no saldo: o crédito soma e o débito subtrai. */
const efeito = (movimento, valor) => r2(movimento === 'DEBITO' ? -Math.abs(valor) : Math.abs(valor));

/** Saldo depois de cada linha (na ordem dada), partindo do saldo anterior. Devolve { saldos: [..], creditos, debitos, final }. */
function saldoCorrido(saldoAnterior, linhas) {
	let saldo = r2(saldoAnterior);
	let creditos = 0;
	let debitos = 0;
	const saldos = linhas.map((l) => {
		const e = efeito(l.movimento, Number(l.valor));
		if (e >= 0) creditos += e; else debitos -= e;
		saldo = r2(saldo + e);
		return saldo;
	});
	return { saldos, creditos: r2(creditos), debitos: r2(debitos), final: saldo };
}

const ehDireto = (l) => l.tipo_documento === t.LANCAMENTO_DIRETO;

/**
 * O que o lançamento permite (como o menu do desktop): só o lançamento direto é alterado, excluído, aceito ou
 * verificado. Alterar e excluir só antes do aceite; o aceite só é estornado antes da verificação financeira; a
 * verificação exige o aceite.
 */
function situacao(l) {
	const direto = ehDireto(l);
	const aceito = l.aceite === 'S';
	const verificado = l.verificacao_financeira === 'S';
	return {
		alterar: direto && !aceito,
		excluir: direto && !aceito,
		aceitar: direto && !aceito,
		estornar_aceite: direto && aceito && !verificado,
		verificar: direto && aceito && !verificado,
		estornar_verificacao: direto && verificado,
	};
}

/** Por que a ação não vale para o lançamento (mensagem do desktop), ou '' quando vale. */
function motivoRecusa(acao, l) {
	if (!ehDireto(l)) return 'Só lançamentos diretos.';
	if (situacao(l)[acao]) return '';
	if (acao === 'alterar' || acao === 'excluir' || acao === 'aceitar') return 'O lançamento já foi aceito.';
	if (acao === 'estornar_aceite') return l.aceite !== 'S' ? 'O lançamento ainda não foi aceito.' : 'O lançamento já passou pela verificação financeira: estorne a verificação antes.';
	if (acao === 'verificar') return l.aceite !== 'S' ? 'Aceite o lançamento antes da verificação financeira.' : 'O lançamento já foi verificado.';
	return 'O lançamento ainda não foi verificado.';
}

const VALOR_MAXIMO_LANCAMENTO = 99999999.99; // decimal(10,2)

/**
 * Dados do lançamento direto, com as obrigatoriedades do desktop (empresa, descrição, débito/crédito, valor maior que
 * zero, vendedor e data). O lançamento sempre é gravado sem aceite, como o desktop.
 */
function normalizarLancamento(d = {}) {
	const valor = valorReais(d.valor);
	const l = {
		empresa: inteiro(d.empresa),
		vendedor: inteiro(d.vendedor),
		movimento: texto(d.movimento).toUpperCase(),
		valor: r2(valor),
		data: dataIso(d.data),
		descricao: texto(d.descricao),
		observacao: texto(d.observacao),
	};
	const faltas = [];
	if (!l.empresa) faltas.push('a empresa');
	if (!l.descricao) faltas.push('a descrição');
	if (!t.MOVIMENTOS[l.movimento]) faltas.push('débito ou crédito');
	if (!(valor > 0)) faltas.push('o valor (maior que zero)');
	if (!l.vendedor) faltas.push('o vendedor');
	if (!l.data) faltas.push('a data do lançamento');
	exigir(!faltas.length, `Informe ${faltas.join(', ')}.`);
	exigir(l.descricao.length <= 255, 'A descrição tem no máximo 255 caracteres.');
	exigir(l.observacao.length <= 5000, 'A observação tem no máximo 5.000 caracteres.');
	exigir(valor <= VALOR_MAXIMO_LANCAMENTO, 'O valor é maior que o permitido (99.999.999,99).');
	return l;
}

/** Códigos de uma lista de seleção (ids=1,2,3 ou array), sem repetidos; até 500. */
function codigos(v) {
	const ids = [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(inteiro).filter(Boolean))];
	exigir(ids.length, 'Selecione ao menos um lançamento.');
	exigir(ids.length <= 500, 'Selecione no máximo 500 lançamentos de cada vez.');
	return ids;
}

/** Ordem da lista: só pela data (asc é a do desktop); o saldo é sempre calculado na ordem cronológica. */
function direcao(q = {}) {
	try {
		const o = typeof q.ordem === 'string' && q.ordem.startsWith('[') ? JSON.parse(q.ordem)[0] : null;
		return o && o.ordem === 'desc' ? 'desc' : 'asc';
	} catch (e) { return 'asc'; }
}

module.exports = {
	normalizarFiltros, condicoes, expressaoData, efeito, saldoCorrido, situacao, motivoRecusa, normalizarLancamento, codigos, direcao,
	valorReais, dataIso, erro, ehDireto,
};
