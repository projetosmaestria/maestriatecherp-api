const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/financeiro/cotacao_sucata_filtros');

/*
 * Financeiro > Cadastros > Cotação de sucata (SAX desktop: _Shared/forms_consulta/uFrmConsultaCotacaoSucata.pas,
 * forms_cadastro/uFrmCadastroCotacaoSucata.pas e entidade/uCotacaoSucata.pas): regras do cadastro, sem HTTP.
 *   - tabela principal.cotacao_sucata (ID, DATA, VALOR), uma cotação por data (índice único em DATA), sem filial;
 *   - data obrigatória e valor maior que zero (o desktop não validava; data repetida estourava o erro do banco);
 *   - cotação vigente numa data: a de maior DATA até a data (TCotacaoSucata.CreateUltima(data));
 *   - o Controle de Sucata copia o valor para lancamento_sucata.VALOR_COTACAO: alterar ou excluir uma cotação
 *     não muda lançamentos já feitos, por isso a exclusão não confere uso;
 *   - banco sem a tabela responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroCotacao com o tipo do problema.
 */

class ErroCotacao extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de cotações de sucata. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const VALOR_MAXIMO = 9999999999999.99; // decimal(15,2)
// Ordenação da listagem: campo da tela -> expressão
const ORDENACOES = { codigo: 'c.ID', data: 'c.DATA', valor: 'c.VALOR' };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const dataBr = (iso) => String(iso).split('-').reverse().join('/');
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (cache.tabela === undefined) cache.tabela = (await consultar("SHOW TABLES LIKE 'cotacao_sucata'")).length > 0;
	if (!cache.tabela) throw new ErroCotacao('sem_tabela', SEM_TABELA);
	return cache;
}

/** Valor numérico vindo da tela: aceita número ou texto com vírgula ("1.234,56"). */
function lerValor(v) {
	if (typeof v === 'number') return v;
	const texto = String(v ?? '').trim();
	if (!texto) return NaN;
	return Number(texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto);
}

/** Lê e confere o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo = {}) {
	const dados = { data: String(corpo.data || '').slice(0, 10), valor: lerValor(corpo.valor) };
	const problemas = [];
	if (!dataValida(dados.data)) problemas.push('Informe a data da cotação.');
	if (!Number.isFinite(dados.valor) || dados.valor <= 0) problemas.push('Informe o valor da cotação, maior que zero.');
	else if (dados.valor > VALOR_MAXIMO) problemas.push('Valor da cotação acima do limite.');
	else dados.valor = Math.round(dados.valor * 100) / 100;
	return { dados, problemas };
}

/** Valida tudo (inclusive a data repetida) e devolve os dados, ou lança ErroCotacao('invalido') com a lista. */
async function validar(corpo, codigoAtual = 0) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (!problemas.length) {
		const [repetida] = await consultar('SELECT ID codigo FROM cotacao_sucata WHERE DATA = :data AND ID <> :codigo LIMIT 1',
			{ data: dados.data, codigo: codigoAtual });
		if (repetida) problemas.push(`Já existe a cotação do dia ${dataBr(dados.data)} (código ${helper.verificarCodificarPk(repetida.codigo)}). Altere a cotação desse dia.`);
	}
	if (problemas.length) throw new ErroCotacao('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

// Cotação vigente hoje: a de maior data até hoje
const SQL_VIGENTE = '(SELECT v.ID FROM cotacao_sucata v WHERE v.DATA <= CURDATE() ORDER BY v.DATA DESC LIMIT 1)';
const CAMPOS_REGISTRO = `c.ID codigo, DATE_FORMAT(c.DATA, '%Y-%m-%d') data, c.VALOR valor, IF(c.ID = ${SQL_VIGENTE}, 'S', 'N') vigente`;
const formatar = (linha) => ({ ...linha, codigo: helper.verificarCodificarPk(linha.codigo), valor: Number(linha.valor) });

async function ler(codigo) {
	await estrutura();
	const [linha] = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM cotacao_sucata c WHERE c.ID = :codigo`, { codigo });
	return linha ? formatar(linha) : null;
}

async function lerOuFalhar(codigo) {
	const cotacao = await ler(codigo);
	if (!cotacao) throw new ErroCotacao('nao_encontrado', `Cotação ${codigo} não encontrada.`);
	return cotacao;
}

/** Cotação vigente numa data (AAAA-MM-DD; sem data, hoje), como o desktop: a de maior data até ela. Null se não houver. */
async function vigente(data) {
	await estrutura();
	const ref = dataValida(data) ? data : null;
	const [linha] = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM cotacao_sucata c WHERE c.DATA <= ${ref ? ':data' : 'CURDATE()'}
		ORDER BY c.DATA DESC LIMIT 1`, { data: ref });
	return linha ? formatar(linha) : null;
}

/** Condição da busca rápida: data (dd/mm, dd/mm/aaaa, mm/aaaa), valor ou código. */
function condicaoTexto(texto, repl) {
	const t = String(texto || '').trim();
	if (!t) return null;
	repl.texto = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
	const partes = ["DATE_FORMAT(c.DATA, '%d/%m/%Y') LIKE :texto", "REPLACE(CAST(c.VALOR AS CHAR), '.', ',') LIKE :texto"];
	if (/^\d+$/.test(t)) {
		repl.codigoTexto = codigoReal(t);
		partes.push('c.ID = :codigoTexto');
	}
	return `(${partes.join(' OR ')})`;
}

/** Listagem: busca, período, filtro avançado, colunas, ordem e página. */
async function listar(q, { permitido }) {
	await estrutura();
	const where = [];
	const repl = {};
	const texto = condicaoTexto(q.texto, repl);
	if (texto) where.push(texto);
	if (dataValida(q.data_inicial)) { where.push('c.DATA >= :dataInicial'); repl.dataInicial = q.data_inicial; }
	if (dataValida(q.data_final)) { where.push('c.DATA <= :dataFinal'); repl.dataFinal = q.data_final; }
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroCotacao('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM cotacao_sucata c ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const selectExtras = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_REGISTRO}${selectExtras} FROM cotacao_sucata c ${condicao}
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
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, c.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, c.DATA DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: da mais recente para a mais antiga
	return 'c.DATA DESC, c.ID DESC';
}

/** Data repetida que passou pela validação (gravação simultânea): o índice único do banco barra. */
function tratarDuplicada(erro, dados) {
	if (codigoDoErro(erro) === 'ER_DUP_ENTRY') {
		const mensagem = `Já existe a cotação do dia ${dataBr(dados.data)}. Altere a cotação desse dia.`;
		return new ErroCotacao('invalido', mensagem, { erros: [mensagem] });
	}
	return erro;
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	try {
		const [codigo] = await principal.query('INSERT INTO cotacao_sucata (DATA, VALOR) VALUES (:data, :valor)',
			{ replacements: dados, type: QueryTypes.INSERT });
		return lerOuFalhar(codigo);
	} catch (erro) {
		throw tratarDuplicada(erro, dados);
	}
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	try {
		await principal.query('UPDATE cotacao_sucata SET DATA = :data, VALOR = :valor WHERE ID = :codigo',
			{ replacements: { ...dados, codigo }, type: QueryTypes.UPDATE });
	} catch (erro) {
		throw tratarDuplicada(erro, dados);
	}
	return { antes, depois: await lerOuFalhar(codigo) };
}

/** Exclui as cotações informadas (todas existem ou nada é excluído). Devolve os registros excluídos (para o log). */
async function excluir(ids) {
	await estrutura();
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroCotacao('invalido', 'Informe as cotações a excluir.');
	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroCotacao('nao_encontrado', `Cotação(ões) não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);
	await principal.query('DELETE FROM cotacao_sucata WHERE ID IN (:codigos)', { replacements: { codigos }, type: QueryTypes.DELETE });
	return registros;
}

module.exports = { ErroCotacao, lerDados, validar, ler: lerOuFalhar, vigente, listar, incluir, alterar, excluir };
