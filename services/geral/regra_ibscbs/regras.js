const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras de IBS e CBS (SAX desktop: uFrmCadastroRegraIBSCBS.pas e uRegraIBSCBS.pas, permissão 716). Funções puras:
 * conferência e normalização do que a tela manda, alíquota efetiva, conflito com outra regra e prioridade. Quem lê e
 * grava é consulta.js / gravacao.js; o cálculo que usa as regras é services/fiscal/tributacao/regras/ibscbs.js.
 *
 * A regra é de NF-e (condições de operação, emitente, destinatário com as UFs, origens, cidades, transações, produtos,
 * serviços e atividades CNAE) ou de CT-e (empresa, contribuinte e as UFs de origem e de destino). As duas têm a
 * tributação: CST, classificação tributária, alíquota, redução, diferimento e devolução de IBS estadual, IBS municipal
 * e CBS, e a tributação regular quando a classificação a exige.
 *
 * Itens em itens_regra_ibscbs: TIPO 'T' transação (ITEM_ID = transacoes.ID, EMPRESA_ID = a empresa dela), 'L' cidade
 * (código IBGE), 'P'/'C'/'G'/'N' (= SUBAPLICACAO_PRODUTO: produto com a pauta, classificação, grupo e número do CEST) e
 * 'S'/'I'/'B' (serviço, item da lista de serviços, NBS). UFs do destinatário em itens_regra_ibscbs_uf ("*" = todas);
 * CNAEs em atividades_regra_ibscbs; UFs do CT-e em regra_ibscbs_cte_uf_origem/destino.
 *
 * `ctx` traz o que depende do banco (carregado por gravacao.js): csts (os que a coluna aceita), situacoes (exigências
 * de cada CST), classificacoes (Map id → { cst, codigo, regular }) e tiposItem (os TIPO que o ENUM dos itens aceita).
 */

const TAMANHO_DESCRICAO = 100;
const MAX_PERCENTUAL = 999.99; // DECIMAL(5,2)
const MAX_PAUTA = 999999999;
const MAX_ITENS = 5000;
const SEM_TIPOS = 'N'.repeat(t.TIPOS_PRODUTO.length);
const TODOS_TIPOS = 'S'.repeat(t.TIPOS_PRODUTO.length);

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
const arredonda = (v, casas = 2) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;
const chaves = (mapa) => Object.keys(mapa);

/** Alíquota efetiva = alíquota menos a redução (calcularAliquotaEfetiva do desktop), em 2 casas. */
const aliquotaEfetiva = (aliquota, reducao) => arredonda((Number(aliquota) || 0) * (1 - (Number(reducao) || 0) / 100));

/** Valor de um domínio: o padrão quando não veio; anota o problema quando veio e não existe. */
function umDe(valor, validos, padrao, rotulo, problemas) {
	const v = texto(valor).toUpperCase();
	if (v === '') return padrao;
	if (validos.includes(v)) return v;
	problemas.push(`${rotulo}: valor inválido ("${v}").`);
	return padrao;
}

/** Itens de uma lista sem repetir (código > 0). `extra(x)` acrescenta campos ao item (filial, pauta, CTM). */
function itensDaLista(brutos, chave = (x) => x.codigo, extra = () => ({})) {
	const vistos = new Set();
	const saida = [];
	for (const x of Array.isArray(brutos) ? brutos.slice(0, MAX_ITENS) : []) {
		const objeto = typeof x === 'object' && x !== null ? x : { codigo: x };
		const codigo = inteiro(objeto.codigo);
		if (!codigo) continue;
		const item = { codigo, ...extra(objeto) };
		const k = chave(item);
		if (vistos.has(k)) continue;
		vistos.add(k);
		saida.push(item);
	}
	return saida;
}

/** Lista de UFs sem repetir, na ordem da tabela. `todas` = devolve ["*"] para vazia ou com "*". */
function ufsDe(brutas, rotulo, problemas, { todas = true } = {}) {
	const lista = (Array.isArray(brutas) ? brutas : []).map((u) => texto(u).toUpperCase()).filter(Boolean);
	if (todas && (!lista.length || lista.includes('*'))) return ['*'];
	const invalidas = lista.filter((u) => !t.UFS.includes(u));
	if (invalidas.length) problemas.push(`${rotulo}: UF inválida (${[...new Set(invalidas)].join(', ')}).`);
	return t.UFS.filter((u) => lista.includes(u));
}

/** Percentual de 0 a `max` (2 casas). */
function percentual(v, rotulo, problemas, max = MAX_PERCENTUAL) {
	const n = numero(v);
	if (!Number.isFinite(n) || n < 0 || n > max) {
		problemas.push(`${rotulo}: informe um percentual de 0 a ${max.toLocaleString('pt-BR')}%.`);
		return 0;
	}
	return arredonda(n);
}

/** Origens da mercadoria → ORIGEM_CST ("*" ou "0;1;"), como o desktop grava. */
function origemCst(brutas, problemas) {
	const lista = [...new Set((Array.isArray(brutas) ? brutas : []).map((o) => texto(o)).filter((o) => o !== ''))];
	if (!lista.length || lista.includes('*')) return '*';
	if (lista.some((o) => !/^[0-8]$/.test(o))) problemas.push('Origem da mercadoria: escolha origens de 0 a 8.');
	return lista.filter((o) => /^[0-8]$/.test(o)).sort().map((o) => `${o};`).join('') || '*';
}

/** Origens gravadas ("*" ou "0;1;") → [0, 1] ou [] (todas). */
const origensDe = (origem) => (texto(origem) === '*' || !texto(origem) ? [] : texto(origem).split(';').filter((o) => /^[0-8]$/.test(o)).map(Number));

/**
 * Tributação (aba "Aplicação" do desktop): CST, classificação e, por tributo, alíquota, redução, diferimento e
 * devolução, conferidos contra as exigências do CST; a tributação regular só quando a classificação a exige.
 */
function tributacao(d, ctx, p) {
	const trib = d.tributacao || {};
	const colunas = {};
	const cst = texto(trib.cst);
	if (!ctx.csts.includes(cst)) p.push(cst ? `O CST ${cst} não pode ser gravado neste banco.` : 'Escolha o CST do IBS e da CBS.');
	const classificacao = ctx.classificacoes.get(inteiro(trib.classificacao));
	if (!classificacao) p.push('Escolha a classificação tributária.');
	else if (classificacao.cst !== cst) p.push(`A classificação ${classificacao.codigo} não é do CST ${cst}.`);
	colunas.SITUACAO_TRIBUTARIA_ID = cst || '000';
	colunas.CLASSIFICACAO_TRIBUTARIA_ID = classificacao ? inteiro(trib.classificacao) : 0;

	const exige = ctx.situacoes[cst] || {};
	const tributos = t.TRIBUTOS.map((x) => ({ ...x, v: trib[x.chave] || {} }));
	for (const x of tributos) {
		const aliquota = percentual(x.v.aliquota, `Alíquota ${x.doTributo}`, p);
		const reducao = exige.reducao === 'NAO_PERMITIDO' ? 0 : percentual(x.v.reducao, `Redução ${x.doTributo}`, p, 100);
		const diferimento = exige.diferimento === 'NAO_PERMITIDO' ? 0 : percentual(x.v.diferimento, `Diferimento ${x.doTributo}`, p, 100);
		Object.assign(colunas, {
			[`ALIQUOTA_${x.sufixo}`]: aliquota, [`REDUCAO_ALIQUOTA_${x.sufixo}`]: reducao, [`ALIQUOTA_EFETIVA_${x.sufixo}`]: aliquotaEfetiva(aliquota, reducao),
			[`DIFERIMENTO_${x.sufixo}`]: diferimento, [`DEVOLUCAO_${x.sufixo}`]: exige.devolucao === 'NAO_PERMITIDO' ? 'N' : sn(x.v.devolucao),
		});
	}
	const algum = (prefixo) => t.TRIBUTOS.some((x) => (prefixo === 'DEVOLUCAO_' ? colunas[`${prefixo}${x.sufixo}`] === 'S' : colunas[`${prefixo}${x.sufixo}`] > 0));
	if (exige.reducao === 'OBRIGATORIO' && !algum('REDUCAO_ALIQUOTA_')) p.push(`O CST ${cst} exige a redução de alíquota.`);
	if (exige.diferimento === 'OBRIGATORIO' && !algum('DIFERIMENTO_')) p.push(`O CST ${cst} exige o diferimento.`);
	if (exige.devolucao === 'OBRIGATORIO' && !algum('DEVOLUCAO_')) p.push(`O CST ${cst} exige a devolução de tributo.`);

	// Tributação regular: só com a classificação que a exige (o desktop deixava a conferência vazia e gravava sempre a
	// primeira classificação do combo); fora disso fica zerada, como a regra nova do desktop
	const reg = d.regular || {};
	const exigeRegular = !!classificacao && classificacao.regular === t.TRIBUTACAO_REGULAR_EXIGIDA;
	Object.assign(colunas, { SITUACAO_TRIBUTARIA_REGULAR_ID: '000', CLASSIFICACAO_TRIBUT_REGULAR_ID: 0, ALIQUOTA_IBS_ESTADUAL_REGULAR: 0, ALIQUOTA_IBS_MUNICIPAL_REGULAR: 0, ALIQUOTA_CBS_REGULAR: 0 });
	if (exigeRegular) {
		const cstReg = texto(reg.cst);
		const classReg = ctx.classificacoes.get(inteiro(reg.classificacao));
		if (!ctx.csts.includes(cstReg)) p.push(`A classificação ${classificacao.codigo} exige a tributação regular: escolha o CST regular.`);
		else if (!classReg) p.push('Tributação regular: escolha a classificação tributária regular.');
		else if (classReg.cst !== cstReg) p.push(`Tributação regular: a classificação ${classReg.codigo} não é do CST ${cstReg}.`);
		Object.assign(colunas, {
			SITUACAO_TRIBUTARIA_REGULAR_ID: ctx.csts.includes(cstReg) ? cstReg : '000', CLASSIFICACAO_TRIBUT_REGULAR_ID: classReg ? inteiro(reg.classificacao) : 0,
			ALIQUOTA_IBS_ESTADUAL_REGULAR: percentual(reg.ibs_estadual, 'Alíquota regular do IBS estadual', p),
			ALIQUOTA_IBS_MUNICIPAL_REGULAR: percentual(reg.ibs_municipal, 'Alíquota regular do IBS municipal', p),
			ALIQUOTA_CBS_REGULAR: percentual(reg.cbs, 'Alíquota regular da CBS', p),
		});
	}
	return colunas;
}

// Condições da NF-e com os valores da regra de CT-e (TRegraIBSCBS.Create: o desktop não as mexe no CT-e)
const CONDICOES_CTE = {
	TIPO_TRANSACAO: '*', UF_EMITENTE: '*', REGIME_EMITENTE: 'S', INVERTER_DESTINATARIO_EMITENTE: 'N', SUFRAMA_EMITENTE: '*', ATIVIDADE_EMITENTE: '*',
	CONSUMIDOR_FINAL: '*', SUFRAMA_DESTINATARIO: '*', ATIVIDADE_DESTINATARIO: '*', REGIME_DESTINATARIO: '*', ORIGEM_CST: '*',
	APLICACAO_LOCAL: 'G', APLICACAO_TRANSACAO: 'G', APLICACAO_ATIVIDADE: 'G', APLICACAO_PRODUTO: 'G', SUBAPLICACAO_PRODUTO: 'C', APLICACAO_SERVICO: 'G',
	SUBAPLICACAO_SERVICO: 'S', GRUPO_ID: 0, SUBGRUPO_ID: 0, MARCA_ID: 0, CLASSIFICACAO_FISCAL_ID: 0, TIPO_PRODUTO: TODOS_TIPOS,
};

/** Condições da regra de NF-e (aba "Condição" do desktop): colunas, itens, UFs do destinatário e CNAEs. */
function condicoesNfe(d, ctx, p) {
	const emit = d.emitente || {};
	const dest = d.destinatario || {};
	const inverter = sn(d.inverter);
	const colunas = {
		TIPO_TRANSACAO: umDe(d.tipo_transacao, chaves(t.TRANSACOES), '*', 'Tipo de transação', p),
		UF_EMITENTE: umDe(emit.uf, ['*', ...t.UFS], '*', 'UF do emitente', p),
		REGIME_EMITENTE: umDe(emit.regime, chaves(t.REGIMES_EMITENTE), 'S', 'Regime do emitente', p),
		SUFRAMA_EMITENTE: umDe(emit.suframa, chaves(t.SIM_NAO), '*', 'SUFRAMA do emitente', p),
		ATIVIDADE_EMITENTE: umDe(emit.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do emitente', p),
		INVERTER_DESTINATARIO_EMITENTE: inverter,
		// Na operação invertida o consumidor final fica indiferente (ckbInverterUFEmitenteDestinatarioClick)
		CONSUMIDOR_FINAL: inverter === 'S' ? '*' : umDe(dest.consumidor_final, chaves(t.SIM_NAO), '*', 'Consumidor final', p),
		CONTRIBUINTE: umDe(dest.contribuinte, chaves(t.SIM_NAO), '*', 'Contribuinte', p),
		SUFRAMA_DESTINATARIO: umDe(dest.suframa, chaves(t.SIM_NAO), '*', 'SUFRAMA do destinatário', p),
		ATIVIDADE_DESTINATARIO: umDe(dest.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do destinatário', p),
		REGIME_DESTINATARIO: umDe(dest.regime, chaves(t.REGIMES_DESTINATARIO), '*', 'Regime do destinatário', p),
		ORIGEM_CST: origemCst(d.origens, p),
	};
	const ufs = ufsDe(dest.ufs, 'UFs do destinatário', p);
	const itens = [];
	const empresa = inteiro(d.empresa);

	const local = d.localidades || {};
	colunas.APLICACAO_LOCAL = umDe(local.tipo, chaves(t.APLICACOES_LOCAL), 'G', 'Aplicação nas cidades', p);
	if (colunas.APLICACAO_LOCAL === 'E') {
		const lidas = itensDaLista(local.itens);
		if (!lidas.length) p.push('Cidades: inclua ao menos uma cidade (aplicação específica).');
		lidas.forEach((x) => itens.push({ tipo: 'L', codigo: x.codigo, filial: 0, pauta: 0 }));
	}

	const trans = d.transacoes || {};
	colunas.APLICACAO_TRANSACAO = umDe(trans.tipo, chaves(t.APLICACOES_TRANSACAO), 'G', 'Aplicação nas transações', p);
	if (colunas.APLICACAO_TRANSACAO === 'E') {
		const lidas = itensDaLista(trans.itens, (x) => x.codigo, (x) => ({ filial: inteiro(x.filial) }));
		if (!lidas.length) p.push('Transações: inclua ao menos uma transação (aplicação específica).');
		if (empresa && lidas.some((x) => x.filial && x.filial !== empresa)) p.push(`Transações: a regra é da empresa ${empresa}; todas as transações precisam ser dela.`);
		lidas.forEach((x) => itens.push({ tipo: 'T', codigo: x.codigo, filial: x.filial, pauta: 0 }));
	}

	const prod = d.produtos || {};
	colunas.APLICACAO_PRODUTO = umDe(prod.tipo, chaves(t.APLICACOES_PRODUTO), 'G', 'Aplicação nos produtos', p);
	colunas.SUBAPLICACAO_PRODUTO = colunas.APLICACAO_PRODUTO === 'E' ? umDe(prod.lista, chaves(t.LISTAS_PRODUTO), 'P', 'Lista de produtos', p) : 'C';
	if (colunas.APLICACAO_PRODUTO === 'E') {
		const lista = colunas.SUBAPLICACAO_PRODUTO;
		if (!ctx.tiposItem.includes(lista)) {
			p.push(`Este banco ainda não grava listas de ${t.LISTAS_PRODUTO[lista].toLowerCase()} (falta o ajuste scripts_banco/script_itens_regra_ibscbs_tipo.sql). Use outra lista ou peça o ajuste ao suporte.`);
		}
		const lidas = itensDaLista(prod.itens, (x) => x.codigo, (x) => ({ pauta: lista === 'P' ? numero(x.pauta) : 0 }));
		if (!lidas.length) p.push(`Produtos: inclua ao menos um item em ${t.LISTAS_PRODUTO[lista].toLowerCase()} (aplicação específica).`);
		if (lidas.some((x) => !Number.isFinite(x.pauta) || x.pauta < 0 || x.pauta > MAX_PAUTA)) p.push('Produtos: informe uma pauta válida (ou deixe zero).');
		lidas.forEach((x) => itens.push({ tipo: lista, codigo: x.codigo, filial: 0, pauta: Number.isFinite(x.pauta) ? arredonda(x.pauta, 7) : 0 }));
	}
	const cond = prod.condicional || {};
	const condicional = colunas.APLICACAO_PRODUTO === 'C';
	const tipos = Array.isArray(cond.tipos) ? cond.tipos : [];
	Object.assign(colunas, {
		GRUPO_ID: condicional ? inteiro(cond.grupo) : 0, SUBGRUPO_ID: condicional ? inteiro(cond.subgrupo) : 0, MARCA_ID: condicional ? inteiro(cond.marca) : 0,
		CLASSIFICACAO_FISCAL_ID: condicional ? inteiro(cond.classificacao_fiscal) : 0,
		TIPO_PRODUTO: condicional ? t.TIPOS_PRODUTO.map((_, i) => (tipos[i] === true || tipos[i] === 'S' ? 'S' : 'N')).join('') : SEM_TIPOS,
	});
	if (condicional && colunas.TIPO_PRODUTO === SEM_TIPOS) p.push('Produtos (condicional): marque ao menos um tipo de produto.');
	if (colunas.SUBGRUPO_ID && !colunas.GRUPO_ID) p.push('Produtos (condicional): escolha o grupo do subgrupo.');

	// Serviços: a lista mistura serviços, itens da lista de serviços e NBS; SUBAPLICACAO_SERVICO fica com o tipo do
	// primeiro item (o desktop nunca a gravava; o cálculo olha o tipo de cada item)
	const serv = d.servicos || {};
	colunas.APLICACAO_SERVICO = umDe(serv.tipo, chaves(t.APLICACOES_SERVICO), 'G', 'Aplicação nos serviços', p);
	colunas.SUBAPLICACAO_SERVICO = 'S';
	if (ctx.servico === false && colunas.APLICACAO_SERVICO !== 'G') p.push('Este banco ainda não tem a aplicação por serviços. Atualize o MaestriaTech desktop.');
	if (colunas.APLICACAO_SERVICO === 'C') {
		const lidas = itensDaLista(serv.itens, (x) => `${x.tipo}/${x.codigo}`, (x) => ({ tipo: texto(x.tipo).toUpperCase() }));
		if (!lidas.length) p.push('Serviços: inclua ao menos um serviço, item da lista de serviços ou NBS (aplicação específica).');
		if (lidas.some((x) => !t.TIPOS_SERVICO[x.tipo])) p.push('Serviços: tipo de item inválido.');
		const validos = lidas.filter((x) => t.TIPOS_SERVICO[x.tipo]);
		if (validos.length) colunas.SUBAPLICACAO_SERVICO = validos[0].tipo;
		validos.forEach((x) => itens.push({ tipo: x.tipo, codigo: x.codigo, filial: 0, pauta: 0 }));
	}
	if (colunas.APLICACAO_PRODUTO === 'N' && colunas.APLICACAO_SERVICO === 'N') p.push('A regra precisa valer para produtos e/ou serviços.');
	// Grupo e CEST já têm o aviso do script; os outros tipos fora do ENUM (2 bancos antigos não têm S, I e B)
	const foraDoEnum = [...new Set(itens.map((x) => x.tipo).filter((tipo) => !t.LISTAS_PRODUTO[tipo] && !ctx.tiposItem.includes(tipo)))];
	if (foraDoEnum.length) p.push(`Este banco ainda não grava itens do tipo ${foraDoEnum.join(', ')} nas regras. Atualize o MaestriaTech desktop.`);

	const ativ = d.atividades || {};
	colunas.APLICACAO_ATIVIDADE = umDe(ativ.tipo, chaves(t.APLICACOES_ATIVIDADE), 'G', 'Aplicação nas atividades', p);
	let atividades = [];
	if (colunas.APLICACAO_ATIVIDADE === 'E') {
		atividades = itensDaLista(ativ.itens, (x) => x.codigo, (x) => ({ ctm: numero(x.ctm) }));
		if (!atividades.length) p.push('Atividades: inclua ao menos um CNAE (aplicação específica).');
		if (atividades.some((x) => !Number.isFinite(x.ctm) || x.ctm < 0 || x.ctm > MAX_PERCENTUAL)) p.push('Atividades: informe um percentual de CTM válido (ou deixe zero).');
		atividades = atividades.map((x) => ({ codigo: x.codigo, ctm: Number.isFinite(x.ctm) ? arredonda(x.ctm) : 0 }));
	}
	return { colunas, itens, ufs, atividades };
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * `anterior` = colunas gravadas (alteração): o UF_DESTINATARIO do cabeçalho, que a tela do desktop esconde, é mantido.
 * Devolve { colunas (regra_ibscbs, sem ID e datas), itens: [{ tipo, codigo, filial, pauta }], ufs, atividades: [{ codigo, ctm }],
 * cte: { origem: [], destino: [] } }.
 */
function normalizar(d, ctx, anterior = null) {
	const p = [];
	const descricao = texto(d.descricao);
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) p.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	const documento = umDe(d.documento, chaves(t.DOCUMENTOS), 'NFE', 'Documento fiscal', p);
	if (ctx.documentos && !ctx.documentos.includes(documento)) p.push('Este banco ainda não tem as regras de CT-e. Atualize o MaestriaTech desktop.');
	if (anterior && anterior.DOCUMENTO_FISCAL && anterior.DOCUMENTO_FISCAL !== documento) p.push('O documento fiscal (NF-e ou CT-e) da regra não muda; cadastre outra regra.');

	const base = { DESCRICAO: descricao, EMPRESA_ID: inteiro(d.empresa), DOCUMENTO_FISCAL: documento, UF_DESTINATARIO: (anterior && anterior.UF_DESTINATARIO) || '*', CTM: (anterior && anterior.CTM) || '' };
	let partes;
	let cte = { origem: [], destino: [] };
	if (documento === 'CTE') {
		const c = d.cte || {};
		cte = { origem: ufsDe(c.ufs_origem, 'UFs de origem', p, { todas: false }), destino: ufsDe(c.ufs_destino, 'UFs de destino', p, { todas: false }) };
		// O cálculo do CT-e exige uma linha com a UF de origem e uma com a de destino (sem "todas")
		if (!cte.origem.length) p.push('Marque ao menos uma UF de origem do transporte.');
		if (!cte.destino.length) p.push('Marque ao menos uma UF de destino do transporte.');
		partes = { colunas: { ...CONDICOES_CTE, CONTRIBUINTE: umDe(c.contribuinte, chaves(t.SIM_NAO), '*', 'Contribuinte', p) }, itens: [], ufs: [], atividades: [] };
	} else {
		partes = condicoesNfe(d, ctx, p);
	}
	const colunas = { ...base, ...partes.colunas, ...tributacao(d, ctx, p) };
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, itens: partes.itens, ufs: partes.ufs, atividades: partes.atividades, cte };
}

// Condições que, iguais, fazem duas regras de NF-e disputarem a mesma venda (as do filtro do cálculo)
const CHAVE_CONFLITO = ['DOCUMENTO_FISCAL', 'EMPRESA_ID', 'TIPO_TRANSACAO', 'UF_EMITENTE', 'REGIME_EMITENTE', 'INVERTER_DESTINATARIO_EMITENTE', 'SUFRAMA_EMITENTE',
	'ATIVIDADE_EMITENTE', 'UF_DESTINATARIO', 'CONSUMIDOR_FINAL', 'CONTRIBUINTE', 'SUFRAMA_DESTINATARIO', 'ATIVIDADE_DESTINATARIO', 'REGIME_DESTINATARIO',
	'ORIGEM_CST', 'APLICACAO_LOCAL', 'APLICACAO_TRANSACAO', 'APLICACAO_ATIVIDADE', 'APLICACAO_PRODUTO', 'APLICACAO_SERVICO'];
const CHAVE_CONFLITO_CTE = ['DOCUMENTO_FISCAL', 'EMPRESA_ID', 'CONTRIBUINTE'];
const CONDICIONAL = ['GRUPO_ID', 'SUBGRUPO_ID', 'MARCA_ID', 'CLASSIFICACAO_FISCAL_ID'];
const comuns = (a, b2) => a.filter((x) => b2.includes(x));

/**
 * Conflito entre a regra nova e outra: as duas valeriam para a mesma venda com a mesma prioridade, e o cálculo ficaria
 * sempre com a de menor código (o desktop não conferia). NF-e: mesmas condições, a mesma UF do destinatário (ou as duas
 * "todas": a UF da lista vem antes de "todas"), na condicional de produto os mesmos filtros e algum tipo em comum, e em
 * cada lista específica algum item em comum. CT-e: mesma empresa e contribuinte e algum par origem/destino em comum.
 * `outra` = { colunas, itens, ufs, atividades, cte }. Devolve [] (não conflita) ou o que as duas têm em comum.
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	const igual = (k) => String(a[k]) === String(o[k]);
	if (a.DOCUMENTO_FISCAL === 'CTE') {
		if (!CHAVE_CONFLITO_CTE.every(igual)) return [];
		const origem = comuns(nova.cte.origem, outra.cte.origem);
		const destino = comuns(nova.cte.destino, outra.cte.destino);
		return origem.length && destino.length ? [`origem ${origem.join(', ')}`, `destino ${destino.join(', ')}`] : [];
	}
	if (!CHAVE_CONFLITO.every(igual)) return [];
	const todasA = nova.ufs.includes('*');
	const todasO = outra.ufs.includes('*');
	if (todasA !== todasO) return [];
	const ufs = todasA ? ['*'] : comuns(nova.ufs, outra.ufs);
	if (!ufs.length) return [];
	const emComum = [todasA ? 'todas as UFs' : `UF ${ufs.join(', ')}`];
	if (a.APLICACAO_PRODUTO === 'C') {
		if (!CONDICIONAL.every(igual)) return [];
		if (![...a.TIPO_PRODUTO].some((x, i) => x === 'S' && String(o.TIPO_PRODUTO || '')[i] === 'S')) return [];
		emComum.push('as mesmas condições de produto');
	}
	const cruza = (tipos) => {
		const deles = new Set(outra.itens.filter((x) => tipos.includes(x.tipo)).map((x) => `${x.tipo}/${x.codigo}`));
		return nova.itens.some((x) => tipos.includes(x.tipo) && deles.has(`${x.tipo}/${x.codigo}`));
	};
	if (a.APLICACAO_LOCAL === 'E') { if (!cruza(['L'])) return []; emComum.push('cidades'); }
	if (a.APLICACAO_TRANSACAO === 'E') { if (!cruza(['T'])) return []; emComum.push('transações'); }
	if (a.APLICACAO_PRODUTO === 'E') {
		if (!igual('SUBAPLICACAO_PRODUTO') || !cruza([a.SUBAPLICACAO_PRODUTO])) return [];
		emComum.push(t.LISTAS_PRODUTO[a.SUBAPLICACAO_PRODUTO].toLowerCase());
	}
	if (a.APLICACAO_SERVICO === 'C') { if (!cruza(['S', 'I', 'B'])) return []; emComum.push('serviços'); }
	if (a.APLICACAO_ATIVIDADE === 'E') {
		const deles = new Set(outra.atividades.map((x) => x.codigo));
		if (!nova.atividades.some((x) => deles.has(x.codigo))) return [];
		emComum.push('atividades');
	}
	return emComum;
}

/** Prioridade pelos produtos (1 específica, 2 condicional, 3 geral, 4 não aplicável); CT-e não tem. */
const prioridade = (colunas) => (colunas.DOCUMENTO_FISCAL === 'CTE' ? 0 : ({ E: 1, C: 2, G: 3 }[colunas.APLICACAO_PRODUTO] || 4));

module.exports = {
	CHAVE_CONFLITO, SEM_TIPOS, TODOS_TIPOS, CONDICOES_CTE, erro, inteiro, numero, aliquotaEfetiva, origensDe, normalizar, conflito, prioridade,
};
