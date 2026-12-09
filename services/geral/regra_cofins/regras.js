const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras de tributação do Cofins, PIS/Pasep e CSLL (SAX desktop: VENDAS/RegrasCofins.pas e CadRegraCofins.pas,
 * permissão 355). Funções puras: conferência e normalização do que a tela manda, conflito com outra regra e prioridade.
 * Quem lê e grava é consulta.js / gravacao.js. O cálculo que usa as regras fica em services/fiscal/tributacao/regras/cofins.js.
 *
 * A regra vale para uma combinação de tipo de transação, emitente, destinatário (com as UFs), produtos (geral,
 * condicional ou específica por produtos, classificações fiscais, grupos ou padronizados), serviços (geral ou
 * específica por serviços ou grupos), regras de CFOP e transações. Itens em itens_regra_cofins: PROD_SERV 'P'
 * (produto/classificação/grupo/padronizado), 'S' (serviço/grupo de serviços), 'C' (regra de CFOP) e 'T' (transação,
 * com a FILIAL). UFs em itens_regra_cofins_uf ("*" = todas).
 */

const TAMANHO_DESCRICAO = 100;
const TAMANHO_JUSTIFICATIVA = 5000;
const MAX_ALIQUOTA = 100;
const MAX_VALOR_RETENCAO = 99999999.99; // DECIMAL(10,2)
const MAX_ITENS = 5000;
const SEM_TIPOS = 'N'.repeat(t.TIPOS_PRODUTO.length);

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sn = (v, padrao = 'N') => (v === undefined || v === null || v === '' ? padrao : v === true || v === 'S' || v === 1 || v === '1' ? 'S' : 'N');
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = texto(v);
	if (!s) return 0;
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}
const arredonda = (v, casas = 2) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;
const chaves = (mapa) => Object.keys(mapa);

/** Valor de um domínio: o padrão quando não veio; anota o problema quando veio e não existe. */
function umDe(valor, validos, padrao, rotulo, problemas) {
	const v = texto(valor).toUpperCase();
	if (v === '') return padrao;
	if (validos.includes(v)) return v;
	problemas.push(`${rotulo}: valor inválido ("${v}").`);
	return padrao;
}

/** Itens de uma lista sem repetir: [{ codigo, filial }]. */
function itensDaLista(brutos, { comFilial = false } = {}) {
	const vistos = new Set();
	const saida = [];
	for (const x of Array.isArray(brutos) ? brutos.slice(0, MAX_ITENS) : []) {
		const objeto = typeof x === 'object' && x !== null;
		const bruto = texto(objeto ? x.codigo : x);
		if (!/^\d+$/.test(bruto) || !Number(bruto)) continue;
		const filial = comFilial && objeto ? inteiro(x.filial) : 0;
		const k = `${Number(bruto)}/${filial}`;
		if (vistos.has(k)) continue;
		vistos.add(k);
		saida.push({ codigo: Number(bruto), filial });
	}
	return saida;
}

/** UFs do destinatário: lista sem repetir; vazia ou com "*" = todas (["*"]). */
function ufsDe(brutas, problemas) {
	const lista = (Array.isArray(brutas) ? brutas : []).map((u) => texto(u).toUpperCase()).filter(Boolean);
	if (!lista.length || lista.includes('*')) return ['*'];
	const invalidas = lista.filter((u) => !t.UFS.includes(u));
	if (invalidas.length) problemas.push(`UF do destinatário inválida: ${[...new Set(invalidas)].join(', ')}.`);
	return t.UFS.filter((u) => lista.includes(u));
}

/** Alíquota em %, de 0 a 100. */
function aliquota(v, rotulo, p) {
	const n = numero(v);
	if (!Number.isFinite(n) || n < 0 || n > MAX_ALIQUOTA) { p.push(`A alíquota ${rotulo} vai de 0 a 100%.`); return 0; }
	return arredonda(n, 2);
}

function justificativa(v, rotulo, p) {
	const j = texto(v);
	if (j.length > TAMANHO_JUSTIFICATIVA) p.push(`A justificativa ${rotulo} vai até ${TAMANHO_JUSTIFICATIVA} caracteres.`);
	return j;
}

/** PIS ou Cofins: alíquota, CST, o que entra na base e a justificativa. `sufixo` = 'PIS' | 'COFINS'. */
function contribuicao(d, rotulo, p) {
	const cst = texto(d.cst || '99').padStart(2, '0');
	if (!t.NOME_CST[cst]) p.push(`Escolha o CST ${rotulo}.`);
	return {
		aliquota: aliquota(d.aliquota, rotulo, p), cst,
		// INCIDENCIA_PIS/COFINS é a posição do botão do desktop ("Valor ICMS incide na base?"): 0 = sim, 1 = não
		incidencia: sn(d.icms_na_base, 'S') === 'S' ? 0 : 1,
		ipi: sn(d.ipi_na_base, 'S'), ii: sn(d.ii_na_base, 'S'), outras: sn(d.outras_na_base, 'S'), subtrairSt: sn(d.subtrair_st), somarTotal: sn(d.somar_total),
		justificativa: justificativa(d.justificativa, rotulo, p),
	};
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regras_cofins, todas as que o desktop grava), itens: [{ tipo, codigo, filial }], ufs: ['*'] | ['PR', ...] }.
 */
function normalizar(d) {
	const p = [];
	const descricao = texto(d.descricao);
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) p.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	const emit = d.emitente || {};
	const dest = d.destinatario || {};
	const pessoa = umDe(dest.pessoa, chaves(t.PESSOAS), '*', 'Pessoa do destinatário', p);
	const colunas = {
		DESCRICAO: descricao, TIPO_TRANS: umDe(d.tipo_trans, chaves(t.TRANSACOES), '*', 'Tipo de transação', p),
		ORIGEM: umDe(emit.origem, chaves(t.LOCAIS), '*', 'Origem do emitente', p), REGIME_EMIT: umDe(emit.regime, chaves(t.REGIMES), '*', 'Regime do emitente', p),
		ATIV_EMIT: umDe(emit.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do emitente', p),
		DESTINO: umDe(dest.destino, chaves(t.LOCAIS), '*', 'Destino', p), PESSOA_DEST: pessoa,
		// Pessoa física é sempre consumidor final (cmbPessoaDestChange)
		CONSUM_FINAL: pessoa === 'F' ? 'S' : umDe(dest.consumidor_final, chaves(t.SIM_NAO), '*', 'Consumidor final', p),
		SUFR_DEST: umDe(dest.suframa, chaves(t.SIM_NAO), '*', 'SUFRAMA do destinatário', p),
		ATIV_DEST: umDe(dest.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do destinatário', p),
		REGIME_TRIBUT: umDe(dest.regime, chaves(t.REGIMES), '*', 'Regime do destinatário', p),
	};
	const ufs = ufsDe(dest.ufs, p);
	const itens = [];

	// Produtos
	const prod = d.produtos || {};
	colunas.APLIC_PROD = umDe(prod.tipo, chaves(t.APLICACOES_PRODUTO), 'G', 'Aplicação nos produtos', p);
	colunas.SUBAPLIC_PROD = colunas.APLIC_PROD === 'E' ? umDe(prod.lista, chaves(t.LISTAS_PRODUTO), 'P', 'Lista de produtos', p) : 'P';
	if (colunas.APLIC_PROD === 'E') {
		const lidas = itensDaLista(prod.itens);
		if (!lidas.length) p.push(`Produtos: inclua ao menos um item em ${t.LISTAS_PRODUTO[colunas.SUBAPLIC_PROD].rotulo.toLowerCase()} (aplicação específica).`);
		lidas.forEach((x) => itens.push({ tipo: 'P', codigo: x.codigo, filial: 0 }));
	}
	const cond = prod.condicional || {};
	const condicional = colunas.APLIC_PROD === 'C';
	const tipos = Array.isArray(cond.tipos) ? cond.tipos : [];
	Object.assign(colunas, {
		GRUPO: condicional ? inteiro(cond.grupo) : 0, SUBGRUPO: condicional ? inteiro(cond.subgrupo) : 0, MARCA: condicional ? inteiro(cond.marca) : 0,
		CLASS_FISCAL: condicional ? inteiro(cond.classificacao_fiscal) : 0, FORNECEDOR: condicional ? inteiro(cond.fornecedor) : 0,
		TIPO_PROD: condicional ? t.TIPOS_PRODUTO.map((_, i) => (tipos[i] === true || tipos[i] === 'S' ? 'S' : 'N')).join('') : SEM_TIPOS,
	});
	if (condicional && colunas.TIPO_PROD === SEM_TIPOS) p.push('Produtos (condicional): marque ao menos um tipo de produto.');
	if (colunas.SUBGRUPO && !colunas.GRUPO) p.push('Produtos (condicional): escolha o grupo do subgrupo.');

	// Serviços
	const serv = d.servicos || {};
	colunas.APLIC_SERV = umDe(serv.tipo, chaves(t.APLICACOES_SERVICO), 'N', 'Aplicação nos serviços', p);
	colunas.SUBAPLIC_SERV = colunas.APLIC_SERV === 'E' ? umDe(serv.lista, chaves(t.LISTAS_SERVICO), 'S', 'Lista de serviços', p) : 'S';
	if (colunas.APLIC_SERV === 'E') {
		const lidas = itensDaLista(serv.itens);
		if (!lidas.length) p.push(`Serviços: inclua ao menos um item em ${t.LISTAS_SERVICO[colunas.SUBAPLIC_SERV].rotulo.toLowerCase()} (aplicação específica).`);
		lidas.forEach((x) => itens.push({ tipo: 'S', codigo: x.codigo, filial: 0 }));
	}
	if (colunas.APLIC_PROD === 'N' && colunas.APLIC_SERV === 'N') p.push('A regra precisa valer para produtos e/ou serviços.');

	// Regras de CFOP e transações
	const cfop = d.cfop || {};
	colunas.APLIC_CFOP = umDe(cfop.tipo, chaves(t.APLICACOES_CFOP), 'G', 'Aplicação nos CFOPs', p);
	if (colunas.APLIC_CFOP === 'E') {
		const lidas = itensDaLista(cfop.itens);
		if (!lidas.length) p.push('CFOP: inclua ao menos uma regra de CFOP (aplicação específica).');
		lidas.forEach((x) => itens.push({ tipo: 'C', codigo: x.codigo, filial: 0 }));
	}
	const trans = d.transacoes || {};
	colunas.APLIC_TRANS = umDe(trans.tipo, chaves(t.APLICACOES_TRANSACAO), 'G', 'Aplicação nas transações', p);
	if (colunas.APLIC_TRANS === 'E') {
		const lidas = itensDaLista(trans.itens, { comFilial: true });
		if (!lidas.length) p.push('Transações: inclua ao menos uma transação (aplicação específica).');
		if (lidas.some((x) => !x.filial)) p.push('Transações: informe a empresa de cada transação.');
		lidas.forEach((x) => itens.push({ tipo: 'T', codigo: x.codigo, filial: x.filial }));
	}

	// Tributação
	const pis = contribuicao(d.pis || {}, 'do PIS/Pasep', p);
	const cofins = contribuicao(d.cofins || {}, 'da Cofins', p);
	const csll = d.csll || {};
	// A retenção acima de um valor só vale com serviços (cmbServTipoAplicChange zera o valor sem serviços)
	const retencao = colunas.APLIC_SERV === 'N' ? 0 : numero(d.valor_minimo_retencao);
	if (!Number.isFinite(retencao) || retencao < 0 || retencao > MAX_VALOR_RETENCAO) p.push('Informe um valor mínimo de retenção válido.');
	Object.assign(colunas, {
		ALIQ_PIS: pis.aliquota, CST_PIS: pis.cst, INCIDENCIA_PIS: pis.incidencia, JUST_PISPASEP: pis.justificativa,
		INCIDENCIA_IPI_PIS: pis.ipi, INCIDENCIA_II_PIS: pis.ii, INCIDENCIA_OUTRAS_PIS: pis.outras, SUBTRAIR_ICMSST_BASE_PIS: pis.subtrairSt, SOMAR_PIS_TOTAL_NOTA_FISCAL: pis.somarTotal,
		ALIQ_COFINS: cofins.aliquota, CST_COFINS: cofins.cst, INCIDENCIA_COFINS: cofins.incidencia, JUST_COFINS: cofins.justificativa,
		INCIDENCIA_IPI_COFINS: cofins.ipi, INCIDENCIA_II_COFINS: cofins.ii, INCIDENCIA_OUTRAS_COFINS: cofins.outras, SUBTRAIR_ICMSST_BASE_COFINS: cofins.subtrairSt,
		SOMAR_COFINS_TOTAL_NOTA_FISCAL: cofins.somarTotal,
		ALIQ_CSLL: aliquota(csll.aliquota, 'da CSLL', p), JUST_CSLL: justificativa(csll.justificativa, 'da CSLL', p),
		FRETE_BASE: sn(d.frete_base, 'S'), RETER_VALOR: sn(d.reter), VALOR_MINIMO_RETENCAO: Number.isFinite(retencao) ? arredonda(retencao, 2) : 0,
		TOTALIZA_EM_CSLL: sn(d.totaliza_csll),
	});

	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, itens, ufs };
}

// Condições que, iguais, fazem duas regras disputarem o mesmo item (as do filtro do cálculo, sem a ordem de desempate).
// As de produto e as de serviço são conferidas cada uma no seu lado: no cálculo de um produto a aplicação nos serviços
// não entra (e vice-versa), então duas regras com o mesmo produto disputam o produto mesmo que uma não valha para serviços
const CHAVE_CONFLITO = ['TIPO_TRANS', 'ORIGEM', 'REGIME_EMIT', 'ATIV_EMIT', 'DESTINO', 'PESSOA_DEST', 'CONSUM_FINAL', 'SUFR_DEST', 'ATIV_DEST',
	'REGIME_TRIBUT', 'APLIC_CFOP', 'APLIC_TRANS'];
const LADO_PRODUTO = ['APLIC_PROD', 'SUBAPLIC_PROD'];
const LADO_SERVICO = ['APLIC_SERV', 'SUBAPLIC_SERV'];
const CONDICIONAL = ['GRUPO', 'SUBGRUPO', 'MARCA', 'CLASS_FISCAL', 'FORNECEDOR'];

/**
 * Conflito entre a regra nova e outra (btnGravarClick do desktop, conferido regra a regra): mesmas condições, alguma UF
 * em comum ("*" cruza com todas), alguma regra de CFOP e transação em comum (quando específicas) e algum produto ou
 * serviço que as duas alcançam com a mesma aplicação (geral; condicional com os mesmos filtros e um tipo de produto em
 * comum; específica pela mesma lista com um item em comum). `outra` = { colunas, itens, ufs }.
 * Devolve [] (não conflita) ou o que as duas têm em comum.
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	const igual = (k) => String(a[k]) === String(o[k]);
	if (!CHAVE_CONFLITO.every(igual)) return [];
	const ufsComuns = nova.ufs.includes('*') ? outra.ufs : outra.ufs.includes('*') ? nova.ufs : nova.ufs.filter((u) => outra.ufs.includes(u));
	if (!ufsComuns.length) return [];
	const cruza = (tipo) => {
		const deles = new Set(outra.itens.filter((x) => x.tipo === tipo).map((x) => `${x.codigo}/${x.filial || 0}`));
		return nova.itens.some((x) => x.tipo === tipo && deles.has(`${x.codigo}/${x.filial || 0}`));
	};
	if (a.APLIC_CFOP === 'E' && !cruza('C')) return [];
	if (a.APLIC_TRANS === 'E' && !cruza('T')) return [];
	const emComum = [ufsComuns.includes('*') ? 'todas as UFs' : `UF ${ufsComuns.join(', ')}`];
	let produtos = a.APLIC_PROD !== 'N' && LADO_PRODUTO.every(igual);
	if (produtos && a.APLIC_PROD === 'C') produtos = CONDICIONAL.every(igual) && [...a.TIPO_PROD].some((x, i) => x === 'S' && String(o.TIPO_PROD || '')[i] === 'S');
	if (produtos && a.APLIC_PROD === 'E') produtos = cruza('P');
	const servicos = a.APLIC_SERV !== 'N' && LADO_SERVICO.every(igual) && (a.APLIC_SERV !== 'E' || cruza('S'));
	if (!produtos && !servicos) return [];
	if (produtos) emComum.push(a.APLIC_PROD === 'E' ? t.LISTAS_PRODUTO[a.SUBAPLIC_PROD].rotulo.toLowerCase() : a.APLIC_PROD === 'C' ? 'as mesmas condições de produto' : 'todos os produtos');
	if (servicos) emComum.push(a.APLIC_SERV === 'E' ? t.LISTAS_SERVICO[a.SUBAPLIC_SERV].rotulo.toLowerCase() : 'todos os serviços');
	if (a.APLIC_CFOP === 'E') emComum.push('regras de CFOP');
	if (a.APLIC_TRANS === 'E') emComum.push('transações');
	return emComum;
}

/** Prioridade pelos produtos, como a listagem do desktop: 1 específica, 2 condicional, 3 geral, 4 só serviços. */
const prioridade = (colunas) => ({ E: 1, C: 2, G: 3 }[colunas.APLIC_PROD] || 4);

module.exports = { CHAVE_CONFLITO, SEM_TIPOS, TAMANHO_DESCRICAO, erro, inteiro, numero, normalizar, conflito, prioridade };
