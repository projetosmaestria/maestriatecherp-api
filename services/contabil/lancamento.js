const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const lotes = require('./lote');
const envios = require('./cordilheira/envios');
const filtros = require('../../controllers/contabil/lancamento_filtros');

/*
 * Contábil > Lançamentos contábeis: a consulta por lançamento (SAX desktop: CONTABIL/forms_consulta/
 * u_consultaMvtoContabil.pas, forms_cadastro/u_cadastroMvtoContabil.pas e data_module/u_dm_mvtoContabil.pas, com as
 * correções dos commits fd39eaa9e, 3bd6b633f e 82498e783 do desktop): regras sem HTTP.
 *
 * Cada linha é um lançamento de contabil_lote_mvto (débito e crédito na mesma linha), com o lote em contabil_lote.
 * Regras da alteração (as mesmas do Lote de lançamentos, services/contabil/lote.js):
 *   - só os lançamentos das empresas liberadas ao usuário (os demais respondem 404);
 *   - lançamento encerrado, lote encerrado (ou com algum lançamento encerrado) e competência encerrada da empresa (a do
 *     lançamento ou a do lote) não mudam; tudo é conferido de novo dentro da transação, com o lote travado;
 *   - contas a débito e a crédito diferentes, do plano financeiro e não totalizadoras; valor maior que zero e até o
 *     limite; histórico padrão existente; complemento em branco grava a descrição do histórico (ou "."), como o desktop;
 *   - lançamento da integração (lote do pagar, do receber ou do arquivo retorno) mantém o título, a baixa e o tipo, e
 *     o documento é lido de novo do título; o controller exige a permissão própria (164.06);
 *   - o lançamento alterado volta a ficar pendente de exportação; o total do lote é refeito pela soma dos lançamentos
 *     (e as contas do lote, quando ele tem um só lançamento), com a data de alteração do lote.
 * A competência do lançamento não muda (o desktop também não a muda ao alterar um lançamento).
 */

const { MESES, SITUACOES, ORIGENS, TIPOS, SQL, dataSql } = filtros;
const { ErroLote, codigoReal, mesAno, contaSql, nomeSql, juntarConta } = lotes;
const LIMITE_OUTROS = 20;

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const dinheiro = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const texto = (v) => String(v ?? '').trim();

const FROM = 'contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE';
const FROM_COMPLETO = () => `${FROM} LEFT JOIN empresas e ON e.FILIAL = lo.FILIAL
	LEFT JOIN contabil_historico h ON h.ID_HISTORICO = m.LIG_ID_HISTORICO AND m.LIG_ID_HISTORICO > 0
	${juntarConta('pcd', 'pfd', 'm.LIG_ID_DEBITO')}
	${juntarConta('pcc', 'pfc', 'm.LIG_ID_CREDITO')}`;

// Competência encerrada da empresa (a do lançamento ou a do lote), em mm/aaaa; null se nenhuma
const COMPETENCIA_ENCERRADA_TEXTO = `(SELECT CONCAT(LPAD(cc.COMPETENCIA, 2, '0'), '/', cc.EXERCICIO) FROM contabil_competencia cc
	WHERE cc.FILIAL = lo.FILIAL AND cc.STATUS = 'E' AND ((cc.EXERCICIO = m.EXERCICIO AND cc.COMPETENCIA = m.COMPETENCIA)
	OR (cc.EXERCICIO = lo.EXERCICIO AND cc.COMPETENCIA = lo.COMPETENCIA)) LIMIT 1)`;

const SELECT_BASE = () => `m.ID_MVTO id, m.LIG_ID_LOTE lote, lo.FILIAL filial, ${SQL.EMPRESA} empresa_nome,
	m.EXERCICIO exercicio, m.COMPETENCIA mes, lo.EXERCICIO lote_exercicio, lo.COMPETENCIA lote_mes,
	${dataSql('lo.DATA_LANCAMENTO')} data_lancamento, ${dataSql('lo.DATA_ALTERACAO')} lote_data_alteracao,
	m.LIG_ID_DEBITO conta_debito, ${contaSql('pcd', 'pfd')} debito_contabil, ${nomeSql('pcd', 'pfd')} debito_nome, IF(pfd.CODIGO IS NULL, 'N', 'S') debito_no_plano,
	m.LIG_ID_CREDITO conta_credito, ${contaSql('pcc', 'pfc')} credito_contabil, ${nomeSql('pcc', 'pfc')} credito_nome, IF(pfc.CODIGO IS NULL, 'N', 'S') credito_no_plano,
	m.VALOR valor, m.HISTORICO complemento, m.LIG_ID_HISTORICO historico_codigo, TRIM(h.DESCRICAO) historico_nome,
	m.TIPO_LANCAMENTO tipo, m.CHAVE_MVTO titulo, m.COD_BAIXA cod_baixa, TRIM(m.DOCUMENTO) documento, m.STATUS situacao_mvto,
	lo.STATUS situacao_lote, m.LOTE_EXPORTACAO lote_exportacao, m.LIG_ID_SERVICO servico, lo.MODULO modulo, lo.HISTORICO lote_historico,
	IF(EXISTS (SELECT 1 FROM contabil_lote_mvto x WHERE x.LIG_ID_LOTE = lo.ID_LOTE AND x.STATUS = 'E'), 'S', 'N') lote_com_encerrado,
	${COMPETENCIA_ENCERRADA_TEXTO} competencia_encerrada`;

const ORDENACOES = {
	codigo: ['m.ID_MVTO'],
	lote: ['m.LIG_ID_LOTE'],
	data_lancamento: ['lo.DATA_LANCAMENTO'],
	periodo: ['m.EXERCICIO', 'm.COMPETENCIA'],
	empresa: ['lo.FILIAL'],
	debito: ['debito_contabil'],
	credito: ['credito_contabil'],
	valor: ['m.VALOR'],
	situacao: [SQL.SITUACAO],
	origem: ['lo.MODULO'],
	titulo: ['m.CHAVE_MVTO'],
};

const conta = (codigo, contabil, nome) => ({
	codigo: Number(codigo) || 0,
	cod_contabil: contabil ? String(contabil).trim() : '',
	nome: nome ? String(nome).trim() : '',
});

/** Motivo de o lançamento não poder ser alterado; null se pode. */
function motivoBloqueio(r) {
	if (r.situacao_lancamento === 'E') return `O lançamento ${r.numero} está encerrado e não pode ser alterado.`;
	if (r.lote_situacao === 'E' || r.lote_com_encerrado) return `O lote ${r.lote} está encerrado: o lançamento ${r.numero} não pode ser alterado.`;
	if (r.competencia_encerrada) {
		return `A competência ${r.competencia_encerrada} da empresa ${r.filial} está encerrada: o lançamento ${r.numero} não pode ser alterado. Estorne o encerramento da competência antes.`;
	}
	return null;
}

function formatar(l) {
	const origem = ['P', 'R', 'I'].includes(l.modulo) ? l.modulo : 'M';
	// Lançamento antigo sem a competência: vale a do lote
	const exercicio = Number(l.exercicio) || Number(l.lote_exercicio) || 0;
	const mes = Number(l.exercicio) ? Number(l.mes) || 0 : Number(l.lote_mes) || 0;
	const situacao = l.situacao_mvto === 'E' || l.situacao_lote === 'E' ? 'E' : 'A';
	const tipo = TIPOS[l.tipo] ? l.tipo : 'D';
	const r = {
		codigo: helper.verificarCodificarPk(l.id),
		numero: Number(l.id) || 0,
		lote: Number(l.lote) || 0,
		lote_codigo: helper.verificarCodificarPk(l.lote),
		filial: Number(l.filial) || 0,
		empresa_nome: l.empresa_nome ? String(l.empresa_nome).trim() : null,
		exercicio,
		mes,
		mes_nome: MESES[mes - 1] || '',
		competencia: mesAno(mes, exercicio),
		lote_competencia: mesAno(Number(l.lote_mes) || 0, Number(l.lote_exercicio) || 0),
		data_lancamento: l.data_lancamento || null,
		lote_data_alteracao: l.lote_data_alteracao || null,
		conta_debito: conta(l.conta_debito, l.debito_contabil, l.debito_nome),
		conta_credito: conta(l.conta_credito, l.credito_contabil, l.credito_nome),
		debito_no_plano: l.debito_no_plano === 'S',
		credito_no_plano: l.credito_no_plano === 'S',
		valor: centavos(l.valor) / 100,
		complemento: String(l.complemento ?? ''),
		historico_codigo: Number(l.historico_codigo) || 0,
		historico_nome: l.historico_nome || '',
		tipo,
		tipo_nome: TIPOS[tipo],
		titulo: Number(l.titulo) || 0,
		cod_baixa: Number(l.cod_baixa) || 0,
		documento: l.documento || '',
		situacao,
		situacao_nome: SITUACOES[situacao],
		situacao_lancamento: l.situacao_mvto === 'E' ? 'E' : 'A',
		lote_situacao: l.situacao_lote === 'E' ? 'E' : 'A',
		lote_com_encerrado: l.lote_com_encerrado === 'S',
		competencia_encerrada: l.competencia_encerrada || null,
		lote_exportacao: Number(l.lote_exportacao) || 0,
		exportado: Number(l.lote_exportacao) > 0 ? 'S' : 'N',
		servico: Number(l.servico) || 0,
		modulo: l.modulo || 'M',
		origem,
		origem_nome: ORIGENS[origem],
		integracao: origem !== 'M',
		lote_historico: texto(l.lote_historico).replace(/\s+/g, ' '),
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
	r.bloqueio = motivoBloqueio(r);
	return r;
}

/** Lançamento visível ao usuário (empresa liberada); null se não existir ou não for liberado. */
async function lerSimples(req, codigo, transaction) {
	const cond = await filiais.condicao(req, 'lo.FILIAL');
	const [linha] = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM_COMPLETO()} WHERE m.ID_MVTO = :codigo ${cond}`, { codigo }, transaction);
	if (!linha) return null;
	const registro = formatar(linha);
	await lotes.completarTitulos([registro], transaction);
	return registro;
}

async function lerOuFalhar(req, codigo, transaction) {
	const registro = await lerSimples(req, codigo, transaction);
	if (!registro) throw new ErroLote('nao_encontrado', `Lançamento ${codigo} não encontrado.`);
	return registro;
}

/**
 * GET /contabil_lancamento/:id (e /resumo) — o lançamento com o lote e os demais lançamentos do lote (até `outros`),
 * para a prévia e o cadastro.
 */
async function ler(req, codigo, { outros = LIMITE_OUTROS } = {}) {
	const registro = await lerOuFalhar(req, codigo);
	const lote = await lotes.lerSimples(req, registro.lote);
	const doLote = await lotes.lancamentos(registro.lote, { limite: outros + 1 });
	return {
		...registro,
		lote_info: lote ? {
			codigo: lote.codigo, numero: lote.numero, historico: lote.historico, competencia: lote.competencia, situacao: lote.situacao,
			situacao_nome: lote.situacao_nome, origem: lote.origem, origem_nome: lote.origem_nome, integracao: lote.integracao,
			titulo: lote.titulo, cod_baixa: lote.cod_baixa, total: lote.total, qtd_lancamentos: lote.qtd_lancamentos,
			data_lancamento: lote.data_lancamento, bloqueio: lote.bloqueio,
		} : null,
		lancamentos_lote: doLote.slice(0, outros).map((m) => ({
			codigo: helper.verificarCodificarPk(m.id), numero: m.id, atual: m.id === registro.numero, conta_debito: m.conta_debito,
			conta_credito: m.conta_credito, valor: m.valor, complemento: m.complemento, historico_codigo: m.historico_codigo,
			historico_nome: m.historico_nome, titulo: m.titulo, tipo: m.tipo, titulo_info: m.titulo_info || null,
		})),
	};
}

function ordenacao(ordemPedida, extras) {
	const padrao = 'lo.DATA_LANCAMENTO DESC, lo.FILIAL, m.ID_MVTO DESC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, m.ID_MVTO DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, m.ID_MVTO DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/**
 * Condição da busca rápida: valor com vírgula (1.234,56), número (lançamento, lote ou título), data dd/mm/aaaa
 * (lançamento), mm/aaaa (competência) ou texto (histórico do lote, complemento, documento, nome ou código contábil
 * das contas), como a busca do desktop.
 */
function condicaoTexto(valor) {
	const t = texto(valor);
	if (!t) return null;
	let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
	if (m) {
		const data = lotes.lerData(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
		if (data) return { sql: 'lo.DATA_LANCAMENTO = :busca_data', repl: { busca_data: data } };
	}
	m = t.match(/^(\d{1,2})\s*[/-]\s*(\d{4})$/);
	if (m) {
		return {
			sql: '((m.COMPETENCIA = :busca_mes AND m.EXERCICIO = :busca_ano) OR (IFNULL(m.EXERCICIO, 0) = 0 AND lo.COMPETENCIA = :busca_mes AND lo.EXERCICIO = :busca_ano))',
			repl: { busca_mes: Number(m[1]), busca_ano: Number(m[2]) },
		};
	}
	if (/^(R\$\s*)?\d{1,3}(\.\d{3})*,\d{1,2}$|^(R\$\s*)?\d+,\d{1,2}$/.test(t)) {
		return { sql: 'm.VALOR = :busca_valor', repl: { busca_valor: centavos(lotes.lerValor(t.replace(/^R\$\s*/, ''))) / 100 } };
	}
	if (/^\d{1,10}$/.test(t)) {
		return { sql: '(m.ID_MVTO = :busca_num OR m.LIG_ID_LOTE = :busca_num OR m.CHAVE_MVTO = :busca_num)', repl: { busca_num: Number(t) } };
	}
	const like = `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	const contas = (coluna) => `${coluna} IN (SELECT CODIGO FROM plano_financeiro WHERE NOME LIKE :busca_texto OR COD_CONTABIL LIKE :busca_texto)
		OR ${coluna} IN (SELECT CODIGO FROM plano_contabil WHERE NOME LIKE :busca_texto OR COD_CONTABIL LIKE :busca_texto)`;
	return {
		sql: `(lo.HISTORICO LIKE :busca_texto OR m.HISTORICO LIKE :busca_texto OR m.DOCUMENTO LIKE :busca_texto
			OR ${contas('m.LIG_ID_DEBITO')} OR ${contas('m.LIG_ID_CREDITO')})`,
		repl: { busca_texto: like },
	};
}

/** Condição (WHERE) e valores da listagem; usada também pela exportação e pelo relatório de conferência. */
async function condicaoListagem(req, q, { permitido }) {
	const where = ['m.ID_MVTO > 0'];
	let repl = {};
	const numero = (campo, sql) => {
		const v = inteiro(q[campo]);
		if (v > 0) {
			where.push(sql);
			repl[campo] = v;
		}
	};
	const filial = inteiro(q.filial);
	if (filial >= 0) {
		where.push('lo.FILIAL = :filial');
		repl.filial = filial;
	}
	numero('lote', 'm.LIG_ID_LOTE = :lote');
	numero('conta', '(m.LIG_ID_DEBITO = :conta OR m.LIG_ID_CREDITO = :conta)');
	numero('titulo_pagar', "(m.CHAVE_MVTO = :titulo_pagar AND m.TIPO_LANCAMENTO = 'P')");
	numero('titulo_receber', "(m.CHAVE_MVTO = :titulo_receber AND m.TIPO_LANCAMENTO = 'R')");
	if (q.situacao === 'E') where.push("(m.STATUS = 'E' OR lo.STATUS = 'E')");
	if (q.situacao === 'A') where.push("(IFNULL(m.STATUS, 'A') <> 'E' AND IFNULL(lo.STATUS, 'A') <> 'E')");
	if (ORIGENS[q.origem]) {
		where.push(q.origem === 'M' ? "IFNULL(lo.MODULO, 'M') NOT IN ('P', 'R', 'I')" : 'lo.MODULO = :origem');
		repl.origem = q.origem;
	}
	const dataInicial = lotes.lerData(q.data_inicial);
	const dataFinal = lotes.lerData(q.data_final);
	if (dataInicial) {
		where.push('lo.DATA_LANCAMENTO >= :data_inicial');
		repl.data_inicial = dataInicial;
	}
	if (dataFinal) {
		where.push('lo.DATA_LANCAMENTO <= :data_final');
		repl.data_final = dataFinal;
	}
	const valorInicial = lotes.lerValor(q.valor_inicial);
	const valorFinal = lotes.lerValor(q.valor_final);
	if (Number.isFinite(valorInicial) && valorInicial > 0) {
		where.push('m.VALOR >= :valor_inicial');
		repl.valor_inicial = centavos(valorInicial) / 100;
	}
	if (Number.isFinite(valorFinal) && valorFinal > 0) {
		where.push('m.VALOR <= :valor_final');
		repl.valor_final = centavos(valorFinal) / 100;
	}
	const ids = String(q.ids || '').split(',').map(codigoReal).filter((c) => c > 0).slice(0, 5000);
	if (ids.length) {
		where.push('m.ID_MVTO IN (:ids)');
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

const MAX_LOTES_CONFERENCIA = lotes.MAX_CONFERENCIA;

/**
 * Listagem: busca, empresa, lote, situação, origem, período, conta, valor, título a pagar/receber, filtro avançado,
 * colunas escolhidas, ordem e página. Devolve também a soma dos valores dos lançamentos filtrados.
 * Com somente_lotes=1, devolve só os lotes dos lançamentos filtrados (relatório de conferência, até 200 lotes).
 */
async function listar(req, q, { permitido }) {
	const { condicao, repl } = await condicaoListagem(req, q, { permitido });
	if (q.somente_lotes === '1') {
		const linhas = await consultar(`SELECT DISTINCT m.LIG_ID_LOTE lote FROM ${FROM} WHERE ${condicao} LIMIT ${MAX_LOTES_CONFERENCIA + 1}`, repl);
		return { lotes: linhas.map((l) => helper.verificarCodificarPk(Number(l.lote))), limite: MAX_LOTES_CONFERENCIA, passou: linhas.length > MAX_LOTES_CONFERENCIA };
	}
	const [{ total, soma }] = await consultar(`SELECT COUNT(*) total, COALESCE(SUM(m.VALOR), 0) soma FROM ${FROM} WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0, soma: centavos(soma) / 100 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${FROM_COMPLETO()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	const lista = linhas.map(formatar);
	await lotes.completarTitulos(lista);
	return { total: Number(total) || 0, soma: centavos(soma) / 100, data: lista };
}

/** Barra a alteração do lançamento encerrado, do lote encerrado ou de competência encerrada. */
function barrarEncerrado(r) {
	if (r.bloqueio) throw new ErroLote('encerrado', r.bloqueio);
}

/**
 * Lê e confere o que veio da tela. Devolve os dados e `mudou` (false quando nada mudou: a alteração não grava).
 * Lança ErroLote('invalido') com a lista completa dos problemas.
 */
async function validar(corpo, atual, transaction) {
	const c = corpo || {};
	const problemas = [];
	const valor = lotes.lerValor(c.valor);
	const dados = {
		conta_debito: inteiro(c.conta_debito) > 0 ? inteiro(c.conta_debito) : 0,
		conta_credito: inteiro(c.conta_credito) > 0 ? inteiro(c.conta_credito) : 0,
		valor: Number.isFinite(valor) ? centavos(valor) / 100 : NaN,
		historico_codigo: inteiro(c.historico_codigo) > 0 ? inteiro(c.historico_codigo) : 0,
		complemento: texto(c.complemento),
	};
	const pendencias = [];
	if (!dados.conta_debito) pendencias.push('a conta a débito');
	if (!dados.conta_credito) pendencias.push('a conta a crédito');
	if (pendencias.length) problemas.push(`Informe ${pendencias.join(' e ')}.`);

	dados.mudou = atual.conta_debito.codigo !== dados.conta_debito || atual.conta_credito.codigo !== dados.conta_credito
		|| centavos(atual.valor) !== centavos(dados.valor) || atual.historico_codigo !== dados.historico_codigo
		|| texto(atual.complemento) !== dados.complemento;
	if (!problemas.length && !dados.mudou) return dados;

	if (!Number.isFinite(dados.valor) || dados.valor <= 0) problemas.push('O valor precisa ser maior que zero.');
	else if (dados.valor > lotes.VALOR_MAXIMO) problemas.push(`O valor passa do limite de ${dinheiro(lotes.VALOR_MAXIMO)}.`);
	if (dados.conta_debito && dados.conta_debito === dados.conta_credito) problemas.push('A conta a débito e a conta a crédito precisam ser diferentes.');
	const contas = await lotes.contasDoPlano([...new Set([dados.conta_debito, dados.conta_credito].filter((x) => x > 0))], transaction);
	for (const [campo, nome] of [['conta_debito', 'a débito'], ['conta_credito', 'a crédito']]) {
		if (!dados[campo]) continue;
		const plano = contas.get(dados[campo]);
		if (!plano) problemas.push(`A conta ${nome} ${dados[campo]} não existe no plano financeiro.`);
		else if (plano.tipo === 'T') problemas.push(`A conta ${nome} ${dados[campo]} (${plano.nome}) é totalizadora: escolha uma conta analítica.`);
	}
	if (dados.historico_codigo) {
		const [h] = await consultar('SELECT ID_HISTORICO codigo FROM contabil_historico WHERE ID_HISTORICO = :codigo', { codigo: dados.historico_codigo }, transaction);
		if (!h) problemas.push(`O histórico padrão ${dados.historico_codigo} não existe.`);
	}
	if (dados.complemento.length > lotes.MAX_COMPLEMENTO) problemas.push(`O complemento aceita até ${lotes.MAX_COMPLEMENTO.toLocaleString('pt-BR')} caracteres (informado: ${dados.complemento.length.toLocaleString('pt-BR')}).`);

	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/**
 * PUT /contabil_lancamento/:id — altera as contas, o valor, o histórico padrão e o complemento do lançamento.
 * Devolve { antes, depois, loteAntes, loteDepois, mudou } para o log (do lançamento e do lote).
 */
async function alterar(req, id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(req, codigo);
	barrarEncerrado(antes);
	const dados = await validar(corpo, antes);
	if (!dados.mudou) return { antes, depois: antes, mudou: false };

	const loteAntes = await lotes.lerSimples(req, antes.lote);
	await principal.transaction(async (transaction) => {
		// Gravação simultânea (desktop, outra aba ou o encerramento da competência): confere de novo com o lote travado
		const [agora] = await consultar(`SELECT lo.STATUS situacao_lote, m.STATUS situacao_mvto, lo.FILIAL filial, lo.EXERCICIO exercicio,
			lo.COMPETENCIA mes, m.EXERCICIO mvto_exercicio, m.COMPETENCIA mvto_mes
			FROM contabil_lote lo JOIN contabil_lote_mvto m ON m.LIG_ID_LOTE = lo.ID_LOTE AND m.ID_MVTO = :codigo
			WHERE lo.ID_LOTE = :lote FOR UPDATE`, { codigo, lote: antes.lote }, transaction);
		if (!agora) throw new ErroLote('nao_encontrado', `O lançamento ${codigo} foi excluído enquanto você editava.`);
		const [encerrado] = await consultar("SELECT 1 x FROM contabil_lote_mvto WHERE LIG_ID_LOTE = :lote AND STATUS = 'E' LIMIT 1", { lote: antes.lote }, transaction);
		if (agora.situacao_lote === 'E' || agora.situacao_mvto === 'E' || encerrado
			|| await lotes.competenciaEncerrada(agora.filial, agora.exercicio, agora.mes, transaction)
			|| (Number(agora.mvto_exercicio) > 0 && await lotes.competenciaEncerrada(agora.filial, agora.mvto_exercicio, agora.mvto_mes, transaction))) {
			throw new ErroLote('encerrado', `O lançamento ${codigo} foi encerrado enquanto você editava e não pode ser alterado.`);
		}

		const linha = { ...dados };
		await lotes.complementos([linha], transaction);
		const documento = (await lotes.documentoDoTitulo(antes.tipo, antes.titulo, transaction)) || antes.documento || '';
		if (antes.lote_exportacao > 0) await envios.registrar({ ids: [codigo] }, transaction);
		await executar(`UPDATE contabil_lote_mvto SET LIG_ID_DEBITO = :debito, LIG_ID_CREDITO = :credito, VALOR = :valor, HISTORICO = :complemento,
			LIG_ID_HISTORICO = :historico, DOCUMENTO = :documento, LOTE_EXPORTACAO = 0 WHERE ID_MVTO = :codigo`, {
			debito: linha.conta_debito, credito: linha.conta_credito, valor: linha.valor, complemento: linha.complemento,
			historico: linha.historico_codigo, documento, codigo,
		}, transaction);

		// Total do lote pela soma dos lançamentos; com um só lançamento, as contas do lote são as dele (como o Lote)
		const [soma] = await consultar(`SELECT COALESCE(SUM(VALOR), 0) total, COUNT(*) qtd, MAX(LIG_ID_DEBITO) debito, MAX(LIG_ID_CREDITO) credito
			FROM contabil_lote_mvto WHERE LIG_ID_LOTE = :lote`, { lote: antes.lote }, transaction);
		const total = centavos(soma.total) / 100;
		if (total > lotes.VALOR_MAXIMO) {
			throw new ErroLote('invalido', `Com este valor, o total do lote ${antes.lote} passa do limite de ${dinheiro(lotes.VALOR_MAXIMO)}.`, { erros: ['Total do lote acima do limite.'] });
		}
		const umSo = Number(soma.qtd) === 1;
		await executar(`UPDATE contabil_lote SET TOTAL_LOTE = :total, DATA_ALTERACAO = :hoje${umSo ? ', CONTA_DEBITO = :debito, CONTA_CREDITO = :credito' : ''}
			WHERE ID_LOTE = :lote`, { total, hoje: hoje(), debito: Number(soma.debito) || 0, credito: Number(soma.credito) || 0, lote: antes.lote }, transaction);
	});
	return { antes, depois: await lerOuFalhar(req, codigo), loteAntes, loteDepois: await lotes.lerSimples(req, antes.lote), mudou: true };
}

/** Texto do lançamento para o log (conta pelo código contábil, como a tela mostra). */
const textoConta = (c) => (c && c.codigo ? [c.cod_contabil || c.codigo, c.nome].filter(Boolean).join(' - ') : '');

function paraLog(r) {
	return {
		conta_debito: textoConta(r.conta_debito),
		conta_credito: textoConta(r.conta_credito),
		valor: dinheiro(r.valor),
		historico_padrao: r.historico_codigo ? `${r.historico_codigo} - ${r.historico_nome || ''}`.trim() : '',
		complemento: texto(r.complemento) === '.' ? '' : texto(r.complemento),
		documento: r.documento || '',
		exportacao: r.lote_exportacao ? `Exportado (lote de exportação ${r.lote_exportacao})` : 'Pendente',
	};
}

const descrever = (r) => `Lançamento ${r.numero} do lote ${r.lote} - ${r.competencia} - empresa ${r.filial}${r.integracao ? ` - ${r.origem_nome}${r.titulo ? ` título ${r.titulo}` : ''}` : ''}`;

module.exports = {
	ErroLote, codigoReal, condicaoTexto, condicaoListagem, ordenacao, ler, lerSimples, lerOuFalhar, listar, alterar, validar,
	barrarEncerrado, paraLog, descrever, textoConta, MAX_LOTES_CONFERENCIA,
};
