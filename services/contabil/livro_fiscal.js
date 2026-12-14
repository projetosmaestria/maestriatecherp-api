const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil e Escrita > Livro fiscal > Registros de entrada (069.01) e Registros de saída (097.01). SAX desktop:
 * CONTABIL/RelRegLivroFiscal.pas + RELATORIO/arquivos_de_relatorio/relatorioLivroFiscal.fr3 (o SQL fica no script do
 * relatório). Só leitura: um motor único para a tela, a planilha, o CSV e o PDF (decisão 2 de 12/12/2026; no desktop o
 * PDF e os dois modelos de Excel tinham consultas diferentes e davam números diferentes).
 *
 * Notas do livro (como o desktop): da empresa, de série que gera livro fiscal (series.GERAR = 'S'), sem erro de
 * gravação, com número, pela data de entrada/saída e pela transação de entrada ou de saída; situação da NF-e/NFS-e
 * entre as escolhidas (sem nenhuma: autorizadas e não transmitidas; P e T sempre entram). Sem "Canceladas", as notas
 * canceladas ficam fora (o desktop deixava passar a nota cancelada que não era eletrônica); com ela, aparecem marcadas e
 * somam num total à parte.
 *
 * Linhas do livro (uma nota pode ter várias):
 *   - produtos (mvto_produtos TIPO F): por CFOP + CST + alíquota do item; impostos de mvto_tributos; valor contábil =
 *     total − desconto + frete + seguro + outras despesas + IPI + ICMS ST + FCP ST (fecha com o total da nota; o desktop
 *     não tirava o desconto nem somava IPI e ST);
 *   - serviços (mvto_servicos): por CFOP + alíquota do ISS, valor = total − desconto, o ISS na coluna própria (o desktop
 *     punha o ISS na coluna do ICMS) e em qualquer modelo que não seja CT-e (o desktop só pegava os modelos 99 e 01, e
 *     as notas de energia e comunicação, modelos 06 e 21, lançadas com serviços ficavam fora do livro);
 *   - conhecimento de transporte (modelo 57 ou transação H): uma linha com os valores da nota, CST e alíquota do CT-e;
 *   - complemento (transação L): uma linha com os valores da nota (o desktop só listava os complementos no livro de
 *     saídas);
 *   - nota sem itens: uma linha com os valores da nota (no desktop ela não aparecia).
 * Item sem linha em mvto_tributos (gravado sem os impostos por item): o que falta nos itens para chegar aos impostos da
 * nota é rateado entre esses itens pelo valor de cada um, como na Apuração do ICMS (decisão 5 de 11/12/2026).
 * "Suprimir ICMS dos CFOP 1.403 e 2.403" zera a base e o ICMS dessas linhas, como no desktop.
 * Outras = valor contábil − base do ICMS.
 */

class ErroLivro extends Error {
	constructor(tipo, mensagem, erros = []) {
		super(mensagem);
		this.tipo = tipo;
		this.erros = erros.length ? erros : [mensagem];
	}
}

const LIVROS = {
	E: { nome: 'Entradas', titulo: 'Registro de entradas', pessoa: 'Fornecedor / remetente' },
	S: { nome: 'Saídas', titulo: 'Registro de saídas', pessoa: 'Cliente / destinatário' },
};
const SITUACOES = { A: 'Autorizadas', N: 'Não transmitidas', D: 'Denegadas', R: 'Rejeitadas', C: 'Canceladas' };
const SITUACOES_PADRAO = ['A', 'N'];
// Origem das notas: o espelho fiscal (cópia que o SPED Fiscal lê, padrão) ou as notas do faturamento
const ORIGENS = { espelho: 'Espelho fiscal', notas: 'Notas do faturamento' };
const sufixo = (f) => (f.origem === 'espelho' ? '_espelho' : '');
const AGRUPAMENTOS = { nenhum: 'Sem agrupamento', data: 'Data', uf: 'Estado (UF)', cfop: 'CFOP', natureza: 'Natureza da operação' };
const CFOPS_SUPRIMIR = ['1403', '2403'];
const MAX_DIAS = 366;
const MAX_PAGINA = 1000;
const MAX_SERIES = 100;

// Valores de cada linha (somados nos totais, grupos e resumos)
const VALORES = ['valor_contabil', 'base_icms', 'icms', 'outras', 'base_st', 'st', 'ipi', 'pis', 'cofins', 'fcp', 'fcp_st', 'iss'];
// Impostos da nota que podem ser rateados nos itens sem mvto_tributos, e em que itens
const RATEIO_PRODUTOS = ['base_icms', 'icms', 'base_st', 'st', 'ipi', 'fcp', 'fcp_st'];
const RATEIO_SERVICOS = ['iss'];
const RATEIO_AMBOS = ['pis', 'cofins'];

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? parseInt(v, 10) : NaN);
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const soDigitos = (v) => texto(v).replace(/\D/g, '');
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const somaVazia = () => Object.fromEntries(VALORES.map((c) => [c, 0]));
const arredondar = (s) => Object.fromEntries(VALORES.map((c) => [c, r2(s[c])]));
function somar(destino, origem) {
	for (const c of VALORES) destino[c] += n(origem[c]);
	return destino;
}

function lerData(v) {
	const t = texto(v).slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
	const d = new Date(`${t}T12:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : null;
}

function somarDias(iso, dias) {
	const d = new Date(`${iso}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + dias);
	return d.toISOString().slice(0, 10);
}

const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);

/** CFOP no formato do SAX (5.102) a partir de "5102" ou "5.102"; vazio se não for um CFOP. */
function normalizarCfop(v) {
	const d = soDigitos(v);
	return d.length === 4 ? `${d.charAt(0)}.${d.slice(1)}` : '';
}

/** Lista de valores separados por vírgula (ou array) sem repetição. */
function lista(v) {
	const bruto = Array.isArray(v) ? v : texto(v).split(',');
	return [...new Set(bruto.map((x) => texto(x)).filter(Boolean))];
}

const sim = (v) => ['S', 's', '1', 'true', true, 1].includes(v);

/** Empresa (liberada ao usuário) com os dados do cabeçalho; acrescenta os problemas na lista. */
async function lerEmpresa(req, valor, problemas) {
	const filial = inteiro(valor);
	if (!(filial > 0)) {
		problemas.push('Escolha a empresa.');
		return null;
	}
	const [e] = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome, TRIM(e.RAZAO_SOCIAL) razao_social,
		TRIM(e.CNPJ) cnpj, TRIM(e.INSCRICAO) inscricao, TRIM(e.CIDADE) cidade, TRIM(e.ESTADO) uf
		FROM empresas e WHERE e.FILIAL = :filial`, { filial });
	if (!e) {
		problemas.push(`A empresa ${filial} não existe.`);
		return null;
	}
	if (!(await filiais.liberada(req, filial))) {
		problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
		return null;
	}
	return {
		filial: Number(e.filial),
		nome: e.nome ? String(e.nome).trim() : '',
		razao_social: e.razao_social || '',
		cnpj: e.cnpj || '',
		inscricao: e.inscricao || '',
		cidade: e.cidade || '',
		uf: e.uf || '',
	};
}

/**
 * Filtros do livro (lista completa de problemas → 422):
 *   filial, inicio, fim (até 366 dias), numero (nº do livro, só no cabeçalho), cfop, series (códigos da empresa),
 *   situacoes (A,N,D,R,C), suprimir (S/N), agrupar (nenhum|data|uf|cfop|natureza), texto (busca).
 */
async function lerFiltros(req, q, livro) {
	if (!LIVROS[livro]) throw new ErroLivro('invalido', 'Livro inválido: use E (entradas) ou S (saídas).');
	const problemas = [];
	const empresa = await lerEmpresa(req, q.filial, problemas);
	const inicio = lerData(q.inicio);
	const fim = lerData(q.fim);
	if (!inicio) problemas.push('Informe a data inicial do período.');
	if (!fim) problemas.push('Informe a data final do período.');
	if (inicio && fim && inicio > fim) problemas.push('A data inicial não pode ser posterior à data final.');
	else if (inicio && fim && diasEntre(inicio, fim) >= MAX_DIAS) problemas.push('O período pode ter no máximo um ano (366 dias).');
	const numero = inteiro(q.numero);
	if (texto(q.numero) !== '' && !(numero >= 0 && numero <= 999999)) problemas.push('O número do livro deve ser um número de 0 a 999999.');
	const cfop = texto(q.cfop) ? normalizarCfop(q.cfop) : '';
	if (texto(q.cfop) && !cfop) problemas.push('O CFOP deve ter 4 dígitos (ex.: 5.102).');
	else if (cfop) {
		const primeiro = cfop.charAt(0);
		const validos = livro === 'E' ? ['1', '2', '3'] : ['5', '6', '7'];
		if (!validos.includes(primeiro)) problemas.push(`No livro de ${LIVROS[livro].nome.toLowerCase()} o CFOP começa por ${validos.join(', ')}.`);
	}

	const codigosSerie = lista(q.series);
	const seriesInvalidas = codigosSerie.filter((c) => !(inteiro(c) > 0));
	if (seriesInvalidas.length) problemas.push(`Série inválida: ${seriesInvalidas.join(', ')}.`);
	if (codigosSerie.length > MAX_SERIES) problemas.push(`Escolha no máximo ${MAX_SERIES} séries.`);
	let series = [];
	if (empresa && codigosSerie.length && !seriesInvalidas.length && codigosSerie.length <= MAX_SERIES) {
		const codigos = codigosSerie.map(Number);
		const achadas = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(MODELO) modelo FROM series
			WHERE FILIAL = :filial AND CODIGO IN (:codigos) ORDER BY NOME`, { filial: empresa.filial, codigos });
		const existentes = new Set(achadas.map((s) => Number(s.codigo)));
		const faltando = codigos.filter((c) => !existentes.has(c));
		if (faltando.length) problemas.push(`${faltando.length === 1 ? 'A série' : 'As séries'} ${faltando.join(', ')} não ${faltando.length === 1 ? 'é' : 'são'} da empresa escolhida.`);
		series = achadas.map((s) => ({ codigo: Number(s.codigo), nome: s.nome || '', modelo: s.modelo || '' }));
	}

	const pedidas = lista(q.situacoes).map((s) => s.toUpperCase());
	const situacoesInvalidas = pedidas.filter((s) => !SITUACOES[s]);
	if (situacoesInvalidas.length) problemas.push(`Situação inválida: ${situacoesInvalidas.join(', ')} (use ${Object.keys(SITUACOES).join(', ')}).`);
	const situacoes = pedidas.filter((s) => SITUACOES[s]);
	const origem = texto(q.origem).toLowerCase() || 'espelho';
	if (!ORIGENS[origem]) problemas.push('Origem inválida: use espelho ou notas.');
	const agrupar = texto(q.agrupar).toLowerCase() || 'nenhum';
	if (!AGRUPAMENTOS[agrupar]) problemas.push(`Agrupamento inválido: use ${Object.keys(AGRUPAMENTOS).join(', ')}.`);

	if (problemas.length) throw new ErroLivro('invalido', problemas.join(' '), problemas);
	return {
		livro,
		empresa,
		filial: empresa.filial,
		inicio,
		fim,
		numero: Number.isNaN(numero) ? 0 : numero,
		cfop,
		series,
		situacoes: situacoes.length ? situacoes : [...SITUACOES_PADRAO],
		canceladas: situacoes.includes('C'),
		suprimir: sim(q.suprimir),
		agrupar,
		origem,
		texto: texto(q.texto).slice(0, 100),
	};
}

/** FROM/WHERE das notas do livro (apelidos N, S, T); JOIN extra entra antes do WHERE. */
function notasSql(f, joinExtra = '') {
	const sit = ['P', 'T', ...f.situacoes];
	const repl = { filial: f.filial, inicio: f.inicio, fim_exclusivo: somarDias(f.fim, 1), ent_sai: f.livro, sit };
	let sql = `FROM cad_nf${sufixo(f)} N
	JOIN series S ON S.CODIGO = N.SERIE
	JOIN transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
	${joinExtra}
	WHERE N.FILIAL = :filial AND S.GERAR = 'S' AND N.ERRO_GRAV <> 'S' AND N.NUMERO_NF > 0
	AND N.DATA_SAIDA_ENTRADA >= :inicio AND N.DATA_SAIDA_ENTRADA < :fim_exclusivo
	AND T.ENT_SAI = :ent_sai
	AND ((N.SITUACAO_NFE IN (:sit) AND N.SITUACAO_NFSE = 'N') OR (N.SITUACAO_NFSE IN (:sit) AND N.SITUACAO_NFE = 'N'))`;
	if (!f.canceladas) sql += " AND N.CANCELADA = 'N'";
	if (f.series.length) {
		sql += ' AND N.SERIE IN (:series)';
		repl.series = f.series.map((s) => s.codigo);
	}
	return { sql, repl };
}

// Itens que são das notas "comuns" (fora CT-e e complemento)
const COMUNS = "AND S.MODELO <> '57' AND T.TIPO NOT IN ('H', 'L')";

/**
 * Livro pelo espelho: notas do faturamento do período (mesmos filtros) que ainda não estão no espelho e quantas estão
 * nele. Sem nenhuma no espelho e com notas no faturamento, o período não foi sincronizado.
 */
async function conferirEspelho(f) {
	if (f.origem !== 'espelho') return null;
	const faturamento = notasSql({ ...f, origem: 'notas' });
	const espelho = notasSql(f);
	const [[fora], [dentro]] = await Promise.all([
		consultar(`SELECT COUNT(*) n ${faturamento.sql} AND NOT EXISTS (SELECT 1 FROM cad_nf_espelho E WHERE E.CODIGO = N.CODIGO)`, faturamento.repl),
		consultar(`SELECT COUNT(*) n ${espelho.sql}`, espelho.repl),
	]);
	const pendentes = Number(fora && fora.n) || 0;
	const noEspelho = Number(dentro && dentro.n) || 0;
	if (!pendentes) return { pendentes: 0, no_espelho: noEspelho, mensagem: '' };
	return {
		pendentes,
		no_espelho: noEspelho,
		mensagem: noEspelho
			? `${pendentes === 1 ? 'Uma nota do faturamento' : `${pendentes} notas do faturamento`} deste período ainda não ${pendentes === 1 ? 'está' : 'estão'} no espelho fiscal: sincronize em Espelho fiscal para o livro ficar completo.`
			: 'Período não sincronizado: as notas deste período ainda não estão no espelho fiscal. Sincronize em Espelho fiscal ou escolha "Notas do faturamento".',
	};
}

/** Cabeçalho das notas do livro. */
async function lerNotas(f) {
	const pub = bancoEmpresa.banco('publico');
	const d = competenciaFiltros.dataSql;
	const { sql, repl } = notasSql(f, `LEFT JOIN ${pub}.cad_clie C ON N.CLI_FOR = 'C' AND C.CODIGO = N.CODIGO_CLI_FOR
	LEFT JOIN ${pub}.cad_forn F ON N.CLI_FOR <> 'C' AND F.CODIGO = N.CODIGO_CLI_FOR`);
	return consultar(`SELECT N.CODIGO nota, N.NUMERO_NF numero, N.SERIE serie_codigo, TRIM(S.NOME) serie, TRIM(S.MODELO) modelo,
			${d('N.DATA_SAIDA_ENTRADA')} data, ${d('N.DATA_EMISSAO')} emissao, N.CLI_FOR cli_for, N.CODIGO_CLI_FOR pessoa_codigo,
			TRIM(IF(N.CLI_FOR = 'C', C.NOME, COALESCE(NULLIF(TRIM(F.RAZAO_SOCIAL), ''), F.NOME_FANTASIA))) pessoa,
			UPPER(TRIM(COALESCE(NULLIF(TRIM(N.ESTADO_CLI_FOR), ''), IF(N.CLI_FOR = 'C', C.ESTADO, F.ESTADO), ''))) uf,
			TRIM(T.NATUREZA) natureza, T.TIPO tipo, N.CANCELADA cancelada, N.SITUACAO_NFE sit_nfe, N.SITUACAO_NFSE sit_nfse,
			TRIM(N.CFOP) cfop, N.TOTAL_NF total_nf, N.BASE_ICMS base_icms, N.VALOR_ICMS icms, N.BASE_ICMS_SUB base_st,
			N.VALOR_ICMS_SUB st, N.VALOR_IPI ipi, N.PIS_DEST pis, N.COFINS_DEST cofins, N.VALOR_FCP fcp, N.VALOR_FCPST fcp_st,
			N.ISSQN iss
		${sql}`, repl);
}

async function lerProdutos(f) {
	const { sql, repl } = notasSql(f, `JOIN mvto_produtos${sufixo(f)} MP ON MP.CHAVE_MVTO = N.CODIGO AND MP.TIPO = 'F'
	LEFT JOIN mvto_tributos${sufixo(f)} B ON B.CHAVE_MVTO = MP.CHAVE_MVTO AND B.ITEM = MP.ITEM AND B.PROD_SERV = 'P'`);
	return consultar(`SELECT MP.CHAVE_MVTO nota, TRIM(MP.CFOP) cfop, TRIM(MP.CST) cst, MP.ALIQ_ICMS aliquota,
			SUM(MP.TOTAL - MP.VALOR_DESCONTO) mercadorias, SUM(MP.FRETE + MP.SEGURO + MP.OUTRAS_DESP) acessorias,
			SUM(COALESCE(B.BASE_ICMS, 0)) base_icms, SUM(COALESCE(B.VALOR_ICMS, 0)) icms,
			SUM(COALESCE(B.BASE_SUBST, 0)) base_st, SUM(COALESCE(B.VALOR_SUBST, 0)) st, SUM(COALESCE(B.VALOR_IPI, 0)) ipi,
			SUM(COALESCE(B.VALOR_PIS, 0)) pis, SUM(COALESCE(B.VALOR_COFINS, 0)) cofins, SUM(COALESCE(B.VALOR_FCP, 0)) fcp,
			SUM(COALESCE(B.VALOR_FCPST, 0)) fcp_st,
			SUM(B.CHAVE_MVTO IS NULL) sem_tributos, SUM(IF(B.CHAVE_MVTO IS NULL, MP.TOTAL - MP.VALOR_DESCONTO, 0)) peso_sem_tributos
		${sql} ${COMUNS}
		GROUP BY MP.CHAVE_MVTO, TRIM(MP.CFOP), TRIM(MP.CST), MP.ALIQ_ICMS`, repl);
}

async function lerServicos(f) {
	const { sql, repl } = notasSql(f, `JOIN mvto_servicos${sufixo(f)} MS ON MS.CHAVE_MVTO = N.CODIGO
	LEFT JOIN mvto_tributos${sufixo(f)} B ON B.CHAVE_MVTO = MS.CHAVE_MVTO AND B.ITEM = MS.ITEM AND B.PROD_SERV = 'S'`);
	return consultar(`SELECT MS.CHAVE_MVTO nota, TRIM(MS.CFOP) cfop, MS.ALIQ_ISS aliquota, SUM(MS.TOTAL - MS.VALOR_DESCONTO) total,
			SUM(COALESCE(B.VALOR_ISS, 0)) iss, SUM(COALESCE(B.VALOR_PIS, 0)) pis, SUM(COALESCE(B.VALOR_COFINS, 0)) cofins,
			SUM(B.CHAVE_MVTO IS NULL) sem_tributos, SUM(IF(B.CHAVE_MVTO IS NULL, MS.TOTAL - MS.VALOR_DESCONTO, 0)) peso_sem_tributos
		${sql} ${COMUNS}
		GROUP BY MS.CHAVE_MVTO, TRIM(MS.CFOP), MS.ALIQ_ISS`, repl);
}

async function lerConhecimentos(f) {
	const { sql, repl } = notasSql(f, "JOIN mvto_cte MC ON MC.CHAVE_MVTO = N.CODIGO AND MC.TIPO = 'P'");
	return consultar(`SELECT MC.CHAVE_MVTO nota, MIN(NULLIF(TRIM(MC.CST), '')) cst, MAX(MC.ALIQ_ICMS) aliquota
		${sql} AND (S.MODELO = '57' OR T.TIPO = 'H')
		GROUP BY MC.CHAVE_MVTO`, repl);
}

/**
 * Rateio dos impostos da nota nos grupos de itens sem mvto_tributos: para cada imposto, o que falta nos itens para
 * chegar ao valor da nota é dividido entre os grupos sem impostos (que aceitam aquele imposto) pelo valor de cada um.
 * Devolve true se algo foi rateado.
 */
function ratear(nota, grupos) {
	let rateou = false;
	const campos = [...RATEIO_PRODUTOS, ...RATEIO_SERVICOS, ...RATEIO_AMBOS];
	for (const campo of campos) {
		const aceita = (g) => g.semTributos > 0 && (RATEIO_AMBOS.includes(campo)
			|| (g.origem === 'produtos' && RATEIO_PRODUTOS.includes(campo)) || (g.origem === 'servicos' && RATEIO_SERVICOS.includes(campo)));
		const alvos = grupos.filter(aceita);
		if (!alvos.length) continue;
		const falta = n(nota[campo]) - grupos.reduce((s, g) => s + n(g[campo]), 0);
		if (!(falta > 0.004)) continue;
		const peso = alvos.reduce((s, g) => s + g.pesoSemTributos, 0);
		if (!(peso > 0)) continue;
		for (const g of alvos) {
			g[campo] = n(g[campo]) + falta * (g.pesoSemTributos / peso);
			g.rateio = true;
		}
		rateou = true;
	}
	return rateou;
}

/** Linha com os valores do cabeçalho da nota (CT-e, complemento e nota sem itens). */
function linhaDoCabecalho(nf, origem, extra = {}) {
	const base = n(nf.base_icms);
	return {
		origem,
		cfop: nf.cfop || '',
		cst: extra.cst || '',
		aliquota: extra.aliquota !== undefined && extra.aliquota !== null ? n(extra.aliquota) : (base > 0 ? r2((n(nf.icms) / base) * 100) : 0),
		valor_contabil: n(nf.total_nf),
		base_icms: base,
		icms: n(nf.icms),
		base_st: n(nf.base_st),
		st: n(nf.st),
		ipi: n(nf.ipi),
		pis: n(nf.pis),
		cofins: n(nf.cofins),
		fcp: n(nf.fcp),
		fcp_st: n(nf.fcp_st),
		iss: n(nf.iss),
		rateio: false,
	};
}

/** Chave e rótulo do grupo da linha, conforme o agrupamento escolhido. */
function grupoDaLinha(l, agrupar) {
	if (agrupar === 'data') return { chave: l.data || '', rotulo: l.data ? dataBr(l.data) : 'Sem data' };
	if (agrupar === 'uf') return { chave: l.uf || '', rotulo: l.uf || 'Sem UF' };
	if (agrupar === 'cfop') return { chave: l.cfop || '', rotulo: l.cfop || 'Sem CFOP' };
	if (agrupar === 'natureza') return { chave: (l.natureza || '').toLowerCase(), rotulo: l.natureza || 'Sem natureza da operação' };
	return { chave: '', rotulo: '' };
}

const cmpTexto = (a, b) => String(a || '').localeCompare(String(b || ''), 'pt-BR', { numeric: true });
const cmpCfop = (a, b) => Number(soDigitos(a) || 0) - Number(soDigitos(b) || 0) || cmpTexto(a, b);

/** Todas as linhas do livro (com os filtros, sem a busca), na ordem do livro. */
async function linhasDoLivro(f) {
	const [notas, produtos, servicos, conhecimentos] = await Promise.all([lerNotas(f), lerProdutos(f), lerServicos(f), lerConhecimentos(f)]);
	const porNota = new Map();
	const empurrar = (nota, g) => {
		if (!porNota.has(nota)) porNota.set(nota, []);
		porNota.get(nota).push(g);
	};
	for (const p of produtos) {
		empurrar(Number(p.nota), {
			origem: 'produtos', cfop: p.cfop || '', cst: p.cst || '', aliquota: n(p.aliquota),
			mercadorias: n(p.mercadorias), acessorias: n(p.acessorias), iss: 0,
			base_icms: n(p.base_icms), icms: n(p.icms), base_st: n(p.base_st), st: n(p.st), ipi: n(p.ipi), pis: n(p.pis),
			cofins: n(p.cofins), fcp: n(p.fcp), fcp_st: n(p.fcp_st),
			semTributos: n(p.sem_tributos), pesoSemTributos: n(p.peso_sem_tributos), rateio: false,
		});
	}
	for (const s of servicos) {
		empurrar(Number(s.nota), {
			origem: 'servicos', cfop: s.cfop || '', cst: '', aliquota: n(s.aliquota), mercadorias: n(s.total), acessorias: 0,
			base_icms: 0, icms: 0, base_st: 0, st: 0, ipi: 0, fcp: 0, fcp_st: 0, iss: n(s.iss), pis: n(s.pis), cofins: n(s.cofins),
			semTributos: n(s.sem_tributos), pesoSemTributos: n(s.peso_sem_tributos), rateio: false,
		});
	}
	const cte = new Map(conhecimentos.map((c) => [Number(c.nota), c]));

	const linhas = [];
	const divergentes = [];
	let notasRateadas = 0;
	for (const nf of notas) {
		const nota = Number(nf.nota);
		const comum = {
			nota,
			numero: nf.numero === null ? '' : String(nf.numero),
			serie: nf.serie || '',
			modelo: nf.modelo || '',
			data: nf.data,
			emissao: nf.emissao,
			cli_for: nf.cli_for || '',
			pessoa_codigo: Number(nf.pessoa_codigo) || 0,
			pessoa: nf.pessoa || '',
			uf: nf.uf || '',
			natureza: nf.natureza || '',
			cancelada: nf.cancelada === 'S' || nf.sit_nfe === 'C' || nf.sit_nfse === 'C',
		};
		let proprias;
		if (nf.modelo === '57' || nf.tipo === 'H') {
			const c = cte.get(nota) || {};
			proprias = [linhaDoCabecalho(nf, 'conhecimento', { cst: c.cst || '', aliquota: c.aliquota })];
		} else if (nf.tipo === 'L') {
			proprias = [linhaDoCabecalho(nf, 'complemento')];
		} else {
			const grupos = porNota.get(nota) || [];
			if (!grupos.length) proprias = [linhaDoCabecalho(nf, 'cabecalho')];
			else {
				if (ratear(nf, grupos)) notasRateadas += 1;
				proprias = grupos.map((g) => ({
					origem: g.origem, cfop: g.cfop, cst: g.cst, aliquota: g.aliquota,
					valor_contabil: g.mercadorias + g.acessorias + g.ipi + g.st + g.fcp_st,
					base_icms: g.base_icms, icms: g.icms, base_st: g.base_st, st: g.st, ipi: g.ipi, pis: g.pis, cofins: g.cofins,
					fcp: g.fcp, fcp_st: g.fcp_st, iss: g.iss, rateio: g.rateio,
				}));
				// Itens que não fecham com o total da nota (impostos ou despesas só no cabeçalho, retenções): o livro segue
				// os itens e a tela avisa, para conferir a nota
				const soma = proprias.reduce((t, p) => t + p.valor_contabil, 0);
				if (Math.abs(soma - n(nf.total_nf)) > 0.05) {
					divergentes.push({ nota, numero: comum.numero, serie: comum.serie, data: comum.data, pessoa: comum.pessoa, total_nf: r2(nf.total_nf), soma_itens: r2(soma) });
				}
			}
		}
		for (const p of proprias) {
			if (f.suprimir && CFOPS_SUPRIMIR.includes(soDigitos(p.cfop))) {
				p.base_icms = 0;
				p.icms = 0;
			}
			p.outras = p.valor_contabil - p.base_icms;
			linhas.push({ ...comum, ...p, ...arredondar(p) });
		}
	}

	const doCfop = f.cfop ? linhas.filter((l) => soDigitos(l.cfop) === soDigitos(f.cfop)) : linhas;
	for (const l of doCfop) {
		const g = grupoDaLinha(l, f.agrupar);
		l.grupo = g.chave;
		l.grupo_rotulo = g.rotulo;
	}
	doCfop.sort((a, b) => (f.agrupar === 'cfop' ? cmpCfop(a.grupo, b.grupo) : cmpTexto(a.grupo, b.grupo))
		|| cmpTexto(a.data, b.data) || cmpTexto(a.serie, b.serie) || Number(a.numero || 0) - Number(b.numero || 0) || a.nota - b.nota
		|| cmpCfop(a.cfop, b.cfop) || cmpTexto(a.cst, b.cst) || a.aliquota - b.aliquota);
	return { linhas: doCfop, notasRateadas, divergentes };
}

/** Busca: número da nota, nome do cliente/fornecedor, CFOP ou natureza da operação. */
function buscar(linhas, busca) {
	const t = texto(busca).toLowerCase();
	if (!t) return linhas;
	const digitos = soDigitos(t);
	const soNumero = /^[\d.\s/-]+$/.test(t);
	return linhas.filter((l) => (digitos && (String(l.numero).startsWith(digitos) || soDigitos(l.cfop).startsWith(digitos)))
		|| (!soNumero && (String(l.pessoa).toLowerCase().includes(t) || String(l.natureza).toLowerCase().includes(t))));
}

/** Descrição do CFOP em regras_cfop pelo sentido e pelos três últimos dígitos (como a Apuração do ICMS). */
async function descricoesCfop(cfops) {
	const chaves = new Map();
	for (const cfop of cfops) {
		const d = soDigitos(cfop);
		if (d.length >= 4) chaves.set(cfop, { entSai: ['1', '2', '3'].includes(d.charAt(0)) ? 'E' : 'S', codigo: d.slice(-3) });
	}
	const codigos = [...new Set([...chaves.values()].map((c) => c.codigo))];
	const descricoes = new Map();
	if (codigos.length) {
		const linhas = await consultar(`SELECT ENT_SAI ent_sai, CFOP cfop, TRIM(DESCRICAO) descricao FROM ${bancoEmpresa.banco('publico')}.regras_cfop
			WHERE CFOP IN (:codigos) ORDER BY CODIGO`, { codigos });
		for (const l of linhas) {
			const chave = `${l.ent_sai}${l.cfop}`;
			if (l.descricao && !descricoes.has(chave)) descricoes.set(chave, l.descricao);
		}
	}
	const resultado = {};
	for (const [cfop, c] of chaves) resultado[cfop] = descricoes.get(`${c.entSai}${c.codigo}`) || '';
	return resultado;
}

/** Soma das linhas por chave (resumos e grupos); só as notas não canceladas. */
function agregar(linhas, chave, campos) {
	const mapa = new Map();
	for (const l of linhas) {
		if (l.cancelada) continue;
		const k = chave(l);
		if (!mapa.has(k)) mapa.set(k, { ...campos(l), notas: new Set(), ...somaVazia() });
		const s = mapa.get(k);
		somar(s, l);
		s.notas.add(l.nota);
	}
	return [...mapa.values()].map((s) => ({ ...s, ...arredondar(s), notas: s.notas.size }));
}

async function resumos(linhas) {
	const porCfop = agregar(linhas, (l) => l.cfop, (l) => ({ cfop: l.cfop })).sort((a, b) => cmpCfop(a.cfop, b.cfop));
	const descricoes = await descricoesCfop(porCfop.map((r) => r.cfop));
	for (const r of porCfop) r.descricao = descricoes[r.cfop] || '';
	const ordemCst = (a, b) => cmpTexto(a.cst, b.cst) || cmpCfop(a.cfop, b.cfop) || a.aliquota - b.aliquota;
	const porCst = agregar(linhas, (l) => `${l.cst}|${l.cfop}|${l.aliquota}`, (l) => ({ cst: l.cst, cfop: l.cfop, aliquota: l.aliquota })).sort(ordemCst);
	const porUf = agregar(linhas, (l) => `${l.uf}|${l.cst}|${l.cfop}|${l.aliquota}`, (l) => ({ uf: l.uf, cst: l.cst, cfop: l.cfop, aliquota: l.aliquota }))
		.sort((a, b) => cmpTexto(a.uf, b.uf) || ordemCst(a, b));
	return { cfop: porCfop, cst: porCst, uf: porUf };
}

function paginar(q) {
	if (sim(q.todos)) return { limite: Infinity, offset: 0 };
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), MAX_PAGINA);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	return { limite, offset };
}

/**
 * GET /contabil_livro_fiscal/:livro (E ou S) — o livro do período: linhas (paginadas, ou todas com todos=1), totais,
 * canceladas à parte, subtotais do agrupamento e os resumos por CFOP, por CST + CFOP + alíquota e por UF.
 */
async function consultar_(req, livro, q = {}) {
	const f = await lerFiltros(req, q, livro);
	const [{ linhas: todas, notasRateadas, divergentes }, espelho] = await Promise.all([linhasDoLivro(f), conferirEspelho(f)]);
	const linhas = buscar(todas, f.texto);

	const totais = somaVazia();
	const canceladas = { notas: new Set(), valor_contabil: 0, icms: 0, st: 0 };
	const notas = new Set();
	for (const l of linhas) {
		if (l.cancelada) {
			canceladas.notas.add(l.nota);
			canceladas.valor_contabil += l.valor_contabil;
			canceladas.icms += l.icms;
			canceladas.st += l.st;
		} else {
			somar(totais, l);
			notas.add(l.nota);
		}
	}
	const grupos = f.agrupar === 'nenhum' ? [] : agregar(linhas, (l) => l.grupo, (l) => ({ chave: l.grupo, rotulo: l.grupo_rotulo }));
	const ordemGrupo = new Map();
	linhas.forEach((l) => { if (!ordemGrupo.has(l.grupo)) ordemGrupo.set(l.grupo, ordemGrupo.size); });
	grupos.sort((a, b) => ordemGrupo.get(a.chave) - ordemGrupo.get(b.chave));

	const { limite, offset } = paginar(q);
	return {
		livro: f.livro,
		livro_nome: LIVROS[f.livro].nome,
		titulo: LIVROS[f.livro].titulo,
		pessoa_rotulo: LIVROS[f.livro].pessoa,
		empresa: f.empresa,
		periodo: { inicio: f.inicio, fim: f.fim },
		periodo_texto: `${dataBr(f.inicio)} a ${dataBr(f.fim)}`,
		numero: f.numero,
		origem: f.origem,
		origem_nome: ORIGENS[f.origem],
		espelho,
		filtros: {
			origem: f.origem,
			origem_nome: ORIGENS[f.origem],
			cfop: f.cfop,
			series: f.series,
			situacoes: f.situacoes,
			situacoes_texto: f.situacoes.map((s) => SITUACOES[s]).join(', '),
			suprimir: f.suprimir,
			agrupar: f.agrupar,
			agrupar_nome: AGRUPAMENTOS[f.agrupar],
			texto: f.texto,
		},
		total: linhas.length,
		notas: notas.size,
		notas_rateadas: notasRateadas,
		// Notas cujos itens não somam o total da nota (até 100, por data e número)
		notas_divergentes: divergentes.length,
		divergentes: divergentes.sort((a, b) => cmpTexto(a.data, b.data) || Number(a.numero || 0) - Number(b.numero || 0)).slice(0, 100),
		totais: arredondar(totais),
		canceladas: f.canceladas
			? { notas: canceladas.notas.size, valor_contabil: r2(canceladas.valor_contabil), icms: r2(canceladas.icms), st: r2(canceladas.st) }
			: null,
		grupos,
		resumos: await resumos(linhas),
		data: limite === Infinity ? linhas : linhas.slice(offset, offset + limite),
	};
}

/** GET /contabil_livro_fiscal/opcoes — empresas liberadas, situações, agrupamentos e o período inicial (mês anterior). */
async function opcoes(req) {
	const cond = await filiais.condicao(req, 'e.FILIAL');
	const empresas = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome
		FROM empresas e WHERE e.FILIAL > 0 ${cond} ORDER BY e.FILIAL`, {});
	const h = hoje();
	const [ano, mes] = h.split('-').map(Number);
	const anterior = mes === 1 ? `${ano - 1}-12` : `${ano}-${String(mes - 1).padStart(2, '0')}`;
	return {
		empresas: empresas.map((e) => {
			const nome = e.nome ? String(e.nome).trim() : '';
			return { valor: Number(e.filial), texto: `${e.filial}${nome ? ` - ${nome}` : ''}` };
		}),
		filial_inicial: empresas.length ? Number(empresas[0].filial) : 0,
		situacoes: Object.entries(SITUACOES).map(([valor, t]) => ({ valor, texto: t, padrao: SITUACOES_PADRAO.includes(valor) })),
		agrupamentos: Object.entries(AGRUPAMENTOS).map(([valor, t]) => ({ valor, texto: t })),
		origens: Object.entries(ORIGENS).map(([valor, t]) => ({ valor, texto: t, padrao: valor === 'espelho' })),
		hoje: h,
		inicio_inicial: `${anterior}-01`,
		fim_inicial: somarDias(`${h.slice(0, 7)}-01`, -1),
	};
}

/** GET /contabil_livro_fiscal/series?filial= — séries da empresa que geram livro fiscal. */
async function seriesDaEmpresa(req, q = {}) {
	const problemas = [];
	const empresa = await lerEmpresa(req, q.filial, problemas);
	if (problemas.length) throw new ErroLivro('invalido', problemas.join(' '), problemas);
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(MODELO) modelo FROM series
		WHERE FILIAL = :filial AND GERAR = 'S' ORDER BY NOME, CODIGO`, { filial: empresa.filial });
	return {
		data: linhas.map((s) => ({
			valor: Number(s.codigo),
			texto: `${String(s.codigo).padStart(3, '0')} - ${s.nome || 'Sem nome'}${s.modelo ? ` (modelo ${s.modelo})` : ''}`,
		})),
	};
}

module.exports = {
	ErroLivro, LIVROS, SITUACOES, AGRUPAMENTOS, ORIGENS,
	lerFiltros, linhasDoLivro, buscar, resumos, consultar: consultar_, opcoes, seriesDaEmpresa, ratear, normalizarCfop, lerEmpresa,
};
