const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { ErroBaixa } = require('../financeiro/baixa/banco');
const filiaisUsuario = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/regra_iss_filtros');
const t = require('./regra_iss_tabelas');
const rf = require('./regras_filiais');

/*
 * Tributações > Regras de ISS (SAX desktop: VENDAS/RegrasISSQN.pas e CadRegraISSQN.pas): regras do cadastro, sem HTTP.
 *   - condições do emitente e do destinatário ("*" = indiferente), aplicação nos serviços (geral, ou específica por
 *     serviços, grupos de serviços ou filiais) e nas cidades (geral, ou específica com código de serviço e de benefício
 *     do município) e a tributação (alíquota, retenção, responsável, item da lista de serviços, tributação do município);
 *   - o responsável manda na retenção, como no desktop: tomador = reter, prestador = não reter;
 *   - aplicação específica exige ao menos um item / uma cidade; aplicação geral não guarda itens nem cidades;
 *   - não pode haver duas regras com as mesmas condições disputando o mesmo serviço e a mesma cidade (com aplicação
 *     específica, só há conflito quando as listas têm item ou cidade em comum);
 *   - regra, itens e cidades são gravados juntos (transação); a data da regra é a da última alteração;
 *   - regra usada em ordens de serviço, orçamentos, pré-notas ou importações não é excluída;
 *   - banco sem as cidades por regra (atualização antiga) trabalha só com aplicação geral nas cidades.
 * As regras quebradas viram ErroRegraIss com o tipo do problema.
 */

const TAMANHO_DESCRICAO = 100;
const TAMANHO_SERVICO_MUNICIPIO = 10;
const TAMANHO_BENEFICIO_MUNICIPIO = 20;
const MAX_ITENS = 2000;

const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409, sem_acesso: 403 };

/** Regra não atendida (com o status da resposta). tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela' | 'sem_acesso'. */
class ErroRegraIss extends ErroBaixa {
	constructor(tipo, mensagem, detalhes = {}) {
		super(STATUS_DO_ERRO[tipo] || 422, mensagem, detalhes);
		this.tipo = tipo;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de regras de ISS. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];
const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');

/* Onde a regra é usada (código da regra gravado no movimento). Tabela ou coluna que o cliente não tem é ignorada. */
const USOS = () => [
	{ nome: 'serviço(s) em ordens de serviço/vendas', sql: `SELECT REGRA_ISS codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.mvto_servicos WHERE REGRA_ISS IN (:codigos) GROUP BY REGRA_ISS` },
	{ nome: 'serviço(s) em espelhos de nota', sql: `SELECT REGRA_ISS codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.mvto_servicos_espelho WHERE REGRA_ISS IN (:codigos) GROUP BY REGRA_ISS` },
	{ nome: 'serviço(s) em orçamentos', sql: `SELECT REGRA_ISSQN codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.ser_orca WHERE REGRA_ISSQN IN (:codigos) GROUP BY REGRA_ISSQN` },
	{ nome: 'serviço(s) em pré-notas', sql: `SELECT REGRA_ISS codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.prenota_servico WHERE REGRA_ISS IN (:codigos) GROUP BY REGRA_ISS` },
	{ nome: 'serviço(s) em importações de planilha', sql: `SELECT ID_REGRA_ISS codigo, COUNT(*) qtd FROM ${PRINCIPAL()}.importacao_planilha_servicos_itens WHERE ID_REGRA_ISS IN (:codigos) GROUP BY ID_REGRA_ISS` },
];

// Ordem do desktop: aplicação específica antes da geral, serviços antes de grupos, depois as condições mais restritas
const ORDEM_PADRAO = `(CASE r.APLIC_SERV WHEN 'E' THEN 1 ELSE 2 END), (CASE r.SUBAPLIC_SERV WHEN 'S' THEN 1 WHEN 'G' THEN 2 ELSE 3 END),
	r.UF_EMIT DESC, r.REGIME_EMIT DESC, r.SUFR_EMIT DESC, r.ATIV_EMIT DESC, r.UF_DEST DESC, r.CONSUM_FINAL DESC, r.CONTRIB DESC,
	r.SUFR_DEST DESC, r.ATIV_DEST DESC, r.DESCRICAO, r.CODIGO`;
const ORDENACOES = { codigo: 'r.CODIGO', descricao: 'r.DESCRICAO', aliq_issqn: 'r.ALIQ_ISSQN', reter_issqn: 'r.RETER_ISSQN' };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (codigo) => helper.verificarCodificarPk(Number(codigo));
const consultar = (sql, replacements, opcoes = {}) => publico.query(sql, { replacements, type: QueryTypes.SELECT, ...opcoes });
/** Consulta dentro da transação `tr` (a da simulação vem de outra conexão: as tabelas vão com o nome do banco). */
const consultarTr = (tr, sql, replacements) => consultar(sql, replacements, { transaction: tr || undefined });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const texto = (valor) => String(valor ?? '').trim();
const numero = (valor) => Number(String(valor ?? '').trim().replace(',', '.'));

/*
 * Estrutura do banco (lida uma vez por empresa): bancos antigos não têm as cidades por regra
 * (cidades_regra_issqn e APLICACAO_CIDADE) nem a tributação do município (TRIBUTACAO_MUNICIPIO_ID).
 */
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.lida) {
		const existe = async (sql) => (await consultar(sql)).length > 0;
		cache.tabela = await existe("SHOW TABLES LIKE 'regras_issqn'");
		if (cache.tabela) {
			const colunas = new Set((await consultar('SHOW COLUMNS FROM regras_issqn')).map((c) => c.Field.toUpperCase()));
			cache.cidades = colunas.has('APLICACAO_CIDADE') && await existe("SHOW TABLES LIKE 'cidades_regra_issqn'");
			cache.tributacao = colunas.has('TRIBUTACAO_MUNICIPIO_ID')
				&& (await consultar(`SHOW TABLES FROM ${PRINCIPAL()} LIKE 'tributacao_municipio'`)).length > 0;
		}
		cache.lida = true;
	}
	if (!cache.tabela) throw new ErroRegraIss('sem_tabela', SEM_TABELA);
	return { cidades: cache.cidades, tributacao: cache.tributacao };
}

/** Código do domínio ou o padrão; registra o problema quando o valor veio e não existe. */
function dominio(corpo, campo, mapa, padrao, rotulo, problemas) {
	const valor = texto(corpo[campo]).toUpperCase();
	if (valor === '') return padrao;
	const valido = Array.isArray(mapa) ? mapa.includes(valor) : Object.prototype.hasOwnProperty.call(mapa, valor);
	if (!valido) problemas.push(`${rotulo} inválido(a): "${valor}".`);
	return valor;
}

/** Itens da aplicação específica: serviços e grupos chegam com o código da tela (codificado); filiais com o número. */
function lerItens(lista, tipo, problemas) {
	const codigos = [];
	for (const item of Array.isArray(lista) ? lista : []) {
		const bruto = item && typeof item === 'object' ? item.codigo : item;
		const codigo = tipo === 'F' ? Number(texto(bruto)) : codigoReal(texto(bruto));
		if (!Number.isInteger(codigo) || codigo <= 0) problemas.push(`Item inválido na lista de ${t.TIPOS_ITEM[tipo].toLowerCase()}: "${texto(bruto)}".`);
		else if (!codigos.includes(codigo)) codigos.push(codigo);
	}
	return codigos;
}

function lerCidades(lista, problemas) {
	const cidades = [];
	for (const item of Array.isArray(lista) ? lista : []) {
		const cidade = {
			codigo_ibge: texto(item && item.codigo_ibge),
			codigo_servico_municipio: texto(item && item.codigo_servico_municipio),
			codigo_beneficio_municipio: texto(item && item.codigo_beneficio_municipio),
		};
		if (!/^\d{7}$/.test(cidade.codigo_ibge)) { problemas.push(`Código IBGE inválido na lista de cidades: "${cidade.codigo_ibge}".`); continue; }
		if (cidades.some((c) => c.codigo_ibge === cidade.codigo_ibge)) { problemas.push(`A cidade ${cidade.codigo_ibge} está repetida na lista.`); continue; }
		if (cidade.codigo_servico_municipio.length > TAMANHO_SERVICO_MUNICIPIO) problemas.push(`Cidade ${cidade.codigo_ibge}: o código de serviço do município deve ter até ${TAMANHO_SERVICO_MUNICIPIO} caracteres.`);
		if (cidade.codigo_beneficio_municipio.length > TAMANHO_BENEFICIO_MUNICIPIO) problemas.push(`Cidade ${cidade.codigo_ibge}: o código de benefício do município deve ter até ${TAMANHO_BENEFICIO_MUNICIPIO} caracteres.`);
		cidades.push(cidade);
	}
	return cidades;
}

/**
 * Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco.
 * recursos.cidades = false (banco sem as cidades por regra): a aplicação nas cidades é sempre geral.
 */
function lerDados(corpo, recursos = { cidades: true }) {
	const problemas = [];
	const d = (campo, mapa, padrao, rotulo) => dominio(corpo, campo, mapa, padrao, rotulo, problemas);
	const dados = {
		descricao: texto(corpo.descricao),
		tipo_trans: d('tipo_trans', t.TRANSACOES, '*', 'Tipo de transação'),
		uf_emit: d('uf_emit', t.UFS, '*', 'UF do emitente'),
		regime_emit: d('regime_emit', t.REGIMES, 'S', 'Regime do emitente'),
		sufr_emit: d('sufr_emit', t.SIM_NAO, '*', 'Suframa do emitente'),
		ativ_emit: d('ativ_emit', t.ATIVIDADES, '*', 'Atividade do emitente'),
		uf_dest: d('uf_dest', t.UFS, '*', 'UF do destinatário'),
		consum_final: d('consum_final', t.SIM_NAO, '*', 'Consumidor final'),
		contrib: d('contrib', t.SIM_NAO, '*', 'Contribuinte'),
		sufr_dest: d('sufr_dest', t.SIM_NAO, '*', 'Suframa do destinatário'),
		ativ_dest: d('ativ_dest', t.ATIVIDADES, '*', 'Atividade do destinatário'),
		aplic_serv: d('aplic_serv', t.APLICACOES, 'G', 'Aplicação nos serviços'),
		subaplic_serv: 'S',
		aplicacao_cidade: d('aplicacao_cidade', t.APLICACOES_CIDADE, 'GERAL', 'Aplicação nas cidades'),
		aliq_issqn: 0,
		resp_retencao_iss: d('resp_retencao_iss', t.RESPONSAVEIS, 'P', 'Responsável pelo recolhimento'),
		reter_issqn: 'N',
		item_lista_servico: 0,
		tributacao_municipio_id: 0,
		situacao_iss_londrina: d('situacao_iss_londrina', t.SITUACOES_LONDRINA, 'TP', 'Situação do ISS (Londrina)'),
		itens: [],
		cidades: [],
	};

	if (!dados.descricao) problemas.push('Informe a descrição.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);

	if (dados.aplic_serv === 'E') {
		dados.subaplic_serv = d('subaplic_serv', t.TIPOS_ITEM, 'S', 'Tipo de aplicação nos serviços');
		if (t.TIPOS_ITEM[dados.subaplic_serv]) {
			dados.itens = lerItens(corpo.itens, dados.subaplic_serv, problemas);
			if (!dados.itens.length) problemas.push(`Aplicação específica: inclua ao menos um item na lista de ${t.TIPOS_ITEM[dados.subaplic_serv].toLowerCase()}.`);
			if (dados.itens.length > MAX_ITENS) problemas.push(`A lista de itens deve ter até ${MAX_ITENS} itens.`);
		}
	}
	if (!recursos.cidades) dados.aplicacao_cidade = 'GERAL';
	if (dados.aplicacao_cidade === 'ESPECIFICA') {
		dados.cidades = lerCidades(corpo.cidades, problemas);
		if (!dados.cidades.length && !problemas.some((p) => p.includes('lista de cidades'))) problemas.push('Aplicação específica nas cidades: inclua ao menos uma cidade.');
		if (dados.cidades.length > MAX_ITENS) problemas.push(`A lista de cidades deve ter até ${MAX_ITENS} cidades.`);
	}

	const aliquota = texto(corpo.aliq_issqn) === '' ? 0 : numero(corpo.aliq_issqn);
	if (!Number.isFinite(aliquota) || aliquota < 0 || aliquota > 100) problemas.push('A alíquota do ISS deve ficar entre 0 e 100%.');
	else dados.aliq_issqn = Math.round(aliquota * 100) / 100;

	// Como no desktop: o tomador recolhe = o ISS é retido; o prestador recolhe = não há retenção
	dados.reter_issqn = dados.resp_retencao_iss === 'T' ? 'S' : 'N';

	const item = texto(corpo.item_lista_servico) === '' ? 0 : Number(texto(corpo.item_lista_servico));
	if (!Number.isInteger(item) || item < 0) problemas.push('Item da lista de serviços inválido.');
	else dados.item_lista_servico = item;

	const tributacao = texto(corpo.tributacao_municipio_id) === '' ? 0 : Number(texto(corpo.tributacao_municipio_id));
	if (!Number.isInteger(tributacao) || tributacao < 0) problemas.push('Tributação do município inválida.');
	else dados.tributacao_municipio_id = dados.item_lista_servico ? tributacao : 0;

	return { dados, problemas };
}

/*
 * Empresas (filiais) liberadas ao usuário: a regra específica por filiais só aparece com ao menos uma liberada; das
 * outras ele vê só a quantidade (itens_ocultos) e elas continuam na regra ao gravar. `req` null = sem restrição;
 * `filiais` = as liberadas já lidas (null = todas), como nas outras regras (regra_alteracao/empresas.js).
 */
const liberadasDe = (req) => (req ? filiaisUsuario.permitidas(req) : null);
const filialDe = (x) => x.codigo;
const filiaisDaRegra = (regra) => (regra && regra.aplic_serv === 'E' && regra.subaplic_serv === 'F' ? regra.itens : []);
const visivel = (regra, liberadas) => !!regra && rf.listaVisivel(filiaisDaRegra(regra), liberadas, filialDe);
const filiaisOcultas = (regra, liberadas) => rf.separar(filiaisDaRegra(regra), liberadas, filialDe).ocultas.map(filialDe);
/** O mesmo que `visivel`, com a regra como está no banco (`bruta`). */
const brutaVisivel = (g, liberadas) => !!g && rf.listaVisivel(g.colunas.APLIC_SERV === 'E' && g.colunas.SUBAPLIC_SERV === 'F' ? g.itens.filter((x) => x.tipo === 'F') : [], liberadas, (x) => Number(x.codigo));
const condicaoFiliais = (liberadas) => rf.condicaoLista(liberadas, {
	especifica: "r.APLIC_SERV = 'E' AND r.SUBAPLIC_SERV = 'F'", filial: 'fi.COD_ITEM', de: "FROM itens_regra_issqn fi WHERE fi.REGRA = r.CODIGO AND fi.TIPO = 'F'",
});

/** Itens que não existem no cadastro (serviço, grupo ou filial). */
async function itensInexistentes(tipo, codigos, tr) {
	if (!codigos.length) return [];
	const sql = {
		S: `SELECT CODIGO codigo FROM ${PUBLICO()}.cad_serv WHERE CODIGO IN (:codigos)`,
		G: `SELECT CODIGO codigo FROM ${PUBLICO()}.cad_sgru WHERE CODIGO IN (:codigos)`,
		F: `SELECT FILIAL codigo FROM ${PRINCIPAL()}.empresas WHERE FILIAL IN (:codigos)`,
	}[tipo];
	const achados = new Set((await consultarTr(tr, sql, { codigos })).map((l) => Number(l.codigo)));
	return codigos.filter((c) => !achados.has(c));
}

/*
 * Regras com as mesmas condições que disputam os mesmos serviços e as mesmas cidades. Com aplicação específica
 * só há conflito quando as listas têm item (ou cidade) em comum. Devolve [{ codigo, descricao, comuns }].
 */
async function conflitos(dados, codigoAtual, comCidades, tr) {
	const condicoes = t.CONDICOES.filter((c) => comCidades || c !== 'aplicacao_cidade');
	const where = condicoes.map((c) => (c === 'aplicacao_cidade' ? "IFNULL(APLICACAO_CIDADE, 'GERAL') = :aplicacao_cidade" : `${c.toUpperCase()} = :${c}`));
	const candidatas = await consultarTr(tr, `SELECT CODIGO codigo, DESCRICAO descricao FROM ${PUBLICO()}.regras_issqn WHERE ${where.join(' AND ')} AND CODIGO <> :codigo`,
		{ ...dados, codigo: codigoAtual || 0 });
	if (!candidatas.length) return [];

	const codigos = candidatas.map((c) => c.codigo);
	let itensComuns = null;
	if (dados.aplic_serv === 'E') {
		itensComuns = await consultarTr(tr, `SELECT REGRA regra, COD_ITEM item FROM ${PUBLICO()}.itens_regra_issqn WHERE REGRA IN (:codigos) AND TIPO = :tipo AND COD_ITEM IN (:itens)`,
			{ codigos, tipo: dados.subaplic_serv, itens: dados.itens });
	}
	let cidadesComuns = null;
	if (comCidades && dados.aplicacao_cidade === 'ESPECIFICA') {
		cidadesComuns = await consultarTr(tr, `SELECT c.REGRA_ISSQN_ID regra, c.CODIGO_IBGE item, m.NOME nome FROM ${PUBLICO()}.cidades_regra_issqn c
			LEFT JOIN ${PUBLICO()}.municipios m ON m.CODIGO_IBGE = c.CODIGO_IBGE WHERE c.REGRA_ISSQN_ID IN (:codigos) AND c.CODIGO_IBGE IN (:cidades)`,
		{ codigos, cidades: dados.cidades.map((c) => c.codigo_ibge) });
	}
	const daRegra = (linhas, codigo) => linhas.filter((l) => l.regra === codigo);
	return candidatas.filter((c) => (!itensComuns || daRegra(itensComuns, c.codigo).length) && (!cidadesComuns || daRegra(cidadesComuns, c.codigo).length))
		.map((c) => ({
			codigo: codificar(c.codigo),
			descricao: c.descricao,
			comuns: [
				...(itensComuns ? [`${daRegra(itensComuns, c.codigo).length} item(ns) em comum`] : []),
				...(cidadesComuns ? [`cidade(s) em comum: ${daRegra(cidadesComuns, c.codigo).slice(0, 5).map((l) => l.nome || l.item).join(', ')}${daRegra(cidadesComuns, c.codigo).length > 5 ? '...' : ''}`] : []),
			],
		}));
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroRegraIss('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null, req = null, tr = null, { ocultas = [], filiais } = {}) {
	const liberadas = filiais === undefined ? await liberadasDe(req) : filiais;
	const banco = await estrutura();
	const { dados, problemas } = lerDados(corpo || {}, banco);
	if (!banco.tributacao) dados.tributacao_municipio_id = 0;

	if (!problemas.length) {
		const faltando = await itensInexistentes(dados.aplic_serv === 'E' ? dados.subaplic_serv : 'S', dados.itens, tr);
		if (faltando.length) problemas.push(`${t.TIPOS_ITEM[dados.subaplic_serv]} não encontrado(s): ${faltando.map((c) => (dados.subaplic_serv === 'F' ? c : codificar(c))).join(', ')}.`);
		if (dados.subaplic_serv === 'F' && rf.restrito(liberadas) && dados.itens.length) {
			const negadas = dados.itens.filter((f) => !liberadas.includes(f));
			if (negadas.length) throw new ErroRegraIss('sem_acesso', `Você não tem acesso à(s) filial(is) ${negadas.join(', ')}. Peça a liberação em Colaboradores > Liberação de filial.`);
		}
		if (ocultas.length) {
			if (dados.aplic_serv === 'E' && dados.subaplic_serv === 'F') dados.itens = [...dados.itens, ...ocultas];
			else problemas.push(`A regra também vale para ${ocultas.length === 1 ? '1 filial não liberada' : `${ocultas.length} filiais não liberadas`} para você: mantenha a aplicação específica por filiais, ou peça a alteração a quem tem acesso a elas.`);
		}
		if (dados.cidades.length) {
			const ibges = dados.cidades.map((c) => c.codigo_ibge);
			const achadas = new Set((await consultarTr(tr, `SELECT CODIGO_IBGE codigo FROM ${PUBLICO()}.municipios WHERE CODIGO_IBGE IN (:ibges)`, { ibges })).map((l) => String(l.codigo).trim()));
			const ausentes = ibges.filter((c) => !achadas.has(c));
			if (ausentes.length) problemas.push(`Cidade(s) não encontrada(s) no cadastro de municípios: ${ausentes.join(', ')}.`);
		}
		if (dados.item_lista_servico) {
			const [item] = await consultarTr(tr, `SELECT CODIGO FROM ${PUBLICO()}.lista_servicos WHERE CODIGO = :codigo`, { codigo: dados.item_lista_servico });
			if (!item) problemas.push(`Item ${dados.item_lista_servico} não encontrado na lista de serviços.`);
			else if (dados.tributacao_municipio_id) {
				const [trib] = await consultarTr(tr, `SELECT ID FROM ${PRINCIPAL()}.tributacao_municipio WHERE ID = :id AND CODIGO_SERVICO_ID = :item`,
					{ id: dados.tributacao_municipio_id, item: dados.item_lista_servico });
				if (!trib) problemas.push('A tributação do município não pertence ao item da lista de serviços escolhido.');
			}
		}
	}
	if (!problemas.length) {
		const repetidas = await conflitos(dados, codigoAtual, banco.cidades, tr);
		if (repetidas.length) {
			// A regra que o usuário não vê entra na conferência sem ser identificada
			const vistas = [];
			for (const r of repetidas) if (!rf.restrito(liberadas) || visivel(await ler(codigoReal(r.codigo), tr), liberadas)) vistas.push(r);
			const lista = !vistas.length ? 'uma regra de filial não liberada para você' : vistas.map((r) => `${r.descricao} (cód. ${r.codigo}${r.comuns.length ? `; ${r.comuns.join('; ')}` : ''})`).join(' | ');
			problemas.push(`Já existe regra com as mesmas condições para os mesmos serviços e cidades: ${lista}.`);
		}
	}
	if (problemas.length) throw new ErroRegraIss('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Regra completa no formato da tela e do log (código codificado, textos das opções, itens e cidades). */
async function ler(codigo, tr = null) {
	const banco = await estrutura();
	const [r] = await consultarTr(tr, `SELECT r.CODIGO codigo, r.DESCRICAO descricao, r.TIPO_TRANS tipo_trans, r.UF_EMIT uf_emit, r.REGIME_EMIT regime_emit,
		r.SUFR_EMIT sufr_emit, r.ATIV_EMIT ativ_emit, r.UF_DEST uf_dest, r.CONSUM_FINAL consum_final, r.CONTRIB contrib, r.SUFR_DEST sufr_dest,
		r.ATIV_DEST ativ_dest, r.APLIC_SERV aplic_serv, r.SUBAPLIC_SERV subaplic_serv,
		${banco.cidades ? "IFNULL(r.APLICACAO_CIDADE, 'GERAL')" : "'GERAL'"} aplicacao_cidade,
		CAST(r.ALIQ_ISSQN AS CHAR) aliq_issqn, r.RETER_ISSQN reter_issqn, r.RESP_RETENCAO_ISS resp_retencao_iss, r.ITEM_LISTA_SERVICO item_lista_servico,
		r.SITUACAO_ISS_LONDRINA situacao_iss_londrina, ${banco.tributacao ? 'IFNULL(r.TRIBUTACAO_MUNICIPIO_ID, 0)' : '0'} tributacao_municipio_id,
		IF(r.DATA_REGRA > '1900-01-01', DATE_FORMAT(r.DATA_REGRA, '%Y-%m-%d %H:%i'), '') data_regra,
		l.CODIGO_SERVICO item_lista_codigo, l.DESCRICAO item_lista_descricao
		FROM ${PUBLICO()}.regras_issqn r LEFT JOIN ${PUBLICO()}.lista_servicos l ON l.CODIGO = r.ITEM_LISTA_SERVICO AND r.ITEM_LISTA_SERVICO > 0
		WHERE r.CODIGO = :codigo`, { codigo });
	if (!r) return null;

	const regra = { ...r, codigo: codificar(r.codigo), aliq_issqn: Number(r.aliq_issqn).toFixed(2), item_lista_servico: Number(r.item_lista_servico) || 0,
		tributacao_municipio_id: Number(r.tributacao_municipio_id) || 0, tributacao_municipio: '', itens: [], cidades: [] };
	if (regra.tributacao_municipio_id) {
		const [trib] = await consultarTr(tr, `SELECT CODIGO_TRIBUTACAO_MUNICIPIO codigo, DESCRICAO descricao FROM ${PRINCIPAL()}.tributacao_municipio WHERE ID = :id`,
			{ id: regra.tributacao_municipio_id });
		regra.tributacao_municipio = trib ? `${trib.codigo} - ${trib.descricao}` : '';
	}
	if (regra.aplic_serv === 'E') regra.itens = await itensDaRegra(codigo, regra.subaplic_serv, tr);
	if (banco.cidades && regra.aplicacao_cidade === 'ESPECIFICA') {
		regra.cidades = await consultarTr(tr, `SELECT TRIM(c.CODIGO_IBGE) codigo_ibge, IFNULL(m.NOME, '(não encontrada)') nome, IFNULL(e.SIGLA, '') uf,
			IFNULL(c.CODIGO_SERVICO_MUNICIPIO, '') codigo_servico_municipio, IFNULL(c.CODIGO_BENEFICIO_MUNICIPIO, '') codigo_beneficio_municipio
			FROM ${PUBLICO()}.cidades_regra_issqn c LEFT JOIN ${PUBLICO()}.municipios m ON m.CODIGO_IBGE = c.CODIGO_IBGE LEFT JOIN ${PUBLICO()}.estados e ON e.CODIGO = m.UF
			WHERE c.REGRA_ISSQN_ID = :codigo ORDER BY m.NOME, c.CODIGO_IBGE`, { codigo });
	}
	return regra;
}

async function itensDaRegra(codigo, tipo, tr) {
	const juncao = {
		S: `LEFT JOIN ${PUBLICO()}.cad_serv s ON s.CODIGO = i.COD_ITEM LEFT JOIN ${PUBLICO()}.cad_sgru g ON g.CODIGO = s.GRUPO`,
		G: `LEFT JOIN ${PUBLICO()}.cad_sgru g ON g.CODIGO = i.COD_ITEM`,
		F: `LEFT JOIN ${PRINCIPAL()}.empresas f ON f.FILIAL = i.COD_ITEM`,
	}[tipo];
	const nome = { S: 's.APLICACAO', G: 'g.NOME', F: 'f.NOME_REDUZ' }[tipo];
	const detalhe = { S: "IFNULL(g.NOME, '')", G: "''", F: "IFNULL(f.RAZAO_SOCIAL, '')" }[tipo];
	const linhas = await consultarTr(tr, `SELECT i.COD_ITEM codigo, IFNULL(${nome}, '(não encontrado)') nome, ${detalhe} detalhe
		FROM ${PUBLICO()}.itens_regra_issqn i ${juncao} WHERE i.REGRA = :codigo AND i.TIPO = :tipo ORDER BY 2, 1`, { codigo, tipo });
	return linhas.map((l) => ({ ...l, nome: String(l.nome).trim(), detalhe: String(l.detalhe).trim(), codigo: tipo === 'F' ? Number(l.codigo) : codificar(l.codigo) }));
}

/** Regra para a tela: a que o usuário (`req`) não vê é "não encontrada" e as filiais não liberadas viram itens_ocultos. */
async function lerOuFalhar(codigo, req = null) {
	const regra = await ler(codigo);
	const liberadas = await liberadasDe(req);
	if (!visivel(regra, liberadas)) throw new ErroRegraIss('nao_encontrado', `Regra de ISS ${codigo} não encontrada.`);
	const ocultas = filiaisOcultas(regra, liberadas);
	return { ...regra, itens: regra.itens.filter((x) => !ocultas.includes(x.codigo)), itens_ocultos: ocultas.length };
}

/** Listagem: busca (palavras na descrição, UF ou código), filtro avançado, colunas escolhidas, ordem e página. */
async function listar(q, { permitido, req = null }) {
	const banco = await estrutura();
	const where = ['1 = 1'];
	const porFilial = condicaoFiliais(await liberadasDe(req));
	if (porFilial) where.push(porFilial);
	const valores = {};
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		const busca = [`(${palavras.map((p, i) => { valores[`p${i}`] = `%${p}%`; return `r.DESCRICAO LIKE :p${i}`; }).join(' AND ')})`];
		if (palavras.length === 1 && /^[a-z]{2}$/i.test(palavras[0])) {
			valores.uf = palavras[0].toUpperCase();
			busca.push('r.UF_EMIT = :uf', 'r.UF_DEST = :uf');
		}
		if (palavras.length === 1 && codigoReal(palavras[0])) {
			valores.codigo = codigoReal(palavras[0]);
			busca.push('r.CODIGO = :codigo');
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, ajustarCampos(filtros.campos(), banco), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => publico.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroRegraIss('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const contar = async () => Number((await consultar(`SELECT COUNT(*) total FROM regras_issqn r WHERE ${condicao}`, valores))[0].total);
	if (q.somente_total === '1') return { total: await contar() };

	const catalogo = ajustarColunas(filtros.colunas(), banco);
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const sql = `SELECT r.CODIGO codigo, r.DESCRICAO descricao, CAST(r.ALIQ_ISSQN AS CHAR) aliq_issqn, r.RETER_ISSQN reter_issqn,
		r.APLIC_SERV aplic_serv, ${banco.cidades ? "IFNULL(r.APLICACAO_CIDADE, 'GERAL')" : "'GERAL'"} aplicacao_cidade
		${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM regras_issqn r WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`;
	const [total, linhas] = await Promise.all([contar(), consultar(sql, valores)]);
	return { total, data: linhas.map((l) => ({ ...l, codigo: codificar(l.codigo), aliq_issqn: Number(l.aliq_issqn).toFixed(2) })) };
}

/** Banco sem as cidades por regra: tudo é aplicação geral nas cidades. */
function ajustarCampos(campos, banco) {
	if (!banco.cidades) campos.aplicacao_cidade = { ...campos.aplicacao_cidade, sql: "'GERAL'" };
	return campos;
}
function ajustarColunas(colunas, banco) {
	if (!banco.cidades) colunas.aplicacao_cidade = { ...colunas.aplicacao_cidade, sql: "'Geral'" };
	return colunas;
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, r.CODIGO`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, r.DESCRICAO, r.CODIGO`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return ORDEM_PADRAO;
}

const COLUNAS_GRAVADAS = ['descricao', 'tipo_trans', 'uf_emit', 'regime_emit', 'sufr_emit', 'ativ_emit', 'uf_dest', 'consum_final', 'contrib', 'sufr_dest',
	'ativ_dest', 'aplic_serv', 'subaplic_serv', 'aliq_issqn', 'reter_issqn', 'resp_retencao_iss', 'item_lista_servico', 'situacao_iss_londrina'];

/** Grava a regra, os itens e as cidades. Devolve o código da regra. */
async function gravarDados(dados, codigo, banco, transaction) {
	const colunas = [...COLUNAS_GRAVADAS, ...(banco.cidades ? ['aplicacao_cidade'] : []), ...(banco.tributacao ? ['tributacao_municipio_id'] : [])];
	const executar = (sql, replacements) => publico.query(sql, { replacements, transaction });
	let id = codigo;
	if (id) {
		await executar(`UPDATE ${PUBLICO()}.regras_issqn SET ${colunas.map((c) => `${c.toUpperCase()} = :${c}`).join(', ')}, DATA_REGRA = NOW(), SINCRONIZADO = 0
			WHERE CODIGO = :id`, { ...dados, id });
		await executar(`DELETE FROM ${PUBLICO()}.itens_regra_issqn WHERE REGRA = :id`, { id });
		if (banco.cidades) await executar(`DELETE FROM ${PUBLICO()}.cidades_regra_issqn WHERE REGRA_ISSQN_ID = :id`, { id });
	} else {
		const [resultado] = await executar(`INSERT INTO ${PUBLICO()}.regras_issqn (${colunas.map((c) => c.toUpperCase()).join(', ')}, DATA_REGRA)
			VALUES (${colunas.map((c) => `:${c}`).join(', ')}, NOW())`, dados);
		id = resultado;
	}
	if (dados.itens.length) {
		const valores = dados.itens.map((_, i) => `(:id, :tipo, :i${i})`).join(', ');
		await executar(`INSERT INTO ${PUBLICO()}.itens_regra_issqn (REGRA, TIPO, COD_ITEM) VALUES ${valores}`,
			{ id, tipo: dados.subaplic_serv, ...Object.fromEntries(dados.itens.map((c, i) => [`i${i}`, c])) });
	}
	if (dados.cidades.length) {
		const valores = dados.cidades.map((_, i) => `(:id, :c${i}, :s${i}, :b${i})`).join(', ');
		const replacements = { id };
		dados.cidades.forEach((c, i) => {
			replacements[`c${i}`] = c.codigo_ibge;
			replacements[`s${i}`] = c.codigo_servico_municipio;
			replacements[`b${i}`] = c.codigo_beneficio_municipio;
		});
		await executar(`INSERT INTO ${PUBLICO()}.cidades_regra_issqn (REGRA_ISSQN_ID, CODIGO_IBGE, CODIGO_SERVICO_MUNICIPIO, CODIGO_BENEFICIO_MUNICIPIO) VALUES ${valores}`, replacements);
	}
	return id;
}

/** A regra da tela conferida sem consultar o banco (lança 422): o que a simulação compara para saber se algo mudou. */
function normalizar(corpo) {
	const { dados, problemas } = lerDados(corpo || {});
	if (problemas.length) throw new ErroRegraIss('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** A regra como está no banco, com itens e cidades (para saber se mudou desde que uma alteração foi programada). */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	const { cidades } = await estrutura();
	const [colunas] = await consultarTr(tr, `SELECT * FROM ${PUBLICO()}.regras_issqn WHERE CODIGO = :codigo${travar ? ' FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 });
	if (!colunas) return null;
	return {
		colunas,
		itens: await consultarTr(tr, `SELECT TIPO tipo, COD_ITEM codigo FROM ${PUBLICO()}.itens_regra_issqn WHERE REGRA = :codigo ORDER BY TIPO, COD_ITEM`, { codigo }),
		cidades: cidades ? await consultarTr(tr, `SELECT CODIGO_IBGE ibge, CODIGO_SERVICO_MUNICIPIO servico, CODIGO_BENEFICIO_MUNICIPIO beneficio
			FROM ${PUBLICO()}.cidades_regra_issqn WHERE REGRA_ISSQN_ID = :codigo ORDER BY CODIGO_IBGE`, { codigo }) : [],
	};
}

/**
 * Confere e grava a regra (nova sem `codigo`) com os itens e as cidades, na mesma transação. Devolve { antes, depois }
 * no formato da tela, com `codigo` = número da regra. `transaction`: a da simulação ou a da alteração programada;
 * `filiais`: as liberadas a quem pediu (null = todas; a alteração programada guarda as dela): a regra que ele não vê é
 * "não encontrada", ele só inclui as liberadas e as outras que a regra já tinha continuam nela. `antes` e `depois` levam todas.
 */
async function gravar(codigo, corpo, { transaction = null, filiais = null } = {}) {
	const banco = await estrutura();
	const rotina = async (tr) => {
		const atual = codigo ? await ler(codigo, tr) : null;
		if (codigo && !visivel(atual, filiais)) throw new ErroRegraIss('nao_encontrado', `Regra de ISS ${codigo} não encontrada.`);
		const dados = await validar(corpo, codigo || null, null, tr, { filiais, ocultas: filiaisOcultas(atual, filiais) });
		const id = await gravarDados(dados, codigo, banco, tr);
		return { antes: atual && { ...atual, codigo: Number(codigo) }, depois: { ...await ler(id, tr), codigo: Number(id) } };
	};
	return transaction ? rotina(transaction) : publico.transaction(rotina);
}

/** Usos de cada regra: Map código -> ['12 serviço(s) em orçamentos', ...]. */
async function usos(codigos) {
	const porCodigo = new Map();
	for (const uso of USOS()) {
		try {
			for (const linha of await consultar(uso.sql, { codigos })) {
				const codigo = Number(linha.codigo);
				const lista = porCodigo.get(codigo) || [];
				lista.push(`${Number(linha.qtd).toLocaleString('pt-BR')} ${uso.nome}`);
				porCodigo.set(codigo, lista);
			}
		} catch (erro) {
			if (!TABELA_AUSENTE.includes(codigoDoErro(erro))) throw erro;
		}
	}
	return porCodigo;
}

/**
 * Exclui as regras informadas (com itens e cidades), tudo ou nada: se alguma não existir ou estiver em uso,
 * nenhuma é excluída, nem com alguma que também vale para filial não liberada ao usuário (`filiais`). Devolve as regras
 * excluídas (para o log).
 */
async function excluir(ids, { filiais: liberadas = null } = {}) {
	const banco = await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroRegraIss('invalido', 'Informe as regras de ISS a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c)))).filter((r) => visivel(r, liberadas));
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroRegraIss('nao_encontrado', `Regra(s) de ISS não encontrada(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);
	rf.recusarExclusaoLista(registros.filter((r) => filiaisOcultas(r, liberadas).length).map((r) => `${r.codigo} - ${r.descricao}`),
		(status, mensagem, detalhes) => new ErroRegraIss('invalido', mensagem, detalhes));

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, descricao: r.descricao, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroRegraIss('em_uso', `Nenhuma regra de ISS foi excluída. Em uso: ${lista}.`, { bloqueados });
	}

	await publico.transaction(async (transaction) => {
		const executar = (sql) => publico.query(sql, { replacements: { codigos }, transaction });
		await executar('DELETE FROM itens_regra_issqn WHERE REGRA IN (:codigos)');
		if (banco.cidades) await executar('DELETE FROM cidades_regra_issqn WHERE REGRA_ISSQN_ID IN (:codigos)');
		await executar('DELETE FROM regras_issqn WHERE CODIGO IN (:codigos)');
	});
	return registros;
}

/* ---------- Opções e buscas do formulário ---------- */

/** Listas fixas do formulário e o que o banco desta empresa suporta. */
async function opcoes() {
	const banco = await estrutura();
	return {
		transacoes: t.opcoes(t.TRANSACOES), regimes: t.opcoes(t.REGIMES), atividades: t.opcoes(t.ATIVIDADES), sim_nao: t.opcoes(t.SIM_NAO),
		ufs: t.UFS.map((uf) => ({ valor: uf, texto: uf === '*' ? '(Indiferente)' : uf })), aplicacoes: t.opcoes(t.APLICACOES),
		tipos_item: t.opcoes(t.TIPOS_ITEM), aplicacoes_cidade: t.opcoes(t.APLICACOES_CIDADE), responsaveis: t.opcoes(t.RESPONSAVEIS),
		situacoes_londrina: t.opcoes(t.SITUACOES_LONDRINA), recursos: { cidades: banco.cidades, tributacao: banco.tributacao },
	};
}

const pagina = (q, padrao = 30) => ({ limite: Math.min(Math.max(parseInt(q.limit, 10) || padrao, 1), 200), offset: Math.max(parseInt(q.offset, 10) || 0, 0) });
const termos = (q) => String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);

/** Busca na lista de serviços da LC 116 (código "01.01", número interno ou palavras da descrição). */
async function buscarListaServicos(q) {
	await estrutura();
	const { limite, offset } = pagina(q);
	const valores = { limite, offset };
	const condicoes = termos(q).map((p, i) => {
		valores[`p${i}`] = `%${p}%`;
		valores[`n${i}`] = /^\d+$/.test(p) ? Number(p) : -1;
		return `(l.CODIGO_SERVICO LIKE :p${i} OR l.DESCRICAO LIKE :p${i} OR l.CODIGO = :n${i})`;
	});
	const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM lista_servicos l ${where}`, valores);
	const data = await consultar(`SELECT l.CODIGO codigo, l.CODIGO_SERVICO codigo_servico, l.DESCRICAO descricao FROM lista_servicos l ${where}
		ORDER BY l.CODIGO_SERVICO, l.CODIGO LIMIT :limite OFFSET :offset`, valores);
	return { total: Number(total), data };
}

/** Tributações do município de um item da lista de serviços (vazio quando o banco não tem a tabela). */
async function tributacoes(item) {
	const banco = await estrutura();
	const codigo = Number(item) || 0;
	if (!banco.tributacao || !codigo) return [];
	return consultar(`SELECT ID id, CODIGO_TRIBUTACAO_MUNICIPIO codigo, DESCRICAO descricao FROM ${PRINCIPAL()}.tributacao_municipio
		WHERE CODIGO_SERVICO_ID = :codigo ORDER BY CODIGO_TRIBUTACAO_MUNICIPIO`, { codigo });
}

/** Busca de municípios (nome, UF ou código IBGE). */
async function buscarMunicipios(q) {
	await estrutura();
	const { limite, offset } = pagina(q);
	const valores = { limite, offset };
	const condicoes = termos(q).map((p, i) => {
		valores[`p${i}`] = `%${p}%`;
		valores[`u${i}`] = p.toUpperCase();
		return /^\d+$/.test(p) ? `m.CODIGO_IBGE LIKE :p${i}` : `(m.NOME LIKE :p${i} OR e.SIGLA = :u${i})`;
	});
	const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
	const de = 'FROM municipios m LEFT JOIN estados e ON e.CODIGO = m.UF';
	const [{ total }] = await consultar(`SELECT COUNT(*) total ${de} ${where}`, valores);
	const data = await consultar(`SELECT TRIM(m.CODIGO_IBGE) codigo_ibge, m.NOME nome, IFNULL(e.SIGLA, '') uf ${de} ${where}
		ORDER BY m.NOME, e.SIGLA LIMIT :limite OFFSET :offset`, valores);
	return { total: Number(total), data };
}

/** Busca de serviços (código, palavras da aplicação ou do grupo). */
async function buscarServicos(q) {
	await estrutura();
	const { limite, offset } = pagina(q);
	const valores = { limite, offset };
	const condicoes = termos(q).map((p, i) => {
		valores[`p${i}`] = `%${p}%`;
		valores[`c${i}`] = codigoReal(p) || -1;
		return `(s.APLICACAO LIKE :p${i} OR g.NOME LIKE :p${i} OR s.CODIGO = :c${i})`;
	});
	const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
	const de = 'FROM cad_serv s LEFT JOIN cad_sgru g ON g.CODIGO = s.GRUPO';
	const [{ total }] = await consultar(`SELECT COUNT(*) total ${de} ${where}`, valores);
	const data = await consultar(`SELECT s.CODIGO codigo, s.APLICACAO nome, IFNULL(g.NOME, '') detalhe ${de} ${where}
		ORDER BY s.APLICACAO, s.CODIGO LIMIT :limite OFFSET :offset`, valores);
	return { total: Number(total), data: data.map((l) => ({ ...l, nome: String(l.nome).trim(), codigo: codificar(l.codigo) })) };
}

/** Busca de grupos de serviços. */
async function buscarGrupos(q) {
	await estrutura();
	const { limite, offset } = pagina(q);
	const valores = { limite, offset };
	const condicoes = termos(q).map((p, i) => {
		valores[`p${i}`] = `%${p}%`;
		valores[`c${i}`] = codigoReal(p) || -1;
		return `(g.NOME LIKE :p${i} OR g.CODIGO = :c${i})`;
	});
	const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM cad_sgru g ${where}`, valores);
	const data = await consultar(`SELECT g.CODIGO codigo, g.NOME nome, '' detalhe FROM cad_sgru g ${where} ORDER BY g.NOME, g.CODIGO LIMIT :limite OFFSET :offset`, valores);
	return { total: Number(total), data: data.map((l) => ({ ...l, codigo: codificar(l.codigo) })) };
}

/** Filiais ativas que o usuário pode ver (como no desktop). */
async function filiais(req) {
	await estrutura();
	const restricao = await filiaisUsuario.condicao(req, 'e.FILIAL');
	return consultar(`SELECT e.FILIAL codigo, e.NOME_REDUZ nome, e.RAZAO_SOCIAL detalhe FROM ${PRINCIPAL()}.empresas e
		WHERE e.SITUACAO = 'A'${restricao} ORDER BY e.FILIAL`);
}

module.exports = {
	ErroRegraIss, lerDados, validar, ler: lerOuFalhar, listar, normalizar, bruta, visivel: brutaVisivel, gravar, usos, excluir,
	opcoes, buscarListaServicos, tributacoes, buscarMunicipios, buscarServicos, buscarGrupos, filiais,
};
