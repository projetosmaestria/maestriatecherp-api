/*
 * Regras puras das alterações do Gerenciador de faturamentos (controllers/financeiro/faturamento_alteracoes.js), sem
 * banco, para os testes: chave da NF-e, CFOP, CFOPs da nota, redistribuição da comissão ao excluir um vendedor e
 * normalização dos campos de "Alterar outros dados".
 */

const n = (v) => Number(v) || 0;

/** Chave de acesso da NF-e: 44 dígitos com o dígito verificador (módulo 11, pesos 2 a 9 da direita para a esquerda). */
function chaveNfeValida(chave) {
	const c = String(chave || '').replace(/\D/g, '');
	if (c.length !== 44) return { valida: false, motivo: 'A chave da NF-e tem 44 dígitos.' };
	let soma = 0;
	let peso = 2;
	for (let i = 42; i >= 0; i--) {
		soma += Number(c[i]) * peso;
		peso = peso === 9 ? 2 : peso + 1;
	}
	const resto = soma % 11;
	const dv = resto < 2 ? 0 : 11 - resto;
	if (dv !== Number(c[43])) return { valida: false, motivo: 'O dígito verificador da chave não confere. Confira se a chave foi digitada corretamente.' };
	return { valida: true, chave: c };
}

/**
 * CFOP no formato gravado pelo SAX ("5.102"). Aceita "5102" ou "5.102". O primeiro dígito precisa combinar com a nota:
 * saída 5 (estado), 6 (outro estado) ou 7 (exterior); entrada 1, 2 ou 3.
 */
function cfopValido(cfop, entSai) {
	const d = String(cfop || '').replace(/\D/g, '');
	if (!/^\d{4}$/.test(d)) return { valido: false, motivo: 'Informe o CFOP com 4 dígitos (ex.: 5.102).' };
	const primeiro = d[0];
	const permitidos = entSai === 'E' ? ['1', '2', '3'] : ['5', '6', '7'];
	if (!permitidos.includes(primeiro)) {
		return { valido: false, motivo: `Esta nota é de ${entSai === 'E' ? 'entrada' : 'saída'}: o CFOP precisa começar com ${permitidos.join(', ')}.` };
	}
	return { valido: true, cfop: `${d[0]}.${d.slice(1)}` };
}

/** Item com substituição tributária, como o desktop (ALIQ_SUBST > 0 ou CST terminado em 60 ou 500). */
function itemComSt(item) {
	const cst = String(item.cst || '').trim();
	return n(item.aliq_subst) > 0 || cst.slice(-2) === '60' || cst.slice(-3) === '500';
}

/** CFOP da nota (cad_nf.CFOP): os distintos dos produtos e depois os dos serviços que ainda não apareceram, com "/". */
function cfopsDaNota(cfopsProdutos, cfopsServicos) {
	const lista = [];
	for (const c of [...cfopsProdutos, ...cfopsServicos]) {
		const t = String(c || '').trim();
		if (t && !lista.includes(t)) lista.push(t);
	}
	return lista.join('/');
}

/**
 * Redistribui a comissão de um vendedor excluído entre os demais da nota, linha a linha.
 *   linhas: todas as linhas (comis_ger ou comis_pgto) da nota: { codigo, vend, base, comissao, ...campos da chave }
 *   chave(linha): agrupa as linhas equivalentes (comis_ger: pedido + item + tipo; comis_pgto: parcela)
 *   compartilharBase: a base também é redistribuída (parâmetro BASE_COMPART / BASE_PEDIDO_COMPART = 'D')
 * Cada linha do excluído com comissão vai para as linhas dos outros vendedores com a mesma chave, na proporção da
 * comissão (ou da base) de cada um; se todos estão zerados, em partes iguais. O desktop dividia pela soma de TODOS,
 * inclusive o excluído, e parte da comissão sumia (dois vendedores de 50: o que ficava recebia 75).
 * Devolve [{ codigo, base, comissao }] das linhas que mudam (as do excluído são apagadas pelo controller).
 */
function redistribuirComissao(linhas, vendedorExcluido, chave, compartilharBase) {
	const novos = new Map();
	const valor = (l) => novos.get(l.codigo) || { codigo: l.codigo, base: n(l.base), comissao: n(l.comissao) };
	const doExcluido = linhas.filter((l) => n(l.vend) === n(vendedorExcluido));
	const outros = linhas.filter((l) => n(l.vend) !== n(vendedorExcluido));
	for (const ex of doExcluido) {
		if (n(ex.comissao) <= 0 && !(compartilharBase && n(ex.base) > 0)) continue;
		const grupo = outros.filter((o) => chave(o) === chave(ex));
		if (!grupo.length) continue;
		const atuais = grupo.map(valor);
		const somaComis = atuais.reduce((t, a) => t + a.comissao, 0);
		const somaBase = atuais.reduce((t, a) => t + a.base, 0);
		atuais.forEach((a) => {
			const parteComis = somaComis > 0 ? a.comissao / somaComis : 1 / atuais.length;
			const parteBase = somaBase > 0 ? a.base / somaBase : 1 / atuais.length;
			const novo = { ...a, comissao: a.comissao + parteComis * n(ex.comissao) };
			if (compartilharBase) novo.base = a.base + parteBase * n(ex.base);
			novos.set(a.codigo, novo);
		});
	}
	const arred = (v) => Math.round(v * 1e7) / 1e7;
	return [...novos.values()].map((v) => ({ codigo: v.codigo, base: arred(v.base), comissao: arred(v.comissao) }));
}

/**
 * Comissão do vendedor excluído sem outro vendedor com linha na mesma chave (pedido + item + tipo ou parcela): o
 * desktop a descarta e a web também, mas avisa o valor.
 */
function comissaoSemDestino(linhas, vendedorExcluido, chave) {
	const outros = new Set(linhas.filter((l) => n(l.vend) !== n(vendedorExcluido)).map(chave));
	return Math.round(linhas.filter((l) => n(l.vend) === n(vendedorExcluido) && n(l.comissao) > 0 && !outros.has(chave(l)))
		.reduce((t, l) => t + n(l.comissao), 0) * 100) / 100;
}

/** Data AAAA-MM-DD válida (ou null). */
function data(v) {
	const t = String(v || '').trim().slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !isNaN(new Date(`${t}T12:00:00`)) ? t : null;
}

/** Datas do rastreamento: vazio vira null (o banco guarda a data "zero" do desktop). */
function dataHora(v) {
	const t = String(v || '').trim();
	if (!t) return null;
	const m = t.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2})?)?$/);
	return m && data(m[1]) ? `${m[1]} ${m[2] || '00:00'}:00` : undefined;
}

const decimal = (v, min = 0, max = 99999999) => {
	if (v === '' || v === null || v === undefined) return 0;
	const x = Number(String(v).replace(',', '.'));
	return Number.isFinite(x) && x >= min && x <= max ? Math.round(x * 100) / 100 : undefined;
};

module.exports = { chaveNfeValida, cfopValido, itemComSt, cfopsDaNota, redistribuirComissao, comissaoSemDestino, data, dataHora, decimal };
