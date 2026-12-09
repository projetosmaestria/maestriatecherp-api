const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/ordem_locacao_filtros');

/*
 * Imobiliária > Ordens de Faturamento > Aluguéis (SAX desktop: IMOBILIARIA/forms_consulta/u_consultaordenslocacoes.pas,
 * forms_cadastro/u_cadastroordenslocacoes.pas e data_module/u_dm_ordens_locacoes.pas): regras, sem HTTP. Fase 1 do
 * SAX Web: listagem, cadastro (com o "Filtrar"), exclusão e consultas. Prévia e faturamento definitivo:
 * ordem_locacao_faturamento.js. Estornos e ajustes da ordem faturada: ordem_locacao_estorno.js.
 *   - a ordem fica em principal.ordens_locacao_parcelas (apesar do nome, é o cabeçalho); as locações do filtro em
 *     ordens_locacao_filtro (chave estrangeira para a ordem: a ordem é gravada antes do filtro);
 *   - os itens (parcelas, 13º, extras e faturamento de loja) são ligados pela coluna LIG_ID_ORDEM das tabelas deles;
 *     "sem ordem" é 0 ou NULL;
 *   - o "Filtrar" segue o btnFiltrarClick do desktop: locação ativa e aprovada, da empresa, no período (parcelas, 13º e
 *     extras pelo vencimento; faturamento de loja pela data de referência), não faturada/cancelada (extras e fatur.
 *     loja em aberto ou prévia), sem ordem ou desta ordem (alteração); 13º só de locação que calcula 13º; tipo de
 *     recebimento opcional só nas parcelas; lista de locações opcional;
 *   - a gravação refaz o filtro no servidor e recusa item que não esteja nele; tudo numa transação;
 *   - ordem em prévia (P) com os itens mudados: o movimento não definitivo é apagado e a ordem volta a "Em aberto"
 *     (precisa nova prévia); ordem faturada (F) ou cancelada (C) não é alterada (409);
 *   - exclusão tudo ou nada: 409 com o que impede (faturada, itens faturados, títulos gerados, movimento definitivo,
 *     uso no repasse).
 *   - item cancelado (C) que estava ligado à ordem é só desligado (não volta a "Em aberto").
 * A empresa da ordem é O.LIG_ID_FILIAL: ordens de empresas não liberadas ao usuário não aparecem e respondem "não
 * encontrada". `filtroFilial` é o trecho de filiais.condicao(req, 'O.LIG_ID_FILIAL').
 */

class ErroOrdem extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SQL = filtros.SQL;
const dataSql = filtros.dataSql;
const dataValida = filtros.dataValida;
const publico = filtros.publico;
const financeiro = filtros.financeiro;

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const dataIso = (v) => {
	const t = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const [a, m, d] = t.split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d));
	return data.getUTCMonth() === m - 1 && data.getUTCDate() === d && a >= 1900 && a <= 2200 ? t : '';
};
/** Último dia do mês da data (AAAA-MM-DD). */
const fimDoMes = (iso) => {
	const [a, m] = iso.split('-').map(Number);
	return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sn = (v) => (v === true || ['S', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase()) ? 'S' : 'N');
const inteiro = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : 0; };
const listaIds = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(inteiro).filter((n) => n > 0))];
const invalido = (problemas) => new ErroOrdem('invalido', problemas.join(' '), { erros: problemas });
const SEM_DATA = '0000-00-00';

// ---------------------------------------------------------------- tipos de item

/*
 * Os quatro tipos de item da ordem. `data` é a coluna do período do filtro; `situacoes` a regra do desktop;
 * `considerar` o campo da ordem que liga o tipo.
 */
const TIPOS = {
	parcelas: {
		rotulo: 'Parcelas', singular: 'parcela', tabela: 'locacao_parcelas', a: 'LP', data: 'LP.VENCIMENTO',
		situacoes: "LP.SITUACAO NOT IN ('F', 'C')", considerar: 'considerar_parcelas', coluna: 'CONSIDERAR_PARCELAS',
		campos: () => `BT.TIPOADM tipo_adm, LP.PARCELA parcela, ${dataSql('LP.VENCIMENTO')} vencimento, COALESCE(LP.VALOR_BRUTO, LP.VALOR) valor_bruto,
			LP.VALOR_DESCONTO valor_desconto, LP.VALOR valor, LP.LIG_TIPO_RECEBIMENTO tipo_recebimento, TRIM(R.NOME) tipo_recebimento_nome`,
		joins: () => `LEFT JOIN ${financeiro()}.tip_rece R ON R.CODIGO = LP.LIG_TIPO_RECEBIMENTO
			LEFT JOIN box_tipoadmin BT ON BT.ID_TIPO = IF(LP.TIPO_IMOVEL = 'S', SU.LIG_ID_TIPOADMIN, BO.LIG_ID_TIPOADMIN)`,
		ordem: 'imovel_nome, LP.VENCIMENTO, LP.ID_CONTROLE',
	},
	decimos: {
		rotulo: '13º', singular: 'parcela do 13º', tabela: 'locacao_decimo', a: 'LD', data: 'LD.VENCIMENTO',
		situacoes: "LD.SITUACAO NOT IN ('F', 'C')", extra: "L.CALCULAR_13_SALARIO = 'S'", considerar: 'decimo_terceiro', coluna: 'DECIMO_TERCEIRO',
		campos: () => `LD.PARCELA parcela, ${dataSql('LD.VENCIMENTO')} vencimento, LD.VALOR valor`,
		joins: () => '',
		ordem: 'imovel_nome, LD.VENCIMENTO, LD.ID_CONTROLE',
	},
	extras: {
		rotulo: 'Extras', singular: 'lançamento extra', tabela: 'locacao_extras', a: 'E', data: 'E.VENCIMENTO',
		situacoes: "E.SITUACAO IN ('A', 'P')", considerar: 'considerar_extras', coluna: 'CONSIDERAR_EXTRAS',
		campos: () => `E.LIG_ID_SERVICO servico, TRIM(S.APLICACAO) servico_nome, E.PARCELA parcela, ${dataSql('E.VENCIMENTO')} vencimento,
			E.VALOR_EXTRA valor, IF(E.DEB_CRE = 'C', 'C', 'D') deb_cre, TRIM(E.OBSERVACAO) observacao, E.REPASSAR repassar`,
		joins: () => `LEFT JOIN ${publico()}.cad_serv S ON S.CODIGO = E.LIG_ID_SERVICO`,
		ordem: 'imovel_nome, E.VENCIMENTO, E.ID_CONTROLE',
	},
	faturloja: {
		rotulo: 'Faturamento de loja', singular: 'faturamento de loja', tabela: 'locacao_faturloja', a: 'F', data: 'F.DATA_REFER',
		situacoes: "F.SITUACAO IN ('A', 'P')", considerar: 'considerar_faturloja', coluna: 'CONSIDERAR_FATURLOJA',
		campos: () => `${dataSql('F.DATA_REFER')} data_refer, F.VALOR_FATUR valor_fatur, COALESCE(F.PERC_FATUR, 0) perc_fatur,
			F.VALOR_REFERENCIA valor_referencia, COALESCE(L.VALOR_MINIMO_FATUR, 0) valor_minimo_fatur, F.VALOR_CALCULADO valor_calculado,
			F.VALOR_CALCULADO valor, F.REPASSAR repassar`,
		joins: () => '',
		ordem: 'imovel_nome, F.DATA_REFER, F.ID_CONTROLE',
	},
};
const CHAVES_TIPOS = Object.keys(TIPOS);
const SITUACOES_ITEM = { A: 'Em aberto', P: 'Prévia', F: 'Faturado', C: 'Cancelado' };
const TIPOS_ADM = { P: 'Própria', A: 'Administrada' };

/** SELECT de um tipo de item (sem o WHERE). */
function selectItens(chave) {
	const t = TIPOS[chave];
	const a = t.a;
	return `SELECT ${a}.ID_CONTROLE id, ${a}.LIG_ID_LOCACAO locacao, L.LIG_ID_FILIAL filial, L.LIG_ID_LOCATARIO locatario,
		TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia, ${a}.LIG_ID_IMOVEL imovel, ${a}.TIPO_IMOVEL tipo_imovel,
		TRIM(IF(${a}.TIPO_IMOVEL = 'S', SU.IDENTIFICACAO, BO.NUMERO)) imovel_nome, ${a}.SITUACAO situacao,
		COALESCE(${a}.LIG_ID_ORDEM, 0) ordem, COALESCE(${a}.LIG_ID_MVTO_LOCA, 0) movimento, ${t.campos()}
		FROM ${t.tabela} ${a}
		JOIN locacoes L ON L.ID_LOCACAO = ${a}.LIG_ID_LOCACAO
		LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
		LEFT JOIN boxes BO ON BO.ID_BOX = ${a}.LIG_ID_IMOVEL AND ${a}.TIPO_IMOVEL <> 'S'
		LEFT JOIN box_subbox SU ON SU.ID_SUBBOX = ${a}.LIG_ID_IMOVEL AND ${a}.TIPO_IMOVEL = 'S'
		${t.joins()}`;
}

function normalizarItem(chave, i) {
	const n = (v) => Number(v) || 0;
	const base = {
		id: n(i.id), locacao: n(i.locacao), filial: n(i.filial), locatario: n(i.locatario), locatario_nome: i.locatario_nome || '',
		locatario_fantasia: i.locatario_fantasia || '', imovel: n(i.imovel), tipo_imovel: i.tipo_imovel === 'S' ? 'S' : 'B',
		imovel_nome: i.imovel_nome || '', situacao: i.situacao || 'A', situacao_nome: SITUACOES_ITEM[i.situacao] || i.situacao || '',
		ordem: codificar(i.ordem), movimento: n(i.movimento), valor: centavos(i.valor),
	};
	if (chave === 'parcelas') {
		return {
			...base, parcela: n(i.parcela), vencimento: i.vencimento || '', valor_bruto: centavos(i.valor_bruto), valor_desconto: centavos(i.valor_desconto),
			tipo_recebimento: n(i.tipo_recebimento), tipo_recebimento_nome: i.tipo_recebimento_nome || '',
			tipo_adm: i.tipo_adm || '', tipo_adm_nome: TIPOS_ADM[i.tipo_adm] || 'Não cadastrado', tipo_loja: TIPOS_ADM[i.tipo_adm] || 'Não cadastrado',
		};
	}
	if (chave === 'decimos') return { ...base, parcela: n(i.parcela), vencimento: i.vencimento || '' };
	if (chave === 'extras') {
		return {
			...base, servico: n(i.servico), servico_nome: i.servico_nome || '', parcela: n(i.parcela), vencimento: i.vencimento || '',
			deb_cre: i.deb_cre, deb_cre_nome: i.deb_cre === 'C' ? 'Crédito' : 'Débito', observacao: i.observacao || '', obs: i.observacao || '', repassar: i.repassar === 'S' ? 'S' : 'N',
		};
	}
	return {
		...base, data_refer: i.data_refer || '', valor_fatur: centavos(i.valor_fatur), perc_fatur: n(i.perc_fatur),
		valor_referencia: centavos(i.valor_referencia), valor_minimo_fatur: centavos(i.valor_minimo_fatur), valor_calculado: centavos(i.valor_calculado),
		repassar: i.repassar === 'S' ? 'S' : 'N',
	};
}

/** Totais como o desktop (AtualizarTotal*): extras = créditos − débitos; faturamento de loja pelo valor calculado. */
function totalizar(itens) {
	const soma = (lista) => centavos((lista || []).reduce((t, i) => t + (Number(i.valor) || 0), 0));
	const extras = itens.extras || [];
	const credito = soma(extras.filter((e) => e.deb_cre === 'C'));
	const debito = soma(extras.filter((e) => e.deb_cre !== 'C'));
	const totais = {
		parcelas: soma(itens.parcelas), decimos: soma(itens.decimos), extras_credito: credito, extras_debito: debito,
		extras: centavos(credito - debito), faturloja: soma(itens.faturloja),
	};
	totais.geral = centavos(totais.parcelas + totais.decimos + totais.extras + totais.faturloja);
	return totais;
}

/** Itens ligados à ordem (todas as situações), no formato do filtrar. */
async function itensDaOrdem(codigo, transaction) {
	const itens = {};
	await Promise.all(CHAVES_TIPOS.map(async (chave) => {
		const t = TIPOS[chave];
		const linhas = await consultar(`${selectItens(chave)} WHERE ${t.a}.LIG_ID_ORDEM = :codigo ORDER BY ${t.ordem}`, { codigo }, transaction);
		itens[chave] = linhas.map((i) => normalizarItem(chave, i));
	}));
	return itens;
}

// ---------------------------------------------------------------- leitura da ordem

const CAMPOS_ORDEM = () => `O.ID_ORDEM codigo, TRIM(O.DESCRICAO) descricao, O.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome,
	COALESCE(O.SITUACAO, 'A') situacao, ${dataSql('O.DATA_CADASTRO')} data_cadastro, ${dataSql('O.DATA_ALTERACAO')} data_alteracao,
	${dataSql('O.DATA_FATURAMENTO')} data_faturamento, ${dataSql('O.DATA_REFER_FATUR')} data_refer_fatur, ${SQL.mesReferencia()} mes_referencia,
	${dataSql('O.VENCIMENTO_INICIAL')} vencimento_inicial, ${dataSql('O.VENCIMENTO_FINAL')} vencimento_final,
	O.CONSIDERAR_PARCELAS considerar_parcelas, O.CONSIDERAR_EXTRAS considerar_extras, O.CONSIDERAR_FATURLOJA considerar_faturloja,
	O.DECIMO_TERCEIRO decimo_terceiro, O.CONSIDERAR_TIPRECE_PARCELAS considerar_tiprece_parcelas, COALESCE(O.TOTAL_VALOR, 0) total_valor,
	COALESCE(O.LIG_ID_PLANO_FINANCEIRO, 0) plano_financeiro, ${SQL.plano()} plano_nome,
	COALESCE(O.LIG_TIPO_RECEBIMENTO_EXTRAS, 0) tipo_recebimento, ${SQL.tipoRecebimento()} tipo_recebimento_nome,
	COALESCE(O.TIPO_RECEBIMENTO_ID, 0) tipo_recebimento_filtro, ${SQL.tipoRecebimentoFiltro()} tipo_recebimento_filtro_nome,
	${dataSql('O.DATA_VENCIMENTO_EXTRAS')} data_vencimento_extras, ${SQL.qtdLocacoes()} qtd_locacoes`;

function normalizar(o) {
	const s = (v) => (v === 'S' ? 'S' : 'N');
	return {
		...o,
		codigo: codificar(o.codigo),
		numero: Number(o.codigo) || 0,
		descricao: o.descricao || '',
		filial: Number(o.filial) || 0,
		empresa_nome: String(o.empresa_nome || '').trim(),
		situacao: o.situacao || 'A',
		situacao_nome: filtros.SITUACOES[o.situacao] || o.situacao || '',
		mes_referencia: o.mes_referencia || '',
		considerar_parcelas: s(o.considerar_parcelas),
		considerar_extras: s(o.considerar_extras),
		considerar_faturloja: s(o.considerar_faturloja),
		decimo_terceiro: s(o.decimo_terceiro),
		considerar_tiprece_parcelas: s(o.considerar_tiprece_parcelas),
		total_valor: centavos(o.total_valor),
		plano_financeiro: Number(o.plano_financeiro) || 0,
		plano_nome: o.plano_nome || '',
		tipo_recebimento: Number(o.tipo_recebimento) || 0,
		tipo_recebimento_nome: o.tipo_recebimento_nome || '',
		tipo_recebimento_filtro: Number(o.tipo_recebimento_filtro) || 0,
		tipo_recebimento_filtro_nome: o.tipo_recebimento_filtro_nome || '',
		qtd_locacoes: Number(o.qtd_locacoes) || 0,
	};
}

/** Ordem (cabeçalho) no formato da tela, ou null (inexistente ou de empresa não liberada). */
async function ler(codigo, filtroFilial = '', transaction) {
	const [o] = await consultar(`SELECT ${CAMPOS_ORDEM()} FROM ${filtros.FROM()} WHERE O.ID_ORDEM = :codigo ${filtroFilial}`, { codigo }, transaction);
	return o ? normalizar(o) : null;
}

async function lerOuFalhar(codigo, filtroFilial = '', transaction) {
	const o = await ler(codigo, filtroFilial, transaction);
	if (!o) throw new ErroOrdem('nao_encontrado', `Ordem de aluguel ${codificar(codigo)} não encontrada.`);
	return o;
}

/** Locações do filtro da ordem, com locatário e imóveis. */
async function locacoesDaOrdem(codigo, transaction) {
	const linhas = await consultar(`SELECT f.LIG_ID_LOCACAO locacao, L.LIG_ID_FILIAL filial, L.LIG_ID_LOCATARIO locatario,
		TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia,
		(SELECT GROUP_CONCAT(TRIM(IF(li.TIPO_IMOVEL = 'S', (SELECT s.IDENTIFICACAO FROM box_subbox s WHERE s.ID_SUBBOX = li.LIG_ID_IMOVEL),
			(SELECT b.NUMERO FROM boxes b WHERE b.ID_BOX = li.LIG_ID_IMOVEL))) ORDER BY li.ID_CONTROLE SEPARATOR ', ')
			FROM locacao_imoveis li WHERE li.LIG_ID_LOCACAO = f.LIG_ID_LOCACAO) imoveis,
		IF(L.ID_LOCACAO IS NULL, '', IF(${dataValida('L.DATA_CANCELAMENTO')}, 'C', IF(L.ATIVO = 'True', 'A', 'I'))) situacao_locacao
		FROM ordens_locacao_filtro f
		LEFT JOIN locacoes L ON L.ID_LOCACAO = f.LIG_ID_LOCACAO
		LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
		WHERE f.LIG_ID_ORDEM = :codigo AND COALESCE(f.LIG_ID_LOCACAO, 0) > 0 ORDER BY f.ID`, { codigo }, transaction);
	const nomes = { A: 'Ativa', I: 'Inativa', C: 'Cancelada', '': 'Não encontrada' };
	return linhas.map((l) => ({
		locacao: Number(l.locacao), filial: Number(l.filial) || 0, locatario: Number(l.locatario) || 0, locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '', imoveis_texto: l.imoveis || '', situacao_locacao: l.situacao_locacao || '',
		situacao_locacao_nome: nomes[l.situacao_locacao || ''],
	}));
}

/** GET /ordem_locacao/:id — a ordem, as locações do filtro e os itens ligados (com os totais). */
async function lerCompleto(id, filtroFilial = '', transaction) {
	const codigo = codigoReal(id);
	const ordem = await lerOuFalhar(codigo, filtroFilial, transaction);
	const [locacoes, itens] = await Promise.all([locacoesDaOrdem(codigo, transaction), itensDaOrdem(codigo, transaction)]);
	return { ...ordem, locacoes, ...itens, totais: totalizar(itens) };
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'O.ID_ORDEM',
	descricao: 'O.DESCRICAO',
	filial: 'O.LIG_ID_FILIAL',
	situacao: 'O.SITUACAO',
	data_cadastro: 'O.DATA_CADASTRO',
	data_alteracao: 'O.DATA_ALTERACAO',
	data_faturamento: 'O.DATA_FATURAMENTO',
	data_refer_fatur: 'O.DATA_REFER_FATUR',
	vencimento_inicial: 'O.VENCIMENTO_INICIAL',
	vencimento_final: 'O.VENCIMENTO_FINAL',
	total_valor: 'O.TOTAL_VALOR',
	plano_financeiro: 'plano_nome',
	tipo_recebimento: 'tipo_recebimento_nome',
	tipo_recebimento_filtro: 'tipo_recebimento_filtro_nome',
	data_vencimento_extras: 'O.DATA_VENCIMENTO_EXTRAS',
	qtd_locacoes: 'qtd_locacoes',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, O.ID_ORDEM DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, O.ID_ORDEM DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: as mais novas primeiro
	return 'O.ID_ORDEM DESC';
}

/** Situações pedidas ("A,P,F"): só as válidas; vazio = todas. */
const situacoesPedidas = (v) => [...new Set(String(v || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => filtros.SITUACOES[s]))];

/**
 * Listagem: busca (número da ordem, descrição, locatário/imóvel/proprietário do movimento gerado ou locatário das
 * locações do filtro), situações, período de cadastro, mês de referência, empresa, locação, ids, filtro avançado,
 * colunas escolhidas, ordem e página. Devolve também o total do valor das ordens do filtro.
 */
async function listar(q, { permitido, filtroFilial = '' }) {
	const where = [`O.ID_ORDEM <> 0 ${filtroFilial}`];
	const repl = {};
	if (inteiro(q.filial)) { where.push('O.LIG_ID_FILIAL = :filial'); repl.filial = inteiro(q.filial); }
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `O.ID_ORDEM IN (${ids.join(',')})` : '1 = 0');
	}
	const situacoes = situacoesPedidas(q.situacao);
	if (situacoes.length) where.push(`COALESCE(O.SITUACAO, 'A') IN (${situacoes.map((s) => `'${s}'`).join(',')})`);
	if (dataIso(q.inicio)) { where.push('O.DATA_CADASTRO >= :inicio'); repl.inicio = dataIso(q.inicio); }
	if (dataIso(q.fim)) { where.push('O.DATA_CADASTRO <= :fim'); repl.fim = dataIso(q.fim); }
	if (dataIso(q.referencia_inicio)) { where.push('O.DATA_REFER_FATUR >= :refInicio'); repl.refInicio = dataIso(q.referencia_inicio); }
	if (dataIso(q.referencia_fim)) { where.push('O.DATA_REFER_FATUR <= :refFim'); repl.refFim = dataIso(q.referencia_fim); }
	if (inteiro(q.locacao)) { where.push(SQL.temLocacao(':locacao')); repl.locacao = inteiro(q.locacao); }

	const texto = String(q.texto || '').trim().slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = [
			"COALESCE(O.DESCRICAO, '') LIKE :texto",
			// Como o desktop: locatário, imóvel e proprietário do movimento gerado pela prévia/faturamento
			`EXISTS (SELECT 1 FROM mvto_locacoes x LEFT JOIN boxes b ON b.ID_BOX = x.LIG_ID_IMOVEL
				LEFT JOIN locacoes lo ON lo.ID_LOCACAO = x.LIG_ID_LOCACAO LEFT JOIN ${publico()}.cad_clie cc ON cc.CODIGO = lo.LIG_ID_LOCATARIO
				LEFT JOIN ${publico()}.cad_forn ff ON ff.CODIGO = x.LIG_ID_PROPRIETARIO
				WHERE x.LIG_ID_ORDEM = O.ID_ORDEM AND (cc.NOME LIKE :texto OR cc.APELIDO LIKE :texto OR b.NUMERO LIKE :texto
					OR ff.RAZAO_SOCIAL LIKE :texto OR ff.NOME_FANTASIA LIKE :texto))`,
			// Ordem ainda sem movimento: locatário das locações do filtro
			`EXISTS (SELECT 1 FROM ordens_locacao_filtro f JOIN locacoes lo ON lo.ID_LOCACAO = f.LIG_ID_LOCACAO
				JOIN ${publico()}.cad_clie cc ON cc.CODIGO = lo.LIG_ID_LOCATARIO
				WHERE f.LIG_ID_ORDEM = O.ID_ORDEM AND (cc.NOME LIKE :texto OR cc.APELIDO LIKE :texto))`,
		];
		if (/^\d+$/.test(texto)) {
			busca.unshift('O.ID_ORDEM = :codigoBusca');
			repl.codigoBusca = codigoReal(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroOrdem('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(O.TOTAL_VALOR) total_valor FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const totais = { total: Number(t.total) || 0, total_valor: centavos(t.total_valor) };
	const resposta = { ...totais, totais: { total_valor: totais.total_valor } };
	if (q.somente_total === '1') return resposta;

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_ORDEM()} ${colunasGrid.selectExtra(catalogo, extras)}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { ...resposta, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- opções e parâmetros

/** Parâmetros da imobiliária da empresa (contabil_param_imobiliaria; ver uIntegraContab.pas). */
async function parametrosEmpresa(filiaisPedidas) {
	if (!filiaisPedidas.length) return new Map();
	const linhas = await consultar(`SELECT LIG_ID_FILIAL filial, CONSIDERAR_TIPRECE_PARCELAS tiprece, COALESCE(IMOBILIARIA_COD_LOCACAO, 0) locacao,
		COALESCE(IMOBILIARIA_COD_TAXAADM, 0) taxa_adm, COALESCE(IMOBILIARIA_COD_FATURLOJA, 0) faturloja, COALESCE(IMOBILIARIA_COD_IRRF, 0) irrf
		FROM contabil_param_imobiliaria WHERE LIG_ID_FILIAL IN (:filiais) ORDER BY ID`, { filiais: filiaisPedidas });
	const mapa = new Map();
	for (const l of linhas) {
		const servicos = { locacao: Number(l.locacao) || 0, taxa_adm: Number(l.taxa_adm) || 0, faturloja: Number(l.faturloja) || 0, irrf: Number(l.irrf) || 0 };
		mapa.set(Number(l.filial), {
			filial: Number(l.filial),
			considerar_tiprece_parcelas: l.tiprece === 'S' ? 'S' : 'N',
			servicos,
			// Locação, taxa de administração e faturamento de loja são obrigatórios para faturar; o IR só vale com serviço (> 0)
			servicos_configurados: servicos.locacao > 0 && servicos.taxa_adm > 0 && servicos.faturloja > 0,
			calcula_irrf: servicos.irrf > 0,
		});
	}
	return mapa;
}

const parametroPadrao = (filial) => ({
	filial, considerar_tiprece_parcelas: 'N', servicos: { locacao: 0, taxa_adm: 0, faturloja: 0, irrf: 0 }, servicos_configurados: false, calcula_irrf: false,
});

/** GET /ordem_locacao/opcoes — empresas liberadas, tipos de recebimento ativos e os parâmetros de cada empresa. */
async function opcoes(empresas) {
	const [tipos, parametros] = await Promise.all([filtros.tiposRecebimento(), parametrosEmpresa(empresas.map((e) => e.filial))]);
	const doParametro = (e) => parametros.get(e.filial) || parametroPadrao(e.filial);
	return {
		// Cada empresa já com o parâmetro e os serviços (formato lido pela tela); `parametros` repete o detalhe
		empresas: empresas.map((e) => ({
			...e, considerar_tiprece_parcelas: doParametro(e).considerar_tiprece_parcelas, servicos_configurados: doParametro(e).servicos_configurados,
		})),
		tipos_recebimento: tipos,
		parametros: empresas.map(doParametro),
	};
}

// ---------------------------------------------------------------- filtrar (sem gravar)

/**
 * Os itens que podem entrar na ordem (o "Filtrar" do desktop). p: { codigo, filial, vencimento_inicial,
 * vencimento_final, considerar_parcelas, considerar_extras, considerar_faturloja, decimo_terceiro,
 * tipo_recebimento_filtro, locacoes }. Só os tipos marcados são consultados.
 */
async function itensDisponiveis(p, transaction) {
	const itens = { parcelas: [], decimos: [], extras: [], faturloja: [] };
	await Promise.all(CHAVES_TIPOS.map(async (chave) => {
		if (p[TIPOS[chave].considerar] !== 'S') return;
		const t = TIPOS[chave];
		const a = t.a;
		const where = [
			`${a}.ID_CONTROLE > 0`,
			"L.ATIVO = 'True'",
			// Aprovada: como o desktop (DATA_APROVACAO <> 0)
			"(L.DATA_APROVACAO IS NOT NULL AND L.DATA_APROVACAO <> '0000-00-00')",
			'L.LIG_ID_FILIAL = :filial',
			t.situacoes,
			`(${a}.LIG_ID_ORDEM = 0 OR ${a}.LIG_ID_ORDEM IS NULL${p.codigo ? ` OR ${a}.LIG_ID_ORDEM = :codigo` : ''})`,
			`${t.data} <= :fim`,
		];
		const repl = { filial: p.filial, fim: p.vencimento_final, codigo: p.codigo || 0 };
		if (p.vencimento_inicial) { where.push(`${t.data} >= :inicio`); repl.inicio = p.vencimento_inicial; }
		if (t.extra) where.push(t.extra);
		if (p.locacoes.length) { where.push(`${a}.LIG_ID_LOCACAO IN (:locacoes)`); repl.locacoes = p.locacoes; }
		if (chave === 'parcelas' && p.tipo_recebimento_filtro) { where.push('LP.LIG_TIPO_RECEBIMENTO = :tipo'); repl.tipo = p.tipo_recebimento_filtro; }
		const linhas = await consultar(`${selectItens(chave)} WHERE ${where.join(' AND ')} ORDER BY ${t.ordem}`, repl, transaction);
		itens[chave] = linhas.map((i) => normalizarItem(chave, i));
	}));
	return itens;
}

/** Lê e confere os parâmetros do filtro (os mesmos do filtrar e da gravação). */
function lerParametrosFiltro(corpo, problemas) {
	const p = {
		codigo: codigoReal(corpo.codigo),
		filial: inteiro(corpo.filial),
		vencimento_inicial: dataIso(corpo.vencimento_inicial),
		vencimento_final: dataIso(corpo.vencimento_final),
		considerar_parcelas: sn(corpo.considerar_parcelas),
		considerar_extras: sn(corpo.considerar_extras),
		considerar_faturloja: sn(corpo.considerar_faturloja),
		decimo_terceiro: sn(corpo.decimo_terceiro),
		tipo_recebimento_filtro: inteiro(corpo.tipo_recebimento_filtro),
		locacoes: listaIds((corpo.locacoes || []).map ? (corpo.locacoes || []).map((l) => (l && typeof l === 'object' ? l.locacao : l)) : corpo.locacoes),
	};
	if (!p.filial) problemas.push('Informe a empresa.');
	if (!p.vencimento_final) problemas.push('Informe o vencimento final do filtro.');
	if (corpo.vencimento_inicial && !p.vencimento_inicial) problemas.push('Vencimento inicial inválido.');
	if (p.vencimento_inicial && p.vencimento_final && p.vencimento_inicial > p.vencimento_final) problemas.push('O vencimento inicial é depois do vencimento final.');
	if (CHAVES_TIPOS.every((c) => p[TIPOS[c].considerar] !== 'S')) problemas.push('Marque o que a ordem considera (parcelas, extras, faturamento de loja ou 13º).');
	return p;
}

/** POST /ordem_locacao/filtrar — o "Filtrar" do cadastro, sem gravar nada. */
async function filtrar(corpo = {}, { filtroFilial = '', liberada } = {}) {
	const problemas = [];
	const p = lerParametrosFiltro(corpo, problemas);
	if (p.filial && liberada && !(await liberada(p.filial))) problemas.push(`A empresa ${p.filial} não está liberada para você.`);
	if (p.codigo) {
		const ordem = await ler(p.codigo, filtroFilial);
		if (!ordem) throw new ErroOrdem('nao_encontrado', `Ordem de aluguel ${codificar(p.codigo)} não encontrada.`);
	}
	if (problemas.length) throw invalido(problemas);
	const itens = await itensDisponiveis(p);
	return { ...itens, totais: totalizar(itens) };
}

/** GET /ordem_locacao/locacoes_periodo — locações que já estão em outra ordem do mesmo período (só aviso, como o desktop). */
async function locacoesPeriodo(q, { filtroFilial = '' } = {}) {
	const inicio = dataIso(q.inicio);
	const fim = dataIso(q.fim);
	if (!inicio || !fim) throw invalido(['Informe o período (início e fim).']);
	const repl = { inicio, fim, codigo: codigoReal(q.codigo) };
	let cond = '';
	if (inteiro(q.filial)) { cond += ' AND O.LIG_ID_FILIAL = :filial'; repl.filial = inteiro(q.filial); }
	const ordens = await consultar(`SELECT O.ID_ORDEM codigo, TRIM(O.DESCRICAO) descricao, COALESCE(O.SITUACAO, 'A') situacao, O.LIG_ID_FILIAL filial
		FROM ordens_locacao_parcelas O WHERE O.VENCIMENTO_INICIAL BETWEEN :inicio AND :fim AND O.VENCIMENTO_FINAL BETWEEN :inicio AND :fim
		AND O.ID_ORDEM <> :codigo ${cond} ${filtroFilial}`, repl);
	if (!ordens.length) return { data: [] };
	const porOrdem = new Map(ordens.map((o) => [Number(o.codigo), o]));
	const pedidas = listaIds(q.locacao || q.locacoes);
	const condLocacao = pedidas.length ? ' AND LIG_ID_LOCACAO IN (:pedidas)' : '';
	const linhas = await consultar(`SELECT DISTINCT LIG_ID_ORDEM ordem, LIG_ID_LOCACAO locacao FROM (
		SELECT LIG_ID_ORDEM, LIG_ID_LOCACAO FROM mvto_locacoes WHERE LIG_ID_ORDEM IN (:ordens) ${condLocacao}
		UNION SELECT LIG_ID_ORDEM, LIG_ID_LOCACAO FROM ordens_locacao_filtro WHERE LIG_ID_ORDEM IN (:ordens) ${condLocacao}
		UNION SELECT LIG_ID_ORDEM, LIG_ID_LOCACAO FROM locacao_parcelas WHERE LIG_ID_ORDEM IN (:ordens) ${condLocacao}) x
		WHERE COALESCE(LIG_ID_LOCACAO, 0) > 0 ORDER BY locacao, ordem`, { ordens: [...porOrdem.keys()], pedidas });
	return {
		data: linhas.map((l) => {
			const o = porOrdem.get(Number(l.ordem));
			return {
				locacao: Number(l.locacao), ordem: codificar(o.codigo), descricao: o.descricao || '', filial: Number(o.filial) || 0,
				situacao: o.situacao, situacao_nome: filtros.SITUACOES[o.situacao] || o.situacao,
			};
		}),
	};
}

// ---------------------------------------------------------------- gravação

const conferirSnCorpo = (corpo, campos, problemas) => {
	for (const [campo, rotulo] of campos) {
		const v = corpo[campo];
		if (v !== undefined && v !== null && v !== '' && typeof v !== 'boolean' && !['S', 'N'].includes(String(v).toUpperCase())) problemas.push(`${rotulo}: use S ou N.`);
	}
};

/** Confere os códigos (plano financeiro, tipos de recebimento, empresa e locações). */
async function conferirVinculos(d, problemas) {
	const [empresa] = await consultar("SELECT FILIAL f FROM empresas WHERE FILIAL = :f AND COALESCE(ATIVO, 'S') <> 'N'", { f: d.filial });
	if (!empresa) problemas.push(`A empresa ${d.filial} não existe ou está inativa.`);
	if (d.plano_financeiro) {
		const [p] = await consultar('SELECT CODIGO FROM plano_financeiro WHERE CODIGO = :c', { c: d.plano_financeiro });
		if (!p) problemas.push(`O plano financeiro ${d.plano_financeiro} não existe.`);
	}
	for (const [campo, rotulo] of [['tipo_recebimento', 'O tipo de recebimento dos títulos'], ['tipo_recebimento_filtro', 'O tipo de recebimento do filtro']]) {
		if (!d[campo]) continue;
		const [t] = await consultar(`SELECT CODIGO, ATIVO FROM ${financeiro()}.tip_rece WHERE CODIGO = :c`, { c: d[campo] });
		if (!t) problemas.push(`${rotulo} (${d[campo]}) não existe.`);
		else if (t.ATIVO === 'N') problemas.push(`${rotulo} (${d[campo]}) está inativo.`);
	}
	if (d.locacoes.length) {
		const linhas = await consultar('SELECT ID_LOCACAO numero, LIG_ID_FILIAL filial FROM locacoes WHERE ID_LOCACAO IN (:l)', { l: d.locacoes });
		const achadas = new Map(linhas.map((l) => [Number(l.numero), Number(l.filial)]));
		const faltando = d.locacoes.filter((l) => !achadas.has(l));
		if (faltando.length) problemas.push(`Locação(ões) não encontrada(s): ${faltando.join(', ')}.`);
		const outra = d.locacoes.filter((l) => achadas.has(l) && achadas.get(l) !== d.filial);
		if (outra.length) problemas.push(`Locação(ões) de outra empresa: ${outra.join(', ')}.`);
	}
}

/**
 * Lê e valida o corpo da gravação (422 com todos os problemas). Refaz o filtro no servidor e recusa os itens que não
 * estão nele. Devolve os dados prontos para gravar, os itens escolhidos e os avisos.
 */
async function validar(corpo, { antes, liberada, transaction }) {
	const problemas = [];
	const p = lerParametrosFiltro({ ...corpo, codigo: antes ? antes.numero : 0 }, problemas.slice());
	// Os problemas do filtro são refeitos abaixo com as mensagens da gravação
	conferirSnCorpo(corpo, [['considerar_parcelas', 'Considerar parcelas'], ['considerar_extras', 'Considerar extras'],
		['considerar_faturloja', 'Considerar faturamento de loja'], ['decimo_terceiro', 'Considerar 13º']], problemas);
	if (!p.filial) problemas.push('Informe a empresa.');
	else if (liberada && !(await liberada(p.filial))) problemas.push(`A empresa ${p.filial} não está liberada para você.`);
	const descricao = String(corpo.descricao ?? '').trim();
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > 100) problemas.push('A descrição passa de 100 caracteres.');
	const referencia = dataIso(corpo.data_refer_fatur);
	if (!referencia) problemas.push('Informe o mês de referência.');
	if (!p.vencimento_final) problemas.push('Informe o vencimento final.');
	if (corpo.vencimento_inicial && !p.vencimento_inicial) problemas.push('Vencimento inicial inválido.');
	if (p.vencimento_inicial && p.vencimento_final && p.vencimento_inicial > p.vencimento_final) problemas.push('O vencimento inicial é depois do vencimento final.');
	// Como o desktop: depois de gravada, o período de vencimento da ordem não muda
	if (antes && p.vencimento_final && (p.vencimento_final !== antes.vencimento_final || (p.vencimento_inicial || null) !== (antes.vencimento_inicial || null))) {
		problemas.push(`O período de vencimento não pode ser mudado depois de gravada a ordem (${br(antes.vencimento_inicial) || '...'} a ${br(antes.vencimento_final)}).`);
	}
	const dataVencimento = dataIso(corpo.data_vencimento_extras);
	if (corpo.data_vencimento_extras && !dataVencimento) problemas.push('Data de vencimento dos extras / faturamento de loja inválida.');
	const d = {
		filial: p.filial,
		descricao,
		data_refer_fatur: referencia ? fimDoMes(referencia) : '',
		vencimento_inicial: p.vencimento_inicial,
		vencimento_final: p.vencimento_final,
		tipo_recebimento_filtro: p.tipo_recebimento_filtro,
		tipo_recebimento: inteiro(corpo.tipo_recebimento),
		plano_financeiro: inteiro(corpo.plano_financeiro),
		data_vencimento_extras: dataVencimento,
		locacoes: p.locacoes,
	};

	// Itens escolhidos: o tipo marcado sem itens é desmarcado (como o desktop); tipo desmarcado não aceita itens
	const pedidos = {};
	const corpoItens = corpo.itens && typeof corpo.itens === 'object' ? corpo.itens : {};
	for (const chave of CHAVES_TIPOS) {
		const t = TIPOS[chave];
		const ids = listaIds(corpoItens[chave] || []);
		if (ids.length && p[t.considerar] !== 'S') problemas.push(`${t.rotulo}: marque "considerar" para incluir os itens enviados.`);
		pedidos[chave] = p[t.considerar] === 'S' ? ids : [];
		d[t.considerar] = pedidos[chave].length ? 'S' : 'N';
	}
	if (CHAVES_TIPOS.every((c) => !pedidos[c].length)) problemas.push('Não há itens para gravar: filtre e mantenha pelo menos um item na ordem.');

	// Parâmetro da empresa: com "considerar o tipo de recebimento das parcelas" (S), o tipo da ordem é opcional
	const parametro = d.filial ? ((await parametrosEmpresa([d.filial])).get(d.filial) || parametroPadrao(d.filial)) : parametroPadrao(0);
	d.considerar_tiprece_parcelas = parametro.considerar_tiprece_parcelas;
	if (parametro.considerar_tiprece_parcelas !== 'S' && !d.tipo_recebimento) problemas.push('Informe o tipo de recebimento dos títulos.');
	// Data de vencimento dos títulos: obrigatória com faturamento de loja e com extras quando só há extras (desktop)
	if (!d.data_vencimento_extras) {
		if (pedidos.faturloja.length) problemas.push('Informe a data de vencimento dos títulos do faturamento de loja.');
		else if (pedidos.extras.length && !pedidos.parcelas.length && !pedidos.decimos.length) problemas.push('Informe a data de vencimento dos títulos dos extras.');
	}
	if (d.filial) await conferirVinculos(d, problemas);

	// Os itens precisam estar no filtro refeito aqui
	const escolhidos = { parcelas: [], decimos: [], extras: [], faturloja: [] };
	// Com empresa e período válidos o filtro é refeito mesmo com outros problemas: a resposta lista todos
	const filtroValido = p.filial && p.vencimento_final && !(p.vencimento_inicial && p.vencimento_inicial > p.vencimento_final)
		&& !problemas.some((m) => m.includes(`empresa ${p.filial}`));
	if (filtroValido) {
		const disponiveis = await itensDisponiveis({ ...p, ...Object.fromEntries(CHAVES_TIPOS.map((c) => [TIPOS[c].considerar, pedidos[c].length ? 'S' : 'N'])) }, transaction);
		for (const chave of CHAVES_TIPOS) {
			const porId = new Map(disponiveis[chave].map((i) => [i.id, i]));
			const fora = pedidos[chave].filter((id) => !porId.has(id));
			if (fora.length) {
				problemas.push(`${TIPOS[chave].rotulo}: ${fora.length === 1 ? 'o item' : 'os itens'} ${fora.slice(0, 20).join(', ')}${fora.length > 20 ? '...' : ''} não ${fora.length === 1 ? 'pode' : 'podem'} entrar nesta ordem (já em outra ordem, faturado, cancelado, fora do período, da empresa ou das locações do filtro). Filtre de novo.`);
			}
			escolhidos[chave] = pedidos[chave].filter((id) => porId.has(id)).map((id) => porId.get(id));
		}
	}
	if (problemas.length) throw invalido(problemas);

	const avisos = [];
	const semTipo = escolhidos.parcelas.filter((i) => !i.tipo_recebimento);
	if (semTipo.length) {
		avisos.push(`${semTipo.length} parcela(s) sem tipo de recebimento na locação (${[...new Set(semTipo.map((i) => i.locacao))].slice(0, 10).join(', ')}): confira o contrato antes de faturar.`);
	}
	return { d, escolhidos, totais: totalizar(escolhidos), avisos };
}

/** Liga os itens escolhidos de um tipo: desliga os que eram da ordem (fora os faturados) e liga os novos. */
async function religar(chave, codigo, ids, transaction) {
	const t = TIPOS[chave];
	// Item cancelado só é desligado (não volta a "Em aberto")
	await executar(`UPDATE ${t.tabela} SET SITUACAO = IF(SITUACAO = 'C', 'C', 'A'), LIG_ID_ORDEM = 0, LIG_ID_MVTO_LOCA = 0
		WHERE LIG_ID_ORDEM = :codigo AND SITUACAO <> 'F'`, { codigo }, transaction);
	if (!ids.length) return;
	const [, meta] = await executar(`UPDATE ${t.tabela} SET LIG_ID_ORDEM = :codigo, SITUACAO = 'A'
		WHERE ID_CONTROLE IN (:ids) AND (LIG_ID_ORDEM = 0 OR LIG_ID_ORDEM IS NULL) AND SITUACAO NOT IN ('F', 'C')`, { codigo, ids }, transaction);
	const afetados = meta && meta.affectedRows !== undefined ? meta.affectedRows : (meta || 0);
	if (Number(afetados) !== ids.length) {
		// Algum item foi ligado a outra ordem (ou faturado) entre o filtro e a gravação
		throw new ErroOrdem('em_uso', `${t.rotulo}: alguns itens mudaram enquanto a ordem era gravada (foram para outra ordem ou faturados). Nada foi gravado: filtre de novo.`);
	}
}

const mesmosIds = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Grava a ordem (inclusão sem `id`, alteração com `id`) numa transação: 1) ordem; 2) locações do filtro;
 * 3) itens dos tipos que mudaram (em prévia: apaga o movimento não definitivo e volta a ordem para "Em aberto").
 * Devolve { antes, depois, avisos }.
 */
async function gravar(id, corpo = {}, { filtroFilial = '', liberada } = {}) {
	const codigoAntes = id ? codigoReal(id) : 0;
	const antes = codigoAntes ? await lerCompleto(codigoAntes, filtroFilial) : null;
	if (antes && (antes.situacao === 'F' || antes.situacao === 'C')) {
		throw new ErroOrdem('em_uso', `A ordem ${antes.codigo} está ${antes.situacao === 'F' ? 'faturada' : 'cancelada'} e não pode ser alterada.${antes.situacao === 'F' ? ' Para mudar, estorne o faturamento (Mais ações > Estornar ordem).' : ''}`);
	}
	const { d, escolhidos, totais, avisos } = await validar(corpo, { antes, liberada });
	const novos = Object.fromEntries(CHAVES_TIPOS.map((c) => [c, escolhidos[c].map((i) => i.id)]));
	// Itens da ordem que a gravação pode mexer (os faturados ficam como estão)
	const atuais = antes ? Object.fromEntries(CHAVES_TIPOS.map((c) => [c, antes[c].filter((i) => i.situacao !== 'F').map((i) => i.id)])) : null;
	const mudou = Object.fromEntries(CHAVES_TIPOS.map((c) => [c, !atuais || !mesmosIds(atuais[c], novos[c])]));
	const itensMudaram = CHAVES_TIPOS.some((c) => mudou[c]);
	const desfazerPrevia = !!antes && antes.situacao === 'P' && itensMudaram;

	const valores = {
		filial: d.filial, descricao: d.descricao, total: totais.geral, inicio: d.vencimento_inicial || SEM_DATA, fim: d.vencimento_final,
		plano: d.plano_financeiro, extras: d.considerar_extras, faturloja: d.considerar_faturloja, parcelas: d.considerar_parcelas,
		decimo: d.decimo_terceiro, referencia: d.data_refer_fatur, vencExtras: d.data_vencimento_extras || SEM_DATA, hoje: hoje(),
		tipo: d.tipo_recebimento, tipoFiltro: d.tipo_recebimento_filtro, tiprece: d.considerar_tiprece_parcelas,
	};
	const codigo = await principal.transaction(async (transaction) => {
		let c = codigoAntes;
		if (!c) {
			const [novo] = await principal.query(`INSERT INTO ordens_locacao_parcelas (DESCRICAO, TOTAL_VALOR, LIG_ID_FILIAL, VENCIMENTO_INICIAL, VENCIMENTO_FINAL,
				LIG_ID_PLANO_FINANCEIRO, CONSIDERAR_EXTRAS, CONSIDERAR_FATURLOJA, SITUACAO, DATA_REFER_FATUR, DATA_VENCIMENTO_EXTRAS, DATA_CADASTRO,
				DATA_ALTERACAO, LIG_TIPO_RECEBIMENTO_EXTRAS, CONSIDERAR_PARCELAS, DECIMO_TERCEIRO, CONSIDERAR_TIPRECE_PARCELAS, TIPO_RECEBIMENTO_ID)
				VALUES (:descricao, :total, :filial, :inicio, :fim, :plano, :extras, :faturloja, 'A', :referencia, :vencExtras, :hoje, :hoje, :tipo,
				:parcelas, :decimo, :tiprece, :tipoFiltro)`, { replacements: valores, type: QueryTypes.INSERT, transaction });
			c = Number(novo) || 0;
			if (!c) throw new Error('A ordem não recebeu número.');
		} else {
			await executar(`UPDATE ordens_locacao_parcelas SET DESCRICAO = :descricao, TOTAL_VALOR = :total, LIG_ID_FILIAL = :filial,
				LIG_ID_PLANO_FINANCEIRO = :plano, CONSIDERAR_EXTRAS = :extras, CONSIDERAR_FATURLOJA = :faturloja, DATA_REFER_FATUR = :referencia,
				DATA_VENCIMENTO_EXTRAS = :vencExtras, DATA_ALTERACAO = :hoje, LIG_TIPO_RECEBIMENTO_EXTRAS = :tipo, CONSIDERAR_PARCELAS = :parcelas,
				DECIMO_TERCEIRO = :decimo, CONSIDERAR_TIPRECE_PARCELAS = :tiprece, TIPO_RECEBIMENTO_ID = :tipoFiltro
				${desfazerPrevia ? ", SITUACAO = 'A', DATA_FATURAMENTO = NULL" : ''}
				WHERE ID_ORDEM = :codigo AND COALESCE(SITUACAO, 'A') IN ('A', 'P')`, { ...valores, codigo: c }, transaction);
		}
		// Locações do filtro (depois da ordem: ordens_locacao_filtro tem chave estrangeira para ela)
		await executar('DELETE FROM ordens_locacao_filtro WHERE LIG_ID_ORDEM = :c', { c }, transaction);
		for (const locacao of d.locacoes) {
			await executar('INSERT INTO ordens_locacao_filtro (LIG_ID_ORDEM, LIG_ID_LOCACAO) VALUES (:c, :locacao)', { c, locacao }, transaction);
		}
		if (desfazerPrevia) {
			// A prévia deixa de valer: apaga o movimento não definitivo e devolve os itens da ordem para "Em aberto"
			await executar("DELETE FROM mvto_locacoes WHERE LIG_ID_ORDEM = :c AND COALESCE(DEFINITIVO, 'N') <> 'S'", { c }, transaction);
			for (const chave of CHAVES_TIPOS) {
				await executar(`UPDATE ${TIPOS[chave].tabela} SET SITUACAO = IF(SITUACAO = 'C', 'C', 'A'), LIG_ID_MVTO_LOCA = 0
					WHERE LIG_ID_ORDEM = :c AND SITUACAO <> 'F'`, { c }, transaction);
			}
		}
		for (const chave of CHAVES_TIPOS) {
			if (mudou[chave]) await religar(chave, c, novos[chave], transaction);
		}
		return c;
	});
	if (desfazerPrevia) avisos.unshift(`A ordem estava em prévia e os itens mudaram: a prévia foi desfeita e a ordem voltou para "Em aberto". Gere a prévia de novo.`);
	return { antes, depois: await lerCompleto(codigo), avisos };
}

// ---------------------------------------------------------------- exclusão

/** O que impede excluir cada ordem (faturada, itens faturados, títulos, movimento definitivo, repasse). */
async function impedimentos(ordens) {
	const codigos = ordens.map((o) => o.numero);
	const contar = async (sql) => new Map((await consultar(sql, { codigos })).map((l) => [Number(l.o), Number(l.n) || 0]));
	const [titulos, definitivo, repasse, personalizado, ...faturados] = await Promise.all([
		contar('SELECT LIG_ID_ORDEM_LOCACAO o, COUNT(DISTINCT LIG_CODIGO_CT_RECEB) n FROM locacao_ct_receb WHERE LIG_ID_ORDEM_LOCACAO IN (:codigos) GROUP BY 1'),
		contar("SELECT LIG_ID_ORDEM o, COUNT(*) n FROM mvto_locacoes WHERE LIG_ID_ORDEM IN (:codigos) AND DEFINITIVO = 'S' GROUP BY 1"),
		contar('SELECT LIG_ID_ORDEM_LOCACAO o, COUNT(*) n FROM mvto_contrato_adm WHERE LIG_ID_ORDEM_LOCACAO IN (:codigos) GROUP BY 1'),
		contar('SELECT ID_ORDEM_LOCACAO o, COUNT(*) n FROM repasse_personalizado WHERE ID_ORDEM_LOCACAO IN (:codigos) GROUP BY 1'),
		...CHAVES_TIPOS.map((c) => contar(`SELECT LIG_ID_ORDEM o, COUNT(*) n FROM ${TIPOS[c].tabela} WHERE LIG_ID_ORDEM IN (:codigos) AND SITUACAO = 'F' GROUP BY 1`)),
	]);
	return ordens.map((o) => {
		const usos = [];
		if (o.situacao === 'F') usos.push('já foi faturada (estorne antes: Mais ações > Estornar ordem)');
		const itensFaturados = faturados.reduce((t, m) => t + (m.get(o.numero) || 0), 0);
		if (itensFaturados) usos.push(`tem ${itensFaturados} item(ns) faturado(s)`);
		if (titulos.get(o.numero)) usos.push(`tem ${titulos.get(o.numero)} título(s) gerado(s) no contas a receber`);
		if (definitivo.get(o.numero)) usos.push(`tem ${definitivo.get(o.numero)} lançamento(s) de movimento definitivo`);
		const noRepasse = (repasse.get(o.numero) || 0) + (personalizado.get(o.numero) || 0);
		if (noRepasse) usos.push(`está no repasse ao proprietário (${noRepasse} lançamento(s))`);
		return { ordem: o, usos };
	});
}

const descrever = (o) => `${o.descricao}${o.mes_referencia ? ` (${o.mes_referencia})` : ''}`;

/** Exclui as ordens informadas, tudo ou nada (409 com o que impede). Devolve as excluídas (com os itens, para a auditoria). */
async function excluir(ids, { filtroFilial = '' } = {}) {
	const codigos = [...new Set((Array.isArray(ids) ? ids : String(ids ?? '').split(',')).map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw invalido(['Informe as ordens a excluir.']);
	if (codigos.length > 500) throw invalido(['No máximo 500 ordens por vez.']);
	const ordens = (await Promise.all(codigos.map((c) => ler(c, filtroFilial)))).filter(Boolean);
	const achadas = new Set(ordens.map((o) => o.numero));
	const faltando = codigos.filter((c) => !achadas.has(c));
	if (faltando.length) throw new ErroOrdem('nao_encontrado', `Ordem(ns) não encontrada(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);

	const bloqueados = (await impedimentos(ordens)).filter((i) => i.usos.length).map((i) => ({
		codigo: i.ordem.codigo, nome: `Ordem ${i.ordem.codigo} - ${i.ordem.descricao}`, usos: i.usos,
	}));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroOrdem('em_uso', `Nenhuma ordem foi excluída. Não podem ser excluídas: ${lista}. Desmarque essas ordens e exclua as demais.`, { bloqueados });
	}
	const completas = await Promise.all(ordens.map((o) => lerCompleto(o.numero)));
	await principal.transaction(async (transaction) => {
		await executar("DELETE FROM mvto_locacoes WHERE LIG_ID_ORDEM IN (:codigos) AND COALESCE(DEFINITIVO, 'N') <> 'S'", { codigos }, transaction);
		for (const chave of CHAVES_TIPOS) {
			await executar(`UPDATE ${TIPOS[chave].tabela} SET SITUACAO = IF(SITUACAO = 'C', 'C', 'A'), LIG_ID_ORDEM = 0, LIG_ID_MVTO_LOCA = 0
				WHERE LIG_ID_ORDEM IN (:codigos) AND SITUACAO <> 'F'`, { codigos }, transaction);
		}
		await executar('DELETE FROM ordens_locacao_filtro WHERE LIG_ID_ORDEM IN (:codigos)', { codigos }, transaction);
		await executar("DELETE FROM ordens_locacao_parcelas WHERE ID_ORDEM IN (:codigos) AND COALESCE(SITUACAO, 'A') <> 'F'", { codigos }, transaction);
	});
	return completas;
}

// ---------------------------------------------------------------- consultas (Mais ações, visualização e prévia)

/** Situação de um título do contas a receber pelo valor pago e o vencimento. */
function situacaoTitulo(t) {
	const valor = Number(t.valor) || 0;
	const pago = Number(t.valor_pago) || 0;
	if (pago > 0 && pago >= valor - 0.005) return ['R', 'Recebido'];
	if (pago > 0) return ['P', 'Recebido em parte'];
	if (t.vencimento && t.vencimento < hoje()) return ['V', 'Vencido'];
	return ['A', 'Em aberto'];
}

async function titulos(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, filtroFilial);
	const linhas = await consultar(`SELECT CR.CODIGO codigo, TRIM(CR.DOCUMENTO) documento, CR.FILIAL filial, CR.CLIENTE cliente, TRIM(C.NOME) cliente_nome,
		${dataSql('CR.VENCIMENTO')} vencimento, CR.VALOR valor, COALESCE(CR.VALOR_PAGO, 0) valor_pago, ${dataSql('CR.DATA_PGTO')} data_pgto,
		CR.TIPO_RECEBIMENTO tipo_recebimento, TRIM(R.NOME) tipo_recebimento_nome, IF(COALESCE(CR.AGRUP_DESTINO, 0) > 0, 'S', 'N') agrupado,
		MAX(IF(LC.LIG_ID_ORDEM_CONTRATO_ADM > 0 OR LC.SITUACAO_REPASSE IN ('P', 'F'), 1, 0)) em_repasse,
		GROUP_CONCAT(DISTINCT LC.LIG_ID_LOCACAO ORDER BY LC.LIG_ID_LOCACAO) locacoes
		FROM locacao_ct_receb LC
		JOIN ${financeiro()}.ct_receb CR ON CR.CODIGO = LC.LIG_CODIGO_CT_RECEB
		LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = CR.CLIENTE
		LEFT JOIN ${financeiro()}.tip_rece R ON R.CODIGO = CR.TIPO_RECEBIMENTO
		WHERE LC.LIG_ID_ORDEM_LOCACAO = :codigo GROUP BY CR.CODIGO ORDER BY CR.VENCIMENTO, CR.CODIGO`, { codigo });
	return linhas.map((t) => {
		const [situacao, situacaoNome] = situacaoTitulo(t);
		return {
			codigo: Number(t.codigo), documento: t.documento || '', filial: Number(t.filial) || 0, cliente: Number(t.cliente) || 0,
			cliente_nome: t.cliente_nome || '', vencimento: t.vencimento || '', valor: centavos(t.valor), valor_pago: centavos(t.valor_pago),
			data_pgto: t.data_pgto || '', data_pagamento: t.data_pgto || '', tipo_recebimento: Number(t.tipo_recebimento) || 0, tipo_recebimento_nome: t.tipo_recebimento_nome || '',
			situacao, situacao_nome: situacaoNome, agrupado: t.agrupado, em_repasse: Number(t.em_repasse) ? 'S' : 'N', locacoes: t.locacoes || '',
		};
	});
}

async function itensDoTipo(chave, id, filtroFilial = '') {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, filtroFilial);
	const t = TIPOS[chave];
	const linhas = await consultar(`${selectItens(chave)} WHERE ${t.a}.LIG_ID_ORDEM = :codigo ORDER BY ${t.ordem}`, { codigo });
	const itens = linhas.map((i) => normalizarItem(chave, i));
	return { data: itens, total: itens.length, valor: totalizar({ [chave]: itens })[chave], ...(chave === 'extras' ? { totais: totalizar({ extras: itens }) } : {}) };
}

/** IRRF do movimento da ordem (mvto_locacoes TIPO_LANCAMENTO = 'IR'). */
async function irrf(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, filtroFilial);
	const linhas = await consultar(`SELECT M.ID_CONTROLE id, M.EXERCICIO exercicio, M.COMPETENCIA competencia, M.LIG_ID_LOCACAO locacao,
		M.LIG_ID_IMOVEL imovel, TRIM(IF(M.TIPO_IMOVEL = 'S', SU.IDENTIFICACAO, BO.NUMERO)) imovel_nome, M.LIG_ID_SERVICO servico, TRIM(S.APLICACAO) servico_nome,
		COALESCE(M.LIG_ID_PROPRIETARIO, 0) proprietario, TRIM(F.RAZAO_SOCIAL) proprietario_nome, TRIM(F.NOME_FANTASIA) proprietario_fantasia,
		M.VALOR_ALUGUEL valor_aluguel, M.BASE_CALCULO_IR base_calculo, M.DECIMO decimo, M.VALOR valor, M.EMPRESA_ASSUME empresa_assume,
		M.ALIQ_IRRF aliquota, M.DEFINITIVO definitivo
		FROM mvto_locacoes M
		LEFT JOIN boxes BO ON BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL <> 'S'
		LEFT JOIN box_subbox SU ON SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
		LEFT JOIN ${publico()}.cad_serv S ON S.CODIGO = M.LIG_ID_SERVICO
		LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
		WHERE M.LIG_ID_ORDEM = :codigo AND M.TIPO_LANCAMENTO = 'IR' ORDER BY imovel_nome, M.ID_CONTROLE`, { codigo });
	const data = linhas.map((m) => ({
		id: Number(m.id), exercicio: Number(m.exercicio) || 0, competencia: Number(m.competencia) || 0, locacao: Number(m.locacao) || 0,
		imovel: Number(m.imovel) || 0, imovel_nome: m.imovel_nome || '', servico: Number(m.servico) || 0, servico_nome: m.servico_nome || '',
		proprietario: Number(m.proprietario) || 0, proprietario_nome: m.proprietario_nome || '', proprietario_fantasia: m.proprietario_fantasia || '',
		valor_aluguel: centavos(m.valor_aluguel), base_calculo: centavos(m.base_calculo), decimo: m.decimo === 'S' ? 'S' : 'N', valor: centavos(m.valor),
		empresa_assume: m.empresa_assume === 'S' ? 'S' : 'N', aliquota: Number(m.aliquota) || 0, definitivo: m.definitivo === 'S' ? 'S' : 'N',
	}));
	return { data, total: data.length, valor: centavos(data.reduce((t, m) => t + m.valor, 0)) };
}

/** Proprietários (box_socios) dos imóveis de uma locação da ordem — ou de todas as locações do filtro. */
async function proprietarios(id, locacao, filtroFilial = '') {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, filtroFilial);
	let locacoes = listaIds(locacao);
	if (!locacoes.length) {
		locacoes = (await consultar(`SELECT LIG_ID_LOCACAO l FROM ordens_locacao_filtro WHERE LIG_ID_ORDEM = :codigo
			UNION SELECT LIG_ID_LOCACAO FROM locacao_parcelas WHERE LIG_ID_ORDEM = :codigo`, { codigo })).map((l) => Number(l.l)).filter((l) => l > 0);
	}
	if (!locacoes.length) return { data: [] };
	const linhas = await consultar(`SELECT A.LIG_ID_LOCACAO locacao, A.LIG_ID_IMOVEL imovel, TRIM(BX.NUMERO) imovel_nome, B.LIG_CODIGO_SOCIO proprietario,
		B.QUOTA_SOCIO quota, TRIM(F.RAZAO_SOCIAL) proprietario_nome, TRIM(F.NOME_FANTASIA) proprietario_fantasia, TRIM(F.CNPJ) documento, F.FIS_JUR fis_jur
		FROM locacao_imoveis A
		JOIN boxes BX ON BX.ID_BOX = A.LIG_ID_IMOVEL
		LEFT JOIN box_socios B ON B.LIG_ID_BOX = A.LIG_ID_IMOVEL
		LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = B.LIG_CODIGO_SOCIO
		WHERE A.LIG_ID_LOCACAO IN (:locacoes) ORDER BY A.LIG_ID_LOCACAO, imovel_nome, B.LIG_CODIGO_SOCIO`, { locacoes });
	return {
		data: linhas.map((p) => ({
			locacao: Number(p.locacao), imovel: Number(p.imovel), imovel_nome: p.imovel_nome || '', proprietario: Number(p.proprietario) || 0,
			proprietario_nome: p.proprietario_nome || '', proprietario_fantasia: p.proprietario_fantasia || '', quota: Number(p.quota) || 0,
			documento: p.documento || '', fis_jur: p.fis_jur || '',
		})),
	};
}

/**
 * Resumo para a prévia da listagem: cabeçalho, quantidades e somas por tipo de item, locações, movimento gerado,
 * títulos (bloqueado sem a permissão do contas a receber) e uso no repasse.
 */
async function resumo(id, filtroFilial = '', { verTitulos = true, avisoTitulos = '' } = {}) {
	const codigo = codigoReal(id);
	const ordem = await lerOuFalhar(codigo, filtroFilial);
	const itens = await itensDaOrdem(codigo);
	const porTipo = (lista) => ({
		qtd: lista.length, valor: centavos(lista.reduce((t, i) => t + i.valor, 0)),
		abertos: lista.filter((i) => i.situacao === 'A').length, previa: lista.filter((i) => i.situacao === 'P').length,
		faturados: lista.filter((i) => i.situacao === 'F').length, cancelados: lista.filter((i) => i.situacao === 'C').length,
	});
	const totais = totalizar(itens);
	const [[mov], [repasse], titulosLista] = await Promise.all([
		consultar(`SELECT COUNT(*) qtd, SUM(IF(TIPO_LANCAMENTO NOT IN ('IR', 'X'), VALOR, 0)) valor, SUM(IF(TIPO_LANCAMENTO = 'IR', VALOR, 0)) ir,
			SUM(IF(TIPO_LANCAMENTO = 'X', VALOR, 0)) taxa, SUM(DEFINITIVO = 'S') definitivos, SUM(COALESCE(DEFINITIVO, 'N') <> 'S') previa
			FROM mvto_locacoes WHERE LIG_ID_ORDEM = :codigo`, { codigo }),
		consultar(`SELECT (SELECT COUNT(*) FROM mvto_contrato_adm WHERE LIG_ID_ORDEM_LOCACAO = :codigo)
			+ (SELECT COUNT(*) FROM repasse_personalizado WHERE ID_ORDEM_LOCACAO = :codigo) qtd`, { codigo }),
		verTitulos ? titulos(codigo) : Promise.resolve(null),
	]);
	const blocoTitulos = verTitulos
		? {
			qtd: titulosLista.length,
			em_aberto: titulosLista.filter((t) => t.situacao === 'A' || t.situacao === 'V' || t.situacao === 'P').length,
			vencidos: titulosLista.filter((t) => t.situacao === 'V').length,
			recebidos: titulosLista.filter((t) => t.situacao === 'R').length,
			valor: centavos(titulosLista.reduce((t, x) => t + x.valor, 0)),
			valor_pago: centavos(titulosLista.reduce((t, x) => t + x.valor_pago, 0)),
		}
		: { bloqueado: true, mensagem: avisoTitulos };
	return {
		...ordem,
		itens: {
			parcelas: porTipo(itens.parcelas),
			decimos: porTipo(itens.decimos),
			extras: { ...porTipo(itens.extras), credito: totais.extras_credito, debito: totais.extras_debito, valor: totais.extras },
			faturloja: porTipo(itens.faturloja),
		},
		totais,
		locacoes: { qtd: ordem.qtd_locacoes },
		movimento: {
			qtd: Number(mov.qtd) || 0, valor: centavos(mov.valor), ir: centavos(mov.ir), taxa: centavos(mov.taxa),
			definitivos: Number(mov.definitivos) || 0, previa: Number(mov.previa) || 0,
			// Nomes usados pela prévia da tela
			total: centavos(mov.valor), ir_total: centavos(mov.ir), definitivo: Number(mov.definitivos) || 0,
		},
		titulos: blocoTitulos,
		repasse: { qtd: Number(repasse.qtd) || 0 },
	};
}

module.exports = {
	ErroOrdem, TIPOS, listar, ler, lerOuFalhar, lerCompleto, filtrar, locacoesPeriodo, gravar, excluir, resumo, opcoes, titulos,
	itensDoTipo, irrf, proprietarios, locacoesDaOrdem, descrever, codigoReal, br, fmt,
};
