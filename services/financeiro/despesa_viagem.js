const { QueryTypes } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/financeiro/despesa_viagem_filtros');

/*
 * Financeiro > Cadastros > Despesas de viagem (SAX desktop: _Shared/DespesasViagem.pas e CadDespesasViagem.pas):
 * catálogo dos tipos de despesa usados nos itens da Solicitação de Viagem (item_solicitacao_viagem). Regras, sem HTTP.
 *   - tabela financeiro.despesas_viagem (ID, DESCRICAO, VALOR, ATIVO S/N);
 *   - descrição obrigatória, até 200 caracteres, como digitada (sem forçar maiúsculas), sem repetir (sem
 *     diferenciar maiúsculas); valor padrão da despesa maior ou igual a zero;
 *   - "Ativo" escolhido na tela (o desktop reativava ao alterar e só inativava ao "excluir");
 *   - exclusão física só sem uso nas solicitações de viagem; em uso, nenhuma é excluída (o caminho é inativar);
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroDespesa com o tipo do problema.
 */

class ErroDespesa extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de despesas de viagem. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const TAMANHO_DESCRICAO = 200;
const VALOR_MAXIMO = 999999999999999999.99; // decimal(20,2)
// Ordenação da listagem: campo da tela -> expressão
const ORDENACOES = { codigo: 'd.ID', descricao: 'd.DESCRICAO', valor: 'd.VALOR', ativo: 'd.ATIVO' };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => financeiro.query(sql, { replacements, type: QueryTypes.SELECT });

// Tabelas que mudam entre versões do banco (lidas uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const [despesas, itens] = await Promise.all([
			consultar("SHOW TABLES LIKE 'despesas_viagem'"),
			consultar("SHOW TABLES LIKE 'item_solicitacao_viagem'"),
		]);
		cache.tabela = despesas.length > 0;
		cache.itens = itens.length > 0;
		cache.pronta = true;
	}
	if (!cache.tabela) throw new ErroDespesa('sem_tabela', SEM_TABELA);
	return cache;
}

/** Valor numérico vindo da tela: aceita número ou texto com vírgula ("1.234,56"); vazio vale 0. */
function lerValor(v) {
	if (typeof v === 'number') return v;
	const texto = String(v ?? '').trim();
	if (!texto) return 0;
	return Number(texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto);
}

/** Lê e confere o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo = {}) {
	const ativo = corpo.ativo === undefined || corpo.ativo === null || corpo.ativo === '' ? 'S'
		: (['S', 's', true, 'true', 1, '1'].includes(corpo.ativo) ? 'S' : 'N');
	const dados = { descricao: String(corpo.descricao ?? '').trim().replace(/\s+/g, ' '), valor: lerValor(corpo.valor), ativo };
	const problemas = [];
	if (!dados.descricao) problemas.push('Informe a descrição da despesa.');
	else if (dados.descricao.length > TAMANHO_DESCRICAO) problemas.push(`A descrição deve ter até ${TAMANHO_DESCRICAO} caracteres.`);
	if (!Number.isFinite(dados.valor) || dados.valor < 0) problemas.push('Informe o valor da despesa, zero ou maior.');
	else if (dados.valor > VALOR_MAXIMO) problemas.push('Valor da despesa acima do limite.');
	else dados.valor = Math.round(dados.valor * 100) / 100;
	return { dados, problemas };
}

/** Valida tudo (inclusive a descrição repetida) e devolve os dados, ou lança ErroDespesa('invalido') com a lista. */
async function validar(corpo, codigoAtual = 0) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.descricao && dados.descricao.length <= TAMANHO_DESCRICAO) {
		const [repetida] = await consultar('SELECT ID codigo, ATIVO ativo FROM despesas_viagem WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND ID <> :codigo LIMIT 1',
			{ descricao: dados.descricao, codigo: codigoAtual });
		if (repetida) {
			const inativa = repetida.ativo === 'N' ? ', inativa' : '';
			problemas.push(`Já existe a despesa "${dados.descricao}" (código ${helper.verificarCodificarPk(repetida.codigo)}${inativa}).`);
		}
	}
	if (problemas.length) throw new ErroDespesa('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

const CAMPOS_REGISTRO = "d.ID codigo, IFNULL(d.DESCRICAO, '') descricao, IFNULL(d.VALOR, 0) valor, IF(d.ATIVO = 'N', 'N', 'S') ativo";
const formatar = (linha) => ({ ...linha, codigo: helper.verificarCodificarPk(linha.codigo), valor: Number(linha.valor) });

async function ler(codigo) {
	await estrutura();
	const [linha] = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM despesas_viagem d WHERE d.ID = :codigo`, { codigo });
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(codigo) {
	const despesa = await ler(codigo);
	if (!despesa) throw new ErroDespesa('nao_encontrado', `Despesa de viagem ${codigo} não encontrada.`);
	return despesa;
}

/** Busca rápida: todas as palavras na descrição, ou o código. */
function condicaoTexto(texto, repl) {
	const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	const partes = palavras.map((p, i) => {
		repl[`palavra${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		return `d.DESCRICAO LIKE :palavra${i}`;
	});
	const condicao = `(${partes.join(' AND ')})`;
	if (palavras.length === 1 && /^\d+$/.test(palavras[0])) {
		repl.codigoTexto = codigoReal(palavras[0]);
		return `(${condicao} OR d.ID = :codigoTexto)`;
	}
	return condicao;
}

/** Listagem: busca, situação (ativo S/N/todos), filtro avançado, colunas, ordem e página. */
async function listar(q, { permitido }) {
	const { itens } = await estrutura();
	const where = [];
	const repl = {};
	const texto = condicaoTexto(q.texto, repl);
	if (texto) where.push(texto);
	if (q.ativo === 'S') where.push("IFNULL(d.ATIVO, 'S') <> 'N'");
	if (q.ativo === 'N') where.push("d.ATIVO = 'N'");
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos({ itens }), { permitido });
			if (compilado.sql) where.push(sqlComValores(compilado, (v) => financeiro.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroDespesa('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM despesas_viagem d ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) };

	const catalogo = filtros.colunas({ itens });
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const selectExtras = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_REGISTRO}${selectExtras} FROM despesas_viagem d ${condicao}
		ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return {
		total: Number(total),
		data: linhas.map((l) => {
			const r = formatar(l);
			for (const c of extras) if (catalogo[c].tipo !== 'texto' && r[`col_${c}`] !== null) r[`col_${c}`] = Number(r[`col_${c}`]);
			return r;
		}),
	};
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, d.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, d.DESCRICAO ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: pela descrição
	return 'd.DESCRICAO ASC, d.ID ASC';
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const [codigo] = await financeiro.query('INSERT INTO despesas_viagem (DESCRICAO, VALOR, ATIVO) VALUES (:descricao, :valor, :ativo)',
		{ replacements: dados, type: QueryTypes.INSERT });
	return lerOuFalhar(codigo);
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	await financeiro.query('UPDATE despesas_viagem SET DESCRICAO = :descricao, VALOR = :valor, ATIVO = :ativo WHERE ID = :codigo',
		{ replacements: { ...dados, codigo }, type: QueryTypes.UPDATE });
	return { antes, depois: await lerOuFalhar(codigo) };
}

/** Solicitações de viagem de cada despesa: Map código -> quantidade (banco sem item_solicitacao_viagem não tem uso). */
async function usos(codigos) {
	const { itens } = await estrutura();
	if (!itens) return new Map();
	const linhas = await consultar(`SELECT DESPESAS_VIAGEM_ID codigo, COUNT(DISTINCT SOLICITACAO_VIAGEM_ID) qtd FROM item_solicitacao_viagem
		WHERE DESPESAS_VIAGEM_ID IN (:codigos) GROUP BY DESPESAS_VIAGEM_ID`, { codigos });
	return new Map(linhas.map((l) => [Number(l.codigo), Number(l.qtd)]));
}

/**
 * Exclui as despesas informadas, tudo ou nada: se alguma não existir ou estiver em solicitação de viagem,
 * nenhuma é excluída. Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroDespesa('invalido', 'Informe as despesas de viagem a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroDespesa('nao_encontrado', `Despesa(s) de viagem não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo))).map((r) => {
			const qtd = emUso.get(codigoReal(r.codigo));
			return { codigo: r.codigo, nome: r.descricao, usos: [`${qtd.toLocaleString('pt-BR')} solicitação${qtd === 1 ? '' : '(ões)'} de viagem`] };
		});
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroDespesa('em_uso', `Nenhuma despesa foi excluída. Em uso: ${lista}. Desmarque essas despesas ou inative-as (Editar > desmarcar Ativa).`, { bloqueados });
	}

	await financeiro.query('DELETE FROM despesas_viagem WHERE ID IN (:codigos)', { replacements: { codigos }, type: QueryTypes.DELETE });
	return registros;
}

module.exports = { ErroDespesa, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir };
