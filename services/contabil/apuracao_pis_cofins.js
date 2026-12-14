const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');
const fiscal = require('./apuracao_fiscal');

/*
 * Contábil e Escrita > Relatórios gerenciais > Apuração do PIS/PASEP e da COFINS (SAX desktop:
 * CONTABIL/ApuracaoPisPasep.pas, menus "Apuração PIS/PASEP" e "Apuração COFINS", que mostravam um imposto de cada
 * vez). Só leitura. Decisões aprovadas em 12/12/2026.
 *
 * Itens considerados (como o desktop, BuscarDados): itens de produto das notas (mvto_produtos TIPO F; o desktop não
 * filtrava o tipo) não canceladas, de série que gera livro fiscal (series.GERAR = 'S'), da transação de entrada ou de
 * saída escolhida (transacoes.ENT_SAI); período pela data de emissão nas saídas e pela data de entrada nas entradas.
 * Filtros opcionais de transações e séries (FILIAL/CODIGO). Empresa: uma, ou todas as liberadas ao usuário.
 *
 * Valores: CST e alíquota do item (mvto_produtos); base e valor de mvto_tributos (PROD_SERV = 'P'); sem a base do
 * imposto, a base combinada BASE_PIS_COFINS (como a NF-e). Item com alíquota e sem linha em mvto_tributos entra com zero e
 * a resposta diz quantos são (não há total de PIS/COFINS no cabeçalho da nota para ratear). Serviços não entram (decisão 6).
 *
 * Agrupamento por CST (o par CST do PIS + CST da COFINS; o desktop ordenava pelo CST do PIS e quebrava os grupos da
 * COFINS) ou por CFOP. Os totais não levam alíquota nem o total dos produtos da nota (o desktop repetia esse total em
 * cada item).
 */

const TIPOS = { S: 'Saídas', E: 'Entradas' };
const AGRUPAMENTOS = { cst: 'CST', cfop: 'CFOP' };
const MAX_DIAS = 366;
const MAX_PAGINA = 500;

/** Tabela de CST do PIS e da COFINS (iguais para os dois impostos). */
const CSTS = {
	'01': 'Operação tributável com alíquota básica',
	'02': 'Operação tributável com alíquota diferenciada',
	'03': 'Operação tributável com alíquota por unidade de medida de produto',
	'04': 'Operação tributável monofásica - revenda a alíquota zero',
	'05': 'Operação tributável por substituição tributária',
	'06': 'Operação tributável a alíquota zero',
	'07': 'Operação isenta da contribuição',
	'08': 'Operação sem incidência da contribuição',
	'09': 'Operação com suspensão da contribuição',
	'49': 'Outras operações de saída',
	'50': 'Crédito: vinculada exclusivamente a receita tributada no mercado interno',
	'51': 'Crédito: vinculada exclusivamente a receita não tributada no mercado interno',
	'52': 'Crédito: vinculada exclusivamente a receita de exportação',
	'53': 'Crédito: vinculada a receitas tributadas e não tributadas no mercado interno',
	'54': 'Crédito: vinculada a receitas tributadas no mercado interno e de exportação',
	'55': 'Crédito: vinculada a receitas não tributadas no mercado interno e de exportação',
	'56': 'Crédito: vinculada a receitas tributadas e não tributadas no mercado interno e de exportação',
	'60': 'Crédito presumido: vinculada exclusivamente a receita tributada no mercado interno',
	'61': 'Crédito presumido: vinculada exclusivamente a receita não tributada no mercado interno',
	'62': 'Crédito presumido: vinculada exclusivamente a receita de exportação',
	'63': 'Crédito presumido: vinculada a receitas tributadas e não tributadas no mercado interno',
	'64': 'Crédito presumido: vinculada a receitas tributadas no mercado interno e de exportação',
	'65': 'Crédito presumido: vinculada a receitas não tributadas no mercado interno e de exportação',
	'66': 'Crédito presumido: vinculada a receitas tributadas e não tributadas no mercado interno e de exportação',
	'67': 'Crédito presumido: outras operações',
	'70': 'Aquisição sem direito a crédito',
	'71': 'Aquisição com isenção',
	'72': 'Aquisição com suspensão',
	'73': 'Aquisição a alíquota zero',
	'74': 'Aquisição sem incidência da contribuição',
	'75': 'Aquisição por substituição tributária',
	'98': 'Outras operações de entrada',
	'99': 'Outras operações',
};

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? parseInt(v, 10) : NaN);
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const soDigitos = (v) => texto(v).replace(/\D/g, '');
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** CST com dois dígitos quando numérico ("1" → "01"), para a descrição e a exibição. */
const cstNormal = (v) => (/^\d{1,2}$/.test(texto(v)) ? texto(v).padStart(2, '0') : texto(v));
const descricaoCst = (v) => CSTS[cstNormal(v)] || '';

/** Lista "1/5,1/7" (FILIAL/CODIGO) validada; acrescenta o problema na lista quando algum valor não serve. */
function lerPares(valor, nome, problemas) {
	const partes = (Array.isArray(valor) ? valor : texto(valor).split(',')).map(texto).filter(Boolean);
	const invalidos = partes.filter((p) => !/^\d{1,4}\/\d{1,6}$/.test(p));
	if (invalidos.length) problemas.push(`${nome} inválidas: ${invalidos.slice(0, 5).join(', ')}.`);
	return [...new Set(partes.filter((p) => !invalidos.includes(p)).map((p) => p.split('/').map(Number).join('/')))];
}

async function lerFiltros(req, q) {
	const problemas = [];
	let empresa = null;
	const filial = texto(q.filial) === '' ? 0 : inteiro(q.filial);
	if (Number.isNaN(filial)) problemas.push('Empresa inválida.');
	else if (filial > 0) {
		const [e] = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome, TRIM(e.RAZAO_SOCIAL) razao_social,
			TRIM(e.CNPJ) cnpj FROM empresas e WHERE e.FILIAL = :filial`, { filial });
		if (!e) problemas.push(`A empresa ${filial} não existe.`);
		else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
		else empresa = { filial: Number(e.filial), nome: e.nome ? String(e.nome).trim() : '', razao_social: e.razao_social || '', cnpj: e.cnpj || '' };
	}
	const inicio = fiscal.lerData(q.inicio);
	const fim = fiscal.lerData(q.fim);
	if (!inicio) problemas.push('Informe a data inicial do período.');
	if (!fim) problemas.push('Informe a data final do período.');
	if (inicio && fim && inicio > fim) problemas.push('A data inicial não pode ser posterior à data final.');
	if (inicio && fim && inicio <= fim && (Date.parse(fim) - Date.parse(inicio)) / 86400000 > MAX_DIAS) {
		problemas.push('O período pode ter no máximo um ano.');
	}
	const tipo = TIPOS[texto(q.tipo).toUpperCase()] ? texto(q.tipo).toUpperCase() : 'S';
	const agrupar = AGRUPAMENTOS[texto(q.agrupar).toLowerCase()] ? texto(q.agrupar).toLowerCase() : 'cst';
	const transacoes = lerPares(q.transacoes, 'Transações', problemas);
	const series = lerPares(q.series, 'Séries', problemas);
	if (problemas.length) throw new fiscal.ErroApuracao('invalido', problemas.join(' '), problemas);
	return { empresa, filial: empresa ? empresa.filial : 0, inicio, fim, tipo, agrupar, transacoes, series };
}

const BASE_PIS = 'IF(COALESCE(TB.BASE_PIS, 0) <> 0, TB.BASE_PIS, COALESCE(TB.BASE_PIS_COFINS, 0))';
const BASE_COFINS = 'IF(COALESCE(TB.BASE_COFINS, 0) <> 0, TB.BASE_COFINS, COALESCE(TB.BASE_PIS_COFINS, 0))';
const CST_PIS = "COALESCE(TRIM(MP.CST_PIS), '')";
const CST_COFINS = "COALESCE(TRIM(MP.CST_COFINS), '')";
const CFOP = "COALESCE(TRIM(MP.CFOP), '')";
/** Item com alíquota de PIS ou de COFINS e sem a linha de impostos (mvto_tributos): o valor fica zero na apuração. */
const SEM_TRIBUTOS = '(TB.CHAVE_MVTO IS NULL AND (COALESCE(MP.ALIQ_PIS, 0) > 0 OR COALESCE(MP.ALIQ_COFINS, 0) > 0))';

/** FROM + WHERE dos itens da apuração (apelidos N, S, T, MP e TB), com os parâmetros. */
async function consultaItens(req, f, joinExtra = '') {
	const data = f.tipo === 'S' ? 'N.DATA_EMISSAO' : 'N.DATA_SAIDA_ENTRADA';
	const repl = { inicio: f.inicio, fim: f.fim, ent_sai: f.tipo };
	let where = `N.CANCELADA = 'N' AND S.GERAR = 'S' AND T.ENT_SAI = :ent_sai AND ${data} >= :inicio AND ${data} <= :fim`;
	if (f.filial) {
		where += ' AND N.FILIAL = :filial';
		repl.filial = f.filial;
	} else {
		where += await filiais.condicao(req, 'N.FILIAL');
	}
	if (f.transacoes.length) {
		where += " AND CONCAT(N.FILIAL, '/', N.TRANSACAO) IN (:transacoes)";
		repl.transacoes = f.transacoes;
	}
	if (f.series.length) {
		where += " AND CONCAT(N.FILIAL, '/', N.SERIE) IN (:series)";
		repl.series = f.series;
	}
	return {
		data,
		repl,
		from: `FROM cad_nf N
	JOIN series S ON S.CODIGO = N.SERIE
	JOIN transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
	JOIN mvto_produtos MP ON MP.CHAVE_MVTO = N.CODIGO AND MP.TIPO = 'F'
	LEFT JOIN mvto_tributos TB ON TB.CHAVE_MVTO = MP.CHAVE_MVTO AND TB.ITEM = MP.ITEM AND TB.PROD_SERV = 'P'
	${joinExtra}
	WHERE ${where}`,
	};
}

/** Condição de um grupo (chave "CST do PIS|CST da COFINS" ou CFOP). */
function condicaoGrupo(f, grupo, repl) {
	if (f.agrupar === 'cfop') {
		repl.grupo_cfop = grupo;
		return ` AND ${CFOP} = :grupo_cfop`;
	}
	const [pis, cofins = ''] = String(grupo).split('|');
	repl.grupo_pis = pis;
	repl.grupo_cofins = cofins;
	return ` AND ${CST_PIS} = :grupo_pis AND ${CST_COFINS} = :grupo_cofins`;
}

const somaVazia = () => ({ total: 0, base_pis: 0, valor_pis: 0, base_cofins: 0, valor_cofins: 0 });
const CAMPOS = Object.keys(somaVazia());

/** Rótulo do período, da empresa e do tipo, para a tela e os relatórios. */
function descricaoFiltros(f) {
	return {
		empresa: f.empresa,
		empresa_texto: f.empresa ? `${f.empresa.filial}${f.empresa.nome ? ` - ${f.empresa.nome}` : ''}` : 'Todas as empresas liberadas',
		periodo: { inicio: f.inicio, fim: f.fim },
		periodo_texto: `${dataBr(f.inicio)} até ${dataBr(f.fim)}`,
		data_texto: f.tipo === 'S' ? 'data de emissão' : 'data de entrada',
		tipo: f.tipo,
		tipo_nome: TIPOS[f.tipo],
		agrupar: f.agrupar,
		agrupar_nome: AGRUPAMENTOS[f.agrupar],
		transacoes: f.transacoes,
		series: f.series,
	};
}

/**
 * GET /contabil_apuracao_pis_cofins — itens somados por CST (PIS + COFINS) ou por CFOP: total dos itens, base e valor
 * de cada imposto, quantidade de notas e de itens, e os itens sem impostos gravados.
 */
async function consultar_(req, q = {}) {
	const f = await lerFiltros(req, q);
	const c = await consultaItens(req, f);
	const chave = f.agrupar === 'cfop' ? CFOP : `CONCAT(${CST_PIS}, '|', ${CST_COFINS})`;
	const linhas = await consultar(`SELECT ${chave} grupo, MIN(${CST_PIS}) cst_pis, MIN(${CST_COFINS}) cst_cofins, MIN(${CFOP}) cfop,
			MIN(MP.ALIQ_PIS) aliq_pis_min, MAX(MP.ALIQ_PIS) aliq_pis_max, MIN(MP.ALIQ_COFINS) aliq_cofins_min, MAX(MP.ALIQ_COFINS) aliq_cofins_max,
			SUM(MP.TOTAL) total, SUM(${BASE_PIS}) base_pis, SUM(COALESCE(TB.VALOR_PIS, 0)) valor_pis,
			SUM(${BASE_COFINS}) base_cofins, SUM(COALESCE(TB.VALOR_COFINS, 0)) valor_cofins,
			COUNT(*) itens, COUNT(DISTINCT N.CODIGO) notas, SUM(${SEM_TRIBUTOS}) sem_tributos
		${c.from}
		GROUP BY ${chave}`, c.repl);

	const descricoes = f.agrupar === 'cfop' ? await fiscal.descricoesCfop(linhas.map((l) => texto(l.grupo))) : {};
	const aliquota = (min, max) => (n(min) === n(max) ? n(min) : null);
	const data = linhas.map((l) => {
		const grupo = texto(l.grupo);
		const cstPis = cstNormal(l.cst_pis);
		const cstCofins = cstNormal(l.cst_cofins);
		let descricao;
		if (f.agrupar === 'cfop') descricao = descricoes[grupo] || '';
		else if (cstPis === cstCofins) descricao = descricaoCst(cstPis);
		else descricao = [descricaoCst(cstPis) && `PIS: ${descricaoCst(cstPis)}`, descricaoCst(cstCofins) && `COFINS: ${descricaoCst(cstCofins)}`].filter(Boolean).join(' · ');
		return {
			grupo,
			cst_pis: f.agrupar === 'cst' ? cstPis : '',
			cst_cofins: f.agrupar === 'cst' ? cstCofins : '',
			cfop: f.agrupar === 'cfop' ? grupo : '',
			descricao,
			aliq_pis: aliquota(l.aliq_pis_min, l.aliq_pis_max),
			aliq_cofins: aliquota(l.aliq_cofins_min, l.aliq_cofins_max),
			total: r2(l.total), base_pis: r2(l.base_pis), valor_pis: r2(l.valor_pis), base_cofins: r2(l.base_cofins), valor_cofins: r2(l.valor_cofins),
			itens: Number(l.itens) || 0, notas: Number(l.notas) || 0, sem_tributos: Number(l.sem_tributos) || 0,
		};
	}).sort((a, b) => (f.agrupar === 'cfop'
		? Number(soDigitos(a.cfop) || 0) - Number(soDigitos(b.cfop) || 0) || a.cfop.localeCompare(b.cfop)
		: a.cst_pis.localeCompare(b.cst_pis, 'pt-BR', { numeric: true }) || a.cst_cofins.localeCompare(b.cst_cofins, 'pt-BR', { numeric: true })));

	const totais = data.reduce((s, l) => {
		for (const campo of CAMPOS) s[campo] += l[campo];
		s.itens += l.itens;
		s.sem_tributos += l.sem_tributos;
		return s;
	}, { ...somaVazia(), itens: 0, sem_tributos: 0 });
	for (const campo of CAMPOS) totais[campo] = r2(totais[campo]);

	const [contagem] = await consultar(`SELECT COUNT(DISTINCT N.CODIGO) notas,
			COUNT(DISTINCT IF(${SEM_TRIBUTOS}, N.CODIGO, NULL)) notas_sem_tributos ${c.from}`, c.repl);

	return {
		...descricaoFiltros(f),
		total: data.length,
		totais: { ...totais, notas: Number(contagem && contagem.notas) || 0 },
		itens_sem_tributos: totais.sem_tributos,
		notas_sem_tributos: Number(contagem && contagem.notas_sem_tributos) || 0,
		data,
	};
}

function paginar(q) {
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), MAX_PAGINA);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	return { limite, offset };
}

/**
 * GET /contabil_apuracao_pis_cofins/itens — itens da apuração (todos, ou só os de um grupo), um por linha como o
 * relatório do desktop: nota, produto, NCM, CFOP, CSTs, bases, alíquotas e valores. Paginados (até 500).
 */
async function itens(req, q = {}) {
	const f = await lerFiltros(req, q);
	const pub = bancoEmpresa.banco('publico');
	const c = await consultaItens(req, f, `LEFT JOIN ${pub}.cad_prod P ON P.CODIGO = MP.PRODUTO
	LEFT JOIN ${pub}.class_fiscal CF ON CF.CODIGO = P.CLASS_FISCAL`);
	const repl = { ...c.repl };
	let extra = '';
	if (q.grupo !== undefined) extra = condicaoGrupo(f, texto(q.grupo), repl);
	const { limite, offset } = paginar(q);
	const [contagem] = await consultar(`SELECT COUNT(*) total ${c.from}${extra}`, repl);
	const chave = f.agrupar === 'cfop' ? CFOP : `CONCAT(${CST_PIS}, '|', ${CST_COFINS})`;
	const linhas = await consultar(`SELECT ${chave} grupo, N.CODIGO nota, N.FILIAL filial, MP.ITEM item, MP.PRODUTO produto, TRIM(P.DESCRICAO) descricao,
			NULLIF(TRIM(CF.NCM), '') ncm, ${CFOP} cfop, ${CST_PIS} cst_pis, ${CST_COFINS} cst_cofins,
			MP.ALIQ_PIS aliq_pis, MP.ALIQ_COFINS aliq_cofins, MP.TOTAL total,
			${BASE_PIS} base_pis, COALESCE(TB.VALOR_PIS, 0) valor_pis, ${BASE_COFINS} base_cofins, COALESCE(TB.VALOR_COFINS, 0) valor_cofins,
			${SEM_TRIBUTOS} sem_tributos, N.TOTAL_NF total_nf, N.TOTAL_PRODUTOS total_produtos, TRIM(N.CHAVE_NFE) chave_nfe,
			TRIM(S.MODELO) modelo
		${c.from}${extra}
		ORDER BY ${c.data}, N.NUMERO_NF, N.CODIGO, MP.ITEM
		LIMIT :limite OFFSET :offset`, { ...repl, limite, offset });
	const dados = await fiscal.dadosDasNotas([...new Set(linhas.map((l) => Number(l.nota)))]);
	return {
		...descricaoFiltros(f),
		grupo: q.grupo === undefined ? null : texto(q.grupo),
		total: Number(contagem && contagem.total) || 0,
		data: linhas.map((l) => {
			const nota = dados.get(Number(l.nota)) || {};
			return {
				grupo: texto(l.grupo), nota: Number(l.nota), filial: Number(l.filial) || 0, numero: nota.numero || '', serie: nota.serie || '', modelo: l.modelo || '',
				data: nota.data || null, emissao: nota.emissao || null, pessoa: nota.pessoa || '', transacao: nota.transacao || '',
				chave_nfe: l.chave_nfe || '', total_nf: r2(l.total_nf), total_produtos: r2(l.total_produtos),
				item: Number(l.item) || 0, produto: Number(l.produto) || 0, descricao: l.descricao || '', ncm: l.ncm || '',
				cfop: l.cfop || '', cst_pis: cstNormal(l.cst_pis), cst_cofins: cstNormal(l.cst_cofins),
				aliq_pis: n(l.aliq_pis), aliq_cofins: n(l.aliq_cofins), total: r2(l.total),
				base_pis: r2(l.base_pis), valor_pis: r2(l.valor_pis), base_cofins: r2(l.base_cofins), valor_cofins: r2(l.valor_cofins),
				sem_tributos: Number(l.sem_tributos) === 1,
			};
		}),
	};
}

/** GET /contabil_apuracao_pis_cofins/opcoes — empresas liberadas, transações e séries delas e o período inicial. */
async function opcoes(req) {
	const condEmpresa = await filiais.condicao(req, 'e.FILIAL');
	const empresas = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome
		FROM empresas e WHERE e.FILIAL > 0 ${condEmpresa} ORDER BY e.FILIAL`, {});
	const condTransacao = await filiais.condicao(req, 'FILIAL');
	const transacoes = await consultar(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome, ENT_SAI ent_sai,
			SERIE1 s1, SERIE2 s2, SERIE3 s3, SERIE4 s4, SERIE5 s5
		FROM transacoes WHERE ENT_SAI IN ('E', 'S') ${condTransacao} ORDER BY FILIAL, CODIGO`, {});
	const series = await consultar(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome FROM series
		WHERE 1 = 1 ${condTransacao} ORDER BY FILIAL, NOME`, {});
	const h = hoje();
	return {
		empresas: empresas.map((e) => {
			const nome = e.nome ? String(e.nome).trim() : '';
			return { valor: Number(e.filial), texto: `${e.filial}${nome ? ` - ${nome}` : ''}` };
		}),
		transacoes: transacoes.map((t) => ({
			valor: `${Number(t.filial)}/${Number(t.codigo)}`, filial: Number(t.filial), codigo: Number(t.codigo),
			texto: `${Number(t.filial)}/${Number(t.codigo)} - ${t.nome || ''}`, ent_sai: t.ent_sai,
			series: [t.s1, t.s2, t.s3, t.s4, t.s5].map(Number).filter((s) => s > 0),
		})),
		series: series.map((s) => ({
			valor: `${Number(s.filial)}/${Number(s.codigo)}`, filial: Number(s.filial), codigo: Number(s.codigo),
			texto: `${Number(s.filial)}/${Number(s.codigo)} - ${s.nome || ''}`,
		})),
		tipos: Object.entries(TIPOS).map(([valor, t]) => ({ valor, texto: t })),
		agrupamentos: Object.entries(AGRUPAMENTOS).map(([valor, t]) => ({ valor, texto: t })),
		inicio_inicial: `${h.slice(0, 7)}-01`,
		fim_inicial: new Date(Date.UTC(Number(h.slice(0, 4)), Number(h.slice(5, 7)), 0)).toISOString().slice(0, 10),
	};
}

module.exports = { TIPOS, AGRUPAMENTOS, CSTS, cstNormal, descricaoCst, lerFiltros, consultar: consultar_, itens, opcoes };
