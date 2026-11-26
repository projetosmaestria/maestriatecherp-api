const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { COLUNAS, TIPOS, TAMANHOS, LIMITE_LINHAS } = require('./tabelas');

/*
 * Regras puras da Importação de Produtos: leitura das linhas da planilha (o laço do btnImportarExcelClick), NCM,
 * números em formato brasileiro e as chaves de comparação com os cadastros.
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim();
/** Chave de comparação: maiúsculas e sem espaços sobrando (o desktop gravava em maiúsculas). */
const chave = (v) => texto(v).toUpperCase();

/** Número da planilha: 1.76, "1,76" ou "1.234,56". Vazio ou inválido: 0. */
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	let t = texto(v).replace(/[R$\s]/g, '');
	if (!t) return 0;
	if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
	const n = Number(t);
	return Number.isFinite(n) ? n : 0;
}

/** NCM com 8 dígitos no formato do cadastro (0000.00.00), como o FormatMaskText do desktop. Inválido: ''. */
function formatarNcm(v) {
	const d = texto(v).replace(/\D/g, '');
	if (!d) return '';
	if (d.length !== 8) return null;
	return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6, 8)}`;
}

/** Código que vem como número na planilha (1234.0) vira "1234"; texto fica como está. */
function codigoTexto(v) {
	if (typeof v === 'number' && Number.isFinite(v)) return Number.isInteger(v) ? String(v) : String(v);
	return texto(v);
}

/**
 * Uma linha da planilha (vetor na ordem das COLUNAS) normalizada, com os erros que impedem a importação.
 * O desktop aceitava linha sem unidade ou sem grupo (e criava um grupo/unidade em branco); aqui são obrigatórios.
 */
function normalizarLinha(celulas = [], numeroLinha = 0) {
	const c = (campo) => celulas[COLUNAS.findIndex((x) => x.campo === campo)];
	const erros = [];
	const descricao = chave(c('descricao'));
	if (!descricao) erros.push('sem descrição');
	else if (descricao.length > TAMANHOS.descricao) erros.push(`descrição com mais de ${TAMANHOS.descricao} caracteres`);
	const unidade = chave(c('unidade'));
	if (!unidade) erros.push('sem unidade');
	else if (unidade.length > TAMANHOS.sigla) erros.push(`unidade com mais de ${TAMANHOS.sigla} caracteres`);
	const grupo = chave(c('grupo')).slice(0, TAMANHOS.nome);
	if (!grupo) erros.push('sem grupo');
	const tipoTexto = texto(c('tipo'));
	const tipo = tipoTexto === '' ? 0 : Number(tipoTexto);
	if (!Number.isInteger(tipo) || !TIPOS[tipo]) erros.push(`tipo de produto "${tipoTexto}" inválido (use 0 a 11)`);
	const ncm = formatarNcm(c('ncm'));
	if (ncm === null) erros.push(`NCM "${texto(c('ncm'))}" inválido (8 dígitos)`);
	return {
		linha: numeroLinha,
		descricao,
		descricao_reduzida: chave(c('descricao_reduzida')).slice(0, TAMANHOS.descricao_reduzida),
		identificacao1: codigoTexto(c('identificacao1')).slice(0, TAMANHOS.identificacao),
		identificacao2: codigoTexto(c('identificacao2')).slice(0, TAMANHOS.outro_codigo),
		codigo_barras: codigoTexto(c('codigo_barras')).slice(0, TAMANHOS.codigo_barras),
		unidade,
		unidade_descricao: chave(c('unidade_descricao')).slice(0, TAMANHOS.nome) || unidade,
		grupo,
		subgrupo: chave(c('subgrupo')).slice(0, TAMANHOS.nome),
		marca: chave(c('marca')).slice(0, TAMANHOS.nome),
		tipo: Number.isInteger(tipo) && TIPOS[tipo] ? tipo : 0,
		tipo_nome: TIPOS[tipo] || '',
		ncm: ncm || '',
		custo: numero(c('custo')),
		preco: numero(c('preco')),
		erros,
		avisos: [],
	};
}

/**
 * Linhas enviadas pela tela ({ linhas: [[...]], numeros: [2, 3, ...] }). Vazias saem; descrição repetida na
 * planilha é erro na segunda (o desktop importava as duas).
 */
function lerLinhas(body = {}) {
	const brutas = Array.isArray(body.linhas) ? body.linhas : [];
	const numeros = Array.isArray(body.numeros) ? body.numeros : [];
	if (!brutas.length) throw new ErroBaixa(422, 'A planilha não tem produtos. Confira se os dados começam na linha 2, na ordem do modelo.');
	if (brutas.length > LIMITE_LINHAS) throw new ErroBaixa(422, `A planilha tem ${brutas.length} linhas; importe até ${LIMITE_LINHAS} por vez.`);
	const vistos = new Map();
	return brutas
		.map((l, i) => ({ celulas: Array.isArray(l) ? l : [], numero: Number(numeros[i]) || i + 2 }))
		// sem a coluna A a linha é ignorada, como no desktop (o modelo tem a legenda dos tipos abaixo dos produtos)
		.filter((l) => texto(l.celulas[0]) !== '')
		.map((l) => {
			const n = normalizarLinha(l.celulas, l.numero);
			if (n.descricao) {
				if (vistos.has(n.descricao)) n.erros.push(`descrição repetida na planilha (linha ${vistos.get(n.descricao)})`);
				else vistos.set(n.descricao, n.linha);
			}
			return n;
		});
}

module.exports = { texto, chave, numero, formatarNcm, normalizarLinha, lerLinhas };
