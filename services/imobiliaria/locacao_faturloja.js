const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/locacao_faturloja_filtros');

/*
 * Imobiliária > Faturamento de loja (SAX desktop: IMOBILIARIA/forms_consulta/u_consultafaturamentoloja.pas,
 * forms_cadastro/u_cadastrofaturamentoloja.pas e data_module/u_dm_faturaloja.pas, revisados nos commits 4e4f19126 e
 * 4be37f6d2 do develop): regras, sem HTTP.
 *   - o locatário informa o faturamento da loja no período; o aluguel cobra o excedente: valor calculado =
 *     faturamento × % − mínimo × % (zero quando não passa do mínimo), com o mínimo e o percentual da locação
 *     (locacoes.VALOR_MINIMO_FATUR e PERC_FATUR, gravados no lançamento em PERC_FATUR e VALOR_REFERENCIA);
 *   - 13º dobrado: só com data de referência em janeiro; o mínimo conta em dobro. Na inclusão já vem marcado quando a
 *     locação tem "Faturamento da loja no 13º" dobrado (FATUR_LOJA_DECIMO = 'D'), e o usuário pode desmarcar;
 *   - o cálculo é sempre refeito aqui (a tela só mostra a prévia);
 *   - inclusão: uma locação por vez, um lançamento por imóvel dela com valor informado (todos com a mesma data de
 *     referência), em aberto (A), fora de ordem, numa transação; locação existente, de empresa liberada e ativa;
 *     imóvel da própria locação (locacao_imoveis, com o tipo B/S), sem repetir na mesma inclusão; valor maior que zero;
 *   - alteração: só em aberto (A). Prévia (P) e faturado (F) já estão numa ordem de aluguel e cancelado (C) não muda;
 *     não mexe na situação nem na ordem; refaz o cálculo com o mínimo e o percentual atuais da locação;
 *   - exclusão de vários é tudo ou nada (409 com os em prévia ou faturados);
 *   - lançamento igual (locação, imóvel, data de referência e valor, fora os cancelados) é aviso: a gravação só segue
 *     com a confirmação da tela (confirmar_duplicidade = 'S');
 *   - "Somar na base do IR" (Mais ações): liga SOMA_BASE_IR; não vale para faturado, cancelado, sem valor calculado
 *     nem quem já soma (mensagens do desktop).
 * A empresa do lançamento é a da locação (locacoes.LIG_ID_FILIAL): lançamentos de empresas não liberadas ao usuário
 * não aparecem e respondem "não encontrado". `filtroFilial` é o trecho de filiais.condicao(req, 'L.LIG_ID_FILIAL').
 */

class ErroFaturamento extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'duplicidade' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SQL = filtros.SQL;
const dataSql = filtros.dataSql;
const publico = filtros.publico;
const VALOR_MAXIMO = 99999999.99; // decimal(10,2)
const MAX_IMOVEIS = 200;

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).includes(',') ? String(v).replace(/\./g, '').replace(',', '.') : v);
	return Number.isFinite(n) ? n : NaN;
};
const dataIso = (v) => {
	const t = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t))) return '';
	// 2026-02-31 passa no Date.parse: confere o dia de volta
	const [a, m, d] = t.split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d));
	return data.getUTCMonth() === m - 1 && data.getUTCDate() === d && a >= 1900 && a <= 2200 ? t : '';
};
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sn = (v) => (v === true || ['S', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase()) ? 'S' : 'N');
const tipoImovel = (t) => (String(t || '').toUpperCase() === 'S' ? 'S' : 'B');
const invalido = (problemas) => new ErroFaturamento('invalido', problemas.join(' '), { erros: problemas });
const mesDe = (data) => Number(String(data).slice(5, 7));

// ---------------------------------------------------------------- cálculo (o mesmo do desktop)

/**
 * Valor de referência (mínimo × %, com o mínimo em dobro no 13º dobrado) e excedente sobre o faturamento:
 * RoundTo(faturamento × % / 100, -2) − referência, zero quando não passa dela (u_cadastrofaturamentoloja.pas).
 */
function calcular({ valor, minimo, percentual, dobrado }) {
	const referencia = centavos(((Number(minimo) || 0) * (dobrado ? 2 : 1) * (Number(percentual) || 0)) / 100);
	const sobreFaturamento = centavos(((Number(valor) || 0) * (Number(percentual) || 0)) / 100);
	return { referencia, calculado: sobreFaturamento > referencia ? centavos(sobreFaturamento - referencia) : 0 };
}

// ---------------------------------------------------------------- leitura

const CAMPOS_LEITURA = () => `F.ID_CONTROLE codigo, F.LIG_ID_LOCACAO locacao, L.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome,
	L.LIG_ID_LOCATARIO locatario, TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia,
	F.LIG_ID_IMOVEL imovel, F.TIPO_IMOVEL tipo_imovel, ${SQL.imovel()} imovel_nome,
	${SQL.dataRefer()} data_refer, F.ANO_REF ano_ref, F.MES_REF mes_ref, F.VALOR_FATUR valor_fatur, COALESCE(F.PERC_FATUR, 0) perc_fatur,
	F.VALOR_REFERENCIA valor_referencia, F.VALOR_CALCULADO valor_calculado, F.CALCULAR_DOBRADO calcular_dobrado,
	F.SITUACAO situacao, F.REPASSAR repassar, F.SOMA_BASE_IR soma_base_ir, F.SITUACAO_REPASSE situacao_repasse,
	COALESCE(F.LIG_ID_ORDEM, 0) ordem, COALESCE(F.LIG_ID_MVTO_LOCA, 0) movimento, COALESCE(L.VALOR_MINIMO_FATUR, 0) valor_minimo,
	${dataSql('F.DATA_CADASTRO')} data_cadastro, ${dataSql('F.DATA_ALTERACAO')} data_alteracao, ${SQL.locacaoSituacao()} locacao_situacao`;

function normalizar(l) {
	return {
		...l,
		codigo: codificar(l.codigo),
		numero: Number(l.codigo) || 0,
		locacao: Number(l.locacao) || 0,
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
		imovel: Number(l.imovel) || 0,
		tipo_imovel: tipoImovel(l.tipo_imovel),
		imovel_nome: l.imovel_nome || '',
		data_refer: l.data_refer || '',
		ano_ref: Number(l.ano_ref) || 0,
		mes_ref: Number(l.mes_ref) || 0,
		mes_nome: filtros.MESES[Number(l.mes_ref)] || '',
		valor_fatur: Number(l.valor_fatur) || 0,
		perc_fatur: Number(l.perc_fatur) || 0,
		valor_referencia: Number(l.valor_referencia) || 0,
		valor_calculado: Number(l.valor_calculado) || 0,
		valor_minimo: Number(l.valor_minimo) || 0,
		calcular_dobrado: l.calcular_dobrado === 'S' ? 'S' : 'N',
		repassar: l.repassar === 'S' ? 'S' : 'N',
		soma_base_ir: l.soma_base_ir === 'S' ? 'S' : 'N',
		situacao_repasse: l.situacao_repasse || '',
		ordem: Number(l.ordem) || 0,
		movimento: Number(l.movimento) || 0,
		situacao_nome: filtros.SITUACOES[l.situacao] || l.situacao,
		locacao_situacao: l.locacao_situacao || '',
	};
}

/** Lançamento no formato da tela, ou null (inexistente ou de empresa não liberada). */
async function ler(codigo, filtroFilial = '', transaction) {
	const [l] = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE F.ID_CONTROLE = :codigo ${filtroFilial}`, { codigo }, transaction);
	return l ? normalizar(l) : null;
}

async function lerOuFalhar(codigo, filtroFilial = '', transaction) {
	const r = await ler(codigo, filtroFilial, transaction);
	if (!r) throw new ErroFaturamento('nao_encontrado', `Lançamento de faturamento ${codificar(codigo)} não encontrado.`);
	return r;
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'F.ID_CONTROLE',
	data_refer: 'F.DATA_REFER',
	locacao: 'F.LIG_ID_LOCACAO',
	locatario: 'locatario_nome',
	imovel: 'imovel_nome',
	valor_fatur: 'F.VALOR_FATUR',
	perc_fatur: 'F.PERC_FATUR',
	valor_referencia: 'F.VALOR_REFERENCIA',
	valor_calculado: 'F.VALOR_CALCULADO',
	calcular_dobrado: 'F.CALCULAR_DOBRADO',
	situacao: 'F.SITUACAO',
	repassar: 'F.REPASSAR',
	soma_base_ir: 'F.SOMA_BASE_IR',
	situacao_repasse: 'F.SITUACAO_REPASSE',
	ordem: 'F.LIG_ID_ORDEM',
	filial: 'L.LIG_ID_FILIAL',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, F.ID_CONTROLE DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, F.ID_CONTROLE DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: os lançados por último primeiro
	return 'F.ID_CONTROLE DESC';
}

/** Situações pedidas ("A,P,F"): só as válidas; vazio = todas. */
const situacoesPedidas = (v) => [...new Set(String(v || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => filtros.SITUACOES[s]))];

/**
 * Listagem: busca (número da locação, do locatário ou do lançamento, nome/apelido do locatário e imóvel), filtros da
 * barra (situações, período da data de referência, empresa, locação, imóvel, locatário), filtro avançado, colunas
 * escolhidas, ordem e página. Devolve também os totais do faturamento informado e do valor calculado do filtro.
 */
async function listar(q, { permitido, filtroFilial = '' }) {
	const where = [`F.ID_CONTROLE <> 0 ${filtroFilial}`];
	const repl = {};
	if (parseInt(q.filial, 10) > 0) { where.push('L.LIG_ID_FILIAL = :filial'); repl.filial = parseInt(q.filial, 10); }
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `F.ID_CONTROLE IN (${ids.join(',')})` : '1 = 0');
	}
	const situacoes = situacoesPedidas(q.situacao);
	if (situacoes.length) where.push(`F.SITUACAO IN (${situacoes.map((s) => `'${s}'`).join(',')})`);
	if (dataIso(q.inicio)) { where.push('F.DATA_REFER >= :inicio'); repl.inicio = dataIso(q.inicio); }
	if (dataIso(q.fim)) { where.push('F.DATA_REFER <= :fim'); repl.fim = dataIso(q.fim); }
	for (const [param, coluna] of [['locacao', 'F.LIG_ID_LOCACAO'], ['imovel', 'F.LIG_ID_IMOVEL'], ['locatario', 'L.LIG_ID_LOCATARIO']]) {
		if (parseInt(q[param], 10) > 0) { where.push(`${coluna} = :${param}`); repl[param] = parseInt(q[param], 10); }
	}

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['C.NOME LIKE :texto', 'C.APELIDO LIKE :texto', `COALESCE(${SQL.imovel()}, '') LIKE :texto`];
		if (/^\d+$/.test(texto)) {
			// Número: locação, locatário ou lançamento (o desktop busca pela locação e pelo locatário)
			busca.push('F.LIG_ID_LOCACAO = :numeroBusca', 'L.LIG_ID_LOCATARIO = :numeroBusca', 'F.ID_CONTROLE = :codigoBusca');
			repl.numeroBusca = Number(texto);
			repl.codigoBusca = codigoReal(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroFaturamento('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(F.VALOR_FATUR) faturamento, SUM(F.VALOR_CALCULADO) calculado
		FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const totais = { total: Number(t.total) || 0, faturamento: Number(t.faturamento) || 0, calculado: Number(t.calculado) || 0 };
	if (q.somente_total === '1') return totais;

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { ...totais, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- locação e imóveis (formulário)

const IMOVEIS_DA_LOCACAO = `SELECT li.LIG_ID_IMOVEL imovel, li.TIPO_IMOVEL tipo_imovel,
	IF(li.TIPO_IMOVEL = 'S', (SELECT TRIM(s.IDENTIFICACAO) FROM box_subbox s WHERE s.ID_SUBBOX = li.LIG_ID_IMOVEL),
		(SELECT TRIM(b.NUMERO) FROM boxes b WHERE b.ID_BOX = li.LIG_ID_IMOVEL)) nome
	FROM locacao_imoveis li WHERE li.LIG_ID_LOCACAO = :numero`;

/** Locação com o que o cálculo usa (mínimo, percentual, 13º) — null se não existe ou é de empresa não liberada. */
async function lerLocacao(numeroLocacao, filtroFilial = '') {
	const [l] = await consultar(`SELECT L.ID_LOCACAO numero, L.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome, L.LIG_ID_LOCATARIO locatario,
		TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia, ${SQL.locacaoSituacao()} situacao,
		${dataSql('L.DATA_VIGENCIA_INICIAL')} vigencia_inicial, ${dataSql('L.DATA_VIGENCIA_FINAL')} vigencia_final,
		COALESCE(L.VALOR_MINIMO_FATUR, 0) minimo, COALESCE(L.PERC_FATUR, 0) percentual, IF(L.FATUR_LOJA_DECIMO = 'D', 'D', 'S') decimo
		FROM locacoes L LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
		WHERE L.ID_LOCACAO = :numero ${filtroFilial}`, { numero: numeroLocacao });
	if (!l) return null;
	return {
		numero: Number(l.numero),
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
		situacao: l.situacao,
		vigencia_inicial: l.vigencia_inicial,
		vigencia_final: l.vigencia_final,
		valor_minimo: Number(l.minimo) || 0,
		perc_fatur: Number(l.percentual) || 0,
		fatur_loja_decimo: l.decimo,
	};
}

/**
 * Dados da locação para o formulário (GET /locacao_faturloja/locacao/:numero): locatário, empresa, situação,
 * vigência, mínimo, percentual, 13º e os imóveis dela. Locação de empresa não liberada responde "não encontrada".
 */
async function dadosLocacao(numeroLocacao, { filtroFilial = '' } = {}) {
	const numeroReal = parseInt(numeroLocacao, 10) || 0;
	if (numeroReal <= 0) throw invalido(['Informe o número da locação.']);
	const l = await lerLocacao(numeroReal, filtroFilial);
	if (!l) throw new ErroFaturamento('nao_encontrado', `Locação ${numeroReal} não encontrada nas empresas liberadas para você.`);
	const imoveis = await consultar(`${IMOVEIS_DA_LOCACAO} ORDER BY nome, li.LIG_ID_IMOVEL`, { numero: numeroReal });
	return { ...l, imoveis: imoveis.map((i) => ({ imovel: Number(i.imovel), tipo_imovel: tipoImovel(i.tipo_imovel), nome: i.nome || '' })) };
}

// ---------------------------------------------------------------- validação

/** Confere a locação (existente, liberada; ativa para lançamento novo ou troca de locação). */
async function conferirLocacao(numeroLocacao, { filtroFilial, mesmaDoRegistro }, problemas) {
	if (!(numeroLocacao > 0)) { problemas.push('Informe a locação.'); return null; }
	const l = await lerLocacao(numeroLocacao, filtroFilial);
	if (!l) { problemas.push(`Locação ${numeroLocacao} não encontrada nas empresas liberadas para você.`); return null; }
	if (l.situacao !== 'A' && !mesmaDoRegistro) {
		problemas.push(`A locação ${numeroLocacao} está ${l.situacao === 'C' ? 'cancelada' : 'inativa'}: não recebe lançamentos novos.`);
		return null;
	}
	return l;
}

function lerDataRefer(corpo, problemas) {
	const data = dataIso(corpo.data_refer);
	if (!data) problemas.push('Informe a data de referência do faturamento.');
	const dobrado = sn(corpo.calcular_dobrado) === 'S';
	if (data && dobrado && mesDe(data) !== 1) problemas.push('O 13º dobrado só vale para a data de referência em janeiro.');
	return { data, dobrado };
}

function lerValor(v, rotulo, problemas) {
	const valor = numero(v);
	if (Number.isNaN(valor) || valor <= 0) problemas.push(`${rotulo}: informe o faturamento do período (maior que zero).`);
	else if (valor > VALOR_MAXIMO) problemas.push(`${rotulo}: o valor é maior que o permitido (99.999.999,99).`);
	return centavos(valor);
}

function conferirSn(corpo, campos, problemas) {
	for (const [campo, rotulo] of campos) {
		const v = corpo[campo];
		if (v !== undefined && v !== null && v !== '' && typeof v !== 'boolean' && !['S', 'N'].includes(String(v).toUpperCase())) {
			problemas.push(`${rotulo}: use S ou N.`);
		}
	}
}

const nomeImovel = (i) => `${String(i.imovel).padStart(4, '0')} / ${i.nome || `Imóvel ${i.imovel}`}${i.tipo_imovel === 'S' ? ' (sub-box)' : ''}`;

/** Avisos que não impedem gravar (locação sem percentual: o calculado fica zero). */
function avisosDaLocacao(l) {
	return l && !(l.perc_fatur > 0)
		? [`A locação ${l.numero} não tem "% sobre o faturamento" no cadastro: o valor calculado fica zero. Confira o contrato em Contratos de locação.`]
		: [];
}

/** Lançamentos iguais (locação, imóvel, data de referência e valor), fora os cancelados e o próprio. */
async function iguais(locacao, itens, data, ignorar = 0) {
	if (!itens.length) return [];
	const condicoes = itens.map((_, i) => `(LIG_ID_IMOVEL = :imovel${i} AND TIPO_IMOVEL = :tipo${i} AND VALOR_FATUR = :valor${i})`).join(' OR ');
	const repl = { locacao, data, ignorar };
	itens.forEach((it, i) => { repl[`imovel${i}`] = it.imovel; repl[`tipo${i}`] = it.tipo_imovel; repl[`valor${i}`] = it.valor; });
	return consultar(`SELECT ID_CONTROLE codigo, LIG_ID_IMOVEL imovel, TIPO_IMOVEL tipo_imovel, VALOR_FATUR valor, SITUACAO situacao
		FROM locacao_faturloja WHERE LIG_ID_LOCACAO = :locacao AND DATA_REFER = :data AND SITUACAO <> 'C' AND ID_CONTROLE <> :ignorar
		AND (${condicoes}) ORDER BY ID_CONTROLE`, repl);
}

/** Aviso de possível duplicidade: 409 'duplicidade' até a tela confirmar; depois de confirmado, vira aviso. */
function avisarDuplicidade(repetidos, { data, confirmado, nomes }) {
	if (!repetidos.length) return [];
	const descricao = repetidos.map((r) => `${nomes.get(`${Number(r.imovel)}|${tipoImovel(r.tipo_imovel)}`) || `imóvel ${r.imovel}`} (${fmt(r.valor)}, lançamento ${codificar(r.codigo)})`);
	if (confirmado) return [`Já existia faturamento igual em ${br(data)}: ${descricao.join('; ')}.`];
	throw new ErroFaturamento('duplicidade',
		`Já existe faturamento com o mesmo valor nesta locação para a data ${br(data)}: ${descricao.join('; ')}. Confirme se não está repetido.`,
		{ duplicidade: true, repetidos: repetidos.map((r) => ({ codigo: codificar(r.codigo), imovel: Number(r.imovel), situacao: r.situacao })) });
}

// ---------------------------------------------------------------- gravação

/**
 * Inclui o faturamento de uma locação: um lançamento por imóvel informado (todos numa transação).
 * Corpo: { locacao, data_refer, calcular_dobrado, itens: [{ imovel, tipo_imovel, valor_fatur, repassar }], confirmar_duplicidade }.
 * Devolve { registros, avisos }.
 */
async function incluir(corpo = {}, { filtroFilial = '' } = {}) {
	const problemas = [];
	const locacaoNumero = parseInt(corpo.locacao, 10) || 0;
	const { data, dobrado } = lerDataRefer(corpo, problemas);
	const itensPedidos = Array.isArray(corpo.itens) ? corpo.itens : [];
	if (!itensPedidos.length) problemas.push('Informe o faturamento de pelo menos um imóvel da locação.');
	if (itensPedidos.length > MAX_IMOVEIS) problemas.push(`No máximo ${MAX_IMOVEIS} imóveis por vez.`);
	const locacao = await conferirLocacao(locacaoNumero, { filtroFilial, mesmaDoRegistro: false }, problemas);

	const daLocacao = locacao ? await consultar(IMOVEIS_DA_LOCACAO, { numero: locacao.numero }) : [];
	const nomes = new Map(daLocacao.map((i) => [`${Number(i.imovel)}|${tipoImovel(i.tipo_imovel)}`, nomeImovel({ ...i, tipo_imovel: tipoImovel(i.tipo_imovel) })]));
	const vistos = new Set();
	const itens = [];
	itensPedidos.slice(0, MAX_IMOVEIS).forEach((it, i) => {
		const imovel = parseInt(it && it.imovel, 10) || 0;
		const tipo = tipoImovel(it && it.tipo_imovel);
		const chave = `${imovel}|${tipo}`;
		const rotulo = nomes.get(chave) || `Imóvel ${imovel || i + 1}`;
		conferirSn(it || {}, [['repassar', `${rotulo} - Repassar ao proprietário`]], problemas);
		if (imovel <= 0) { problemas.push(`Linha ${i + 1}: escolha o imóvel da locação.`); return; }
		if (locacao && !nomes.has(chave)) { problemas.push(`O imóvel ${imovel} não pertence à locação ${locacao.numero}.`); return; }
		if (vistos.has(chave)) { problemas.push(`${rotulo}: informado mais de uma vez.`); return; }
		vistos.add(chave);
		const valor = lerValor(it.valor_fatur, rotulo, problemas);
		itens.push({ imovel, tipo_imovel: tipo, valor, repassar: sn(it.repassar), nome: rotulo });
	});
	if (problemas.length) throw invalido(problemas);

	const avisos = [
		...avisosDaLocacao(locacao),
		...avisarDuplicidade(await iguais(locacao.numero, itens, data), { data, confirmado: sn(corpo.confirmar_duplicidade) === 'S', nomes }),
	];
	const calculoBase = { minimo: locacao.valor_minimo, percentual: locacao.perc_fatur, dobrado };
	const criados = await principal.transaction(async (transaction) => {
		const codigos = [];
		for (const it of itens) {
			const { referencia, calculado } = calcular({ ...calculoBase, valor: it.valor });
			const [id] = await principal.query(`INSERT INTO locacao_faturloja (LIG_ID_LOCACAO, LIG_ID_IMOVEL, TIPO_IMOVEL, DATA_REFER, VALOR_FATUR, SITUACAO,
				LIG_ID_ORDEM, REPASSAR, DATA_CADASTRO, DATA_ALTERACAO, SITUACAO_REPASSE, LIG_ID_MVTO_LOCA, SOMA_BASE_IR, VALOR_CALCULADO, ANO_REF,
				MES_REF, PERC_FATUR, VALOR_REFERENCIA, CALCULAR_DOBRADO)
				VALUES (:locacao, :imovel, :tipo, :data, :valor, 'A', 0, :repassar, :hoje, :hoje, 'A', 0, 'N', :calculado, :ano, :mes, :perc,
				:referencia, :dobrado)`, {
				replacements: {
					locacao: locacao.numero, imovel: it.imovel, tipo: it.tipo_imovel, data, valor: it.valor, repassar: it.repassar, hoje: hoje(),
					calculado, ano: Number(data.slice(0, 4)), mes: mesDe(data), perc: locacao.perc_fatur, referencia, dobrado: dobrado ? 'S' : 'N',
				},
				type: QueryTypes.INSERT, transaction,
			});
			codigos.push(Number(id) || 0);
		}
		return codigos;
	});
	const registros = await Promise.all(criados.map((c) => lerOuFalhar(c)));
	return { registros, avisos };
}

/** Situação que impede alterar (prévia, faturado ou cancelado). */
function bloqueioAlterar(r) {
	if (r.situacao === 'F') return `O lançamento ${r.codigo} já foi faturado definitivamente e não pode ser alterado.`;
	if (r.situacao === 'P') return `O lançamento ${r.codigo} está na ordem de faturamento prévia nº ${r.ordem || '?'}: para alterar o valor, exclua ou cancele a prévia antes.`;
	if (r.situacao === 'C') return `O lançamento ${r.codigo} foi cancelado e não pode ser alterado.`;
	return '';
}

/** Situação que impede excluir (prévia ou faturado). */
function bloqueioExcluir(r) {
	if (r.situacao === 'F') return 'já foi faturado definitivamente';
	if (r.situacao === 'P') return `está na ordem de faturamento prévia nº ${r.ordem || '?'}; exclua ou cancele a prévia antes`;
	return '';
}

/**
 * Altera um lançamento em aberto (não mexe na situação nem na ordem) e refaz o cálculo com o mínimo e o percentual
 * atuais da locação. Corpo: { locacao, imovel, tipo_imovel, data_refer, valor_fatur, calcular_dobrado, repassar,
 * soma_base_ir, confirmar_duplicidade }. Devolve { antes, depois, avisos }.
 */
async function alterar(id, corpo = {}, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, filtroFilial);
	const motivo = bloqueioAlterar(antes);
	if (motivo) throw invalido([motivo]);

	const problemas = [];
	const locacaoNumero = parseInt(corpo.locacao, 10) || 0;
	const { data, dobrado } = lerDataRefer(corpo, problemas);
	conferirSn(corpo, [['repassar', 'Repassar ao proprietário'], ['soma_base_ir', 'Somar na base do IR']], problemas);
	const valor = lerValor(corpo.valor_fatur, 'Faturamento', problemas);
	const locacao = await conferirLocacao(locacaoNumero, { filtroFilial, mesmaDoRegistro: locacaoNumero === antes.locacao }, problemas);
	const imovel = parseInt(corpo.imovel, 10) || 0;
	const tipo = tipoImovel(corpo.tipo_imovel);
	let nomes = new Map();
	if (imovel <= 0) problemas.push('Escolha o imóvel da locação.');
	else if (locacao) {
		const daLocacao = await consultar(IMOVEIS_DA_LOCACAO, { numero: locacao.numero });
		nomes = new Map(daLocacao.map((i) => [`${Number(i.imovel)}|${tipoImovel(i.tipo_imovel)}`, nomeImovel({ ...i, tipo_imovel: tipoImovel(i.tipo_imovel) })]));
		if (!nomes.has(`${imovel}|${tipo}`)) problemas.push(`O imóvel ${imovel} não pertence à locação ${locacao.numero}.`);
	}
	if (problemas.length) throw invalido(problemas);

	const avisos = [
		...avisosDaLocacao(locacao),
		...avisarDuplicidade(await iguais(locacao.numero, [{ imovel, tipo_imovel: tipo, valor }], data, codigo),
			{ data, confirmado: sn(corpo.confirmar_duplicidade) === 'S', nomes }),
	];
	const { referencia, calculado } = calcular({ valor, minimo: locacao.valor_minimo, percentual: locacao.perc_fatur, dobrado });
	const [, meta] = await executar(`UPDATE locacao_faturloja SET LIG_ID_LOCACAO = :locacao, LIG_ID_IMOVEL = :imovel, TIPO_IMOVEL = :tipo,
		DATA_REFER = :data, ANO_REF = :ano, MES_REF = :mes, VALOR_FATUR = :valor, PERC_FATUR = :perc, VALOR_REFERENCIA = :referencia,
		VALOR_CALCULADO = :calculado, CALCULAR_DOBRADO = :dobrado, REPASSAR = :repassar, SOMA_BASE_IR = :somaIr, DATA_ALTERACAO = :hoje
		WHERE ID_CONTROLE = :codigo AND SITUACAO = 'A'`, {
		locacao: locacao.numero, imovel, tipo, data, ano: Number(data.slice(0, 4)), mes: mesDe(data), valor, perc: locacao.perc_fatur, referencia,
		calculado, dobrado: dobrado ? 'S' : 'N', repassar: sn(corpo.repassar), somaIr: sn(corpo.soma_base_ir), hoje: hoje(), codigo,
	});
	if (meta && meta.affectedRows === 0) {
		// Nada gravado: a situação pode ter mudado entre a leitura e a gravação (ex.: ordem gerada pelo desktop)
		const agora = await lerOuFalhar(codigo, filtroFilial);
		const motivoAgora = bloqueioAlterar(agora);
		if (motivoAgora) throw invalido([motivoAgora]);
	}
	return { antes, depois: await lerOuFalhar(codigo), avisos };
}

const descrever = (r) => `faturamento de ${br(r.data_refer)} (${fmt(r.valor_fatur)}), locação ${r.locacao}, imóvel ${r.imovel_nome || r.imovel}`;

/** Exclui os lançamentos informados, tudo ou nada (409 com os que estão em prévia ou faturados). Devolve os excluídos. */
async function excluir(ids, { filtroFilial = '' } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw invalido(['Informe os lançamentos a excluir.']);

	const registros = (await Promise.all(codigos.map((c) => ler(c, filtroFilial)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => r.numero));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroFaturamento('nao_encontrado', `Lançamento(s) não encontrado(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);

	const bloqueados = registros.filter((r) => bloqueioExcluir(r)).map((r) => ({
		codigo: r.codigo,
		nome: `Lançamento ${r.codigo} - ${descrever(r)}`,
		usos: [bloqueioExcluir(r)],
	}));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroFaturamento('em_uso', `Nenhum lançamento foi excluído. Não podem ser excluídos: ${lista}. Desmarque esses lançamentos e exclua os demais.`, { bloqueados });
	}
	await executar("DELETE FROM locacao_faturloja WHERE ID_CONTROLE IN (:codigos) AND SITUACAO NOT IN ('F', 'P')", { codigos });
	return registros;
}

/** Mais ações > Somar na base do IR: liga SOMA_BASE_IR (em aberto ou prévia, com valor calculado). Devolve { antes, depois }. */
async function somarBaseIr(id, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, filtroFilial);
	if (antes.situacao === 'F') throw invalido([`O lançamento ${antes.codigo} já foi faturado definitivamente.`]);
	if (antes.situacao === 'C') throw invalido([`O lançamento ${antes.codigo} foi cancelado.`]);
	if (!(antes.valor_calculado > 0)) throw invalido([`O lançamento ${antes.codigo} não tem valor calculado para somar.`]);
	if (antes.soma_base_ir === 'S') throw invalido([`O lançamento ${antes.codigo} já está configurado para somar na base do IR.`]);
	await executar("UPDATE locacao_faturloja SET SOMA_BASE_IR = 'S', DATA_ALTERACAO = :hoje WHERE ID_CONTROLE = :codigo AND SITUACAO IN ('A', 'P')", { codigo, hoje: hoje() });
	return { antes, depois: await lerOuFalhar(codigo) };
}

// ---------------------------------------------------------------- prévia

/** Resumo para a prévia: o lançamento, a locação (vigência, situação, mínimo, percentual) e a ordem de aluguel. */
async function resumo(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, filtroFilial);
	const locacao = await lerLocacao(r.locacao);
	const [ordem] = r.ordem ? await consultar(`SELECT ID_ORDEM codigo, TRIM(DESCRICAO) descricao, SITUACAO situacao,
		${dataSql('VENCIMENTO_INICIAL')} vencimento_inicial, ${dataSql('VENCIMENTO_FINAL')} vencimento_final,
		${dataSql('DATA_FATURAMENTO')} faturamento FROM ordens_locacao_parcelas WHERE ID_ORDEM = :o`, { o: r.ordem }).catch(() => []) : [];
	return {
		...r,
		locacao_dados: locacao,
		ordem_dados: ordem ? { ...ordem, codigo: Number(ordem.codigo), descricao: ordem.descricao || '', situacao_nome: filtros.SITUACOES[ordem.situacao] || ordem.situacao } : null,
	};
}

module.exports = {
	ErroFaturamento, listar, ler, lerOuFalhar, incluir, alterar, excluir, somarBaseIr, resumo, dadosLocacao, descrever, calcular,
	codigoReal, br, fmt,
};
