const banco = require('./banco');
const filiais = require('../../utils/filiais_usuario');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');

/*
 * Peças comuns das três telas do endereçamento (controllers/enderecamento): respostas de erro no formato da web
 * (`message`) e do aplicativo (`erro`), normalização de S/N, nome da empresa pelo parâmetro EXIBIR_NOME_FILIAL,
 * paginação, ordem, filtro avançado e colunas escolhidas.
 */

/** Resposta de erro: `message` (web) e `erro` (aplicativo, que mostra body['erro']). */
function erro(res, status, mensagem, extra = {}) {
	return res.status(status).json({ success: false, message: mensagem, erro: mensagem, ...extra });
}
/** 422 com a lista de todos os problemas. */
const invalido = (res, problemas) => erro(res, 422, problemas.join('; '), { erros: problemas });
const naoEncontrado = (res, mensagem) => erro(res, 404, mensagem);
function falha(res, e, contexto) {
	console.error(`Erro ao ${contexto}:`, e);
	return erro(res, 500, `Erro ao ${contexto}.`);
}

/** S/N a partir do que a web, o aplicativo e as buscas antigas mandam (S/N, A/I, true/false, 1/0). null = não informado. */
function simNao(valor) {
	if (valor === undefined || valor === null || valor === '') return null;
	const v = String(valor).trim().toUpperCase();
	if (['S', 'A', '1', 'TRUE', 'SIM', 'ATIVO'].includes(v)) return 'S';
	if (['N', 'I', '0', 'FALSE', 'NAO', 'NÃO', 'INATIVO'].includes(v)) return 'N';
	return null;
}
/** Filtro de situação da listagem: `ativo` ou `situacao` (as telas antigas mandavam A/I). */
const filtroAtivo = (q) => simNao(q.ativo !== undefined && q.ativo !== '' ? q.ativo : q.situacao);

/** Código de um campo que pode vir como número, texto ou objeto { codigo } (o aplicativo manda o objeto às vezes). */
function codigo(valor) {
	if (valor && typeof valor === 'object') return codigo(valor.codigo);
	if (valor === undefined || valor === null || valor === '') return null;
	const n = Number(helper.verificarDecodificarPk(valor));
	return Number.isInteger(n) && n > 0 ? n : NaN;
}
/** Quantidade decimal (aceita vírgula). null = vazio; NaN = inválida. */
function quantidade(valor) {
	if (valor === undefined || valor === null || valor === '') return null;
	if (typeof valor === 'number') return Number.isFinite(valor) ? valor : NaN;
	const t = String(valor).trim();
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}

/** Códigos da URL (lista separada por vírgula), decodificados, sem zeros e sem repetir. */
const codigosDaUrl = (id) => [...new Set(String(id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter((v) => v > 0))];

/*
 * Nome da empresa como a consulta do desktop (parâmetro EXIBIR_NOME_FILIAL: R razão social, F fantasia, senão nome
 * reduzido); nome vazio cai no fantasia e na razão.
 */
async function colunaNomeEmpresa() {
	try {
		const [p] = await banco.consultar(`SELECT EXIBIR_NOME_FILIAL e FROM ${banco.PRI()}.parametros LIMIT 1`);
		const e = String((p && p.e) || '').trim().toUpperCase();
		return { R: 'RAZAO_SOCIAL', F: 'NOME_FANTASIA' }[e] || 'NOME_REDUZ';
	} catch (e) {
		return 'NOME_REDUZ';
	}
}
const sqlNomeEmpresa = (coluna, apelido = 'emp') =>
	`TRIM(COALESCE(NULLIF(TRIM(${apelido}.${coluna}), ''), NULLIF(TRIM(${apelido}.NOME_FANTASIA), ''), ${apelido}.RAZAO_SOCIAL))`;

/** Empresa no formato de sempre (objeto { codigo, razao_social, nome_fantasia }) ou null. */
const empresa = (l) => (l.filial_id ? { codigo: Number(l.filial_id), razao_social: l.empresa_razao_social || '', nome_fantasia: l.empresa_nome_fantasia || '' } : null);

/** Empresas liberadas ao usuário com o nome, para as listas do filtro avançado. */
async function empresasLiberadas(req) {
	const coluna = await colunaNomeEmpresa();
	const filtro = await filiais.condicao(req, 'emp.FILIAL');
	return banco.consultar(`SELECT emp.FILIAL codigo, ${sqlNomeEmpresa(coluna)} nome FROM ${banco.PRI()}.empresas emp WHERE 1 = 1${filtro} ORDER BY emp.FILIAL`);
}
/** Setores de estoque das empresas liberadas, para as listas do filtro avançado. */
async function setoresEstoqueLiberados(req) {
	const filtro = await filiais.condicao(req, 'se.FILIAL');
	return banco.consultar(`SELECT se.CODIGO codigo, TRIM(se.NOME) nome, se.FILIAL filial, COALESCE(se.ATIVO, 'S') ativo FROM ${banco.PRI()}.setores se WHERE 1 = 1${filtro} ORDER BY se.NOME`);
}

/**
 * Condição do filtro avançado (JSON da tela) já com os valores escapados, ou '' sem filtro.
 * Lança ErroFiltro (a listagem responde 422) quando a definição é inválida.
 */
function condicaoAvancada(q, campos, permitido = () => true) {
	if (!q.avancado) return '';
	const compilado = compilar(q.avancado, campos, { permitido });
	return compilado.sql ? sqlComValores(compilado, banco.escapar) : '';
}

/** Colunas escolhidas na grid que vêm de expressão SQL (devolvidas como col_<chave>). */
const colunasExtras = (catalogo, pedidas) => (pedidas ? colunasGrid.colunasValidas(catalogo, pedidas).filter((c) => catalogo[c].sql) : []);
const selectExtras = (catalogo, extras) => extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('');

/** ORDER BY pela ordem pedida ([{ campo, ordem }]): campo de ORDENACOES ou coluna escolhida. */
function ordem(q, ORDENACOES, extras, padrao) {
	try {
		const pedida = JSON.parse(q.ordem || '[]');
		const p = Array.isArray(pedida) ? pedida[0] : pedida;
		const direcao = p && String(p.ordem || p.dir || '').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (p && ORDENACOES[p.campo]) return `${ORDENACOES[p.campo]} ${direcao}`;
		if (p && extras.includes(p.campo)) return `\`col_${p.campo}\` ${direcao}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/** LIMIT/OFFSET: sem `limit` vêm todos (o aplicativo e as buscas antigas não paginam); limit = -1 também. */
function paginacao(q) {
	const limit = q.limit === undefined || q.limit === '' ? -1 : parseInt(q.limit, 10);
	if (!(limit > 0)) return '';
	return ` LIMIT ${Math.min(limit, 5000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;
}

/** Busca por texto com LIKE escapado. */
const like = (t) => `%${String(t).replace(/[\\%_]/g, (c) => '\\' + c)}%`;

module.exports = {
	erro, invalido, naoEncontrado, falha, simNao, filtroAtivo, codigo, quantidade, codigosDaUrl,
	colunaNomeEmpresa, sqlNomeEmpresa, empresa, empresasLiberadas, setoresEstoqueLiberados,
	condicaoAvancada, colunasExtras, selectExtras, ordem, paginacao, like, ErroFiltro,
};
