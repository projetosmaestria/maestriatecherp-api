const { ErroBaixa } = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Relatório de comissões: funções puras — filtros e opções conferidos, os grupos por vendedor com os totais e o texto dos
 * filtros. Quem lê o banco é consulta.js.
 */

const erro = (status, mensagem) => new ErroBaixa(status, mensagem, [mensagem]);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(texto(v)) ? Number(v) : 0);
const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(texto(v)) ? texto(v) : '');
const sim = (v) => v === true || v === 'S' || v === '1' || v === 1;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const dias = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);
const dataBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

/**
 * Filtros da tela, conferidos. Períodos (`<periodo>_de` / `<periodo>_ate`) podem ser combinados; ao menos um é
 * obrigatório (o relatório lê a tabela de comissões inteira sem ele), com até LIMITES.dias dias cada.
 */
function filtros(q = {}) {
	const f = {
		empresa: inteiro(q.empresa), vendedor: inteiro(q.vendedor), liberado: t.SIM_NAO[texto(q.liberado).toUpperCase()] ? texto(q.liberado).toUpperCase() : '',
		pago: t.SIM_NAO[texto(q.pago).toUpperCase()] ? texto(q.pago).toUpperCase() : '',
		atacado_varejo: t.ATACADO_VAREJO[texto(q.atacado_varejo).toUpperCase()] ? texto(q.atacado_varejo).toUpperCase() : '',
		texto: texto(q.texto).slice(0, 100), periodos: {},
	};
	for (const p of Object.keys(t.PERIODOS)) {
		const de = data(q[`${p}_de`]);
		const ate = data(q[`${p}_ate`]);
		if (!de && !ate) continue;
		if (de && ate && de > ate) throw erro(422, `O período "${t.PERIODOS[p]}" está invertido: a data inicial é depois da final.`);
		if (de && ate && dias(de, ate) > t.LIMITES.dias) throw erro(422, `O período "${t.PERIODOS[p]}" vai até ${t.LIMITES.dias.toLocaleString('pt-BR')} dias.`);
		f.periodos[p] = { de, ate };
	}
	if (!Object.keys(f.periodos).length) throw erro(422, 'Informe ao menos um período (cadastro, vencimento, pagamento, pagamento do título ou liberação).');
	return f;
}

/** Opções de exibição, conferidas com o que o usuário pode ver (`pode`: { baseEfetiva, itens }). */
function opcoes(q = {}, pode = {}) {
	return {
		ordem: t.ORDENS[q.ordem] ? q.ordem : 'nome',
		base: pode.baseEfetiva && q.base === 'efetiva' ? 'efetiva' : 'venda',
		cliente: t.NOMES_CLIENTE[q.cliente] ? q.cliente : 'nome',
		itens: !!pode.itens && sim(q.itens),
		parcela: q.parcela === undefined ? true : sim(q.parcela),
		pagina_vendedor: sim(q.pagina_vendedor),
		pedido: sim(q.pedido),
	};
}

/**
 * Soma da base: com "venda/parcela", a mesma venda ou parcela entra uma vez só (dois vendedores na mesma nota não dobram
 * a base); com a base efetiva, cada comissão tem a sua.
 */
function somaBase(linhas, base) {
	if (base === 'efetiva') return linhas.reduce((s, l) => s + (Number(l.base) || 0), 0);
	const vistas = new Map();
	for (const l of linhas) vistas.set(`${l.nota}-${l.titulo_receber}`, Number(l.base) || 0);
	return [...vistas.values()].reduce((s, v) => s + v, 0);
}

function totais(linhas, base) {
	const b = somaBase(linhas, base);
	const comissao = linhas.reduce((s, l) => s + (Number(l.comissao) || 0), 0);
	return {
		quantidade: linhas.length, base: r2(b), comissao: r2(comissao), paga: r2(linhas.reduce((s, l) => s + (Number(l.comissao_paga) || 0), 0)),
		percentual: r2(b) !== 0 ? Math.round((comissao * 100 / b) * 100) / 100 : 0,
	};
}

/** Grupos por vendedor na ordem das linhas (já ordenadas pela consulta), com os totais do vendedor e o geral. */
function agrupar(linhas, base) {
	const grupos = [];
	let atual = null;
	for (const l of linhas) {
		if (!atual || atual.vendedor !== l.vendedor) {
			atual = { vendedor: l.vendedor, vendedor_nome: l.vendedor_nome, indicacao: l.indicacao, linhas: [] };
			grupos.push(atual);
		}
		atual.linhas.push(l);
	}
	return { grupos: grupos.map((g) => ({ ...g, totais: totais(g.linhas, base) })), geral: totais(linhas, base) };
}

/** Texto dos filtros e opções para o cabeçalho do PDF e da planilha. `nomes`: { empresa, vendedor } já com o texto. */
function descrever(f, o, nomes = {}) {
	const partes = [`Empresa: ${nomes.empresa || 'todas'}`, `Vendedor/indicação: ${nomes.vendedor || 'todos'}`];
	for (const [p, v] of Object.entries(f.periodos)) partes.push(`${t.PERIODOS[p]}: ${dataBr(v.de) || '...'} até ${dataBr(v.ate) || '...'}`);
	if (f.liberado) partes.push(`Liberadas: ${t.SIM_NAO[f.liberado].toLowerCase()}`);
	if (f.pago) partes.push(`Pagas: ${t.SIM_NAO[f.pago].toLowerCase()}`);
	if (f.atacado_varejo) partes.push(`Clientes de ${t.ATACADO_VAREJO[f.atacado_varejo].toLowerCase()}`);
	if (f.texto) partes.push(`Busca: "${f.texto}"`);
	partes.push(`Base: ${t.BASES[o.base].toLowerCase()}`, `Ordem: ${t.ORDENS[o.ordem].toLowerCase()}`);
	return partes.join(' · ');
}

module.exports = { erro, inteiro, filtros, opcoes, somaBase, totais, agrupar, descrever };
