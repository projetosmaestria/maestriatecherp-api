const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const modulos = require('../../utils/modulos_cliente');
const parametrosCliente = require('../../utils/parametros_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/contabil/plano_contabil_filtros');

/*
 * Contábil e Escrita > Plano contábil (SAX desktop: FINANCEIRO/forms_consulta/u_consultaPlanoContabil.pas,
 * forms_cadastro/u_cadastroPlanoContabil.pas e CONTABIL/data_module/u_dm_planocontabil.pas): regras, sem HTTP.
 * Tabela principal.plano_contabil: CODIGO (código reduzido, usado pelos lançamentos, saldos, parâmetros e pelo plano
 * financeiro em ID_CODIGO_CONTABIL), COD_CONTABIL no padrão 00.00.000.000.0000.0000, ANA_SIN (A analítica,
 * S sintética), NIVEL (grupos - 1: 01 = 0, 01.01 = 1...), TIPO_CONTA, DEB_CRE, ATIVA, os relatórios em que a conta
 * sai (REL_*, T/F) e ID_CONTA_TITULAR (CODIGO da conta superior; 0 = sem titular).
 *
 * Parâmetro do sistema PLANO_IDENTICO (S em todas as bases conhecidas): o plano contábil é cópia do plano financeiro,
 * mantida ao gravar o plano financeiro (desktop: u_dm_planofinanceiro IncluirNoPlanoContabilIdentico /
 * AtualizarNoPlanoContabilIdentico; aqui copiarDoFinanceiro); incluir, alterar e excluir na tela ficam bloqueados.
 * Sem ele, a conta é cadastrada aqui: código no padrão, conta superior existente (que vira sintética), código e nome
 * únicos e exclusão só de conta sem subcontas e sem uso (tudo ou nada).
 *
 * Ações (Mais ações): atualizar o titular das contas pelo código, sincronizar com o plano financeiro (só com o plano
 * idêntico; não apaga nada), gerar o plano idêntico (apaga e recria, permissão 174.01) e ajustar a estrutura do
 * código ao padrão. Todas aceitam simular (devolve o que mudaria, sem gravar) e gravam numa transação.
 * As regras quebradas viram ErroPlano com o tipo do problema.
 */

const MASCARA = [2, 2, 3, 3, 4, 4];
const MASCARA_TEXTO = '00.00.000.000.0000.0000';
const TAMANHO_NOME = 200;
const TAMANHO_RELACIONAL = 20;
const LIMITE_EXEMPLOS = 50;
const { TIPOS_CONTA, ANA_SIN, NATUREZAS, RELATORIOS, SQL, dataSql } = filtros;
const TIPOS_GRAVAVEIS = ['A', 'P', 'R', 'L'];

const MSG_IDENTICO = 'O plano contábil é uma cópia do plano financeiro (Parâmetros do sistema > Contábil: plano contábil > "Plano contábil idêntico ao plano financeiro" em Sim): inclua, altere ou exclua a conta em Financeiro > Cadastros > Plano Financeiro, que ela é copiada para cá.';

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'identico' | 'conflito'. */
class ErroPlano extends Error {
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
const texto = (v) => String(v ?? '').trim();
const escaparLike = (t) => t.replace(/[\\%_]/g, (c) => `\\${c}`);
const P = () => bancoEmpresa.banco('principal');
const F = () => bancoEmpresa.banco('financeiro');

/** Código do plano superior: o código sem o último grupo (01.01.001 -> 01.01; '' no primeiro nível). */
function codigoPai(cod) {
	const partes = texto(cod).split('.');
	return partes.length > 1 ? partes.slice(0, -1).join('.') : '';
}
const grupos = (cod) => texto(cod).split('.').filter((g) => g !== '');
const nivelDe = (cod) => grupos(cod).length;

/** Parâmetro PLANO_IDENTICO (S/N; o padrão da coluna é S). */
async function planoIdentico() {
	const s = await parametrosCliente.sistema();
	return String(s.PLANO_IDENTICO ?? 'S').trim().toUpperCase() !== 'N';
}

async function barrarIdentico() {
	if (await planoIdentico()) throw new ErroPlano('identico', MSG_IDENTICO);
}

const SELECT_BASE = () => `pc.ID_PLANO id_plano, pc.CODIGO codigo, ${SQL.COD} cod_contabil, pc.NOME nome, pc.ANA_SIN ana_sin,
	pc.NIVEL nivel_gravado, pc.TIPO_CONTA tipo_conta, pc.ATIVA ativa, pc.COD_RELACIONAL cod_relacional, pc.DEB_CRE deb_cre,
	${Object.values(RELATORIOS).map((r) => `pc.${r.coluna} ${r.coluna.toLowerCase()}`).join(', ')}, pc.ID_CONTA_TITULAR id_conta_titular,
	${dataSql('pc.DATA_CADASTRO')} data_cadastro, ${dataSql('pc.DATA_ALTERACAO')} data_alteracao,
	${SQL.PAI} superior_cod, sup.CODIGO superior_codigo, sup.NOME superior_nome, sup.ANA_SIN superior_ana_sin,
	tit.CODIGO titular_codigo, TRIM(tit.COD_CONTABIL) titular_cod, tit.NOME titular_nome`;
const FROM = () => `plano_contabil pc
	LEFT JOIN plano_contabil tit ON tit.CODIGO = pc.ID_CONTA_TITULAR AND pc.ID_CONTA_TITULAR > 0
	LEFT JOIN plano_contabil sup ON sup.COD_CONTABIL = ${SQL.PAI}`;

const ORDENACOES = {
	cod_contabil: ['pc.COD_CONTABIL'],
	codigo: ['pc.CODIGO'],
	nome: ['pc.NOME'],
	tipo_conta: ['pc.TIPO_CONTA'],
	ana_sin: ['pc.ANA_SIN'],
	deb_cre: ['pc.DEB_CRE'],
	ativa: ['pc.ATIVA'],
	superior: [SQL.PAI],
	nivel: [SQL.NIVEL],
	cod_relacional: ['pc.COD_RELACIONAL'],
	data_cadastro: ['pc.DATA_CADASTRO'],
	data_alteracao: ['pc.DATA_ALTERACAO'],
};

function formatar(l) {
	const cod = texto(l.cod_contabil);
	const pai = texto(l.superior_cod);
	const relatorios = Object.fromEntries(Object.entries(RELATORIOS).map(([chave, r]) => [chave, l[r.coluna.toLowerCase()] !== 'F']));
	const relatoriosTexto = Object.entries(RELATORIOS).filter(([chave]) => relatorios[chave]).map(([, r]) => r.rotulo).join(', ');
	const tipoConta = texto(l.tipo_conta) || 'A';
	const debCre = ['D', 'C'].includes(l.deb_cre) ? l.deb_cre : '';
	const relacional = texto(l.cod_relacional);
	const superior = l.superior_codigo !== null && l.superior_codigo !== undefined
		? { codigo: helper.verificarCodificarPk(l.superior_codigo), cod_contabil: pai, nome: texto(l.superior_nome) } : null;
	const titular = l.titular_codigo !== null && l.titular_codigo !== undefined
		? { codigo: helper.verificarCodificarPk(l.titular_codigo), cod_contabil: texto(l.titular_cod), nome: texto(l.titular_nome) } : null;
	return {
		codigo: helper.verificarCodificarPk(l.codigo),
		reduzido: Number(l.codigo) || 0,
		cod_contabil: cod,
		nome: texto(l.nome),
		nivel: nivelDe(cod),
		ana_sin: l.ana_sin === 'S' ? 'S' : 'A',
		ana_sin_nome: ANA_SIN[l.ana_sin === 'S' ? 'S' : 'A'],
		tipo_conta: tipoConta,
		tipo_conta_nome: TIPOS_CONTA[tipoConta] || tipoConta,
		deb_cre: debCre,
		deb_cre_nome: NATUREZAS[debCre || 'N'],
		ativa: l.ativa === 'N' ? 'N' : 'S',
		situacao_nome: l.ativa === 'N' ? 'Inativa' : 'Ativa',
		cod_relacional: relacional === '0' ? '' : relacional,
		relatorios,
		relatorios_texto: relatoriosTexto || 'Nenhum',
		superior_cod: pai,
		superior,
		superior_texto: pai ? `${pai} ${superior ? superior.nome : '(conta superior não cadastrada)'}` : '',
		titular,
		titular_desatualizado: (titular ? titular.cod_contabil : '') !== (superior ? pai : ''),
		data_cadastro: l.data_cadastro || null,
		data_alteracao: l.data_alteracao || null,
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'pc.COD_CONTABIL ASC, pc.CODIGO ASC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/**
 * Busca rápida: parte do nome, começo do código contábil (com ou sem pontos: "01.01" ou "0101") ou o código
 * reduzido exato.
 */
function condicaoTexto(valor) {
	const t = texto(valor);
	if (!t) return null;
	const partes = ['pc.NOME LIKE :busca_nome', `${SQL.COD} LIKE :busca_cod`];
	const repl = { busca_nome: `%${escaparLike(t)}%`, busca_cod: `${escaparLike(t)}%` };
	if (/^\d+$/.test(t)) {
		partes.push(`REPLACE(${SQL.COD}, '.', '') LIKE :busca_digitos`, 'pc.CODIGO = :busca_reduzido');
		repl.busca_digitos = `${t}%`;
		repl.busca_reduzido = Number(t);
	}
	return { sql: partes.join(' OR '), repl };
}

/** Listagem: busca, tipo de conta, natureza, situação, sintética/analítica, filtro avançado, colunas, ordem e página. */
async function listar(req, q, { permitido }) {
	const where = ['1 = 1'];
	let repl = {};
	if (TIPOS_CONTA[q.tipo_conta]) {
		where.push('pc.TIPO_CONTA = :tipo_conta');
		repl.tipo_conta = q.tipo_conta;
	}
	if (['D', 'C'].includes(q.deb_cre)) {
		where.push('pc.DEB_CRE = :deb_cre');
		repl.deb_cre = q.deb_cre;
	} else if (q.deb_cre === 'N') {
		where.push("(pc.DEB_CRE IS NULL OR pc.DEB_CRE = '')");
	}
	if (q.ativa === 'S') where.push("pc.ATIVA <> 'N'");
	if (q.ativa === 'N') where.push("pc.ATIVA = 'N'");
	if (ANA_SIN[q.ana_sin]) {
		where.push('pc.ANA_SIN = :ana_sin');
		repl.ana_sin = q.ana_sin;
	}
	const busca = condicaoTexto(q.texto);
	if (busca) {
		where.push(`(${busca.sql})`);
		repl = { ...repl, ...busca.repl };
	}
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? 'pc.CODIGO IN (:ids)' : '1 = 0');
		repl.ids = ids;
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroPlano('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${FROM()} WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total: Number(total) || 0, data: linhas.map(formatar) };
}

async function lerSimples(codigo, transaction) {
	if (!(codigo > 0)) return null;
	const [linha] = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM()} WHERE pc.CODIGO = :codigo`, { codigo }, transaction);
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(codigo, transaction) {
	const registro = await lerSimples(codigo, transaction);
	if (!registro) throw new ErroPlano('nao_encontrado', `Conta contábil ${codigo} não encontrada.`);
	return registro;
}

/** Subcontas (todos os níveis abaixo) de um código. */
async function contarSubcontas(cod, transaction) {
	const [{ qtd }] = await consultar('SELECT COUNT(*) qtd FROM plano_contabil WHERE COD_CONTABIL LIKE :prefixo',
		{ prefixo: `${escaparLike(texto(cod))}.%` }, transaction);
	return Number(qtd) || 0;
}

/** Contas do plano financeiro ligadas à conta contábil (ID_CODIGO_CONTABIL). */
async function financeiroLigado(codigo) {
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, NOME nome FROM plano_financeiro
		WHERE ID_CODIGO_CONTABIL = :codigo AND :codigo > 0 ORDER BY COD_CONTABIL LIMIT 20`, { codigo });
	return linhas.map((l) => ({ codigo: helper.verificarCodificarPk(l.codigo), cod_contabil: l.cod_contabil, nome: texto(l.nome) }));
}

/** GET /plano_contabil/:id — a conta, com as subcontas e o plano financeiro ligado. */
async function ler(req, codigo) {
	const registro = await lerOuFalhar(codigo);
	return { ...registro, subcontas: await contarSubcontas(registro.cod_contabil), plano_financeiro: await financeiroLigado(codigo) };
}

/**
 * GET /plano_contabil/:id/resumo — prévia: a conta, o caminho (contas superiores), as subcontas, o plano financeiro
 * ligado e o movimento nos lotes contábeis das empresas liberadas ao usuário.
 */
async function resumo(req, codigo) {
	const registro = await ler(req, codigo);
	const prefixos = grupos(registro.cod_contabil).slice(0, -1).map((_, i, g) => g.slice(0, i + 1).join('.'));
	const caminho = prefixos.length ? await consultar(`SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, NOME nome
		FROM plano_contabil WHERE COD_CONTABIL IN (:prefixos) ORDER BY COD_CONTABIL`, { prefixos }) : [];
	const cond = await filiais.condicao(req, 'lo.FILIAL');
	const [mov] = await consultar(`SELECT COUNT(*) qtd, SUM(m.LIG_ID_DEBITO = :codigo) debitos, SUM(m.LIG_ID_CREDITO = :codigo) creditos,
		SUM(IF(m.LIG_ID_DEBITO = :codigo, m.VALOR, 0)) total_debito, SUM(IF(m.LIG_ID_CREDITO = :codigo, m.VALOR, 0)) total_credito,
		${dataSql('MAX(lo.DATA_LANCAMENTO)')} ultimo
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE (m.LIG_ID_DEBITO = :codigo OR m.LIG_ID_CREDITO = :codigo) ${cond}`, { codigo });
	const ultimos = await consultar(`SELECT lo.ID_LOTE lote, ${dataSql('lo.DATA_LANCAMENTO')} data, TRIM(m.HISTORICO) historico,
		IF(m.LIG_ID_DEBITO = :codigo, 'D', 'C') lado, m.VALOR valor
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE (m.LIG_ID_DEBITO = :codigo OR m.LIG_ID_CREDITO = :codigo) ${cond}
		ORDER BY lo.DATA_LANCAMENTO DESC, m.ID_MVTO DESC LIMIT 5`, { codigo });
	return {
		...registro,
		caminho: caminho.map((c) => ({ codigo: helper.verificarCodificarPk(c.codigo), cod_contabil: c.cod_contabil, nome: texto(c.nome) })),
		movimento: {
			lancamentos: Number(mov.qtd) || 0,
			debitos: Number(mov.debitos) || 0,
			creditos: Number(mov.creditos) || 0,
			total_debito: Number(mov.total_debito) || 0,
			total_credito: Number(mov.total_credito) || 0,
			ultimo: mov.ultimo || null,
			ultimos: ultimos.map((u) => ({ lote: Number(u.lote), data: u.data, historico: u.historico || '', lado: u.lado, valor: Number(u.valor) || 0 })),
		},
	};
}

/** GET /plano_contabil/opcoes — parâmetro do plano idêntico e listas do cadastro. */
async function opcoes() {
	const lista = (mapa, chaves) => (chaves || Object.keys(mapa)).map((valor) => ({ valor, texto: mapa[valor] }));
	return {
		plano_identico: await planoIdentico(),
		contabil_liberado: await modulos.ativo('contabil'),
		mensagem_identico: MSG_IDENTICO,
		mascara: MASCARA_TEXTO,
		tipos_conta: lista(TIPOS_CONTA, TIPOS_GRAVAVEIS),
		naturezas: lista(NATUREZAS, ['D', 'C']),
		relatorios: Object.entries(RELATORIOS).map(([valor, r]) => ({ valor, texto: r.rotulo })),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Cadastro (só com o plano idêntico desligado)
// ---------------------------------------------------------------------------------------------------------------

/** Código digitado: com pontos, ou só os números no tamanho de um nível (0101001 -> 01.01.001). */
function normalizarCodigo(valor) {
	const t = texto(valor).replace(/\s+/g, '');
	if (/^\d+$/.test(t)) {
		const partes = [];
		let resto = t;
		for (const tam of MASCARA) {
			if (!resto) break;
			partes.push(resto.slice(0, tam));
			resto = resto.slice(tam);
		}
		if (!resto && partes.every((p, i) => p.length === MASCARA[i])) return partes.join('.');
	}
	return t;
}

/** Problemas do código no padrão 00.00.000.000.0000.0000 (lista vazia quando está certo). */
function problemasDoCodigo(cod) {
	if (!cod) return ['Informe o código contábil.'];
	if (!/^\d+(\.\d+)*$/.test(cod)) return [`O código contábil deve ter só números separados por ponto, no padrão ${MASCARA_TEXTO} (informado: ${cod}).`];
	const g = cod.split('.');
	if (g.length > MASCARA.length) return [`O código contábil tem no máximo ${MASCARA.length} níveis, no padrão ${MASCARA_TEXTO} (informado: ${cod}).`];
	const errado = g.findIndex((parte, i) => parte.length !== MASCARA[i]);
	if (errado >= 0) return [`No padrão ${MASCARA_TEXTO}, o ${errado + 1}º grupo do código tem ${MASCARA[errado]} dígito(s) (informado: ${cod}).`];
	return [];
}

async function contaPorCodigoContabil(cod, transaction) {
	const [linha] = await consultar(`SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, NOME nome, ANA_SIN ana_sin, TIPO_CONTA tipo_conta,
		DEB_CRE deb_cre FROM plano_contabil WHERE COD_CONTABIL = :cod LIMIT 1`, { cod }, transaction);
	return linha || null;
}

async function lancamentosDaConta(codigo, transaction) {
	const [{ qtd }] = await consultar('SELECT COUNT(*) qtd FROM contabil_lote_mvto WHERE LIG_ID_DEBITO = :codigo OR LIG_ID_CREDITO = :codigo', { codigo }, transaction);
	return Number(qtd) || 0;
}

/**
 * Valida o corpo e devolve os dados para gravar, ou lança ErroPlano('invalido') com todos os problemas.
 * atual: o registro em alteração (null na inclusão).
 */
async function validar(corpo, atual = null) {
	const c = corpo || {};
	const problemas = [];
	const cod = c.cod_contabil !== undefined ? normalizarCodigo(c.cod_contabil) : (atual ? atual.cod_contabil : '');
	const nome = c.nome !== undefined ? texto(c.nome).replace(/\s+/g, ' ') : (atual ? atual.nome : '');
	if (!nome) problemas.push('Informe o nome da conta.');
	else if (nome.length > TAMANHO_NOME) problemas.push(`O nome da conta tem no máximo ${TAMANHO_NOME} caracteres.`);

	const mudouCodigo = !atual || cod !== atual.cod_contabil;
	if (mudouCodigo) problemas.push(...problemasDoCodigo(cod));

	let superior = null;
	if (mudouCodigo && !problemas.some((p) => p.includes('código contábil') || p.includes('grupo do código'))) {
		const repetida = await contaPorCodigoContabil(cod);
		if (repetida && (!atual || Number(repetida.codigo) !== atual.reduzido)) {
			problemas.push(`Já existe a conta ${cod} - ${texto(repetida.nome)} (reduzido ${repetida.codigo}).`);
		}
		const pai = codigoPai(cod);
		if (pai) {
			superior = await contaPorCodigoContabil(pai);
			if (!superior) problemas.push(`A conta superior ${pai} não está cadastrada: cadastre-a antes.`);
			else if (superior.ana_sin !== 'S' && (await lancamentosDaConta(superior.codigo)) > 0) {
				problemas.push(`A conta superior ${pai} - ${texto(superior.nome)} é analítica e já tem lançamentos contábeis: não pode receber subcontas (viraria sintética).`);
			}
		}
		if (atual && (await contarSubcontas(atual.cod_contabil)) > 0) {
			problemas.push(`A conta ${atual.cod_contabil} tem subcontas: o código não pode mudar (use "Ajustar estrutura do código" para padronizar todos os códigos).`);
		}
	} else if (atual && atual.superior_cod) {
		superior = await contaPorCodigoContabil(atual.superior_cod);
	}

	let tipoConta = c.tipo_conta !== undefined ? texto(c.tipo_conta).toUpperCase() : (atual ? atual.tipo_conta : '');
	if (!tipoConta && superior) tipoConta = superior.tipo_conta;
	const tipoMantido = atual && tipoConta === atual.tipo_conta;
	if (!TIPOS_GRAVAVEIS.includes(tipoConta) && !tipoMantido) problemas.push('Informe o tipo de conta: Ativo, Passivo, Resultado ou Patrimônio líquido.');

	let debCre = c.deb_cre !== undefined ? texto(c.deb_cre).toUpperCase() : (atual ? atual.deb_cre : '');
	// Como o desktop: conta nova de resultado sem natureza informada herda a da conta superior
	if (!atual && !debCre && superior && tipoConta === 'R' && ['D', 'C'].includes(superior.deb_cre)) debCre = superior.deb_cre;
	if (debCre && !['D', 'C'].includes(debCre)) problemas.push('A natureza da conta é Devedora (D) ou Credora (C).');

	const ativa = c.ativa !== undefined ? (texto(c.ativa).toUpperCase() === 'N' ? 'N' : 'S') : (atual ? atual.ativa : 'S');
	const relacional = c.cod_relacional !== undefined ? texto(c.cod_relacional) : (atual ? atual.cod_relacional : '');
	if (relacional.length > TAMANHO_RELACIONAL) problemas.push(`O código relacional tem no máximo ${TAMANHO_RELACIONAL} caracteres.`);
	const relatorios = {};
	for (const chave of Object.keys(RELATORIOS)) {
		const veio = c.relatorios && c.relatorios[chave] !== undefined ? c.relatorios[chave] : (c[chave] !== undefined ? c[chave] : undefined);
		relatorios[chave] = veio === undefined ? (atual ? atual.relatorios[chave] : true) : [true, 'true', 'S', 'T', 1, '1'].includes(veio);
	}

	if (problemas.length) throw new ErroPlano('invalido', problemas.join(' '), { erros: problemas });
	return { cod, nome, tipo_conta: tipoConta, deb_cre: debCre, ativa, cod_relacional: relacional, relatorios, superior, mudouCodigo };
}

const colunasRelatorio = (relatorios) => Object.fromEntries(Object.entries(RELATORIOS).map(([chave, r]) => [r.coluna, relatorios[chave] ? 'T' : 'F']));

/** Torna a conta superior sintética (ao receber subconta); devolve o antes/depois para o log, ou null. */
async function tornarSintetica(superior, transaction) {
	if (!superior || superior.ana_sin === 'S') return null;
	await executar("UPDATE plano_contabil SET ANA_SIN = 'S', DATA_ALTERACAO = :hoje WHERE CODIGO = :codigo", { codigo: superior.codigo, hoje: hoje() }, transaction);
	return { codigo: Number(superior.codigo), cod_contabil: superior.cod_contabil, nome: texto(superior.nome), de: 'A', para: 'S' };
}

/** Conta superior sem mais subcontas volta a analítica (como o desktop ao excluir). */
async function voltarAnaliticaSeVazia(codPai, transaction) {
	if (!codPai) return null;
	const pai = await contaPorCodigoContabil(codPai, transaction);
	if (!pai || pai.ana_sin !== 'S' || nivelDe(codPai) === 1) return null;
	if ((await contarSubcontas(codPai, transaction)) > 0) return null;
	await executar("UPDATE plano_contabil SET ANA_SIN = 'A', DATA_ALTERACAO = :hoje WHERE CODIGO = :codigo", { codigo: pai.codigo, hoje: hoje() }, transaction);
	return { codigo: Number(pai.codigo), cod_contabil: pai.cod_contabil, nome: texto(pai.nome), de: 'S', para: 'A' };
}

/** Repetição barrada pelas chaves únicas (gravação simultânea com o desktop). */
function tratarRepetida(erro, dados) {
	if (erro && (erro.original || erro).code === 'ER_DUP_ENTRY') {
		const msg = `Já existe uma conta com o código ${dados.cod}.`;
		throw new ErroPlano('invalido', msg, { erros: [msg] });
	}
	throw erro;
}

/** Inclui a conta; devolve { registro, superiores } (superiores: contas que mudaram para o log). */
async function incluir(req, corpo) {
	await barrarIdentico();
	const dados = await validar(corpo);
	let codigo = 0;
	const superiores = [];
	try {
		await principal.transaction(async (transaction) => {
			// Código reduzido = ID_PLANO, como o desktop; acima do maior já usado (o plano idêntico usa os códigos do financeiro)
			const [{ proximo }] = await consultar('SELECT GREATEST(COALESCE(MAX(CODIGO), 0), COALESCE(MAX(ID_PLANO), 0)) + 1 proximo FROM plano_contabil FOR UPDATE', {}, transaction);
			codigo = Number(proximo);
			const titular = dados.superior ? Number(dados.superior.codigo) : 0;
			await executar(`INSERT INTO plano_contabil (ID_PLANO, CODIGO, NOME, ANA_SIN, NIVEL, COD_CONTABIL, TIPO_CONTA, ATIVA, COD_RELACIONAL, DEB_CRE,
				${Object.values(RELATORIOS).map((r) => r.coluna).join(', ')}, ID_CONTA_TITULAR, DATA_CADASTRO)
				VALUES (:codigo, :codigo, :nome, :ana_sin, :nivel, :cod, :tipo_conta, :ativa, :cod_relacional, :deb_cre,
				${Object.values(RELATORIOS).map((r) => `:${r.coluna}`).join(', ')}, :titular, :hoje)`, {
				codigo, nome: dados.nome, ana_sin: nivelDe(dados.cod) === 1 ? 'S' : 'A', nivel: nivelDe(dados.cod) - 1, cod: dados.cod,
				tipo_conta: dados.tipo_conta, ativa: dados.ativa, cod_relacional: dados.cod_relacional || '0', deb_cre: dados.deb_cre || null,
				...colunasRelatorio(dados.relatorios), titular, hoje: hoje(),
			}, transaction);
			const mudou = await tornarSintetica(dados.superior, transaction);
			if (mudou) superiores.push(mudou);
		});
	} catch (erro) {
		tratarRepetida(erro, dados);
	}
	return { registro: await lerOuFalhar(codigo), superiores };
}

/** Altera a conta; devolve { antes, depois, superiores }. */
async function alterar(req, id, corpo) {
	await barrarIdentico();
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, antes);
	const superiores = [];
	try {
		await principal.transaction(async (transaction) => {
			const titular = dados.superior ? Number(dados.superior.codigo) : 0;
			await executar(`UPDATE plano_contabil SET NOME = :nome, COD_CONTABIL = :cod, NIVEL = :nivel, TIPO_CONTA = :tipo_conta, ATIVA = :ativa,
				COD_RELACIONAL = :cod_relacional, DEB_CRE = :deb_cre, ${Object.values(RELATORIOS).map((r) => `${r.coluna} = :${r.coluna}`).join(', ')},
				ID_CONTA_TITULAR = :titular, DATA_ALTERACAO = :hoje WHERE CODIGO = :codigo`, {
				codigo, nome: dados.nome, cod: dados.cod, nivel: nivelDe(dados.cod) - 1, tipo_conta: dados.tipo_conta, ativa: dados.ativa,
				cod_relacional: dados.cod_relacional || '0', deb_cre: dados.deb_cre || null, ...colunasRelatorio(dados.relatorios), titular, hoje: hoje(),
			}, transaction);
			if (dados.mudouCodigo) {
				const novo = await tornarSintetica(dados.superior, transaction);
				if (novo) superiores.push(novo);
				const antigo = await voltarAnaliticaSeVazia(antes.superior_cod, transaction);
				if (antigo) superiores.push(antigo);
			}
		});
	} catch (erro) {
		tratarRepetida(erro, dados);
	}
	return { antes, depois: await lerOuFalhar(codigo), superiores };
}

// ---------------------------------------------------------------------------------------------------------------
// Onde a conta contábil é usada (exclusão e geração do plano idêntico)
// ---------------------------------------------------------------------------------------------------------------

const cacheColunas = new Map();
/** Colunas de conta das tabelas de parâmetros contábeis (variam conforme a versão do desktop da base). */
async function colunasDeConta(tabela, condicao) {
	const chave = `${bancoEmpresa.chave()}:${tabela}`;
	if (cacheColunas.has(chave)) return cacheColunas.get(chave);
	const linhas = await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela AND ${condicao}`,
		{ banco: String(P()), tabela });
	const colunas = linhas.map((l) => l.c);
	cacheColunas.set(chave, colunas);
	return colunas;
}

/** Tabelas e colunas que guardam o código reduzido da conta contábil (sem chave estrangeira: o desktop grava 0). */
async function usos({ semPlanoFinanceiro = false } = {}) {
	const lista = [
		{ nome: 'lançamento(s) contábil(eis)', tabela: `${P()}.contabil_lote_mvto`, colunas: ['LIG_ID_DEBITO', 'LIG_ID_CREDITO'] },
		{ nome: 'lote(s) contábil(eis) (conta do lote)', tabela: `${P()}.contabil_lote`, colunas: ['CONTA_DEBITO', 'CONTA_CREDITO'] },
		{ nome: 'saldo(s) contábil(eis) apurado(s)', tabela: `${P()}.contabil_saldos`, colunas: ['LIG_ID_CONTA'] },
		{ nome: 'conta(s) do plano financeiro ligada(s)', tabela: `${P()}.plano_financeiro`, colunas: ['ID_CODIGO_CONTABIL'], financeiro: true },
		{ nome: 'conta(s) movimento', tabela: `${F()}.ct_mvto`, colunas: ['LIG_ID_CONTA_CONTABIL'] },
		{ nome: 'configuração(ões) do SPED', tabela: `${P()}.cad_sped`, colunas: ['ID_CONTA_CONTABIL'] },
		{ nome: 'lançamento(s) extra(s) da integração da imobiliária', tabela: `${P()}.contabil_param_imobiliaria_extras`, colunas: ['LIG_ID_CONTA_DEBITO', 'LIG_ID_CONTA_CREDITO'] },
		{ nome: 'planejamento(s) de publicidade', tabela: `${P()}.contabil_publicidade`, colunas: ['ID_CONTA'] },
		{ nome: 'parâmetro(s) da integração contábil', tabela: `${P()}.contabil_parametros`, colunas: await colunasDeConta('contabil_parametros', "COLUMN_NAME LIKE 'ID\\_CONTA\\_%'") },
		{
			nome: 'parâmetro(s) contábil(eis) da imobiliária', tabela: `${P()}.contabil_param_imobiliaria`,
			colunas: await colunasDeConta('contabil_param_imobiliaria', "COLUMN_NAME LIKE 'ID\\_%' AND (COLUMN_NAME LIKE '%\\_DEBITO' OR COLUMN_NAME LIKE '%\\_CREDITO')"),
		},
	];
	return lista.filter((u) => u.colunas.length && !(semPlanoFinanceiro && u.financeiro));
}

/**
 * Códigos em uso, com o que os usa: Map(codigo => ['3 lançamento(s) contábil(eis)', ...]). Uma consulta por tabela
 * para a lista toda (a geração do plano idêntico confere milhares de contas). Tabela ou coluna ausente é ignorada.
 */
async function codigosEmUso(codigos, opcoes = {}, transaction) {
	const resultado = new Map();
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!lista.length) return resultado;
	for (const uso of await usos(opcoes)) {
		for (let i = 0; i < lista.length; i += 1000) {
			const parte = lista.slice(i, i + 1000);
			const sql = uso.colunas.map((c) => `SELECT ${c} codigo, COUNT(*) qtd FROM ${uso.tabela} WHERE ${c} IN (:parte) GROUP BY ${c}`).join(' UNION ALL ');
			let linhas = [];
			try {
				linhas = await consultar(sql, { parte }, transaction);
			} catch (erro) {
				const codigo = erro && erro.original ? erro.original.code : '';
				if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'].includes(codigo)) break;
				throw erro;
			}
			const somas = new Map();
			for (const l of linhas) somas.set(Number(l.codigo), (somas.get(Number(l.codigo)) || 0) + Number(l.qtd));
			for (const [c, qtd] of somas) {
				if (!resultado.has(c)) resultado.set(c, []);
				resultado.get(c).push(`${qtd.toLocaleString('pt-BR')} ${uso.nome}`);
			}
		}
	}
	return resultado;
}

const descrever = (r) => `${r.cod_contabil} - ${r.nome}`;

/**
 * Exclui as contas informadas, tudo ou nada: se alguma não existir, tiver subcontas (que não estejam entre as
 * selecionadas) ou estiver em uso, nenhuma é excluída (409 com a lista). A conta superior sem mais subcontas volta a
 * analítica. Devolve { excluidas, superiores } para o log.
 */
async function excluir(req, ids) {
	await barrarIdentico();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroPlano('invalido', 'Informe as contas a excluir.');
	const registros = (await Promise.all(codigos.map((c) => lerSimples(c)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => r.reduzido));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroPlano('nao_encontrado', `Conta(s) contábil(eis) não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const selecionados = new Set(registros.map((r) => r.cod_contabil));
	const emUso = await codigosEmUso(codigos);
	const bloqueados = [];
	for (const r of registros) {
		const motivos = [];
		const abaixo = await consultar('SELECT TRIM(COD_CONTABIL) cod FROM plano_contabil WHERE COD_CONTABIL LIKE :prefixo', { prefixo: `${escaparLike(r.cod_contabil)}.%` });
		const fora = abaixo.filter((a) => !selecionados.has(a.cod)).length;
		if (fora) motivos.push(`${fora.toLocaleString('pt-BR')} subconta(s) não selecionada(s)`);
		motivos.push(...(emUso.get(r.reduzido) || []));
		if (motivos.length) bloqueados.push({ codigo: r.codigo, nome: descrever(r), usos: motivos });
	}
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ');
		const nenhuma = registros.length > 1 ? ' Nenhuma das selecionadas foi excluída.' : '';
		throw new ErroPlano('em_uso', `Conta contábil em uso ou com subcontas não pode ser excluída; desmarque-a ou inative o cadastro.${nenhuma} ${lista}`, { bloqueados });
	}

	const superiores = [];
	await principal.transaction(async (transaction) => {
		await executar('DELETE FROM plano_contabil WHERE CODIGO IN (:codigos)', { codigos }, transaction);
		const pais = [...new Set(registros.map((r) => r.superior_cod).filter((p) => p && !selecionados.has(p)))];
		for (const pai of pais) {
			const mudou = await voltarAnaliticaSeVazia(pai, transaction);
			if (mudou) superiores.push(mudou);
		}
	});
	return { excluidas: registros, superiores };
}

// ---------------------------------------------------------------------------------------------------------------
// Mais ações
// ---------------------------------------------------------------------------------------------------------------

async function todasAsContas(transaction) {
	return consultar(`SELECT ID_PLANO id_plano, CODIGO codigo, TRIM(COD_CONTABIL) cod, NOME nome, ANA_SIN ana_sin, NIVEL nivel,
		ID_CONTA_TITULAR titular FROM plano_contabil ORDER BY COD_CONTABIL`, {}, transaction);
}

const rotuloConta = (c) => `${c.cod} - ${texto(c.nome)}`;

/**
 * Atualizar titular das contas (desktop: popAtualizarcontatitular): para cada conta, o titular passa a ser a conta
 * superior pelo código (0 quando não há), o nível gravado a quantidade de grupos - 1 e a conta com subcontas fica
 * sintética. Devolve o que muda; com simular, não grava.
 */
async function atualizarTitular(req, { simular = false } = {}) {
	const executarCalculo = async (transaction) => {
		const contas = await todasAsContas(transaction);
		const porCod = new Map(contas.map((c) => [c.cod, c]));
		const comSubcontas = new Set();
		for (const c of contas) {
			const pai = codigoPai(c.cod);
			if (pai && porCod.has(pai)) comSubcontas.add(pai);
		}
		const mudancas = [];
		const semSuperior = [];
		for (const c of contas) {
			const pai = codigoPai(c.cod);
			const sup = pai ? porCod.get(pai) : null;
			if (pai && !sup) semSuperior.push({ cod_contabil: c.cod, nome: texto(c.nome), superior: pai });
			const depois = { titular: sup ? Number(sup.codigo) : 0, nivel: Math.max(nivelDe(c.cod) - 1, 0), ana_sin: comSubcontas.has(c.cod) ? 'S' : c.ana_sin };
			const antes = { titular: Number(c.titular) || 0, nivel: Number(c.nivel) || 0, ana_sin: c.ana_sin };
			if (antes.titular !== depois.titular || antes.nivel !== depois.nivel || antes.ana_sin !== depois.ana_sin) {
				const titularTexto = (codigo) => {
					const t = contas.find((x) => Number(x.codigo) === codigo);
					return codigo ? (t ? rotuloConta(t) : `reduzido ${codigo} (não existe)`) : 'Sem titular';
				};
				mudancas.push({
					id_plano: c.id_plano, codigo: Number(c.codigo), cod_contabil: c.cod, nome: texto(c.nome), antes, depois,
					log: {
						antes: { titular: titularTexto(antes.titular), nivel: String(antes.nivel), ana_sin: ANA_SIN[antes.ana_sin] || antes.ana_sin },
						depois: { titular: titularTexto(depois.titular), nivel: String(depois.nivel), ana_sin: ANA_SIN[depois.ana_sin] },
					},
				});
			}
		}
		if (!simular) {
			const data = hoje();
			for (const m of mudancas) {
				await executar('UPDATE plano_contabil SET ID_CONTA_TITULAR = :titular, NIVEL = :nivel, ANA_SIN = :ana_sin, DATA_ALTERACAO = :data WHERE ID_PLANO = :id',
					{ ...m.depois, data, id: m.id_plano }, transaction);
			}
		}
		return { total: contas.length, mudancas, semSuperior };
	};
	const r = simular ? await executarCalculo() : await principal.transaction(executarCalculo);
	return {
		simulacao: simular,
		total: r.total,
		alteradas: r.mudancas.length,
		exemplos: r.mudancas.slice(0, LIMITE_EXEMPLOS).map(({ cod_contabil, nome, log }) => ({ cod_contabil, nome, antes: log.antes, depois: log.depois })),
		sem_superior: r.semSuperior.length,
		exemplos_sem_superior: r.semSuperior.slice(0, LIMITE_EXEMPLOS),
		mudancas: r.mudancas,
	};
}

/** Conta do plano financeiro como fica no plano contábil (mesmo mapeamento do desktop). */
function contaDoFinanceiro(f) {
	const tipo = texto(f.TIPO_CONTA).toUpperCase();
	const relacional = texto(f.COD_RELACIONAL);
	return {
		codigo: Number(f.CODIGO),
		nome: texto(f.NOME).slice(0, TAMANHO_NOME),
		ana_sin: f.TIPO === 'T' ? 'S' : 'A',
		nivel: Number(f.SUPERIOR) || 0,
		cod: texto(f.COD_CONTABIL),
		tipo_conta: TIPOS_CONTA[tipo] ? tipo : 'A',
		ativa: f.ATIVO === 'N' ? 'N' : 'S',
		cod_relacional: (relacional || '0').slice(0, TAMANHO_RELACIONAL),
		titular: Number(f.ID_CONTA_TITULAR) || 0,
		deb_cre: f.RECEITA_DESPESA === 'R' ? 'C' : 'D',
	};
}
const CAMPOS_COPIADOS = ['nome', 'ana_sin', 'nivel', 'cod', 'tipo_conta', 'ativa', 'cod_relacional', 'titular', 'deb_cre'];
const ROTULOS_COPIA = { nome: 'Nome', ana_sin: 'Sintética/analítica', nivel: 'Nível gravado', cod: 'Código contábil', tipo_conta: 'Tipo de conta', ativa: 'Situação', cod_relacional: 'Código relacional', titular: 'Conta titular (reduzido)', deb_cre: 'Natureza' };
const textoCopia = (campo, v) => ({
	ana_sin: ANA_SIN[v], tipo_conta: TIPOS_CONTA[v], ativa: v === 'N' ? 'Inativa' : 'Ativa', deb_cre: NATUREZAS[v || 'N'],
}[campo] ?? (v === null || v === undefined ? '' : String(v)));

/**
 * O que copiar do plano financeiro para o plano contábil (desktop: AtualizarNoPlanoContabilIdentico, que faz REPLACE
 * de todas as contas). Aqui sem apagar nada: atualiza a conta contábil com o mesmo código reduzido, inclui a que
 * falta e liga a conta do plano financeiro sem conta contábil (ou com uma que não existe) à cópia. Conta contábil com o
 * mesmo código contábil e outro reduzido é conflito: fica como está e aparece na lista. codigos: só essas contas do
 * plano financeiro (vazio = todas).
 */
async function calcularCopia({ codigos = null, transaction } = {}) {
	const filtro = codigos && codigos.length ? 'WHERE CODIGO IN (:codigos)' : '';
	const financeiro = await consultar(`SELECT CODIGO, NOME, TIPO, SUPERIOR, COD_CONTABIL, TIPO_CONTA, ATIVO, COD_RELACIONAL, ID_CONTA_TITULAR,
		RECEITA_DESPESA, ID_CODIGO_CONTABIL FROM plano_financeiro ${filtro} ORDER BY COD_CONTABIL`, { codigos }, transaction);
	const contabil = await consultar(`SELECT ID_PLANO id_plano, CODIGO codigo, NOME nome, ANA_SIN ana_sin, NIVEL nivel, TRIM(COD_CONTABIL) cod,
		TIPO_CONTA tipo_conta, ATIVA ativa, COD_RELACIONAL cod_relacional, ID_CONTA_TITULAR titular, DEB_CRE deb_cre FROM plano_contabil`, {}, transaction);
	const porCodigo = new Map(contabil.map((c) => [Number(c.codigo), c]));
	const porCod = new Map(contabil.map((c) => [c.cod, c]));
	const plano = { incluir: [], atualizar: [], conflitos: [], ligar: [], financeiro: financeiro.length };
	const existira = new Set(porCodigo.keys());
	for (const f of financeiro) {
		const d = contaDoFinanceiro(f);
		if (!d.cod) {
			plano.conflitos.push({ codigo: d.codigo, cod_contabil: '', nome: d.nome, motivo: 'conta do plano financeiro sem código contábil' });
			continue;
		}
		const mesmoCod = porCod.get(d.cod);
		const atual = porCodigo.get(d.codigo);
		const ligado = Number(f.ID_CODIGO_CONTABIL) || 0;
		if (mesmoCod && Number(mesmoCod.codigo) !== d.codigo) {
			plano.conflitos.push({ codigo: d.codigo, cod_contabil: d.cod, nome: d.nome, motivo: `o código ${d.cod} já é da conta contábil de reduzido ${mesmoCod.codigo} (${texto(mesmoCod.nome)})` });
			// Sem cópia própria: fica ligada à conta contábil de mesmo código (como a geração do plano idêntico do desktop)
			if (!atual) {
				if (!ligado || !existira.has(ligado)) plano.ligar.push({ codigo: d.codigo, para: Number(mesmoCod.codigo), cod_contabil: d.cod, nome: d.nome, de: ligado || null });
				continue;
			}
		} else if (!atual) {
			plano.incluir.push(d);
			existira.add(d.codigo);
		} else {
			const antes = {
				nome: texto(atual.nome), ana_sin: atual.ana_sin, nivel: Number(atual.nivel) || 0, cod: atual.cod, tipo_conta: atual.tipo_conta,
				ativa: atual.ativa === 'N' ? 'N' : 'S', cod_relacional: texto(atual.cod_relacional) || '0', titular: Number(atual.titular) || 0, deb_cre: atual.deb_cre || '',
			};
			const campos = CAMPOS_COPIADOS.filter((c) => String(antes[c]) !== String(d[c]));
			if (campos.length) plano.atualizar.push({ id_plano: atual.id_plano, antes, depois: d, campos });
		}
		if (existira.has(d.codigo) && (!ligado || !existira.has(ligado)) && ligado !== d.codigo) {
			plano.ligar.push({ codigo: d.codigo, para: d.codigo, cod_contabil: d.cod, nome: d.nome, de: ligado || null });
		}
	}
	const noFinanceiro = new Set(financeiro.map((f) => Number(f.CODIGO)));
	plano.so_contabil = codigos && codigos.length ? 0 : contabil.filter((c) => !noFinanceiro.has(Number(c.codigo))).length;
	return plano;
}

/** Grava o que calcularCopia montou (dentro da transação recebida). */
async function aplicarCopia(plano, transaction) {
	const data = hoje();
	const valores = (d) => ({ ...d, data, cod_relacional: d.cod_relacional || '0', deb_cre: d.deb_cre || null });
	for (const a of plano.atualizar) {
		await executar(`UPDATE plano_contabil SET NOME = :nome, ANA_SIN = :ana_sin, NIVEL = :nivel, COD_CONTABIL = :cod, TIPO_CONTA = :tipo_conta,
			ATIVA = :ativa, COD_RELACIONAL = :cod_relacional, ID_CONTA_TITULAR = :titular, DEB_CRE = :deb_cre, DATA_ALTERACAO = :data
			WHERE ID_PLANO = :id_plano`, { ...valores(a.depois), id_plano: a.id_plano }, transaction);
	}
	for (const d of plano.incluir) {
		await executar(`INSERT INTO plano_contabil (CODIGO, NOME, ANA_SIN, NIVEL, COD_CONTABIL, TIPO_CONTA, ATIVA, COD_RELACIONAL, ID_CONTA_TITULAR, DEB_CRE, DATA_CADASTRO)
			VALUES (:codigo, :nome, :ana_sin, :nivel, :cod, :tipo_conta, :ativa, :cod_relacional, :titular, :deb_cre, :data)`, valores(d), transaction);
	}
	for (const l of plano.ligar) {
		await executar('UPDATE plano_financeiro SET ID_CODIGO_CONTABIL = :para WHERE CODIGO = :codigo', { codigo: l.codigo, para: l.para }, transaction);
	}
}

/** Linhas de log (auditoria.registrarLote) das contas incluídas e alteradas por uma cópia do plano financeiro. */
function logsDaCopia(plano, origem) {
	const log = (d) => Object.fromEntries(CAMPOS_COPIADOS.map((c) => [c, textoCopia(c, d[c])]));
	return [
		...plano.incluir.map((d) => ({ registroId: d.codigo, acao: 'I', depois: log(d), descricao: `${d.cod} - ${d.nome} (${origem})`, rotulos: ROTULOS_COPIA })),
		...plano.atualizar.map((a) => ({ registroId: a.depois.codigo, acao: 'A', antes: log(a.antes), depois: log(a.depois), descricao: `${a.depois.cod} - ${a.depois.nome} (${origem})`, rotulos: ROTULOS_COPIA })),
	];
}

const resumoDaCopia = (plano) => ({
	financeiro: plano.financeiro,
	incluidas: plano.incluir.length,
	alteradas: plano.atualizar.length,
	ligadas: plano.ligar.length,
	conflitos: plano.conflitos.length,
	so_contabil: plano.so_contabil,
	exemplos_incluidas: plano.incluir.slice(0, LIMITE_EXEMPLOS).map((d) => ({ cod_contabil: d.cod, nome: d.nome })),
	exemplos_alteradas: plano.atualizar.slice(0, LIMITE_EXEMPLOS).map((a) => ({ cod_contabil: a.depois.cod, nome: a.depois.nome, campos: a.campos.map((c) => ROTULOS_COPIA[c]) })),
	exemplos_conflitos: plano.conflitos.slice(0, LIMITE_EXEMPLOS),
});

/** Sincronizar com o plano financeiro (Mais ações): só com o plano idêntico ligado. */
async function sincronizar(req, { simular = false } = {}) {
	if (!(await planoIdentico())) {
		throw new ErroPlano('conflito', 'Sincronizar só vale com o plano contábil idêntico ao plano financeiro (Parâmetros do sistema > Contábil: plano contábil). Com o parâmetro em Não, o plano contábil é cadastrado à parte.');
	}
	if (simular) return { simulacao: true, plano: await calcularCopia() };
	const plano = await principal.transaction(async (transaction) => {
		const p = await calcularCopia({ transaction });
		await aplicarCopia(p, transaction);
		return p;
	});
	return { simulacao: false, plano };
}

/**
 * Depois de gravar contas no plano financeiro (controllers/financeiro/plano_financeiro.js): com o plano idêntico e o
 * módulo Contábil liberado, copia essas contas para o plano contábil, como o desktop. Devolve { plano, avisos } ou
 * null quando a cópia não se aplica.
 */
async function copiarDoFinanceiro(codigos, transaction) {
	const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
	if (!lista.length || !(await planoIdentico()) || !(await modulos.ativo('contabil'))) return null;
	// As contas superiores que ainda não estão no plano contábil vão junto: sem elas a conta copiada ficaria sem titular
	const superiores = await consultar(`SELECT DISTINCT s.CODIGO codigo FROM plano_financeiro f
		JOIN plano_financeiro s ON TRIM(s.COD_CONTABIL) <> '' AND TRIM(f.COD_CONTABIL) LIKE CONCAT(TRIM(s.COD_CONTABIL), '.%')
		LEFT JOIN plano_contabil c ON c.CODIGO = s.CODIGO
		WHERE f.CODIGO IN (:lista) AND c.CODIGO IS NULL`, { lista }, transaction);
	for (const s of superiores) if (!lista.includes(Number(s.codigo))) lista.push(Number(s.codigo));
	const plano = await calcularCopia({ codigos: lista, transaction });
	await aplicarCopia(plano, transaction);
	const avisos = plano.conflitos.map((c) => `A conta ${c.cod_contabil || c.codigo} - ${c.nome} não foi copiada para o plano contábil: ${c.motivo}.`);
	return { plano, avisos };
}

/**
 * Depois de excluir contas do plano financeiro: com o plano idêntico e o módulo Contábil liberado, exclui a cópia no
 * plano contábil (mesmo reduzido) que não está em uso. Devolve { excluidas, mantidas } ou null.
 */
async function excluirCopiaDoFinanceiro(codigos, transaction) {
	const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
	if (!lista.length || !(await planoIdentico()) || !(await modulos.ativo('contabil'))) return null;
	const copias = await consultar('SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod, NOME nome FROM plano_contabil WHERE CODIGO IN (:lista)', { lista }, transaction);
	const emUso = await codigosEmUso(copias.map((c) => c.codigo), { semPlanoFinanceiro: true }, transaction);
	const excluir_ = copias.filter((c) => !emUso.has(Number(c.codigo)));
	const mantidas = copias.filter((c) => emUso.has(Number(c.codigo))).map((c) => ({ ...c, usos: emUso.get(Number(c.codigo)) }));
	if (excluir_.length) await executar('DELETE FROM plano_contabil WHERE CODIGO IN (:codigos)', { codigos: excluir_.map((c) => c.codigo) }, transaction);
	return { excluidas: excluir_, mantidas };
}

/**
 * Gerar plano contábil idêntico ao plano financeiro (desktop: btnGerarPlanoContabil, permissão 174.01): apaga o plano
 * contábil e recria a partir do plano financeiro, ligando cada conta do financeiro à cópia. Diferente do desktop, numa
 * transação (o desktop fazia TRUNCATE: se a cópia falhasse, o plano ficava vazio) e barrado (409) quando alguma conta
 * contábil em uso (lançamentos, saldos, parâmetros...) não existe no plano financeiro, ou quando o plano financeiro
 * tem códigos repetidos ou vazios. Os relatórios de cada conta (REL_*) voltam ao padrão (sai em todos), como no desktop.
 */
async function gerarIdentico(req, { simular = false } = {}) {
	const calcular = async (transaction) => {
		const [{ contabil }] = await consultar('SELECT COUNT(*) contabil FROM plano_contabil', {}, transaction);
		const financeiro = await consultar('SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod, NOME nome FROM plano_financeiro', {}, transaction);
		const codigosFinanceiro = new Set(financeiro.map((f) => Number(f.codigo)));
		const vaoSumir = await consultar('SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod, NOME nome FROM plano_contabil', {}, transaction)
			.then((l) => l.filter((c) => !codigosFinanceiro.has(Number(c.codigo))));
		const emUso = await codigosEmUso(vaoSumir.map((c) => c.codigo), { semPlanoFinanceiro: true }, transaction);
		const perdidas = vaoSumir.filter((c) => emUso.has(Number(c.codigo)))
			.map((c) => ({ reduzido: Number(c.codigo), cod_contabil: c.cod, nome: texto(c.nome), usos: emUso.get(Number(c.codigo)) }));
		const contagem = new Map();
		for (const f of financeiro) contagem.set(f.cod, (contagem.get(f.cod) || 0) + 1);
		const repetidos = [...contagem].filter(([cod, n]) => n > 1 || !cod).map(([cod, n]) => ({ cod_contabil: cod || '(vazio)', contas: n }));
		return { contabil: Number(contabil) || 0, financeiro: financeiro.length, apagadas_sem_uso: vaoSumir.length - perdidas.length, perdidas, repetidos };
	};
	if (simular) {
		const c = await calcular();
		return { simulacao: true, ...c, pode_gerar: !c.perdidas.length && !c.repetidos.length };
	}
	return principal.transaction(async (transaction) => {
		const c = await calcular(transaction);
		if (c.perdidas.length || c.repetidos.length) {
			const motivos = [];
			if (c.perdidas.length) motivos.push(`${c.perdidas.length} conta(s) contábil(eis) em uso não existem no plano financeiro e sumiriam (ex.: ${c.perdidas.slice(0, 5).map((p) => `${p.cod_contabil} - ${p.nome}: ${p.usos.join(', ')}`).join('; ')})`);
			if (c.repetidos.length) motivos.push(`o plano financeiro tem código contábil repetido ou vazio (${c.repetidos.slice(0, 5).map((r) => `${r.cod_contabil}: ${r.contas} contas`).join('; ')})`);
			throw new ErroPlano('conflito', `O plano contábil não foi gerado: ${motivos.join('; ')}. Nada foi alterado.`, { perdidas: c.perdidas.slice(0, LIMITE_EXEMPLOS), repetidos: c.repetidos });
		}
		await executar('DELETE FROM plano_contabil', {}, transaction);
		await executar(`INSERT INTO plano_contabil (CODIGO, NOME, ANA_SIN, NIVEL, COD_CONTABIL, TIPO_CONTA, ATIVA, COD_RELACIONAL, ID_CONTA_TITULAR, DEB_CRE, DATA_CADASTRO)
			SELECT P.CODIGO, LEFT(TRIM(P.NOME), ${TAMANHO_NOME}), IF(P.TIPO = 'T', 'S', 'A'), P.SUPERIOR, TRIM(P.COD_CONTABIL),
				IF(P.TIPO_CONTA IN ('A', 'P', 'R', 'L', 'C'), P.TIPO_CONTA, 'A'), IF(P.ATIVO = 'N', 'N', 'S'),
				LEFT(COALESCE(NULLIF(TRIM(P.COD_RELACIONAL), ''), '0'), ${TAMANHO_RELACIONAL}), P.ID_CONTA_TITULAR, IF(P.RECEITA_DESPESA = 'R', 'C', 'D'), :hoje
			FROM plano_financeiro P ORDER BY P.COD_CONTABIL`, { hoje: hoje() }, transaction);
		await executar('UPDATE plano_financeiro SET ID_CODIGO_CONTABIL = CODIGO', {}, transaction);
		return { simulacao: false, ...c };
	});
}

/** Código ajustado ao padrão: cada grupo com zeros à esquerda até o tamanho do nível (desktop: AjustarMascaraParaPadraoSistema). */
function ajustarCodigo(cod) {
	const g = grupos(cod);
	const avisos = [];
	if (g.length > MASCARA.length) avisos.push(`mais de ${MASCARA.length} níveis`);
	if (g.some((p) => !/^\d+$/.test(p))) avisos.push('tem letras ou outros caracteres');
	const novo = g.map((p, i) => {
		const tam = MASCARA[i];
		if (!tam || !/^\d+$/.test(p)) return p;
		if (p.length > tam) avisos.push(`o ${i + 1}º grupo tem mais de ${tam} dígito(s)`);
		return p.padStart(tam, '0');
	}).join('.');
	return { novo, avisos };
}

/**
 * Ajustar a estrutura do código ao padrão 00.00.000.000.0000.0000 (desktop: btnEstrutura). Completa cada grupo com
 * zeros à esquerda; grupo maior que o padrão fica como está e aparece nos avisos. Se dois códigos ficarem iguais,
 * nada é gravado (409). Com o plano idêntico, a próxima cópia do plano financeiro volta os códigos do financeiro.
 */
async function ajustarEstrutura(req, { simular = false } = {}) {
	const calcular = async (transaction) => {
		const contas = await todasAsContas(transaction);
		const mudancas = [];
		const foraDoPadrao = [];
		const finais = new Map();
		for (const c of contas) {
			const { novo, avisos } = ajustarCodigo(c.cod);
			if (avisos.length) foraDoPadrao.push({ cod_contabil: c.cod, nome: texto(c.nome), avisos });
			if (novo !== c.cod) mudancas.push({ id_plano: c.id_plano, codigo: Number(c.codigo), de: c.cod, para: novo, nome: texto(c.nome) });
			finais.set(novo, [...(finais.get(novo) || []), c.cod]);
		}
		const conflitos = [...finais].filter(([, origem]) => origem.length > 1).map(([cod, origem]) => ({ cod_contabil: cod, contas: origem }));
		return { total: contas.length, mudancas, foraDoPadrao, conflitos };
	};
	const resposta = async (c, simulacao) => ({
		simulacao,
		total: c.total,
		alteradas: c.mudancas.length,
		exemplos: c.mudancas.slice(0, LIMITE_EXEMPLOS).map(({ de, para, nome }) => ({ de, para, nome })),
		fora_do_padrao: c.foraDoPadrao.length,
		exemplos_fora_do_padrao: c.foraDoPadrao.slice(0, LIMITE_EXEMPLOS),
		conflitos: c.conflitos.slice(0, LIMITE_EXEMPLOS),
		plano_identico: await planoIdentico(),
		mudancas: c.mudancas,
	});
	if (simular) return resposta(await calcular(), true);
	const c = await principal.transaction(async (transaction) => {
		const calc = await calcular(transaction);
		if (calc.conflitos.length) {
			throw new ErroPlano('conflito', `A estrutura não foi ajustada: ${calc.conflitos.length} código(s) ficariam repetidos (ex.: ${calc.conflitos.slice(0, 5).map((x) => `${x.contas.join(' e ')} → ${x.cod_contabil}`).join('; ')}). Corrija essas contas antes. Nada foi alterado.`, { conflitos: calc.conflitos.slice(0, LIMITE_EXEMPLOS) });
		}
		// Duas passagens: um código provisório (único) e depois o definitivo, para a troca não esbarrar na chave única
		for (const m of calc.mudancas) {
			await executar("UPDATE plano_contabil SET COD_CONTABIL = CONCAT('~', ID_PLANO) WHERE ID_PLANO = :id", { id: m.id_plano }, transaction);
		}
		const data = hoje();
		for (const m of calc.mudancas) {
			await executar('UPDATE plano_contabil SET COD_CONTABIL = :para, NIVEL = :nivel, DATA_ALTERACAO = :data WHERE ID_PLANO = :id',
				{ para: m.para, nivel: Math.max(nivelDe(m.para) - 1, 0), data, id: m.id_plano }, transaction);
		}
		return calc;
	});
	return resposta(c, false);
}

module.exports = {
	MASCARA, MASCARA_TEXTO, MSG_IDENTICO, ErroPlano, codigoReal, codigoPai, normalizarCodigo, problemasDoCodigo, ajustarCodigo,
	contaDoFinanceiro, planoIdentico, listar, ler, resumo, opcoes, lerOuFalhar, incluir, alterar, excluir, descrever, codigosEmUso,
	atualizarTitular, sincronizar, calcularCopia, aplicarCopia, logsDaCopia, resumoDaCopia, copiarDoFinanceiro, excluirCopiaDoFinanceiro,
	gerarIdentico, ajustarEstrutura, condicaoTexto, ordenacao,
};
