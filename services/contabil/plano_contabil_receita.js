const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/contabil/plano_contabil_receita_filtros');

/*
 * Contábil e Escrita > Plano contábil Receita Federal (SAX desktop: _Shared/forms_consulta/u_consultaPlanoContabilReceita.pas,
 * com as correções do commit 2b321739c do newsax): regras, sem HTTP. Só consulta, como no desktop.
 *
 * Tabela principal.plano_contabil_receita: o plano de contas referencial da Receita Federal (713 contas: 113 sintéticas
 * e 600 analíticas, o mesmo catálogo em todas as bases). ID (gravado no plano financeiro em RECEITA_ID), CODIGO único
 * (1.01.01.01.01), DESCRICAO, TIPO (A analítica, S sintética), CONTA_SUPERIOR (código), NIVEL (1 a 6), NATUREZA
 * (1 Ativo, 2 Passivo, 3 Patrimônio líquido, 4 Resultado), DT_INI/DT_FIM (validade; a data zero do Delphi vale sem
 * data) e ORIENTACOES (texto da Receita sobre o uso da conta).
 *
 * Só conta analítica pode ser ligada ao plano financeiro (validarContaReceita, usada pelo cadastro do plano
 * financeiro): o SPED não aceita conta referencial sintética.
 */

const LIMITE_RESUMO_ORIENTACOES = 160;
const LIMITE_FINANCEIRO = 30;
const { TIPOS, NATUREZAS, SQL, dataSql } = filtros;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado'. */
class ErroReceita extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const idReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const texto = (v) => String(v ?? '').trim();
const escaparLike = (t) => t.replace(/[\\%_]/g, (c) => `\\${c}`);

const SELECT_BASE = () => `r.ID id, ${SQL.COD} codigo, r.DESCRICAO descricao, r.TIPO tipo, TRIM(r.CONTA_SUPERIOR) conta_superior,
	r.NIVEL nivel, r.NATUREZA natureza, r.ORIENTACOES orientacoes, ${dataSql('r.DT_INI')} dt_ini, ${dataSql('r.DT_FIM')} dt_fim,
	sup.ID superior_id, sup.DESCRICAO superior_descricao`;
const FROM = () => `plano_contabil_receita r
	LEFT JOIN plano_contabil_receita sup ON sup.CODIGO = r.CONTA_SUPERIOR AND TRIM(r.CONTA_SUPERIOR) <> ''`;

const ORDENACOES = {
	codigo: ['r.CODIGO'],
	descricao: ['r.DESCRICAO'],
	tipo: ['r.TIPO'],
	natureza: ['r.NATUREZA'],
	nivel: ['r.NIVEL'],
	superior: ['r.CONTA_SUPERIOR'],
	dt_ini: ['r.DT_INI'],
	dt_fim: ['r.DT_FIM'],
};

/** Orientações em uma linha, cortadas para a grid e a busca. */
function resumirOrientacoes(t) {
	const linha = texto(t).replace(/\s+/g, ' ');
	return linha.length > LIMITE_RESUMO_ORIENTACOES ? `${linha.slice(0, LIMITE_RESUMO_ORIENTACOES - 1).trimEnd()}…` : linha;
}

function formatar(l) {
	const tipo = l.tipo === 'A' ? 'A' : 'S';
	const natureza = String(Number(l.natureza) || '');
	const superior = texto(l.conta_superior);
	const orientacoes = texto(l.orientacoes);
	return {
		id: helper.verificarCodificarPk(l.id),
		reduzido: Number(l.id) || 0,
		codigo: texto(l.codigo),
		descricao: texto(l.descricao),
		tipo,
		tipo_nome: TIPOS[tipo],
		natureza,
		natureza_nome: NATUREZAS[natureza] || 'Não informada',
		nivel: Number(l.nivel) || texto(l.codigo).split('.').length,
		conta_superior: superior,
		superior: l.superior_id !== null && l.superior_id !== undefined
			? { id: helper.verificarCodificarPk(l.superior_id), codigo: superior, descricao: texto(l.superior_descricao) } : null,
		superior_texto: superior ? `${superior} ${l.superior_id ? texto(l.superior_descricao) : '(conta superior não cadastrada)'}` : '',
		orientacoes,
		orientacoes_resumo: resumirOrientacoes(orientacoes),
		dt_ini: l.dt_ini || null,
		dt_fim: l.dt_fim || null,
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

function ordenacao(ordemPedida, extras) {
	const desempate = 'r.CODIGO ASC, r.ID ASC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${desempate}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${desempate}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return desempate;
}

/**
 * Busca rápida, como a do desktop: começo do código (com ou sem pontos: "3.01.01" ou "30101"), parte da descrição,
 * das orientações ou o código da conta superior. Com `sem_orientacoes`, as orientações ficam de fora (modal de busca).
 */
function condicaoTexto(valor, { semOrientacoes = false } = {}) {
	const t = texto(valor);
	if (!t) return null;
	const partes = [`${SQL.COD} LIKE :busca_cod`, 'r.DESCRICAO LIKE :busca_parte'];
	const repl = { busca_cod: `${escaparLike(t)}%`, busca_parte: `%${escaparLike(t)}%` };
	if (!semOrientacoes) partes.push('r.ORIENTACOES LIKE :busca_parte', 'r.CONTA_SUPERIOR LIKE :busca_cod');
	if (/^\d+$/.test(t)) {
		partes.push(`REPLACE(${SQL.COD}, '.', '') LIKE :busca_digitos`);
		repl.busca_digitos = `${t}%`;
	}
	return { sql: partes.join(' OR '), repl };
}

/** Listagem: busca, sintética/analítica, natureza, ligada ao plano financeiro, filtro avançado, colunas, ordem e página. */
async function listar(req, q, { permitido }) {
	const where = ['1 = 1'];
	let repl = {};
	if (TIPOS[q.tipo]) {
		where.push('r.TIPO = :tipo');
		repl.tipo = q.tipo;
	}
	if (NATUREZAS[q.natureza]) {
		where.push('r.NATUREZA = :natureza');
		repl.natureza = Number(q.natureza);
	}
	if (q.ligada === 'S') where.push(`${SQL.LIGADA_FINANCEIRO} = 'S'`);
	if (q.ligada === 'N') where.push(`${SQL.LIGADA_FINANCEIRO} = 'N'`);
	const busca = condicaoTexto(q.texto, { semOrientacoes: String(q.sem_orientacoes || '') === '1' });
	if (busca) {
		where.push(`(${busca.sql})`);
		repl = { ...repl, ...busca.repl };
	}
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(idReal).filter((c) => c > 0))];
		where.push(ids.length ? 'r.ID IN (:ids)' : '1 = 0');
		repl.ids = ids;
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroReceita('invalido', erro.message, { erros: [erro.message] });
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

async function lerSimples(id, transaction) {
	if (!(id > 0)) return null;
	const [linha] = await consultar(`SELECT ${SELECT_BASE()} FROM ${FROM()} WHERE r.ID = :id`, { id }, transaction);
	return linha ? formatar(linha) : null;
}

/** Contas do plano financeiro ligadas à conta da Receita (RECEITA_ID). */
async function financeiroLigado(id) {
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, NOME nome, ATIVO ativo FROM plano_financeiro
		WHERE RECEITA_ID = :id AND :id > 0 ORDER BY COD_CONTABIL LIMIT ${LIMITE_FINANCEIRO + 1}`, { id });
	return linhas.map((l) => ({ codigo: helper.verificarCodificarPk(l.codigo), cod_contabil: l.cod_contabil, nome: texto(l.nome), ativo: l.ativo === 'N' ? 'N' : 'S' }));
}

/**
 * GET /plano_contabil_receita/:id (e /resumo, a prévia) — a conta, o caminho (contas superiores), as subcontas e as
 * contas do plano financeiro ligadas.
 */
async function ler(req, id) {
	const registro = await lerSimples(id);
	if (!registro) throw new ErroReceita('nao_encontrado', `Conta ${id} do plano contábil da Receita Federal não encontrada.`);
	const grupos = registro.codigo.split('.');
	const prefixos = grupos.slice(0, -1).map((_, i) => grupos.slice(0, i + 1).join('.'));
	const [caminho, [{ subcontas }], [{ ligadas }], financeiro] = await Promise.all([
		prefixos.length ? consultar(`SELECT ID id, TRIM(CODIGO) codigo, DESCRICAO descricao FROM plano_contabil_receita
			WHERE CODIGO IN (:prefixos) ORDER BY CODIGO`, { prefixos }) : [],
		consultar('SELECT COUNT(*) subcontas FROM plano_contabil_receita WHERE CODIGO LIKE :prefixo', { prefixo: `${escaparLike(registro.codigo)}.%` }),
		consultar('SELECT COUNT(*) ligadas FROM plano_financeiro WHERE RECEITA_ID = :id AND :id > 0', { id }),
		financeiroLigado(id),
	]);
	return {
		...registro,
		caminho: caminho.map((c) => ({ id: helper.verificarCodificarPk(c.id), codigo: c.codigo, descricao: texto(c.descricao) })),
		subcontas: Number(subcontas) || 0,
		plano_financeiro: financeiro.slice(0, LIMITE_FINANCEIRO),
		qtd_financeiro: Number(ligadas) || 0,
	};
}

/**
 * Confere a conta da Receita escolhida no plano financeiro. Devolve { id, texto } (id null = sem conta) ou
 * { problema } com a mensagem para o 422. Vazio, 0 ou null limpam a conta.
 */
async function validarContaReceita(valor, transaction) {
	if (valor === null || valor === undefined || valor === '' || valor === 0 || valor === '0') return { id: null, texto: '' };
	const id = idReal(valor);
	if (!(id > 0)) return { problema: 'Conta da Receita Federal inválida; escolha a conta pela busca' };
	const [conta] = await consultar('SELECT ID id, TRIM(CODIGO) codigo, DESCRICAO descricao, TIPO tipo FROM plano_contabil_receita WHERE ID = :id',
		{ id }, transaction);
	if (!conta) return { problema: `A conta da Receita Federal informada (${id}) não existe; escolha a conta pela busca` };
	const nome = `${conta.codigo} - ${texto(conta.descricao)}`;
	if (conta.tipo !== 'A') return { problema: `A conta da Receita Federal ${nome} é sintética (grupo); escolha uma conta analítica` };
	return { id, texto: nome };
}

/** Texto "código - descrição" da conta da Receita gravada (para o histórico); '' sem conta ou conta inexistente. */
async function textoContaReceita(id, transaction) {
	const real = Number(id) || 0;
	if (!(real > 0)) return '';
	const [conta] = await consultar('SELECT TRIM(CODIGO) codigo, DESCRICAO descricao FROM plano_contabil_receita WHERE ID = :id', { id: real }, transaction);
	return conta ? `${conta.codigo} - ${texto(conta.descricao)}` : `${real} (conta não encontrada)`;
}

module.exports = {
	ErroReceita, idReal, listar, ler, condicaoTexto, formatar, resumirOrientacoes, validarContaReceita, textoContaReceita,
};
