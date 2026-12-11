const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const lotes = require('./lote');
const razao = require('./razao');
const lancamentos = require('./lancamento');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil > Relatório diário (SAX desktop: CONTABIL/forms_relatorio/u_relDiarioContabil.pas e o relatório
 * relatorioLivroDiario.fr3): só leitura. O livro diário da empresa: todos os lançamentos do período em ordem de data,
 * cada um com a conta a débito, a conta a crédito, o histórico e o valor. O PDF (no front) tem o transporte de página
 * ("de transporte" / "a transportar") como o do desktop.
 *
 * Regras, como o desktop, com as correções:
 *   - período pela competência do LOTE (ano e mês), pelas datas de lançamento do lote ou pelos dois juntos, como o
 *     Relatório razão (services/contabil/razao.js, lerFiltros). O desktop só aceitava competência ENCERRADA (a consulta
 *     da competência do relatório filtra STATUS = 'E') e já abria com a primeira competência aberta, o que quebrava a
 *     consulta; aqui vale qualquer competência e o relatório conta os lançamentos de competências ainda não encerradas
 *     (o livro é provisório: eles ainda podem mudar);
 *   - empresa: uma ou todas as liberadas ao usuário; o livro sai separado por empresa. Com o parâmetro "Exigir a empresa
 *     nos cadastros" a empresa é obrigatória (o desktop já abre com a do login; sem ela, filtrava a empresa 0 e saía
 *     vazio);
 *   - ordem: empresa, data do lançamento, lote e lançamento (o desktop ordenava só por empresa e data, e a ordem dos
 *     lançamentos do mesmo dia mudava a cada emissão);
 *   - lotes sem lançamento não entram (o desktop imprimia uma linha vazia para eles);
 *   - conta (a débito ou a crédito) e busca opcionais, a busca igual à de Lançamentos contábeis (histórico, documento,
 *     conta, lote, lançamento, valor, data ou competência).
 */

const MAX_EXPORTACAO = 100000;
const MAX_PAGINA = 500;
const FROM = 'contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE';
// Competência do lote ainda não encerrada na empresa: o lançamento pode mudar (livro provisório)
const ABERTA_SQL = `NOT EXISTS (SELECT 1 FROM contabil_competencia cc WHERE cc.FILIAL = lo.FILIAL AND cc.EXERCICIO = lo.EXERCICIO
	AND cc.COMPETENCIA = lo.COMPETENCIA AND cc.STATUS = 'E')`;
const ORDEM = 'lo.FILIAL, lo.DATA_LANCAMENTO, lo.ID_LOTE, m.ID_MVTO';

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Filtros da tela (os do Relatório razão, sem as contrapartidas e a ordem) com a lista completa dos problemas. */
async function lerFiltros(req, q) {
	return razao.lerFiltros(req, { ...q, contrapartidas: '', ordem: '' });
}

/** Condição (WHERE) e valores: período, empresa (ou as liberadas), conta e busca. */
async function condicao(req, f) {
	const periodo = razao.condicaoPeriodo(f);
	const where = ['m.ID_MVTO <> 0', periodo.sql];
	let repl = { ...periodo.repl };
	if (f.filial) {
		where.push('lo.FILIAL = :emp_filial');
		repl.emp_filial = f.filial;
	}
	if (f.conta) {
		where.push('(m.LIG_ID_DEBITO = :conta OR m.LIG_ID_CREDITO = :conta)');
		repl.conta = f.conta;
	}
	const busca = lancamentos.condicaoTexto(f.texto);
	if (busca) {
		where.push(`(${busca.sql})`);
		repl = { ...repl, ...busca.repl };
	}
	return { sql: where.join(' AND ') + (await filiais.condicao(req, 'lo.FILIAL')), repl };
}

const SELECT_LANCAMENTO = () => `m.ID_MVTO numero, lo.FILIAL filial, lo.ID_LOTE lote,
	${competenciaFiltros.dataSql('lo.DATA_LANCAMENTO')} data_lancamento, lo.EXERCICIO exercicio, lo.COMPETENCIA mes,
	m.LIG_ID_DEBITO debito, ${lotes.contaSql('pcd', 'pfd')} debito_contabil, ${lotes.nomeSql('pcd', 'pfd')} debito_nome,
	m.LIG_ID_CREDITO credito, ${lotes.contaSql('pcc', 'pfc')} credito_contabil, ${lotes.nomeSql('pcc', 'pfc')} credito_nome,
	m.VALOR valor, TRIM(m.HISTORICO) complemento, TRIM(h.DESCRICAO) historico_padrao, TRIM(lo.HISTORICO) historico_lote,
	TRIM(m.DOCUMENTO) documento, IF(${ABERTA_SQL}, 'S', 'N') aberta`;

const FROM_COMPLETO = `${FROM}
	LEFT JOIN contabil_historico h ON h.ID_HISTORICO = m.LIG_ID_HISTORICO AND m.LIG_ID_HISTORICO > 0
	${lotes.juntarConta('pcd', 'pfd', 'm.LIG_ID_DEBITO')}
	${lotes.juntarConta('pcc', 'pfc', 'm.LIG_ID_CREDITO')}`;

const conta = (codigo, contabil, nome) => ({
	codigo: Number(codigo) || 0,
	cod_contabil: texto(contabil),
	nome: texto(nome) || (Number(codigo) > 0 ? `Conta ${Number(codigo)} (não está no plano de contas)` : 'Sem conta'),
});

function formatar(l, empresas) {
	const filial = Number(l.filial) || 0;
	return {
		numero: Number(l.numero),
		lote: Number(l.lote),
		filial,
		empresa_nome: empresas.get(filial) || '',
		data_lancamento: l.data_lancamento || null,
		competencia: `${String(Number(l.mes) || 0).padStart(2, '0')}/${Number(l.exercicio) || 0}`,
		debito: conta(l.debito, l.debito_contabil, l.debito_nome),
		credito: conta(l.credito, l.credito_contabil, l.credito_nome),
		// Como o razão: o complemento do lançamento; sem ele, o histórico padrão ou o do lote
		historico: l.complemento || l.historico_padrao || l.historico_lote || '',
		documento: l.documento || '',
		valor: reais(centavos(l.valor)),
		aberta: l.aberta === 'S',
	};
}

/** Nome (para a tela) e dados do cabeçalho do livro (razão social e CNPJ) das empresas. */
async function dadosDasEmpresas(lista) {
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome, TRIM(e.RAZAO_SOCIAL) razao_social, TRIM(e.CNPJ) cnpj
		FROM empresas e WHERE e.FILIAL IN (:lista)`, { lista });
	return new Map(linhas.map((e) => [Number(e.filial), { filial: Number(e.filial), nome: texto(e.nome), razao_social: texto(e.razao_social), cnpj: texto(e.cnpj) }]));
}

/** Totais dos filtros: lançamentos, soma dos valores, lançamentos de competência aberta e empresas. */
async function totais(cond) {
	const [t] = await consultar(`SELECT COUNT(*) quantidade, COALESCE(SUM(m.VALOR), 0) soma, COALESCE(SUM(IF(${ABERTA_SQL}, 1, 0)), 0) abertos,
		COUNT(DISTINCT lo.FILIAL) empresas FROM ${FROM} WHERE ${cond.sql}`, cond.repl);
	return {
		quantidade: Number(t && t.quantidade) || 0,
		soma: reais(centavos(t && t.soma)),
		abertos: Number(t && t.abertos) || 0,
		empresas: Number(t && t.empresas) || 0,
	};
}

/** Cabeçalho comum da listagem e da exportação. */
function cabecalho(f, t) {
	return {
		total: t.quantidade,
		soma: t.soma,
		abertos: t.abertos,
		quantidade_empresas: t.empresas,
		periodo_texto: razao.textoPeriodo(f),
		empresa: f.empresa,
		conta: f.contaInfo ? { codigo: f.contaInfo.codigo, cod_contabil: f.contaInfo.cod_contabil, nome: f.contaInfo.nome } : null,
		texto: f.texto,
	};
}

/** Lançamentos na ordem do livro (uma página ou todos) e os dados das empresas deles e das `outras` pedidas. */
async function lancamentosDaPagina(cond, limite, deslocamento, outras = []) {
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(deslocamento, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_LANCAMENTO()} FROM ${FROM_COMPLETO} WHERE ${cond.sql} ORDER BY ${ORDEM}${pagina}`, cond.repl);
	const empresas = await dadosDasEmpresas([...new Set([...linhas.map((l) => Number(l.filial) || 0), ...outras])]);
	const nomes = new Map([...empresas].map(([filial, e]) => [filial, e.nome]));
	return { linhas: linhas.map((l) => formatar(l, nomes)), empresas };
}

/**
 * GET /contabil_diario — uma página do diário (limit até 500, offset) com os totais dos filtros: lançamentos, soma dos
 * valores e quantos são de competências ainda não encerradas.
 */
async function listar(req, q) {
	const f = await lerFiltros(req, q);
	const cond = await condicao(req, f);
	const t = await totais(cond);
	const pedido = inteiro(q.limit);
	const limite = Math.min(pedido > 0 ? pedido : 50, MAX_PAGINA);
	const { linhas } = t.quantidade ? await lancamentosDaPagina(cond, limite, inteiro(q.offset) || 0) : { linhas: [] };
	return { ...cabecalho(f, t), data: linhas };
}

/**
 * GET /contabil_diario/completo — o diário inteiro com os filtros da tela, para a exportação, com a razão social e o
 * CNPJ de cada empresa (cabeçalho do livro). Até `limite` lançamentos (padrão e máximo 100.000); acima disso, 422.
 */
async function completo(req, q) {
	const f = await lerFiltros(req, q);
	const cond = await condicao(req, f);
	const t = await totais(cond);
	const limite = Math.min(inteiro(q.limite) > 0 ? inteiro(q.limite) : MAX_EXPORTACAO, MAX_EXPORTACAO);
	if (t.quantidade > limite) {
		throw new lotes.ErroLote('invalido', `O diário com esses filtros tem ${t.quantidade.toLocaleString('pt-BR')} lançamentos; este formato sai com até ${limite.toLocaleString('pt-BR')} por vez. Escolha uma empresa ou um período menor.`);
	}
	// A empresa do filtro vai no cabeçalho do livro mesmo sem lançamentos no período
	const { linhas, empresas } = t.quantidade ? await lancamentosDaPagina(cond, 0, 0, f.filial ? [f.filial] : [])
		: { linhas: [], empresas: await dadosDasEmpresas(f.filial ? [f.filial] : []) };
	return { ...cabecalho(f, t), empresas: [...empresas.values()], data: linhas };
}

/**
 * GET /contabil_diario/opcoes — empresas liberadas, empresa e competência iniciais (as do Relatório razão: com "Exigir
 * a empresa nos cadastros", a do login; a competência é a primeira aberta do ano, como o desktop) e a data de hoje.
 */
async function opcoes(req) {
	const base = await razao.opcoes(req);
	return {
		empresas: base.empresas,
		exigir_empresa: base.exigir_empresa,
		filial_inicial: base.filial_inicial,
		competencia_inicial: base.competencia_inicial,
		hoje: base.hoje,
	};
}

module.exports = { MAX_EXPORTACAO, MAX_PAGINA, lerFiltros, condicao, listar, completo, opcoes };
