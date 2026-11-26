const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras de contribuição previdenciária sobre a receita bruta (SAX desktop: VENDAS/CadRegraContribPrev.pas, permissão
 * 378). Funções puras: conferência e normalização do que a tela manda, vigência, conflito entre regras e prioridades.
 * Quem lê e grava é consulta.js / gravacao.js; o cálculo fica em services/fiscal/tributacao/regras/contribuicao_previdenciaria.js.
 *
 * A regra dá a alíquota da contribuição (ALIQ_CONT) no período de vigência (DATA_INICIO a DATA_TERMINO; término
 * vazio = sem fim) para uma combinação de operação (tipo de transação), emitente (origem, regime, tipo de empresa),
 * destinatário (destino, pessoa, consumidor final, tipo de empresa), produtos (geral, condicional ou específica por
 * produtos, classificações, grupos ou padronizados), serviços (geral ou específica) e atividades CNAE (geral ou
 * específica). Itens em itens_regra_contribprev: TIPO "P" (lista de produtos), "S" (serviços) e "C" (CNAE, código do
 * cad_ativ).
 */

const TAMANHO_DESCRICAO = 100; // VARCHAR(100)
const MAX_ALIQUOTA = 100; // o desktop limitava a 100%
const MAX_ITENS = 5000;
const SEM_TIPOS = 'N'.repeat(t.TIPOS_PRODUTO.length);
const SEM_TERMINO = '0000-00-00'; // padrão da coluna; o cálculo trata como "sem fim"

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const chaves = (mapa) => Object.keys(mapa);
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = texto(v);
	if (!s) return 0;
	const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}

/** Valor de um domínio: o padrão quando não veio; anota o problema quando veio e não existe. */
function umDe(valor, validos, padrao, rotulo, problemas) {
	const v = texto(valor).toUpperCase();
	if (v === '') return padrao;
	if (validos.includes(v)) return v;
	problemas.push(`${rotulo}: valor inválido ("${v}").`);
	return padrao;
}

/** Códigos de uma lista sem repetir (código > 0). */
function codigosDaLista(brutos) {
	const vistos = new Set();
	for (const x of Array.isArray(brutos) ? brutos.slice(0, MAX_ITENS) : []) {
		const codigo = inteiro(typeof x === 'object' && x !== null ? x.codigo : x);
		if (codigo) vistos.add(codigo);
	}
	return [...vistos];
}

/** Data "AAAA-MM-DD" (ou "DD/MM/AAAA") válida; '' quando vazia; null quando inválida. */
function data(v) {
	const s = texto(v);
	if (!s) return '';
	const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
	const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	if (!iso && !br) return null;
	const [a, mes, d] = iso ? [iso[1], iso[2], iso[3]] : [br[3], br[2], br[1]];
	const dt = new Date(Date.UTC(Number(a), Number(mes) - 1, Number(d)));
	if (Number.isNaN(dt.getTime()) || dt.getUTCMonth() !== Number(mes) - 1 || Number(a) < 1900) return null;
	return `${a}-${mes}-${d}`;
}
/** Término gravado vazio (0000-00-00, 1899-12-30 do desktop, nulo) = sem fim. */
const semTermino = (v) => !v || String(v) < '1900-01-01';

/** Produtos: aplicação, lista da específica e as condições da condicional. */
function produtos(d, p) {
	const prod = d.produtos || {};
	const tipo = umDe(prod.tipo, chaves(t.APLICACOES_PRODUTO), 'G', 'Aplicação nos produtos', p);
	// Fora da específica o desktop grava a lista "Produtos" (cmbProdEspecifica.ItemIndex := 3)
	const lista = tipo === 'E' ? umDe(prod.lista, chaves(t.LISTAS_PRODUTO), 'P', 'Lista de produtos', p) : 'P';
	const itens = tipo === 'E' ? codigosDaLista(prod.itens) : [];
	if (tipo === 'E' && !itens.length) p.push(`Produtos: inclua ao menos um item em ${t.LISTAS_PRODUTO[lista].toLowerCase()} (aplicação específica).`);
	const cond = prod.condicional || {};
	const condicional = tipo === 'C';
	const tipos = Array.isArray(cond.tipos) ? cond.tipos : [];
	const colunas = {
		APLIC_PROD: tipo, SUBAPLIC_PROD: lista,
		GRUPO: condicional ? inteiro(cond.grupo) : 0, SUBGRUPO: condicional ? inteiro(cond.subgrupo) : 0, MARCA: condicional ? inteiro(cond.marca) : 0,
		CLASS_FISCAL: condicional ? inteiro(cond.classificacao_fiscal) : 0, FORNECEDOR: condicional ? inteiro(cond.fornecedor) : 0,
		TIPO_PROD: condicional ? t.TIPOS_PRODUTO.map((_, i) => (tipos[i] === true || tipos[i] === 'S' ? 'S' : 'N')).join('') : SEM_TIPOS,
	};
	if (condicional && colunas.TIPO_PROD === SEM_TIPOS) p.push('Produtos (condicional): marque ao menos um tipo de produto.');
	if (colunas.SUBGRUPO && !colunas.GRUPO) p.push('Produtos (condicional): escolha o grupo do subgrupo.');
	return { colunas, itens: itens.map((codigo) => ({ tipo: 'P', codigo })) };
}

/** Serviços: aplicação e a lista da específica. */
function servicos(d, p) {
	const serv = d.servicos || {};
	const tipo = umDe(serv.tipo, chaves(t.APLICACOES_SERVICO), 'G', 'Aplicação nos serviços', p);
	// Fora da específica o desktop grava a lista "Serviços" (cmbServEspecifica.ItemIndex := 1)
	const lista = tipo === 'E' ? umDe(serv.lista, chaves(t.LISTAS_SERVICO), 'S', 'Lista de serviços', p) : 'S';
	const itens = tipo === 'E' ? codigosDaLista(serv.itens) : [];
	if (tipo === 'E' && !itens.length) p.push(`Serviços: inclua ao menos um item em ${t.LISTAS_SERVICO[lista].toLowerCase()} (aplicação específica).`);
	return { colunas: { APLIC_SERV: tipo, SUBAPLIC_SERV: lista }, itens: itens.map((codigo) => ({ tipo: 'S', codigo })) };
}

/** Atividades (CNAE): geral ou específica (o desktop nunca deixava gravar a específica). */
function atividades(d, p) {
	const at = d.atividades || {};
	const tipo = umDe(at.tipo, chaves(t.APLICACOES_CNAE), 'G', 'Aplicação nas atividades (CNAE)', p);
	const itens = tipo === 'E' ? codigosDaLista(at.itens) : [];
	if (tipo === 'E' && !itens.length) p.push('Atividades: inclua ao menos um CNAE (aplicação específica).');
	return { colunas: { APLIC_CNAE: tipo }, itens: itens.map((codigo) => ({ tipo: 'C', codigo })) };
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regras_contribprev, sem CODIGO), itens: [{ tipo: 'P'|'S'|'C', codigo }] }.
 */
function normalizar(d) {
	const p = [];
	const descricao = texto(d.descricao);
	if (!descricao) p.push('Informe a descrição.');
	if (descricao.length > TAMANHO_DESCRICAO) p.push(`A descrição vai até ${TAMANHO_DESCRICAO} caracteres.`);
	const aliquota = numero(d.aliquota);
	if (!Number.isFinite(aliquota) || aliquota <= 0 || aliquota > MAX_ALIQUOTA) p.push('Informe a alíquota da contribuição: maior que zero e até 100%.');
	const inicio = data(d.vigencia && d.vigencia.inicio);
	const termino = data(d.vigencia && d.vigencia.termino);
	if (!inicio) p.push(inicio === null ? 'Data de início inválida.' : 'Informe o início da vigência (escrituração).');
	if (termino === null) p.push('Data de término inválida.');
	if (inicio && termino && termino < inicio) p.push('O término da vigência não pode ser antes do início.');
	const emit = d.emitente || {};
	const dest = d.destinatario || {};
	const pessoa = umDe(dest.pessoa, chaves(t.PESSOAS), '*', 'Pessoa do destinatário', p);
	const prod = produtos(d, p);
	const serv = servicos(d, p);
	const ativ = atividades(d, p);
	if (prod.colunas.APLIC_PROD === 'N' && serv.colunas.APLIC_SERV === 'N') p.push('A regra precisa valer para produtos, serviços ou ambos.');
	const colunas = {
		DESCRICAO: descricao,
		TIPO_TRANS: umDe(d.tipo_transacao, chaves(t.TRANSACOES), '*', 'Tipo de transação', p),
		ORIGEM: umDe(emit.origem, chaves(t.PAISES), '*', 'Origem do emitente', p),
		REGIME_EMIT: umDe(emit.regime, chaves(t.REGIMES), '*', 'Regime do emitente', p),
		ATIV_EMIT: umDe(emit.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do emitente', p),
		DESTINO: umDe(dest.destino, chaves(t.PAISES), '*', 'Destino', p),
		PESSOA_DEST: pessoa,
		// Pessoa física é consumidor final (cmbPessoaDestChange)
		CONSUM_FINAL: pessoa === 'F' ? 'S' : umDe(dest.consumidor_final, chaves(t.SIM_NAO), '*', 'Consumidor final', p),
		ATIV_DEST: umDe(dest.atividade, chaves(t.ATIVIDADES), '*', 'Tipo de empresa do destinatário', p),
		...prod.colunas, ...serv.colunas, ...ativ.colunas,
		ALIQ_CONT: Number.isFinite(aliquota) ? Math.round(aliquota * 100) / 100 : 0,
		DATA_INICIO: inicio || '', DATA_TERMINO: termino || SEM_TERMINO,
	};
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, itens: [...prod.itens, ...serv.itens, ...ativ.itens] };
}

// Condições que, iguais, fazem duas regras disputarem o mesmo item (o desempate do cálculo)
const CHAVE_CONFLITO = ['TIPO_TRANS', 'ORIGEM', 'REGIME_EMIT', 'ATIV_EMIT', 'DESTINO', 'PESSOA_DEST', 'CONSUM_FINAL', 'ATIV_DEST', 'APLIC_CNAE'];
const CONDICIONAL = ['GRUPO', 'SUBGRUPO', 'MARCA', 'CLASS_FISCAL', 'FORNECEDOR'];

/** Os períodos de vigência se cruzam (término vazio = sem fim). Puro. */
function vigenciasCruzam(a, o) {
	const fimA = semTermino(a.DATA_TERMINO) ? '9999-12-31' : String(a.DATA_TERMINO).slice(0, 10);
	const fimO = semTermino(o.DATA_TERMINO) ? '9999-12-31' : String(o.DATA_TERMINO).slice(0, 10);
	return String(a.DATA_INICIO).slice(0, 10) <= fimO && String(o.DATA_INICIO).slice(0, 10) <= fimA;
}

/**
 * Conflito entre a regra nova e outra: as duas valeriam para o mesmo item, no mesmo período, com a mesma prioridade, e
 * o cálculo ficaria sempre com a de menor código. Mesmas condições da operação e do CNAE (na específica, algum CNAE em
 * comum), vigências que se cruzam e, nos produtos ou nos serviços, a mesma aplicação (na condicional os mesmos filtros
 * e algum tipo em comum; na específica a mesma lista e algum item em comum). O desktop não olhava a vigência (duas
 * alíquotas em períodos diferentes eram recusadas) e trocava as listas de grupos e de classificações na comparação.
 * `nova`/`outra` = { colunas, itens }. Devolve o que há em comum ([] = sem conflito).
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	const igual = (k) => String(a[k] ?? '') === String(o[k] ?? '');
	if (!CHAVE_CONFLITO.every(igual) || !vigenciasCruzam(a, o)) return [];
	const cruza = (tipo) => {
		const deles = new Set(outra.itens.filter((x) => x.tipo === tipo).map((x) => x.codigo));
		return nova.itens.some((x) => x.tipo === tipo && deles.has(x.codigo));
	};
	if (a.APLIC_CNAE === 'E' && !cruza('C')) return [];
	const comum = [];
	if (a.APLIC_PROD !== 'N' && igual('APLIC_PROD')) {
		if (a.APLIC_PROD === 'G') comum.push('todos os produtos');
		if (a.APLIC_PROD === 'C' && CONDICIONAL.every(igual) && [...a.TIPO_PROD].some((x, i) => x === 'S' && String(o.TIPO_PROD || '')[i] === 'S')) comum.push('as mesmas condições de produto');
		if (a.APLIC_PROD === 'E' && igual('SUBAPLIC_PROD') && cruza('P')) comum.push(t.LISTAS_PRODUTO[a.SUBAPLIC_PROD].toLowerCase());
	}
	if (a.APLIC_SERV !== 'N' && igual('APLIC_SERV')) {
		if (a.APLIC_SERV === 'G') comum.push('todos os serviços');
		if (a.APLIC_SERV === 'E' && igual('SUBAPLIC_SERV') && cruza('S')) comum.push(t.LISTAS_SERVICO[a.SUBAPLIC_SERV].toLowerCase());
	}
	if (comum.length && a.APLIC_CNAE === 'E') comum.push('atividades (CNAE)');
	return comum;
}

/** Prioridades da grid do desktop: produtos 1 específica, 2 condicional, 3 geral, 4 não se aplica; serviços 1, 2, 3. */
const prioridadeProduto = (c) => ({ E: 1, C: 2, G: 3 }[c.APLIC_PROD] || 4);
const prioridadeServico = (c) => ({ E: 1, G: 2 }[c.APLIC_SERV] || 3);

module.exports = {
	SEM_TIPOS, SEM_TERMINO, TAMANHO_DESCRICAO, CHAVE_CONFLITO, erro, inteiro, texto, data, semTermino, normalizar, vigenciasCruzam, conflito,
	prioridadeProduto, prioridadeServico,
};
