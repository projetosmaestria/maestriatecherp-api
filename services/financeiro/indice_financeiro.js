const { QueryTypes } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/financeiro/indice_financeiro_filtros');

/*
 * Financeiro > Cadastros > Índice financeiro (SAX desktop: FINANCEIRO/view/uFrmIndiceFinanceiro.pas,
 * entidade/uIndiceFinanceiro.pas e uItemIndiceFinanceiro.pas): regras do cadastro, sem HTTP.
 *   - tabelas financeiro.indice_financeiro (ID, DESCRICAO, DATA_CADASTRO, ATIVO com -1 = ativo e 0 = inativo, como o
 *     BoolToStr do desktop) e item_indice_financeiro (um percentual por mês, MES_REFERENCIA sempre no dia 1, único por
 *     índice e mês, de -100 a 100);
 *   - descrição obrigatória, até 50 caracteres e sem repetir (o desktop não conferia); data de cadastro = hoje na
 *     inclusão e não muda;
 *   - cabeçalho e meses gravados numa transação (o desktop gravava um a um, sem transação), com os meses editáveis;
 *   - índice usado em títulos a receber, tipos de recebimento, locações ou reajustes de aluguel não é excluído
 *     (o desktop excluía sem conferir); o caminho é inativar;
 *   - os títulos a receber só são atualizados pelos índices com o parâmetro ATUALIZAR_TITULOS_INDICE_FINAN = 'S'
 *     (o menu do desktop só aparece com ele ligado; o SAX Web mostra a tela sempre, com um aviso);
 *   - banco sem as tabelas responde com aviso claro, sem criar as tabelas.
 * As regras quebradas viram ErroIndice com o tipo do problema.
 */

class ErroIndice extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de índices financeiros. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const TAMANHO_DESCRICAO = 50;
const MAX_MESES = 1200;
const ATIVO = -1; // BoolToStr(True) do desktop
const INATIVO = 0;
const ORDENACOES = { codigo: 'i.ID', descricao: 'i.DESCRICAO', data_cadastro: 'i.DATA_CADASTRO', ativo: 'i.ATIVO' };

// Onde um índice pode estar em uso: banco, tabela, coluna e o nome do uso (singular, plural)
const USOS = [
	{ chave: 'titulos', banco: 'financeiro', tabela: 'ct_receb', coluna: 'INDICE_FINANCEIRO_ID', nome: ['título a receber', 'títulos a receber'] },
	{ chave: 'tipos_recebimento', banco: 'financeiro', tabela: 'tip_rece', coluna: 'INDICE_FINANCEIRO_ID', nome: ['tipo de recebimento', 'tipos de recebimento'] },
	{ chave: 'locacoes', banco: 'principal', tabela: 'locacoes', coluna: 'LIG_ID_INDICE_FINANCEIRO', nome: ['locação', 'locações'] },
	{ chave: 'reajustes', banco: 'principal', tabela: 'reajuste_aluguel', coluna: 'LIG_ID_INDICE_FINANCEIRO', nome: ['reajuste de aluguel', 'reajustes de aluguel'] },
];

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements, transaction) => financeiro.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction, type = QueryTypes.UPDATE) => financeiro.query(sql, { replacements, type, transaction });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const mesBr = (mes) => `${String(mes).slice(5, 7)}/${String(mes).slice(0, 4)}`;
const percentual = (v) => `${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const tabelaDoUso = (u) => `${bancoEmpresa.banco(u.banco)}.${u.tabela}`;

const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
/** Tabelas do índice e colunas de uso que existem no banco da empresa (lidas uma vez por empresa). */
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const prefixo = bancoEmpresa.prefixo();
		const linhas = await consultar(`SELECT TABLE_SCHEMA esquema, TABLE_NAME tabela, COLUMN_NAME coluna FROM information_schema.COLUMNS
			WHERE TABLE_SCHEMA IN (:bancos) AND COLUMN_NAME IN ('ID', 'INDICE_FINANCEIRO_ID', 'LIG_ID_INDICE_FINANCEIRO')
			AND TABLE_NAME IN ('indice_financeiro', 'item_indice_financeiro', 'ct_receb', 'tip_rece', 'locacoes', 'reajuste_aluguel')`,
		{ bancos: [`${prefixo}_financeiro`, `${prefixo}_principal`] });
		const existe = (banco, tabela, coluna) => linhas.some((l) => l.esquema === `${prefixo}_${banco}`
			&& String(l.tabela).toLowerCase() === tabela && String(l.coluna).toUpperCase() === coluna);
		cache.tabela = existe('financeiro', 'indice_financeiro', 'ID') && existe('financeiro', 'item_indice_financeiro', 'INDICE_FINANCEIRO_ID');
		cache.usos = USOS.filter((u) => existe(u.banco, u.tabela, u.coluna));
		cache.pronta = true;
	}
	if (!cache.tabela) throw new ErroIndice('sem_tabela', SEM_TABELA);
	return cache;
}

/** Catálogos do filtro e das colunas com os usos que não existem no banco trocados por 0. */
function catalogosDaEmpresa(est) {
	const presentes = new Set(est.usos.map((u) => u.chave));
	const campos = filtros.campos();
	const colunas = filtros.colunas();
	for (const u of USOS) {
		if (presentes.has(u.chave)) continue;
		if (campos[u.chave]) campos[u.chave].sql = '0';
		if (colunas[u.chave]) colunas[u.chave].sql = '0';
	}
	return { campos, colunas };
}

/** Parâmetro do sistema que liga a atualização dos títulos a receber pelos índices ('S' ou 'N'). */
async function parametroAtualizarTitulos() {
	const [p] = await consultar(`SELECT * FROM ${bancoEmpresa.banco('principal')}.parametros LIMIT 1`).catch(() => [null]);
	return String((p && p.ATUALIZAR_TITULOS_INDICE_FINAN) || '').toUpperCase() === 'S' ? 'S' : 'N';
}

/** Número vindo da tela: aceita número ou texto com vírgula ("1,25" ou "1.234,56"). */
function lerNumero(v) {
	if (typeof v === 'number') return v;
	const texto = String(v ?? '').trim().replace('%', '');
	if (!texto) return NaN;
	return Number(texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto);
}

const marcado = (v) => v === true || v === 1 || ['S', 's', '1', 'true', 'True', '-1'].includes(String(v));

/** Lê e confere o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo = {}) {
	const dados = {
		descricao: String(corpo.descricao ?? '').trim(),
		ativo: corpo.ativo === undefined ? 'S' : (marcado(corpo.ativo) ? 'S' : 'N'),
		meses: [],
	};
	const problemas = [];
	if (!dados.descricao) problemas.push('Informe a descrição do índice.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);

	const lista = Array.isArray(corpo.meses) ? corpo.meses : [];
	if (lista.length > MAX_MESES) problemas.push(`Informe até ${MAX_MESES} meses.`);
	const semMes = [];
	const valoresInvalidos = [];
	const vistos = new Map();
	lista.slice(0, MAX_MESES).forEach((item, i) => {
		const linha = i + 1;
		const mes = String((item && item.mes) || '').slice(0, 7);
		const ano = Number(mes.slice(0, 4));
		const numeroMes = Number(mes.slice(5, 7));
		if (!/^\d{4}-\d{2}$/.test(mes) || numeroMes < 1 || numeroMes > 12 || ano < 1900 || ano > 2100) {
			semMes.push(linha);
			return;
		}
		const valor = lerNumero(item.valor);
		if (!Number.isFinite(valor) || valor < -100 || valor > 100) {
			valoresInvalidos.push(mesBr(mes));
			return;
		}
		vistos.set(mes, (vistos.get(mes) || 0) + 1);
		dados.meses.push({ codigo: item.codigo ? codigoReal(item.codigo) : 0, mes, valor: Math.round(valor * 100) / 100 });
	});
	if (semMes.length) problemas.push(`Informe o mês (mm/aaaa) na${semMes.length > 1 ? 's' : ''} linha${semMes.length > 1 ? 's' : ''} ${semMes.join(', ')} dos índices mensais.`);
	if (valoresInvalidos.length) problemas.push(`Informe o percentual entre -100 e 100 em: ${valoresInvalidos.join(', ')}.`);
	const repetidos = [...vistos].filter(([, qtd]) => qtd > 1).map(([mes]) => mesBr(mes));
	if (repetidos.length) problemas.push(`Mês repetido nos índices mensais: ${repetidos.join(', ')}. Cada mês aparece uma vez.`);
	return { dados, problemas };
}

/** Valida tudo (inclusive a descrição repetida) e devolve os dados, ou lança ErroIndice('invalido') com a lista. */
async function validar(corpo, codigoAtual = 0) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.descricao && dados.descricao.length <= TAMANHO_DESCRICAO) {
		const [repetido] = await consultar('SELECT ID codigo FROM indice_financeiro WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND ID <> :codigo LIMIT 1',
			{ descricao: dados.descricao, codigo: codigoAtual });
		if (repetido) problemas.push(`Já existe o índice "${dados.descricao}" (código ${helper.verificarCodificarPk(repetido.codigo)}).`);
	}
	if (problemas.length) throw new ErroIndice('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

const CAMPOS_REGISTRO = `i.ID codigo, i.DESCRICAO descricao,
	IF(i.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(i.DATA_CADASTRO, '%Y-%m-%d'), '') data_cadastro, IF(i.ATIVO <> 0, 'S', 'N') ativo`;

/** Registro no formato da tela, com os meses do mais recente para o mais antigo. */
async function ler(codigo, transaction) {
	await estrutura();
	const [linha] = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM indice_financeiro i WHERE i.ID = :codigo`, { codigo }, transaction);
	if (!linha) return null;
	const meses = await consultar(`SELECT ID codigo, DATE_FORMAT(MES_REFERENCIA, '%Y-%m') mes, VALOR valor FROM item_indice_financeiro
		WHERE INDICE_FINANCEIRO_ID = :codigo ORDER BY MES_REFERENCIA DESC`, { codigo }, transaction);
	return {
		...linha,
		codigo: helper.verificarCodificarPk(linha.codigo),
		meses: meses.map((m) => ({ codigo: helper.verificarCodificarPk(m.codigo), mes: m.mes, valor: Number(m.valor) })),
	};
}

async function lerOuFalhar(codigo, transaction) {
	const indice = await ler(codigo, transaction);
	if (!indice) throw new ErroIndice('nao_encontrado', `Índice financeiro ${codigo} não encontrado.`);
	return indice;
}

/** Busca rápida: todas as palavras na descrição, ou o código. */
function condicaoTexto(texto, repl) {
	const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	const partes = palavras.map((p, i) => {
		repl[`palavra${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		return `i.DESCRICAO LIKE :palavra${i}`;
	});
	let condicao = `(${partes.join(' AND ')})`;
	if (palavras.length === 1 && /^\d+$/.test(palavras[0])) {
		repl.codigoTexto = codigoReal(palavras[0]);
		condicao = `(${condicao} OR i.ID = :codigoTexto)`;
	}
	return condicao;
}

/** Listagem: busca, situação (ativos, inativos ou todos), filtro avançado, colunas, ordem e página. */
async function listar(q, { permitido }) {
	const est = await estrutura();
	const { campos, colunas: catalogo } = catalogosDaEmpresa(est);
	const where = [];
	const repl = {};
	const texto = condicaoTexto(q.texto, repl);
	if (texto) where.push(texto);
	if (q.situacao === 'ativos') where.push('i.ATIVO <> 0');
	else if (q.situacao === 'inativos') where.push('i.ATIVO = 0');
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, campos, { permitido });
			if (compilado.sql) where.push(sqlComValores(compilado, (v) => financeiro.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroIndice('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM indice_financeiro i ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) };

	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const selectExtras = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const [linhas, parametro] = await Promise.all([
		consultar(`SELECT ${CAMPOS_REGISTRO}${selectExtras} FROM indice_financeiro i ${condicao}
			ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl),
		parametroAtualizarTitulos(),
	]);
	const numericos = new Set(['numero', 'quantidade', 'contagem', 'percentual', 'moeda']);
	return {
		total: Number(total),
		parametro_atualizar_titulos: parametro,
		data: linhas.map((l) => {
			const r = { ...l, codigo: helper.verificarCodificarPk(l.codigo) };
			for (const c of extras) if (numericos.has(catalogo[c].tipo) && r[`col_${c}`] !== null) r[`col_${c}`] = Number(r[`col_${c}`]);
			return r;
		}),
	};
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, i.ID ASC`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, i.DESCRICAO ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'i.DESCRICAO ASC, i.ID ASC';
}

/** Mês repetido que passou pela validação (gravação simultânea): o índice único do banco barra. */
function tratarDuplicado(erro) {
	if (codigoDoErro(erro) === 'ER_DUP_ENTRY') {
		const mensagem = 'Mês repetido nos índices mensais. Cada mês aparece uma vez.';
		return new ErroIndice('invalido', mensagem, { erros: [mensagem] });
	}
	return erro;
}

async function incluirMeses(codigo, meses, transaction) {
	for (const m of meses) {
		await executar('INSERT INTO item_indice_financeiro (MES_REFERENCIA, VALOR, INDICE_FINANCEIRO_ID) VALUES (:mes, :valor, :codigo)',
			{ mes: `${m.mes}-01`, valor: m.valor, codigo }, transaction, QueryTypes.INSERT);
	}
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	try {
		return await financeiro.transaction(async (transaction) => {
			const [codigo] = await executar('INSERT INTO indice_financeiro (DESCRICAO, DATA_CADASTRO, ATIVO) VALUES (:descricao, :data, :ativo)',
				{ descricao: dados.descricao, data: hoje(), ativo: dados.ativo === 'S' ? ATIVO : INATIVO }, transaction, QueryTypes.INSERT);
			await incluirMeses(codigo, dados.meses, transaction);
			return lerOuFalhar(codigo, transaction);
		});
	} catch (erro) {
		throw tratarDuplicado(erro);
	}
}

/**
 * Meses gravados x meses da tela: o que sai, o que muda e o que entra. Linhas com código que não é deste índice
 * entram como novas.
 */
function planejarMeses(atuais, novos) {
	const porCodigo = new Map(atuais.map((m) => [codigoReal(m.codigo), m]));
	const mantidos = new Set();
	const alterados = [];
	const incluidos = [];
	for (const m of novos) {
		const atual = m.codigo ? porCodigo.get(m.codigo) : null;
		if (!atual || mantidos.has(m.codigo)) {
			incluidos.push(m);
			continue;
		}
		mantidos.add(m.codigo);
		if (atual.mes !== m.mes || Number(atual.valor) !== m.valor) alterados.push(m);
	}
	const removidos = [...porCodigo.keys()].filter((c) => !mantidos.has(c));
	return { removidos, alterados, incluidos };
}

/** Devolve { antes, depois } para o log. A data de cadastro não muda. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	const { removidos, alterados, incluidos } = planejarMeses(antes.meses, dados.meses);
	try {
		const depois = await financeiro.transaction(async (transaction) => {
			await executar('UPDATE indice_financeiro SET DESCRICAO = :descricao, ATIVO = :ativo WHERE ID = :codigo',
				{ descricao: dados.descricao, ativo: dados.ativo === 'S' ? ATIVO : INATIVO, codigo }, transaction);
			if (removidos.length) {
				await executar('DELETE FROM item_indice_financeiro WHERE INDICE_FINANCEIRO_ID = :codigo AND ID IN (:removidos)',
					{ codigo, removidos }, transaction, QueryTypes.DELETE);
			}
			// Duas etapas: um mês trocado entre duas linhas não esbarra no índice único (mês, índice) no meio do caminho
			for (const [i, m] of alterados.entries()) {
				await executar("UPDATE item_indice_financeiro SET MES_REFERENCIA = DATE_ADD('1000-01-01', INTERVAL :i DAY) WHERE ID = :id AND INDICE_FINANCEIRO_ID = :codigo",
					{ i, id: m.codigo, codigo }, transaction);
			}
			for (const m of alterados) {
				await executar('UPDATE item_indice_financeiro SET MES_REFERENCIA = :mes, VALOR = :valor WHERE ID = :id AND INDICE_FINANCEIRO_ID = :codigo',
					{ mes: `${m.mes}-01`, valor: m.valor, id: m.codigo, codigo }, transaction);
			}
			await incluirMeses(codigo, incluidos, transaction);
			return lerOuFalhar(codigo, transaction);
		});
		return { antes, depois };
	} catch (erro) {
		throw tratarDuplicado(erro);
	}
}

/** Usos de cada índice: Map código -> ['3 títulos a receber', ...] (só as tabelas que existem no banco). */
async function usos(codigos) {
	const est = await estrutura();
	const resultado = new Map();
	for (const u of est.usos) {
		const linhas = await consultar(`SELECT ${u.coluna} codigo, COUNT(*) qtd FROM ${tabelaDoUso(u)} WHERE ${u.coluna} IN (:codigos) GROUP BY ${u.coluna}`, { codigos });
		for (const l of linhas) {
			const qtd = Number(l.qtd);
			if (!qtd) continue;
			const chave = Number(l.codigo);
			if (!resultado.has(chave)) resultado.set(chave, []);
			resultado.get(chave).push(`${qtd.toLocaleString('pt-BR')} ${qtd === 1 ? u.nome[0] : u.nome[1]}`);
		}
	}
	return resultado;
}

/**
 * Exclui os índices informados, tudo ou nada: se algum não existir ou estiver em uso, nenhum é excluído.
 * Os meses saem junto. Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroIndice('invalido', 'Informe os índices a excluir.');
	const registros = (await Promise.all(codigos.map((c) => ler(c)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroIndice('nao_encontrado', `Índice(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, descricao: r.descricao, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.descricao} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroIndice('em_uso', `Nenhum índice foi excluído. Em uso: ${lista}. Para deixar de usar um índice, inative-o.`, { bloqueados });
	}

	try {
		await financeiro.transaction(async (transaction) => {
			await executar('DELETE FROM item_indice_financeiro WHERE INDICE_FINANCEIRO_ID IN (:codigos)', { codigos }, transaction, QueryTypes.DELETE);
			await executar('DELETE FROM indice_financeiro WHERE ID IN (:codigos)', { codigos }, transaction, QueryTypes.DELETE);
		});
	} catch (erro) {
		if (['ER_ROW_IS_REFERENCED_2', 'ER_ROW_IS_REFERENCED'].includes(codigoDoErro(erro))) {
			throw new ErroIndice('em_uso', 'Nenhum índice foi excluído: ele ainda é usado em outro cadastro. Para deixar de usar um índice, inative-o.');
		}
		throw erro;
	}
	return registros;
}

/** Meses em texto para o log ("11/2026: 0,45%; 10/2026: 0,38%"). */
function mesesParaLog(meses) {
	return (meses || []).map((m) => `${mesBr(m.mes)}: ${percentual(m.valor)}`).join('; ');
}

module.exports = {
	ErroIndice, lerDados, validar, planejarMeses, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir,
	parametroAtualizarTitulos, mesesParaLog,
};
