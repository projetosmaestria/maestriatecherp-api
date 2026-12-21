/*
 * Mala direta de produtos (SAX desktop: TForm_EtiqProdutos, Utilitários > Mala Direta > Produtos, permissão 023):
 * regras puras, testadas sem banco. Leitura dos filtros da tela, condições SQL (sempre com parâmetros), preço com o
 * índice dos indexados e o número de cópias de cada linha. A consulta fica em ./consulta.js.
 *
 * De onde vêm as linhas (como os radios do desktop): o cadastro de produtos (filtros de grade, marca, grupo, subgrupo,
 * situação e indexado), um orçamento, um pedido, um faturamento (nota de saída) ou um lote de montagem.
 *
 * Diferenças intencionais em relação ao desktop (docs/mala_direta/02_levantamento_produtos.md):
 *   - SQL com parâmetros (o desktop concatenava o código, o texto do produto e a sigla da unidade);
 *   - subgrupo sempre com o grupo (o código do subgrupo se repete entre grupos e o desktop filtrava só P.SUBGRUPO);
 *   - a tabela de preços escolhida vale no cadastro (o desktop usava sempre a padrão) e o lote de montagem usa a tabela
 *     do pedido ou a padrão (não a tabela 1 fixa);
 *   - índice dos indexados aplicado uma vez (a térmica do desktop multiplicava de novo um preço já multiplicado);
 *   - orçamento e pedido só nas situações aceitas pelo desktop também na listagem (ele só conferia o número);
 *   - quantidade da linha = a do item do documento (o desktop punha 1 e usava a quantidade só nas cópias).
 */

const { ErroMalaDireta, texto, inteiro, opcao } = require('../comum');

const ORIGENS = {
	CADASTRO: 'Cadastro de produtos',
	ORCAMENTO: 'Orçamento',
	PEDIDO: 'Pedido',
	FATURAMENTO: 'Faturamento (nota de saída)',
	LOTE_MONTAGEM: 'Lote de montagem',
};
const DOCUMENTOS = ['ORCAMENTO', 'PEDIDO', 'FATURAMENTO', 'LOTE_MONTAGEM'];
const COPIAS = {
	QUANTIDADE_ITEM: 'Quantidade do item',
	FIXO: 'Número fixo',
	ESTOQUE_ATUAL: 'Estoque atual',
	ESTOQUE_GERAL: 'Estoque geral',
	ESTOQUE_REAL: 'Estoque real',
};
// Cópias aceitas por origem: estoque só no cadastro (como o desktop); a quantidade do item só nos documentos
const COPIAS_DA_ORIGEM = { CADASTRO: ['FIXO', 'ESTOQUE_ATUAL', 'ESTOQUE_GERAL', 'ESTOQUE_REAL'], DOCUMENTO: ['QUANTIDADE_ITEM', 'FIXO'] };
const SITUACOES = { TODOS: 'Todos', S: 'Ativos', N: 'Inativos' };
const INDEXADOS = { TODOS: 'Todos', S: 'Sim', N: 'Não' };
const ORDENS = { DESCRICAO: 'Descrição', CODIGO: 'Código', LOCAL: 'Local do produto' };
const ORDEM_SQL = { DESCRICAO: 'P.DESCRICAO, P.CODIGO', CODIGO: 'P.CODIGO', LOCAL: "LOCAL_PRODUTO = '', LOCAL_PRODUTO, P.DESCRICAO, P.CODIGO" };
// Situações aceitas no desktop (LocalizaOrcPedFat): orçamento em aberto/reaberto; pedido bloqueado, em análise, aprovado, faturado
const SITUACOES_DOCUMENTO = { ORCAMENTO: ['EA', 'RE'], PEDIDO: ['BM', 'AI', 'AP', 'FI', 'FP'] };

// Teto da listagem (a geração aceita até 2.000 linhas por vez) e do estoque real (uma conta por produto)
const MAX_LISTAGEM = 5000;
const MAX_ESTOQUE_REAL = 300;
const MAX_COPIAS = 999;
const MAX_DADOS = 200;

/**
 * Filtros da tela normalizados. Problemas de preenchimento saem juntos (ErroMalaDireta 422 com `erros`).
 * `decodificar` desfaz os códigos que a tela manda codificados (documento, setor).
 */
function filtros(q = {}, decodificar = (x) => x) {
	const problemas = [];
	const cod = (v) => inteiro(decodificar(String(v ?? '').trim()));
	const origem = opcao(q.origem, ORIGENS, 'CADASTRO', 'Origem inválida', problemas);
	const doDocumento = DOCUMENTOS.includes(origem);
	const f = {
		origem,
		documento: doDocumento ? cod(q.documento) : 0,
		texto: texto(q.texto),
		grupo: inteiro(q.grupo),
		subgrupo: inteiro(q.subgrupo),
		marca: inteiro(q.marca),
		grade: inteiro(q.grade),
		situacao: opcao(q.situacao, SITUACOES, 'TODOS', 'Situação inválida', problemas),
		indexado: opcao(q.indexado, INDEXADOS, 'TODOS', 'Indexado inválido', problemas),
		setor: cod(q.setor),
		tabela: inteiro(q.tabela),
		copias: opcao(q.copias, COPIAS, doDocumento ? 'QUANTIDADE_ITEM' : 'FIXO', 'Cópias inválidas', problemas),
		copias_fixo: q.copias_fixo === undefined || String(q.copias_fixo).trim() === '' ? 1 : inteiro(q.copias_fixo),
		ordem: opcao(q.ordem, ORDENS, 'DESCRICAO', 'Ordem inválida', problemas),
	};
	const aceitas = COPIAS_DA_ORIGEM[doDocumento ? 'DOCUMENTO' : 'CADASTRO'];
	if (!aceitas.includes(f.copias)) problemas.push(`Cópias "${COPIAS[f.copias]}" não valem para ${ORIGENS[origem].toLowerCase()}: use ${aceitas.join(', ')}`);
	if (f.copias === 'FIXO' && (!f.copias_fixo || f.copias_fixo > MAX_COPIAS)) problemas.push(`Número de cópias entre 1 e ${MAX_COPIAS}`);
	if (doDocumento && !f.documento) problemas.push(`Informe o número do ${ORIGENS[origem].toLowerCase().replace(/ \(.*\)$/, '')}`);
	if (f.subgrupo && !f.grupo) problemas.push('Escolha o grupo do subgrupo (o código do subgrupo se repete entre grupos)');
	if (f.copias === 'ESTOQUE_REAL' && !f.setor) problemas.push('Escolha o setor para as cópias pelo estoque real');
	if (problemas.length) throw new ErroMalaDireta(problemas.join('; '), 422, { erros: problemas });
	return f;
}

/** Condições do cadastro (P = cad_prod) e os parâmetros. Origem de documento não usa estes filtros (como o desktop). */
function condicoesCadastro(f) {
	const w = ['P.CODIGO > 0'];
	const r = {};
	if (f.texto) {
		// Cada palavra na descrição, nº do fabricante (código de barras), nº original ou outro código; número inteiro também no código
		f.texto.split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
			const codigo = /^\d{1,9}$/.test(p) ? ` OR P.CODIGO = :c${i}` : '';
			w.push(`(P.DESCRICAO LIKE :t${i} OR P.NUM_FABRICANTE LIKE :t${i} OR P.NUM_ORIGINAL LIKE :t${i} OR P.OUTRO_COD LIKE :t${i}${codigo})`);
			r[`t${i}`] = `%${p}%`;
			if (codigo) r[`c${i}`] = Number(p);
		});
	}
	if (f.grupo) { w.push('P.GRUPO = :grupo'); r.grupo = f.grupo; }
	if (f.subgrupo) { w.push('P.SUBGRUPO = :subgrupo'); r.subgrupo = f.subgrupo; }
	if (f.marca) { w.push('P.MARCA = :marca'); r.marca = f.marca; }
	if (f.grade) { w.push('P.GRADE = :grade'); r.grade = f.grade; }
	if (f.situacao === 'S') w.push("P.ATIVO = 'S'");
	if (f.situacao === 'N') w.push("IFNULL(P.ATIVO, '') <> 'S'");
	if (f.indexado !== 'TODOS') { w.push('P.INDEXADO = :indexado'); r.indexado = f.indexado; }
	return { sql: w.join('\n\t\tAND '), replacements: r };
}

const ordem = (f) => ORDEM_SQL[f.ordem];

/** Valor indexado: preço/custo × índice nos produtos indexados (índice 0 vale 1, como parametros.INDICE no desktop). */
function indexar(valor, indexado, indice) {
	const n = Number(valor);
	if (!Number.isFinite(n)) return 0;
	return indexado === 'S' && Number(indice) > 0 ? n * Number(indice) : n;
}

/**
 * Preço vigente: a promoção quando há promoção (> 0) e a validade é hoje ou depois (validade vazia = sem prazo);
 * senão o preço da tabela. `hoje` e `validade` em aaaa-mm-dd.
 */
function precoVigente({ preco, promocao, validade }, hoje) {
	const p = Number(promocao) || 0;
	if (p > 0 && (!validade || validade >= hoje)) return p;
	return Number(preco) || 0;
}

/** Cópias de uma linha: estoque (arredondado) ou quantidade do item; nunca negativas. */
function copiasDaLinha(modo, { estoque = 0, quantidade = 0, fixo = 1 } = {}) {
	if (modo === 'FIXO') return Math.min(Math.max(inteiro(fixo), 1), MAX_COPIAS);
	const base = modo === 'QUANTIDADE_ITEM' ? Number(quantidade) : Number(estoque);
	return Number.isFinite(base) ? Math.min(Math.max(Math.round(base), 0), MAX_COPIAS) : 0;
}

/** Registro de geração vindo da tela, normalizado (o que vai para POST /etiquetas/gerar com a origem PRODUTO). */
function registroDaGeracao(r = {}, decodificar = (x) => x) {
	const cod = (v) => inteiro(decodificar(String(v ?? '').trim()));
	const doc = r.documento && typeof r.documento === 'object' ? r.documento : null;
	const origemDoc = doc ? String(doc.origem || '').toUpperCase() : '';
	const quantidade = Number(String(r.quantidade ?? '').replace(',', '.'));
	return {
		produto: cod(r.id),
		copias: r.copias === undefined || r.copias === '' ? 1 : Math.min(Math.max(inteiro(r.copias), 0), MAX_COPIAS),
		quantidade: Number.isFinite(quantidade) && String(r.quantidade ?? '').trim() !== '' && quantidade >= 0 ? quantidade : 1,
		dados_adicionais: String(r.dados_adicionais ?? '').slice(0, MAX_DADOS),
		tabela: inteiro(r.tabela),
		unidade: texto(r.unidade, 10).toUpperCase(),
		lote: cod(r.lote),
		referencia: inteiro(r.referencia),
		documento: doc && DOCUMENTOS.includes(origemDoc) ? { origem: origemDoc, id: cod(doc.id), item: inteiro(doc.item) } : null,
	};
}

module.exports = {
	ErroMalaDireta, ORIGENS, DOCUMENTOS, COPIAS, COPIAS_DA_ORIGEM, SITUACOES, INDEXADOS, ORDENS, SITUACOES_DOCUMENTO,
	MAX_LISTAGEM, MAX_ESTOQUE_REAL, MAX_COPIAS, MAX_DADOS,
	filtros, condicoesCadastro, ordem, indexar, precoVigente, copiasDaLinha, registroDaGeracao,
};
