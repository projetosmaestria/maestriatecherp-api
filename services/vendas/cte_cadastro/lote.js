const t = require('./tabelas');
const r = require('./regras');

/*
 * CT-e em lote a partir das notas de saída do SAX: regras puras (sem banco). O SAX desktop não tem este recurso: nele, cada
 * CT-e é digitado. O corpo montado aqui é o mesmo do cadastro (regras.normalizar) e a gravação é a de gravacao.salvar; o
 * banco fica em lote_notas.js.
 *
 *   configurar     confere a configuração que vale para todos os CT-e do lote
 *   agrupar        um CT-e por nota (padrão) ou um por remetente, destinatário e quem paga
 *   freteDoGrupo   valor do frete de um CT-e conforme a forma escolhida
 *   ratear         divide um total entre os CT-e pelo valor da carga, com os centavos no último
 *   montarCorpo    corpo do cadastro de CT-e
 */

const LIMITE_NOTAS = 100;
/** Formas de cobrar o frete. */
const FRETES_LOTE = {
	PERCENTUAL_NOTA: 'Percentual do total da nota', PERCENTUAL_CARGA: 'Percentual do valor da carga', POR_UNIDADE: 'Valor por unidade da carga',
	FIXO: 'Valor fixo por CT-e', TOTAL: 'Valor total dividido entre os CT-e',
};
const PAPEIS = { '': 'Conforme o frete da nota', 0: 'Remetente', 3: 'Destinatário', 4: 'Outro cliente' };
const SERVICO_PADRAO = 'Frete';
const n = (v) => Number(v) || 0;

/** Configuração do lote → { config, problemas }. */
function configurar(body = {}) {
	const p = [];
	const exigir = (ok, msg) => { if (!ok) p.push(msg); };
	const f = body.frete || {};
	const tom = body.tomador || {};
	const rec = body.recebimento || {};
	const valor = (v, rotulo) => {
		const x = r.numero(v);
		if (!Number.isFinite(x) || x < 0 || x > 99999999.99) { p.push(`${rotulo}: valor inválido.`); return 0; }
		return x;
	};
	const c = {
		filial: r.inteiro(body.filial), transacao: r.inteiro(body.transacao), serie: r.inteiro(body.serie),
		data_emissao: r.dataIso(body.data_emissao), data_saida: r.dataIso(body.data_saida), data_previsao: r.dataIso(body.data_previsao),
		vendedor: r.inteiro(body.vendedor), rntrc: r.digitos(body.rntrc), juntar: body.juntar === true || body.juntar === 'S',
		frete: { tipo: r.texto(f.tipo).toUpperCase(), valor: valor(f.valor, 'Valor do frete'), unidade: r.texto(f.unidade).toUpperCase(), minimo: valor(f.minimo, 'Frete mínimo') },
		servico: { servico: r.inteiro(body.servico && body.servico.servico), descricao: r.texto(body.servico && body.servico.descricao, 50) || SERVICO_PADRAO },
		tomador: { papel: r.texto(tom.papel), cliente: r.inteiro(tom.cliente) },
		cfop: r.digitos(body.cfop).slice(-3), unidade: r.texto(body.unidade).toUpperCase(),
		recebimento: { forma: r.inteiro(rec.forma), tipo: r.inteiro(rec.tipo) },
		motorista: r.inteiro(body.motorista), veiculo: r.inteiro(body.veiculo), observacoes: r.texto(body.observacoes),
	};
	exigir(c.filial, 'Escolha a empresa.');
	exigir(c.transacao, 'Escolha a transação.');
	exigir(c.serie, 'Escolha a série.');
	exigir(c.data_emissao, 'Informe a data de emissão.');
	exigir(c.data_saida, 'Informe a data de saída.');
	if (c.data_previsao && c.data_emissao) exigir(c.data_previsao >= c.data_emissao, 'A previsão de entrega é anterior à emissão.');
	exigir(c.vendedor, 'Escolha o vendedor.');
	exigir(c.rntrc.length === 8 && !/^0+$/.test(c.rntrc), 'Informe o RNTRC com 8 dígitos.');
	exigir(FRETES_LOTE[c.frete.tipo], 'Escolha como o frete é calculado.');
	exigir(c.frete.valor > 0, c.frete.tipo.startsWith('PERCENTUAL') ? 'Informe o percentual do frete.' : 'Informe o valor do frete.');
	if (c.frete.tipo.startsWith('PERCENTUAL')) exigir(c.frete.valor <= 100, 'O percentual do frete passa de 100%.');
	if (c.frete.tipo === 'POR_UNIDADE') exigir(t.UNIDADES[c.frete.unidade], 'Escolha a unidade em que o frete é cobrado.');
	exigir(PAPEIS[c.tomador.papel] !== undefined, 'Escolha quem paga o frete.');
	if (c.tomador.papel === '4') exigir(c.tomador.cliente, 'Escolha o cliente que paga o frete.');
	if (c.unidade) exigir(t.UNIDADES[c.unidade], 'Unidade da carga inválida.');
	exigir(c.observacoes.length <= t.LIMITES.observacoes, `As observações passam de ${t.LIMITES.observacoes} caracteres.`);
	return { config: c, problemas: [...new Set(p)] };
}

/** Papel do tomador na nota: o escolhido no lote ou o do frete dela. */
const papelDoTomador = (nota, config) => config.tomador.papel || nota.tomador;

/** Notas (formato de consulta.nota) → grupos; cada grupo é um CT-e. */
function agrupar(notas, config) {
	if (!config.juntar) return notas.map((x) => [x]);
	const mapa = new Map();
	for (const x of notas) {
		// Sem remetente ou destinatário a nota não tem com quem se juntar
		const chave = x.remetente && x.destinatario ? [x.remetente.codigo, x.destinatario.codigo, papelDoTomador(x, config), x.frete].join('|') : `n${x.documento.nota}`;
		mapa.set(chave, [...(mapa.get(chave) || []), x]);
	}
	return [...mapa.values()];
}

/** Carga somada das notas. A unidade que o CT-e não aceita vira a escolhida no lote. */
function cargaDoGrupo(grupo, config) {
	const itens = grupo.flatMap((x) => x.carga.itens).map((i) => (i.unidade || !config.unidade ? { ...i, unidade: i.unidade || i.unidade_original } : { quantidade: i.quantidade, unidade: config.unidade }));
	const maior = grupo.reduce((a, x) => (x.carga.valor > a.carga.valor ? x : a), grupo[0]);
	return { valor: r.arred(grupo.reduce((s, x) => s + n(x.carga.valor), 0)), produto: maior.carga.produto, itens: r.agruparCarga(itens) };
}

/** Quantidade da carga na unidade do frete (KG e TON se convertem). Peso bruto e líquido da mesma nota não se somam: consulta.nota traz um só. */
function quantidadeEm(itens, unidade) {
	const fator = { KG: { KG: 1, TON: 1000 }, TON: { KG: 0.001, TON: 1 } }[unidade] || { [unidade]: 1 };
	return itens.reduce((s, i) => s + n(i.quantidade) * (fator[i.unidade] || 0), 0);
}

/** Valor do frete de um CT-e; 0 quando não dá para calcular (`motivo` diz por quê). O TOTAL é dividido depois, em `ratear`. */
function freteDoGrupo(grupo, carga, { frete }) {
	let valor = 0;
	let motivo = '';
	if (frete.tipo === 'PERCENTUAL_NOTA') valor = (grupo.reduce((s, x) => s + n(x.documento.total), 0) * frete.valor) / 100;
	else if (frete.tipo === 'PERCENTUAL_CARGA') valor = (carga.valor * frete.valor) / 100;
	else if (frete.tipo === 'FIXO') valor = frete.valor;
	else if (frete.tipo === 'POR_UNIDADE') {
		valor = quantidadeEm(carga.itens, frete.unidade) * frete.valor;
		if (!valor) motivo = `A carga não tem quantidade em ${t.UNIDADES[frete.unidade]}: digite o frete.`;
	}
	if (valor > 0 && frete.tipo !== 'FIXO') valor = Math.max(valor, frete.minimo);
	return { valor: r.arred(valor), motivo };
}

/** Divide o total pelos pesos; os centavos que sobram vão para o último. Sem pesos, partes iguais. */
function ratear(total, pesos) {
	if (!pesos.length) return [];
	const soma = pesos.reduce((s, x) => s + n(x), 0);
	const partes = pesos.map((x) => r.arred(soma > 0 ? (total * n(x)) / soma : total / pesos.length));
	partes[partes.length - 1] = r.arred(total - partes.slice(0, -1).reduce((s, x) => s + x, 0));
	return partes;
}

/** Um valor só quando todas as notas têm o mesmo. */
const unico = (valores) => (new Set(valores).size === 1 ? valores[0] : 0);

/**
 * Corpo do cadastro de CT-e.
 * @param {object} x { grupo, carga, config, empresa: { uf, municipio }, tomador: parte que paga, frete, cfop, parcelas: { forma, parcelas } }
 */
function montarCorpo({ grupo, carga, config, empresa, tomador, frete, cfop, parcelas = null }) {
	const [primeira] = grupo;
	const papel = papelDoTomador(primeira, config);
	return {
		tipo: '0', servico: '0', filial: config.filial, transacao: config.transacao, serie: config.serie, numero: 0,
		data_emissao: config.data_emissao, data_saida: config.data_saida, data_previsao: config.data_previsao, vendedor: config.vendedor, cfop,
		envio: { uf: empresa.uf, municipio: empresa.municipio }, inicio: primeira.inicio, fim: primeira.fim,
		remetente: primeira.remetente.codigo, destinatario: primeira.destinatario.codigo, expedidor: 0, recebedor: 0,
		tomador: { papel, cliente: papel === '4' ? config.tomador.cliente : 0, contribuinte: tomador ? tomador.contribuinte : '' },
		retira: true, modalidade_frete: primeira.frete, servicos: [{ ...config.servico, valor: frete }],
		documentos: grupo.map((x) => x.documento), carga: { ...carga, outras: '' }, rntrc: config.rntrc, observacoes: config.observacoes,
		motorista: config.motorista, veiculo: config.veiculo || unico(grupo.map((x) => n(x.veiculo))),
		impostos: { calcular: true, icms: { cst: empresa.cst_padrao } }, parcelas: parcelas ? parcelas.parcelas : [], forma: parcelas ? parcelas.forma : {},
	};
}

module.exports = { LIMITE_NOTAS, FRETES_LOTE, PAPEIS, configurar, papelDoTomador, agrupar, cargaDoGrupo, quantidadeEm, freteDoGrupo, ratear, montarCorpo };
