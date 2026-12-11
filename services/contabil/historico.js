const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/contabil/historico_filtros');

/*
 * Contábil > Histórico contábil (SAX desktop: CONTABIL/forms_consulta/u_consultaHistoricoContabil.pas,
 * forms_cadastro/u_cadastroHistoricoContabil.pas e data_module/u_dm_historicoContabil.pas): regras do cadastro, sem HTTP.
 * Tabela principal.contabil_historico (latin1): textos padrão dos lançamentos contábeis, compartilhados por todas as
 * empresas.
 *   - descrição obrigatória, até 255 caracteres, gravada sem espaços nas pontas e sem repetir (sem diferenciar
 *     maiúsculas de minúsculas), como o desktop desde o commit f27c902b3;
 *   - código relacional (código do histórico no sistema da contabilidade, usado na exportação contábil) opcional, até
 *     20 caracteres; vazio é gravado '0', como o desktop. Repetido é permitido (há bases com o mesmo código em vários
 *     históricos): a tela só avisa;
 *   - "Imprimir descrição" (S/N): na integração contábil (baixas do pagar e do receber, desktop u_dm_loteContabil.pas, e
 *     arquivo retorno da imobiliária, services/contabil/lote_recalculo.js), o lançamento gerado começa com a descrição
 *     do histórico, seguida do texto do movimento;
 *   - histórico usado em lançamentos, lotes, contas movimento ou parâmetros contábeis não é excluído (409 com o uso);
 *     o desktop conferia só os lançamentos até o commit f27c902b3.
 * As regras quebradas viram ErroHistorico com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 255;
const TAMANHO_RELACIONAL = 20;
const { PARAMETROS, SQL, FILIAIS_LOTE, F, dataSql } = filtros;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso'. */
class ErroHistorico extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const texto = (valor) => String(valor ?? '').replace(/\s+/g, ' ').trim();
const qtd = (n) => Number(n).toLocaleString('pt-BR');

// A tabela é latin1 (no MySQL, cp1252): caracteres fora dele não podem ser gravados
const CP1252_EXTRAS = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const foraDoLatin1 = (valor) => [...new Set([...String(valor)].filter((c) => c.codePointAt(0) > 255 && !CP1252_EXTRAS.includes(c)))];

const SELECT_BASE = `h.ID_HISTORICO id, TRIM(h.DESCRICAO) descricao, ${SQL.RELACIONAL} cod_relacional,
	IF(h.IMPRIMIR_DESCRICAO = 'S', 'S', 'N') imprimir_descricao, ${dataSql('h.DATA_CADASTRO')} data_cadastro,
	${dataSql('h.DATA_ALTERACAO')} data_alteracao, ${SQL.RELACIONAL_REPETIDO} relacional_repetido`;
const FROM = 'contabil_historico h';

const ORDENACOES = {
	descricao: ['h.DESCRICAO'],
	cod_relacional: [SQL.RELACIONAL],
	imprimir_descricao: ['h.IMPRIMIR_DESCRICAO'],
	data_cadastro: ['h.DATA_CADASTRO'],
	data_alteracao: ['h.DATA_ALTERACAO'],
	codigo: ['h.ID_HISTORICO'],
};

function formatar(l) {
	const id = Number(l.id) || 0;
	return {
		codigo: helper.verificarCodificarPk(id),
		numero: id,
		descricao: l.descricao || '',
		cod_relacional: l.cod_relacional ? String(l.cod_relacional) : '',
		relacional_repetido: l.relacional_repetido === 'S',
		imprimir_descricao: l.imprimir_descricao === 'S' ? 'S' : 'N',
		data_cadastro: l.data_cadastro || null,
		data_alteracao: l.data_alteracao || null,
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const c = corpo || {};
	const problemas = [];
	const descricao = texto(c.descricao);
	const relacional = texto(c.cod_relacional);
	const imprimir = String(c.imprimir_descricao ?? 'N').toUpperCase();
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição pode ter até ${TAMANHO_DESCRICAO} caracteres (informados: ${descricao.length}).`);
	if (relacional.length > TAMANHO_RELACIONAL) problemas.push(`O código relacional pode ter até ${TAMANHO_RELACIONAL} caracteres (informados: ${relacional.length}).`);
	for (const [nome, valor] of [['descrição', descricao], ['código relacional', relacional]]) {
		const invalidos = foraDoLatin1(valor);
		if (invalidos.length) problemas.push(`A ${nome} tem caractere(s) que o banco não aceita: ${invalidos.join(' ')}. Troque por outro(s).`);
	}
	if (!['S', 'N'].includes(imprimir)) problemas.push('Informe se a descrição deve ser impressa antes do complemento (S ou N).');
	return { dados: { descricao, cod_relacional: relacional === '0' ? '' : relacional, imprimir_descricao: imprimir }, problemas };
}

/** Histórico com a mesma descrição (sem diferenciar maiúsculas), fora o próprio: { numero, descricao } ou null. */
async function repetido(descricao, codigoAtual = 0) {
	const [linha] = await consultar(`SELECT ID_HISTORICO id, TRIM(DESCRICAO) descricao FROM contabil_historico
		WHERE LOWER(TRIM(DESCRICAO)) = LOWER(:descricao) AND ID_HISTORICO <> :codigo ORDER BY ID_HISTORICO LIMIT 1`,
	{ descricao, codigo: codigoAtual || 0 });
	return linha ? { numero: Number(linha.id), descricao: linha.descricao } : null;
}

/** Outros históricos com o mesmo código relacional (só aviso). */
async function mesmoRelacional(relacional, codigoAtual = 0) {
	if (!relacional) return [];
	const linhas = await consultar(`SELECT ID_HISTORICO id, TRIM(DESCRICAO) descricao FROM contabil_historico
		WHERE TRIM(COD_RELACIONAL) = :relacional AND ID_HISTORICO <> :codigo ORDER BY ID_HISTORICO LIMIT 10`,
	{ relacional, codigo: codigoAtual || 0 });
	return linhas.map((l) => ({ numero: Number(l.id), descricao: l.descricao }));
}

const avisoRelacional = (relacional, outros) => (outros.length
	? `O código relacional ${relacional} também está em ${outros.map((o) => `${o.numero} - ${o.descricao}`).join(', ')}. Na exportação contábil, esses históricos saem com o mesmo código.`
	: null);

/** Valida tudo e devolve os dados para gravar, ou lança ErroHistorico('invalido') com a lista completa. */
async function validar(corpo, { codigoAtual = 0 } = {}) {
	const { dados, problemas } = lerDados(corpo);
	if (dados.descricao && !problemas.length) {
		const outro = await repetido(dados.descricao, codigoAtual);
		if (outro) problemas.push(`Já existe o histórico "${outro.descricao}" (código ${outro.numero}). A descrição não pode se repetir, nem com outras maiúsculas e minúsculas.`);
	}
	if (problemas.length) throw new ErroHistorico('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/**
 * Uso dos históricos: Map(codigo => { lancamentos, lotes, contas, parametros, imobiliaria, outras }), com lançamentos,
 * lotes, parâmetros e históricos da imobiliária contados só nas empresas liberadas ao usuário; "outras" soma o uso nas
 * demais (para a exclusão, que confere todas). Uma consulta por tabela para a lista toda.
 */
async function uso(req, codigos, transaction) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	const mapa = new Map(lista.map((c) => [c, { lancamentos: 0, lotes: 0, contas: 0, parametros: 0, imobiliaria: 0, outras: 0 }]));
	if (!lista.length) return mapa;
	const [condLote, condParam, condImob] = await Promise.all([
		filiais.condicao(req, 'l.FILIAL'), filiais.condicao(req, 'p.FILIAL'), filiais.condicao(req, 'i.LIG_ID_FILIAL'),
	]);
	const visivel = (cond) => `CASE WHEN 1 = 1${cond} THEN 1 ELSE 0 END`;
	const somar = (linhas, campo) => {
		for (const l of linhas) {
			const r = mapa.get(Number(l.codigo));
			if (!r) continue;
			r[campo] += Number(l.visiveis) || 0;
			r.outras += (Number(l.total) || 0) - (Number(l.visiveis) || 0);
		}
	};
	somar(await consultar(`SELECT m.LIG_ID_HISTORICO codigo, COUNT(*) total, SUM(${visivel(condLote)}) visiveis
		FROM contabil_lote_mvto m LEFT JOIN contabil_lote l ON l.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.LIG_ID_HISTORICO IN (:lista) GROUP BY m.LIG_ID_HISTORICO`, { lista }, transaction), 'lancamentos');
	somar(await consultar(`SELECT l.LIG_ID_HISTORICO codigo, COUNT(*) total, SUM(${visivel(condLote)}) visiveis
		FROM contabil_lote l WHERE l.LIG_ID_HISTORICO IN (:lista) GROUP BY l.LIG_ID_HISTORICO`, { lista }, transaction), 'lotes');
	somar(await consultar(Object.keys(PARAMETROS).map((c) => `SELECT p.${c} codigo, COUNT(*) total, SUM(${visivel(condParam)}) visiveis
		FROM contabil_parametros p WHERE p.${c} IN (:lista) GROUP BY p.${c}`).join(' UNION ALL '), { lista }, transaction), 'parametros');
	somar(await consultar(`SELECT i.LIG_ID_HISTORICO codigo, COUNT(*) total, SUM(${visivel(condImob)}) visiveis
		FROM contabil_param_imobiliaria_historico i WHERE i.LIG_ID_HISTORICO IN (:lista) GROUP BY i.LIG_ID_HISTORICO`, { lista }, transaction), 'imobiliaria');
	// Contas movimento são um cadastro (sem filtro de empresa)
	const contas = await consultar(`SELECT codigo, COUNT(*) total, COUNT(*) visiveis FROM (
		SELECT c.CODIGO conta, c.LIG_ID_HISTORICO codigo FROM ${F()}.ct_mvto c WHERE c.LIG_ID_HISTORICO IN (:lista)
		UNION SELECT c.CODIGO, c.LIG_ID_HISTORICO_PAGAR FROM ${F()}.ct_mvto c WHERE c.LIG_ID_HISTORICO_PAGAR IN (:lista)) u GROUP BY codigo`, { lista }, transaction);
	somar(contas, 'contas');
	return mapa;
}

/** Texto do uso para mensagens: "3 lançamento(s) contábil(eis), 1 conta(s) movimento". */
function descreverUso(u) {
	return [
		u.lancamentos ? `${qtd(u.lancamentos)} lançamento(s) contábil(eis)` : '',
		u.lotes ? `${qtd(u.lotes)} lote(s) contábil(eis)` : '',
		u.contas ? `${qtd(u.contas)} conta(s) movimento` : '',
		u.parametros ? `${qtd(u.parametros)} parâmetro(s) da integração contábil` : '',
		u.imobiliaria ? `${qtd(u.imobiliaria)} histórico(s) por serviço da imobiliária` : '',
		u.outras ? `${qtd(u.outras)} registro(s) de empresas não liberadas para você` : '',
	].filter(Boolean);
}

/** Registro, sem o uso; null se não existir. */
async function lerSimples(codigo) {
	const [linha] = await consultar(`SELECT ${SELECT_BASE} FROM ${FROM} WHERE h.ID_HISTORICO = :codigo AND h.ID_HISTORICO > 0`, { codigo });
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(codigo) {
	const registro = await lerSimples(codigo);
	if (!registro) throw new ErroHistorico('nao_encontrado', `Histórico ${codigo} não encontrado.`);
	return registro;
}

/**
 * Onde o histórico é usado, para a tela: quantidades e, nas contas movimento e nos parâmetros, quais são (até 50).
 * Lançamentos, lotes, parâmetros e históricos da imobiliária só das empresas liberadas ao usuário.
 */
async function ondeUsado(req, codigo) {
	const u = (await uso(req, [codigo])).get(codigo);
	const contas = await consultar(`SELECT c.CODIGO codigo, TRIM(c.NOME) nome, c.ATIVA ativa,
		c.LIG_ID_HISTORICO = :codigo recebimento, c.LIG_ID_HISTORICO_PAGAR = :codigo pagamento
		FROM ${F()}.ct_mvto c WHERE c.LIG_ID_HISTORICO = :codigo OR c.LIG_ID_HISTORICO_PAGAR = :codigo ORDER BY c.NOME LIMIT 50`, { codigo });
	const condParam = await filiais.condicao(req, 'p.FILIAL');
	const colunasParametro = Object.keys(PARAMETROS);
	const parametros = await consultar(`SELECT p.FILIAL filial, ${colunasParametro.map((c) => `p.${c}`).join(', ')},
		COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), '')) empresa
		FROM contabil_parametros p LEFT JOIN empresas e ON e.FILIAL = p.FILIAL
		WHERE :codigo IN (${colunasParametro.map((c) => `p.${c}`).join(', ')})${condParam} ORDER BY p.FILIAL LIMIT 50`, { codigo });
	return {
		lancamentos: u.lancamentos,
		lotes: u.lotes,
		contas_movimento: contas.map((c) => ({
			codigo: helper.verificarCodificarPk(Number(c.codigo)),
			numero: Number(c.codigo),
			nome: c.nome || '',
			ativa: c.ativa !== 'N',
			uso: [Number(c.recebimento) ? 'recebimento' : '', Number(c.pagamento) ? 'pagamento' : ''].filter(Boolean).join(' e '),
		})),
		total_contas: u.contas,
		parametros: parametros.map((p) => ({
			filial: Number(p.filial) || 0,
			empresa: p.empresa || '',
			campos: colunasParametro.filter((c) => Number(p[c]) === codigo).map((c) => PARAMETROS[c]),
		})),
		imobiliaria: u.imobiliaria,
		outras_empresas: u.outras,
		em_uso: descreverUso(u).length > 0,
	};
}

/** GET /contabil_historico/:id — o histórico com onde é usado e o aviso de código relacional repetido. */
async function ler(req, codigo) {
	const registro = await lerOuFalhar(codigo);
	const outros = await mesmoRelacional(registro.cod_relacional, codigo);
	return { ...registro, uso: await ondeUsado(req, codigo), relacional_outros: outros, aviso: avisoRelacional(registro.cod_relacional, outros) };
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'h.DESCRICAO ASC, h.ID_HISTORICO ASC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/** Busca rápida: código (só números), descrição ou código relacional. */
function condicaoTexto(valor) {
	const t = texto(valor);
	if (!t) return null;
	const repl = { busca_texto: `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%` };
	const partes = ['h.DESCRICAO LIKE :busca_texto', 'h.COD_RELACIONAL LIKE :busca_texto'];
	if (/^\d{1,9}$/.test(t)) {
		partes.unshift('h.ID_HISTORICO = :busca_codigo');
		repl.busca_codigo = Number(t);
	}
	return { sql: partes.join(' OR '), repl };
}

/** Listagem: busca, "imprimir descrição", uso, filtro avançado, colunas escolhidas, ordem e página. */
async function listar(req, q, { permitido }) {
	const where = ['h.ID_HISTORICO > 0'];
	let repl = {};
	if (['S', 'N'].includes(q.imprimir_descricao)) {
		where.push("IF(h.IMPRIMIR_DESCRICAO = 'S', 'S', 'N') = :imprimir");
		repl.imprimir = q.imprimir_descricao;
	}
	if (['S', 'N'].includes(q.em_uso)) where.push(`${SQL.EM_USO()} = ${principal.escape(q.em_uso)}`);
	const busca = condicaoTexto(q.texto);
	if (busca) {
		where.push(`(${busca.sql})`);
		repl = { ...repl, ...busca.repl };
	}
	const condLote = await filiais.condicao(req, 'l.FILIAL');
	const trocarFiliais = (sql) => sql.split(FILIAIS_LOTE).join(condLote);
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${trocarFiliais(sqlComValores(compilado, (v) => principal.escape(v)))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroHistorico('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${FROM} WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE}${extras.map((c) => `, ${trocarFiliais(catalogo[c].sql)} \`col_${c}\``).join('')}
		FROM ${FROM} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: linhas.map(formatar) };
}

const gravarRelacional = (dados) => dados.cod_relacional || '0';

/** Devolve o registro gravado e o aviso de código relacional repetido (ou null). */
async function incluir(req, corpo) {
	const dados = await validar(corpo);
	const [id] = await principal.query(`INSERT INTO contabil_historico (DESCRICAO, PADRAO, DATA_CADASTRO, COD_RELACIONAL, IMPRIMIR_DESCRICAO)
		VALUES (:descricao, 'S', :hoje, :relacional, :imprimir)`, {
		replacements: { descricao: dados.descricao, hoje: hoje(), relacional: gravarRelacional(dados), imprimir: dados.imprimir_descricao },
		type: QueryTypes.INSERT,
	});
	const registro = await lerOuFalhar(Number(id) || 0);
	return { registro, aviso: avisoRelacional(registro.cod_relacional, await mesmoRelacional(registro.cod_relacional, registro.numero)) };
}

/** Devolve { antes, depois, aviso } para o log e a tela. */
async function alterar(req, id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, { codigoAtual: codigo });
	await principal.query(`UPDATE contabil_historico SET DESCRICAO = :descricao, COD_RELACIONAL = :relacional,
		IMPRIMIR_DESCRICAO = :imprimir, DATA_ALTERACAO = :hoje WHERE ID_HISTORICO = :codigo`, {
		replacements: { descricao: dados.descricao, relacional: gravarRelacional(dados), imprimir: dados.imprimir_descricao, hoje: hoje(), codigo },
	});
	const depois = await lerOuFalhar(codigo);
	return { antes, depois, aviso: avisoRelacional(depois.cod_relacional, await mesmoRelacional(depois.cod_relacional, codigo)) };
}

const descrever = (r) => r.descricao;

/**
 * Exclui os históricos informados, tudo ou nada: se algum não existir ou estiver em uso (lançamentos, lotes, contas
 * movimento, parâmetros contábeis ou históricos da imobiliária, de qualquer empresa), nenhum é excluído. Devolve os
 * registros excluídos (para o log).
 */
async function excluir(req, ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroHistorico('invalido', 'Informe os históricos a excluir.');

	const registros = (await Promise.all(codigos.map((c) => lerSimples(c)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => r.numero));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroHistorico('nao_encontrado', `Histórico(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const usos = await uso(req, codigos);
	const bloqueados = registros
		.map((r) => ({ codigo: r.codigo, numero: r.numero, nome: r.descricao, usos: descreverUso(usos.get(r.numero)) }))
		.filter((b) => b.usos.length);
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.numero} - ${b.nome}: ${b.usos.join(', ')}`).join('; ');
		const fim = registros.length > 1 ? ' Desmarque esses e exclua os demais.' : '';
		throw new ErroHistorico('em_uso', `Nenhum histórico foi excluído. Em uso: ${lista}.${fim}`, { bloqueados });
	}

	await principal.query('DELETE FROM contabil_historico WHERE ID_HISTORICO IN (:codigos)', { replacements: { codigos } });
	return registros;
}

module.exports = {
	TAMANHO_DESCRICAO, TAMANHO_RELACIONAL, ErroHistorico, lerDados, validar, repetido, mesmoRelacional, condicaoTexto,
	ordenacao, uso, descreverUso, ondeUsado, ler, lerSimples, listar, incluir, alterar, excluir, descrever, foraDoLatin1,
};
