const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras de tributação do IPI e do II (SAX desktop: VENDAS/RegrasIPIeII.pas e CadRegraIPIeII.pas, permissão 357).
 * Funções puras: conferência e normalização do que a tela manda, conflito com outra regra e prioridade. Quem lê e
 * grava é consulta.js / gravacao.js. O cálculo que usa as regras fica em services/fiscal/tributacao/regras/ipi.js.
 *
 * A regra vale para uma combinação de operação (entrada/saída, domínio, tipo de transação, empresa), emitente,
 * destinatário (com as UFs), cidades do destinatário (geral ou específica), transações (específica, geral ou não
 * aplicável) e produtos (geral, condicional ou específica por produtos, classificações fiscais, grupos ou origens).
 * Itens em itens_regra_ipi_ii: TIPO 'L' cidade (código IBGE), 'T' transação (com a FILIAL), 'P' produto/classificação/
 * grupo e 'O' origem. UFs em itens_regra_ipi_ii_uf ("*" = todas).
 */

const TAMANHO_DESCRICAO = 100;
const TAMANHO_JUSTIFICATIVA = 5000;
const MAX_ALIQUOTA = 1000; // a TIPI tem alíquotas acima de 100% (ex.: cigarros)
const MAX_VALOR_UNIDADE = 999999999;
const MAX_TEC = 999.99; // DECIMAL(5,2)
const MAX_ITENS = 5000;
const SEM_TIPOS = 'N'.repeat(t.TIPOS_PRODUTO.length);

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sn = (v) => (v === true || v === 'S' || v === 1 || v === '1' ? 'S' : 'N');
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = texto(v);
	if (!s) return 0;
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}
const arredonda = (v, casas) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;
const chaves = (mapa) => Object.keys(mapa);

/** Valor de um domínio: o padrão quando não veio; anota o problema quando veio e não existe. */
function umDe(valor, validos, padrao, rotulo, problemas) {
	const v = texto(valor).toUpperCase();
	if (v === '') return padrao;
	if (validos.includes(v)) return v;
	problemas.push(`${rotulo}: valor inválido ("${v}").`);
	return padrao;
}

/** Itens de uma lista sem repetir. Com `zeroValido` o código 0 conta (origem 0 = nacional). */
function itensDaLista(brutos, { comFilial = false, zeroValido = false } = {}) {
	const vistos = new Set();
	const saida = [];
	for (const x of Array.isArray(brutos) ? brutos.slice(0, MAX_ITENS) : []) {
		const objeto = typeof x === 'object' && x !== null;
		const bruto = texto(objeto ? x.codigo : x);
		if (!/^\d+$/.test(bruto)) continue;
		const codigo = Number(bruto);
		if (!codigo && !zeroValido) continue;
		const filial = comFilial && objeto ? inteiro(x.filial) : 0;
		const k = `${codigo}/${filial}`;
		if (vistos.has(k)) continue;
		vistos.add(k);
		saida.push({ codigo, filial });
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

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regras_ipi_ii, sem DATA_REGRA), itens: [{ tipo, codigo, filial }], ufs: ['*'] | ['PR', ...] }.
 */
function normalizar(d) {
	const p = [];
	const descricao = texto(d.descricao);
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) p.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);

	const entSai = umDe(d.ent_sai, chaves(t.ENTRADA_SAIDA), 'S', 'Entrada/saída', p);
	const emit = d.emitente || {};
	const dest = d.destinatario || {};
	const colunas = {
		DESCRICAO: descricao, FILIAL: inteiro(d.filial), ENT_SAI: entSai,
		DOMINIO: umDe(d.dominio, chaves(t.DOMINIOS), '*', 'Domínio', p), TIPO_TRANS: umDe(d.tipo_trans, chaves(t.TRANSACOES), '*', 'Tipo de transação', p),
		REGIME_EMIT: umDe(emit.regime, chaves(t.REGIMES), '*', 'Regime do emitente', p), SUFR_EMIT: umDe(emit.suframa, chaves(t.SIM_NAO), '*', 'SUFRAMA do emitente', p),
		ATIV_EMIT: umDe(emit.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do emitente', p),
		REGIME_DEST: umDe(dest.regime, chaves(t.REGIMES), '*', 'Regime do destinatário', p),
		CONSUM_FINAL: umDe(dest.consumidor_final, chaves(t.SIM_NAO), '*', 'Consumidor final', p),
		SUFR_DEST: umDe(dest.suframa, chaves(t.SIM_NAO), '*', 'SUFRAMA do destinatário', p),
		ATIV_DEST: umDe(dest.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do destinatário', p),
	};
	const ufs = ufsDe(dest.ufs, p);
	const itens = [];

	// Cidades do destinatário
	const local = d.localidades || {};
	colunas.APLIC_LOCAL = umDe(local.tipo, chaves(t.APLICACOES_LOCAL), 'G', 'Aplicação nas cidades', p);
	if (colunas.APLIC_LOCAL === 'E') {
		const lidas = itensDaLista(local.itens);
		if (!lidas.length) p.push('Cidades: inclua ao menos uma cidade (aplicação específica).');
		lidas.forEach((x) => itens.push({ tipo: 'L', codigo: x.codigo, filial: 0 }));
	}

	// Transações (a da empresa da regra, quando a regra é de uma empresa)
	const trans = d.transacoes || {};
	colunas.APLIC_TRANS = umDe(trans.tipo, chaves(t.APLICACOES_TRANSACAO), 'G', 'Aplicação nas transações', p);
	if (colunas.APLIC_TRANS === 'E') {
		const lidas = itensDaLista(trans.itens, { comFilial: true });
		if (!lidas.length) p.push('Transações: inclua ao menos uma transação (aplicação específica).');
		if (lidas.some((x) => !x.filial)) p.push('Transações: informe a empresa de cada transação.');
		if (colunas.FILIAL && lidas.some((x) => x.filial && x.filial !== colunas.FILIAL)) p.push(`Transações: a regra é da empresa ${colunas.FILIAL}; todas as transações precisam ser dela.`);
		lidas.forEach((x) => itens.push({ tipo: 'T', codigo: x.codigo, filial: x.filial }));
	}

	// Produtos
	const prod = d.produtos || {};
	colunas.APLIC_PROD = umDe(prod.tipo, chaves(t.APLICACOES_PRODUTO), 'G', 'Aplicação nos produtos', p);
	colunas.SUBAPLIC_PROD = colunas.APLIC_PROD === 'E' ? umDe(prod.lista, chaves(t.LISTAS_PRODUTO), 'P', 'Lista de produtos', p) : 'P';
	if (colunas.APLIC_PROD === 'E') {
		const lista = t.LISTAS_PRODUTO[colunas.SUBAPLIC_PROD];
		const origem = colunas.SUBAPLIC_PROD === 'O';
		const lidas = itensDaLista(prod.itens, { zeroValido: origem });
		if (!lidas.length) p.push(`Produtos: inclua ao menos um item em ${lista.rotulo.toLowerCase()} (aplicação específica).`);
		if (origem && lidas.some((x) => x.codigo > 8)) p.push('Produtos: a origem vai de 0 a 8.');
		lidas.forEach((x) => itens.push({ tipo: lista.tipo, codigo: x.codigo, filial: 0 }));
	}
	const cond = prod.condicional || {};
	const condicional = colunas.APLIC_PROD === 'C';
	const tipos = Array.isArray(cond.tipos) ? cond.tipos : [];
	const origemTexto = texto(cond.origem);
	const origem = origemTexto === '' || origemTexto === '-1' ? -1 : /^\d$/.test(origemTexto) && Number(origemTexto) <= 8 ? Number(origemTexto) : NaN;
	if (condicional && Number.isNaN(origem)) p.push('Produtos (condicional): origem inválida.');
	Object.assign(colunas, {
		GRUPO: condicional ? inteiro(cond.grupo) : 0, SUBGRUPO: condicional ? inteiro(cond.subgrupo) : 0, MARCA: condicional ? inteiro(cond.marca) : 0,
		CLASS_FISCAL: condicional ? inteiro(cond.classificacao_fiscal) : 0,
		TIPO_PROD: condicional ? t.TIPOS_PRODUTO.map((_, i) => (tipos[i] === true || tipos[i] === 'S' ? 'S' : 'N')).join('') : SEM_TIPOS,
		ORIGEM_CST: condicional && !Number.isNaN(origem) ? origem : -1,
	});
	if (condicional && colunas.TIPO_PROD === SEM_TIPOS) p.push('Produtos (condicional): marque ao menos um tipo de produto.');
	if (colunas.SUBGRUPO && !colunas.GRUPO) p.push('Produtos (condicional): escolha o grupo do subgrupo.');

	// IPI
	const ipi = d.ipi || {};
	const csts = t.CSTS[entSai].map(([c]) => c);
	const cst = texto(ipi.cst).padStart(2, '0');
	if (!csts.includes(cst)) p.push(`Escolha o CST do IPI de ${entSai === 'E' ? 'entrada' : 'saída'}.`);
	const comValor = t.CSTS_COM_VALOR.includes(cst);
	const tributacao = comValor ? umDe(ipi.tipo_tributacao, chaves(t.TRIBUTACOES), 'A', 'Modo de tributação', p) : 'A';
	const valor = comValor ? numero(ipi.aliquota) : 0;
	const maximo = tributacao === 'A' ? MAX_ALIQUOTA : MAX_VALOR_UNIDADE;
	if (!Number.isFinite(valor) || valor < 0 || valor > maximo) p.push(tributacao === 'A' ? 'A alíquota do IPI vai de 0 a 1.000%.' : 'Informe um valor por unidade válido.');
	else if (t.CSTS_VALOR_OBRIGATORIO.includes(cst) && !(valor > 0)) p.push(`Com o CST ${cst}, informe a ${tributacao === 'A' ? 'alíquota' : 'valor por unidade'} do IPI.`);
	const livro = umDe(ipi.livro_fiscal, chaves(t.LIVROS), 'T', 'Livro fiscal', p);
	const selo = Number(inteiro(ipi.selo));
	if (selo && !t.SELOS.some(([c]) => c === selo)) p.push('Selo de controle inválido.');
	const qtdeSelos = selo ? inteiro(ipi.qtde_selos) : 0;
	const classeEnq = texto(ipi.classe_enquadramento).toUpperCase();
	if (classeEnq.length > 5) p.push('A classe de enquadramento vai até 5 caracteres.');
	const enq = texto(ipi.enquadramento) || '999';
	if (!t.ENQUADRAMENTOS.some(([c]) => c === enq)) p.push('Enquadramento legal inválido.');
	const justificativa = texto(ipi.justificativa);
	if (justificativa.length > TAMANHO_JUSTIFICATIVA) p.push(`A justificativa vai até ${TAMANHO_JUSTIFICATIVA} caracteres.`);
	Object.assign(colunas, {
		CST_IPI: cst, TIPO_TRIBUT_IPI: tributacao, ALIQ_VAL_IPI: Number.isFinite(valor) ? arredonda(valor, 4) : 0,
		// Frete, seguro e outras despesas só entram na base com a alíquota (cmbModoTributacaoChange)
		FRETE_BASE: tributacao === 'A' ? sn(ipi.frete_base) : 'N', SUBTRAI_DESCONTO_BASE_IPI: sn(ipi.subtrai_desconto),
		SELO: selo, QTDE_SELOS: qtdeSelos, CLASSE_ENQ: classeEnq, ENQ_LEGAL: enq, JUST_IPI: justificativa,
		LIVRO_FISC_IPI: livro, CREDITAR_IPI: t.LIVROS_COM_CREDITO.includes(livro) ? sn(ipi.creditar ?? 'S') : 'N',
	});

	// II: a alíquota (TEC) só vale fora das operações nacionais (cmbDominioChange)
	const ii = d.ii || {};
	const tec = colunas.DOMINIO === 'N' ? 0 : numero(ii.tec);
	if (!Number.isFinite(tec) || tec < 0 || tec > MAX_TEC) p.push('A alíquota do II (TEC) vai de 0 a 999,99%.');
	colunas.TEC = Number.isFinite(tec) ? arredonda(tec, 2) : 0;
	colunas.II_INCIDE_TOTAL_PRODUTOS = sn(ii.incide_total_produtos ?? 'S');

	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, itens, ufs };
}

// Condições que, iguais, fazem duas regras disputarem a mesma venda (as do filtro do cálculo, sem a ordem de desempate)
const CHAVE_CONFLITO = ['ENT_SAI', 'FILIAL', 'DOMINIO', 'TIPO_TRANS', 'REGIME_EMIT', 'SUFR_EMIT', 'ATIV_EMIT', 'REGIME_DEST', 'CONSUM_FINAL', 'SUFR_DEST',
	'ATIV_DEST', 'APLIC_LOCAL', 'APLIC_PROD', 'APLIC_TRANS', 'SUBAPLIC_PROD'];
const CONDICIONAL = ['GRUPO', 'SUBGRUPO', 'MARCA', 'CLASS_FISCAL', 'ORIGEM_CST'];

/**
 * Conflito entre a regra nova e outra (btnGravarClick do desktop, conferido regra a regra): mesmas condições, alguma UF
 * em comum ("*" cruza com todas), na condicional os mesmos filtros e algum tipo de produto em comum, e em cada lista
 * específica (cidades, transações, produtos) algum item em comum. `outra` = { colunas, itens, ufs }.
 * Devolve [] (não conflita) ou o que as duas têm em comum.
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	const igual = (k) => String(a[k]) === String(o[k]);
	if (!CHAVE_CONFLITO.every(igual)) return [];
	const ufsComuns = nova.ufs.includes('*') ? outra.ufs : outra.ufs.includes('*') ? nova.ufs : nova.ufs.filter((u) => outra.ufs.includes(u));
	if (!ufsComuns.length) return [];
	const emComum = [ufsComuns.includes('*') ? 'todas as UFs' : `UF ${ufsComuns.join(', ')}`];
	if (a.APLIC_PROD === 'C') {
		if (!CONDICIONAL.every(igual)) return [];
		if (![...a.TIPO_PROD].some((x, i) => x === 'S' && String(o.TIPO_PROD || '')[i] === 'S')) return [];
		emComum.push('as mesmas condições de produto');
	}
	const cruza = (tipos) => {
		const deles = new Set(outra.itens.filter((x) => tipos.includes(x.tipo)).map((x) => `${x.tipo}/${x.codigo}/${x.filial || 0}`));
		return nova.itens.some((x) => tipos.includes(x.tipo) && deles.has(`${x.tipo}/${x.codigo}/${x.filial || 0}`));
	};
	if (a.APLIC_LOCAL === 'E') { if (!cruza(['L'])) return []; emComum.push('cidades'); }
	if (a.APLIC_TRANS === 'E') { if (!cruza(['T'])) return []; emComum.push('transações'); }
	if (a.APLIC_PROD === 'E') { if (!cruza(['P', 'O'])) return []; emComum.push(t.LISTAS_PRODUTO[a.SUBAPLIC_PROD].rotulo.toLowerCase()); }
	return emComum;
}

/** Prioridade pelos produtos, como a listagem do desktop: 1 específica, 2 condicional, 3 geral. */
const prioridade = (colunas) => ({ E: 1, C: 2 }[colunas.APLIC_PROD] || 3);

module.exports = { CHAVE_CONFLITO, SEM_TIPOS, erro, inteiro, numero, normalizar, conflito, prioridade };
