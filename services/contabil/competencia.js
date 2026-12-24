const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil > Competências (SAX desktop: CONTABIL/forms_consulta/u_ConsultaCompetencia.pas,
 * forms_cadastro/u_cadastroCompetencia.pas e data_module/u_dm_competencia.pas): regras do cadastro, sem HTTP.
 * Tabela principal.contabil_competencia: um mês (COMPETENCIA) de um ano (EXERCICIO) de uma empresa (FILIAL), aberto
 * (STATUS A) ou encerrado (E) pela apuração de resultados (services/contabil/encerramento.js).
 *   - empresa, mês e ano obrigatórios; ano com 4 dígitos (o desktop aceitava 2, 20, 202 até o commit 38666a228);
 *   - uma competência por empresa, mês e ano (chave única FK_COMPETENCIA_ANOMES);
 *   - só as empresas liberadas ao usuário (Colaboradores > Liberação de filial) são vistas e gravadas;
 *   - competência encerrada não é alterada nem excluída: o caminho é estornar o encerramento;
 *   - competência com movimento (lotes contábeis ou saldos apurados) não muda de período ou de empresa e não é
 *     excluída (os lotes ficariam sem competência);
 *   - não se abre competência antes da última encerrada, e o estorno começa pela última;
 *   - estorno do encerramento como o desktop (popEstornarEncerramento1Click), numa transação: exclui os lotes de
 *     encerramento do período e os lançamentos deles, reabre lançamentos, lotes e saldos e a competência.
 * As regras quebradas viram ErroCompetencia com o tipo do problema.
 */

const ANO_MINIMO = 1900;
const ANO_MAXIMO = 2100;
const { MESES, SITUACOES, dataSql } = filtros;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'encerrada'. */
class ErroCompetencia extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const mesAno = (mes, ano) => `${String(mes).padStart(2, '0')}/${ano}`;
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const semAcento = (texto) => String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const SELECT_BASE = () => `cc.CODIGO codigo, cc.FILIAL filial, cc.EXERCICIO exercicio, cc.COMPETENCIA mes, cc.STATUS situacao,
	${dataSql('cc.DATA_APURACAO_RESULTADO')} data_apuracao, ${dataSql('cc.DATA_ENCERRAMENTO')} data_encerramento,
	${dataSql('cc.DATA_CADASTRO')} data_cadastro, ${filtros.SQL.EMPRESA} empresa_nome`;
const FROM = 'contabil_competencia cc LEFT JOIN empresas e ON e.FILIAL = cc.FILIAL';

const ORDENACOES = {
	periodo: ['cc.EXERCICIO', 'cc.COMPETENCIA'],
	empresa: ['cc.FILIAL'],
	situacao: ['cc.STATUS'],
	data_apuracao: ['cc.DATA_APURACAO_RESULTADO'],
	data_encerramento: ['cc.DATA_ENCERRAMENTO'],
	data_cadastro: ['cc.DATA_CADASTRO'],
	codigo: ['cc.CODIGO'],
};

function formatar(l) {
	const mes = Number(l.mes) || 0;
	return {
		codigo: helper.verificarCodificarPk(l.codigo),
		filial: Number(l.filial) || 0,
		empresa_nome: l.empresa_nome ? String(l.empresa_nome).trim() : null,
		exercicio: Number(l.exercicio) || 0,
		mes,
		mes_nome: MESES[mes - 1] || '',
		competencia: mesAno(mes, l.exercicio),
		situacao: l.situacao === 'E' ? 'E' : 'A',
		situacao_nome: SITUACOES[l.situacao === 'E' ? 'E' : 'A'],
		data_apuracao: l.data_apuracao || null,
		data_encerramento: l.data_encerramento || null,
		data_cadastro: l.data_cadastro || null,
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const c = corpo || {};
	const problemas = [];
	const filial = inteiro(c.filial);
	const exercicio = inteiro(c.exercicio);
	const mes = inteiro(c.mes);
	if (!(filial > 0)) problemas.push('Informe a empresa.');
	if (!(mes >= 1 && mes <= 12)) problemas.push('Informe o mês (de 1 a 12).');
	if (Number.isNaN(exercicio)) problemas.push('Informe o ano com 4 dígitos.');
	else if (exercicio < ANO_MINIMO || exercicio > ANO_MAXIMO) problemas.push(`O ano deve ter 4 dígitos, entre ${ANO_MINIMO} e ${ANO_MAXIMO} (informado: ${exercicio}).`);
	return { dados: { filial, exercicio, mes }, problemas };
}

/** Competência da mesma empresa, mês e ano, fora a própria; null se não houver. */
async function repetida({ filial, exercicio, mes }, codigoAtual = 0) {
	const [linha] = await consultar(`SELECT CODIGO codigo, STATUS situacao FROM contabil_competencia
		WHERE FILIAL = :filial AND EXERCICIO = :exercicio AND COMPETENCIA = :mes AND CODIGO <> :codigo ORDER BY CODIGO LIMIT 1`,
	{ filial, exercicio, mes, codigo: codigoAtual || 0 });
	return linha ? { codigo: helper.verificarCodificarPk(linha.codigo), situacao: linha.situacao } : null;
}

const mensagemRepetida = (d, r) => `Já existe a competência ${mesAno(d.mes, d.exercicio)} da empresa ${d.filial} (código ${r.codigo}).`;

/** Valida tudo e devolve os dados para gravar, ou lança ErroCompetencia('invalido') com a lista completa. */
async function validar(req, corpo, { codigoAtual = 0 } = {}) {
	const { dados, problemas } = lerDados(corpo);
	if (dados.filial > 0) {
		const [empresa] = await consultar('SELECT FILIAL FROM empresas WHERE FILIAL = :filial', { filial: dados.filial });
		if (!empresa) problemas.push(`A empresa ${dados.filial} não existe.`);
		else if (!(await filiais.liberada(req, dados.filial))) problemas.push(`A empresa ${dados.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	if (!problemas.length) {
		const r = await repetida(dados, codigoAtual);
		if (r) problemas.push(mensagemRepetida(dados, r));
	}
	if (problemas.length) throw new ErroCompetencia('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Movimento do período: lotes, lançamentos, lotes de encerramento e saldos apurados. */
async function movimento(registro, transaction) {
	const r = { codigo: codigoReal(registro.codigo), filial: registro.filial, exercicio: registro.exercicio, mes: registro.mes };
	const [linha] = await consultar(`SELECT
		(SELECT COUNT(*) FROM contabil_lote l WHERE l.LIG_ID_COMPETENCIA = :codigo
			OR (l.FILIAL = :filial AND l.EXERCICIO = :exercicio AND l.COMPETENCIA = :mes)) lotes,
		(SELECT COUNT(*) FROM contabil_lote_mvto m JOIN contabil_lote l ON l.ID_LOTE = m.LIG_ID_LOTE
			WHERE l.FILIAL = :filial AND m.EXERCICIO = :exercicio AND m.COMPETENCIA = :mes) lancamentos,
		(SELECT COUNT(DISTINCT m.LIG_ID_LOTE) FROM contabil_lote_mvto m JOIN contabil_lote l ON l.ID_LOTE = m.LIG_ID_LOTE
			WHERE m.TIPO_LANCAMENTO = 'E' AND m.LIG_ID_LOTE > 0 AND l.FILIAL = :filial AND m.EXERCICIO = :exercicio AND m.COMPETENCIA = :mes) lotes_encerramento,
		(SELECT COUNT(*) FROM contabil_saldos s WHERE s.FILIAL = :filial AND s.EXERCICIO = :exercicio AND s.COMPETENCIA = :mes) saldos`, r, transaction);
	return {
		lotes: Number(linha.lotes) || 0,
		lancamentos: Number(linha.lancamentos) || 0,
		lotes_encerramento: Number(linha.lotes_encerramento) || 0,
		saldos: Number(linha.saldos) || 0,
	};
}

/** Registro visível ao usuário (empresa liberada), sem o movimento; null se não existir ou não for liberado. */
async function lerSimples(req, codigo) {
	const cond = await filiais.condicao(req, 'cc.FILIAL');
	const [linha] = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM} WHERE cc.CODIGO = :codigo ${cond}`, { codigo });
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(req, codigo) {
	const registro = await lerSimples(req, codigo);
	if (!registro) throw new ErroCompetencia('nao_encontrado', `Competência ${codigo} não encontrada.`);
	return registro;
}

/** GET /competencia/:id — a competência com o movimento do período. */
async function ler(req, codigo) {
	const registro = await lerOuFalhar(req, codigo);
	return { ...registro, movimento: await movimento(registro) };
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'cc.EXERCICIO DESC, cc.COMPETENCIA DESC, cc.FILIAL ASC, cc.CODIGO DESC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/**
 * Condição da busca rápida: "03/2026" (mês e ano), "2026" (ano), "3" (mês ou código), nome do mês ("mar") ou
 * parte do nome da empresa.
 */
function condicaoTexto(texto) {
	const t = String(texto || '').trim();
	if (!t) return null;
	let m = t.match(/^(\d{1,2})\s*[/-]\s*(\d{4})$/);
	if (m) return { sql: 'cc.COMPETENCIA = :busca_mes AND cc.EXERCICIO = :busca_ano', repl: { busca_mes: Number(m[1]), busca_ano: Number(m[2]) } };
	if (/^\d{3,4}$/.test(t)) return { sql: '(cc.EXERCICIO = :busca_ano OR cc.CODIGO = :busca_ano)', repl: { busca_ano: Number(t) } };
	if (/^\d{1,2}$/.test(t)) return { sql: '(cc.COMPETENCIA = :busca_num OR cc.CODIGO = :busca_num)', repl: { busca_num: Number(t) } };
	const nome = semAcento(t);
	const meses = MESES.map((n, i) => (semAcento(n).startsWith(nome) ? i + 1 : 0)).filter(Boolean);
	m = semAcento(t).match(/^([a-z]+)\s*[/-]?\s*(\d{4})$/);
	if (m) {
		const doMes = MESES.map((n, i) => (semAcento(n).startsWith(m[1]) ? i + 1 : 0)).filter(Boolean);
		if (doMes.length) return { sql: 'cc.COMPETENCIA IN (:busca_meses) AND cc.EXERCICIO = :busca_ano', repl: { busca_meses: doMes, busca_ano: Number(m[2]) } };
	}
	const empresa = `${filtros.SQL.EMPRESA} LIKE :busca_empresa`;
	const repl = { busca_empresa: `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%` };
	if (meses.length) return { sql: `(cc.COMPETENCIA IN (:busca_meses) OR ${empresa})`, repl: { ...repl, busca_meses: meses } };
	return { sql: empresa, repl };
}

/** Listagem: busca, empresa, situação, filtro avançado, colunas escolhidas, ordem e página. */
async function listar(req, q, { permitido }) {
	const where = ['cc.CODIGO > 0'];
	let repl = {};
	const filial = inteiro(q.filial);
	if (filial >= 0) {
		where.push('cc.FILIAL = :filial');
		repl.filial = filial;
	}
	if (SITUACOES[q.situacao]) {
		where.push('cc.STATUS = :situacao');
		repl.situacao = q.situacao;
	}
	const busca = condicaoTexto(q.texto);
	if (busca) {
		where.push(`(${busca.sql})`);
		repl = { ...repl, ...busca.repl };
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroCompetencia('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ') + (await filiais.condicao(req, 'cc.FILIAL'));
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${FROM} WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${FROM} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: linhas.map(formatar) };
}

/** Repetição barrada pela chave única (gravação simultânea com o desktop): mesma mensagem da validação. */
async function tratarRepetida(erro, dados, codigoAtual) {
	if (erro && (erro.original || erro).code === 'ER_DUP_ENTRY') {
		const r = await repetida(dados, codigoAtual);
		const msg = r ? mensagemRepetida(dados, r) : 'Já existe uma competência com essa empresa, mês e ano.';
		throw new ErroCompetencia('invalido', msg, { erros: [msg] });
	}
	throw erro;
}

async function incluir(req, corpo) {
	const dados = await validar(req, corpo);
	await barrarAntesDaEncerrada(dados);
	let codigo = 0;
	try {
		const [id] = await principal.query(`INSERT INTO contabil_competencia (FILIAL, EXERCICIO, COMPETENCIA, STATUS, DATA_CADASTRO)
			VALUES (:filial, :exercicio, :mes, 'A', :hoje)`, { replacements: { ...dados, hoje: hoje() }, type: QueryTypes.INSERT });
		codigo = Number(id) || 0;
	} catch (erro) {
		await tratarRepetida(erro, dados, 0);
	}
	return lerOuFalhar(req, codigo);
}

const descricaoMovimento = (mov) => [
	mov.lotes ? `${mov.lotes.toLocaleString('pt-BR')} lote(s) contábil(eis)` : '',
	mov.saldos ? `${mov.saldos.toLocaleString('pt-BR')} saldo(s) apurado(s)` : '',
].filter(Boolean).join(' e ');

/** Devolve { antes, depois } para o log. */
async function alterar(req, id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(req, codigo);
	if (antes.situacao === 'E') {
		throw new ErroCompetencia('encerrada', `A competência ${antes.competencia} está encerrada e não pode ser alterada. Estorne o encerramento antes.`);
	}
	const dados = await validar(req, corpo, { codigoAtual: codigo });
	const mudou = dados.filial !== antes.filial || dados.exercicio !== antes.exercicio || dados.mes !== antes.mes;
	if (mudou) {
		await barrarAntesDaEncerrada(dados);
		const mov = await movimento(antes);
		if (mov.lotes || mov.saldos) {
			throw new ErroCompetencia('em_uso', `A competência ${antes.competencia} já tem ${descricaoMovimento(mov)} e não pode mudar de mês, ano ou empresa: o movimento ficaria sem competência.`);
		}
	}
	try {
		await principal.query('UPDATE contabil_competencia SET FILIAL = :filial, EXERCICIO = :exercicio, COMPETENCIA = :mes WHERE CODIGO = :codigo',
			{ replacements: { ...dados, codigo } });
	} catch (erro) {
		await tratarRepetida(erro, dados, codigo);
	}
	return { antes, depois: await lerOuFalhar(req, codigo) };
}

const descrever = (r) => `${r.codigo} - ${r.competencia} - empresa ${r.filial}`;

/**
 * Exclui as competências informadas, tudo ou nada: se alguma não existir (ou for de empresa não liberada), estiver
 * encerrada ou tiver movimento, nenhuma é excluída. Devolve os registros excluídos (para o log).
 */
async function excluir(req, ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroCompetencia('invalido', 'Informe as competências a excluir.');

	const registros = (await Promise.all(codigos.map((c) => lerSimples(req, c)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroCompetencia('nao_encontrado', `Competência(s) não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const bloqueados = [];
	for (const r of registros) {
		const usos = [];
		if (r.situacao === 'E') usos.push('encerrada');
		const mov = await movimento(r);
		if (mov.lotes) usos.push(`${mov.lotes.toLocaleString('pt-BR')} lote(s) contábil(eis)`);
		if (mov.saldos) usos.push(`${mov.saldos.toLocaleString('pt-BR')} saldo(s) apurado(s)`);
		if (usos.length) bloqueados.push({ codigo: r.codigo, nome: `${r.competencia} - empresa ${r.filial}`, usos });
	}
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroCompetencia('em_uso', `Nenhuma competência foi excluída. Com movimento ou encerrada: ${lista}. Desmarque essas e exclua as demais.`, { bloqueados });
	}

	await principal.query('DELETE FROM contabil_competencia WHERE CODIGO IN (:codigos) AND STATUS = \'A\'', { replacements: { codigos } });
	return registros;
}

/** Última competência encerrada da empresa em aaaamm (0 sem nenhuma). */
async function ultimaEncerrada(filial, transaction) {
	const [l] = await consultar(`SELECT MAX(EXERCICIO * 100 + COMPETENCIA) ultima FROM contabil_competencia
		WHERE FILIAL = :filial AND STATUS = 'E' AND EXERCICIO > 1900 AND COMPETENCIA BETWEEN 1 AND 12`, { filial }, transaction);
	return Number(l && l.ultima) || 0;
}

/** Competência antes da última encerrada: os saldos encerrados não teriam o movimento dela. */
async function barrarAntesDaEncerrada({ filial, exercicio, mes }) {
	const ultima = await ultimaEncerrada(filial);
	if (exercicio * 100 + mes >= ultima) return;
	const msg = `A empresa ${filial} já está encerrada até ${mesAno(ultima % 100, Math.floor(ultima / 100))}: não dá para abrir uma competência antes dela. Estorne o encerramento primeiro.`;
	throw new ErroCompetencia('invalido', msg, { erros: [msg] });
}

/**
 * Meses reabertos com a competência: só ela no encerramento mensal; no anual, os meses do exercício encerrados juntos
 * (os seguintes ao último mês que teve um lote de encerramento próprio, de quando a empresa encerrava por mês).
 */
async function mesesDoEstorno(c, transaction) {
	const [e] = await consultar('SELECT TIPO_COMPETENCIA tipo FROM contabil_estrutura WHERE FILIAL IN (:filial, 0) ORDER BY (FILIAL = :filial) DESC, ID LIMIT 1', { filial: c.filial }, transaction);
	if (!e || e.tipo !== 'A') return { anual: false, meses: [c.mes] };
	const [l] = await consultar(`SELECT MAX(l.COMPETENCIA) mes FROM contabil_lote_mvto m JOIN contabil_lote l ON l.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.TIPO_LANCAMENTO = 'E' AND l.FILIAL = :filial AND l.EXERCICIO = :exercicio AND l.COMPETENCIA BETWEEN 1 AND 11`, { filial: c.filial, exercicio: c.exercicio }, transaction);
	const mensal = Number(l && l.mes) || 0;
	if (c.mes <= mensal) return { anual: false, meses: [c.mes] };
	const linhas = await consultar(`SELECT COMPETENCIA mes FROM contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :exercicio AND STATUS = 'E'
		AND COMPETENCIA > :mensal ORDER BY COMPETENCIA`, { filial: c.filial, exercicio: c.exercicio, mensal }, transaction);
	return { anual: true, meses: linhas.map((x) => Number(x.mes)) };
}

/**
 * Estorno do encerramento (desktop: popEstornarEncerramento1Click), tudo numa transação:
 *   1. exclui os lançamentos dos lotes de encerramento do período (lançamento tipo E) e os próprios lotes;
 *   2. reabre (STATUS A) os lançamentos, os lotes e os saldos do período da empresa;
 *   3. reabre a competência e limpa a data do encerramento.
 * Começa pela última encerrada (os saldos das seguintes partem desta) e, no encerramento anual, reabre o ano inteiro.
 * Devolve { antes, depois, lotes, lancamentos, meses } (lotes e lançamentos excluídos), para o log e a mensagem.
 */
async function estornar(req, id) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(req, codigo);
	if (antes.situacao !== 'E') {
		throw new ErroCompetencia('invalido', `A competência ${antes.competencia} não está encerrada: não há encerramento para estornar.`);
	}
	const resultado = await principal.transaction(async (transaction) => {
		await consultar('SELECT CODIGO FROM contabil_competencia WHERE FILIAL = :filial FOR UPDATE', { filial: antes.filial }, transaction);
		const { anual, meses } = await mesesDoEstorno(antes, transaction);
		if (!meses.includes(antes.mes)) throw new ErroCompetencia('encerrada', `A competência ${antes.competencia} foi reaberta por outra pessoa. Atualize a tela.`);
		const ultima = await ultimaEncerrada(antes.filial, transaction);
		if (ultima > antes.exercicio * 100 + Math.max(...meses)) {
			throw new ErroCompetencia('encerrada', `Estorne antes a última competência encerrada da empresa (${mesAno(ultima % 100, Math.floor(ultima / 100))}): os saldos dela partem desta.`);
		}
		const p = { filial: antes.filial, exercicio: antes.exercicio, meses };
		// Lotes de encerramento: todos os do período (o desktop lia só o primeiro até o commit 38666a228); no anual, também
		// o que o desktop gravava com mês e ano zerados
		const zerado = anual ? ' OR (l.EXERCICIO = 0 AND YEAR(l.DATA_LANCAMENTO) = :exercicio)' : '';
		const lotes = (await consultar(`SELECT DISTINCT m.LIG_ID_LOTE lote FROM contabil_lote_mvto m JOIN contabil_lote l ON l.ID_LOTE = m.LIG_ID_LOTE
			WHERE m.TIPO_LANCAMENTO = 'E' AND m.LIG_ID_LOTE > 0 AND l.FILIAL = :filial AND ((m.EXERCICIO = :exercicio AND m.COMPETENCIA IN (:meses))${zerado})
			ORDER BY 1`, p, transaction)).map((l) => Number(l.lote));
		const executar = (sql) => principal.query(sql, { replacements: { ...p, lotes: lotes.length ? lotes : [0] }, transaction });
		let lancamentos = 0;
		if (lotes.length) {
			const [{ qtd }] = await consultar('SELECT COUNT(*) qtd FROM contabil_lote_mvto WHERE LIG_ID_LOTE IN (:lotes)', { lotes }, transaction);
			lancamentos = Number(qtd) || 0;
			await executar('DELETE FROM contabil_lote_mvto WHERE LIG_ID_LOTE IN (:lotes)');
		}
		await executar(`UPDATE contabil_lote_mvto m JOIN contabil_lote b ON b.ID_LOTE = m.LIG_ID_LOTE SET m.STATUS = 'A'
			WHERE b.FILIAL = :filial AND b.EXERCICIO = :exercicio AND b.COMPETENCIA IN (:meses)`);
		if (lotes.length) await executar('DELETE FROM contabil_lote WHERE ID_LOTE IN (:lotes)');
		await executar("UPDATE contabil_saldos SET STATUS = 'A' WHERE FILIAL = :filial AND EXERCICIO = :exercicio AND COMPETENCIA IN (:meses)");
		await executar("UPDATE contabil_lote SET STATUS = 'A' WHERE FILIAL = :filial AND EXERCICIO = :exercicio AND COMPETENCIA IN (:meses)");
		await executar(`UPDATE contabil_competencia SET STATUS = 'A', DATA_ENCERRAMENTO = DEFAULT(DATA_ENCERRAMENTO)
			WHERE FILIAL = :filial AND EXERCICIO = :exercicio AND COMPETENCIA IN (:meses)`);
		return { lotes, lancamentos, meses: meses.map((m) => mesAno(m, antes.exercicio)) };
	});
	return { antes, depois: await lerOuFalhar(req, codigo), ...resultado };
}

module.exports = {
	ANO_MINIMO, ANO_MAXIMO, ErroCompetencia, lerDados, validar, repetida, condicaoTexto, ordenacao,
	codigoReal, lerOuFalhar, ultimaEncerrada, ler, lerSimples, movimento, listar, incluir, alterar, excluir, estornar, descrever, mesAno,
};
