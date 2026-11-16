const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/reajuste_aluguel_filtros');

/*
 * Imobiliária > Reajuste anual de aluguel (SAX desktop: IMOBILIARIA/forms_consulta/u_consultaReajusteAluguel.pas,
 * forms_cadastro/u_cadastroReajusteAluguel.pas e data_module/u_dm_reajusteAluguel.pas, revisados no commit b21b32083
 * do develop): regras, sem HTTP.
 *   - o reajuste é de uma empresa, um índice financeiro e um mês/ano; a variação acumulada do índice (VALOR_INDICE, %)
 *     é informada (ou somada dos meses do índice, no período da variação: 12 meses antes do mês do reajuste);
 *   - período aplicado: do dia 1º do mês do reajuste até o fim do 12º mês (as parcelas com início do cálculo nesse
 *     período recebem o valor novo);
 *   - lista do reajuste (mvto_reajustes, uma linha por imóvel): locações ativas da empresa, com o mesmo índice e o
 *     aniversário (mês do início da vigência) no mês do reajuste, fora as que começaram no próprio mês/ano; com
 *     filtro (reajuste_aluguel_filtro), só as locações escolhidas. Ficam de fora (com aviso) as que já estão em outro
 *     reajuste não definitivo e as que já foram reajustadas neste mês/ano em outro reajuste;
 *   - valor reajustado = valor atual do imóvel na locação + variação, em centavos (SimpleRoundTo do desktop);
 *   - situação: A em aberto, P prévia, F definitivo (o desktop chama de "Faturado"), C cancelado;
 *   - prévia (454.06): recalcula a lista com os valores atuais e grava as parcelas que seriam alteradas
 *     (mvto_reajustesparcelas) e o faturamento mínimo de cada locação (mvto_reajustefaturloja), sem mexer no contrato;
 *   - definitivo (454.07): o mesmo cálculo, aplicado: parcelas e 13º do período (fora faturadas e canceladas), com o
 *     desconto da locação no período, valor sugerido do box/sub-box, valor do imóvel na locação (com o último reajuste)
 *     e faturamento mínimo da locação; tudo numa transação;
 *   - estorno (454.08): só definitivo, e não com ordem de aluguel faturada depois dele com imóveis do reajuste; volta os
 *     valores anteriores (parcelas, com o desconto em percentual recalculado sobre o valor anterior, 13º, box/sub-box,
 *     imóvel na locação com o reajuste anterior, faturamento mínimo) e o reajuste fica em aberto;
 *   - alteração: não definitivo nem cancelado; a lista é refeita no servidor; reajuste em prévia volta a "em aberto"
 *     (a prévia é apagada e precisa ser gerada de novo);
 *   - exclusão (454.04) de vários é tudo ou nada: definitivo não é excluído (409); leva a lista, a prévia, o
 *     faturamento mínimo e o filtro;
 *   - remover locação da lista (454.04): não definitivo; fica no histórico de observações do contrato.
 * A empresa do reajuste (LIG_ID_FILIAL) precisa estar liberada ao usuário: os demais não aparecem e respondem "não
 * encontrado". `filtroFilial` é o trecho de filiais.condicao(req, 'R.LIG_ID_FILIAL').
 */

class ErroReajuste extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SQL = filtros.SQL;
const dataSql = filtros.dataSql;
const publico = filtros.publico;
const financeiro = filtros.financeiro;
const INDICE_MAXIMO = 99.999; // decimal(5,3)
const TAMANHO_OBSERVACAO = 100;
const MAX_LOCACOES_FILTRO = 500;

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agoraHora = () => new Date().toLocaleTimeString('sv-SE', { timeZone: 'America/Sao_Paulo', hour12: false });
// Em centavos, como o SimpleRoundTo(..., -2) do desktop (o épsilon evita 0,005 virar 0,00 pela representação binária)
const centavos = (v) => Math.round(((Number(v) || 0) + (Number(v) >= 0 ? 1e-9 : -1e-9)) * 100) / 100;
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).includes(',') ? String(v).replace(/\./g, '').replace(',', '.') : v);
	return Number.isFinite(n) ? n : NaN;
};
const dataIso = (v) => {
	const t = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const [a, m, d] = t.split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d));
	return data.getUTCMonth() === m - 1 && data.getUTCDate() === d && a >= 1900 && a <= 2200 ? t : '';
};
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v) => `${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}%`;
const tipoImovel = (t) => (String(t || '').toUpperCase() === 'S' ? 'S' : 'B');
const invalido = (problemas) => new ErroReajuste('invalido', problemas.join(' '), { erros: problemas });
const mesAno = (mes, ano) => `${String(mes).padStart(2, '0')}/${ano}`;
const chaveImovel = (locacao, imovel, tipo) => `${Number(locacao)}|${Number(imovel)}|${tipoImovel(tipo)}`;

/** Valor reajustado: valor + variação, em centavos (o desktop: SimpleRoundTo(valor + valor × índice / 100, -2)). */
const reajustar = (valor, indice) => centavos((Number(valor) || 0) + ((Number(valor) || 0) * (Number(indice) || 0)) / 100);

/** Último dia do mês (mês 1 a 12). */
const fimDoMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);

/**
 * Períodos do reajuste (PreencherPeriodos do desktop): aplicado = 1º do mês do reajuste até o fim do 11º mês seguinte;
 * variação = os 12 meses anteriores.
 */
function periodos(ano, mes) {
	const a = Number(ano);
	const m = Number(mes);
	const inicio = `${a}-${String(m).padStart(2, '0')}-01`;
	const fimMes = m + 11;
	const fim = fimDoMes(a + Math.floor((fimMes - 1) / 12), ((fimMes - 1) % 12) + 1);
	const variacaoInicio = `${a - 1}-${String(m).padStart(2, '0')}-01`;
	const variacaoFim = fimDoMes(a - 1 + Math.floor((fimMes - 1) / 12), ((fimMes - 1) % 12) + 1);
	return { data_reajuste_inicial: inicio, data_reajuste_final: fim, data_variacao_inicial: variacaoInicio, data_variacao_final: variacaoFim };
}

// ---------------------------------------------------------------- leitura

const CAMPOS_LEITURA = () => `R.ID_REAJUSTE codigo, R.ANO_REAJUSTE ano, R.MES_REAJUSTE mes, R.VALOR_INDICE valor_indice,
	R.LIG_ID_INDICE_FINANCEIRO indice, ${SQL.indice()} indice_nome, R.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome,
	COALESCE(R.SITUACAO, 'A') situacao, TRIM(R.OBSERVACAO) observacao,
	${dataSql('R.DATA_REAJUSTE_INICIAL')} data_reajuste_inicial, ${dataSql('R.DATA_REAJUSTE_FINAL')} data_reajuste_final,
	${dataSql('R.DATA_VARIACAO_INICIAL')} data_variacao_inicial, ${dataSql('R.DATA_VARIACAO_FINAL')} data_variacao_final,
	${dataSql('R.DATA_FATURAMENTO')} data_faturamento, ${dataSql('R.DATA_CADASTRO')} data_cadastro, ${dataSql('R.DATA_ALTERACAO')} data_alteracao,
	${SQL.locacoes()} locacoes, ${SQL.imoveis()} imoveis, ${SQL.totalAnterior()} total_anterior, ${SQL.totalReajustado()} total_reajustado,
	${SQL.comFiltro()} com_filtro`;

function normalizar(r) {
	return {
		...r,
		codigo: codificar(r.codigo),
		numero: Number(r.codigo) || 0,
		ano: Number(r.ano) || 0,
		mes: Number(r.mes) || 0,
		mes_nome: filtros.MESES[Number(r.mes)] || '',
		referencia: mesAno(r.mes, r.ano),
		valor_indice: Number(r.valor_indice) || 0,
		indice: Number(r.indice) || 0,
		indice_nome: r.indice_nome || '',
		filial: Number(r.filial) || 0,
		empresa_nome: String(r.empresa_nome || '').trim(),
		situacao: filtros.SITUACOES[r.situacao] ? r.situacao : 'A',
		situacao_nome: filtros.SITUACOES[r.situacao] || filtros.SITUACOES.A,
		observacao: r.observacao || '',
		data_reajuste_inicial: r.data_reajuste_inicial || '',
		data_reajuste_final: r.data_reajuste_final || '',
		data_variacao_inicial: r.data_variacao_inicial || '',
		data_variacao_final: r.data_variacao_final || '',
		data_faturamento: r.data_faturamento || '',
		data_cadastro: r.data_cadastro || '',
		data_alteracao: r.data_alteracao || '',
		locacoes: Number(r.locacoes) || 0,
		imoveis: Number(r.imoveis) || 0,
		total_anterior: Number(r.total_anterior) || 0,
		total_reajustado: Number(r.total_reajustado) || 0,
		com_filtro: r.com_filtro === 'S' ? 'S' : 'N',
	};
}

async function ler(codigo, filtroFilial = '', transaction) {
	const [r] = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE R.ID_REAJUSTE = :codigo ${filtroFilial}`, { codigo }, transaction);
	return r ? normalizar(r) : null;
}

async function lerOuFalhar(codigo, filtroFilial = '', transaction) {
	const r = await ler(codigo, filtroFilial, transaction);
	if (!r) throw new ErroReajuste('nao_encontrado', `Reajuste ${codificar(codigo)} não encontrado nas empresas liberadas para você.`);
	return r;
}

const NOME_IMOVEL = (apelido) => `IF(${apelido}.TIPO_IMOVEL = 'S', (SELECT TRIM(s.IDENTIFICACAO) FROM box_subbox s WHERE s.ID_SUBBOX = ${apelido}.LIG_ID_IMOVEL),
	(SELECT TRIM(b.NUMERO) FROM boxes b WHERE b.ID_BOX = ${apelido}.LIG_ID_IMOVEL))`;

/** Lista do reajuste (mvto_reajustes), com locatário e imóvel. */
async function lista(codigo, transaction) {
	const linhas = await consultar(`SELECT M.ID_CONTROLE controle, M.LIG_ID_LOCACAO locacao, M.LIG_ID_IMOVEL imovel, M.TIPO_IMOVEL tipo_imovel,
		${NOME_IMOVEL('M')} imovel_nome, M.VALOR_ANTERIOR valor_anterior, M.VALOR_REAJUSTADO valor_reajustado,
		${dataSql('M.DATA_CALCULO')} data_calculo, IF(M.DEFINITIVO = 'S', 'S', 'N') definitivo,
		L.LIG_ID_LOCATARIO locatario, TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia,
		${dataSql('L.DATA_VIGENCIA_INICIAL')} vigencia_inicial, ${dataSql('L.DATA_VIGENCIA_FINAL')} vigencia_final
		FROM mvto_reajustes M
		LEFT JOIN locacoes L ON L.ID_LOCACAO = M.LIG_ID_LOCACAO
		LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
		WHERE M.LIG_ID_REAJUSTE = :codigo
		ORDER BY C.NOME, M.LIG_ID_LOCACAO, imovel_nome, M.LIG_ID_IMOVEL`, { codigo }, transaction);
	return linhas.map((l) => ({
		controle: Number(l.controle),
		locacao: Number(l.locacao) || 0,
		imovel: Number(l.imovel) || 0,
		tipo_imovel: tipoImovel(l.tipo_imovel),
		imovel_nome: l.imovel_nome || '',
		valor_anterior: Number(l.valor_anterior) || 0,
		valor_reajustado: Number(l.valor_reajustado) || 0,
		data_calculo: l.data_calculo || '',
		definitivo: l.definitivo,
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
		vigencia_inicial: l.vigencia_inicial || '',
		vigencia_final: l.vigencia_final || '',
	}));
}

/** Locações do filtro (reajuste_aluguel_filtro). */
async function locacoesDoFiltro(codigo, transaction) {
	const linhas = await consultar(`SELECT F.LIG_ID_LOCACAO locacao, TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia
		FROM reajuste_aluguel_filtro F
		LEFT JOIN locacoes L ON L.ID_LOCACAO = F.LIG_ID_LOCACAO
		LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
		WHERE F.LIG_ID_REAJUSTE = :codigo AND F.LIG_ID_LOCACAO IS NOT NULL ORDER BY C.NOME, F.LIG_ID_LOCACAO`, { codigo }, transaction);
	return linhas.map((l) => ({ locacao: Number(l.locacao), locatario_nome: l.locatario_nome || '', locatario_fantasia: l.locatario_fantasia || '' }));
}

/** Faturamento mínimo da prévia/definitivo (mvto_reajustefaturloja). */
async function faturamentoMinimo(codigo, transaction) {
	const linhas = await consultar(`SELECT F.LIG_ID_LOCACAO locacao, F.VALOR_ANTERIOR valor_anterior, F.VALOR_REAJUSTADO valor_reajustado
		FROM mvto_reajustefaturloja F WHERE F.LIG_ID_REAJUSTE = :codigo AND F.LIG_ID_LOCACAO IS NOT NULL ORDER BY F.LIG_ID_LOCACAO`, { codigo }, transaction);
	return linhas.map((l) => ({ locacao: Number(l.locacao), valor_anterior: Number(l.valor_anterior) || 0, valor_reajustado: Number(l.valor_reajustado) || 0 }));
}

/** Reajuste completo (formulário, visualização e relatório): dados, filtro de locações, lista e faturamento mínimo. */
async function lerCompleto(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, filtroFilial);
	const [itens, filtro, minimos] = await Promise.all([lista(codigo), locacoesDoFiltro(codigo), faturamentoMinimo(codigo)]);
	return { ...r, filtro_locacoes: filtro, itens, faturamento_minimo: minimos };
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'R.ID_REAJUSTE',
	referencia: `${SQL.referencia()}`,
	filial: 'R.LIG_ID_FILIAL',
	indice: 'indice_nome',
	valor_indice: 'R.VALOR_INDICE',
	periodo: 'R.DATA_REAJUSTE_INICIAL',
	situacao: 'R.SITUACAO',
	locacoes: 'locacoes',
	imoveis: 'imoveis',
	total_anterior: 'total_anterior',
	total_reajustado: 'total_reajustado',
	data_faturamento: 'R.DATA_FATURAMENTO',
	observacao: 'R.OBSERVACAO',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, R.ID_REAJUSTE DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, R.ID_REAJUSTE DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: os mais novos primeiro
	return 'R.ID_REAJUSTE DESC';
}

const situacoesPedidas = (v) => [...new Set(String(v || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => filtros.SITUACOES[s]))];

/**
 * Listagem: busca (número do reajuste, observação, empresa, índice e, como o desktop, locatário ou imóvel da lista),
 * filtros da barra (situações, ano, mês, empresa, índice, locação), filtro avançado, colunas, ordem e página.
 */
async function listar(q, { permitido, filtroFilial = '' }) {
	const where = [`R.ID_REAJUSTE <> 0 ${filtroFilial}`];
	const repl = {};
	for (const [param, coluna] of [['filial', 'R.LIG_ID_FILIAL'], ['indice', 'R.LIG_ID_INDICE_FINANCEIRO'], ['ano', 'R.ANO_REAJUSTE'], ['mes', 'R.MES_REAJUSTE']]) {
		if (parseInt(q[param], 10) > 0) { where.push(`${coluna} = :${param}`); repl[param] = parseInt(q[param], 10); }
	}
	if (parseInt(q.locacao, 10) > 0) {
		where.push('EXISTS (SELECT 1 FROM mvto_reajustes m WHERE m.LIG_ID_REAJUSTE = R.ID_REAJUSTE AND m.LIG_ID_LOCACAO = :locacao)');
		repl.locacao = parseInt(q.locacao, 10);
	}
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `R.ID_REAJUSTE IN (${ids.join(',')})` : '1 = 0');
	}
	const situacoes = situacoesPedidas(q.situacao);
	if (situacoes.length) where.push(`COALESCE(R.SITUACAO, 'A') IN (${situacoes.map((s) => `'${s}'`).join(',')})`);

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['R.OBSERVACAO LIKE :texto', `COALESCE(${SQL.empresa()}, '') LIKE :texto`, `COALESCE(${SQL.indice()}, '') LIKE :texto`,
			`EXISTS (SELECT 1 FROM mvto_reajustes x
				LEFT JOIN locacoes lo ON lo.ID_LOCACAO = x.LIG_ID_LOCACAO
				LEFT JOIN ${publico()}.cad_clie cli ON cli.CODIGO = lo.LIG_ID_LOCATARIO
				LEFT JOIN boxes bo ON bo.ID_BOX = x.LIG_ID_IMOVEL AND x.TIPO_IMOVEL = 'B'
				LEFT JOIN box_subbox sb ON sb.ID_SUBBOX = x.LIG_ID_IMOVEL AND x.TIPO_IMOVEL = 'S'
				WHERE x.LIG_ID_REAJUSTE = R.ID_REAJUSTE
				AND (cli.NOME LIKE :texto OR cli.APELIDO LIKE :texto OR bo.NUMERO LIKE :texto OR sb.IDENTIFICACAO LIKE :texto))`];
		if (/^\d+$/.test(texto)) {
			busca.push('R.ID_REAJUSTE = :codigoBusca', 'R.ANO_REAJUSTE = :numeroBusca',
				'EXISTS (SELECT 1 FROM mvto_reajustes x WHERE x.LIG_ID_REAJUSTE = R.ID_REAJUSTE AND x.LIG_ID_LOCACAO = :numeroBusca)');
			repl.numeroBusca = Number(texto);
			repl.codigoBusca = codigoReal(texto);
		}
		const mesAnoBusca = texto.match(/^(\d{1,2})\/(\d{4})$/);
		if (mesAnoBusca) {
			busca.push('(R.MES_REAJUSTE = :mesBusca AND R.ANO_REAJUSTE = :anoBusca)');
			repl.mesBusca = Number(mesAnoBusca[1]);
			repl.anoBusca = Number(mesAnoBusca[2]);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroReajuste('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [t] = await consultar(`SELECT COUNT(*) total FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const totais = { total: Number(t.total) || 0 };
	if (q.somente_total === '1') return totais;

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { ...totais, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- índice, empresa e variação

async function lerIndice(codigo) {
	const [i] = await consultar(`SELECT ID codigo, TRIM(DESCRICAO) nome FROM ${financeiro()}.indice_financeiro WHERE ID = :codigo`, { codigo }).catch(() => []);
	return i ? { codigo: Number(i.codigo), nome: i.nome || '' } : null;
}

async function lerEmpresa(filial) {
	const [e] = await consultar(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome
		FROM empresas WHERE FILIAL = :filial`, { filial });
	return e ? { filial: Number(e.filial), nome: String(e.nome || '').trim() } : null;
}

/**
 * Variação acumulada do índice no período (meses de item_indice_financeiro, compostos): (1 + p1/100) × (1 + p2/100)
 * ... − 1. Devolve { valor_indice, meses, faltando } — faltando = meses do período sem percentual no índice.
 */
async function variacao(q = {}) {
	const indice = parseInt(q.indice, 10) || 0;
	const inicio = dataIso(q.inicio);
	const fim = dataIso(q.fim);
	const problemas = [];
	if (indice <= 0) problemas.push('Escolha o índice financeiro.');
	if (!inicio || !fim) problemas.push('Informe o período da variação.');
	else if (inicio > fim) problemas.push('O início do período da variação é depois do fim.');
	if (problemas.length) throw invalido(problemas);
	const linhas = await consultar(`SELECT DATE_FORMAT(MES_REFERENCIA, '%Y-%m') mes, VALOR valor FROM ${financeiro()}.item_indice_financeiro
		WHERE INDICE_FINANCEIRO_ID = :indice AND MES_REFERENCIA BETWEEN :inicio AND :fim ORDER BY MES_REFERENCIA`,
	{ indice, inicio: `${inicio.slice(0, 7)}-01`, fim }).catch(() => []);
	const meses = linhas.map((l) => ({ mes: l.mes, valor: Number(l.valor) || 0 }));
	const fator = meses.reduce((f, m) => f * (1 + m.valor / 100), 1);
	const esperados = [];
	for (let d = new Date(`${inicio.slice(0, 7)}-01T00:00:00Z`); d.toISOString().slice(0, 10) <= fim; d.setUTCMonth(d.getUTCMonth() + 1)) {
		esperados.push(d.toISOString().slice(0, 7));
	}
	const temMes = new Set(meses.map((m) => m.mes));
	return {
		valor_indice: Math.round((fator - 1) * 100 * 1000) / 1000,
		meses,
		faltando: esperados.filter((m) => !temMes.has(m)).map((m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`),
	};
}

// ---------------------------------------------------------------- cálculo da lista (formulário)

/**
 * Locações que entram no reajuste e os imóveis delas, com os valores atuais e reajustados (CalcularReajusteNaInclusao
 * do desktop). dados: { filial, indice, mes, ano, valor_indice, data_reajuste_inicial, locacoes (filtro) };
 * reajuste: código do próprio reajuste (alteração), cujas linhas não contam como "em outro reajuste".
 * Devolve { itens, ignoradas }.
 */
async function montarLista(dados, reajuste = 0, transaction) {
	const repl = { filial: dados.filial, mes: dados.mes, indice: dados.indice, mesAnoInicio: `${dados.data_reajuste_inicial.slice(5, 7)}${dados.data_reajuste_inicial.slice(0, 4)}` };
	let filtro = '';
	if (dados.locacoes && dados.locacoes.length) { filtro = 'AND L.ID_LOCACAO IN (:locacoes)'; repl.locacoes = dados.locacoes; }
	const locacoes = await consultar(`SELECT L.ID_LOCACAO locacao, L.LIG_ID_LOCATARIO locatario, TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia,
		${dataSql('L.DATA_VIGENCIA_INICIAL')} vigencia_inicial, ${dataSql('L.DATA_VIGENCIA_FINAL')} vigencia_final, COALESCE(L.VALOR_MINIMO_FATUR, 0) minimo
		FROM locacoes L LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
		WHERE L.ATIVO = 'True' AND L.LIG_ID_FILIAL = :filial AND MONTH(L.DATA_VIGENCIA_INICIAL) = :mes
		AND L.LIG_ID_INDICE_FINANCEIRO = :indice AND DATE_FORMAT(L.DATA_VIGENCIA_INICIAL, '%m%Y') <> :mesAnoInicio ${filtro}
		ORDER BY C.NOME, L.ID_LOCACAO`, repl, transaction);
	const ignoradas = [];
	if (dados.locacoes && dados.locacoes.length) {
		const achadas = new Set(locacoes.map((l) => Number(l.locacao)));
		for (const n of dados.locacoes) {
			if (!achadas.has(n)) {
				ignoradas.push({ locacao: n, motivo: `não entra neste reajuste: precisa estar ativa, ser da empresa ${dados.filial}, usar este índice e ter o aniversário (início da vigência) em ${filtros.MESES[dados.mes].toLowerCase()}, fora as que começaram no próprio mês do reajuste` });
			}
		}
	}
	if (!locacoes.length) return { itens: [], ignoradas };

	const numeros = locacoes.map((l) => Number(l.locacao));
	// Em outro reajuste ainda não definitivo
	const emAberto = await consultar(`SELECT M.LIG_ID_LOCACAO locacao, MIN(M.LIG_ID_REAJUSTE) reajuste FROM mvto_reajustes M
		WHERE M.DEFINITIVO = 'N' AND M.LIG_ID_LOCACAO IN (:numeros) AND M.LIG_ID_REAJUSTE <> :reajuste GROUP BY M.LIG_ID_LOCACAO`,
	{ numeros, reajuste }, transaction);
	// Já reajustadas neste mês/ano em outro reajuste (fora os cancelados)
	const noMes = await consultar(`SELECT M.LIG_ID_LOCACAO locacao, MIN(M.LIG_ID_REAJUSTE) reajuste, MIN(R.SITUACAO) situacao FROM mvto_reajustes M
		JOIN reajuste_aluguel R ON R.ID_REAJUSTE = M.LIG_ID_REAJUSTE
		WHERE M.LIG_ID_LOCACAO IN (:numeros) AND R.ANO_REAJUSTE = :ano AND R.MES_REAJUSTE = :mes AND COALESCE(R.SITUACAO, 'A') <> 'C'
		AND M.LIG_ID_REAJUSTE <> :reajuste GROUP BY M.LIG_ID_LOCACAO`, { numeros, ano: dados.ano, mes: dados.mes, reajuste }, transaction);
	const bloqueio = new Map();
	for (const b of emAberto) bloqueio.set(Number(b.locacao), `já está no reajuste ${codificar(b.reajuste)}, que ainda não foi aplicado definitivamente`);
	for (const b of noMes) {
		if (!bloqueio.has(Number(b.locacao))) bloqueio.set(Number(b.locacao), `já foi reajustada em ${mesAno(dados.mes, dados.ano)} pelo reajuste ${codificar(b.reajuste)} (${filtros.SITUACOES[b.situacao] || 'em aberto'})`);
	}

	const imoveis = await consultar(`SELECT A.LIG_ID_LOCACAO locacao, A.LIG_ID_IMOVEL imovel, A.TIPO_IMOVEL tipo_imovel, A.VALOR_LOCACAO valor,
		${NOME_IMOVEL('A')} imovel_nome
		FROM locacao_imoveis A WHERE A.LIG_ID_LOCACAO IN (:numeros) ORDER BY A.LIG_ID_LOCACAO, imovel_nome, A.LIG_ID_IMOVEL`, { numeros }, transaction);
	const porLocacao = new Map();
	for (const i of imoveis) {
		const n = Number(i.locacao);
		if (!porLocacao.has(n)) porLocacao.set(n, []);
		porLocacao.get(n).push(i);
	}

	const itens = [];
	for (const l of locacoes) {
		const n = Number(l.locacao);
		if (bloqueio.has(n)) { ignoradas.push({ locacao: n, locatario_nome: l.locatario_nome || '', motivo: bloqueio.get(n) }); continue; }
		const daLocacao = porLocacao.get(n) || [];
		if (!daLocacao.length) { ignoradas.push({ locacao: n, locatario_nome: l.locatario_nome || '', motivo: 'não tem imóveis no contrato' }); continue; }
		for (const i of daLocacao) {
			const valor = Number(i.valor) || 0;
			itens.push({
				locacao: n,
				locatario: Number(l.locatario) || 0,
				locatario_nome: l.locatario_nome || '',
				locatario_fantasia: l.locatario_fantasia || '',
				vigencia_inicial: l.vigencia_inicial || '',
				vigencia_final: l.vigencia_final || '',
				valor_minimo: Number(l.minimo) || 0,
				imovel: Number(i.imovel) || 0,
				tipo_imovel: tipoImovel(i.tipo_imovel),
				imovel_nome: i.imovel_nome || '',
				valor_anterior: valor,
				valor_reajustado: reajustar(valor, dados.valor_indice),
			});
		}
	}
	return { itens, ignoradas };
}

// ---------------------------------------------------------------- validação

/** Lê e confere os dados do cabeçalho. contexto: { liberadas (função filial → bool) }. */
async function lerDados(corpo = {}, { filialLiberada }) {
	const problemas = [];
	const filial = parseInt(corpo.filial, 10) || 0;
	const indice = parseInt(corpo.indice, 10) || 0;
	const ano = parseInt(corpo.ano, 10) || 0;
	const mes = parseInt(corpo.mes, 10) || 0;
	const valorIndice = numero(corpo.valor_indice);
	const observacao = String(corpo.observacao ?? '').trim();

	let empresa = null;
	if (filial <= 0) problemas.push('Escolha a empresa.');
	else {
		empresa = await lerEmpresa(filial);
		if (!empresa || !(await filialLiberada(filial))) { problemas.push(`Empresa ${filial} não encontrada nas empresas liberadas para você.`); empresa = null; }
	}
	let indiceDados = null;
	if (indice <= 0) problemas.push('Escolha o índice financeiro.');
	else {
		indiceDados = await lerIndice(indice);
		if (!indiceDados) problemas.push(`Índice financeiro ${indice} não encontrado.`);
	}
	if (ano < 2000 || ano > 2100) problemas.push('Ano do reajuste: informe um ano entre 2000 e 2100.');
	if (mes < 1 || mes > 12) problemas.push('Escolha o mês do reajuste.');
	if (Number.isNaN(valorIndice)) problemas.push('Variação do índice: informe um número.');
	else if (Math.abs(valorIndice) > INDICE_MAXIMO) problemas.push('Variação do índice: informe entre -99,999% e 99,999%.');
	if (observacao.length > TAMANHO_OBSERVACAO) problemas.push(`Observação: até ${TAMANHO_OBSERVACAO} caracteres.`);

	const padrao = ano >= 2000 && mes >= 1 && mes <= 12 ? periodos(ano, mes) : {};
	const datas = {};
	for (const [campo, rotulo] of [['data_reajuste_inicial', 'Início do período aplicado'], ['data_reajuste_final', 'Fim do período aplicado'],
		['data_variacao_inicial', 'Início do período da variação'], ['data_variacao_final', 'Fim do período da variação']]) {
		const informado = corpo[campo];
		datas[campo] = informado ? dataIso(informado) : (padrao[campo] || '');
		if (!datas[campo]) problemas.push(`${rotulo}: informe uma data válida.`);
	}
	if (datas.data_reajuste_inicial && datas.data_reajuste_final && datas.data_reajuste_inicial > datas.data_reajuste_final) {
		problemas.push('O início do período aplicado é depois do fim.');
	}
	if (datas.data_variacao_inicial && datas.data_variacao_final && datas.data_variacao_inicial > datas.data_variacao_final) {
		problemas.push('O início do período da variação é depois do fim.');
	}

	const locacoes = [...new Set((Array.isArray(corpo.locacoes) ? corpo.locacoes : String(corpo.locacoes || '').split(','))
		.map((n) => parseInt(n && typeof n === 'object' ? n.locacao : n, 10)).filter((n) => n > 0))];
	if (locacoes.length > MAX_LOCACOES_FILTRO) problemas.push(`No máximo ${MAX_LOCACOES_FILTRO} locações no filtro.`);

	if (problemas.length) throw invalido(problemas);
	return {
		filial, empresa_nome: empresa.nome, indice, indice_nome: indiceDados.nome, ano, mes, valor_indice: Math.round(valorIndice * 1000) / 1000,
		observacao, locacoes, ...datas,
	};
}

/** POST /reajuste_aluguel/calcular — a lista que o reajuste teria com os dados da tela (nada é gravado). */
async function calcular(corpo = {}, { filialLiberada, filtroFilial = '' }) {
	const reajuste = corpo.reajuste ? codigoReal(corpo.reajuste) : 0;
	if (reajuste) await lerOuFalhar(reajuste, filtroFilial);
	const dados = await lerDados(corpo, { filialLiberada });
	const { itens, ignoradas } = await montarLista(dados, reajuste);
	return { ...dados, itens, ignoradas, totais: totaisDaLista(itens) };
}

function totaisDaLista(itens) {
	return {
		locacoes: new Set(itens.map((i) => i.locacao)).size,
		imoveis: itens.length,
		total_anterior: centavos(itens.reduce((s, i) => s + i.valor_anterior, 0)),
		total_reajustado: centavos(itens.reduce((s, i) => s + i.valor_reajustado, 0)),
	};
}

/**
 * Lista a gravar: a calculada no servidor, só com os imóveis que a tela manteve (o usuário pode tirar linhas, como no
 * "Remover reajuste" do desktop). Imóvel pedido que não está na lista calculada = a situação mudou: 422.
 */
function escolherItens(calculados, pedidos) {
	if (!Array.isArray(pedidos)) return calculados;
	const mapa = new Map(calculados.map((i) => [chaveImovel(i.locacao, i.imovel, i.tipo_imovel), i]));
	const problemas = [];
	const escolhidos = [];
	const vistos = new Set();
	for (const p of pedidos) {
		const chave = chaveImovel(p && p.locacao, p && p.imovel, p && p.tipo_imovel);
		if (vistos.has(chave)) continue;
		vistos.add(chave);
		const item = mapa.get(chave);
		if (!item) problemas.push(`Locação ${Number(p && p.locacao) || '?'}, imóvel ${Number(p && p.imovel) || '?'}: não entra mais no reajuste.`);
		else escolhidos.push(item);
	}
	if (problemas.length) throw invalido([...problemas, 'Clique em "Calcular a lista" de novo antes de salvar.']);
	return escolhidos;
}

// ---------------------------------------------------------------- gravação

async function gravarLista(codigo, itens, transaction) {
	await executar("DELETE FROM mvto_reajustes WHERE LIG_ID_REAJUSTE = :codigo AND DEFINITIVO = 'N'", { codigo }, transaction);
	for (const i of itens) {
		await executar(`INSERT INTO mvto_reajustes (LIG_ID_REAJUSTE, LIG_ID_LOCACAO, LIG_ID_IMOVEL, TIPO_IMOVEL, VALOR_ANTERIOR, VALOR_REAJUSTADO, DATA_CALCULO, DEFINITIVO)
			VALUES (:codigo, :locacao, :imovel, :tipo, :anterior, :reajustado, :hoje, 'N')`, {
			codigo, locacao: i.locacao, imovel: i.imovel, tipo: i.tipo_imovel, anterior: i.valor_anterior, reajustado: i.valor_reajustado, hoje: hoje(),
		}, transaction);
	}
}

async function gravarFiltro(codigo, locacoes, transaction) {
	await executar('DELETE FROM reajuste_aluguel_filtro WHERE LIG_ID_REAJUSTE = :codigo', { codigo }, transaction);
	for (const n of locacoes) {
		await executar('INSERT INTO reajuste_aluguel_filtro (LIG_ID_REAJUSTE, LIG_ID_LOCACAO) VALUES (:codigo, :n)', { codigo, n }, transaction);
	}
}

async function apagarPrevia(codigo, transaction) {
	await executar('DELETE FROM mvto_reajustesparcelas WHERE LIG_ID_REAJUSTE = :codigo', { codigo }, transaction);
	await executar('DELETE FROM mvto_reajustefaturloja WHERE LIG_ID_REAJUSTE = :codigo', { codigo }, transaction);
}

function avisosDaLista(itens, ignoradas, dados) {
	const avisos = ignoradas.map((i) => `Locação ${i.locacao}${i.locatario_nome ? ` (${i.locatario_nome})` : ''} ${i.motivo}.`);
	if (!itens.length) avisos.push('A lista do reajuste ficou vazia: nenhuma locação será reajustada.');
	if (!dados.valor_indice) avisos.push('A variação do índice está zerada: os valores não mudam.');
	return avisos;
}

/**
 * Inclui o reajuste (em aberto) com o filtro e a lista. Corpo: { filial, indice, ano, mes, valor_indice, observacao,
 * data_reajuste_inicial, data_reajuste_final, data_variacao_inicial, data_variacao_final, locacoes: [números],
 * itens: [{ locacao, imovel, tipo_imovel }] (opcional: sem ele, a lista calculada inteira) }. Devolve { registro, avisos }.
 */
async function incluir(corpo = {}, { filialLiberada }) {
	const dados = await lerDados(corpo, { filialLiberada });
	const { itens: calculados, ignoradas } = await montarLista(dados, 0);
	const itens = escolherItens(calculados, corpo.itens);
	const codigo = await principal.transaction(async (transaction) => {
		const [id] = await principal.query(`INSERT INTO reajuste_aluguel (ANO_REAJUSTE, MES_REAJUSTE, VALOR_INDICE, ATIVO, OBSERVACAO, DATA_REAJUSTE_INICIAL,
			DATA_REAJUSTE_FINAL, SITUACAO, DATA_VARIACAO_INICIAL, DATA_VARIACAO_FINAL, DATA_CADASTRO, DATA_ALTERACAO, LIG_ID_INDICE_FINANCEIRO, LIG_ID_FILIAL)
			VALUES (:ano, :mes, :indice, 'True', :observacao, :reajusteIni, :reajusteFim, 'A', :variacaoIni, :variacaoFim, :hoje, :hoje, :indiceId, :filial)`, {
			replacements: {
				ano: dados.ano, mes: dados.mes, indice: dados.valor_indice, observacao: dados.observacao, reajusteIni: dados.data_reajuste_inicial,
				reajusteFim: dados.data_reajuste_final, variacaoIni: dados.data_variacao_inicial, variacaoFim: dados.data_variacao_final, hoje: hoje(),
				indiceId: dados.indice, filial: dados.filial,
			},
			type: QueryTypes.INSERT, transaction,
		});
		const novo = Number(id) || 0;
		await gravarFiltro(novo, dados.locacoes, transaction);
		await gravarLista(novo, itens, transaction);
		return novo;
	});
	return { registro: await lerOuFalhar(codigo), avisos: avisosDaLista(itens, ignoradas, dados) };
}

/** Situação que impede alterar a lista ou o cabeçalho. */
function bloqueioAlterar(r) {
	if (r.situacao === 'F') return `O reajuste ${r.codigo} já foi aplicado definitivamente: para mudar, estorne o reajuste antes.`;
	if (r.situacao === 'C') return `O reajuste ${r.codigo} foi cancelado e não pode ser alterado.`;
	return '';
}

/**
 * Altera um reajuste em aberto ou em prévia: cabeçalho, filtro e lista (refeita no servidor). Em prévia, volta a
 * "em aberto" e a prévia é apagada. Locações tiradas da lista vão para o histórico do contrato. Devolve
 * { antes, depois, avisos, removidas }.
 */
async function alterar(id, corpo = {}, { filialLiberada, filtroFilial = '', usuario = 0 }) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, filtroFilial);
	const motivo = bloqueioAlterar(antes);
	if (motivo) throw invalido([motivo]);
	const dados = await lerDados(corpo, { filialLiberada });
	const { itens: calculados, ignoradas } = await montarLista(dados, codigo);
	const itens = escolherItens(calculados, corpo.itens);
	const listaAntes = await lista(codigo);
	const ficam = new Set(itens.map((i) => i.locacao));
	const removidas = [...new Set(listaAntes.map((i) => i.locacao))].filter((n) => n > 0 && !ficam.has(n));

	await principal.transaction(async (transaction) => {
		const [, meta] = await executar(`UPDATE reajuste_aluguel SET ANO_REAJUSTE = :ano, MES_REAJUSTE = :mes, VALOR_INDICE = :indice, OBSERVACAO = :observacao,
			DATA_REAJUSTE_INICIAL = :reajusteIni, DATA_REAJUSTE_FINAL = :reajusteFim, DATA_VARIACAO_INICIAL = :variacaoIni, DATA_VARIACAO_FINAL = :variacaoFim,
			LIG_ID_INDICE_FINANCEIRO = :indiceId, LIG_ID_FILIAL = :filial, SITUACAO = 'A', DATA_ALTERACAO = :hoje
			WHERE ID_REAJUSTE = :codigo AND COALESCE(SITUACAO, 'A') IN ('A', 'P')`, {
			ano: dados.ano, mes: dados.mes, indice: dados.valor_indice, observacao: dados.observacao, reajusteIni: dados.data_reajuste_inicial,
			reajusteFim: dados.data_reajuste_final, variacaoIni: dados.data_variacao_inicial, variacaoFim: dados.data_variacao_final,
			indiceId: dados.indice, filial: dados.filial, hoje: hoje(), codigo,
		}, transaction);
		if (meta && meta.affectedRows === 0) throw invalido([`O reajuste ${antes.codigo} mudou de situação enquanto você editava: abra-o de novo.`]);
		await apagarPrevia(codigo, transaction);
		await gravarFiltro(codigo, dados.locacoes, transaction);
		await gravarLista(codigo, itens, transaction);
		for (const n of removidas) await registrarNoContrato(n, usuario, `Removido da lista de reajuste cod: ${codigo}`, transaction);
	});
	const avisos = avisosDaLista(itens, ignoradas, dados);
	if (antes.situacao === 'P') avisos.push('A prévia foi desfeita: gere a prévia de novo para conferir as parcelas.');
	return { antes, depois: await lerOuFalhar(codigo), avisos, removidas };
}

/** Histórico de observações do contrato (locacao_auditoria, como o desktop ao remover a locação da lista). */
async function registrarNoContrato(locacao, usuario, mensagem, transaction) {
	await executar(`INSERT INTO locacao_auditoria (LIG_ID_LOCACAO, LIG_ID_USUARIO, TIPO_REGISTRO, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
		VALUES (:locacao, :usuario, 'A', :mensagem, :hoje, :hora)`, { locacao, usuario: Number(usuario) || 0, mensagem, hoje: hoje(), hora: agoraHora() }, transaction);
}

/** Remove uma locação (todos os imóveis dela) da lista de um reajuste não definitivo. Devolve { antes, depois, locacao }. */
async function removerLocacao(id, numeroLocacao, { filtroFilial = '', usuario = 0 } = {}) {
	const codigo = codigoReal(id);
	const n = parseInt(numeroLocacao, 10) || 0;
	const antes = await lerOuFalhar(codigo, filtroFilial);
	const motivo = bloqueioAlterar(antes);
	if (motivo) throw invalido([motivo.replace('para mudar', 'para tirar uma locação da lista')]);
	const daLocacao = (await lista(codigo)).filter((i) => i.locacao === n);
	if (!daLocacao.length) throw new ErroReajuste('nao_encontrado', `A locação ${n} não está na lista do reajuste ${antes.codigo}.`);
	if (daLocacao.some((i) => i.definitivo === 'S')) throw invalido([`A locação ${n} já foi reajustada definitivamente e não pode sair da lista.`]);
	await principal.transaction(async (transaction) => {
		await executar("DELETE FROM mvto_reajustes WHERE LIG_ID_REAJUSTE = :codigo AND LIG_ID_LOCACAO = :n AND DEFINITIVO = 'N'", { codigo, n }, transaction);
		await executar('DELETE FROM mvto_reajustesparcelas WHERE LIG_ID_REAJUSTE = :codigo AND LIG_ID_LOCACAO = :n', { codigo, n }, transaction);
		await executar('DELETE FROM mvto_reajustefaturloja WHERE LIG_ID_REAJUSTE = :codigo AND LIG_ID_LOCACAO = :n', { codigo, n }, transaction);
		await executar('UPDATE reajuste_aluguel SET DATA_ALTERACAO = :hoje WHERE ID_REAJUSTE = :codigo', { codigo, hoje: hoje() }, transaction);
		await registrarNoContrato(n, usuario, `Removido da lista de reajuste cod: ${codigo}`, transaction);
	});
	return { antes, depois: await lerOuFalhar(codigo), locacao: daLocacao[0] };
}

const descrever = (r) => `reajuste ${r.codigo} de ${r.referencia}${r.indice_nome ? ` (${r.indice_nome} ${pct(r.valor_indice)})` : ''}`;

/** Exclui os reajustes informados, tudo ou nada (409 com os definitivos). Devolve os excluídos. */
async function excluir(ids, { filtroFilial = '' } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw invalido(['Informe os reajustes a excluir.']);
	const registros = (await Promise.all(codigos.map((c) => ler(c, filtroFilial)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => r.numero));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroReajuste('nao_encontrado', `Reajuste(s) não encontrado(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);
	const bloqueados = registros.filter((r) => r.situacao === 'F').map((r) => ({
		codigo: r.codigo,
		nome: `Reajuste ${r.codigo} - ${r.referencia}`,
		usos: ['já foi aplicado definitivamente (estorne antes, se precisar desfazer)'],
	}));
	if (bloqueados.length) {
		const listaTexto = bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroReajuste('em_uso', `Nenhum reajuste foi excluído. Não podem ser excluídos: ${listaTexto}. Desmarque esses reajustes e exclua os demais.`, { bloqueados });
	}
	await principal.transaction(async (transaction) => {
		for (const r of registros) {
			const codigo = r.numero;
			await apagarPrevia(codigo, transaction);
			await executar("DELETE FROM mvto_reajustes WHERE LIG_ID_REAJUSTE = :codigo AND DEFINITIVO = 'N'", { codigo }, transaction);
			await executar('DELETE FROM reajuste_aluguel_filtro WHERE LIG_ID_REAJUSTE = :codigo', { codigo }, transaction);
			const [, meta] = await executar("DELETE FROM reajuste_aluguel WHERE ID_REAJUSTE = :codigo AND COALESCE(SITUACAO, 'A') <> 'F'", { codigo }, transaction);
			if (meta && meta.affectedRows === 0) throw invalido([`O reajuste ${r.codigo} mudou de situação: nada foi excluído.`]);
		}
	});
	return registros;
}

// ---------------------------------------------------------------- prévia e definitivo

/** Desconto da locação para o imóvel no período da parcela (BuscaValorDesconto do desktop). */
async function descontoDoPeriodo(locacao, imovel, tipo, inicio, fim, transaction) {
	if (!inicio || !fim) return { valor: 0, percentual: 0 };
	const [d] = await consultar(`SELECT VALOR_DESCONTO valor, PERC_DESCONTO percentual FROM locacao_descontos
		WHERE SITUACAO <> 'C' AND LIG_ID_LOCACAO = :locacao AND LIG_ID_IMOVEL = :imovel AND COALESCE(TIPO_IMOVEL, 'B') = :tipo
		AND VIGENCIA_INICIAL <= :inicio AND VIGENCIA_FINAL >= :fim LIMIT 1`, { locacao, imovel, tipo, inicio, fim }, transaction);
	return d ? { valor: Number(d.valor) || 0, percentual: Number(d.percentual) || 0 } : { valor: 0, percentual: 0 };
}

/**
 * Prévia (definitivo = false) ou aplicação definitiva (CalcularReajuste do desktop), numa transação.
 * Devolve { registro, resumo: { imoveis, parcelas, locacoes, sem_imovel } }.
 */
async function processar(id, definitivo, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, filtroFilial);
	if (r.situacao === 'F') throw invalido([`O reajuste ${r.codigo} já foi aplicado definitivamente.`]);
	if (r.situacao === 'C') throw invalido([`O reajuste ${r.codigo} foi cancelado.`]);
	if (!r.imoveis) throw invalido([`A lista do reajuste ${r.codigo} está vazia: altere o reajuste e calcule a lista antes.`]);
	if (!r.data_reajuste_inicial || !r.data_reajuste_final) throw invalido([`O reajuste ${r.codigo} está sem o período aplicado: altere o reajuste e informe o período.`]);

	const resumo = { imoveis: 0, parcelas: 0, locacoes: 0, sem_imovel: [] };
	const dia = hoje();
	await principal.transaction(async (transaction) => {
		await apagarPrevia(codigo, transaction);
		const movimentos = await consultar(`SELECT A.ID_CONTROLE controle, A.LIG_ID_LOCACAO locacao, A.LIG_ID_IMOVEL imovel, A.TIPO_IMOVEL tipo_imovel,
			COALESCE(B.VALOR_MINIMO_FATUR, 0) minimo
			FROM mvto_reajustes A JOIN locacoes B ON B.ID_LOCACAO = A.LIG_ID_LOCACAO
			WHERE A.LIG_ID_REAJUSTE = :codigo ORDER BY A.LIG_ID_LOCACAO, A.LIG_ID_IMOVEL`, { codigo }, transaction);
		let ultimaLocacao = 0;
		for (const m of movimentos) {
			const locacao = Number(m.locacao);
			const imovel = Number(m.imovel);
			const tipo = tipoImovel(m.tipo_imovel);
			const [li] = await consultar(`SELECT VALOR_LOCACAO valor FROM locacao_imoveis
				WHERE LIG_ID_LOCACAO = :locacao AND LIG_ID_IMOVEL = :imovel AND TIPO_IMOVEL = :tipo`, { locacao, imovel, tipo }, transaction);
			if (li) {
				const anterior = Number(li.valor) || 0;
				const reajustado = reajustar(anterior, r.valor_indice);
				await executar(`UPDATE mvto_reajustes SET VALOR_ANTERIOR = :anterior, VALOR_REAJUSTADO = :reajustado, DATA_CALCULO = :dia, DEFINITIVO = :def
					WHERE ID_CONTROLE = :controle`, { anterior, reajustado, dia, def: definitivo ? 'S' : 'N', controle: m.controle }, transaction);
				resumo.imoveis += 1;

				// Parcelas e 13º com início do cálculo no período aplicado, fora faturados e cancelados
				const parcelas = await consultar(`SELECT 'N' decimo, P.ID_CONTROLE controle, P.PARCELA parcela, P.VALOR valor, P.VALOR_DESCONTO desconto,
					${dataSql('P.DATA_INICIAL_CALCULO')} inicio, ${dataSql('P.DATA_FINAL_CALCULO')} fim
					FROM locacao_parcelas P WHERE P.LIG_ID_LOCACAO = :locacao AND P.LIG_ID_IMOVEL = :imovel AND P.TIPO_IMOVEL = :tipo
					AND P.DATA_INICIAL_CALCULO BETWEEN :ini AND :fimPeriodo AND P.SITUACAO NOT IN ('F', 'C')
					UNION ALL
					SELECT 'S' decimo, D.ID_CONTROLE, D.PARCELA, D.VALOR, 0, ${dataSql('D.DATA_INICIAL_PERIODO')}, ${dataSql('D.DATA_FINAL_PERIODO')}
					FROM locacao_decimo D WHERE D.LIG_ID_LOCACAO = :locacao AND D.LIG_ID_IMOVEL = :imovel AND D.TIPO_IMOVEL = :tipo
					AND D.DATA_INICIAL_PERIODO BETWEEN :ini AND :fimPeriodo AND D.SITUACAO NOT IN ('F', 'C')
					ORDER BY 3`, { locacao, imovel, tipo, ini: r.data_reajuste_inicial, fimPeriodo: r.data_reajuste_final }, transaction);
				for (const p of parcelas) {
					const d = await descontoDoPeriodo(locacao, imovel, tipo, p.inicio, p.fim, transaction);
					let desconto = d.valor;
					if (d.percentual > 0) desconto = centavos((reajustado * d.percentual) / 100);
					// Sem desconto no período: o lançado à mão na parcela (botão direito da locação no desktop)
					if (desconto === 0) desconto = Number(p.desconto) || 0;
					const liquido = centavos(reajustado - desconto);
					if (!definitivo) {
						await executar(`INSERT INTO mvto_reajustesparcelas (LIG_ID_REAJUSTE, LIG_ID_LOCACAO, LIG_ID_IMOVEL, PARCELA, VALOR_ANTERIOR, VALOR_REAJUSTADO,
							VALOR_DESCONTO, PERC_DESCONTO, DECIMO) VALUES (:codigo, :locacao, :imovel, :parcela, :anterior, :reajustado, :desconto, :perc, :decimo)`, {
							codigo, locacao, imovel, parcela: Number(p.parcela) || 0, anterior: Number(p.valor) || 0, reajustado, desconto, perc: d.percentual, decimo: p.decimo,
						}, transaction);
					} else if (p.decimo === 'S') {
						await executar('UPDATE locacao_decimo SET VALOR = :valor, LIG_ID_REAJUSTE = :codigo WHERE ID_CONTROLE = :controle',
							{ valor: liquido, codigo, controle: p.controle }, transaction);
					} else {
						await executar(`UPDATE locacao_parcelas SET VALOR = :valor, VALOR_DESCONTO = :desconto, VALOR_BRUTO = :bruto, LIG_ID_REAJUSTE = :codigo
							WHERE ID_CONTROLE = :controle`, { valor: liquido, desconto, bruto: reajustado, codigo, controle: p.controle }, transaction);
					}
					resumo.parcelas += 1;
				}

				if (definitivo) {
					if (tipo === 'S') {
						// box_subbox não tem LIG_ID_REAJUSTE
						await executar('UPDATE box_subbox SET VALOR_LOCACAO_SUGERIDO = :valor WHERE ID_SUBBOX = :imovel', { valor: reajustado, imovel }, transaction);
					} else {
						await executar('UPDATE boxes SET VALOR_LOCACAO_SUGERIDO = :valor, LIG_ID_REAJUSTE = :codigo WHERE ID_BOX = :imovel',
							{ valor: reajustado, codigo, imovel }, transaction);
					}
					// Só nesta locação (o erro antigo do desktop alterava o imóvel em todas as locações dele)
					await executar(`UPDATE locacao_imoveis SET VALOR_ULTIMO_REAJUSTE = VALOR_LOCACAO, VALOR_LOCACAO = :valor, DATA_ULTIMO_REAJUSTE = :dia,
						LIG_ID_REAJUSTE = :codigo WHERE LIG_ID_LOCACAO = :locacao AND LIG_ID_IMOVEL = :imovel AND TIPO_IMOVEL = :tipo`,
					{ valor: reajustado, dia, codigo, locacao, imovel, tipo }, transaction);
				}
			} else {
				resumo.sem_imovel.push({ locacao, imovel, tipo_imovel: tipo });
			}

			// Faturamento mínimo: uma vez por locação
			if (locacao !== ultimaLocacao) {
				ultimaLocacao = locacao;
				resumo.locacoes += 1;
				const minimo = Number(m.minimo) || 0;
				const minimoReajustado = reajustar(minimo, r.valor_indice);
				await executar(`INSERT INTO mvto_reajustefaturloja (LIG_ID_REAJUSTE, LIG_ID_LOCACAO, VALOR_ANTERIOR, VALOR_REAJUSTADO)
					VALUES (:codigo, :locacao, :anterior, :reajustado)`, { codigo, locacao, anterior: minimo, reajustado: minimoReajustado }, transaction);
				if (definitivo) {
					await executar('UPDATE locacoes SET VALOR_MINIMO_FATUR = :valor WHERE ID_LOCACAO = :locacao', { valor: minimoReajustado, locacao }, transaction);
				}
			}
		}
		const [, meta] = await executar(`UPDATE reajuste_aluguel SET DATA_FATURAMENTO = :dia, SITUACAO = :situacao, DATA_ALTERACAO = :dia
			WHERE ID_REAJUSTE = :codigo AND COALESCE(SITUACAO, 'A') IN ('A', 'P')`, { dia, situacao: definitivo ? 'F' : 'P', codigo }, transaction);
		if (meta && meta.affectedRows === 0) throw invalido([`O reajuste ${r.codigo} mudou de situação enquanto era processado: nada foi gravado.`]);
	});
	return { antes: r, registro: await lerOuFalhar(codigo), resumo };
}

const previa = (id, contexto) => processar(id, false, contexto);
const definitivo = (id, contexto) => processar(id, true, contexto);

// ---------------------------------------------------------------- estorno

/** Ordens de aluguel faturadas depois do reajuste com imóveis dele (impedem o estorno). */
async function ordensDepois(r) {
	if (!r.data_faturamento) return [];
	const linhas = await consultar(`SELECT DISTINCT a.ID_ORDEM ordem, ${dataSql('a.DATA_FATURAMENTO')} faturamento
		FROM ordens_locacao_parcelas a JOIN mvto_locacoes b ON b.LIG_ID_ORDEM = a.ID_ORDEM
		WHERE a.SITUACAO = 'F' AND a.LIG_ID_FILIAL = :filial AND a.DATA_FATURAMENTO >= :data
		AND EXISTS (SELECT 1 FROM mvto_reajustes x WHERE x.LIG_ID_REAJUSTE = :codigo AND x.LIG_ID_IMOVEL = b.LIG_ID_IMOVEL)
		ORDER BY a.ID_ORDEM LIMIT 20`, { filial: r.filial, data: r.data_faturamento, codigo: r.numero });
	return linhas.map((l) => ({ ordem: Number(l.ordem), faturamento: l.faturamento || '' }));
}

/** Estorna um reajuste definitivo (Estornar do desktop), numa transação. Devolve { antes, registro, resumo }. */
async function estornar(id, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, filtroFilial);
	if (r.situacao !== 'F') throw invalido([`O reajuste ${r.codigo} não foi aplicado definitivamente: não há o que estornar.`]);
	const ordens = await ordensDepois(r);
	if (ordens.length) {
		throw new ErroReajuste('em_uso', `O reajuste ${r.codigo} não foi estornado: há ordem de aluguel faturada definitivamente depois dele (${ordens.map((o) => `nº ${o.ordem} em ${br(o.faturamento)}`).join(', ')}) com imóveis deste reajuste. Confira as ordens antes de estornar.`,
			{ bloqueados: ordens.map((o) => ({ codigo: o.ordem, nome: `Ordem de aluguel ${o.ordem}`, usos: [`faturada em ${br(o.faturamento)}`] })) });
	}
	const resumo = { imoveis: 0, locacoes: 0 };
	const dia = hoje();
	await principal.transaction(async (transaction) => {
		const movimentos = await consultar(`SELECT LIG_ID_LOCACAO locacao, LIG_ID_IMOVEL imovel, TIPO_IMOVEL tipo_imovel, VALOR_ANTERIOR anterior
			FROM mvto_reajustes WHERE LIG_ID_REAJUSTE = :codigo AND LIG_ID_LOCACAO IS NOT NULL`, { codigo }, transaction);
		for (const m of movimentos) {
			const locacao = Number(m.locacao);
			const imovel = Number(m.imovel);
			const tipo = tipoImovel(m.tipo_imovel);
			const anterior = Number(m.anterior) || 0;
			// Último reajuste definitivo deste imóvel nesta locação, anterior a este
			const [ant] = await consultar(`SELECT A.ID_REAJUSTE codigo, ${dataSql('A.DATA_FATURAMENTO')} data, B.VALOR_ANTERIOR valor
				FROM reajuste_aluguel A JOIN mvto_reajustes B ON B.LIG_ID_REAJUSTE = A.ID_REAJUSTE
				WHERE A.ID_REAJUSTE < :codigo AND A.SITUACAO = 'F' AND B.LIG_ID_IMOVEL = :imovel AND B.TIPO_IMOVEL = :tipo AND B.LIG_ID_LOCACAO = :locacao
				ORDER BY A.ID_REAJUSTE DESC LIMIT 1`, { codigo, imovel, tipo, locacao }, transaction);
			const idAnt = ant ? Number(ant.codigo) : 0;
			const filtroImovel = 'LIG_ID_LOCACAO = :locacao AND LIG_ID_IMOVEL = :imovel AND TIPO_IMOVEL = :tipo AND LIG_ID_REAJUSTE = :codigo';
			const base = { locacao, imovel, tipo, codigo, anterior, idAnt };
			// Parcelas: o desconto em percentual da locação é recalculado sobre o valor anterior (o desktop mantinha o
			// desconto calculado sobre o valor reajustado, e o líquido não voltava ao que era)
			const parcelasDoImovel = await consultar(`SELECT ID_CONTROLE controle, VALOR_DESCONTO desconto,
				${dataSql('DATA_INICIAL_CALCULO')} inicio, ${dataSql('DATA_FINAL_CALCULO')} fim FROM locacao_parcelas WHERE ${filtroImovel}`, base, transaction);
			for (const p of parcelasDoImovel) {
				const d = await descontoDoPeriodo(locacao, imovel, tipo, p.inicio, p.fim, transaction);
				const desconto = d.percentual > 0 ? centavos((anterior * d.percentual) / 100) : Number(p.desconto) || 0;
				await executar(`UPDATE locacao_parcelas SET VALOR_BRUTO = :anterior, VALOR_DESCONTO = :desconto, VALOR = :liquido, LIG_ID_REAJUSTE = :idAnt
					WHERE ID_CONTROLE = :controle`, { anterior, desconto, liquido: centavos(anterior - desconto), idAnt, controle: p.controle }, transaction);
			}
			await executar(`UPDATE locacao_decimo SET VALOR = :anterior, LIG_ID_REAJUSTE = :idAnt WHERE ${filtroImovel}`, base, transaction);
			if (tipo === 'S') {
				await executar('UPDATE box_subbox SET VALOR_LOCACAO_SUGERIDO = :anterior WHERE ID_SUBBOX = :imovel', base, transaction);
			} else {
				await executar('UPDATE boxes SET VALOR_LOCACAO_SUGERIDO = :anterior, LIG_ID_REAJUSTE = :idAnt WHERE ID_BOX = :imovel AND LIG_ID_REAJUSTE = :codigo', base, transaction);
			}
			await executar(`UPDATE locacao_imoveis SET VALOR_LOCACAO = :anterior, VALOR_ULTIMO_REAJUSTE = :valorAnt, DATA_ULTIMO_REAJUSTE = :dataAnt,
				LIG_ID_REAJUSTE = :idAnt WHERE ${filtroImovel}`, {
				...base, valorAnt: ant ? Number(ant.valor) || 0 : 0, dataAnt: ant && ant.data ? ant.data : '0000-00-00',
			}, transaction);
			resumo.imoveis += 1;
		}
		await executar("UPDATE reajuste_aluguel SET SITUACAO = 'A', DATA_ALTERACAO = :dia WHERE ID_REAJUSTE = :codigo", { dia, codigo }, transaction);
		await executar("UPDATE mvto_reajustes SET DEFINITIVO = 'N' WHERE LIG_ID_REAJUSTE = :codigo", { codigo }, transaction);
		const minimos = await consultar('SELECT LIG_ID_LOCACAO locacao, VALOR_ANTERIOR anterior FROM mvto_reajustefaturloja WHERE LIG_ID_REAJUSTE = :codigo AND LIG_ID_LOCACAO IS NOT NULL',
			{ codigo }, transaction);
		for (const f of minimos) {
			await executar('UPDATE locacoes SET VALOR_MINIMO_FATUR = :valor WHERE ID_LOCACAO = :locacao', { valor: Number(f.anterior) || 0, locacao: Number(f.locacao) }, transaction);
			resumo.locacoes += 1;
		}
	});
	return { antes: r, registro: await lerOuFalhar(codigo), resumo };
}

// ---------------------------------------------------------------- prévia (painel) e parcelas da prévia

/** Resumo para a prévia da listagem: dados, totais, faturamento mínimo e parcelas da prévia. */
async function resumo(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, filtroFilial);
	const [[parc], [fat], maiores] = await Promise.all([
		consultar(`SELECT COUNT(*) qtd, COALESCE(SUM(VALOR_ANTERIOR), 0) anterior, COALESCE(SUM(VALOR_REAJUSTADO - VALOR_DESCONTO), 0) reajustado
			FROM mvto_reajustesparcelas WHERE LIG_ID_REAJUSTE = :codigo`, { codigo }),
		consultar(`SELECT COUNT(*) qtd, COALESCE(SUM(VALOR_ANTERIOR), 0) anterior, COALESCE(SUM(VALOR_REAJUSTADO), 0) reajustado
			FROM mvto_reajustefaturloja WHERE LIG_ID_REAJUSTE = :codigo AND VALOR_ANTERIOR > 0`, { codigo }),
		consultar(`SELECT M.LIG_ID_LOCACAO locacao, TRIM(C.NOME) locatario_nome, SUM(M.VALOR_ANTERIOR) anterior, SUM(M.VALOR_REAJUSTADO) reajustado, COUNT(*) imoveis
			FROM mvto_reajustes M LEFT JOIN locacoes L ON L.ID_LOCACAO = M.LIG_ID_LOCACAO LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
			WHERE M.LIG_ID_REAJUSTE = :codigo GROUP BY M.LIG_ID_LOCACAO, C.NOME ORDER BY SUM(M.VALOR_REAJUSTADO) DESC LIMIT 5`, { codigo }),
	]);
	return {
		...r,
		parcelas_previa: { quantidade: Number(parc.qtd) || 0, total_anterior: Number(parc.anterior) || 0, total_reajustado: Number(parc.reajustado) || 0 },
		faturamento_minimo: { quantidade: Number(fat.qtd) || 0, total_anterior: Number(fat.anterior) || 0, total_reajustado: Number(fat.reajustado) || 0 },
		maiores: maiores.map((m) => ({
			locacao: Number(m.locacao) || 0, locatario_nome: m.locatario_nome || '', imoveis: Number(m.imoveis) || 0,
			total_anterior: Number(m.anterior) || 0, total_reajustado: Number(m.reajustado) || 0,
		})),
	};
}

/** Parcelas calculadas pela prévia (mvto_reajustesparcelas), com locatário e imóvel. */
async function parcelasDaPrevia(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, filtroFilial);
	const linhas = await consultar(`SELECT P.LIG_ID_LOCACAO locacao, P.LIG_ID_IMOVEL imovel, P.PARCELA parcela, P.DECIMO decimo,
		P.VALOR_ANTERIOR valor_anterior, P.VALOR_REAJUSTADO valor_reajustado, P.VALOR_DESCONTO valor_desconto, P.PERC_DESCONTO perc_desconto,
		TRIM(C.NOME) locatario_nome,
		(SELECT ${NOME_IMOVEL('M')} FROM mvto_reajustes M WHERE M.LIG_ID_REAJUSTE = P.LIG_ID_REAJUSTE AND M.LIG_ID_LOCACAO = P.LIG_ID_LOCACAO
			AND M.LIG_ID_IMOVEL = P.LIG_ID_IMOVEL LIMIT 1) imovel_nome
		FROM mvto_reajustesparcelas P LEFT JOIN locacoes L ON L.ID_LOCACAO = P.LIG_ID_LOCACAO LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
		WHERE P.LIG_ID_REAJUSTE = :codigo ORDER BY C.NOME, P.LIG_ID_LOCACAO, P.LIG_ID_IMOVEL, P.DECIMO, P.PARCELA`, { codigo });
	return linhas.map((l) => ({
		locacao: Number(l.locacao) || 0,
		imovel: Number(l.imovel) || 0,
		imovel_nome: l.imovel_nome || '',
		locatario_nome: l.locatario_nome || '',
		parcela: Number(l.parcela) || 0,
		decimo: l.decimo === 'S' ? 'S' : 'N',
		valor_anterior: Number(l.valor_anterior) || 0,
		valor_reajustado: Number(l.valor_reajustado) || 0,
		valor_desconto: Number(l.valor_desconto) || 0,
		perc_desconto: Number(l.perc_desconto) || 0,
		valor_liquido: centavos((Number(l.valor_reajustado) || 0) - (Number(l.valor_desconto) || 0)),
	}));
}

module.exports = {
	ErroReajuste, listar, ler, lerOuFalhar, lerCompleto, calcular, incluir, alterar, removerLocacao, excluir, previa, definitivo, estornar,
	resumo, parcelasDaPrevia, variacao, periodos, reajustar, descrever, codigoReal, br, fmt, pct,
};
