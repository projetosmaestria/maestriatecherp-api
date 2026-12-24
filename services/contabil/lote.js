const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const envios = require('./cordilheira/envios');
const filtros = require('../../controllers/contabil/lote_filtros');

/*
 * Contábil > Lote de lançamentos (SAX desktop: CONTABIL/forms_consulta/u_consultaLoteContabil.pas,
 * forms_cadastro/u_cadastroLoteContabil.pas e data_module/u_dm_loteContabil.pas, com as correções do commit c490c7f8c
 * do desktop): regras do cadastro, sem HTTP.
 *
 * Tabelas (banco principal):
 *   contabil_lote       o lote: empresa (FILIAL), competência (EXERCICIO/COMPETENCIA e LIG_ID_COMPETENCIA), data do
 *                       lançamento, histórico, situação (A aberto, E encerrado pela apuração), origem (MODULO: M manual,
 *                       P pagar, R receber, I arquivo retorno da imobiliária), título e baixa da integração e o total;
 *   contabil_lote_mvto  os lançamentos: conta a débito e a crédito (código do plano financeiro, que é o reduzido do
 *                       plano contábil), valor, histórico padrão (contabil_historico) e complemento, e, nos lotes da
 *                       integração, o título (CHAVE_MVTO), a baixa (COD_BAIXA), o tipo e o documento do título;
 *   contabil_mvto_baixa baixas parciais da integração do receber (excluídas com o lote).
 *
 * Regras:
 *   - empresa (liberada ao usuário), competência aberta da empresa, data, histórico e ao menos um lançamento;
 *   - cada lançamento novo ou alterado: conta a débito e a crédito diferentes, do plano financeiro e não totalizadoras,
 *     valor maior que zero; todas as contas do lote precisam existir no plano financeiro (como o desktop ao gravar);
 *   - total de conferência opcional: se informado, precisa bater com a soma dos lançamentos;
 *   - lote encerrado (ou com lançamento encerrado) ou de competência encerrada não é alterado, excluído nem recalculado;
 *   - lote da integração (pagar, receber, arquivo retorno) pode ser alterado: cada lançamento mantém o título, a baixa,
 *     o tipo, o serviço, a ordem e o documento que tinha (a tela não manda esses campos; vêm do banco), e a empresa
 *     não muda; o controller exige a permissão própria (164.06);
 *   - lançamento que não mudou fica como está (inclusive o número do lote de exportação); o que mudou volta a ficar
 *     pendente de exportação.
 * As regras quebradas viram ErroLote com o tipo do problema.
 */

const { MESES, SITUACOES, ORIGENS, SQL, dataSql } = filtros;
const MAX_LANCAMENTOS = 2000;
const VALOR_MAXIMO = 99999999.99;
const MAX_HISTORICO = 255;
const MAX_COMPLEMENTO = 2000;
const TIPOS_LANCAMENTO = { D: 'Manual', F: 'Faturamento', R: 'Receber', P: 'Pagar', E: 'Encerramento', A: 'Administração', L: 'Locação' };

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'encerrado'. */
class ErroLote extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const mesAno = (mes, ano) => `${String(mes).padStart(2, '0')}/${ano}`;
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const dinheiro = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const texto = (v) => String(v ?? '').trim();
const ehIntegracao = (modulo) => ['P', 'R', 'I'].includes(modulo);

/** Valor em reais: número ou texto "1.234,56" / "1234.56"; NaN se não for número. */
function lerValor(v) {
	if (typeof v === 'number') return v;
	const t = texto(v);
	if (!t) return NaN;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}

/** Data AAAA-MM-DD válida entre 1901 e 2099; null se não for. */
function lerData(v) {
	const t = texto(v).slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
	const d = new Date(`${t}T12:00:00Z`);
	if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) return null;
	const ano = Number(t.slice(0, 4));
	return ano > 1900 && ano < 2100 ? t : null;
}

// Conta: código contábil e nome pelo plano contábil (o desktop mostra assim) ou, sem ele, pelo plano financeiro
const contaSql = (pc, pf) => `COALESCE(NULLIF(TRIM(${pc}.COD_CONTABIL), ''), NULLIF(TRIM(${pf}.COD_CONTABIL), ''))`;
const nomeSql = (pc, pf) => `COALESCE(NULLIF(TRIM(${pc}.NOME), ''), NULLIF(TRIM(${pf}.NOME), ''))`;
const juntarConta = (pc, pf, expr) => `LEFT JOIN plano_contabil ${pc} ON ${pc}.CODIGO = ${expr} AND ${expr} > 0
	LEFT JOIN plano_financeiro ${pf} ON ${pf}.CODIGO = ${expr} AND ${expr} > 0`;

const SELECT_BASE = () => `lo.ID_LOTE codigo, lo.FILIAL filial, ${SQL.EMPRESA} empresa_nome, lo.EXERCICIO exercicio, lo.COMPETENCIA mes,
	lo.LIG_ID_COMPETENCIA competencia_codigo, ${dataSql('lo.DATA_LANCAMENTO')} data_lancamento, ${dataSql('lo.DATA_CADASTRO')} data_cadastro,
	${dataSql('lo.DATA_ALTERACAO')} data_alteracao, ${dataSql('lo.DATA_RECALCULO')} data_recalculo, lo.STATUS situacao, lo.HISTORICO historico,
	lo.MODULO modulo, lo.LIG_ID_CHAVE titulo, lo.LIG_ID_CODBAIXA cod_baixa, lo.BAIXA_MULTIPLA baixa_multipla, lo.TOTAL_LOTE total_informado,
	${SQL.TOTAL} total, ${SQL.COMPETENCIA_ENCERRADA} competencia_encerrada,
	(SELECT COUNT(*) FROM contabil_lote_mvto m WHERE m.LIG_ID_LOTE = lo.ID_LOTE AND m.STATUS = 'E') lancamentos_encerrados,
	${SQL.LANCAMENTOS} qtd_lancamentos, lo.CONTA_DEBITO conta_debito, lo.CONTA_CREDITO conta_credito`;
const FROM = () => 'contabil_lote lo LEFT JOIN empresas e ON e.FILIAL = lo.FILIAL';

const ORDENACOES = {
	codigo: ['lo.ID_LOTE'],
	periodo: ['lo.EXERCICIO', 'lo.COMPETENCIA'],
	data_lancamento: ['lo.DATA_LANCAMENTO'],
	empresa: ['lo.FILIAL'],
	total: ['total'],
	situacao: ['lo.STATUS'],
	origem: ['lo.MODULO'],
	titulo: ['lo.LIG_ID_CHAVE'],
	data_cadastro: ['lo.DATA_CADASTRO'],
};

const conta = (codigo, contabil, nome) => (Number(codigo) > 0
	? { codigo: Number(codigo), cod_contabil: contabil ? String(contabil).trim() : '', nome: nome ? String(nome).trim() : '' }
	: null);

/** Motivo de o lote não poder ser alterado, excluído nem recalculado; null se pode. */
function motivoBloqueio(r) {
	if (r.situacao === 'E' || r.lancamentos_encerrados > 0) return `O lote ${r.numero} está encerrado.`;
	if (r.competencia_encerrada) return `A competência ${r.competencia} da empresa ${r.filial} está encerrada. Estorne o encerramento da competência antes.`;
	return null;
}

function formatar(l) {
	const mes = Number(l.mes) || 0;
	const origem = ehIntegracao(l.modulo) ? l.modulo : 'M';
	const r = {
		codigo: helper.verificarCodificarPk(l.codigo),
		numero: Number(l.codigo) || 0,
		filial: Number(l.filial) || 0,
		empresa_nome: l.empresa_nome ? String(l.empresa_nome).trim() : null,
		exercicio: Number(l.exercicio) || 0,
		mes,
		mes_nome: MESES[mes - 1] || '',
		competencia: mesAno(mes, l.exercicio),
		competencia_codigo: Number(l.competencia_codigo) || 0,
		competencia_encerrada: l.competencia_encerrada === 'S',
		data_lancamento: l.data_lancamento || null,
		data_cadastro: l.data_cadastro || null,
		data_alteracao: l.data_alteracao || null,
		data_recalculo: l.data_recalculo || null,
		situacao: l.situacao === 'E' ? 'E' : 'A',
		situacao_nome: SITUACOES[l.situacao === 'E' ? 'E' : 'A'],
		lancamentos_encerrados: Number(l.lancamentos_encerrados) || 0,
		historico: texto(l.historico),
		modulo: l.modulo || 'M',
		origem,
		origem_nome: ORIGENS[origem],
		integracao: origem !== 'M',
		titulo: Number(l.titulo) || 0,
		cod_baixa: Number(l.cod_baixa) || 0,
		baixa_multipla: l.baixa_multipla === 'S' ? 'S' : 'N',
		total: centavos(l.total) / 100,
		total_informado: centavos(l.total_informado) / 100,
		qtd_lancamentos: Number(l.qtd_lancamentos) || 0,
		conta_debito: conta(l.conta_debito),
		conta_credito: conta(l.conta_credito),
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
	r.bloqueio = motivoBloqueio(r);
	return r;
}

/** Código contábil e nome das contas (pelo plano contábil, ou pelo financeiro sem ele): Map código → { cod_contabil, nome }. */
async function nomesDasContas(codigos, transaction) {
	const nomes = new Map();
	if (!codigos.length) return nomes;
	const [contabil, financeiro] = await Promise.all([
		consultar('SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, TRIM(NOME) nome FROM plano_contabil WHERE CODIGO IN (:codigos)', { codigos }, transaction),
		consultar('SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, TRIM(NOME) nome FROM plano_financeiro WHERE CODIGO IN (:codigos)', { codigos }, transaction),
	]);
	for (const c of [...financeiro, ...contabil]) {
		const anterior = nomes.get(Number(c.codigo)) || {};
		nomes.set(Number(c.codigo), { cod_contabil: c.cod_contabil || anterior.cod_contabil || '', nome: c.nome || anterior.nome || '' });
	}
	return nomes;
}

/**
 * Contas do lote para a grid: as do cabeçalho; sem elas (0 = diversos, e lotes antigos gravados sem as contas), as do
 * único lançamento. Preenche o código contábil e o nome.
 */
async function completarContas(lista, transaction) {
	const semConta = lista.filter((r) => !r.conta_debito && !r.conta_credito && r.qtd_lancamentos === 1).map((r) => r.numero);
	if (semConta.length) {
		const unicos = await consultar(`SELECT LIG_ID_LOTE lote, MAX(LIG_ID_DEBITO) debito, MAX(LIG_ID_CREDITO) credito FROM contabil_lote_mvto
			WHERE LIG_ID_LOTE IN (:lotes) GROUP BY LIG_ID_LOTE`, { lotes: semConta }, transaction);
		const porLote = new Map(unicos.map((u) => [Number(u.lote), u]));
		for (const r of lista) {
			const u = porLote.get(r.numero);
			if (u) {
				r.conta_debito = conta(u.debito);
				r.conta_credito = conta(u.credito);
			}
		}
	}
	const codigos = [...new Set(lista.flatMap((r) => [r.conta_debito && r.conta_debito.codigo, r.conta_credito && r.conta_credito.codigo]).filter((c) => c > 0))];
	const nomes = await nomesDasContas(codigos, transaction);
	for (const r of lista) {
		for (const campo of ['conta_debito', 'conta_credito']) {
			if (r[campo] && nomes.has(r[campo].codigo)) Object.assign(r[campo], nomes.get(r[campo].codigo));
		}
	}
	return lista;
}

/** Lançamentos do lote, na ordem de gravação (com o título do financeiro nos lotes da integração). */
async function lancamentos(codigo, { limite = MAX_LANCAMENTOS, transaction } = {}) {
	return (await lancamentosDosLotes([codigo], { limite, transaction })).get(Number(codigo)) || [];
}

/** Lançamentos de vários lotes (Map lote → lista), na ordem de gravação; `limite` vale por consulta. */
async function lancamentosDosLotes(codigos, { limite = MAX_LANCAMENTOS, transaction } = {}) {
	const porLote = new Map();
	if (!codigos.length) return porLote;
	const linhas = await consultar(`SELECT m.LIG_ID_LOTE lote, m.ID_MVTO id, m.LIG_ID_DEBITO conta_debito, m.LIG_ID_CREDITO conta_credito, m.VALOR valor,
		m.HISTORICO complemento, m.LIG_ID_HISTORICO historico_codigo, TRIM(h.DESCRICAO) historico_nome, TRIM(h.COD_RELACIONAL) historico_relacional,
		m.TIPO_LANCAMENTO tipo, m.CHAVE_MVTO titulo, m.COD_BAIXA cod_baixa, TRIM(m.DOCUMENTO) documento, m.STATUS situacao,
		m.LOTE_EXPORTACAO lote_exportacao, m.LIG_ID_SERVICO servico, m.LIG_ID_ORDEM ordem, m.EXERCICIO exercicio, m.COMPETENCIA mes,
		${contaSql('pcd', 'pfd')} debito_contabil, ${nomeSql('pcd', 'pfd')} debito_nome, IF(pfd.CODIGO IS NULL, 'N', 'S') debito_no_plano,
		${contaSql('pcc', 'pfc')} credito_contabil, ${nomeSql('pcc', 'pfc')} credito_nome, IF(pfc.CODIGO IS NULL, 'N', 'S') credito_no_plano
		FROM contabil_lote_mvto m
		LEFT JOIN contabil_historico h ON h.ID_HISTORICO = m.LIG_ID_HISTORICO AND m.LIG_ID_HISTORICO > 0
		${juntarConta('pcd', 'pfd', 'm.LIG_ID_DEBITO')}
		${juntarConta('pcc', 'pfc', 'm.LIG_ID_CREDITO')}
		WHERE m.LIG_ID_LOTE IN (:codigos) ORDER BY m.LIG_ID_LOTE, m.ID_MVTO LIMIT ${Math.max(parseInt(limite, 10) || 1, 1)}`, { codigos }, transaction);
	const lista = linhas.map((m) => ({
		lote: Number(m.lote),
		id: Number(m.id),
		conta_debito: conta(m.conta_debito, m.debito_contabil, m.debito_nome) || { codigo: 0, cod_contabil: '', nome: '' },
		conta_credito: conta(m.conta_credito, m.credito_contabil, m.credito_nome) || { codigo: 0, cod_contabil: '', nome: '' },
		debito_no_plano: m.debito_no_plano === 'S',
		credito_no_plano: m.credito_no_plano === 'S',
		valor: centavos(m.valor) / 100,
		complemento: String(m.complemento ?? ''),
		historico_codigo: Number(m.historico_codigo) || 0,
		historico_nome: m.historico_nome || '',
		historico_relacional: m.historico_relacional && m.historico_relacional !== '0' ? m.historico_relacional : '',
		tipo: m.tipo || 'D',
		tipo_nome: TIPOS_LANCAMENTO[m.tipo] || TIPOS_LANCAMENTO.D,
		titulo: Number(m.titulo) || 0,
		cod_baixa: Number(m.cod_baixa) || 0,
		documento: m.documento || '',
		situacao: m.situacao === 'E' ? 'E' : 'A',
		lote_exportacao: Number(m.lote_exportacao) || 0,
		servico: Number(m.servico) || 0,
		ordem: Number(m.ordem) || 0,
		exercicio: Number(m.exercicio) || 0,
		mes: Number(m.mes) || 0,
	}));
	await completarTitulos(lista, transaction);
	for (const m of lista) {
		if (!porLote.has(m.lote)) porLote.set(m.lote, []);
		porLote.get(m.lote).push(m);
	}
	return porLote;
}

/** Documento, parcela, vencimento e pessoa do título do pagar/receber de cada lançamento da integração. */
async function completarTitulos(lista, transaction) {
	const porTipo = { R: new Set(), P: new Set() };
	lista.forEach((m) => { if (m.titulo > 0 && porTipo[m.tipo]) porTipo[m.tipo].add(m.titulo); });
	if (!porTipo.R.size && !porTipo.P.size) return;
	const fin = bancoEmpresa.banco('financeiro');
	const pub = bancoEmpresa.banco('publico');
	const titulos = { R: new Map(), P: new Map() };
	try {
		if (porTipo.R.size) {
			const linhas = await consultar(`SELECT r.CODIGO codigo, TRIM(r.DOCUMENTO) documento, r.PARCELA parcela, ${dataSql('r.VENCIMENTO')} vencimento,
				r.VALOR valor, TRIM(c.NOME) pessoa FROM ${fin}.ct_receb r LEFT JOIN ${pub}.cad_clie c ON c.CODIGO = r.CLIENTE
				WHERE r.CODIGO IN (:codigos)`, { codigos: [...porTipo.R] }, transaction);
			linhas.forEach((t) => titulos.R.set(Number(t.codigo), t));
		}
		if (porTipo.P.size) {
			const linhas = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DOCUMENTO) documento, p.PARCELA parcela, ${dataSql('p.VENCIMENTO')} vencimento,
				p.VALOR valor, COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) pessoa FROM ${fin}.ct_pagar p
				LEFT JOIN ${pub}.cad_forn f ON f.CODIGO = p.FORNECEDOR WHERE p.CODIGO IN (:codigos)`, { codigos: [...porTipo.P] }, transaction);
			linhas.forEach((t) => titulos.P.set(Number(t.codigo), t));
		}
	} catch (erro) {
		// Sem o financeiro (base incompleta), o lote aparece sem os dados do título
		console.error('Lote contábil: erro ao ler os títulos do financeiro:', erro.message);
		return;
	}
	for (const m of lista) {
		const t = titulos[m.tipo] && titulos[m.tipo].get(m.titulo);
		m.titulo_info = t
			? { documento: t.documento || '', parcela: t.parcela ?? '', vencimento: t.vencimento || null, valor: centavos(t.valor) / 100, pessoa: t.pessoa || '' }
			: (m.titulo > 0 && TIPOS_LANCAMENTO[m.tipo] && ['R', 'P'].includes(m.tipo) ? { excluido: true } : null);
	}
}

/** Lote visível ao usuário (empresa liberada), sem os lançamentos; null se não existir ou não for liberado. */
async function lerSimples(req, codigo, transaction) {
	const cond = await filiais.condicao(req, 'lo.FILIAL');
	const [linha] = await consultar(`SELECT ${SELECT_BASE()}, ${SQL.EXPORTADOS} qtd_exportados
		FROM ${FROM()} WHERE lo.ID_LOTE = :codigo ${cond}`, { codigo }, transaction);
	if (!linha) return null;
	const [registro] = await completarContas([{ ...formatar(linha), qtd_exportados: Number(linha.qtd_exportados) || 0 }], transaction);
	return registro;
}

async function lerOuFalhar(req, codigo, transaction) {
	const registro = await lerSimples(req, codigo, transaction);
	if (!registro) throw new ErroLote('nao_encontrado', `Lote ${codigo} não encontrado.`);
	return registro;
}

/** GET /contabil_lote/:id — o lote com os lançamentos. */
async function ler(req, codigo, { limite = MAX_LANCAMENTOS } = {}) {
	const registro = await lerOuFalhar(req, codigo);
	return { ...registro, lancamentos: await lancamentos(codigo, { limite }) };
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'lo.ID_LOTE DESC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/**
 * Condição da busca rápida: número (lote, título do lote ou de algum lançamento), data dd/mm/aaaa (lançamento),
 * mm/aaaa (competência) ou texto (histórico do lote, complemento ou documento de algum lançamento).
 */
function condicaoTexto(valor) {
	const t = texto(valor);
	if (!t) return null;
	let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
	if (m) {
		const data = lerData(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
		if (data) return { sql: 'lo.DATA_LANCAMENTO = :busca_data', repl: { busca_data: data } };
	}
	m = t.match(/^(\d{1,2})\s*[/-]\s*(\d{4})$/);
	if (m) return { sql: 'lo.COMPETENCIA = :busca_mes AND lo.EXERCICIO = :busca_ano', repl: { busca_mes: Number(m[1]), busca_ano: Number(m[2]) } };
	if (/^\d{1,10}$/.test(t)) {
		return {
			sql: '(lo.ID_LOTE = :busca_num OR lo.LIG_ID_CHAVE = :busca_num OR EXISTS (SELECT 1 FROM contabil_lote_mvto m WHERE m.LIG_ID_LOTE = lo.ID_LOTE AND m.CHAVE_MVTO = :busca_num))',
			repl: { busca_num: Number(t) },
		};
	}
	const like = `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	return {
		sql: `(lo.HISTORICO LIKE :busca_texto OR EXISTS (SELECT 1 FROM contabil_lote_mvto m WHERE m.LIG_ID_LOTE = lo.ID_LOTE
			AND (m.HISTORICO LIKE :busca_texto OR m.DOCUMENTO LIKE :busca_texto)))`,
		repl: { busca_texto: like },
	};
}

/** Condição (WHERE) e valores da listagem; usada também pela exportação e pelo relatório de conferência. */
async function condicaoListagem(req, q, { permitido }) {
	const where = ['lo.ID_LOTE > 0'];
	let repl = {};
	const filial = inteiro(q.filial);
	if (filial >= 0) {
		where.push('lo.FILIAL = :filial');
		repl.filial = filial;
	}
	if (SITUACOES[q.situacao]) {
		where.push('lo.STATUS = :situacao');
		repl.situacao = q.situacao;
	}
	if (ORIGENS[q.origem]) {
		where.push(q.origem === 'M' ? "lo.MODULO NOT IN ('P', 'R', 'I')" : 'lo.MODULO = :origem');
		repl.origem = q.origem;
	}
	const dataInicial = lerData(q.data_inicial);
	const dataFinal = lerData(q.data_final);
	if (dataInicial) {
		where.push('lo.DATA_LANCAMENTO >= :data_inicial');
		repl.data_inicial = dataInicial;
	}
	if (dataFinal) {
		where.push('lo.DATA_LANCAMENTO <= :data_final');
		repl.data_final = dataFinal;
	}
	const ids = String(q.ids || '').split(',').map(codigoReal).filter((c) => c > 0).slice(0, 1000);
	if (ids.length) {
		where.push('lo.ID_LOTE IN (:ids)');
		repl.ids = ids;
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
			if (erro instanceof ErroFiltro) throw new ErroLote('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { condicao: where.join(' AND ') + (await filiais.condicao(req, 'lo.FILIAL')), repl };
}

/** Listagem: busca, empresa, situação, origem, período, filtro avançado, colunas escolhidas, ordem e página. */
async function listar(req, q, { permitido }) {
	const { condicao, repl } = await condicaoListagem(req, q, { permitido });
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM contabil_lote lo WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: await completarContas(linhas.map(formatar)) };
}

/** Competência da empresa pelo código; null se não for dela. */
async function competenciaDa(filial, codigo, transaction) {
	const [c] = await consultar(`SELECT CODIGO codigo, EXERCICIO exercicio, COMPETENCIA mes, STATUS situacao FROM contabil_competencia
		WHERE CODIGO = :codigo AND FILIAL = :filial`, { codigo, filial }, transaction);
	return c ? { codigo: Number(c.codigo), exercicio: Number(c.exercicio), mes: Number(c.mes), situacao: c.situacao === 'E' ? 'E' : 'A' } : null;
}

/** Competência encerrada da empresa no mês e ano (o lote da integração pode não ter o código da competência). */
async function competenciaEncerrada(filial, exercicio, mes, transaction) {
	const [c] = await consultar(`SELECT 1 x FROM contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :exercicio
		AND COMPETENCIA = :mes AND STATUS = 'E' LIMIT 1`, { filial, exercicio, mes }, transaction);
	return !!c;
}

/** GET /contabil_lote/competencias?filial= — competências da empresa para o cadastro (as abertas primeiro). */
async function competencias(req, filialPedida) {
	const filial = inteiro(filialPedida);
	if (!(filial > 0) || !(await filiais.liberada(req, filial))) return [];
	const linhas = await consultar(`SELECT CODIGO codigo, EXERCICIO exercicio, COMPETENCIA mes, STATUS situacao FROM contabil_competencia
		WHERE FILIAL = :filial AND EXERCICIO > 1900 AND COMPETENCIA BETWEEN 1 AND 12 ORDER BY EXERCICIO DESC, COMPETENCIA DESC`, { filial });
	const lista = linhas.map((c) => ({
		codigo: Number(c.codigo), exercicio: Number(c.exercicio), mes: Number(c.mes), competencia: mesAno(c.mes, c.exercicio),
		mes_nome: MESES[Number(c.mes) - 1] || '', situacao: c.situacao === 'E' ? 'E' : 'A',
	}));
	// Sugestão para o lote novo, como o desktop ("Trazer sempre a primeira competencia em Aberto, depois da ultima
	// encerrada", u_cadastroLoteContabil.pas com UltimaCompetencia): a competência em que a contabilidade está trabalhando,
	// não a do mês de hoje (a tela avisa quando a data do lançamento fica fora dela)
	const ultimaEncerrada = lista.find((c) => c.situacao === 'E');
	const abertas = lista.filter((c) => c.situacao === 'A');
	const depois = ultimaEncerrada ? abertas.filter((c) => c.exercicio * 12 + c.mes > ultimaEncerrada.exercicio * 12 + ultimaEncerrada.mes) : abertas;
	const sugerida = (depois.length ? depois[depois.length - 1] : abertas[0]) || null;
	return { data: lista, sugerida: sugerida ? sugerida.codigo : 0 };
}

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const c = corpo || {};
	const problemas = [];
	const filial = inteiro(c.filial);
	const competencia = inteiro(c.competencia);
	const dataLancamento = lerData(c.data_lancamento);
	const historico = texto(c.historico).replace(/\s+/g, ' ');
	if (!(filial > 0)) problemas.push('Informe a empresa.');
	if (!(competencia > 0)) problemas.push('Escolha a competência.');
	if (!dataLancamento) problemas.push('Informe a data do lançamento.');
	if (!historico) problemas.push('Informe o histórico do lote.');
	else if (historico.length > MAX_HISTORICO) problemas.push(`O histórico do lote aceita até ${MAX_HISTORICO} caracteres (informado: ${historico.length}).`);

	let totalConferencia = 0;
	if (texto(c.total_conferencia) !== '') {
		totalConferencia = lerValor(c.total_conferencia);
		if (!Number.isFinite(totalConferencia) || totalConferencia < 0) {
			problemas.push('O total de conferência precisa ser um valor.');
			totalConferencia = 0;
		}
	}

	const entrada = Array.isArray(c.lancamentos) ? c.lancamentos : [];
	if (!entrada.length) problemas.push('Inclua ao menos um lançamento no lote.');
	if (entrada.length > MAX_LANCAMENTOS) problemas.push(`O lote aceita até ${MAX_LANCAMENTOS.toLocaleString('pt-BR')} lançamentos.`);
	const linhas = entrada.slice(0, MAX_LANCAMENTOS).map((l, i) => {
		const x = l || {};
		const valor = lerValor(x.valor);
		return {
			posicao: i + 1,
			id: inteiro(x.id) > 0 ? inteiro(x.id) : 0,
			conta_debito: inteiro(x.conta_debito) > 0 ? inteiro(x.conta_debito) : 0,
			conta_credito: inteiro(x.conta_credito) > 0 ? inteiro(x.conta_credito) : 0,
			valor: Number.isFinite(valor) ? centavos(valor) / 100 : NaN,
			historico_codigo: inteiro(x.historico_codigo) > 0 ? inteiro(x.historico_codigo) : 0,
			complemento: texto(x.complemento),
		};
	});
	return { dados: { filial, competencia, data_lancamento: dataLancamento, historico, total_conferencia: centavos(totalConferencia) / 100, lancamentos: linhas }, problemas };
}

const descreverLinha = (l) => `lançamento ${l.posicao}`;

/** Contas do plano financeiro (código → { tipo, nome }) usadas nos lançamentos. */
async function contasDoPlano(codigos, transaction) {
	if (!codigos.length) return new Map();
	const linhas = await consultar('SELECT CODIGO codigo, TIPO tipo, TRIM(NOME) nome FROM plano_financeiro WHERE CODIGO IN (:codigos)', { codigos }, transaction);
	return new Map(linhas.map((l) => [Number(l.codigo), { tipo: l.tipo, nome: l.nome }]));
}

/**
 * Valida tudo e devolve os dados para gravar, ou lança ErroLote('invalido') com a lista completa.
 * `atual` é o lote gravado (alteração), com os lançamentos: os que a tela devolve com o `id` mantêm os dados da
 * integração e só são conferidos de novo se mudaram.
 */
async function validar(req, corpo, { atual = null, transaction } = {}) {
	const { dados, problemas } = lerDados(corpo);
	if (dados.filial > 0) {
		const [empresa] = await consultar('SELECT FILIAL FROM empresas WHERE FILIAL = :filial', { filial: dados.filial }, transaction);
		if (!empresa) problemas.push(`A empresa ${dados.filial} não existe.`);
		else if (!(await filiais.liberada(req, dados.filial))) problemas.push(`A empresa ${dados.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
		else if (atual && atual.integracao && atual.filial > 0 && dados.filial !== atual.filial) {
			problemas.push(`O lote ${atual.numero} foi gerado pela integração na empresa ${atual.filial}: a empresa não pode mudar.`);
		}
	}
	let competencia = null;
	if (dados.filial > 0 && dados.competencia > 0) {
		competencia = await competenciaDa(dados.filial, dados.competencia, transaction);
		if (!competencia) problemas.push('A competência escolhida não é da empresa do lote. Escolha de novo.');
		else if (competencia.situacao === 'E') problemas.push(`A competência ${mesAno(competencia.mes, competencia.exercicio)} está encerrada: escolha uma competência aberta.`);
	}

	// Lançamentos: os do lote atual pelo id (dados da integração vêm daqui, não da tela)
	const anteriores = new Map((atual ? atual.lancamentos : []).map((m) => [m.id, m]));
	const usados = new Set();
	const contas = await contasDoPlano([...new Set(dados.lancamentos.flatMap((l) => [l.conta_debito, l.conta_credito]).filter((c) => c > 0))], transaction);
	const historicos = new Set();
	const codigosHistorico = [...new Set(dados.lancamentos.map((l) => l.historico_codigo).filter((c) => c > 0))];
	if (codigosHistorico.length) {
		(await consultar('SELECT ID_HISTORICO codigo, TRIM(DESCRICAO) descricao FROM contabil_historico WHERE ID_HISTORICO IN (:codigos)', { codigos: codigosHistorico }, transaction))
			.forEach((h) => historicos.add(Number(h.codigo)));
	}
	for (const l of dados.lancamentos) {
		const anterior = l.id ? anteriores.get(l.id) : null;
		if (l.id && (!anterior || usados.has(l.id))) {
			problemas.push(`O ${descreverLinha(l)} não pertence a este lote (recarregue a tela).`);
			continue;
		}
		if (anterior) usados.add(l.id);
		l.anterior = anterior || null;
		l.mudou = !anterior || anterior.conta_debito.codigo !== l.conta_debito || anterior.conta_credito.codigo !== l.conta_credito
			|| centavos(anterior.valor) !== centavos(l.valor) || anterior.historico_codigo !== l.historico_codigo
			|| texto(anterior.complemento) !== l.complemento;
		const pendencias = [];
		if (!(l.conta_debito > 0)) pendencias.push('conta a débito');
		if (!(l.conta_credito > 0)) pendencias.push('conta a crédito');
		if (pendencias.length) problemas.push(`Informe a ${pendencias.join(' e a ')} no ${descreverLinha(l)}.`);
		if (l.mudou) {
			if (!Number.isFinite(l.valor) || l.valor <= 0) problemas.push(`O valor do ${descreverLinha(l)} precisa ser maior que zero.`);
			else if (l.valor > VALOR_MAXIMO) problemas.push(`O valor do ${descreverLinha(l)} passa do limite de ${dinheiro(VALOR_MAXIMO)}.`);
			if (l.conta_debito > 0 && l.conta_debito === l.conta_credito) problemas.push(`O ${descreverLinha(l)} tem a mesma conta a débito e a crédito.`);
			for (const [campo, nome] of [['conta_debito', 'débito'], ['conta_credito', 'crédito']]) {
				const c = contas.get(l[campo]);
				if (l[campo] > 0 && c && c.tipo === 'T') problemas.push(`A conta ${l[campo]} (${c.nome}) do ${descreverLinha(l)} é totalizadora: escolha uma conta analítica para o ${nome}.`);
			}
			if (l.historico_codigo > 0 && !historicos.has(l.historico_codigo)) problemas.push(`O histórico padrão ${l.historico_codigo} do ${descreverLinha(l)} não existe.`);
			if (l.complemento.length > MAX_COMPLEMENTO) problemas.push(`O complemento do ${descreverLinha(l)} aceita até ${MAX_COMPLEMENTO} caracteres.`);
		} else if (!Number.isFinite(l.valor)) {
			problemas.push(`O valor do ${descreverLinha(l)} precisa ser um número.`);
		}
		// Como o desktop ao gravar: todas as contas do lote precisam existir no plano financeiro
		for (const [campo, nome] of [['conta_debito', 'a débito'], ['conta_credito', 'a crédito']]) {
			if (l[campo] > 0 && !contas.has(l[campo])) problemas.push(`A conta ${nome} ${l[campo]} do ${descreverLinha(l)} não existe no plano financeiro.`);
		}
	}

	const total = centavos(dados.lancamentos.reduce((s, l) => s + (Number.isFinite(l.valor) ? l.valor : 0), 0)) / 100;
	if (total > VALOR_MAXIMO) problemas.push(`O total do lote passa do limite de ${dinheiro(VALOR_MAXIMO)}.`);
	if (dados.total_conferencia > 0 && centavos(dados.total_conferencia) !== centavos(total)) {
		problemas.push(`A soma dos lançamentos (${dinheiro(total)}) não confere com o total de conferência informado (${dinheiro(dados.total_conferencia)}).`);
	}

	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return { ...dados, competencia, total };
}

/** Lançamentos (texto) para o log de alterações. */
function lancamentosParaLog(lista) {
	// Conta pelo código contábil, como a tela mostra (o código interno quando a conta não tem); o "." que o desktop grava
	// no lugar do complemento vazio não aparece
	const conta = (c) => (c && typeof c === 'object' ? c.cod_contabil || c.codigo : c);
	return lista.map((l) => {
		const hist = l.historico_codigo ? `hist. ${l.historico_codigo} ` : '';
		const complemento = texto(l.complemento) === '.' ? '' : texto(l.complemento);
		const descricao = `${hist}${complemento}`.trim();
		return `D ${conta(l.conta_debito)} / C ${conta(l.conta_credito)}: ${dinheiro(l.valor)}${descricao ? ` - ${descricao}` : ''}`;
	});
}

/** Complemento gravado: o digitado, ou a descrição do histórico padrão, ou ".", como o desktop. */
async function complementos(lancs, transaction) {
	const semTexto = [...new Set(lancs.filter((l) => !l.complemento && l.historico_codigo > 0).map((l) => l.historico_codigo))];
	const descricoes = new Map();
	if (semTexto.length) {
		(await consultar('SELECT ID_HISTORICO codigo, TRIM(DESCRICAO) descricao FROM contabil_historico WHERE ID_HISTORICO IN (:codigos)', { codigos: semTexto }, transaction))
			.forEach((h) => descricoes.set(Number(h.codigo), h.descricao));
	}
	lancs.forEach((l) => { l.complemento = l.complemento || descricoes.get(l.historico_codigo) || '.'; });
}

/** Documento do título (ct_receb ou ct_pagar) dos lançamentos da integração, como o desktop (BuscaDocumentoFinanceiro). */
async function documentoDoTitulo(tipo, titulo, transaction) {
	if (!(titulo > 0) || !['R', 'P'].includes(tipo)) return '';
	try {
		const [t] = await consultar(`SELECT TRIM(DOCUMENTO) documento FROM ${bancoEmpresa.banco('financeiro')}.${tipo === 'R' ? 'ct_receb' : 'ct_pagar'}
			WHERE CODIGO = :titulo`, { titulo }, transaction);
		return t ? String(t.documento || '').slice(0, 100) : '';
	} catch (erro) {
		return '';
	}
}

/** Grava os lançamentos: altera os que mudaram, inclui os novos e exclui os que saíram (na transação). */
async function gravarLancamentos(codigo, dados, anteriores, transaction) {
	const { exercicio, mes } = dados.competencia;
	// O que muda volta para a fila da exportação: guarda antes em que lote já tinha ido
	if (anteriores.some((m) => m.lote_exportacao > 0)) await envios.registrar({ lote: codigo }, transaction);
	await complementos(dados.lancamentos.filter((l) => l.mudou), transaction);
	const mantidos = new Set();
	for (const l of dados.lancamentos) {
		const a = l.anterior;
		if (a) {
			mantidos.add(a.id);
			// Sem mudança, só acompanha a competência do lote; com mudança, volta a ficar pendente de exportação
			if (!l.mudou) {
				if (a.exercicio !== exercicio || a.mes !== mes) {
					await executar('UPDATE contabil_lote_mvto SET EXERCICIO = :exercicio, COMPETENCIA = :mes, LOTE_EXPORTACAO = 0 WHERE ID_MVTO = :id',
						{ exercicio, mes, id: a.id }, transaction);
				}
				continue;
			}
			await executar(`UPDATE contabil_lote_mvto SET EXERCICIO = :exercicio, COMPETENCIA = :mes, LIG_ID_DEBITO = :debito, LIG_ID_CREDITO = :credito,
				VALOR = :valor, HISTORICO = :complemento, LIG_ID_HISTORICO = :historico, DOCUMENTO = :documento, LOTE_EXPORTACAO = 0 WHERE ID_MVTO = :id`, {
				exercicio, mes, debito: l.conta_debito, credito: l.conta_credito, valor: l.valor, complemento: l.complemento,
				historico: l.historico_codigo, documento: (await documentoDoTitulo(a.tipo, a.titulo, transaction)) || a.documento || '', id: a.id,
			}, transaction);
			continue;
		}
		await executar(`INSERT INTO contabil_lote_mvto (LIG_ID_LOTE, EXERCICIO, COMPETENCIA, DEB_CRE, LIG_ID_DEBITO, VALOR, HISTORICO, STATUS,
			LIG_ID_CREDITO, CHAVE_MVTO, DOCUMENTO, COD_BAIXA, TIPO_LANCAMENTO, LIG_ID_HISTORICO, LOTE_EXPORTACAO, LIG_ID_SERVICO, LIG_ID_ORDEM)
			VALUES (:lote, :exercicio, :mes, 'D', :debito, :valor, :complemento, 'A', :credito, 0, '', 0, 'D', :historico, 0, 0, 0)`, {
			lote: codigo, exercicio, mes, debito: l.conta_debito, credito: l.conta_credito, valor: l.valor, complemento: l.complemento, historico: l.historico_codigo,
		}, transaction);
	}
	const sairam = anteriores.filter((m) => !mantidos.has(m.id)).map((m) => m.id);
	if (sairam.length) await executar('DELETE FROM contabil_lote_mvto WHERE LIG_ID_LOTE = :codigo AND ID_MVTO IN (:ids)', { codigo, ids: sairam }, transaction);
	return { removidos: sairam.length };
}

/** Débito e crédito do lote: as contas do único lançamento, ou 0 (diversos), como o desktop. */
const contasDoLote = (lancs) => (lancs.length === 1 ? [lancs[0].conta_debito, lancs[0].conta_credito] : [0, 0]);

async function incluir(req, corpo) {
	const dados = await validar(req, corpo);
	const [debito, credito] = contasDoLote(dados.lancamentos);
	const codigo = await principal.transaction(async (transaction) => {
		const [id] = await principal.query(`INSERT INTO contabil_lote (FILIAL, EXERCICIO, COMPETENCIA, DATA_LANCAMENTO, DATA_CADASTRO, DATA_ALTERACAO,
			LIG_ID_COMPETENCIA, TOTAL_LOTE, STATUS, LIG_ID_HISTORICO, HISTORICO, CONTA_DEBITO, CONTA_CREDITO, MODULO, LIG_ID_CHAVE, LIG_ID_CODBAIXA, BAIXA_MULTIPLA)
			VALUES (:filial, :exercicio, :mes, :data_lancamento, :hoje, :hoje, :competencia, :total, 'A', 0, :historico, :debito, :credito, 'M', 0, 0, 'N')`, {
			replacements: {
				filial: dados.filial, exercicio: dados.competencia.exercicio, mes: dados.competencia.mes, data_lancamento: dados.data_lancamento,
				hoje: hoje(), competencia: dados.competencia.codigo, total: dados.total, historico: dados.historico, debito, credito,
			},
			type: QueryTypes.INSERT,
			transaction,
		});
		const novo = Number(id) || 0;
		await gravarLancamentos(novo, dados, [], transaction);
		return novo;
	});
	const lote = await ler(req, codigo);
	return lote;
}

/** Barra a mudança do lote encerrado ou de competência encerrada (alterar, excluir, recalcular). */
function barrarEncerrado(lote, acao) {
	if (lote.situacao === 'E' || lote.lancamentos_encerrados > 0) {
		throw new ErroLote('encerrado', `O lote ${lote.numero} está encerrado e não pode ser ${acao}.`);
	}
	if (lote.competencia_encerrada) {
		throw new ErroLote('encerrado', `A competência ${lote.competencia} da empresa ${lote.filial} está encerrada: o lote ${lote.numero} não pode ser ${acao}. Estorne o encerramento da competência antes.`);
	}
}

/** Devolve { antes, depois, removidos } para o log. */
async function alterar(req, id, corpo) {
	const codigo = codigoReal(id);
	const antes = await ler(req, codigo);
	barrarEncerrado(antes, 'alterado');
	// A tela edita até MAX_LANCAMENTOS; acima disso o total e os lançamentos fora da tela ficariam errados
	if (antes.qtd_lancamentos > antes.lancamentos.length) {
		throw new ErroLote('invalido', `O lote ${antes.numero} tem ${antes.qtd_lancamentos.toLocaleString('pt-BR')} lançamentos: a tela altera lotes com até ${MAX_LANCAMENTOS.toLocaleString('pt-BR')}.`);
	}
	const dados = await validar(req, corpo, { atual: antes });
	const [debito, credito] = contasDoLote(dados.lancamentos);
	const resultado = await principal.transaction(async (transaction) => {
		// Gravação simultânea (desktop ou outra aba): confere de novo dentro da transação
		const [agora] = await consultar(`SELECT STATUS situacao, FILIAL filial, EXERCICIO exercicio, COMPETENCIA mes FROM contabil_lote
			WHERE ID_LOTE = :codigo FOR UPDATE`, { codigo }, transaction);
		if (!agora) throw new ErroLote('nao_encontrado', `Lote ${codigo} não encontrado.`);
		if (agora.situacao === 'E' || await competenciaEncerrada(agora.filial, agora.exercicio, agora.mes, transaction)) {
			throw new ErroLote('encerrado', `O lote ${codigo} foi encerrado enquanto você editava e não pode ser alterado.`);
		}
		await executar(`UPDATE contabil_lote SET FILIAL = :filial, EXERCICIO = :exercicio, COMPETENCIA = :mes, LIG_ID_COMPETENCIA = :competencia,
			DATA_LANCAMENTO = :data_lancamento, DATA_ALTERACAO = :hoje, TOTAL_LOTE = :total, HISTORICO = :historico,
			CONTA_DEBITO = :debito, CONTA_CREDITO = :credito WHERE ID_LOTE = :codigo`, {
			filial: dados.filial, exercicio: dados.competencia.exercicio, mes: dados.competencia.mes, competencia: dados.competencia.codigo,
			data_lancamento: dados.data_lancamento, hoje: hoje(), total: dados.total, historico: dados.historico, debito, credito, codigo,
		}, transaction);
		return gravarLancamentos(codigo, dados, antes.lancamentos, transaction);
	});
	return { antes, depois: await ler(req, codigo), removidos: resultado.removidos };
}

const descrever = (r) => `Lote ${r.numero} - ${r.competencia} - empresa ${r.filial}${r.integracao ? ` - ${r.origem_nome}${r.titulo ? ` título ${r.titulo}` : ''}` : ''}`;

/**
 * Exclui os lotes informados, tudo ou nada: se algum não existir (ou for de empresa não liberada), estiver encerrado ou
 * for de competência encerrada, nenhum é excluído. Exclui os lançamentos e as baixas parciais junto (a exclusão em
 * cascata não existe em todas as bases). Devolve os lotes excluídos (para o log).
 */
async function excluir(req, ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroLote('invalido', 'Informe os lotes a excluir.');
	if (codigos.length > 500) throw new ErroLote('invalido', 'Exclua até 500 lotes por vez.');

	const registros = (await Promise.all(codigos.map((c) => lerSimples(req, c)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => r.numero));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroLote('nao_encontrado', `Lote(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const bloqueados = registros.filter((r) => r.bloqueio)
		.map((r) => ({ codigo: r.codigo, nome: `Lote ${r.numero} (${r.competencia}, empresa ${r.filial})`, usos: [r.situacao === 'E' || r.lancamentos_encerrados ? 'encerrado' : `competência ${r.competencia} encerrada`] }));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroLote('em_uso', `Nenhum lote foi excluído. Encerrados ou de competência encerrada: ${lista}. Desmarque esses e exclua os demais.`, { bloqueados });
	}

	await principal.transaction(async (transaction) => {
		const encerrados = await consultar(`SELECT lo.ID_LOTE codigo FROM contabil_lote lo WHERE lo.ID_LOTE IN (:codigos)
			AND (lo.STATUS = 'E' OR ${SQL.COMPETENCIA_ENCERRADA} = 'S' OR EXISTS (SELECT 1 FROM contabil_lote_mvto m WHERE m.LIG_ID_LOTE = lo.ID_LOTE AND m.STATUS = 'E'))
			FOR UPDATE`, { codigos }, transaction);
		if (encerrados.length) {
			throw new ErroLote('em_uso', `Nenhum lote foi excluído: o(s) lote(s) ${encerrados.map((e) => e.codigo).join(', ')} foi(ram) encerrado(s) agora há pouco.`);
		}
		await executar('DELETE FROM contabil_mvto_baixa WHERE LIG_ID_LOTE IN (:codigos)', { codigos }, transaction);
		await executar('DELETE FROM contabil_lote_mvto WHERE LIG_ID_LOTE IN (:codigos)', { codigos }, transaction);
		await executar('DELETE FROM contabil_lote WHERE ID_LOTE IN (:codigos)', { codigos }, transaction);
	});
	return registros;
}

/** Parâmetro "Exigir a empresa nos cadastros" (principal.parametros.EXIGIR_EMPRESA). */
async function exigirEmpresa() {
	try {
		const [p] = await consultar('SELECT EXIGIR_EMPRESA e FROM parametros LIMIT 1', {});
		return !!p && p.e === 'S';
	} catch (e) {
		return false;
	}
}

/**
 * GET /contabil_lote/opcoes — empresas liberadas e a empresa do lote novo: com "Exigir a empresa nos cadastros" em
 * Sim, a do login (como o desktop); senão, a única liberada (ou nenhuma, para o usuário escolher).
 */
async function opcoes(req) {
	const parametrosCliente = require('../../utils/parametros_cliente');
	const [empresas, exigir, doLogin] = await Promise.all([
		filtros.empresas(req), exigirEmpresa(), parametrosCliente.empresaDoLogin().catch(() => null),
	]);
	const login = doLogin ? Number(doLogin.filial) || 0 : 0;
	const inicial = exigir && empresas.some((e) => e.valor === login) ? login : (empresas.length === 1 ? empresas[0].valor : 0);
	return { empresas, exigir_empresa: exigir ? 'S' : 'N', filial_inicial: inicial, tipos_lancamento: TIPOS_LANCAMENTO };
}

const MAX_CONFERENCIA = 200;

/**
 * Relatório de conferência (desktop: relatorioConferenciaLoteContabilPeriodo.fr3): os lotes escolhidos (ids) ou os da
 * listagem com os filtros atuais, com todos os lançamentos. Até 200 lotes por vez.
 */
async function conferencia(req, q, { permitido }) {
	const { condicao, repl } = await condicaoListagem(req, q, { permitido });
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM contabil_lote lo WHERE ${condicao}`, repl);
	if (Number(total) > MAX_CONFERENCIA) {
		throw new ErroLote('invalido', `O relatório de conferência sai com até ${MAX_CONFERENCIA} lotes por vez (os filtros trazem ${Number(total).toLocaleString('pt-BR')}). Selecione os lotes ou filtre mais.`);
	}
	const linhas = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, [])}`, repl);
	const lista = await completarContas(linhas.map(formatar));
	const porLote = await lancamentosDosLotes(lista.map((l) => l.numero), { limite: 50000 });
	return { total: lista.length, data: lista.map((l) => ({ ...l, lancamentos: porLote.get(l.numero) || [] })) };
}

module.exports = {
	MAX_LANCAMENTOS, MAX_CONFERENCIA, TIPOS_LANCAMENTO, VALOR_MAXIMO, MAX_COMPLEMENTO, ErroLote, lerDados, lerValor, lerData, validar,
	condicaoTexto, condicaoListagem, ordenacao, ler, lerSimples, lerOuFalhar, lancamentos, lancamentosDosLotes, listar, competencias,
	competenciaEncerrada, incluir, alterar, excluir, barrarEncerrado, descrever, lancamentosParaLog, mesAno, codigoReal, opcoes, conferencia, exigirEmpresa,
	nomesDasContas,
	// Usados também pela consulta por lançamento (services/contabil/lancamento.js)
	contaSql, nomeSql, juntarConta, completarTitulos, contasDoPlano, complementos, documentoDoTitulo,
};
