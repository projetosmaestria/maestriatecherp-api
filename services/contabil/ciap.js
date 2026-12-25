const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/contabil/ciap_filtros');
const blocoG = require('../sped_fiscal/blocoG');
const trava = require('./fechamento_fiscal/trava');

/*
 * Contábil e Escrita > SPED > CIAP: controle do crédito do ICMS do ativo imobilizado, sem HTTP (docs/sped_fiscal/ciap.md).
 * Substitui CONTABIL/u_consultaCiap.pas do SAX desktop, nas mesmas tabelas (sped_efd.prod_ciap e mvto_ciap):
 *   - sincronizar: itens de Patrimônio (cad_prod.TIPO 6) com ICMS ou DIFAL das notas de ENTRADA do espelho fiscal; o bem
 *     entra sem crédito até alguém ativar;
 *   - parcelas: uma por mês a partir do mês da entrada (IM no primeiro, SI nos demais e BA no fim), valor sem arredondar
 *     para cima e a diferença de centavos na última; gerar de novo não mexe em parcela já usada em SPED;
 *   - baixa por venda, perda ou outra saída: tira as parcelas seguintes ainda não usadas;
 *   - índice de participação do mês calculado do espelho (services/sped_fiscal/blocoG.js), guardado nas parcelas.
 * Parcela usada = marcada pelo desktop (ID_SPED) ou por SPED Fiscal do SAX Web transmitido (ID_GERACAO).
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const SPED = bancoEmpresa.banco('sped_efd');
const { SQL, SITUACOES, dataSql } = filtros;
const { LIGACAO, USADA, BAIXAS, TIPOS_MOV } = blocoG;
const PATRIMONIO = 6; // cad_prod.TIPO
const MAX_PARCELAS = 48;
const MAX_BENS = 2000; // por ação
const TIPOS_BAIXA = ['AT', 'PE', 'OT'];
const TIPOS_PARCELA = ['IM', 'SI', 'IA', 'MC'];
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você.';

/** tipo: 'invalido' (422) | 'nao_encontrado' (404) | 'repetido' | 'em_uso' (409). */
class ErroCiap extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}
const invalido = (problemas) => new ErroCiap('invalido', problemas.join(' '), { erros: problemas });

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const atualizar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.UPDATE, transaction });
const codigoReal = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const n = (v) => Number(v) || 0;
const centavos = (v) => Math.round(n(v) * 100);
const r2 = (v) => centavos(v) / 100;
const texto = (v) => String(v ?? '').trim();
const listaDe = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
const mesDe = (iso) => String(iso).slice(0, 7);
const dataBr = (iso) => String(iso || '').split('-').reverse().join('/');

function lerData(v) {
	const t = texto(v);
	const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || (t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) || []).slice().reverse();
	const [a, mes, d] = t.includes('/') ? [m[0], m[1], m[2]] : [m[1], m[2], m[3]];
	if (!a || !mes || !d) return null;
	const data = new Date(Date.UTC(+a, +mes - 1, +d));
	return +a >= 1996 && data.getUTCMonth() === +mes - 1 && data.getUTCDate() === +d ? `${a}-${mes}-${d}` : null;
}
/** Mês (AAAA-MM) `meses` depois. */
function somarMeses(mes, meses) {
	const [a, m] = mes.split('-').map(Number);
	const total = a * 12 + (m - 1) + meses;
	return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}
const fimDoMes = (mes) => `${mes}-${String(new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate()).padStart(2, '0')}`;

/* ------------------------------------------------------------------ mês fiscal fechado */

/** Parcelas e baixas dos bens com crédito que caem em mês fiscal fechado: é o que já foi para a escrita desses meses. */
async function movimentosFechados(ids, transaction) {
	try {
		return await consultar(`SELECT b.FILIAL filial, DATE_FORMAT(m.DT_MOV, '%Y-%m') mes, CONCAT_WS('|', b.FILIAL, b.ID, DATE_FORMAT(m.DT_MOV, '%Y-%m-%d'), m.TIPO_MOV, m.NUM_PARC, m.VALOR_PARC_ICMS, m.VALOR_DIFAL) retrato
			FROM ${SPED}.prod_ciap b JOIN ${SPED}.mvto_ciap m ON ${LIGACAO}
			JOIN ${trava.TABELA()} f ON f.FILIAL = b.FILIAL AND f.SITUACAO = 'FECHADO' AND m.DT_MOV BETWEEN f.COMPETENCIA AND LAST_DAY(f.COMPETENCIA)
			WHERE b.ID IN (:ids) AND b.CREDITAR_ICMS = 'S'`, { ids }, transaction);
	} catch (e) {
		if (trava.semTabela(e)) return [];
		throw e;
	}
}

/** Chame antes de gravar; a função devolvida, chamada depois, desfaz tudo (409) se algum movimento de mês fechado mudou. */
async function vigiarFechados(ids, transaction) {
	if (!ids.length) return async () => {};
	const antes = await movimentosFechados(ids, transaction);
	return async () => {
		const depois = await movimentosFechados(ids, transaction);
		const [a, d] = [antes, depois].map((l) => new Set(l.map((x) => x.retrato)));
		const mudou = [...antes.filter((x) => !d.has(x.retrato)), ...depois.filter((x) => !a.has(x.retrato))];
		if (mudou.length) await trava.exigirAberto(mudou.map((x) => ({ filial: x.filial, mes: x.mes })), 'mudar as parcelas do CIAP', (m) => new ErroCiap('em_uso', m), transaction);
	};
}

/* ------------------------------------------------------------------ parcelas (cálculo) */

/** Divide em `quantidade` partes sem passar do valor médio; o resto (centavos) vai na última. */
function dividir(totalCentavos, quantidade) {
	const base = Math.floor(totalCentavos / quantidade);
	return Array.from({ length: quantidade }, (_, i) => (i === quantidade - 1 ? totalCentavos - base * (quantidade - 1) : base));
}

/**
 * Parcelas a gravar. bem = { valor_icms, valor_difal, total_parcelas, data_entrada }; usadas = [{ numero, valor_icms,
 * valor_difal }] (não mudam). A última ainda não usada absorve a diferença entre o total do bem e o que já foi usado.
 */
function calcularParcelas(bem, usadas = []) {
	const total = n(bem.total_parcelas);
	const numeros = new Set(usadas.map((u) => n(u.numero)));
	const livres = Array.from({ length: total }, (_, i) => i + 1).filter((i) => !numeros.has(i));
	if (!livres.length) return [];
	const valores = (campo) => {
		const cheio = dividir(centavos(bem[campo]), total);
		const resto = centavos(bem[campo]) - usadas.reduce((s, u) => s + centavos(u[campo]), 0);
		const base = cheio[0];
		const partes = livres.map((_, i) => (i === livres.length - 1 ? resto - base * (livres.length - 1) : base));
		// usadas com valor maior que o calculado (ex.: editadas): divide o que sobrou
		return partes[partes.length - 1] < 0 ? dividir(Math.max(0, resto), livres.length) : partes;
	};
	const icms = valores('valor_icms');
	const difal = valores('valor_difal');
	const inicio = mesDe(bem.data_entrada);
	return livres.map((numero, i) => ({
		numero, tipo: numero === 1 ? 'IM' : 'SI', data: numero === 1 ? bem.data_entrada : `${somarMeses(inicio, numero - 1)}-01`,
		valor_icms: icms[i] / 100, valor_difal: difal[i] / 100,
	}));
}

/* ------------------------------------------------------------------ leitura */

const FROM = () => `${SPED}.prod_ciap b
	LEFT JOIN ${PRI}.empresas e ON e.FILIAL = b.FILIAL
	LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = b.ID_PRODUTO
	LEFT JOIN ${PUB}.cad_forn f ON f.CODIGO = b.ID_FORNECEDOR
	LEFT JOIN ${PRI}.plano_financeiro pf ON pf.CODIGO = b.ID_PLANOFINANCEIRO
	LEFT JOIN ${PRI}.centro_custo cc ON cc.CODIGO = b.ID_CENTROCUSTO
	LEFT JOIN ${PRI}.series s ON s.CODIGO = b.ID_SERIE AND s.FILIAL = b.FILIAL`;
const SELECT_BASE = () => `b.ID id, b.FILIAL filial, ${SQL.EMPRESA} empresa, b.ID_PRODUTO produto, ${SQL.PRODUTO} produto_nome, ${SQL.COD_BEM} codigo_bem,
	b.ID_NOTA nota, b.NUMERO_NF numero_nf, b.CHAVE_NFE chave, b.ID_SERIE serie, TRIM(s.SERIE) serie_nome, b.ID_FORNECEDOR fornecedor, ${SQL.FORNECEDOR} fornecedor_nome,
	${dataSql('b.DATA_EMISSAO')} data_emissao, ${dataSql(SQL.ENTRADA)} data_entrada, ${dataSql('b.DATA_CADASTRO')} data_cadastro, b.ITEM item, b.QUANTIDADE quantidade, b.UNIDADE unidade,
	b.VALOR_ICMS_TOTAL valor_icms, b.VALOR_DIFAL valor_difal, b.TOTAL_PARCELAS total_parcelas, b.CREDITAR_ICMS creditar,
	b.ID_PLANOFINANCEIRO plano, TRIM(pf.NOME) plano_nome, pf.TIPO_CONTA plano_tipo, pf.ID_CODIGO_CONTABIL plano_conta, b.ID_CENTROCUSTO centro, TRIM(cc.NOME) centro_nome,
	p.CODIGO produto_existe, pf.CODIGO plano_existe, cc.CODIGO centro_existe,
	${SQL.GERADAS()} geradas, ${SQL.USADAS()} usadas, ${SQL.APROPRIADO()} apropriado, ${SQL.SALDO()} saldo, ${SQL.SITUACAO()} situacao`;

const ORDENACOES = {
	bem: SQL.PRODUTO, empresa: 'b.FILIAL', nota: 'b.NUMERO_NF', data_entrada: SQL.ENTRADA, data_emissao: 'b.DATA_EMISSAO', valor_total: SQL.TOTAL, usadas: '`usadas`',
	saldo: '`saldo`', situacao: '`situacao`', creditar: 'b.CREDITAR_ICMS', valor_icms: 'b.VALOR_ICMS_TOTAL', valor_difal: 'b.VALOR_DIFAL',
	codigo_bem: SQL.COD_BEM, fornecedor: SQL.FORNECEDOR, quantidade: 'b.QUANTIDADE', plano: 'pf.NOME', centro: 'cc.NOME', codigo: 'b.ID',
};

function formatar(l) {
	const total = r2(n(l.valor_icms) + n(l.valor_difal));
	const id = n(l.id);
	return {
		codigo: helper.verificarCodificarPk(id), numero: id, filial: n(l.filial), empresa: l.empresa ? `${l.filial} - ${l.empresa}` : String(l.filial || ''),
		produto: n(l.produto), produto_nome: l.produto_existe ? texto(l.produto_nome) || `Produto ${l.produto}` : `Produto ${l.produto} (não encontrado)`, codigo_bem: texto(l.codigo_bem),
		nota: n(l.nota), numero_nf: n(l.numero_nf), chave: texto(l.chave), serie: n(l.serie), serie_nome: texto(l.serie_nome), fornecedor: n(l.fornecedor), fornecedor_nome: texto(l.fornecedor_nome),
		data_emissao: l.data_emissao || null, data_entrada: l.data_entrada || null, data_cadastro: l.data_cadastro || null, item: n(l.item), quantidade: n(l.quantidade), unidade: texto(l.unidade),
		valor_icms: r2(l.valor_icms), valor_difal: r2(l.valor_difal), valor_total: total, total_parcelas: n(l.total_parcelas), creditar: l.creditar === 'S' ? 'S' : 'N',
		plano: l.plano_existe ? n(l.plano) : 0, plano_nome: texto(l.plano_nome), plano_com_conta: n(l.plano_conta) > 0, centro: l.centro_existe ? n(l.centro) : 0, centro_nome: texto(l.centro_nome),
		geradas: n(l.geradas), usadas: n(l.usadas), apropriado: r2(l.apropriado), saldo: r2(l.saldo), situacao: l.situacao, situacao_nome: SITUACOES[l.situacao] || '',
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

async function lerSimples(id, transaction) {
	const [l] = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM()} WHERE b.ID = :id`, { id }, transaction);
	return l ? formatar(l) : null;
}

/** Bem de uma empresa liberada; 404 se não existir ou a empresa não for liberada. */
async function lerOuFalhar(req, id, transaction) {
	const bem = id > 0 ? await lerSimples(id, transaction) : null;
	if (!bem || !await filiais.liberada(req, bem.filial)) throw new ErroCiap('nao_encontrado', id ? `Bem do CIAP ${id} não encontrado.` : 'Bem do CIAP não encontrado.');
	return bem;
}

async function movimentos(id, transaction) {
	const linhas = await consultar(`SELECT m.ID id, ${dataSql('m.DT_MOV')} data, m.TIPO_MOV tipo, m.NUM_PARC numero, m.VALOR_PARC_ICMS valor_icms, m.VALOR_DIFAL valor_difal,
		m.TOTAL_SAIDAS_TRIBUTADAS tributadas, m.TOTAL_SAIDAS_EXPORTACAO exportacao, m.TOTAL_SAIDAS total_saidas, m.INDICE_CIAP indice, m.TIPO_GERACAO geracao,
		m.ID_SPED id_sped, m.ID_GERACAO id_geracao, m.ID_NOTA nota, m.NUMERO_NF numero_nf
		FROM ${SPED}.mvto_ciap m JOIN ${SPED}.prod_ciap b ON ${LIGACAO} WHERE b.ID = :id ORDER BY m.DT_MOV, m.NUM_PARC, m.ID`, { id }, transaction);
	return linhas.map((m) => {
		const valor = r2(n(m.valor_icms) + n(m.valor_difal));
		return {
			id: n(m.id), data: m.data, competencia: m.data ? mesDe(m.data) : '', tipo: texto(m.tipo), tipo_nome: TIPOS_MOV[texto(m.tipo)] || texto(m.tipo), baixa: BAIXAS.has(texto(m.tipo)),
			numero: n(m.numero), valor_icms: r2(m.valor_icms), valor_difal: r2(m.valor_difal), valor,
			tributadas: m.tributadas === null ? null : r2(m.tributadas), exportacao: m.exportacao === null ? null : r2(m.exportacao), total_saidas: m.total_saidas === null ? null : r2(m.total_saidas),
			indice: m.indice === null ? null : n(m.indice), apropriado: m.indice === null ? null : r2(valor * n(m.indice)),
			manual: m.geracao === 'M', usada: n(m.id_sped) > 0 || m.id_geracao !== null, origem_uso: m.id_geracao !== null ? `SPED Fiscal ${m.id_geracao}` : n(m.id_sped) > 0 ? `SPED do desktop ${m.id_sped}` : '',
			nota: n(m.nota), numero_nf: n(m.numero_nf),
		};
	});
}

/** O que falta para o bem entrar no SPED com crédito. */
function pendencias(bem) {
	const lista = [];
	if (bem.valor_total <= 0) lista.push('informe o valor do ICMS ou do diferencial de alíquota');
	if (!bem.data_entrada) lista.push('informe a data de entrada');
	if (!bem.data_emissao) lista.push('informe a data de emissão da nota');
	if (!bem.fornecedor) lista.push('informe o fornecedor');
	if (!bem.centro) lista.push('informe o centro de custo');
	if (!bem.plano) lista.push('informe o plano financeiro');
	else if (!bem.plano_com_conta) lista.push(`ligue o plano financeiro ${bem.plano} - ${bem.plano_nome} a uma conta do plano contábil`);
	return lista;
}

async function ler(req, id) {
	const bem = await lerOuFalhar(req, codigoReal(id));
	const lista = await movimentos(bem.numero);
	const baixa = lista.find((m) => TIPOS_BAIXA.includes(m.tipo)) || null;
	const parcelas = lista.filter((m) => !m.baixa);
	const avisos = pendencias(bem).map((p) => `Para o SPED Fiscal, ${p}.`);
	const soma = r2(parcelas.reduce((s, p) => s + p.valor, 0));
	if (parcelas.length && !baixa && soma !== bem.valor_total) avisos.push('A soma das parcelas é diferente do ICMS a creditar: gere as parcelas de novo ou confira os valores.');
	return { ...bem, parcelas: lista, baixa, soma_parcelas: soma, avisos };
}

/** Busca rápida: produto, código do bem, nota, chave ou fornecedor. */
function condicaoTexto(valor) {
	const t = texto(valor).replace(/\s+/g, ' ');
	if (!t) return null;
	const repl = { busca: `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%` };
	const partes = [`${SQL.PRODUTO} LIKE :busca`, `${SQL.FORNECEDOR} LIKE :busca`, `${SQL.COD_BEM} LIKE :busca`];
	if (/^\d+$/.test(t)) {
		partes.push('b.CHAVE_NFE LIKE :busca');
		if (t.length <= 9) { partes.push('b.NUMERO_NF = :numero', 'b.ID_PRODUTO = :numero'); repl.numero = Number(t); }
	}
	return { sql: partes.join(' OR '), repl };
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'b.ID DESC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && Object.prototype.hasOwnProperty.call(ORDENACOES, pedida.campo)) return `${ORDENACOES[pedida.campo]} ${direcao}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return `${SQL.ENTRADA} DESC, ${desempate}`;
}

/** Listagem no padrão das telas; `totais` soma os bens do filtro. */
async function listar(req, q, { permitido }) {
	const where = [`1 = 1${await filiais.condicao(req, 'b.FILIAL')}`];
	let repl = {};
	if (n(q.filial || q.empresa) > 0) { where.push('b.FILIAL = :filial'); repl.filial = n(q.filial || q.empresa); }
	const situacoes = listaDe(q.situacao).map((x) => x.toUpperCase()).filter((x) => SITUACOES[x]);
	if (situacoes.length) { where.push(`${SQL.SITUACAO()} IN (:situacoes)`); repl.situacoes = situacoes; }
	const inicio = lerData(q.data_inicial);
	const fim = lerData(q.data_final);
	if (inicio) { where.push(`${SQL.ENTRADA} >= :inicio`); repl.inicio = inicio; }
	if (fim) { where.push(`${SQL.ENTRADA} <= :fim`); repl.fim = fim; }
	if (q.codigos) {
		const codigos = listaDe(q.codigos).map(codigoReal).filter((c) => c > 0);
		where.push('b.ID IN (:codigos)');
		repl.codigos = codigos.length ? codigos : [0];
	}
	const busca = condicaoTexto(q.texto);
	if (busca) { where.push(`(${busca.sql})`); repl = { ...repl, ...busca.repl }; }
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw invalido([erro.message]);
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [t] = await consultar(`SELECT COUNT(*) total, COALESCE(SUM(${SQL.TOTAL}), 0) valor, COALESCE(SUM(${SQL.APROPRIADO()}), 0) apropriado, COALESCE(SUM(${SQL.SALDO()}), 0) saldo FROM ${FROM()} WHERE ${condicao}`, repl);
	const total = n(t && t.total);
	if (String(q.somente_total) === '1') return { total };
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE()}${colunasGrid.selectExtra(catalogo, extras)} FROM ${FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);
	return { total, totais: { valor: r2(t.valor), apropriado: r2(t.apropriado), saldo: r2(t.saldo) }, data: linhas.map(formatar) };
}

/* ------------------------------------------------------------------ cadastro */

function chaveValida(chave) {
	if (!/^\d{44}$/.test(chave)) return false;
	let soma = 0;
	let peso = 2;
	for (let i = 42; i >= 0; i--) { soma += Number(chave[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	const resto = soma % 11;
	return (resto < 2 ? 0 : 11 - resto) === Number(chave[43]);
}

/** Lê e confere o que veio da tela. `atual` = bem na alteração (campos ausentes mantêm o valor). */
async function validar(req, corpo, atual = null) {
	const c = corpo || {};
	const v = (campo) => (c[campo] !== undefined ? c[campo] : atual ? atual[campo] : undefined);
	const problemas = [];
	const d = {
		filial: n(v('filial')), produto: n(v('produto')), nota: n(v('nota')), numero_nf: n(v('numero_nf')), chave: texto(v('chave')).replace(/\D/g, ''), serie: n(v('serie')), fornecedor: n(v('fornecedor')),
		data_emissao: lerData(v('data_emissao')), data_entrada: lerData(v('data_entrada')), item: n(v('item')), quantidade: n(v('quantidade')), unidade: texto(v('unidade')).slice(0, 10),
		valor_icms: r2(v('valor_icms')), valor_difal: r2(v('valor_difal')), total_parcelas: v('total_parcelas') === undefined || v('total_parcelas') === '' ? MAX_PARCELAS : Number(v('total_parcelas')),
		creditar: texto(v('creditar')).toUpperCase() === 'S' ? 'S' : 'N', plano: n(v('plano')), centro: n(v('centro')),
	};
	if (!(d.filial > 0)) problemas.push('Informe a empresa.');
	else if (!await filiais.liberada(req, d.filial)) throw new ErroCiap('nao_encontrado', NAO_LIBERADA);
	if (!(d.produto > 0)) problemas.push('Informe o produto.');
	if (!(d.numero_nf > 0)) problemas.push('Informe o número da nota de compra.');
	if (d.chave && !chaveValida(d.chave)) problemas.push('A chave de acesso é inválida (são 44 números com o dígito verificador).');
	if (!(d.fornecedor > 0)) problemas.push('Informe o fornecedor.');
	if (!d.data_emissao) problemas.push('Informe a data de emissão da nota.');
	if (!d.data_entrada) problemas.push('Informe a data de entrada do bem.');
	if (d.data_emissao && d.data_entrada && d.data_entrada < d.data_emissao) problemas.push('A data de entrada é anterior à emissão da nota.');
	if (!(d.item > 0)) problemas.push('Informe o número do item na nota.');
	if (!(d.quantidade > 0)) problemas.push('Informe a quantidade.');
	if (!d.unidade) problemas.push('Informe a unidade.');
	if (d.valor_icms < 0 || d.valor_difal < 0) problemas.push('Os valores não podem ser negativos.');
	else if (!(d.valor_icms + d.valor_difal > 0)) problemas.push('Informe o valor do ICMS ou do diferencial de alíquota.');
	if (d.valor_icms > 99999999.99 || d.valor_difal > 99999999.99) problemas.push('O valor do ICMS passa do limite aceito (99.999.999,99).');
	if (!Number.isInteger(d.total_parcelas) || d.total_parcelas < 1 || d.total_parcelas > MAX_PARCELAS) problemas.push(`O número de parcelas vai de 1 a ${MAX_PARCELAS}.`);
	if (!(d.plano > 0)) problemas.push('Informe o plano financeiro.');
	if (!(d.centro > 0)) problemas.push('Informe o centro de custo.');
	const existe = async (sql, repl) => (await consultar(sql, repl))[0];
	if (d.filial > 0 && !await existe(`SELECT FILIAL FROM ${PRI}.empresas WHERE FILIAL = :c`, { c: d.filial })) problemas.push('A empresa não existe.');
	if (d.produto > 0 && !await existe(`SELECT CODIGO FROM ${PUB}.cad_prod WHERE CODIGO = :c`, { c: d.produto })) problemas.push(`O produto ${d.produto} não existe.`);
	if (d.fornecedor > 0 && !await existe(`SELECT CODIGO FROM ${PUB}.cad_forn WHERE CODIGO = :c`, { c: d.fornecedor })) problemas.push(`O fornecedor ${d.fornecedor} não existe.`);
	if (d.centro > 0 && !await existe(`SELECT CODIGO FROM ${PRI}.centro_custo WHERE CODIGO = :c`, { c: d.centro })) problemas.push(`O centro de custo ${d.centro} não existe.`);
	if (d.plano > 0) {
		const p = await existe(`SELECT CODIGO, TIPO_CONTA, ID_CODIGO_CONTABIL FROM ${PRI}.plano_financeiro WHERE CODIGO = :c`, { c: d.plano });
		if (!p) problemas.push(`O plano financeiro ${d.plano} não existe.`);
		else if (p.TIPO_CONTA !== 'A') problemas.push('O plano financeiro do bem precisa ser uma conta do ativo.');
		else if (d.creditar === 'S' && !(n(p.ID_CODIGO_CONTABIL) > 0)) problemas.push('O plano financeiro não está ligado a uma conta do plano contábil, exigida no SPED Fiscal para creditar.');
	}
	if (d.nota > 0) {
		const nf = await existe(`SELECT CODIGO, NUMERO_NF, CHAVE_NFE, SERIE FROM ${PRI}.cad_nf WHERE CODIGO = :c AND FILIAL = :f`, { c: d.nota, f: d.filial });
		if (!nf || n(nf.NUMERO_NF) !== d.numero_nf) d.nota = 0; // a nota foi trocada à mão: vale o que foi digitado
	}
	if (problemas.length) throw invalido(problemas);
	const [outro] = await consultar(`SELECT b.ID id FROM ${SPED}.prod_ciap b WHERE b.FILIAL = :filial AND b.ID_PRODUTO = :produto AND b.NUMERO_NF = :numero_nf AND b.ITEM = :item
		AND (b.CHAVE_NFE = :chave OR b.ID_FORNECEDOR = :fornecedor) AND b.ID <> :id LIMIT 1`, { ...d, id: atual ? atual.numero : 0 });
	if (outro) throw new ErroCiap('repetido', `O item ${d.item} da nota ${d.numero_nf} já está no CIAP (bem ${outro.id}).`, { existente: helper.verificarCodificarPk(n(outro.id)) });
	return d;
}

const COLUNAS_GRAVAR = {
	FILIAL: 'filial', ID_PRODUTO: 'produto', ID_NOTA: 'nota', NUMERO_NF: 'numero_nf', CHAVE_NFE: 'chave', ID_SERIE: 'serie', ID_FORNECEDOR: 'fornecedor', DATA_EMISSAO: 'data_emissao', DATA_ENTRADA: 'data_entrada',
	ITEM: 'item', QUANTIDADE: 'quantidade', UNIDADE: 'unidade', VALOR_ICMS_TOTAL: 'valor_icms', VALOR_DIFAL: 'valor_difal', TOTAL_PARCELAS: 'total_parcelas', CREDITAR_ICMS: 'creditar', ID_PLANOFINANCEIRO: 'plano', ID_CENTROCUSTO: 'centro',
};

/** Grava o bem e o código individual dele (P + produto; o segundo bem do mesmo produto na empresa leva também o código). */
async function inserir(d, transaction) {
	const colunas = Object.keys(COLUNAS_GRAVAR);
	const [id] = await principal.query(`INSERT INTO ${SPED}.prod_ciap (${colunas.join(', ')}, DATA_CADASTRO) VALUES (${colunas.map((c) => `:${COLUNAS_GRAVAR[c]}`).join(', ')}, CURDATE())`,
		{ replacements: { ...d, plano: d.plano || null, centro: d.centro || null }, type: QueryTypes.INSERT, transaction });
	await definirCodigo(id, d, transaction);
	return n(id);
}
async function definirCodigo(id, d, transaction) {
	const [outros] = await consultar(`SELECT COUNT(*) n FROM ${SPED}.prod_ciap WHERE FILIAL = :filial AND ID_PRODUTO = :produto AND ID <> :id`, { filial: d.filial, produto: d.produto, id }, transaction);
	await atualizar(`UPDATE ${SPED}.prod_ciap SET COD_BEM = :bem WHERE ID = :id`, { id, bem: n(outros && outros.n) ? `P${d.produto}-${id}` : `P${d.produto}` }, transaction);
}

async function incluir(req, corpo) {
	const d = await validar(req, corpo);
	return principal.transaction(async (transaction) => {
		const id = await inserir(d, transaction);
		const conferirFechados = await vigiarFechados([id], transaction);
		if (d.creditar === 'S') await regravarParcelas(await lerSimples(id, transaction), transaction);
		await conferirFechados();
		return lerSimples(id, transaction);
	});
}

const TRAVADOS = { filial: 'empresa', produto: 'produto', numero_nf: 'número da nota', item: 'item', data_entrada: 'data de entrada', valor_icms: 'valor do ICMS', valor_difal: 'diferencial de alíquota', total_parcelas: 'número de parcelas' };

/** Altera; com parcela já usada em SPED, os campos que mudariam o que foi entregue ficam travados. */
async function alterar(req, id, corpo) {
	const antes = await lerOuFalhar(req, codigoReal(id));
	const d = await validar(req, corpo, antes);
	const mudou = (campo) => String(d[campo]) !== String(antes[campo]);
	if (antes.usadas > 0) {
		const travados = Object.keys(TRAVADOS).filter(mudou).map((k) => TRAVADOS[k]);
		if (travados.length) throw new ErroCiap('em_uso', `O bem já tem parcela em SPED Fiscal entregue: não é possível mudar ${travados.join(', ')}.`, { campos: travados });
	}
	if (antes.situacao === 'B' && ['data_entrada', 'valor_icms', 'valor_difal', 'total_parcelas'].some(mudou)) throw new ErroCiap('em_uso', 'O bem já foi baixado: desfaça a baixa antes de mudar a entrada, os valores ou as parcelas.');
	const depois = await principal.transaction(async (transaction) => {
		const conferirFechados = await vigiarFechados([antes.numero], transaction);
		await atualizar(`UPDATE ${SPED}.prod_ciap SET ${Object.entries(COLUNAS_GRAVAR).map(([c, k]) => `${c} = :${k}`).join(', ')} WHERE ID = :id`, { ...d, id: antes.numero }, transaction);
		// Liga pelo bem as parcelas gravadas pelo desktop, antes que a nota mude
		if (mudou('filial') || mudou('produto')) await definirCodigo(antes.numero, d, transaction);
		const bem = await lerSimples(antes.numero, transaction);
		const refazer = ['data_entrada', 'valor_icms', 'valor_difal', 'total_parcelas', 'produto', 'numero_nf'].some(mudou);
		if (antes.situacao !== 'B' && (antes.geradas > 0 ? refazer : bem.creditar === 'S')) await regravarParcelas(bem, transaction);
		await conferirFechados();
		return lerSimples(antes.numero, transaction);
	});
	return { antes, depois };
}

/** Bens pedidos (códigos), todos de empresas liberadas; 404 com os que faltam. */
async function bensPedidos(req, codigos, transaction) {
	const ids = [...new Set(listaDe(codigos).map(codigoReal).filter((c) => c > 0))];
	if (!ids.length) throw invalido(['Escolha ao menos um bem.']);
	if (ids.length > MAX_BENS) throw invalido([`Escolha no máximo ${MAX_BENS} bens por vez.`]);
	const linhas = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM()} WHERE b.ID IN (:ids)${await filiais.condicao(req, 'b.FILIAL')} ORDER BY b.ID`, { ids }, transaction);
	if (linhas.length !== ids.length) {
		const achados = new Set(linhas.map((l) => n(l.id)));
		throw new ErroCiap('nao_encontrado', `Bem(ns) do CIAP não encontrado(s): ${ids.filter((i) => !achados.has(i)).join(', ')}. Nada foi feito.`);
	}
	return linhas.map(formatar);
}

/** Exclui um ou vários, tudo ou nada; bem com parcela usada em SPED não é excluído. */
async function excluir(req, codigos) {
	return principal.transaction(async (transaction) => {
		const bens = await bensPedidos(req, codigos, transaction);
		const emUso = [];
		for (const b of bens) if (b.usadas > 0 || (await movimentos(b.numero, transaction)).some((m) => m.usada)) emUso.push(b);
		if (emUso.length) {
			throw new ErroCiap('em_uso', `Nada foi excluído. ${emUso.length === 1 ? 'Este bem já tem' : 'Estes bens já têm'} parcela em SPED Fiscal entregue: ${emUso.map((b) => `${b.codigo_bem} - ${b.produto_nome}`).join(', ')}. Desative o crédito ou registre a baixa do bem.`,
				{ em_uso: emUso.map((b) => ({ codigo: b.codigo, nome: `${b.codigo_bem} - ${b.produto_nome}`, motivo: `${b.usadas} parcela(s) em SPED entregue` })) });
		}
		const ids = bens.map((b) => b.numero);
		const conferirFechados = await vigiarFechados(ids, transaction);
		await principal.query(`DELETE m FROM ${SPED}.mvto_ciap m JOIN ${SPED}.prod_ciap b ON ${LIGACAO} WHERE b.ID IN (:ids)`, { replacements: { ids }, transaction });
		await principal.query(`DELETE FROM ${SPED}.prod_ciap WHERE ID IN (:ids)`, { replacements: { ids }, transaction });
		await conferirFechados();
		return bens;
	});
}

/* ------------------------------------------------------------------ sincronização pelo espelho */

async function lerPeriodo(req, q) {
	const problemas = [];
	const lista = [...new Set(listaDe(q.filiais !== undefined ? q.filiais : q.filial).map(Number))].filter((f) => f > 0);
	if (!lista.length) problemas.push('Escolha ao menos uma empresa.');
	for (const f of lista) if (!await filiais.liberada(req, f)) throw new ErroCiap('nao_encontrado', NAO_LIBERADA);
	const mes = texto(q.mes).match(/^(\d{4})-(0[1-9]|1[0-2])$/);
	const inicio = mes ? `${q.mes}-01` : lerData(q.data_inicial);
	const fim = mes ? fimDoMes(texto(q.mes)) : lerData(q.data_final);
	if (!inicio || !fim) problemas.push('Informe as datas inicial e final do período.');
	else if (fim < inicio) problemas.push('A data final é anterior à inicial.');
	else if ((Date.parse(fim) - Date.parse(inicio)) / 86400000 > 1830) problemas.push('O período pode ter no máximo 5 anos.');
	if (problemas.length) throw invalido(problemas);
	return { filiais: lista, inicio, fim };
}

/** Itens de Patrimônio com ICMS das notas de entrada do espelho que ainda não estão no CIAP. */
async function itensPendentes(f, transaction) {
	return consultar(`SELECT E.CODIGO nota, E.FILIAL filial, E.NUMERO_NF numero_nf, IFNULL(TRIM(E.CHAVE_NFE), '') chave, E.SERIE serie, IF(E.CLI_FOR = 'F', E.CODIGO_CLI_FOR, 0) fornecedor,
			${dataSql('E.DATA_EMISSAO')} data_emissao, ${dataSql('E.DATA_SAIDA_ENTRADA')} data_entrada, M.ITEM item, M.PRODUTO produto, TRIM(P.DESCRICAO) produto_nome, M.QUANTIDADE quantidade,
			IFNULL(NULLIF(TRIM(U.SIGLA), ''), TRIM(M.UNIDADE)) unidade, IFNULL(TR.VALOR_ICMS, 0) valor_icms, IFNULL(M.VALOR_DIFAL, 0) valor_difal, pf.CODIGO plano, cc.CODIGO centro,
			TRIM(F.RAZAO_SOCIAL) fornecedor_nome
		FROM ${PRI}.cad_nf_espelho E
		JOIN ${PRI}.transacoes T ON T.FILIAL = E.FILIAL AND T.CODIGO = E.TRANSACAO AND T.ENT_SAI = 'E'
		JOIN ${PRI}.mvto_produtos_espelho M ON M.CHAVE_MVTO = E.CODIGO AND M.TIPO = 'F'
		JOIN ${PUB}.cad_prod P ON P.CODIGO = M.PRODUTO AND P.TIPO = ${PATRIMONIO}
		LEFT JOIN ${PRI}.mvto_tributos_espelho TR ON TR.CHAVE_MVTO = M.CHAVE_MVTO AND TR.ITEM = M.ITEM AND TR.PROD_SERV = 'P'
		LEFT JOIN ${PUB}.unid_prod U ON U.PRODUTO = M.PRODUTO AND U.ITEM = M.ITEM_UNID
		LEFT JOIN ${PUB}.cad_forn F ON E.CLI_FOR = 'F' AND F.CODIGO = E.CODIGO_CLI_FOR
		LEFT JOIN ${PRI}.plano_financeiro pf ON pf.CODIGO = E.CENTRO_CUSTO AND pf.TIPO_CONTA = 'A'
		LEFT JOIN ${PRI}.centro_custo cc ON cc.CODIGO = E.DEPART
		WHERE E.FILIAL IN (:filiais) AND E.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim AND IFNULL(E.CANCELADA, 'N') <> 'S'
			AND (TR.VALOR_ICMS > 0 OR M.VALOR_DIFAL > 0)
			AND NOT EXISTS (SELECT 1 FROM ${SPED}.prod_ciap b WHERE b.ID_NOTA = E.CODIGO AND b.ID_PRODUTO = M.PRODUTO AND b.ITEM IN (0, M.ITEM))
		GROUP BY E.CODIGO, M.ITEM, M.PRODUTO ORDER BY E.DATA_SAIDA_ENTRADA, E.CODIGO, M.ITEM LIMIT ${MAX_BENS}`, f, transaction);
}

/** GET /contabil_ciap/pendentes — o que a sincronização vai incluir. */
async function pendentes(req, q) {
	const f = await lerPeriodo(req, q);
	const linhas = await itensPendentes(f);
	return {
		periodo: f, total: linhas.length, limite: MAX_BENS, valor: r2(linhas.reduce((s, l) => s + n(l.valor_icms) + n(l.valor_difal), 0)),
		itens: linhas.map((l) => ({ filial: n(l.filial), nota: n(l.nota), numero_nf: n(l.numero_nf), item: n(l.item), produto: n(l.produto), produto_nome: texto(l.produto_nome), fornecedor_nome: texto(l.fornecedor_nome),
			data_entrada: l.data_entrada, quantidade: n(l.quantidade), unidade: texto(l.unidade), valor_icms: r2(l.valor_icms), valor_difal: r2(l.valor_difal) })),
	};
}

/** POST /contabil_ciap/sincronizar — inclui os pendentes, sem crédito. */
async function sincronizar(req, corpo) {
	const f = await lerPeriodo(req, corpo || {});
	return principal.transaction(async (transaction) => {
		const linhas = await itensPendentes(f, transaction);
		const ids = [];
		for (const l of linhas) {
			ids.push(await inserir({ ...l, chave: texto(l.chave).replace(/\D/g, '').slice(0, 44), unidade: texto(l.unidade).slice(0, 10) || 'UN', total_parcelas: MAX_PARCELAS, creditar: 'N' }, transaction));
		}
		return { periodo: f, incluidos: ids.length, ids, bens: linhas.map((l, i) => ({ id: ids[i], descricao: `${texto(l.produto_nome)}, nota ${l.numero_nf}` })), limite_atingido: linhas.length >= MAX_BENS };
	});
}

/** Itens da nota de compra para preencher o formulário (nota de entrada de empresa liberada). */
async function itensDaNota(req, codigo) {
	const [nf] = await consultar(`SELECT N.CODIGO, N.FILIAL, N.NUMERO_NF, N.CHAVE_NFE, N.SERIE, N.CLI_FOR, N.CODIGO_CLI_FOR, ${dataSql('N.DATA_EMISSAO')} EMISSAO, ${dataSql('N.DATA_SAIDA_ENTRADA')} ENTRADA,
		TRIM(F.RAZAO_SOCIAL) FORNECEDOR, T.ENT_SAI, TRIM(S.SERIE) SERIE_NOME FROM ${PRI}.cad_nf N LEFT JOIN ${PUB}.cad_forn F ON N.CLI_FOR = 'F' AND F.CODIGO = N.CODIGO_CLI_FOR
		LEFT JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
		LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO WHERE N.CODIGO = :codigo`, { codigo: codigoReal(codigo) });
	if (!nf || !await filiais.liberada(req, n(nf.FILIAL))) throw new ErroCiap('nao_encontrado', 'Nota não encontrada.');
	const itens = await consultar(`SELECT M.ITEM item, M.PRODUTO produto, TRIM(P.DESCRICAO) produto_nome, P.TIPO tipo, M.QUANTIDADE quantidade, IFNULL(NULLIF(TRIM(U.SIGLA), ''), TRIM(M.UNIDADE)) unidade,
		IFNULL(TR.VALOR_ICMS, 0) valor_icms, IFNULL(M.VALOR_DIFAL, 0) valor_difal
		FROM ${PRI}.mvto_produtos M LEFT JOIN ${PUB}.cad_prod P ON P.CODIGO = M.PRODUTO LEFT JOIN ${PUB}.unid_prod U ON U.PRODUTO = M.PRODUTO AND U.ITEM = M.ITEM_UNID
		LEFT JOIN ${PRI}.mvto_tributos TR ON TR.CHAVE_MVTO = M.CHAVE_MVTO AND TR.ITEM = M.ITEM AND TR.PROD_SERV = 'P'
		WHERE M.CHAVE_MVTO = :codigo AND M.TIPO = 'F' ORDER BY M.ITEM`, { codigo: n(nf.CODIGO) });
	return {
		nota: n(nf.CODIGO), filial: n(nf.FILIAL), numero_nf: n(nf.NUMERO_NF), chave: texto(nf.CHAVE_NFE), serie: n(nf.SERIE), serie_nome: texto(nf.SERIE_NOME), ent_sai: nf.ENT_SAI,
		fornecedor: nf.CLI_FOR === 'F' ? n(nf.CODIGO_CLI_FOR) : 0, fornecedor_nome: texto(nf.FORNECEDOR), data_emissao: nf.EMISSAO, data_entrada: nf.ENTRADA,
		itens: itens.map((i) => ({ item: n(i.item), produto: n(i.produto), produto_nome: texto(i.produto_nome), patrimonio: n(i.tipo) === PATRIMONIO, quantidade: n(i.quantidade), unidade: texto(i.unidade), valor_icms: r2(i.valor_icms), valor_difal: r2(i.valor_difal) })),
	};
}

/* ------------------------------------------------------------------ crédito, parcelas e baixa */

/** Regrava as parcelas ainda não usadas e a baixa do fim da apropriação. Devolve quantas gravou. */
async function regravarParcelas(bem, transaction) {
	// As parcelas do desktop passam a ficar ligadas ao bem
	await atualizar(`UPDATE ${SPED}.mvto_ciap m JOIN ${SPED}.prod_ciap b ON ${LIGACAO} SET m.ID_CIAP = b.ID WHERE b.ID = :id AND m.ID_CIAP = 0`, { id: bem.numero }, transaction);
	const usadas = (await movimentos(bem.numero, transaction)).filter((m) => m.usada && !m.baixa);
	const novas = calcularParcelas(bem, usadas);
	await principal.query(`DELETE m FROM ${SPED}.mvto_ciap m WHERE m.ID_CIAP = :id AND NOT ${USADA}`, { replacements: { id: bem.numero }, transaction });
	const linha = (p) => [bem.produto, p.data, p.tipo, p.numero, p.valor_icms, p.valor_difal, 'S', bem.nota, bem.numero_nf, bem.numero];
	const linhas = novas.map(linha);
	const ultimaUsada = usadas.some((u) => u.numero === bem.total_parcelas);
	if (!ultimaUsada) linhas.push(linha({ data: fimDoMes(somarMeses(mesDe(bem.data_entrada), bem.total_parcelas - 1)), tipo: 'BA', numero: 0, valor_icms: 0, valor_difal: 0 }));
	if (linhas.length) {
		await principal.query(`INSERT INTO ${SPED}.mvto_ciap (ID_PRODUTO, DT_MOV, TIPO_MOV, NUM_PARC, VALOR_PARC_ICMS, VALOR_DIFAL, TIPO_GERACAO, ID_NOTA, NUMERO_NF, ID_CIAP) VALUES :linhas`,
			{ replacements: { linhas }, type: QueryTypes.INSERT, transaction });
	}
	return novas.length;
}

const nomeBem = (b) => `${b.codigo_bem} - ${b.produto_nome}`;

/** Ativa ou desativa o crédito (tudo ou nada). Ao ativar, gera as parcelas dos bens que ainda não têm. */
async function creditar(req, codigos, valor) {
	const novo = texto(valor).toUpperCase();
	if (!['S', 'N'].includes(novo)) throw invalido(['Informe se o crédito será ativado (S) ou desativado (N).']);
	return principal.transaction(async (transaction) => {
		const bens = await bensPedidos(req, codigos, transaction);
		if (novo === 'S') {
			const problemas = bens.map((b) => [b, pendencias(b)]).filter(([, p]) => p.length).map(([b, p]) => `${nomeBem(b)}: ${p.join(', ')}.`);
			if (problemas.length) throw new ErroCiap('invalido', `Nada foi alterado. Complete o cadastro antes de ativar o crédito. ${problemas.slice(0, 20).join(' ')}`, { erros: problemas });
		}
		const mudar = bens.filter((b) => b.creditar !== novo);
		const conferirFechados = await vigiarFechados(mudar.map((b) => b.numero), transaction);
		let parcelas = 0;
		for (const b of mudar) {
			await atualizar(`UPDATE ${SPED}.prod_ciap SET CREDITAR_ICMS = :novo WHERE ID = :id`, { novo, id: b.numero }, transaction);
			if (novo === 'S' && !b.geradas && b.situacao !== 'B') parcelas += await regravarParcelas(b, transaction);
		}
		await conferirFechados();
		return { alterados: mudar, novo, parcelas };
	});
}

/** Gera as parcelas dos bens escolhidos ou, com `todos`, dos bens com crédito da empresa que ainda não têm parcelas. */
async function gerarParcelas(req, { codigos, todos, filial } = {}) {
	return principal.transaction(async (transaction) => {
		let bens;
		if (todos) {
			if (!(n(filial) > 0)) throw invalido(['Escolha a empresa.']);
			if (!await filiais.liberada(req, n(filial))) throw new ErroCiap('nao_encontrado', NAO_LIBERADA);
			const linhas = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM()} WHERE b.FILIAL = :filial AND b.CREDITAR_ICMS = 'S' ORDER BY b.ID`, { filial: n(filial) }, transaction);
			bens = linhas.map(formatar).filter((b) => b.situacao === 'P').slice(0, MAX_BENS);
			if (!bens.length) throw new ErroCiap('invalido', 'Não há bens com crédito ativado e sem parcelas nesta empresa.', { erros: ['Não há bens com crédito ativado e sem parcelas nesta empresa.'] });
		} else bens = await bensPedidos(req, codigos, transaction);
		const problemas = [];
		for (const b of bens) {
			if (b.situacao === 'B') problemas.push(`${nomeBem(b)}: já foi baixado, desfaça a baixa antes.`);
			else if (b.creditar !== 'S') problemas.push(`${nomeBem(b)}: ative o crédito antes de gerar as parcelas.`);
			else if (!b.data_entrada || b.valor_total <= 0) problemas.push(`${nomeBem(b)}: informe a data de entrada e o valor do ICMS.`);
		}
		if (problemas.length) throw new ErroCiap('invalido', `Nenhuma parcela foi gerada. ${problemas.slice(0, 20).join(' ')}`, { erros: problemas });
		let parcelas = 0;
		const conferirFechados = await vigiarFechados(bens.map((b) => b.numero), transaction);
		for (const b of bens) parcelas += await regravarParcelas(b, transaction);
		await conferirFechados();
		return { bens, parcelas };
	});
}

/** Parcela (não a baixa) e o bem dela, de empresa liberada. */
async function parcelaOuFalhar(req, id, transaction) {
	const [l] = await consultar(`SELECT b.ID bem FROM ${SPED}.mvto_ciap m JOIN ${SPED}.prod_ciap b ON ${LIGACAO} WHERE m.ID = :id LIMIT 1`, { id: n(id) }, transaction);
	const bem = l ? await lerOuFalhar(req, n(l.bem), transaction) : null;
	const lista = bem ? await movimentos(bem.numero, transaction) : [];
	const parcela = lista.find((m) => m.id === n(id) && !m.baixa);
	if (!parcela) throw new ErroCiap('nao_encontrado', 'Parcela não encontrada.');
	return { bem, parcela, lista };
}
const naoUsada = (p) => { if (p.usada) throw new ErroCiap('em_uso', `A parcela ${p.numero} já foi no ${p.origem_uso || 'SPED Fiscal'} e não pode ser alterada.`); };

function lerValores(corpo) {
	const problemas = [];
	const icms = Number(corpo.valor_icms ?? 0);
	const difal = Number(corpo.valor_difal ?? 0);
	if (!Number.isFinite(icms) || !Number.isFinite(difal) || icms < 0 || difal < 0) problemas.push('Informe valores válidos, sem sinal negativo.');
	const tipo = texto(corpo.tipo).toUpperCase();
	if (tipo && !TIPOS_PARCELA.includes(tipo)) problemas.push('Tipo de movimento inválido para uma parcela.');
	if (problemas.length) throw invalido(problemas);
	return { icms: r2(icms), difal: r2(difal), tipo };
}

async function alterarParcela(req, id, corpo) {
	const v = lerValores(corpo || {});
	return principal.transaction(async (transaction) => {
		const { bem, parcela } = await parcelaOuFalhar(req, id, transaction);
		naoUsada(parcela);
		const conferirFechados = await vigiarFechados([bem.numero], transaction);
		await atualizar(`UPDATE ${SPED}.mvto_ciap SET VALOR_PARC_ICMS = :icms, VALOR_DIFAL = :difal, TIPO_MOV = :tipo, TIPO_GERACAO = 'M', ID_CIAP = :bem WHERE ID = :id`,
			{ icms: v.icms, difal: v.difal, tipo: v.tipo || parcela.tipo, bem: bem.numero, id: parcela.id }, transaction);
		await conferirFechados();
		return { bem, antes: parcela, depois: (await movimentos(bem.numero, transaction)).find((m) => m.id === parcela.id) };
	});
}

/** Copia os valores da parcela para a do mês seguinte (cria se não existir). */
async function duplicarParcela(req, id) {
	return principal.transaction(async (transaction) => {
		const { bem, parcela, lista } = await parcelaOuFalhar(req, id, transaction);
		if (bem.situacao === 'B') throw new ErroCiap('em_uso', 'O bem já foi baixado: desfaça a baixa antes.');
		const numero = parcela.numero + 1;
		if (numero > bem.total_parcelas) throw invalido([`A parcela ${parcela.numero} é a última do bem.`]);
		const proxima = lista.find((m) => !m.baixa && m.numero === numero);
		const conferirFechados = await vigiarFechados([bem.numero], transaction);
		if (proxima) {
			naoUsada(proxima);
			await atualizar(`UPDATE ${SPED}.mvto_ciap SET VALOR_PARC_ICMS = :icms, VALOR_DIFAL = :difal, TIPO_GERACAO = 'M', ID_CIAP = :bem WHERE ID = :id`,
				{ icms: parcela.valor_icms, difal: parcela.valor_difal, bem: bem.numero, id: proxima.id }, transaction);
		} else {
			await principal.query(`INSERT INTO ${SPED}.mvto_ciap (ID_PRODUTO, DT_MOV, TIPO_MOV, NUM_PARC, VALOR_PARC_ICMS, VALOR_DIFAL, TIPO_GERACAO, ID_NOTA, NUMERO_NF, ID_CIAP) VALUES :linhas`, {
				replacements: { linhas: [[bem.produto, `${somarMeses(parcela.competencia, 1)}-01`, 'SI', numero, parcela.valor_icms, parcela.valor_difal, 'M', bem.nota, bem.numero_nf, bem.numero]] }, type: QueryTypes.INSERT, transaction,
			});
		}
		await conferirFechados();
		return { bem, antes: proxima || null, depois: (await movimentos(bem.numero, transaction)).find((m) => !m.baixa && m.numero === numero) };
	});
}

async function excluirParcela(req, id) {
	return principal.transaction(async (transaction) => {
		const { bem, parcela } = await parcelaOuFalhar(req, id, transaction);
		naoUsada(parcela);
		const conferirFechados = await vigiarFechados([bem.numero], transaction);
		await principal.query(`DELETE FROM ${SPED}.mvto_ciap WHERE ID = :id`, { replacements: { id: parcela.id }, transaction });
		await conferirFechados();
		return { bem, parcela };
	});
}

/** Baixa por venda/transferência (AT), perda (PE) ou outra saída (OT): tira as parcelas seguintes ainda não usadas. */
async function baixar(req, id, corpo) {
	const c = corpo || {};
	const tipo = texto(c.tipo).toUpperCase();
	const data = lerData(c.data);
	const problemas = [];
	if (!TIPOS_BAIXA.includes(tipo)) problemas.push('Escolha o motivo da baixa.');
	if (!data) problemas.push('Informe a data da baixa.');
	if (tipo === 'AT' && !(codigoReal(c.nota) > 0)) problemas.push('Informe a nota fiscal de saída.');
	if (problemas.length) throw invalido(problemas);
	return principal.transaction(async (transaction) => {
		const bem = await lerOuFalhar(req, codigoReal(id), transaction);
		if (bem.situacao === 'B') throw new ErroCiap('em_uso', 'O bem já foi baixado.');
		if (bem.data_entrada && data < bem.data_entrada) throw invalido([`A baixa não pode ser antes da entrada do bem (${dataBr(bem.data_entrada)}).`]);
		let nota = { CODIGO: 0, NUMERO_NF: 0 };
		if (codigoReal(c.nota) > 0) {
			[nota] = await consultar(`SELECT N.CODIGO, N.NUMERO_NF, T.ENT_SAI, (SELECT COUNT(*) FROM ${PRI}.mvto_produtos M WHERE M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F' AND M.PRODUTO = :produto) ITENS
				FROM ${PRI}.cad_nf N LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO WHERE N.CODIGO = :nota AND N.FILIAL = :filial AND IFNULL(N.CANCELADA, 'N') <> 'S'`,
			{ nota: codigoReal(c.nota), filial: bem.filial, produto: bem.produto }, transaction);
			if (!nota || nota.ENT_SAI !== 'S') throw invalido(['A nota precisa ser uma nota de saída, não cancelada, da mesma empresa do bem.']);
			if (!n(nota.ITENS)) throw invalido([`O produto do bem não está na nota ${nota.NUMERO_NF}.`]);
		}
		const mes = mesDe(data);
		const lista = await movimentos(bem.numero, transaction);
		const depois = lista.find((m) => m.usada && !m.baixa && m.competencia > mes);
		if (depois) throw new ErroCiap('em_uso', `A parcela ${depois.numero} (${depois.competencia.split('-').reverse().join('/')}) já foi em SPED Fiscal entregue: a baixa não pode ser em mês anterior a ela.`);
		if (lista.some((m) => m.usada && m.tipo === 'BA')) throw new ErroCiap('em_uso', 'A apropriação do bem já terminou e foi entregue no SPED Fiscal: não há mais o que baixar no CIAP.');
		const limite = texto(c.apropriar).toUpperCase() === 'S' ? fimDoMes(mes) : `${somarMeses(mes, -1)}-31`;
		const tirar = lista.filter((m) => !m.usada && (m.baixa || m.data > limite)).map((m) => m.id);
		const conferirFechados = await vigiarFechados([bem.numero], transaction);
		if (tirar.length) await principal.query(`DELETE FROM ${SPED}.mvto_ciap WHERE ID IN (:tirar)`, { replacements: { tirar }, transaction });
		await principal.query(`INSERT INTO ${SPED}.mvto_ciap (ID_PRODUTO, DT_MOV, TIPO_MOV, NUM_PARC, VALOR_PARC_ICMS, VALOR_DIFAL, TIPO_GERACAO, ID_NOTA, NUMERO_NF, ID_CIAP) VALUES :linhas`,
			{ replacements: { linhas: [[bem.produto, data, tipo, 0, 0, 0, 'M', n(nota.CODIGO), n(nota.NUMERO_NF), bem.numero]] }, type: QueryTypes.INSERT, transaction });
		await conferirFechados();
		return { bem, baixa: { tipo, tipo_nome: TIPOS_MOV[tipo], data, numero_nf: n(nota.NUMERO_NF) }, depois: await lerSimples(bem.numero, transaction) };
	});
}

/** Desfaz a baixa ainda não entregue e gera de novo as parcelas que faltam. */
async function desfazerBaixa(req, id) {
	return principal.transaction(async (transaction) => {
		const bem = await lerOuFalhar(req, codigoReal(id), transaction);
		const baixa = (await movimentos(bem.numero, transaction)).find((m) => TIPOS_BAIXA.includes(m.tipo));
		if (!baixa) throw invalido(['O bem não está baixado.']);
		if (baixa.usada) throw new ErroCiap('em_uso', 'A baixa já foi em SPED Fiscal entregue e não pode ser desfeita.');
		const conferirFechados = await vigiarFechados([bem.numero], transaction);
		await principal.query(`DELETE FROM ${SPED}.mvto_ciap WHERE ID = :id`, { replacements: { id: baixa.id }, transaction });
		if (bem.creditar === 'S') await regravarParcelas(await lerSimples(bem.numero, transaction), transaction);
		await conferirFechados();
		return { bem, baixa, depois: await lerSimples(bem.numero, transaction) };
	});
}

/* ------------------------------------------------------------------ período */

async function lerMes(req, q) {
	const filial = n(q.filial || q.empresa);
	const ano = Number(q.ano || String(q.mes || '').slice(0, 4));
	const mes = Number(q.ano ? q.mes : String(q.mes || '').slice(5, 7));
	const problemas = [];
	if (!(filial > 0)) problemas.push('Escolha a empresa.');
	if (!(ano >= 2009 && ano < 2100 && mes >= 1 && mes <= 12)) problemas.push('Informe o mês.');
	if (problemas.length) throw invalido(problemas);
	if (!await filiais.liberada(req, filial)) throw new ErroCiap('nao_encontrado', NAO_LIBERADA);
	return { filial, ano, mes };
}

/** GET /contabil_ciap/periodo — parcelas do mês, índice de participação e o crédito que vai para a apuração. */
async function periodo(req, q) {
	const motor = require('../sped_fiscal/motor');
	const alvo = await lerMes(req, q);
	const { dtIni, dtFin, indice, g } = await motor.apurarCiap(alvo);
	const { movimentos: linhas } = await blocoG.ler(alvo.filial, dtIni, dtFin);
	const parcelas = linhas.map((m) => {
		const valor = r2(n(m.VALOR_PARC_ICMS) + n(m.VALOR_PARC_DIFAL));
		const tipo = texto(m.TIPO_MOV);
		return { id: n(m.ID), bem: helper.verificarCodificarPk(n(m.ID_CIAP)), codigo_bem: m.COD_BEM, produto_nome: texto(m.DESCRICAO), numero_nf: n(m.NUMERO_NF), tipo, tipo_nome: TIPOS_MOV[tipo] || tipo, baixa: BAIXAS.has(tipo),
			numero: n(m.NUM_PARC), total_parcelas: n(m.TOTAL_PARCELAS), valor, apropriado: r2(valor * indice.indice), usada: n(m.ID_SPED) > 0 || m.ID_GERACAO !== null };
	});
	const total = r2(parcelas.reduce((s, p) => s + p.valor, 0));
	return {
		...alvo, inicio: dtIni, fim: dtFin, indice, parcelas, total_parcelas: total, apropriado: g.resumo ? g.resumo.apropriado : 0, saldo_inicial: g.resumo ? g.resumo.saldoInicial : 0,
		codigo_ajuste: g.resumo ? g.resumo.codigoAjuste : null, avisos: g.avisos.map((a) => a.mensagem), problemas: [...new Set(g.bloqueios.map((b) => `${b.mensagem}${b.chave ? ` (${b.chave})` : ''}`))],
	};
}

/** Guarda o índice e os totais do mês nas parcelas ainda não usadas. */
async function atualizarIndice(req, corpo) {
	const motor = require('../sped_fiscal/motor');
	const alvo = await lerMes(req, corpo || {});
	await trava.exigirAberto([{ filial: alvo.filial, mes: `${alvo.ano}-${String(alvo.mes).padStart(2, '0')}` }], 'gravar o índice do CIAP', (m) => new ErroCiap('em_uso', m));
	const { dtIni, dtFin, indice } = await motor.apurarCiap(alvo);
	const [r] = await principal.query(`UPDATE ${SPED}.mvto_ciap m JOIN ${SPED}.prod_ciap b ON ${LIGACAO} SET m.TOTAL_SAIDAS_TRIBUTADAS = :tributadas, m.TOTAL_SAIDAS_EXPORTACAO = :exportacao,
		m.TOTAL_SAIDAS = :total, m.INDICE_CIAP = :indice WHERE b.FILIAL = :filial AND m.DT_MOV BETWEEN :dtIni AND :dtFin AND m.TIPO_MOV NOT IN ('BA', 'AT', 'PE', 'OT') AND NOT ${USADA}`,
	{ replacements: { ...indice, filial: alvo.filial, dtIni, dtFin } });
	return { ...alvo, indice, parcelas: n(r && r.affectedRows) };
}

module.exports = {
	ErroCiap, dividir, calcularParcelas, somarMeses, fimDoMes, lerData, chaveValida, pendencias, listar, ler, lerOuFalhar, movimentos, incluir, alterar, excluir, pendentes, sincronizar, itensDaNota,
	creditar, gerarParcelas, alterarParcela, duplicarParcela, excluirParcela, baixar, desfazerBaixa, periodo, atualizarIndice, nomeBem, TIPOS_BAIXA, TIPOS_PARCELA,
};
